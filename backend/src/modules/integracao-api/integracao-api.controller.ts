import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res, UseFilters, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { Escopos, IntegracaoCtx, IntegracaoCtxData, IntegracaoTokenGuard } from './integracao-token.guard';
import { IntegracaoTokenService } from './integracao-token.service';
import { problemaGuardado, ProblemaFilter } from './problema';
import { VendasIntegracaoService } from './vendas-integracao.service';
import { CuponsIntegracaoService, ResultadoEscrita } from './cupons-integracao.service';
import { ClientesIntegracaoService } from './clientes-integracao.service';
import { PaginaClientesAnonimizadosIntegracao, PaginaVendasIntegracao, PedidosPorBairroIntegracao } from './dto/vendas-integracao.dto';
import {
  CriarCupomIntegracao,
  CupomIntegracao,
  PaginaCuponsIntegracao,
  PaginaUsosCupomIntegracao,
} from './dto/cupons-integracao.dto';
import { WebhookIntegracaoService } from './webhook-integracao.service';
import { RegistrarWebhookIntegracao, WebhookIntegracao } from './dto/webhook-integracao.dto';
import { CatalogoIntegracaoService } from './catalogo-integracao.service';
import { CatalogoIntegracao, FichasIntegracao } from './dto/catalogo-integracao.dto';
import { ProducaoIntegracaoService } from './producao-integracao.service';
import { ProducaoIntegracao } from './dto/producao-integracao.dto';
import { AtendimentoIntegracaoService } from './atendimento-integracao.service';
import { CanaisAtendimentoIntegracao } from './dto/atendimento-integracao.dto';
import { AudienciasIntegracaoService } from './audiencias-integracao.service';
import { AudienciasIntegracao } from './dto/audiencias-integracao.dto';
import { MarketingResumoIntegracaoService } from './marketing-resumo-integracao.service';
import { EnviarResumoMarketing, ResumoMarketingGuardado } from './dto/marketing-resumo-integracao.dto';
import { MarketingPedidoPlanoIntegracaoService } from './marketing-pedido-plano-integracao.service';
import { ListaDePedidosDePlano, PedidoDePlano, PedidoDePlanoRespondido, ResponderPedidoDePlano } from './dto/marketing-pedido-plano.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

const CABECALHO_IDEMPOTENCIA = {
  name: 'Idempotency-Key',
  required: true,
  description:
    'Obrigatório (1 a 255 caracteres visíveis, até 24 h). Mesma chave e mesmo corpo → a mesma resposta ' +
    '(cabeçalho Idempotent-Replayed: true); outro corpo → 422 chave-reutilizada; a mesma chave ainda em curso → ' +
    '409 chave-em-uso.',
};

/** A resposta de uma escrita idempotente: a guardada (reenvio) ou a nova, com o status dela. */
function responder(res: any, r: ResultadoEscrita) {
  if (r.replay) res.setHeader('Idempotent-Replayed', 'true');
  if (r.status >= 400) throw problemaGuardado(r.corpo, r.status);
  res.status(r.status);
  return r.corpo;
}

// API DE INTEGRAÇÃO (trilha C) — `/api/v1/integracao/*`, SÓ NUVEM. Autentica pelo token POR
// LOJA (`Authorization: Bearer rgm_it_…`); a empresa e a loja vêm SEMPRE do token (não existe
// parâmetro de loja). Erros em `application/problem+json` (RFC 9457). Cada rota confere o seu
// escopo (`@Escopos`, 403).
@ApiTags('Integração (token por loja)')
@ApiBearerAuth()
@Controller('integracao')
@CloudOnly()
@UseGuards(IntegracaoTokenGuard)
@UseFilters(ProblemaFilter)
export class IntegracaoApiController {
  constructor(
    private readonly tokens: IntegracaoTokenService,
    private readonly vendas: VendasIntegracaoService,
    private readonly cupons: CuponsIntegracaoService,
    private readonly clientesSvc: ClientesIntegracaoService,
    private readonly webhooks: WebhookIntegracaoService,
    private readonly catalogoSvc: CatalogoIntegracaoService,
    private readonly producaoSvc: ProducaoIntegracaoService,
    private readonly atendimentoSvc: AtendimentoIntegracaoService,
    private readonly audienciasSvc: AudienciasIntegracaoService,
    private readonly marketingSvc: MarketingResumoIntegracaoService,
    private readonly pedidosDePlano: MarketingPedidoPlanoIntegracaoService,
  ) {}

  // Quem é a loja do token — qualquer escopo.
  @Get('loja')
  @ApiOperation({ summary: 'Loja do token: nome, fuso, moeda, escopos concedidos e o cardápio online.' })
  loja(@IntegracaoCtx() ctx: IntegracaoCtxData) {
    return this.tokens.dadosDaLoja(ctx);
  }

  // A integração desliga o próprio token (o Liame chama ao desconectar). Depois disso, toda
  // chamada com ele — inclusive repetir esta — volta 401, que é o sinal de "desconectada".
  @Post('autorizacao/revogar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoga o próprio token (a chamada seguinte já volta 401).' })
  revogar(@IntegracaoCtx() ctx: IntegracaoCtxData) {
    return this.tokens.revogarPelaIntegracao(ctx);
  }

  // ───────────────────────────── aviso (webhook) — mig 304 ─────────────────────────────

  // A integração diz para onde o Regem avisa "algo mudou nesta loja" — qualquer escopo. O aviso é
  // só gatilho: quem recebe lê pela rota com cursor. O endereço tem de estar na lista do cliente.
  @Put('webhook')
  @ApiOperation({
    summary: 'Registra (ou troca) o endereço e o segredo do aviso deste token. Registrar de novo religa o que estava pausado.',
    description:
      'O Regem manda um POST assinado (Standard Webhooks: webhook-id, webhook-timestamp, webhook-signature) quando há ' +
      'venda, cupom, uso de cupom ou cliente anonimizado novo para a loja do token, ou quando o catálogo ou as fichas ' +
      'dela mudam — só do que o escopo libera, no máximo ' +
      'um por minuto por loja, e um aviso pode valer por várias mudanças (o id é o da mais recente). Corpo: ' +
      '{ "tipo": "pedido.alterado" | "cupom.alterado", "id", "versao" }, { "tipo": "cupom.usado", "id", "cupom_id", ' +
      '"pedido_id" }, { "tipo": "cliente.anonimizado", "id" } ou { "tipo": "catalogo.alterado" | "fichas.alterado" } ' +
      '(sem id: releia a rota com ?versao=) — todos com "loja_id" (a loja do token; o token da ' +
      'empresa inteira não manda). É só gatilho: aviso perdido ou repetido não muda nada. ' +
      'O GoGeM recebe só os dois avisos dele, que pedem resposta: { "tipo": "pedido.cancelado" } e ' +
      '{ "tipo": "catalogo.publicar" } (contrato em docs/integracao-gogem/AVISOS-ASSINADOS.md). ' +
      '422 endereco-nao-permitido: endereço fora da lista da integração; 503 aviso-indisponivel: tente de novo mais tarde.',
  })
  @ApiBody({ type: RegistrarWebhookIntegracao })
  @ApiOkResponse({ type: WebhookIntegracao })
  registrarWebhook(@IntegracaoCtx() ctx: IntegracaoCtxData, @Body() corpo: unknown) {
    return this.webhooks.registrar(ctx, corpo);
  }

  @Get('webhook')
  @ApiOperation({ summary: 'Situação do aviso deste token (nunca o segredo). Sem registro → 404.' })
  @ApiOkResponse({ type: WebhookIntegracao })
  webhook(@IntegracaoCtx() ctx: IntegracaoCtxData) {
    return this.webhooks.ler(ctx);
  }

  @Delete('webhook')
  @HttpCode(204)
  @ApiOperation({ summary: 'Para de avisar (apaga o endereço e o segredo). Sem registro, responde 204 do mesmo jeito.' })
  @ApiNoContentResponse()
  async removerWebhook(@IntegracaoCtx() ctx: IntegracaoCtxData): Promise<void> {
    await this.webhooks.remover(ctx);
  }

  // Vendas da loja (confirmadas, canceladas depois de confirmadas e removidas), com cursor.
  @Get('pedidos')
  @Escopos('pedidos.ler')
  @ApiOperation({
    summary: 'Vendas da loja com cursor (ordem por atualizado_em, id; só o carimbado há mais de 15 s).',
    description:
      'Receita = "Faturamento" do Painel ao centavo (pedido: criação; comanda: fechamento — `faturado_em`). ' +
      'Cliente só com clientes.telefone.ler (marketplace: sempre null); custo por item só com custos.ler e ' +
      'se quem autorizou ainda vê valores em R$.',
  })
  @ApiQuery({ name: 'cursor', required: false, description: 'O `proximo_cursor` da página anterior.' })
  @ApiQuery({ name: 'limite', required: false, description: 'Itens por página: 1 a 500 (padrão 200).' })
  @ApiQuery({
    name: 'confirmados_desde',
    required: false,
    description: 'Instante ISO 8601 com fuso, até microssegundos (mais de 6 casas arredonda para cima); data ou hora que não existe → 400 — só na primeira página da carga inicial; depois segue dentro do cursor.',
  })
  @ApiOkResponse({ type: PaginaVendasIntegracao })
  pedidos(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Query('cursor') cursor?: string,
    @Query('limite') limite?: string,
    @Query('confirmados_desde') confirmadosDesde?: string,
  ) {
    return this.vendas.pedidos(ctx, { cursor, limite, confirmados_desde: confirmadosDesde });
  }

  // Os pedidos de entrega da loja somados por bairro, numa janela de dias (Liame — decisão D-RG-8, 11/11/2026). Só contas:
  // bairro com menos de 5 pedidos vai para "outros", sem o nome; nunca cliente, rua, número ou CEP. Só para os produtos da
  // DMS (o aplicativo de parceiro recebe 403) e só acesso de loja.
  @Get('pedidos/bairros')
  @Escopos('pedidos.ler')
  @ApiOperation({
    summary: 'Pedidos de entrega da loja por bairro numa janela de até 92 dias (só contas; bairro com menos de 5 pedidos vai para "outros").',
    description:
      'A mesma régua da GET /integracao/pedidos: só vendas confirmadas; receita = "Faturamento" do Painel (líquida, sem a ' +
      'gorjeta), em micros; o dia é o de faturamento no fuso da loja. Bairro, cidade e UF do endereço de entrega (maiúscula e ' +
      'minúscula não separam; sem cidade no pedido, a do cardápio da loja). A 99Food só com vendas.99food.ler. Retirada, ' +
      'balcão e mesa: só o total. Nunca cliente, telefone, rua, número ou CEP. Só para os produtos da DMS (aplicativo de ' +
      'parceiro: 403) e só acesso de loja.',
  })
  @ApiQuery({ name: 'de', required: true, description: 'Primeiro dia (AAAA-MM-DD), no fuso da loja.' })
  @ApiQuery({ name: 'ate', required: true, description: 'Último dia (AAAA-MM-DD), inclusive; a janela vai até 92 dias.' })
  @ApiOkResponse({ type: PedidosPorBairroIntegracao })
  pedidosPorBairro(@IntegracaoCtx() ctx: IntegracaoCtxData, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.vendas.pedidosPorBairro(ctx, { de, ate });
  }

  // Avisos de cliente anonimizado (o "esquecer" da LGPD): o Liame apaga o cliente dele em 1 dia.
  @Get('clientes/anonimizados')
  @Escopos('clientes.anonimizacao.ler')
  @ApiOperation({ summary: 'Clientes anonimizados (excluídos) da empresa, com cursor — só o id.' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limite', required: false, description: '1 a 500 (padrão 200).' })
  @ApiOkResponse({ type: PaginaClientesAnonimizadosIntegracao })
  clientesAnonimizados(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Query('cursor') cursor?: string,
    @Query('limite') limite?: string,
  ) {
    return this.vendas.clientesAnonimizados(ctx, { cursor, limite });
  }

  // Clientes da EMPRESA (RegemCast — mig 302), com cursor: ficha lida na hora; lápide de quem foi
  // esquecido (LGPD); quem só comprou por marketplace não sai (pela 99, só com vendas.99food.ler).
  @Get('clientes')
  @Escopos('clientes.ler')
  @ApiOperation({
    summary: 'Clientes da empresa com cursor (ordem por atualizado_em, id; só o carimbado há mais de 15 s).',
    description:
      'Telefone em E.164 (+55…) ou null; canais = onde o cliente fez pedido; opt_out = marca do cadastro ou lista de ' +
      'exclusão (com/sem o nono dígito); aceite_marketing = o último aceite/recusa (null = nunca respondeu). Cliente ' +
      'só de marketplace não sai; só da 99, só com vendas.99food.ler. removido: true = esquecido a pedido (LGPD).',
  })
  @ApiQuery({ name: 'cursor', required: false, description: 'O `proximo_cursor` da página anterior.' })
  @ApiQuery({ name: 'limite', required: false, description: 'Itens por página: 1 a 500 (padrão 200).' })
  clientes(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Query('cursor') cursor?: string,
    @Query('limite') limite?: string,
  ) {
    return this.clientesSvc.clientes(ctx, { cursor, limite });
  }

  // Os públicos do perfil do cliente (Liame — mig 483, F9 parte 1): só o tamanho de cada um, lido na hora.
  @Get('clientes/audiencias')
  @Escopos('clientes.audiencias.ler')
  @ApiOperation({
    summary: 'O tamanho de cada público do perfil do cliente na loja do token — só os números, nenhum cliente.',
    description:
      'Lida na hora. Os públicos são os mesmos da campanha "pelo perfil" do Regem: o segmento pela recência, frequência e ' +
      'valor, "atrasado no ritmo", o que move o cliente (dinheiro no bolso, feriado, data comemorativa, eventos da loja) e ' +
      '"olhou e não pediu". Conta só o cliente DIRETO com perfil: quem só pediu por aplicativo de entrega, quem pediu para ' +
      'não ser analisado e quem foi esquecido ficam de fora. Na empresa de várias lojas, os clientes que têm esta loja como ' +
      'a principal. aceitaram_ofertas = quem receberia hoje uma campanha montada com o perfil (aceite clicado, sem SAIR). ' +
      'Contagem de 1 a 4 sai como null. perfil_ligado: false = o módulo "Perfil do cliente" está desligado (lista vazia).',
  })
  @ApiOkResponse({ type: AudienciasIntegracao })
  audienciasDoPerfil(@IntegracaoCtx() ctx: IntegracaoCtxData) {
    return this.audienciasSvc.audiencias(ctx);
  }

  // ───────────────────────────── catálogo e fichas (Farol — mig 315) ─────────────────────────────

  // O catálogo da loja do token, lido na hora: retrato inteiro com versão. Sem preço — a não ser o do iFood, para quem
  // também tem `catalogo.ifood.ler` (Orzuni, mig 374).
  @Get('catalogo')
  @Escopos('catalogo.ler')
  @ApiOperation({
    summary: 'Catálogo da loja: categorias, setores, produtos, variações, combos e adicionais — sem preço.',
    description:
      'Retrato inteiro, com a `versao` dele. Mande a versão que você tem em `?versao=`: se nada mudou, a resposta é só ' +
      '{ versao, atualizado: false }. Os produtos são os da loja do token e os cadastrados sem loja (empresa de uma loja: ' +
      'todos); os apagados não saem, os inativos saem com ativo: false. Os ids do produto, da ficha, da etapa (`etapa_id`) ' +
      'e da opção reutilizável (`opcao_id`) são fixos; os da variação, do grupo e da opção do produto mudam a cada ' +
      'salvamento do catálogo. Com a permissão catalogo.ifood.ler também, o produto traz `preco_ifood_centavos` e ' +
      '`no_ifood`, e a opção, `preco_ifood_centavos`; sem ela, esses campos não vêm.',
  })
  @ApiQuery({ name: 'versao', required: false, description: 'A `versao` da última resposta que você guardou.' })
  @ApiOkResponse({ type: CatalogoIntegracao })
  catalogo(@IntegracaoCtx() ctx: IntegracaoCtxData, @Query('versao') versao?: string) {
    return this.catalogoSvc.catalogo(ctx, { versao });
  }

  // As fichas técnicas da loja do token, lidas na hora: retrato inteiro com versão. Sem custo.
  @Get('fichas')
  @Escopos('fichas.ler')
  @ApiOperation({
    summary: 'Fichas técnicas da loja, com os ingredientes de cada uma — sem custo.',
    description:
      'Retrato inteiro, com a `versao` dele; com `?versao=` igual à atual, a resposta é só { versao, atualizado: false }. ' +
      'As fichas são as da loja do token e as cadastradas sem loja (empresa de uma loja: todas). Cada ingrediente traz a ' +
      'quantidade como foi informada (`quantidade`, `unidade`) e na unidade do estoque (`quantidade_estoque`, ' +
      '`unidade_estoque`). O ingrediente não tem id: salvar a ficha regrava as linhas.',
  })
  @ApiQuery({ name: 'versao', required: false, description: 'A `versao` da última resposta que você guardou.' })
  @ApiOkResponse({ type: FichasIntegracao })
  fichas(@IntegracaoCtx() ctx: IntegracaoCtxData, @Query('versao') versao?: string) {
    return this.catalogoSvc.fichas(ctx, { versao });
  }

  // A fila da cozinha da loja do token, lida na hora: retrato da janela com versão. Sem o cliente e sem valores.
  @Get('producao')
  @Escopos('producao.ler')
  @ApiOperation({
    summary: 'Fila de produção da loja: os pedidos em produção e os concluídos das últimas 2 horas — sem o cliente e sem valores.',
    description:
      'Retrato inteiro da janela, com a `versao` dele; com `?versao=` igual à atual, a resposta é só { versao, atualizado: false }. ' +
      'Entram os pedidos em produção (recebido ou em preparo) criados nas últimas 24 horas e os concluídos (pronto ou entregue) ou ' +
      'cancelados nas últimas 2 horas, da loja do token. Cada item traz o produto, a variação, as escolhas (adicionais e ' +
      'retiradas, com o mesmo `opcao_id` do catálogo) e a observação. Não saem o cliente, a mesa, a senha de retirada, o motivo ' +
      'do cancelamento nem preço. Na loja com servidor próprio, a fila chega à nuvem com até um minuto de atraso.',
  })
  @ApiQuery({ name: 'versao', required: false, description: 'A `versao` da última resposta que você guardou.' })
  @ApiOkResponse({ type: ProducaoIntegracao })
  producao(@IntegracaoCtx() ctx: IntegracaoCtxData, @Query('versao') versao?: string) {
    return this.producaoSvc.producao(ctx, { versao });
  }

  // ───────────────────────────── canais da Central de atendimento (Liame — mig 398) ─────────────────────────────

  // As contas do Instagram e as páginas do Facebook conectadas à Central da empresa do token, lidas na hora. Só o id e o @.
  @Get('atendimento/canais')
  @Escopos('atendimento.canais.ler')
  @ApiOperation({
    summary: 'As contas do Instagram e as páginas do Facebook que a Central de atendimento atende — sem mensagens nem dados de cliente.',
    description:
      'Lida na hora. Uma conta entra quando está CONECTADA à Central de atendimento do Regem (as mensagens dela chegam ao ' +
      'Regem), qualquer que seja o ajuste da fila ou do robô; desconectar tira a conta da resposta na hora. As contas são da ' +
      'EMPRESA do token (uma por empresa), qualquer que seja a loja dele. Listas vazias = nenhuma conta conectada. Sai só o ' +
      'id da conta do Instagram e o @ dela (sem o @), e o id da página do Facebook: nunca o acesso, mensagem ou dado de cliente.',
  })
  @ApiOkResponse({ type: CanaisAtendimentoIntegracao })
  canaisDoAtendimento(@IntegracaoCtx() ctx: IntegracaoCtxData) {
    return this.atendimentoSvc.canais(ctx);
  }

  // ───────────────────────────── cupons (contrato de cupons v1) ─────────────────────────────

  // Cupons que valem para a loja do token (os dela e os da empresa inteira), com cursor.
  @Get('cupons')
  @Escopos('cupons.ler')
  @ApiOperation({
    summary: 'Cupons da loja com regra, validade e usos, com cursor (só o carimbado há mais de 15 s).',
    description:
      'Os da loja do token e os cadastrados sem loja (empresa de uma loja: todos). Cupom apagado sai como lápide ' +
      '(mesmo id, versão nova, removido: true). todas_as_lojas é informativo: hoje o Regem aceita o cupom em ' +
      'qualquer loja da empresa, e só o cardápio online aplica cupom.',
  })
  @ApiQuery({ name: 'cursor', required: false, description: 'O `proximo_cursor` da página anterior.' })
  @ApiQuery({ name: 'limite', required: false, description: 'Itens por página: 1 a 500 (padrão 200).' })
  @ApiOkResponse({ type: PaginaCuponsIntegracao })
  cuponsDaLoja(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Query('cursor') cursor?: string,
    @Query('limite') limite?: string,
  ) {
    return this.cupons.cupons(ctx, { cursor, limite });
  }

  // Usos de cupom nos pedidos da loja (sem dado do cliente), com cursor.
  @Get('cupons/usos')
  @Escopos('cupons.uso.ler')
  @ApiOperation({
    summary: 'Usos de cupom nos pedidos da loja, com cursor — sem dado do cliente.',
    description:
      'A loja do uso é a do pedido (empresa de uma loja: todos). Uso apagado (pedido cancelado) sai como lápide ' +
      '(removido: true).',
  })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limite', required: false, description: '1 a 500 (padrão 200).' })
  @ApiQuery({
    name: 'desde',
    required: false,
    description: 'Instante ISO 8601 com fuso (usado_em), até microssegundos (mais de 6 casas arredonda para cima); data ou hora que não existe → 400 — só na primeira página da carga inicial; depois segue no cursor.',
  })
  @ApiOkResponse({ type: PaginaUsosCupomIntegracao })
  usosDeCupom(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Query('cursor') cursor?: string,
    @Query('limite') limite?: string,
    @Query('desde') desde?: string,
  ) {
    return this.cupons.usos(ctx, { cursor, limite, desde });
  }

  // Cria um cupom NA LOJA DO TOKEN. Nunca altera um cupom existente pelo código (409).
  @Post('cupons')
  @Escopos('cupons.criar')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Cria um cupom na loja do token (nunca atualiza cupom existente: código repetido → 409 codigo-em-uso).',
    description:
      '422 regra-invalida: código fora de [A-Z0-9]{3,30}, tipo fora de percentual/valor/frete_gratis, percentual fora ' +
      'de (0, 100], valor ≤ 0, data inválida, invertida ou com fim no passado, número negativo, campo desconhecido. ' +
      '403 conta-bloqueada: a conta da empresa no Regem está bloqueada.',
  })
  @ApiHeader(CABECALHO_IDEMPOTENCIA)
  @ApiBody({ type: CriarCupomIntegracao })
  @ApiCreatedResponse({ type: CupomIntegracao })
  async criarCupom(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Headers('idempotency-key') chave: string | undefined,
    @Body() corpo: unknown,
    @Res({ passthrough: true }) res: any,
  ) {
    return responder(res, await this.cupons.criar(ctx, chave, corpo));
  }

  // ───────────────────────────── o resumo do marketing (Liame — mig 541, PC11a) ─────────────────────────────

  // O Liame grava o resumo do marketing da loja (os números do plano, das postagens e das campanhas, as sugestões e os
  // avisos), só para o Mister ler. Idempotente pela loja, o tipo e a referência; vence o mais novo pela hora de geração.
  @Post('marketing/resumo')
  @Escopos('marketing.resumo.enviar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Grava o resumo do marketing da loja para o Mister (o mais novo pela hora de geração vence; o envio repetido não vira dois).',
    description:
      'Só com a permissão marketing.resumo.enviar, opcional e desligada na autorização da loja: sem ela, 403 ' +
      'permissao-retirada (a loja não liberou ou tirou — pare de enviar). Um resumo por loja, tipo (semana, dia ou aviso) e ' +
      'referência. Só números agregados, os links do endereço do Liame e as sugestões: campo fora do formato é RECUSADO (422 ' +
      'formato-invalido), nunca descartado; nada de cliente, comentário, Direct, segredo ou token. Até 64 KB (413 ' +
      'corpo-grande). Versão do formato que o Regem não conhece: 422 formato-nao-suportado. Repetição igual: a mesma resposta, ' +
      'com Idempotent-Replayed: true; mais velho que o guardado: situacao "ignorado"; a mesma hora de geração com outro ' +
      'conteúdo: 409 resumo-em-conflito. O Regem guarda 13 meses; sem a permissão, apaga em 30 dias.',
  })
  @ApiBody({ type: EnviarResumoMarketing })
  @ApiOkResponse({ type: ResumoMarketingGuardado })
  async enviarResumoMarketing(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Body() corpo: unknown,
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
  ) {
    const r = await this.marketingSvc.gravar(ctx, corpo, req?.rawBody);
    if (r.repetido) res.setHeader('Idempotent-Replayed', 'true');
    return r.corpo;
  }

  // ───────────────────────────── o pedido de plano pelo Mister (Liame — mig 602, P55) ─────────────────────────────

  // O presidente pede o próximo plano ao Mister; o Regem guarda o pedido e avisa o Liame (aviso assinado
  // "marketing.plano.pedido"). O Liame lista ou busca pelo número, monta UM plano por número e responde.
  @Get('marketing/pedidos-de-plano')
  @Escopos('marketing.plano.atender')
  @ApiOperation({
    summary: 'Os pedidos de plano abertos da loja (aguardando a busca ou buscados, no prazo). Lê, não marca.',
    description:
      'Só com a permissão marketing.plano.atender, opcional e desligada na autorização da loja: sem ela, 403 ' +
      'permissao-retirada (a loja não liberou ou tirou — pare de buscar). Leva só os campos do pedido (o período, quantas ' +
      'postagens de cada formato, o objetivo, o produto em destaque e o nome de quem pediu); nunca a conversa com o Mister.',
  })
  @ApiOkResponse({ type: ListaDePedidosDePlano })
  pedidosDePlanoAbertos(@IntegracaoCtx() ctx: IntegracaoCtxData) {
    return this.pedidosDePlano.abertos(ctx);
  }

  @Get('marketing/pedidos-de-plano/:id')
  @Escopos('marketing.plano.atender')
  @ApiOperation({
    summary: 'Busca um pedido de plano pelo número. A primeira busca marca "buscado" e dá mais 1 hora para responder.',
    description:
      'O número (id) é único: o Liame cria UM plano por número (buscar ou chegar o aviso duas vezes dá o mesmo plano). ' +
      'Pedido de outra loja ou que não existe: 404 pedido-nao-encontrado. Passou do prazo (1 hora para buscar; buscado, ' +
      'mais 1 hora para responder): 410 pedido-vencido — não monte o plano. Já respondido: volta como está.',
  })
  @ApiParam({ name: 'id', description: 'O número do pedido (o id do aviso marketing.plano.pedido ou da lista).' })
  @ApiOkResponse({ type: PedidoDePlano })
  buscarPedidoDePlano(@IntegracaoCtx() ctx: IntegracaoCtxData, @Param('id') id: string) {
    return this.pedidosDePlano.buscar(ctx, id);
  }

  @Post('marketing/pedidos-de-plano/:id/resposta')
  @Escopos('marketing.plano.atender')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Responde um pedido de plano: pronto, nao_deu (com o motivo da lista) ou ja_havia. Uma resposta por pedido.',
    description:
      'pronto leva o plano (início, fim, postagens, custo em US$, fotos faltando, o dia de decidir e o link do Liame); ' +
      'nao_deu leva o motivo de uma lista fechada (o Regem escreve a frase ao presidente); ja_havia pode levar quem pediu o ' +
      'plano que já espera aprovação e quando. Campo fora do formato é RECUSADO (422 formato-invalido), nunca descartado. ' +
      'A mesma resposta de novo: a mesma resposta, com Idempotent-Replayed: true; outra resposta: 409 resposta-em-conflito; ' +
      'depois do prazo: 409 pedido-vencido (nada gravado).',
  })
  @ApiParam({ name: 'id', description: 'O número do pedido.' })
  @ApiBody({ type: ResponderPedidoDePlano })
  @ApiOkResponse({ type: PedidoDePlanoRespondido })
  async responderPedidoDePlano(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Param('id') id: string,
    @Body() corpo: unknown,
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
  ) {
    const r = await this.pedidosDePlano.responder(ctx, id, corpo, req?.rawBody);
    if (r.repetido) res.setHeader('Idempotent-Replayed', 'true');
    return r.corpo;
  }

  // Desfaz a criação (compensação): só o cupom que esta integração criou; o resto → 404.
  @Post('cupons/:id/desativar')
  @Escopos('cupons.criar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Desativa um cupom criado pela integração (ativo: false). Já inativo → 200 sem mudança; outro cupom → 404.',
  })
  @ApiParam({ name: 'id', description: 'Id do cupom (o da resposta do POST /cupons).' })
  @ApiHeader(CABECALHO_IDEMPOTENCIA)
  @ApiOkResponse({ type: CupomIntegracao })
  async desativarCupom(
    @IntegracaoCtx() ctx: IntegracaoCtxData,
    @Param('id') id: string,
    @Headers('idempotency-key') chave: string | undefined,
    @Body() corpo: unknown,
    @Res({ passthrough: true }) res: any,
  ) {
    return responder(res, await this.cupons.desativar(ctx, chave, id, corpo));
  }
}
