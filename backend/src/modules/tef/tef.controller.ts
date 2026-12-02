import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { Roles } from '../../auth/roles.decorator';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { TefService } from './tef.service';
import { exigirBooleano } from '../../common/exigir';
import {
  corpoDaConfig,
  idDaCobranca,
  idsDaConfirmacao,
  loteDaLeitura,
  soOsCamposDaRota,
  soPendenteDoCorpo,
  statusDoSimulador,
} from './porta-do-tef';

/* eslint-disable @typescript-eslint/no-explicit-any */
const GESTOR = ['presidente', 'gerente', 'supervisao'];

@Controller('tef')
export class TefController {
  constructor(private readonly service: TefService) {}

  // ----- PDV (JWT) — pagamento TEF é dado financeiro: exige a permissão 'pdv'. -----
  @Post('pagamentos')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  criar(@CurrentUser() user: AuthUser, @TerminalAtual() terminalId: string | null, @Body() dto: any) {
    // A loja da cobrança sai do terminal do PDV, no servidor (FIN-R4-03) — como a venda do balcão. O corpo é lido pela porta do TEF
    // no serviço (`corpoDaCriacao`, rodada 13): só valor, forma e chave (mais parcelas e loja com a regra exata).
    return this.service.criar(user.tenantId, user.colaboradorId, dto, terminalId);
  }

  @Get('pagamentos')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  listar(@CurrentUser() user: AuthUser) {
    return this.service.listar(user.tenantId);
  }

  // A cobrança criada com a chave do PDV, sem criar nada (FIN-R3-01): o PDV que perdeu a resposta da criação confere aqui.
  @Get('pagamentos/chave/:chave')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  async porChave(@CurrentUser() user: AuthUser, @Param('chave') chave: string) {
    // Num envelope: "não existe" é uma resposta (`cobranca: null`), não um corpo vazio que a tela não consegue ler.
    return { cobranca: (await this.service.porChave(user.tenantId, chave)) ?? null };
  }

  @Get('pagamentos/:id')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.get(user.tenantId, idDaCobranca(id));
  }

  @Post('pagamentos/:id/vincular')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  vincular(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    // O PDV manda só `{ comandaId }` (rodada 13: campo de fora → 400).
    return this.service.vincularComanda(user.tenantId, idDaCobranca(id), soOsCamposDaRota(dto, 'vincular').comandaId);
  }

  @Post('pagamentos/:id/cancelar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  cancelar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    // O PDV manda `soPendente` quando a espera acaba (FIN-R2-25): só a cobrança que a maquininha não pegou é cancelada. Só booleano de
    // verdade (rodada 13): "true" em texto caía no cancelamento MANUAL.
    return this.service.cancelar(user.tenantId, user.colaboradorId, user.categoria, idDaCobranca(id), {
      soPendente: soPendenteDoCorpo(dto),
      gestor: GESTOR.includes(user.categoria),
    });
  }

  // Simulador (teste): aprova ou nega como se o pinpad tivesse respondido — só a cobrança do provedor de teste (rodada 13).
  @Post('pagamentos/:id/simular')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...GESTOR)
  simular(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.simular(user.tenantId, idDaCobranca(id), statusDoSimulador(dto));
  }

  // O que o PDV lê (FIN-R5-02): a maquininha ligada ou não PARA A LOJA DO TERMINAL (loja → rede → padrão). Antes o PDV lia a
  // configuração da rede: com a rede desligada e a filial ligada, o débito passava sem maquininha.
  @Get('config/pdv')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  configDoPdv(@CurrentUser() user: AuthUser, @TerminalAtual() terminalId: string | null, @UnidadeAtual() unidadeAtual: string | null) {
    return this.service.configDoPdv(user.tenantId, terminalId, unidadeAtual);
  }

  @Get('config')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('tef')
  config(@CurrentUser() user: AuthUser) {
    return this.service.getConfig(user.tenantId, null);
  }

  @Put('config')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('tef')
  async setConfig(@CurrentUser() user: AuthUser, @Body() dto: any) {
    // A loja liga e desliga o TEF; o PROVEDOR e o TERMINAL são configuração da distribuição e não vêm do corpo (FIN-R2-30 — rodada 13:
    // agora 400 com o motivo, em vez de ignorados ou gravados). Liga/desliga só com booleano de verdade (V15), e obrigatório: o painel
    // sempre manda `{ ativo }`. A loja, quando vem, é uma loja viva DESTA empresa (V86).
    const corpo = corpoDaConfig(dto, exigirBooleano);
    if (corpo.unidadeId) await this.service.exigirLojaDaEmpresa(user.tenantId, corpo.unidadeId);
    return this.service.setConfig(user.tenantId, corpo.unidadeId, { ativo: corpo.ativo });
  }

  // ----- Agente TEF do edge (token servidor_local) -----
  // `lote` (FIN-R3-02): o agente novo grava o lote antes de pedir — a repetição devolve as mesmas. O antigo não manda. O lote presente
  // e fora do formato é 400 (rodada 13: antes caía calado no caminho do agente antigo); outra chave na consulta também.
  @Get('pendentes')
  @UseGuards(SyncTokenGuard)
  pendentes(@SyncCtx() ctx: SyncCtxData, @Query('lote') lote?: string, @Query() consulta?: any) {
    const doLote = loteDaLeitura(lote, consulta);
    return this.service.reservarPendentes(ctx.tenantId, ctx.unidadeId ?? null, 20, doLote);
  }

  // O agente confirma que recebeu o lote ANTES de mandar ao pinpad (FIN-R3-02): só as confirmadas vão à maquininha. `ids` é a lista de
  // uuids que a própria API reservou (rodada 13: o inválido era tirado calado e a lista cortada em 100).
  @Post('lote/:lote/recebido')
  @UseGuards(SyncTokenGuard)
  recebido(@SyncCtx() ctx: SyncCtxData, @Param('lote') lote: string, @Body() dto: any) {
    return this.service.confirmarRecebimento(ctx.tenantId, ctx.unidadeId ?? null, lote, idsDaConfirmacao(dto));
  }

  // O resultado da maquininha: o corpo é lido pela porta do TEF no serviço (`resultadoDaMaquininha` — situação exata, o NSU na
  // aprovação), a mesma regra do simulador.
  @Post(':id/resultado')
  @UseGuards(SyncTokenGuard)
  resultado(@SyncCtx() ctx: SyncCtxData, @Param('id') id: string, @Body() dto: any) {
    return this.service.resultado(ctx.tenantId, idDaCobranca(id), dto);
  }
}
