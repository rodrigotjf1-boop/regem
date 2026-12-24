import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { Roles } from '../../auth/roles.decorator';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { NIL_UUID, UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ProducaoPedidoService } from './producao-pedido.service';
import { lerLadoDoToque, lerRevisaoDoCartao } from './revisao-do-cartao';
import { lerPedidoDoFinalizar } from './finalizar-todos';

/* eslint-disable @typescript-eslint/no-explicit-any */
const GESTOR = ['presidente', 'gerente', 'supervisao'];
/** Quem fez, para a auditoria do KDS. */
const ator = (user: AuthUser) => ({ id: user.colaboradorId, perfil: user.categoria });

/**
 * ERR-646 (rodada 7, MIS-B-01): a loja em que um ajuste por loja (cores, senha) é GRAVADO. O presidente escolhe (a do corpo, ou
 * null = o padrão da empresa); quem tem loja grava SÓ na sua — nunca em outra nem no padrão da empresa. Sem loja definida: recusa.
 */
export function lojaDoAjuste(user: AuthUser, atual: string | null, pedida: unknown): string | null {
  const doCorpo = typeof pedida === 'string' && pedida ? pedida : null;
  // O presidente, e a empresa de UMA loja só (`atual` null = a única, marcada pelo UnidadeUnicaInterceptor): como antes.
  if (user.categoria === 'presidente' || atual === null) return doCorpo;
  if (atual === NIL_UUID) throw new ForbiddenException('Seu cadastro não tem loja: peça ao presidente para ajustar.');
  return atual;
}

// Produção (Fase F1). Ver decisoes-design. KDS informa/avança; PDV é dono do ciclo.
@Controller('producao')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class ProducaoPedidoController {
  constructor(private readonly service: ProducaoPedidoService) {}

  // ----- KDS (operacional): fila por setor + avanço de status -----
  // Módulo KDS ativável: presidente desliga → a fila do KDS é cortada no servidor.
  // `agora` (KDS-R1-20, aditivo): a hora do servidor, para a tela corrigir o relógio do aparelho — a TV adiantada marcava o
  // agendado como atrasado.
  @Get('fila')
  @RequireModulo('kds')
  async fila(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeAtual: string | null,
    @Query('setorId') setorId?: string,
    @Query('unidadeId') unidadeId?: string,
    @Query('canal') canal?: string,
    @Query('equipamentoId') equipamentoId?: string,
  ) {
    const fila = await this.service.filaKds(user.tenantId, {
      setorId: setorId || undefined,
      // Só o presidente pode escolher a unidade via query; os demais ficam na sua.
      unidadeId: (user.categoria === 'presidente' ? unidadeId || unidadeAtual : unidadeAtual) || undefined,
      canal: canal || undefined,
      equipamentoId: equipamentoId || undefined,
    });
    return { ...fila, agora: new Date().toISOString() };
  }

  // Só o KDS avança o cartão — com o módulo KDS desligado, a fila já responde 403 e o avanço também (auditoria do KDS,
  // 11/11/2026: avançar mandava "pronto" ao canal mesmo com o módulo desligado). `de` = a etapa que a tela viu; o
  // `escopo` que a tela mandava não decide mais nada (quem diz se é o KDS de entrega é o cadastro do `equipamentoId`).
  @Post('pedidos/:id/avancar')
  @RequireModulo('kds')
  avancar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    const de = typeof dto?.de === 'string' ? dto.de : undefined;
    const equipamentoId = typeof dto?.equipamentoId === 'string' && dto.equipamentoId ? dto.equipamentoId : undefined;
    // `revisao` = o conteúdo que a tela mostrava (KDS-R6-01): o cartão alterado depois da leitura não avança calado.
    // `lado` = a metade da tela dividida em que o cartão estava (vai na passagem do cartão).
    return this.service.avancar(
      user.tenantId, user.colaboradorId, id, undefined, equipamentoId, de, lerRevisaoDoCartao(dto), undefined, lerLadoDoToque(dto),
    );
  }

  // Pedido ALTERADO (mig 362): a cozinha tocou em "Visto" no cartão — o aviso grande e o som param, o item tirado sai.
  @Post('pedidos/:id/visto')
  @RequireModulo('kds')
  visto(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('evento') evento?: unknown) {
    return this.service.marcarVisto(user.tenantId, id, { nome: user.nome ?? null }, evento);
  }

  // Limpa a tela do KDS: avança TODOS os cards ativos num só request (evita o 429 do
  // loop cliente). Mesmos filtros da fila (canal/setor/KDS).
  @Post('fila/limpar')
  @RequireModulo('kds')
  limpar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeAtual: string | null,
    @Body() dto: any,
  ) {
    // Os cartões que a tela MOSTRA (sub-filtro e etapa): só eles saem (auditoria do KDS, 11/11/2026) — cada um com a etapa,
    // a estação e a revisão que a tela viu (KDS-R1-43: o cartão que outra tela iniciou no meio fica e volta como parado).
    // Acima do limite, 400 antes de avançar qualquer um (KDS-R1-51: antes a lista era cortada em 500, calada).
    const { ids, cartoes } = lerPedidoDoFinalizar(dto);
    return this.service.limparFila(user.tenantId, user.colaboradorId, {
      canal: dto?.canal || undefined,
      setorId: dto?.setorId || undefined,
      equipamentoId: dto?.equipamentoId || undefined,
      ids,
      vistos: cartoes,
      unidadeId:
        (user.categoria === 'presidente' ? dto?.unidadeId || unidadeAtual : unidadeAtual) || undefined,
    }, user.categoria);
  }

  // Histórico do KDS: quem limpou a fila, cancelou pedido, mudou etapas/destinos ou mexeu nos
  // alertas (vem da auditoria). Mesmo acesso da fila; só da loja de quem consulta.
  @Get('historico')
  @RequireModulo('kds')
  historico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null) {
    return this.service.historicoKds(user.tenantId, unidadeAtual);
  }

  // ----- PDV (atendente é dono): consultar + cancelar em produção -----
  @Get('pedidos')
  pedidos(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeAtual: string | null,
    @Query('unidadeId') unidadeId?: string,
  ) {
    return this.service.filaPdv(user.tenantId, {
      unidadeId: (user.categoria === 'presidente' ? unidadeId || unidadeAtual : unidadeAtual) || undefined,
    });
  }

  @Post('pedidos/:id/cancelar')
  cancelar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.cancelarPedido(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      dto?.motivo,
    );
  }

  // ----- Cozinha em estações (entrega 1): as telas de KDS da loja e os produtos de cada uma -----
  // A lista das telas é de quem usa o KDS (a de equipamentos pede gerente): o "Este KDS" do aparelho da cozinha.
  @Get('kds/telas')
  @RequireModulo('kds')
  telasKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null) {
    return this.service.telasDeKds(user.tenantId, unidadeAtual);
  }

  // A Rota da cozinha (onda 2 da auditoria do KDS, mig 410): a ordem das etapas, o "vai para" e a impressão de cada KDS da
  // loja num lugar só. Gerência, como os produtos e o lugar no fluxo de cada KDS.
  @Get('kds/rota')
  @RequireModulo('kds')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  rotaKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null) {
    return this.service.rotaDaCozinha(user.tenantId, unidadeAtual);
  }

  @Put('kds/rota')
  @RequireModulo('kds')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  salvarRotaKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null, @Body() dto: any) {
    return this.service.salvarRotaDaCozinha(user.tenantId, ator(user), unidadeAtual, dto);
  }

  // "Por onde o pedido passa?": o roteamento de verdade de um produto nesta loja (só leitura).
  @Get('kds/rota/simular')
  @RequireModulo('kds')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  simularRotaKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null, @Query('produtoId') produtoId: string) {
    return this.service.simularRotaDoProduto(user.tenantId, unidadeAtual, produtoId);
  }

  // Os códigos do teclado do KDS (mig 599; pedido do dono, 20/12/2026): Configurações › Produção & KDS › "Códigos do
  // teclado". O presidente sempre; o gerente só com a permissão "Como cada KDS abre" — o código muda a tela mesmo com as
  // opções fixadas, então quem o define é quem pode fixá-las. A tela do KDS os recebe junto da fila.
  @Get('kds/codigos')
  @Roles('presidente', 'gerente')
  @RequirePerm('kds_abertura')
  codigosKds(@CurrentUser() user: AuthUser) {
    return this.service.codigosDoTeclado(user.tenantId);
  }

  @Put('kds/codigos')
  @Roles('presidente', 'gerente')
  @RequirePerm('kds_abertura')
  setCodigosKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null, @Body() dto: unknown) {
    return this.service.salvarCodigosDoTeclado(user.tenantId, ator(user), unidadeAtual, dto);
  }

  @Get('kds/:id/produtos')
  @RequireModulo('kds')
  produtosKds(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.produtosDoKds(user.tenantId, id);
  }

  // "Configurar este KDS": a lista inteira dos produtos que ele mostra (gerência, como os destinos do Direcionamento).
  @Put('kds/:id/produtos')
  @RequireModulo('kds')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  setProdutosKds(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.setProdutosDoKds(user.tenantId, id, dto?.produtoIds, ator(user));
  }

  // ----- Cozinha em estações (entrega 2): o lugar no fluxo e o KDS de despacho -----
  // "Configurar este KDS" › Lugar no fluxo: estação (com "vai para") ou despacho. Gerência, como os produtos.
  @Put('kds/:id/fluxo')
  @RequireModulo('kds')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  // A loja escolhida no topo: o "vai para" do KDS da REDE numa empresa com várias lojas é o desta loja (KDS-R2-02).
  setFluxoKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.setFluxoDoKds(user.tenantId, id, dto, ator(user), unidadeAtual);
  }

  // Os avisos que este KDS recebe (aba "Avisos" do ⚙; onda 2 da auditoria do KDS, mig 408). Gerência, como os produtos e
  // o lugar no fluxo — a tela mostra a escolha a todos e só deixa mudar quem tem a permissão.
  @Put('kds/:id/avisos')
  @RequireModulo('kds')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  setAvisosKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.salvarAvisosDoKds(user.tenantId, ator(user), id, dto, unidadeAtual);
  }

  // Como este KDS abre (mig 547; pedido do dono, 02/12/2026): Configurações › Produção & KDS › Telas de KDS. O presidente
  // sempre; o gerente só com a permissão "Como cada KDS abre" liberada pelo presidente no perfil (o `@Roles` barra a
  // supervisão e a execução mesmo com a chave ligada; o `PermissoesGuard` deixa o presidente passar sempre).
  @Put('kds/:id/abertura')
  @RequireModulo('kds')
  @Roles('presidente', 'gerente')
  @RequirePerm('kds_abertura')
  setAberturaKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeAtual: string | null, @Param('id') id: string, @Body() dto: unknown) {
    return this.service.salvarAberturaDoKds(user.tenantId, ator(user), user.nome ?? null, id, dto, unidadeAtual);
  }

  // "Liberar com a senha do gerente" na tela do KDS (quem está logado — o cozinheiro): a senha de um gerente ou do presidente
  // libera, só naquela tela e até fechar, as opções que o presidente configurou. Tentativas apertadas como as do login.
  @Post('kds/:id/liberar-tela')
  @RequireModulo('kds')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  liberarTelaKds(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('senha') senha: unknown) {
    return this.service.liberarTelaDoKds(user.tenantId, id, senha, { id: user.colaboradorId, perfil: user.categoria, nome: user.nome ?? null });
  }

  // A fila do despacho: um cartão por pedido, com o andamento de cada estação. Mesmo acesso da fila do KDS; a loja de quem
  // consulta (só o presidente escolhe outra).
  @Get('kds/:id/despacho')
  @RequireModulo('kds')
  async filaDespacho(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeAtual: string | null,
    @Param('id') id: string,
    @Query('canal') canal?: string,
    @Query('unidadeId') unidadeId?: string,
  ) {
    const fila = await this.service.filaDespacho(user.tenantId, id, {
      unidadeId: (user.categoria === 'presidente' ? unidadeId || unidadeAtual : unidadeAtual) || undefined,
      canal: canal || undefined,
    });
    return { ...fila, agora: new Date().toISOString() }; // a hora do servidor (KDS-R1-20)
  }

  // O "Quem leva?" do KDS de despacho (AE-8, `mockups/regem-acerto-entregador.html`): os entregadores da empresa, cada um
  // "na loja" ou com o que está em rota com ele. Mesmo acesso da fila do despacho.
  @Get('kds/:id/despacho/entregadores')
  @RequireModulo('kds')
  entregadoresDoDespacho(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.entregadoresDoDespacho(user.tenantId, id);
  }

  // "Despachar" / "Pronto: chamar a senha" (acao 'pronto') e "Entregue" (acao 'entregue') do pedido inteiro, numa
  // requisição. Com estação faltando, só com `forcar` e a senha de um gestor. No "Entregue ao entregador" do pedido de
  // entrega, `entregadorId` ou `semEntregador` (AE-8): o pedido sai com quem leva.
  @Post('kds/:id/despacho')
  @RequireModulo('kds')
  acaoDespacho(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeAtual: string | null,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.acaoDespacho(user.tenantId, ator(user), id, dto, unidadeAtual);
  }

  // ----- Config de roteamento e cores (gerência/presidente) -----
  @Get('produtos/:id/destinos')
  destinosProduto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.destinosDoProduto(user.tenantId, id);
  }

  @Put('produtos/:id/destinos')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  setDestinosProduto(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.setDestinosProduto(
      user.tenantId,
      id,
      dto?.equipamentoIds ?? [],
      ator(user),
    );
  }

  @Get('setores/:id/destinos')
  destinosSetor(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.destinosDoSetor(user.tenantId, id);
  }

  @Put('setores/:id/destinos')
  @Roles(...GESTOR)
  @RequirePerm('producao_kds')
  setDestinosSetor(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.setDestinosSetor(
      user.tenantId,
      id,
      dto?.equipamentoIds ?? [],
      ator(user),
    );
  }

  // ERR-646 (rodada 7, MIS-B-01): a loja do ajuste vinha da consulta/do corpo sem conferir — o gerente de uma loja lia e mudava
  // o de outra (ou o padrão da empresa). Agora o presidente escolhe; os outros ficam na loja deles.
  @Get('cores')
  cores(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query('unidadeId') unidadeId?: string) {
    return this.service.getCores(user.tenantId, user.categoria === 'presidente' ? unidadeId || null : atual);
  }

  @Put('cores')
  @Roles('presidente', 'gerente')
  @RequirePerm('producao_kds')
  setCores(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: any) {
    return this.service.setCores(user.tenantId, lojaDoAjuste(user, atual, dto?.unidadeId), {
      verdeAteMin: dto?.verdeAteMin,
      amareloAteMin: dto?.amareloAteMin,
      usaPreparo: dto?.usaPreparo,
      usaEntregue: dto?.usaEntregue,
    }, ator(user));
  }

  // Config da senha (período de reset) — gerente/presidente.
  @Get('senha/config')
  senhaConfig(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query('unidadeId') unidadeId?: string) {
    return this.service.getSenhaConfig(user.tenantId, user.categoria === 'presidente' ? unidadeId || null : atual);
  }

  @Put('senha/config')
  @Roles('presidente', 'gerente')
  @RequirePerm('producao_kds')
  setSenhaPeriodo(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: any) {
    return this.service.setSenhaPeriodo(
      user.tenantId,
      lojaDoAjuste(user, atual, dto?.unidadeId),
      dto?.periodo,
      ator(user),
    );
  }
}
