import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Optional,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ImpressaoSinalService } from './impressao-sinal.service';
import { FilaCtx, FilaCtxData, FilaImpressaoGuard } from './fila-impressao.guard';
import { PresencaService, enderecoDoHost, ipDoPc } from '../equipamento/presenca.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { CloudOnly } from '../../common/cloud-only.decorator';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Teto da espera longa. Abaixo do corte de proxies (Cloudflare 100 s) com folga, e o agente
// usa um timeout maior que isto do lado dele.
const ESPERA_MAX_SEG = 25;
// Sem aviso do banco (LISTEN fora), a espera reconsulta a fila neste intervalo.
const RECONSULTA_MS = 5000;

// Fila de impressão térmica. Quem consome autentica pela FilaImpressaoGuard: a estação de
// impressão (x-estacao-id + x-estacao-segredo, mig 324) ou o token 'servidor_local'
// (x-sync-token) do agente antigo — nunca JWT de usuário; a empresa vem da credencial.
@Controller('impressao')
export class ImpressaoController {
  constructor(
    private readonly service: ProducaoPedidoService,
    private readonly sinal: ImpressaoSinalService,
    @Optional() private readonly presenca?: PresencaService,
    @Optional() private readonly equipamentos?: EquipamentoService,
  ) {}

  // Agente ANTIGO (consulta a cada 3 s, sem se identificar). Mantido para compatibilidade.
  @Get('pendentes')
  @UseGuards(FilaImpressaoGuard)
  pendentes(@FilaCtx() ctx: FilaCtxData) {
    // F2: canal de impressão POR LOJA — a unidade vem do token (não-spoofável).
    return this.service.jobsPendentes(ctx.tenantId, ctx.unidadeId ?? null, { estacaoId: ctx.estacaoId });
  }

  // Agente NOVO: ESPERA LONGA + identificação da máquina.
  //  corpo: { maquina, dispositivos: [nomes das impressoras do Windows], espera: segundos }
  // A requisição fica aberta até `espera` s e volta NA HORA quando entra job da empresa
  // (aviso do banco via ImpressaoSinalService). Antes: 20 consultas/min por agente; agora ~2,4
  // quando a fila está parada. `maquina`/`dispositivos` fazem o job de impressora USB ir só
  // para a máquina onde ela está instalada.
  // ESTAÇÃO de impressão (mig 324): pega só as impressoras ligadas nela (`estacao_id`), sem
  // `maquina`/`dispositivos` — quem decide é o cadastro, não o nome no Windows.
  @Post('pendentes')
  @UseGuards(FilaImpressaoGuard)
  async pendentesEspera(@FilaCtx() ctx: FilaCtxData, @Body() dto: any, @Req() req: any) {
    const estacaoId = ctx.estacaoId;
    const maquina = !estacaoId && typeof dto?.maquina === 'string' ? dto.maquina.slice(0, 120) : null;
    const dispositivos = !estacaoId && Array.isArray(dto?.dispositivos)
      ? dto.dispositivos.filter((d: any) => typeof d === 'string').map((d: string) => d.slice(0, 200))
      : null;
    // Impressoras ocupadas/fora do ar no agente (fila por impressora + disjuntor lá).
    const excluir = Array.isArray(dto?.excluir) ? dto.excluir : null;
    if (!estacaoId) this.service.registrarAgente(ctx.tenantId, maquina, dispositivos);
    const esperaMs = Math.max(0, Math.min(ESPERA_MAX_SEG, Number(dto?.espera) || 0)) * 1000;
    const fim = Date.now() + esperaMs;
    // Se o agente desistir (rede caiu, serviço parou) não reservamos mais nada para ele — senão
    // o job ficaria preso 120 s numa resposta que ninguém recebe.
    // (`req.on('close')` NÃO serve: desde o Node 16 dispara quando o corpo termina de ser lido.)
    const foi = () => !!req?.socket?.destroyed;
    for (;;) {
      if (foi()) return [];
      const marca = this.sinal.marca(ctx.tenantId); // antes da consulta (ver ImpressaoSinalService)
      const jobs = await this.service.jobsPendentes(ctx.tenantId, ctx.unidadeId ?? null, { maquina, dispositivos, excluir, estacaoId });
      const resta = fim - Date.now();
      if (jobs.length || resta <= 0) return jobs;
      // Com o aviso do banco de pé, espera o tempo que resta (acorda na hora se entrar job — ou
      // se entrou entre a consulta e agora). Sem ele, reconsulta a cada 5 s. Medido antes: 6
      // consultas por espera de 25 s mesmo com o aviso funcionando; agora 2.
      await this.sinal.esperar(ctx.tenantId, this.sinal.ouvindo ? resta : Math.min(RECONSULTA_MS, resta), marca);
    }
  }

  // A estação só confirma, devolve ou dá erro em impressão das impressoras DELA.
  @Post(':id/impresso')
  @UseGuards(FilaImpressaoGuard)
  impresso(@FilaCtx() ctx: FilaCtxData, @Param('id') id: string, @Body() dto: any) {
    const maquina = !ctx.estacaoId && typeof dto?.maquina === 'string' ? dto.maquina.slice(0, 120) : null;
    // `incerta` (IMP-R3-03, rodada 3): o agente entregou e a impressora não confirmou — a impressora fica com "confira a via".
    return this.service.marcarImpresso(ctx.tenantId, id, maquina, ctx.estacaoId, dto?.incerta);
  }

  // Devolve sem gastar tentativa (o agente pausou a impressora — disjuntor).
  @Post(':id/devolver')
  @UseGuards(FilaImpressaoGuard)
  devolver(@FilaCtx() ctx: FilaCtxData, @Param('id') id: string, @Body() dto: any) {
    const maquina = typeof dto?.maquina === 'string' ? dto.maquina.slice(0, 120) : null;
    return this.service.devolverJob(ctx.tenantId, id, maquina, ctx.estacaoId, dto?.tentativa);
  }

  @Post(':id/erro')
  @UseGuards(FilaImpressaoGuard)
  erro(
    @FilaCtx() ctx: FilaCtxData,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    // `parcial` (IMP-R1-07): parte das vias já saiu — volta com a marca de reimpressão. `maquina` (o agente que reservou,
    // IMP-R1-04): o erro atrasado de quem perdeu a reserva não solta a de outro. `tentativa` (a marca da reserva que veio na
    // fila — IMP-R3-02, rodada 3): só a transição DAQUELA tentativa; a repetição dela é reconhecida sem contar de novo.
    const maquina = !ctx.estacaoId && typeof dto?.maquina === 'string' ? dto.maquina.slice(0, 120) : null;
    return this.service.marcarErro(ctx.tenantId, id, dto?.erro, dto?.definitivo === true, ctx.estacaoId, dto?.parcial === true, maquina, dto?.tentativa);
  }

  // A reserva ainda é deste PC? Renova antes de enviar (IMP-R2-10, conferência da rodada 2): a estação e o agente chamam antes
  // da 1ª via e a cada 60 s. Sempre 200 { ok } — { ok: false } = não é mais deste PC (não imprime); o 404 é do servidor antigo.
  //  corpo (agente): { maquina } — a estação é reconhecida pela credencial.
  @Post(':id/renovar')
  @UseGuards(FilaImpressaoGuard)
  renovar(@FilaCtx() ctx: FilaCtxData, @Param('id') id: string, @Body() dto: any) {
    const maquina = !ctx.estacaoId && typeof dto?.maquina === 'string' ? dto.maquina.slice(0, 120) : null;
    return this.service.renovarReserva(ctx.tenantId, id, maquina, ctx.estacaoId, dto?.tentativa);
  }

  // ESTAÇÃO: o cupom parou no meio (sem papel, tampa aberta, papel preso) — volta inteiro, marcado.
  //  corpo: { motivo }
  @Post(':id/interrompido')
  @UseGuards(FilaImpressaoGuard)
  interrompido(@FilaCtx() ctx: FilaCtxData, @Param('id') id: string, @Body() dto: any) {
    if (!ctx.estacaoId) throw new ForbiddenException('Só a estação de impressão usa esta rota.');
    return this.service.marcarInterrompido(ctx.tenantId, id, dto?.motivo, ctx.estacaoId, dto?.tentativa);
  }

  // ESTAÇÃO: a batida de cada minuto — o painel sabe que ela está viva e o que as impressoras dela
  // responderam.  corpo: { versao, maquina, impressoras: [nomes no Windows], estados: [{ equipamentoId, estado, detalhe }] }
  @Post('estacao/batida')
  @UseGuards(FilaImpressaoGuard)
  batida(@FilaCtx() ctx: FilaCtxData, @Body() dto: any, @Req() req: any) {
    if (!ctx.estacaoId) throw new ForbiddenException('Só a estação de impressão usa esta rota.');
    // Presença (conexão PC ↔ servidor): o IP do PC e por onde ele chega (regem.local ou um IP).
    this.presenca?.notar({
      id: ctx.estacaoId,
      tenantId: ctx.tenantId,
      tipo: 'estacao_impressao',
      ip: ipDoPc(req?.ip),
      endereco: enderecoDoHost(req?.headers?.host),
      maquina: typeof dto?.maquina === 'string' && dto.maquina.trim() ? dto.maquina.trim().slice(0, 120) : null,
      versao: typeof dto?.versao === 'string' && dto.versao.trim() ? dto.versao.trim().slice(0, 40) : null,
    });
    return this.service.batidaEstacao(ctx.tenantId, ctx.unidadeId ?? null, ctx.estacaoId, dto ?? {});
  }

  // ESTAÇÃO: a fila ANTIGA (mig 326) — os cupons com mais de 10 min que esperam a decisão no painel
  // do PC. GET lista; POST decide: { acao: 'imprimir' | 'descartar', ids?: [...] } (imprimir sem ids = os 100 da lista lida — DP-1;
  // descartar sem ids = 409, só com os ids que o diálogo mostrou — IMP-R2-04, rodada 4).
  @Get('estacao/retidos')
  @UseGuards(FilaImpressaoGuard)
  retidos(@FilaCtx() ctx: FilaCtxData) {
    if (!ctx.estacaoId) throw new ForbiddenException('Só a estação de impressão usa esta rota.');
    return this.service.retidosDaEstacao(ctx.tenantId, ctx.estacaoId);
  }

  @Post('estacao/retidos')
  @UseGuards(FilaImpressaoGuard)
  decidirRetidos(@FilaCtx() ctx: FilaCtxData, @Body() dto: any) {
    if (!ctx.estacaoId) throw new ForbiddenException('Só a estação de impressão usa esta rota.');
    return this.service.decidirRetidos(ctx.tenantId, ctx.estacaoId, dto ?? {});
  }

  // ESTAÇÃO (conexão PC ↔ servidor, parte 2): o IP do servidor da loja na rede, para a estação que o
  // perdeu — o roteador deu outro IP ao servidor e o nome regem.local não resolve naquele PC. Só na
  // nuvem, que sabe o IP pela saúde da batida do servidor. A estação confere ali o certificado da loja
  // antes de usar o IP: a resposta sozinha não basta.
  @Get('estacao/servidor')
  @CloudOnly()
  @UseGuards(FilaImpressaoGuard)
  servidorDaLoja(@FilaCtx() ctx: FilaCtxData) {
    if (!ctx.estacaoId) throw new ForbiddenException('Só a estação de impressão usa esta rota.');
    if (!this.equipamentos) return { ip: null, maquina: null, vistoEm: null };
    return this.equipamentos.servidorParaEstacao(ctx.tenantId, ctx.unidadeId ?? null);
  }

  // Fila recente para o painel (status + impressora). Gestor logado; usuário com loja vê a dela.
  @Get('fila')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('producao_kds')
  // `?totais=1` (IMP-R4-12, rodada 4): { itens, totais } — os totais REAIS de cada situação (o painel diz a falha que a lista não
  // trouxe). Sem ele, a lista de sempre (a tela antiga).
  // IMP-R6-11 (rodada 6): a lista e os totais saem do MESMO retrato do banco — antes os totais eram lidos depois da lista e
  // cada grupo numa consulta à parte (lista vazia com "1 na fila"; o mesmo id como "enviando" e como "erro").
  async fila(@CurrentUser() user: AuthUser, @Query('totais') totais?: string) {
    if (totais !== '1') return this.service.filaRecente(user.tenantId, user.unidadeId ?? null);
    return this.service.filaComTotais(user.tenantId, user.unidadeId ?? null);
  }

  // Estado de cada impressora (última impressão certa / falha / sem responder). Gestor logado;
  // usuário com loja vê as dela. Nas lojas com servidor local, o painel do app da loja lê o
  // banco dele (onde o worker grava).
  @Get('impressoras/estado')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('producao_kds')
  estado(@CurrentUser() user: AuthUser) {
    return this.service.estadoImpressoras(user.tenantId, user.unidadeId ?? null);
  }

  // Produtos cujo setor não existe nesta loja (via cai na impressora padrão). Gestor logado.
  @Get('avisos-roteamento')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('producao_kds')
  avisos(@CurrentUser() user: AuthUser) {
    return this.service.avisosRoteamento(user.tenantId, user.unidadeId ?? null);
  }

  // Página de teste para uma impressora (gestor logado).
  @Post('impressoras/:id/teste')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('producao_kds')
  teste(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.enfileirarTeste(user.tenantId, id);
  }

  // Reimprimir (gestor logado) — reenfileira um job com erro. Usuário com loja: só da dela.
  //  corpo: { equipamentoId?, tentativas? } — só o erro que a tela mostrava (IMP-R3-01); mudou → 409.
  @Post(':id/reimprimir')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('producao_kds')
  reimprimir(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    // `tentativas` (IMP-R3-01, rodada 3): o número que a tela mostrava no erro — a confirmação de um diálogo antigo não reabre
    // o cupom que outro operador já retomou (409). `versao` (rodada 4): a versão do trabalho que o diálogo mostrava — separa o
    // erro NOVO com o mesmo número de tentativas.
    return this.service.reimprimir(user.tenantId, id, dto?.equipamentoId ?? null, user.unidadeId ?? null, {
      tentativas: dto?.tentativas,
      versao: dto?.versao,
    });
  }
}
