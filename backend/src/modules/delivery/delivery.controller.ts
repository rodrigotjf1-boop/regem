import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { NIL_UUID, UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { AceitaIntegrador } from '../sync/aceita-integrador.decorator';
import { CredencialDoTotemGuard, type CtxDoTotem } from '../integracao-api/credencial-totem.guard';
import { Escopos } from '../integracao-api/integracao-token.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { DeliveryService } from './delivery.service';
import { exigirBooleano } from '../../common/exigir';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerItensDaPerda } from '../vendas/itens-da-perda';
import { PausaDoCanalService } from './pausa-do-canal.service';
import type { QuemConclui } from './codigo-na-conclusao';

/* eslint-disable @typescript-eslint/no-explicit-any */
const GESTOR = ['presidente', 'gerente', 'supervisao'];

/**
 * A loja da configuração do delivery (IMP-R1-10, auditoria da Impressão, rodada 3, 30/11/2026). A rota lia SEMPRE a linha da rede
 * e gravava na loja do corpo (que a tela não manda): o escopo que a tela pede (`X-Unidade-Id` — "Onde cada documento sai", "Novo
 * PC com impressora") não chegava, e salvar para uma loja que herda mudava a rede (a outra loja recebia a regra nova). Agora: a
 * loja da pessoa pelo `@UnidadeAtual` (a fixa dela — o corpo não a troca —, ou a rede quando a empresa tem uma loja só); o
 * presidente, a do corpo ou a do seletor (`null` = a rede). A pessoa sem loja e sem ser presidente segue na rede, como antes.
 * A MESMA loja na leitura, na gravação e nos perfis de cupom (a tela relê o que gravou).
 */
export function lojaDaConfig(user: AuthUser, atual: string | null, doCorpo: unknown): string | null {
  const daRequisicao = atual && atual !== NIL_UUID ? atual : null;
  if (user.unidadeId) return daRequisicao;
  if (typeof doCorpo === 'string' && doCorpo) return doCorpo;
  return daRequisicao && doCorpo !== null ? daRequisicao : null;
}

/** Quem conclui pela tela, pelo token (o nível vem do guarda, relido do perfil de acesso) — nunca pelo corpo. */
export function quemConclui(user: AuthUser): QuemConclui {
  return { colaboradorId: user.colaboradorId ?? null, nivel: user.categoria ?? null };
}

@Controller('delivery')
export class DeliveryController {
  constructor(
    private readonly service: DeliveryService,
    private readonly auditoria: AuditoriaService,
    private readonly pausa: PausaDoCanalService,
  ) {}

  // Ingestão pelo EDGE (token servidor_local): { canal, pedido }.
  @Post('ingest')
  @UseGuards(SyncTokenGuard)
  ingest(@SyncCtx() ctx: SyncCtxData, @Body() dto: any) {
    return this.service.ingest(
      ctx.tenantId,
      ctx.unidadeId ?? null,
      dto?.canal ?? 'ifood',
      dto?.pedido ?? dto,
    );
  }

  // Totem GoGeM: pedido pago em DINHEIRO (paga no balcão). Auth = token do dispositivo
  // (servidor_local/totem). Entra no hub de Retirada, coluna "Totem GoGeM", como "A pagar".
  @Post('totem-dinheiro')
  @UseGuards(CredencialDoTotemGuard)
  @AceitaIntegrador()
  @Escopos('totem.vendas.lancar')
  totemDinheiro(@SyncCtx() ctx: CtxDoTotem, @Body() dto: any) {
    return this.service.criarPedidoTotemDinheiro(ctx.tenantId, ctx, dto);
  }

  // ----- Gestão (PDV) -----
  @Get('pedidos')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  pedidos(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    // Painel de Delivery exclui retirada (tem o hub "Balcão retirada / encomendas"). E é o QUADRO (pedido do dono,
    // 07/12/2026): o pedido que ainda espera o Pix não chega à loja, e o código de entrega do cliente não vem na resposta.
    return this.service.listar(user.tenantId, atual, { excluirRetirada: true, paraOPainel: true });
  }

  @Post('pedidos/:id/aceitar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  aceitar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.aceitar(user.tenantId, user.colaboradorId, id, {
      // "Aceitar assim mesmo" (ERR-1921): o pedido já está no servidor da loja e a pessoa viu o aviso. Sem o campo, não.
      mesmoNaLoja: dto?.mesmoNaLoja == null ? false : exigirBooleano(dto.mesmoNaLoja, 'mesmoNaLoja'),
      perfil: user.categoria ?? null,
    });
  }

  @Post('pedidos/:id/avancar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  avancar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.avancar(user.tenantId, id, {
      entregadorId: dto?.entregadorId ?? null,
      entregadorNome: dto?.entregadorNome ?? null,
      entregadorTelefone: dto?.entregadorTelefone ?? null,
      // A etapa que a tela viu: o segundo clique (ou outra tela) não leva o pedido um passo além.
      de: typeof dto?.de === 'string' && dto.de ? dto.de : null,
      // Quem avança, pelo token (nunca pelo corpo): o pedido em rota que pede o código só conclui sem ele pelo presidente.
      quem: quemConclui(user),
    });
  }

  // Despacha direto para "em rota" (AVANÇAR do Painel: pula 'pronto').
  @Post('pedidos/:id/despachar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  despachar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.despachar(user.tenantId, id, {
      entregadorId: dto?.entregadorId ?? null,
      entregadorNome: dto?.entregadorNome ?? null,
      entregadorTelefone: dto?.entregadorTelefone ?? null,
    });
  }

  @Post('pedidos/:id/retornar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  retornar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.retornarProducao(user.tenantId, id);
  }

  // Finaliza a entrega. Pago online → conclui direto. A-receber (sem forma no corpo)
  // → responde { precisaConferencia: true } para o front abrir a conferência; com
  // { forma } → registra o recebimento no caixa de entregas e conclui.
  @Post('pedidos/:id/finalizar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  finalizar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { forma?: string; valorRecebido?: number; pagamentos?: any[]; conferencia?: unknown },
  ) {
    // Os campos um a um: o `quem` sai do token — nunca do corpo (um `quem` no corpo não vira presidente).
    return this.service.finalizar(user.tenantId, user.colaboradorId, id, {
      forma: dto?.forma,
      valorRecebido: dto?.valorRecebido,
      pagamentos: dto?.pagamentos,
      conferencia: dto?.conferencia,
      quem: quemConclui(user),
    });
  }

  // Confirma a entrega por CÓDIGO: a entrega própria do iFood/99 (o código do canal, conferido na API dele) e, desde
  // 07/12/2026, a entrega da loja (o código de 4 dígitos do Regem). Código certo → "entregue"; a conclusão segue no Finalizar.
  @Post('pedidos/:id/confirmar-codigo')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  confirmarCodigo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { codigo?: string },
  ) {
    return this.service.confirmarEntregaComCodigo(
      user.tenantId,
      user.colaboradorId,
      id,
      String(dto?.codigo ?? ''),
    );
  }

  // A entrega SEM o código do cliente (pedido do dono, 07/12/2026): o presidente confirma direto; o gerente, com a senha de
  // gerência; os outros, só com a senha de um gerente (ou do presidente). Só `senha` no corpo (V158) — nada gravado se vier
  // outro campo.
  @Post('pedidos/:id/entregue-sem-codigo')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  entregueSemCodigo(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: unknown) {
    const corpo: Record<string, unknown> = dto && typeof dto === 'object' && !Array.isArray(dto) ? (dto as any) : {};
    if (dto != null && corpo !== dto) throw new BadRequestException('O corpo da requisição tem de ser um objeto.');
    const fora = Object.keys(corpo).filter((k) => k !== 'senha');
    if (fora.length) throw new BadRequestException(`Campo não aceito nesta rota: ${fora.join(', ')}. Nada foi gravado.`);
    const senha = corpo.senha;
    if (senha != null && (typeof senha !== 'string' || senha.length > 200)) throw new BadRequestException('Senha inválida.');
    return this.service.confirmarEntregaSemCodigo(user.tenantId, quemConclui(user), id, (senha as string | undefined) ?? null);
  }

  // Imprime o cupom do entregador (com o QR de despacho) — Fase 4.
  @Post('pedidos/:id/cupom-entregador')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  cupomEntregador(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.imprimirCupomEntregador(user.tenantId, atual, id);
  }

  // "Voltar pedido" (coluna Finalizado) — exige a senha de quem libera (presidente, gerente ou supervisão).
  @Post('pedidos/:id/voltar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  voltar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.voltarPedido(user.tenantId, user.colaboradorId, id, dto?.senha, user.categoria);
  }

  // Hub "Retirada / Encomendas" (Fase 1): só pedidos de retirada/encomenda,
  // agrupados por origem (regem/integrado/marketplace).
  @Get('retirada')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  retirada(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.listarRetirada(user.tenantId, atual);
  }

  // Linha do tempo do pedido (mig 305): os marcos dele e o que o Regem enviou ao canal e ao
  // cliente em cada um, com o resultado. Só leitura.
  @Get('pedidos/:id/linha-do-tempo')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  linhaDoTempo(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.linhaDoTempo(user.tenantId, id);
  }

  // O que o cancelamento deste pedido devolve ao cliente pelo Pix: o aviso antes de cancelar, nos casos do Atendimento (02/01/2027).
  @Get('pedidos/:id/volta-no-pix')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  voltaNoPix(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.voltaNoPixDoPedido(user.tenantId, id);
  }

  // Aviso do painel: o que FALHOU ao enviar ao canal ou ao cliente nas últimas 24 h.
  @Get('envios/falhas')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  falhasDeEnvio(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.falhasDeEnvio(user.tenantId, atual);
  }

  // O ícone e o aviso do PDV: os pedidos do totem em dinheiro ainda não pagos (esperando, na cozinha ou prontos), nos
  // dois modos da loja. Mesma permissão de quem cobra o pedido na Retirada.
  @Get('totem/aguardando-pagamento')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  totemAguardandoPagamento(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.totemAguardandoPagamento(user.tenantId, atual);
  }

  // Encomendas por data (mig 186): visão operacional "o que produzir para o dia".
  @Get('encomendas')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  encomendas(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('data') data?: string,
  ) {
    return this.service.listarEncomendas(user.tenantId, atual, data || undefined);
  }

  // Entrega no balcão: conclui e cobra (a-pagar) no caixa do atendente.
  @Post('pedidos/:id/entregar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  entregar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: any,
  ) {
    return this.service.entregarBalcao(user.tenantId, user.colaboradorId, id, terminalId, {
      forma: dto?.forma ?? null,
      pagamentos: dto?.pagamentos ?? undefined,
      conferencia: dto?.conferencia,
      quem: quemConclui(user),
    });
  }

  // Totem GoGeM (modo "após pagamento"): recebe o dinheiro no balcão e MANDA pra
  // produção — sem concluir. Depois o operador "Entregar" (já pago) conclui.
  @Post('pedidos/:id/receber-pagamento')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  receberPagamento(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @TerminalAtual() terminalId: string | null,
    @Body() dto: any,
  ) {
    return this.service.receberPagamentoTotem(
      user.tenantId,
      user.colaboradorId,
      id,
      terminalId,
      dto?.forma ?? null,
      dto?.pagamentos ?? undefined,
      dto?.conferencia,
    );
  }

  // Modo de produção do Totem GoGeM (só GESTOR): produz ao aceitar e cobra depois
  // (false) ou produz só após o pagamento no balcão (true).
  @Post('totem-modo')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('delivery')
  totemModo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setTotemModo(user.tenantId, exigirBooleano(dto?.aposPagamento, 'aposPagamento'));
  }

  // Totem (só GESTOR): o pedido JÁ PAGO sai de "Retirada / Encomendas" quando a cozinha marca
  // pronto (true) ou fica até o "Entregar" (false, padrão). Mig 301. Audita quando MUDA.
  @Post('totem-conclui-pronto')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('delivery')
  async totemConcluiPronto(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const ligado = exigirBooleano(dto?.concluiAoFicarPronto, 'concluiAoFicarPronto');
    const r = await this.service.setTotemConcluiAoFicarPronto(user.tenantId, ligado);
    if (r.mudou) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria ?? '',
        tipo: 'delivery',
        acao: ligado ? 'totem_pago_sai_ao_ficar_pronto' : 'totem_pago_fica_ate_entregar',
        entidadeTipo: 'delivery_config',
        entidadeId: null,
        detalhe: { totemConcluiAoFicarPronto: ligado },
      });
    }
    return { totemConcluiAoFicarPronto: r.totemConcluiAoFicarPronto };
  }

  // O entregador não consegue falar com o cliente (Bloco 3): avisa o cliente pelo WhatsApp, com o link de onde o
  // entregador está. No servidor da loja, pede à nuvem (é ela quem tem o WhatsApp da loja).
  @Post('pedidos/:id/sem-contato')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  avisarSemContato(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.avisarSemContatoPeloPainel(user.tenantId, id);
  }

  // Avisar pronto (robô / status-back do canal).
  @Post('pedidos/:id/avisar-pronto')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  avisarPronto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.avisarPronto(user.tenantId, id);
  }

  @Post('pedidos/:id/alterar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  alterar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    // EP-9 (mig 557): "Tirar e devolver R$ X" — só tirar itens, com o valor que o diálogo mostrou e a senha do gerente; a gravação
    // confere o valor centavo a centavo e recusa qualquer outra mudança junto (400).
    if (dto && dto.devolverNoPix != null) {
      // V158: a tela manda só `idAlteracao`, `remover`, `devolverNoPix` e `senha` — outra mudança junto é recusada, nunca ignorada.
      const junto = ['adicionar', 'endereco', 'tipo', 'observacao', 'pagamento', 'trocoPara'].filter(
        (k) => k in dto && !(Array.isArray(dto[k]) && dto[k].length === 0),
      );
      if (junto.length)
        throw new BadRequestException(`Tirar e devolver no Pix vale só para tirar itens: salve a outra mudança separada (${junto.join(', ')}).`);
      if (!Array.isArray(dto.remover) || !dto.remover.length || dto.remover.length > 50 || dto.remover.some((x: unknown) => typeof x !== 'string'))
        throw new BadRequestException('Marque os itens a tirar.');
      return this.service.alterarComDevolucaoPelaEquipe(user, id, {
        idAlteracao: typeof dto.idAlteracao === 'string' ? dto.idAlteracao : null,
        remover: dto.remover,
        devolverNoPix: Number(dto.devolverNoPix),
        senha: typeof dto.senha === 'string' ? dto.senha : undefined,
      });
    }
    // Pela tela a alteração é sempre da EQUIPE (o robô chega pelo caminho dele, no PR 3).
    return this.service.alterar(user, id, {
      idAlteracao: typeof dto?.idAlteracao === 'string' ? dto.idAlteracao : null,
      adicionar: Array.isArray(dto?.adicionar) ? dto.adicionar : [],
      remover: Array.isArray(dto?.remover) ? dto.remover : [],
      endereco: dto?.endereco && typeof dto.endereco === 'object' ? dto.endereco : undefined,
      // C9: a troca entre retirada e entrega (o serviço confere o valor: só "entrega" ou "retirada").
      ...(dto && dto.tipo != null ? { tipo: dto.tipo } : {}),
      // C9 (RE-7): a observação para o entregador (o serviço confere o tamanho).
      ...(dto && dto.observacao != null ? { observacao: dto.observacao } : {}),
      // C14 (FP-1, FP-7): a forma de pagar na porta — uma ou duas partes (o serviço confere tudo, numa alteração só dela).
      ...(dto && dto.pagamento != null ? { pagamento: dto.pagamento } : {}),
      // Ausente = mantém o troco; número = troco para; null/0 = sem troco.
      trocoPara: dto && 'trocoPara' in dto ? (dto.trocoPara == null ? null : Number(dto.trocoPara)) : undefined,
      origem: 'equipe',
    });
  }

  // EP-9 (mig 557): a prévia do "Tirar e devolver" da equipe — o valor que volta no Pix pelos itens marcados (a mesma conta do
  // atendente), ou por que a devolução automática não vale. Corpo: { remover: string[] }. Só lê.
  @Post('pedidos/:id/devolucao-pix/previa')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  previaDaDevolucaoPix(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    const remover = Array.isArray(dto?.remover) ? dto.remover : null;
    if (!remover || remover.length > 50 || remover.some((x: unknown) => typeof x !== 'string'))
      throw new BadRequestException('Mande a lista dos itens a tirar (remover).');
    return this.service.previaDaDevolucaoPelaEquipe(user.tenantId, id, remover);
  }

  // O histórico das alterações do pedido (mig 362): o que mudou, antes → agora, as vias e se a cozinha viu.
  @Get('pedidos/:id/alteracoes')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  alteracoes(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.alteracoesDoPedido(user.tenantId, id);
  }

  // Pedido IGUAL (mig 360): a equipe confirmou com o cliente que são dois pedidos — o aviso sai do painel e do KDS.
  @Post('pedidos/:id/repetido/confirmar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  confirmarRepetido(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.confirmarRepetido(user, id);
  }

  @Post('pedidos/:id/reimprimir')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  reimprimir(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null,
  ) {
    // dto.equipamentoId (opcional): "Imprimir em…" — override da impressora. Sem ele, sai na
    // impressora de cupom do PC que pediu (terminal pareado, conferido pelo segredo) — ERR-247.
    return this.service.reimprimir(user.tenantId, user.colaboradorId, id, dto?.equipamentoId ?? null, terminalId);
  }

  @Get('pedidos/:id/itens')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  itens(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.itensComanda(user.tenantId, id);
  }

  // As partes de cada item (o lanche, a batata, a bebida do trio) para a perda do cancelamento — pedido do dono, 06/12/2026.
  @Get('pedidos/:id/perda/partes')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  partesDaPerda(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.partesDaPerda(user.tenantId, id);
  }

  @Get('entregadores')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  entregadores(@CurrentUser() user: AuthUser) {
    return this.service.listarEntregadores(user.tenantId);
  }

  @Get('bairros')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  bairros(@CurrentUser() user: AuthUser) {
    return this.service.listarBairros(user.tenantId);
  }

  // Busca do atendente por telefone (autopreenchimento do "Novo pedido").
  // Existe aqui, e não só no módulo de clientes, porque aquele NÃO é servido no servidor
  // local: com a internet da loja fora, o atendente digitava o telefone de um cliente
  // recorrente e não vinha nada — nem o nome — e redigitava o endereço a cada pedido.
  // Mesmo contrato da rota da nuvem: { cliente, enderecos } ou null.
  @Get('clientes/buscar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  buscarCliente(@CurrentUser() user: AuthUser, @Query('telefone') telefone?: string) {
    return this.service.buscarClientePorTelefone(user.tenantId, telefone ?? '');
  }

  // Mapa de calor de entregas por bairro (gestão) — só presidente/gerente.
  // RBAC no servidor: supervisão/execução não recebem o payload.
  @Get('mapa-calor')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  mapaCalor(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query('dias') dias?: string) {
    return this.service.mapaCalorBairros(user.tenantId, Number(dias) || 30, atual);
  }

  // Integrações (credenciais) — secrets nunca voltam no GET.
  @CloudOnly()
  @Get('integracoes')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  integracoes(@CurrentUser() user: AuthUser) {
    return this.service.listarIntegracoes(user.tenantId);
  }

  @CloudOnly()
  @Put('integracoes')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  salvarIntegracao(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.salvarIntegracao(user.tenantId, dto);
  }

  // Testa a conexão do gateway de PIX (Mercado Pago, PagBank, Rede): valida a credencial na
  // API do provedor. Usa o do corpo (o que está no campo) ou, se vazio, o salvo. Rede: `clientId` = PV.
  @CloudOnly()
  @Post('integracoes/:canal/testar-pix')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  testarPix(@CurrentUser() user: AuthUser, @Param('canal') canal: string, @Body() dto: any) {
    return this.service.testarGatewayPix(user.tenantId, canal, dto?.token, dto?.clientId);
  }

  // Gateway de PIX PRIMÁRIO (o outro vira fallback). GET lê, PATCH define.
  @CloudOnly()
  @Get('pix-prioritario')
  @UseGuards(JwtAuthGuard)
  getPixPrioritario(@CurrentUser() user: AuthUser) {
    return this.service.getPixPrioritario(user.tenantId);
  }

  @CloudOnly()
  @Patch('pix-prioritario')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  setPixPrioritario(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setPixPrioritario(user.tenantId, dto?.gateway);
  }

  // Cancelamento é liberado pela senha de um gestor (a trava está no service),
  // então um atendente também pode cancelar informando a senha autorizadora.
  @Post('pedidos/:id/cancelar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  cancelar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
    @TerminalAtual() terminalId: string | null, // o comprovante sai na impressora do PC que cancelou
  ) {
    return this.service.cancelar(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      dto?.motivo,
      dto?.senha,
      // mig 128 — insumo já baixado: true = reutilizado (volta ao estoque),
      // false = perda. Default true (comportamento anterior).
      dto?.reaproveitado !== false,
      terminalId,
      // Perda parcial (dono, 28/10/2026): os itens marcados como perdidos; sem a lista, o pedido inteiro.
      lerItensDaPerda(dto?.perdaItens),
      null,
      // "O cliente não veio buscar" (mig 629): conta na ficha do cliente. Ausente = não (a tela antiga).
      dto?.naoRetirou === undefined ? false : exigirBooleano(dto.naoRetirou, 'O cliente não veio buscar'),
    );
  }

  // "Registrar perda" do pedido que o canal, o cliente ou o sistema cancelou (dono, 28/10/2026). Corpo: { itens, senha }.
  @Post('pedidos/:id/perda')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  registrarPerda(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.registrarPerdaDepois(user.tenantId, user.colaboradorId, user.categoria, id, dto?.itens, dto?.senha);
  }

  // Novo pedido manual (delivery ou retirada) — atendente também pode lançar.
  @Post('pedidos')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  criarManual(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.criarManual(user.tenantId, dto?.unidadeId ?? null, dto);
  }

  @Post('pedidos/:id/nf')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  nf(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.emitirNf(user.tenantId, user.colaboradorId, id);
  }

  // ===== A pausa dos pedidos por canal (mig 392) =====
  // Antes era `pausar`/`despausar` (30 min / 1 h / 12 h na `delivery_config`): só a faixa do painel. Agora o cardápio
  // digital fecha de verdade e cada canal tem a sua pausa (`pausa-do-canal.service.ts`). Ver também quem lê: o
  // `CardapioService` (menu e pedido) e o `resumoDaLoja` do atendente.
  @Get('pausas')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  pausas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.pausa.estado(user.tenantId, unidadeId);
  }

  // A faixa da pausa no KDS (onda 2 da auditoria do KDS): quem opera o KDS (módulo KDS, sem a permissão do Delivery) vê
  // só os canais pausados agora na loja, até quando e o motivo — nada de quem pausou nem da mensagem ao cliente.
  @Get('pausas/kds')
  @UseGuards(JwtAuthGuard, ModuloGuard)
  @RequireModulo('kds')
  pausasNoKds(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.pausa.paraOKds(user.tenantId, unidadeId);
  }

  @Post('pausas')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles(...GESTOR)
  @RequirePerm('delivery')
  pausarCanais(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() dto: any) {
    return this.pausa.pausar(user, unidadeId, dto ?? {});
  }

  @Post('pausas/reabrir')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles(...GESTOR)
  @RequirePerm('delivery')
  reabrirCanal(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() dto: any) {
    return this.pausa.reabrir(user, unidadeId, dto?.canal);
  }

  // "+10 min" / "+30 min" da faixa (F2, mig 393).
  @Post('pausas/estender')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles(...GESTOR)
  @RequirePerm('delivery')
  estenderCanal(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() dto: any) {
    return this.pausa.estender(user, unidadeId, dto?.canal, dto?.minutos);
  }

  @Get('config')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  config(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.getConfig(user.tenantId, lojaDaConfig(user, atual, undefined));
  }

  @Put('config')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  async setConfig(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: any) {
    const unidadeId = lojaDaConfig(user, atual, dto?.unidadeId);
    const antes: any = await this.service.getConfig(user.tenantId, unidadeId);
    const depois: any = await this.service.setConfig(user.tenantId, unidadeId, dto);
    // O mapa dos entregadores no KDS mostra onde estão PESSOAS (mig 293): quem liga ou desliga
    // fica registrado. A tela manda a configuração inteira — só audita quando MUDA.
    if (!!antes?.kdsMapaEntregadores !== !!depois?.kdsMapaEntregadores) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria ?? '',
        tipo: 'delivery',
        acao: depois.kdsMapaEntregadores ? 'ligou_mapa_entregadores_kds' : 'desligou_mapa_entregadores_kds',
        unidadeId,
        entidadeTipo: 'delivery_config',
        entidadeId: null,
        detalhe: { unidadeId, kdsMapaEntregadores: !!depois.kdsMapaEntregadores },
      });
    }
    // Onde cada documento sai (mig 327): mudar para onde a via vai muda o que sai em cada PC.
    // O acréscimo do assistente "Novo PC com impressora" (IMP-R4-02) também muda a regra.
    const mexeuNasRegras = dto?.impressaoRegras !== undefined || dto?.impressaoAcrescentar !== undefined;
    if (mexeuNasRegras && JSON.stringify(antes?.impressaoRegras ?? {}) !== JSON.stringify(depois?.impressaoRegras ?? {})) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria ?? '',
        tipo: 'delivery',
        acao: 'alterou_regras_impressao',
        unidadeId,
        entidadeTipo: 'delivery_config',
        entidadeId: null,
        detalhe: { unidadeId, antes: antes?.impressaoRegras ?? {}, depois: depois?.impressaoRegras ?? {} },
      });
    }
    return depois;
  }

  // Perfis de cupom efetivos (padrão + override) — Fase 1 do construtor de cupons.
  @Get('cupom-perfis')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  cupomPerfis(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    // A mesma loja da gravação (`lojaDaConfig`, IMP-R1-10 da rodada 3): a tela relê o perfil que acabou de salvar.
    return this.service.getCupomPerfis(user.tenantId, lojaDaConfig(user, atual, undefined));
  }

  // Simulador (teste): injeta um pedido iFood de exemplo — como se o edge tivesse
  // recebido. Facilita validar o fluxo sem credenciais reais.
  @CloudOnly()
  @Post('simular')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles(...GESTOR)
  @RequirePerm('delivery')
  simular(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const exemplo = {
      id: 'SIM-' + Date.now(),
      displayId: '#' + Math.floor(Math.random() * 9000 + 1000),
      orderType: dto?.tipo === 'retirada' ? 'TAKEOUT' : 'DELIVERY',
      customer: { name: dto?.cliente ?? 'Cliente Simulado' },
      delivery: { deliveryAddress: { formattedAddress: 'Rua Exemplo, 100' } },
      items: dto?.items ?? [
        { externalCode: dto?.codigo, name: dto?.produto ?? 'Item delivery', quantity: 1, unitPrice: dto?.preco ?? 25 },
      ],
      total: { orderAmount: dto?.preco ?? 25 },
      payments: { methods: [{ method: dto?.forma ?? 'online' }] },
    };
    return this.service.ingest(user.tenantId, null, 'ifood', exemplo, {
      trocoPara: dto?.trocoPara,
    });
  }

  // Recalcula os valores por origem (mig 241) dos pedidos ANTIGOS, a partir do payload cru
  // guardado em pedido_externo.raw. Só PRESIDENTE: reescreve dado financeiro do histórico.
  // Idempotente (só preenche linha ainda vazia) e em lotes — rode até `restam` vir false.
  @Post('backfill-valores')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente')
  @RequirePerm('delivery')
  @CloudOnly()
  backfillValores(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.backfillValores(user.tenantId, {
      limite: Number(dto?.limite) || 500,
      canal: dto?.canal,
    });
  }
}
