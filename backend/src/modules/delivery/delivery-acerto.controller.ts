import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { DeliveryService } from './delivery.service';
import { AcertoEntregadorService } from './acerto-entregador.service';
import { quemConclui } from './delivery.controller';
import {
  consultaDoAReceber,
  consultaDoRelatorio,
  corpoDaImpressaoDaLista,
  corpoDaImpressaoDoAcerto,
  corpoDaTrocaDeEntregador,
  corpoDoDespachoDeVarios,
  corpoDoRecebimento,
} from './acerto-entregador.porta';

// O ACERTO DO ENTREGADOR, O "QUEM LEVA?" E OS PEDIDOS DO DIA E DO TURNO (frente 2 — `mockups/regem-acerto-entregador.html`,
// aprovado pelo dono em 07/12/2026, AE-1 a AE-15). Quem pode finalizar um pedido no Painel pode receber do entregador e ver os
// pedidos do dia (a mesma permissão `delivery` do "Finalizar" e dos Relatórios de entrega); pagar o entregador continua com o
// gestor, na tela de hoje. Cada corpo e cada consulta passam pela porta (`acerto-entregador.porta.ts`, V158) antes do serviço.
// Roda nos dois lados: no servidor da loja é ele quem recebe (o caixa de entregas é dele) e imprime.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O PC que pediu a impressão (cabeçalho `X-Terminal-Id`): só um id de verdade chega à fila; outro texto = sem terminal. */
const terminal = (t: string | null) => (t && UUID.test(t) ? t : null);

@Controller('delivery')
@UseGuards(JwtAuthGuard, PermissoesGuard)
@RequirePerm('delivery')
export class DeliveryAcertoController {
  constructor(
    private readonly delivery: DeliveryService,
    private readonly acerto: AcertoEntregadorService,
  ) {}

  // ── "Quem leva?" (AE-8, AE-9) ─────────────────────────────────────────────────────────────────────────────────────────────

  /** Os entregadores com o que está em rota com cada um agora ("em rota com 2 (saiu 18:30)" / "na loja") e, do MEI prestador, se
   *  ele está disponível — o pedido é oferecido a ele (`oferta-ao-prestador.controller.ts`). */
  @Get('entregadores-para-despacho')
  entregadoresParaDespacho(@CurrentUser() user: AuthUser) {
    return this.delivery.entregadoresDoQuemLeva(user.tenantId);
  }

  /** O que cada pedido do "Quem leva?" tem a receber na porta (a mesma conta do KDS) e se pode sair sem entregador. */
  @Get('despacho/a-receber')
  aReceberParaDespacho(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query() q: unknown) {
    return this.delivery.aReceberParaDespacho(user.tenantId, atual, consultaDoAReceber(q).pedidos);
  }

  /** Despachar vários de uma vez, com quem leva — uma chamada só (o que não saiu volta com o motivo). */
  @Post('despachar-varios')
  despacharVarios(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    const c = corpoDoDespachoDeVarios(dto);
    return this.delivery.despacharVarios(user.tenantId, c.pedidos, c.entregadorId);
  }

  /** "É do Carlos" / "Trocar o entregador": a troca de quem levou um pedido que já saiu, conferida contra o que a tela viu. */
  @Post('pedidos/:id/trocar-entregador')
  trocarEntregador(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: unknown) {
    return this.delivery.trocarEntregador(user.tenantId, quemConclui(user), id, corpoDaTrocaDeEntregador(dto));
  }

  // ── O acerto (AE-1 a AE-7, AE-10 a AE-13) ─────────────────────────────────────────────────────────────────────────────────

  /** O que cada entregador tem em aberto com a loja (a coluna do Fechamento, o aviso do caixa e o seletor do Painel). */
  @Get('acerto/resumo')
  resumo(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.acerto.resumo(user.tenantId, atual);
  }

  /** A gaveta do acerto de um entregador: as comandas, a soma por forma, as sem entregador e o pago que está com ele. */
  @Get('acerto/entregador/:id')
  doEntregador(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.acerto.doEntregador(user.tenantId, atual, id);
  }

  /** "Receber do entregador": as comandas marcadas, cada uma pelo "Finalizar" de hoje; a resposta diz o que foi feito com cada. */
  @Post('acerto/receber')
  receber(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: unknown) {
    return this.acerto.receber(user.tenantId, quemConclui(user), atual, corpoDoRecebimento(dto));
  }

  /** "Imprimir o acerto": a folha do lote recebido (a mesma na reimpressão), na impressora do caixa deste PC. */
  @Post('acerto/imprimir')
  imprimirAcerto(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: unknown,
  ) {
    const { lote } = corpoDaImpressaoDoAcerto(dto);
    return this.acerto.imprimirAcerto(user.tenantId, atual, terminal(terminalId), quemConclui(user), lote);
  }

  // ── Os pedidos do dia e do turno (AE-15) ──────────────────────────────────────────────────────────────────────────────────

  /**
   * Delivery › Relatórios de entrega › Pedidos: o período, os filtros, as contagens, a soma por forma e a página. A loja é a do
   * `@UnidadeAtual()` (a régua dos relatórios, V48); os valores em R$ só para quem tem "Ver valores em R$" (`ver_financeiro`,
   * a mesma régua do relatório de entregas e dos Relatórios de vendas — V48 c): a rota abre para quem tem "Delivery", e a soma
   * do turno em dinheiro é a conta que a contagem cega do caixa de entregas guarda.
   */
  @Get('relatorio/pedidos')
  relatorioPedidos(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query() q: unknown) {
    return this.acerto.relatorioPedidos(user.tenantId, atual, consultaDoRelatorio(q), !!user.permissoes?.ver_financeiro);
  }

  /** "🖨 Imprimir a lista": todos os pedidos do filtro (não só os da página), na impressora do caixa deste PC — com os valores
   *  só para quem tem "Ver valores em R$", como a tela. */
  @Post('relatorio/pedidos/imprimir')
  imprimirLista(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: unknown,
  ) {
    return this.acerto.imprimirLista(
      user.tenantId,
      atual,
      terminal(terminalId),
      quemConclui(user),
      corpoDaImpressaoDaLista(dto),
      !!user.permissoes?.ver_financeiro,
    );
  }
}
