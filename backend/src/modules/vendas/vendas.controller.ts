import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePerm, RequirePermUmaDe } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { temUmaDe } from '../../auth/permissoes';
import { VendasService } from './vendas.service';
import { VendaBalcaoDto } from './dto/venda-balcao.dto';
import { exigirBooleano } from '../../common/exigir';
import { lerConsultaDasRetiradas, pedePagina } from './consulta-das-retiradas';

/** Chegou pela área "Delivery" (Delivery › Cupons) e não tem nenhuma das do balcão: só mexe em venda de pedido de entrega. */
const soDoDelivery = (u: AuthUser) => u.categoria !== 'presidente' && !temUmaDe(u.permissoes, ['pdv', 'mesas', 'cupons']);

// PDV — operador de balcão. Guarda de perfil no servidor: as áreas pdv/mesas/cupons
// exigem a permissão do perfil (@RequirePerm). Sem @RequirePerm/@Roles no método,
// segue liberado a qualquer autenticado (config/leituras auxiliares do PDV).
// Módulo "Mesas e comandas" (@RequireModulo('mesas')): desligado, ninguém LISTA nem ABRE mesa ou
// comanda. Fechar, cancelar e o acerto do salão seguem de fora de propósito: `comandas/:id/cancelar`
// é a rota que cancela QUALQUER venda (tela de cupons), e o que já estava aberto precisa poder fechar.
@Controller('vendas')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class VendasController {
  constructor(private readonly service: VendasService) {}

  @Post('balcao')
  @RequirePerm('pdv')
  balcao(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: VendaBalcaoDto,
  ) {
    return this.service.vendaBalcao(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      dto,
      terminalId,
    );
  }

  // Atacado (mig 185): preview do split imediato/encomenda por item, dado o
  // estoque disponível. Só leitura — não vende nem baixa. A venda em si manda
  // `encomendaDataEntrega` no /balcao para efetivar a encomenda do excedente.
  @Post('atacado/preview')
  @RequirePerm('pdv')
  previewAtacado(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    // A variação e as escolhas de cada linha (EST-R4-03, rodada 5): a reserva usa a MESMA composição da baixa.
    @Body() dto: { itens: { produtoId: string; quantidade: number; variacaoId?: string; complementos?: string[] }[] },
  ) {
    // Pela loja da sessão (mig 253). O escopo que existia antes filtrava uma coluna que
    // ainda não existia em `movimento_estoque` e foi removido (#514); agora a coluna existe
    // e a disponibilidade é a do estoque desta loja, não o das duas somado.
    return this.service.preverEncomendaAtacado(user.tenantId, dto.itens ?? [], atual);
  }

  // ----- Mesas (Fase F2) -----
  @Get('mesas')
  @RequirePerm('mesas')
  @RequireModulo('mesas')
  listarMesas(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeAtual: string | null,
    @Query('unidadeId') unidadeId?: string,
  ) {
    return this.service.listarMesas(
      user.tenantId,
      (user.categoria === 'presidente' ? unidadeId || unidadeAtual : unidadeAtual) || undefined,
    );
  }

  @Post('mesas')
  @RequirePerm('mesas')
  @RequireModulo('mesas')
  abrirMesa(
    @CurrentUser() user: AuthUser,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null,
  ) {
    return this.service.abrirMesa(user.tenantId, user.colaboradorId, dto, terminalId);
  }

  @Get('mesas/:id')
  @RequireModulo('mesas')
  getMesa(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    // ERR-645 (rodada 7, MIS-B-02): a mesa de outra loja é "não encontrada" para quem tem loja; o presidente abre qualquer uma.
    return this.service.getMesa(user.tenantId, id, user.categoria === 'presidente' ? null : atual);
  }

  @Post('mesas/:id/comandas')
  @RequirePerm('mesas')
  @RequireModulo('mesas')
  abrirComandaNaMesa(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.abrirComandaNaMesa(user.tenantId, user.colaboradorId, id, dto);
  }

  @Post('mesas/:id/fechar')
  @RequirePerm('mesas')
  fecharMesa(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null,
  ) {
    return this.service.fecharMesa(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      dto,
      terminalId,
    );
  }

  // ----- Mesas & comandas -----
  @Get('comandas')
  @RequirePerm('mesas')
  @RequireModulo('mesas')
  listarComandas(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    // ERR-645 (rodada 7, MIS-B-02): a loja de quem pede (e as "da rede"); o presidente, a loja escolhida ou todas — como as mesas.
    return this.service.listarComandas(user.tenantId, atual);
  }

  @Post('comandas')
  @RequirePerm('mesas')
  @RequireModulo('mesas')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: any) {
    // Sem loja no corpo → a loja atual do usuário. Comanda SEM loja é "da rede": desce para os
    // servidores de TODAS as lojas e fica fora do CMV por loja (reproduzido set/2026).
    return this.service.abrirComanda(user.tenantId, user.colaboradorId, { ...dto, unidadeId: dto?.unidadeId ?? atual ?? undefined });
  }

  @Get('comandas/:id')
  getComanda(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    // ERR-645 (rodada 7, MIS-B-02): a comanda de outra loja (itens, valores, CPF) é "não encontrada" para quem tem loja.
    return this.service.getComanda(user.tenantId, id, user.categoria === 'presidente' ? null : atual);
  }

  @Post('comandas/:id/itens')
  @RequirePerm('mesas')
  adicionarItem(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null,
  ) {
    return this.service.adicionarItem(user.tenantId, user.colaboradorId, id, dto, terminalId);
  }

  @Delete('comandas/itens/:itemId')
  @RequirePerm('mesas')
  removerItem(@CurrentUser() user: AuthUser, @Param('itemId') itemId: string, @Body() dto: any) {
    return this.service.removerItem(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      itemId,
      dto?.justificativa,
    );
  }

  // D1: excluir mesa vazia.
  @Delete('mesas/:id')
  @RequirePerm('mesas')
  excluirMesa(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.excluirMesa(user.tenantId, user.colaboradorId, id);
  }

  // D2: relatório de retiradas de item (gestão) — permissão "cancelamentos".
  // Com `busca`, `situacao`, `operador`, `apos` ou `limite` (REL-R1-19), a lista em PÁGINAS, com os filtros aplicados aqui e o total:
  // `{ itens, total, filtrados, contagens, operadores, proxima }`. Sem nenhum deles, a lista de sempre (as 300 mais recentes) — a
  // que o Mister e a tela de versão anterior leem.
  @Get('remocoes')
  @UseGuards(RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('cancelamentos')
  remocoes(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
    @Query('busca') busca?: string,
    @Query('situacao') situacao?: string,
    @Query('operador') operador?: string,
    @Query('apos') apos?: string,
    @Query('limite') limite?: string,
  ) {
    const q = { busca, situacao, operador, apos, limite };
    if (!pedePagina(q)) return this.service.remocoesItens(user.tenantId, inicio, fim, atual);
    return this.service.remocoesItensPagina(user.tenantId, inicio, fim, lerConsultaDasRetiradas(q), atual);
  }

  @Post('comandas/:id/fechar')
  @RequirePerm('mesas')
  fechar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null,
  ) {
    return this.service.fecharComanda(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      dto,
      terminalId,
    );
  }

  // ----- Acerto de contas do sub-PDV de salão (mig 143) -----
  // A fila do caixa: mesas fechadas no salão cujo dinheiro ainda não chegou.
  @Get('acertos')
  @RequirePerm('mesas')
  acertos(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @UnidadeAtual() unidadeId: string | null,
  ) {
    return this.service.listarAcertos(user.tenantId, terminalId, unidadeId);
  }

  // O caixa conferiu e recebeu: o valor entra na gaveta agora.
  @Post('acertos/:id/baixar')
  @RequirePerm('mesas')
  baixarAcerto(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { recebidoCentavos?: number; observacao?: string },
    @TerminalAtual() terminalId: string | null,
  ) {
    return this.service.baixarAcerto(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      dto ?? {},
      terminalId,
    );
  }

  // ----- Config do PDV (cancelamento configurável) -----
  @Get('config')
  config(@CurrentUser() user: AuthUser) {
    return this.service.getConfig(user.tenantId);
  }

  @Post('config/cancelamento-livre')
  @UseGuards(RolesGuard)
  @Roles('presidente')
  setCancelamentoLivre(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setCancelamentoLivre(user.tenantId, exigirBooleano(dto?.ativo, 'ativo'));
  }

  // ----- Cupons & cancelamento -----
  @Get('cupons')
  @RequirePerm('cupons')
  cupons(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.service.listarCupons(user.tenantId, unidadeId);
  }

  // Os pedidos de cancelamento em aberto (mig 626): quem não cancela sozinho pede; o gerente ou o presidente responde. Antes de
  // :id, como a busca.
  @Get('cupons/pedidos-de-cancelamento')
  @RequirePerm('cupons')
  pedidosDeCancelamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.service.pedidosDeCancelamento(user.tenantId, unidadeId);
  }

  // Pede do próprio caixa também ("Buscar / cancelar cupom" do Balcão) e de Delivery › Cupons: basta uma das áreas.
  @Post('cupons/:id/pedir-cancelamento')
  @RequirePermUmaDe('pdv', 'mesas', 'cupons', 'delivery')
  async pedirCancelamento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    if (soDoDelivery(user)) await this.service.exigirVendaDeEntrega(user.tenantId, id);
    return this.service.pedirCancelamento(user, unidadeId, id, dto?.motivo);
  }

  // O gestor recusa; quem pediu desiste (o serviço confere qual dos dois).
  @Post('cupons/:id/tirar-pedido-de-cancelamento')
  @RequirePermUmaDe('pdv', 'mesas', 'cupons', 'delivery')
  async tirarPedidoDeCancelamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Param('id') id: string) {
    if (soDoDelivery(user)) await this.service.exigirVendaDeEntrega(user.tenantId, id);
    return this.service.tirarPedidoDeCancelamento(user, unidadeId, id);
  }

  // Busca por senha ("42" ou "B-42") — precisa vir ANTES de :id p/ não ser capturada pela rota. Com `lista=1`, todas as vendas do balcão
  // com aquela senha; sem ela (a tela aberta antes da atualização), só a mais nova, já aberta.
  @Get('cupons/busca')
  @RequirePermUmaDe('pdv', 'mesas', 'cupons')
  buscarCupom(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Query('senha') senha: string,
    @Query('lista') lista?: string,
  ): Promise<unknown> {
    return lista === '1'
      ? this.service.buscarCupons(user.tenantId, unidadeId, senha)
      : this.service.buscarCupomPorSenha(user.tenantId, unidadeId, senha);
  }

  @Get('cupons/:id')
  cupom(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getCupom(user.tenantId, id);
  }

  // As partes de cada item da venda (o lanche, a batata, a bebida do trio) para a perda do cancelamento — pedido do dono,
  // 06/12/2026. A mesma permissão de quem cancela (`comandas/:id/cancelar`).
  @Get('cupons/:id/perda/partes')
  @RequirePermUmaDe('pdv', 'mesas', 'cupons', 'delivery')
  partesDaPerda(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.partesDaPerda(user.tenantId, id);
  }

  // Reimprime a 2ª via do comprovante (via do cliente) na impressora 'cupom'.
  @Post('cupons/:id/reimprimir')
  @RequirePerm('cupons')
  reimprimirCupom(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null,
  ) {
    // Sem impressora escolhida: a de cupom do PC que pediu (terminal pareado) — ERR-247.
    return this.service.reimprimirCupom(user.tenantId, user.colaboradorId, id, dto?.equipamentoId ?? null, terminalId);
  }

  // O botão está em Cupons, no "Buscar / cancelar cupom" do Balcão e em Delivery › Cupons: basta uma das áreas (pedido do dono, 26/12/2026 — só com
  // "Mesas" a Execução nem chegava ao aviso). Quem decide se a pessoa cancela sozinha é o serviço: o gestor, o cancelamento livre ou a
  // senha de quem libera.
  @Post('comandas/:id/cancelar')
  @RequirePermUmaDe('pdv', 'mesas', 'cupons', 'delivery')
  async cancelar(
    @CurrentUser() user: AuthUser,
    @TerminalAtual() terminalId: string | null,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    if (soDoDelivery(user)) await this.service.exigirVendaDeEntrega(user.tenantId, id);
    return this.service.cancelar(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      dto,
      terminalId, // o estorno entra no caixa deste terminal (como a venda)
    );
  }
}
