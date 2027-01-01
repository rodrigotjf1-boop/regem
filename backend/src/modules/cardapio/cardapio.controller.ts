import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Optional,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AdicionalPixService } from './adicional-pix.service';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CardapioService } from './cardapio.service';
import { ClubeService } from '../clube/clube.service';
import { menuParaOPublico } from './menu-publico';
import { freteDaConsulta } from './regras-do-cupom';

/* eslint-disable @typescript-eslint/no-explicit-any */

import { CloudOnly } from '../../common/cloud-only.decorator';
import { exigirBooleano } from '../../common/exigir';
import { CABECALHO_SEGREDO_ROBO, segredoDaChamada } from '../../common/segredo-robo';
import { CABECALHO_CONVERSA } from '../../common/conversa-do-robo';

// Público (sem login): o token na URL identifica o cardápio/loja.
// Cardápio ONLINE = sempre nuvem (cardapioBaseUrl) → não roda no edge.
@Controller('publico/cardapio')
@CloudOnly()
export class CardapioPublicoController {
  constructor(
    private readonly service: CardapioService,
    // O aviso do gateway de um Pix que não é de pedido pode ser do Pix do ADICIONAL (mig 373): ele confere.
    @Optional() private readonly adicionalPix?: AdicionalPixService,
    // O Clube (só nuvem, módulo global): as regras que o banner "Regras do clube" abre (B3).
    @Optional() private readonly clube?: ClubeService,
  ) {}

  /** As regras do clube para o cliente (o banner "Regras do clube" — B3). Sem o Clube ligado, a lista vem vazia. */
  @Get(':token/clube/regras')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  async regrasDoClube(@Param('token') token: string) {
    const cfg = await this.service.resolver(token);
    return { regras: this.clube ? await this.clube.regrasPublicas(cfg.tenantId) : [] };
  }

  /** O aviso que não achou pedido (`naoCorrelacionado`) vai ao Pix do adicional — que confere no gateway, nunca pelo corpo. */
  private async ouDoAdicional(r: any, paymentId: string) {
    if (r?.naoCorrelacionado && this.adicionalPix) return { ...(await this.adicionalPix.confirmarPeloAviso(paymentId)), ...r };
    return r;
  }

  // `?evento=natal` mostra o cardápio como fica naquele evento (a prévia do painel), sem mudar a
  // escolha da loja.
  // Sem a base de conhecimento e as respostas prontas do robô (são para o robô, que as lê com a senha — menu-publico.ts).
  @Get(':token')
  // `?mesa=12` = aberto pelo QR da mesa: no modo mesa, os preços são os do balcão, sem promoção — o que a comanda cobra (mig 609,
  // P-1/P-5). Sem a mesa, o preço do cardápio digital.
  async menu(@Param('token') token: string, @Query('evento') evento?: string, @Query('mesa') mesa?: string) {
    const [menu, fora] = await Promise.all([this.service.menu(token, evento, typeof mesa === 'string' ? mesa : undefined), this.service.foraDosAssistentes(token)]);
    const publico = menuParaOPublico(menu);
    // A loja tirou o cardápio dos assistentes (mig 655): a página sai dos índices de busca e perde os dados para eles. Só vem quando é verdade.
    return fora ? { ...publico, foraDosAssistentes: true } : publico;
  }

  // Beacon anônimo do funil (F4) — best-effort, rate-limitado (sem PII).
  @Post(':token/evento')
  @Throttle({ default: { ttl: 60000, limit: 120 } })
  evento(@Param('token') token: string, @Body() dto: any) {
    return this.service.registrarEvento(token, dto?.sessao, dto?.tipo, dto?.meta);
  }

  // Pedido agendado (mig 455, D4): as janelas de 15 min de um dia para o "Para quando?" (o dia, os dias que dá para
  // escolher, a esgotada marcada). Só leitura; o pedido confere tudo de novo ao chegar.
  @Get(':token/agendado/janelas')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  janelasDoAgendado(@Param('token') token: string, @Query('dia') dia?: string, @Query('tipo') tipo?: string) {
    return this.service.janelasDoAgendadoPublico(token, String(dia ?? '').slice(0, 10), tipo);
  }

  // Rate limit apertado no envio de pedido (endpoint público).
  @Post(':token/pedido')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  pedido(@Param('token') token: string, @Body() dto: any) {
    // `_sistema` é só da rotina da recorrência (pula as regras da encomenda e a área de entrega): o corpo é `any`, então o
    // `whitelist` do ValidationPipe não o tira — quem chama de fora não pode mandá-lo (ERR-470).
    const corpo = dto && typeof dto === 'object' ? { ...dto } : {};
    delete (corpo as any)._sistema;
    return this.service.receberPedido(token, corpo);
  }

  // A rua que o navegador não achou no mapa (C8, 22/12/2026): o checkout confere a entrega pela rua e pelo BAIRRO que o
  // cliente diz — a mesma conta do pedido (`taxaDeEntrega`) e a mesma regra do atendente. Só leitura; o pedido confere de
  // novo ao chegar. Só os três textos do corpo valem (V158); o ponto achado no mapa não volta.
  @Post(':token/entrega')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  entrega(@Param('token') token: string, @Body() dto: any) {
    const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    return this.service.conferirEntregaPublica(token, { rua: texto(dto?.rua, 120), numero: texto(dto?.numero, 20), bairro: texto(dto?.bairro, 80) });
  }

  @Post(':token/cupom')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  cupom(@Param('token') token: string, @Body() dto: any) {
    // O token de Sua conta prova quem usa (o cupom pessoal e o "só aniversariantes" — mig 357). Nunca "telefone verificado".
    // `tipo` e `taxa` (opcionais): o cupom de frete sem taxa para tirar não aparece aplicado (PROMO-R1-45).
    return this.service.validarCupomPublico(
      token,
      dto?.codigo ?? '',
      dto?.subtotal ?? 0,
      dto?.telefone,
      { clienteToken: typeof dto?.clienteToken === 'string' ? dto.clienteToken : undefined },
      freteDaConsulta(dto?.tipo, dto?.taxa),
    );
  }

  // Cupons que o cliente pode usar agora (sugestão no checkout). `tipo` e `taxa` (opcionais): o cupom de frete que não
  // tiraria taxa nenhuma não é sugerido (PROMO-R1-45).
  @Get(':token/cupons-disponiveis')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  cuponsDisponiveis(
    @Param('token') token: string,
    @Query('telefone') telefone?: string,
    @Query('subtotal') subtotal?: string,
    @Query('tipo') tipo?: string,
    @Query('taxa') taxa?: string,
  ) {
    return this.service.cuponsDisponiveis(token, telefone, Number(subtotal) || 0, freteDaConsulta(tipo, taxa));
  }

  // "Peça também": sugestões para o carrinho (produtos = ids no carrinho, csv).
  @Get(':token/peca-tambem')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  pecaTambem(@Param('token') token: string, @Query('produtos') produtos?: string, @Query('mesa') mesa?: string) {
    // `mesa` (o QR da mesa): o preço do balcão, o que a comanda cobra (mig 609).
    return this.service.pecaTambem(token, produtos, typeof mesa === 'string' ? mesa : undefined);
  }

  @Get(':token/pedido/:id')
  status(@Param('token') token: string, @Param('id') id: string, @Query('ref') ref?: string) {
    return this.service.statusPedido(token, id, ref);
  }

  @Post(':token/pedido/:id/pagar')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  pagar(@Param('token') token: string, @Param('id') id: string) {
    return this.service.pagarPedidoPublico(token, id);
  }

  // Público: o cliente cancela a própria encomenda (com estorno do sinal dentro do
  // prazo). `ref` = client_ref do pedido (prova de dono). mig 188/S3.
  // Pedido agendado (mig 455, G6): o cliente muda o horário pela página do pedido (até o preparo começar), com a prova de
  // dono (o `ref` do link ou o token de Sua conta). O servidor confere a janela nova e o limite de novo.
  @Post(':token/pedido/:id/horario')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  mudarHorario(@Param('token') token: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.service.mudarHorarioPublico(token, id, body?.agendamento, body?.clienteToken, body?.ref);
  }

  @Post(':token/pedido/:id/cancelar')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  cancelarEncomenda(
    @Param('token') token: string,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.service.cancelarEncomendaPublico(token, id, body?.clienteToken, body?.ref);
  }

  // Público: recorrências de encomenda do cliente + pausar/retomar/cancelar. mig 190/S5.
  @Get(':token/recorrencias')
  recorrencias(@Param('token') token: string, @Query('ct') ct?: string) {
    return this.service.recorrenciasDoCliente(token, ct);
  }

  @Post(':token/recorrencias/:id/:acao')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  alterarRecorrencia(
    @Param('token') token: string,
    @Param('id') id: string,
    @Param('acao') acao: 'pausar' | 'retomar' | 'cancelar',
    @Body() body: any,
  ) {
    return this.service.alterarRecorrenciaCliente(token, id, body?.clienteToken, acao);
  }

  // Verifica o pagamento sob demanda (consulta o gateway) — o cliente clica
  // "Verificar pagamento" e a página faz polling disto (não depende do webhook).
  @Post(':token/pedido/:id/verificar-pagamento')
  @Throttle({ default: { ttl: 60000, limit: 40 } })
  verificarPagamento(@Param('token') token: string, @Param('id') id: string) {
    return this.service.verificarPagamentoPublico(token, id);
  }

  // Webhook do Mercado Pago (confirmação de PIX). Sem token de loja: correlaciona
  // pelo gateway_payment_id do pedido. Aceita o id no body (data.id) ou na query.
  @Post('pagamento/mercadopago/webhook')
  async mpWebhook(@Body() body: any, @Query() q: any, @Headers() h: any) {
    const paymentId =
      body?.data?.id ?? body?.resource ?? q?.['data.id'] ?? q?.id ?? '';
    // Assinatura (defesa em profundidade): validada só se MP_WEBHOOK_SECRET setado.
    const r = await this.service.webhookMercadoPago(
      String(paymentId || ''),
      h?.['x-signature'],
      h?.['x-request-id'],
    );
    return this.ouDoAdicional(r, String(paymentId || ''));
  }

  // Webhook do PagBank (Orders). Sem token de loja: correlaciona pelo id do pedido
  // (gateway_payment_id). O id do pedido vem no corpo (id / order.id / charges[].order_id).
  @Post('pagamento/pagbank/webhook')
  async pagbankWebhook(@Body() body: any, @Query() q: any) {
    const orderId =
      body?.id ?? body?.order?.id ?? body?.data?.id ?? body?.charges?.[0]?.order_id ?? q?.id ?? '';
    return this.ouDoAdicional(await this.service.webhookPagBank(String(orderId || '')), String(orderId || ''));
  }

  @Get(':token/pontos')
  pontos(@Param('token') token: string, @Query('ct') ct?: string) {
    return this.service.pontosPublico(token, ct);
  }

  @Get(':token/promos')
  promos(@Param('token') token: string) {
    return this.service.promosPublico(token);
  }

  // Resgata um prêmio de fidelidade disponível.
  @Post(':token/fidelidade/resgatar')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  resgatar(@Param('token') token: string, @Body() dto: any) {
    return this.service.resgatarFidelidade(token, dto?.resgateId ?? '', dto?.clienteToken);
  }

  // Prêmios resgatados, prontos para abater no próximo pedido.
  @Get(':token/fidelidade/premios')
  premios(@Param('token') token: string, @Query('ct') ct?: string) {
    return this.service.premiosFidelidade(token, ct);
  }

  // Saldo de cashback do cliente.
  @Get(':token/cashback')
  cashback(@Param('token') token: string, @Query('ct') ct?: string) {
    return this.service.cashbackSaldoPublico(token, ct);
  }

  // Troca pontos de cashback por um produto (gera vale). `chave` (opcional): a intenção do toque — o reenvio devolve o 1º vale.
  @Post(':token/cashback/resgatar')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  cashbackResgatar(@Param('token') token: string, @Body() dto: any) {
    return this.service.cashbackResgatarProduto(token, dto?.clienteToken, dto?.produtoId ?? '', dto?.chave);
  }

  // Pedidos recentes do cliente (identificado pelo token do cliente).
  @Get(':token/pedidos')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  pedidosTelefone(@Param('token') token: string, @Query('ct') ct?: string) {
    return this.service.pedidosPorTelefone(token, ct);
  }

  // Último pedido do cliente (card do topo, com imagem dos produtos).
  @Get(':token/ultimo-pedido')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ultimoPedido(@Param('token') token: string, @Query('ct') ct?: string) {
    return this.service.ultimoPedidoPublico(token, ct);
  }

  // Handoff: o robô abre um chamado de atendimento para a loja — SÓ o robô (n8n), com a senha dele no
  // cabeçalho `x-regem-robo-segredo` (ou `secret` no corpo, fluxos antigos). O chamado aberto cala o robô
  // no número: sem a senha, qualquer um com o token público calaria o robô para um cliente (ERR-320).
  @Post(':token/atendimento')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  atendimento(
    @Param('token') token: string,
    @Body() dto: any,
    @Headers(CABECALHO_SEGREDO_ROBO) segredo?: string,
    // A ficha da conversa (16/11): com ela, o caso abre no telefone dela — nunca no que a IA escreveu (V79).
    @Headers(CABECALHO_CONVERSA) ficha?: string,
  ) {
    return this.service.abrirAtendimento(token, dto, segredoDaChamada(segredo, dto?.secret), ficha);
  }
}

// Gestão (JWT).
@Controller('cardapio')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class CardapioController {
  constructor(private readonly service: CardapioService) {}

  @Get('config')
  @RequirePerm('loja')
  config(@CurrentUser() user: AuthUser) {
    return this.service.getConfig(user.tenantId, null);
  }

  // Pedido agendado (mig 455, G6): as janelas de um dia para "Mudar o horário" no painel do Delivery (sem contar o próprio
  // pedido na ocupação) e a mudança pela loja — a qualquer momento antes de sair, com quem mudou na auditoria.
  @Get('agendado/janelas')
  @RequirePerm('delivery')
  janelasDoAgendado(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('dia') dia?: string,
    @Query('tipo') tipo?: string,
    @Query('pedidoId') pedidoId?: string,
  ) {
    const id = /^[0-9a-f-]{36}$/i.test(String(pedidoId ?? '')) ? String(pedidoId) : undefined;
    return this.service.janelasDoAgendadoDaLoja(user.tenantId, atual, String(dia ?? '').slice(0, 10), tipo, id);
  }

  @Patch('agendado/:id/horario')
  @RequirePerm('delivery')
  mudarHorarioDoAgendado(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: any,
  ) {
    return this.service.mudarHorarioDaLoja(user.tenantId, atual, id, dto?.agendamento, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  @Put('config')
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  setConfig(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setConfig(user.tenantId, dto?.unidadeId ?? null, dto, user.categoria, user.colaboradorId);
  }

  // Regras de sinal da encomenda por faixa de quantidade (mig 187).
  @Get('encomenda/regras-sinal')
  @RequirePerm('loja')
  regrasSinal(@CurrentUser() user: AuthUser) {
    return this.service.regrasSinalDe(user.tenantId, null);
  }

  @Put('encomenda/regras-sinal')
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  setRegrasSinal(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setRegrasSinal(user.tenantId, dto?.unidadeId ?? null, dto?.regras ?? []);
  }

  // Auto-pausa por esgotamento de estoque (gestão do cardápio).
  @Get('auto-pausa')
  @RequirePerm('loja')
  autoPausa(@CurrentUser() user: AuthUser) {
    return this.service.autoPausaConfig(user.tenantId);
  }

  @Post('auto-pausa')
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  setAutoPausa(@CurrentUser() user: AuthUser, @Body() dto: { ativo?: boolean }) {
    return this.service.setAutoPausa(user.tenantId, exigirBooleano(dto?.ativo, 'ativo'));
  }

  @Get('bairros')
  @RequirePerm('loja')
  bairros(@CurrentUser() user: AuthUser) {
    return this.service.listarBairros(user.tenantId, null);
  }

  @Put('bairros')
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  setBairros(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setBairros(user.tenantId, dto?.unidadeId ?? null, dto?.bairros ?? []);
  }

  // Área de entrega DESENHADA no mapa (mig 425): a lista inteira de uma vez (1 request — a ordem da lista é a prioridade).
  @Get('areas-entrega')
  @RequirePerm('loja')
  areasEntrega(@CurrentUser() user: AuthUser) {
    return this.service.listarAreas(user.tenantId);
  }

  @Put('areas-entrega')
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  setAreasEntrega(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setAreas(user.tenantId, dto?.unidadeId ?? null, dto?.areas, { id: user.colaboradorId, perfil: user.categoria });
  }

  @Get('banners')
  @RequirePerm('loja')
  banners(@CurrentUser() user: AuthUser) {
    return this.service.listarBanners(user.tenantId);
  }

  @Put('banners')
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  setBanners(@CurrentUser() user: AuthUser, @Body() dto: any) {
    // `lidos`: os ids da lista que a tela leu (PROMO-R1-20/21) — sem eles, 400; com a lista mudada no meio, 409.
    return this.service.setBanners(user.tenantId, dto?.unidadeId ?? null, dto?.banners ?? [], dto?.lidos, user.colaboradorId ?? null);
  }

  @Get('cupons')
  @RequirePerm('cupons')
  cupons(@CurrentUser() user: AuthUser) {
    return this.service.listarCupons(user.tenantId);
  }

  @Post('cupons')
  @Roles('presidente', 'gerente')
  @RequirePerm('cupons')
  criarCupom(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.criarCupom(user.tenantId, dto?.unidadeId ?? null, dto, user.colaboradorId ?? null);
  }

  @Delete('cupons/:id')
  @Roles('presidente', 'gerente')
  @RequirePerm('cupons')
  removerCupom(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.removerCupom(user.tenantId, id);
  }
}
