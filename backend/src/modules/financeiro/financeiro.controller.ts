import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { OperadorDeCaixa } from '../../auth/niveis';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { FinanceiroService } from './financeiro.service';
import { CreateTituloDto } from './dto/create-titulo.dto';
import { EstornarTituloDto, PagarTituloDto } from './dto/pagar-titulo.dto';
import { FluxoQueryDto } from './dto/fluxo-query.dto';
import { exigirBooleano } from '../../common/exigir';
import { hojeISO } from '../../common/data';

// Financeiro. Contas a pagar/receber, resumo, fluxo e DRE exigem a permissão
// "financeiro" do perfil; o caixa/turno e as formas de pagamento são operacionais
// (gerente/atendente). RBAC no servidor.
@Controller('financeiro')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
export class FinanceiroController {
  constructor(private readonly service: FinanceiroService) {}

  // ----- Contas a pagar/receber + relatórios financeiros — permissão 'financeiro'. -----
  @Get('titulos')
  @RequirePerm('financeiro')
  listar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('tipo') tipo?: string,
    @Query('status') status?: string,
    // Página (FIN-R3-13): quantas e depois de qual posição. Sem eles, as 300 primeiras de antes.
    @Query('limite') limite?: string,
    @Query('apos') apos?: string,
  ) {
    return this.service.listar(user.tenantId, tipo || undefined, status || undefined, atual, {
      limite: limite ? Number(limite) : undefined,
      apos: apos || null,
    });
  }

  @Get('resumo')
  @RequirePerm('financeiro')
  resumo(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.resumo(user.tenantId, atual);
  }

  @Get('fluxo')
  @RequirePerm('financeiro')
  fluxo(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query() q: FluxoQueryDto) {
    // Teto de 366 dias no DTO e no serviço (achado 4 da FIN3-B): acima disso, 400 com o motivo.
    return this.service.fluxoCaixa(user.tenantId, q?.dias ?? 30, atual);
  }

  @Get('dre')
  @RequirePerm('financeiro')
  dre(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    // O mês e o "hoje" padrão pelo dia da LOJA (FIN-R1-10): o relógio do servidor em UTC virava o dia depois das 21h.
    const hoje = hojeISO();
    return this.service.dreCaixa(user.tenantId, inicio || `${hoje.slice(0, 8)}01`, fim || hoje, atual);
  }

  @Post('titulos')
  @RequirePerm('financeiro')
  criar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: CreateTituloDto) {
    return this.service.criar(user.tenantId, user.colaboradorId, user.categoria, dto, atual);
  }

  @Patch('titulos/:id')
  @RequirePerm('financeiro')
  atualizar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: CreateTituloDto,
  ) {
    return this.service.atualizar(user.tenantId, user.colaboradorId, user.categoria, id, dto, atual);
  }

  @Delete('titulos/:id')
  @RequirePerm('financeiro')
  cancelar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.cancelar(user.tenantId, user.colaboradorId, user.categoria, id, atual);
  }

  @Post('titulos/:id/pagar')
  @RequirePerm('financeiro')
  pagar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: PagarTituloDto,
  ) {
    return this.service.pagar(user.tenantId, user.colaboradorId, user.categoria, id, dto, atual);
  }

  @Post('titulos/:id/estornar')
  @RequirePerm('financeiro')
  estornar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() dto: EstornarTituloDto) {
    return this.service.estornar(user.tenantId, user.colaboradorId, user.categoria, id, atual, { chave: dto?.chave ?? null, lancamentoId: dto?.lancamentoId ?? null });
  }

  // ----- Caixa (sessão) — atendente também opera o caixa (Fase A). -----
  @Get('caixa')
  @OperadorDeCaixa()
  caixa(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @Query('origem') origem?: string,
  ) {
    return this.service.caixaAtual(
      user.tenantId,
      origem === 'delivery' ? 'delivery' : 'pdv',
      terminalId,
      // O valor dos pedidos de dias anteriores recebidos no turno só com "Ver valores em R$" (V48); a quantidade, para todos.
      !!user.permissoes?.ver_financeiro,
      // Se a sangria e o suprimento DE QUEM ABRE pedem a senha de quem libera — a regra da gravação (`pedeSenhaNoCaixa`).
      { id: user.colaboradorId, perfil: user.categoria },
    );
  }

  // O último turno fechado deste caixa (frente do caixa, 22/12/2026): a tela de abrir avisa que ele fechou sem contar alguma
  // forma. Só o número, a hora e quais formas — nenhum valor. O do balcão é o do terminal; o do delivery, o da empresa.
  @Get('caixa/anterior')
  @OperadorDeCaixa()
  caixaAnterior(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @Query('origem') origem?: string,
  ) {
    return this.service.caixaAnterior(user.tenantId, origem === 'delivery' ? 'delivery' : 'pdv', terminalId);
  }

  @Post('caixa/abrir')
  @OperadorDeCaixa()
  abrirCaixa(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: any,
  ) {
    // Só o que a tela manda (V158): o troco e a origem. O terminal vem do contexto de quem abre, nunca do corpo.
    return this.service.abrirSessao(
      user.tenantId,
      user.colaboradorId,
      { valorAbertura: dto?.valorAbertura, origem: dto?.origem, terminalId },
      user.categoria,
    );
  }

  @Post('caixa/movimentar')
  @OperadorDeCaixa()
  movimentarCaixa(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: any,
  ) {
    return this.service.movimentarCaixa(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      { ...dto, terminalId },
    );
  }

  // ----- Formas de pagamento (cadastro) — leitura liberada ao operador. -----
  @Get('formas-pagamento')
  @OperadorDeCaixa()
  formasPagamento(@CurrentUser() user: AuthUser) {
    return this.service.listarFormasPagamento(user.tenantId);
  }

  @Post('formas-pagamento')
  @Roles('presidente', 'gerente')
  @RequirePerm('formas_pagamento')
  criarFormaPagamento(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.criarFormaPagamento(user.tenantId, dto, user.categoria);
  }

  @Patch('formas-pagamento/:id')
  @Roles('presidente', 'gerente')
  @RequirePerm('formas_pagamento')
  atualizarFormaPagamento(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.atualizarFormaPagamento(user.tenantId, id, dto, user.categoria);
  }

  @Delete('formas-pagamento/:id')
  @Roles('presidente', 'gerente')
  @RequirePerm('formas_pagamento')
  removerFormaPagamento(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.removerFormaPagamento(user.tenantId, id);
  }

  @Post('formas-pagamento/:id/ativa')
  @Roles('presidente', 'gerente')
  @RequirePerm('formas_pagamento')
  ativarFormaPagamento(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.setFormaPagamentoAtiva(user.tenantId, id, exigirBooleano(dto?.ativo, 'ativo'), user.categoria);
  }

  // Config do caixa: liberar sangria/suprimento pelo atendente (presidente).
  @Get('caixa/config')
  @OperadorDeCaixa()
  configCaixa(@CurrentUser() user: AuthUser) {
    return this.service.getConfigCaixa(user.tenantId);
  }

  @Post('caixa/config/livre')
  @Roles('presidente')
  setCaixaLivre(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setCaixaLivre(user.tenantId, exigirBooleano(dto?.ativo, 'ativo'));
  }

  @Post('caixa/fechar')
  @OperadorDeCaixa()
  fecharCaixa(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @UnidadeAtual() atual: string | null,
    @Body() dto: any,
  ) {
    return this.service.fecharSessao(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      // `unidadeAtual` vem SEMPRE do contexto de quem fecha, nunca do corpo.
      { ...dto, terminalId, unidadeAtual: atual },
    );
  }

  // Pedidos ainda não baixados na hora de fechar o turno: entregas (turno do delivery) ou
  // retiradas (turno do balcão). A tela mostra ANTES da contagem.
  @Get('caixa/pendencias')
  @OperadorDeCaixa()
  pendenciasDoTurno(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('origem') origem?: string,
  ) {
    return this.service.pendenciasDoTurno(user.tenantId, atual, origem, user.categoria);
  }

  // Baixa administrativa das pendências paradas há mais de 24 h — só gerente e presidente
  // (o @Roles da classe), auditada. Não baixa estoque, não mexe no caixa, não avisa canal.
  @Post('caixa/pendencias/baixar-antigas')
  baixarPendenciasAntigas(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: any,
  ) {
    return this.service.baixarPendenciasAntigas(user.tenantId, user.colaboradorId, user.categoria, atual, dto?.origem);
  }

  // Relatório de fechamentos de caixa (só gestão) — permissão "turnos".
  @Get('caixa/fechamentos')
  @Roles('presidente', 'gerente')
  @RequirePerm('turnos')
  fechamentos(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    // O faturamento do turno é só do presidente (pedido do dono, 29/12/2026): o gerente recebe a lista sem ele.
    return this.service.fechamentos(user.tenantId, inicio, fim, atual, user.categoria === 'presidente');
  }

  // As vendas de um turno, para a gaveta do fechamento — só o presidente.
  @Get('caixa/:id/vendas')
  @Roles('presidente')
  @RequirePerm('turnos')
  vendasDoTurno(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.vendasDoTurno(user.tenantId, id, atual);
  }

  // As sangrias e os suprimentos do turno, com o motivo e quem deu a permissão, para a mesma gaveta (pedido do dono, 31/12/2026).
  @Get('caixa/:id/movimentos')
  @Roles('presidente', 'gerente')
  @RequirePerm('turnos')
  movimentosDoTurno(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.movimentosDoTurno(user.tenantId, id, atual);
  }

  // Verificador de reconciliação (P3): recomputa o esperado do ledger imutável e
  // compara com o gravado no fechamento; divergência gera alerta em auditoria.
  // Só leitura — não corrige nada. Dado financeiro sensível → só presidente/C&O.
  @Post('caixa/:id/reconciliar')
  @Roles('presidente')
  @RequirePerm('turnos')
  reconciliarCaixa(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.reconciliarSessao(user.tenantId, id, user.colaboradorId);
  }
}
