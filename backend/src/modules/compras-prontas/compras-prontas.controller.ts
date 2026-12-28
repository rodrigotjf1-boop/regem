import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ComprasAjustesService } from './compras-ajustes.service';
import { ComprasPinService } from './compras-pin.service';
import { CotacoesService } from './cotacao/cotacoes.service';
import { EnviosService } from './envio/envios.service';
import { ModeloDoPedidoService } from './envio/modelo.service';
import { PedidosProntosService } from './pedidos-prontos.service';
import { PrecosService } from './precos.service';

// COMPRAS E FORNECEDORES (protótipo `mockups/regem-compras-e-fornecedores.html`, CF-1 a CF-15; mig 623): o pedido pronto por fornecedor, o
// preço de cada insumo, a cotação, a mensagem ao fornecedor e os ajustes. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`; no
// servidor da loja a rota nem existe. NENHUMA rota daqui compra, fecha preço ou obedece ao que o fornecedor escreveu, e uma só escreve a ele
// (`POST envios`): pede o "enviar" com o número, digitado por uma pessoa, e o PIN de aprovação quando a regra pede.
//
// Quem lê o Estoque lê o pedido pronto; quem cria pedido muda e abre; quem manda é o presidente, ou o gerente dentro do teto do dia. O preço
// em R$ sai do pedido de quem não vê valores, e a aba Preços inteira, com a cotação, é só de quem vê (o serviço recusa com `SEM_VALORES`). Os
// ajustes são do presidente; os dias de entrega e o aceite do WhatsApp, de quem edita o fornecedor. Cada corpo é conferido campo a campo no
// serviço (`dto/`), e sem `COMPRAS_PRONTAS=1` toda rota recusa com 409, menos `disponivel`.
@Controller('compras-prontas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente', 'supervisao')
@RequirePerm('estoque', 'ver')
export class ComprasProntasController {
  constructor(
    private readonly pedidos: PedidosProntosService,
    private readonly precos: PrecosService,
    private readonly ajustes: ComprasAjustesService,
    private readonly envios: EnviosService,
    private readonly pin: ComprasPinService,
    private readonly modelo: ModeloDoPedidoService,
    private readonly cotacoes: CotacoesService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. */
  @Get('disponivel')
  disponivel() {
    return this.pedidos.disponivel();
  }

  // ── Os pedidos prontos ───────────────────────────────────────────────────────

  @Get('pedidos')
  listarPedidos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.pedidos.listar(user, unidade);
  }

  @Post('pedidos/refazer')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  refazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.pedidos.refazer(user, unidade);
  }

  @Get('pedidos/:id')
  verPedido(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.pedidos.ver(user, unidade, id);
  }

  @Post('pedidos/:id/quantidades')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  mudarQuantidades(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.pedidos.mudarQuantidades(user, unidade, id, corpo);
  }

  @Post('pedidos/:id/voltar')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  voltarAConta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.pedidos.voltar(user, unidade, id, corpo);
  }

  @Post('pedidos/:id/abrir')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  abrirPedido(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.pedidos.abrir(user, unidade, id, corpo);
  }

  @Post('pedidos/:id/pedir-ao-presidente')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  pedirAoPresidente(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.envios.pedir(user, unidade, id, corpo);
  }

  // ── A mensagem ao fornecedor ─────────────────────────────────────────────────

  /** O que vai, a quem, por onde e o que a pessoa digita. Nada é gravado nem mandado. */
  @Post('envios/previa')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  previaDoEnvio(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.envios.previa(user, unidade, corpo);
  }

  /** A tela repete o mesmo toque enquanto não sabe no que deu: por isso o limite é folgado, e a repetição não manda de novo. */
  @Post('envios')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.envios.mandar(user, unidade, corpo);
  }

  @Post('envios/:id/resolver')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  resolverEnvio(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.envios.resolver(user, unidade, id, corpo);
  }

  @Post('envios/:id/resposta')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  marcarResposta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.envios.responder(user, unidade, id, corpo);
  }

  /** Que PIN o diálogo pede a esta pessoa, com a frase secreta dela. */
  @Get('pin')
  @Roles('presidente', 'gerente')
  lerPin(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  // ── O preço de cada insumo ───────────────────────────────────────────────────

  @Get('precos')
  listarPrecos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.precos.listar(user, unidade);
  }

  @Get('precos/:itemId')
  verPreco(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('itemId') itemId: string) {
    return this.precos.ver(user, unidade, itemId);
  }

  @Get('precos/:itemId/mercado')
  procurarNoMercado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('itemId') itemId: string, @Query() consulta: unknown) {
    return this.precos.procurarNoMercado(user, unidade, itemId, consulta);
  }

  @Post('precos/:itemId/mercado')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  ligarAoMercado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('itemId') itemId: string, @Body() corpo: unknown) {
    return this.precos.ligarAoMercado(user, unidade, itemId, corpo);
  }

  @Post('precos/:itemId/de-proposito')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  dizerDeProposito(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('itemId') itemId: string, @Body() corpo: unknown) {
    return this.precos.dizerDeProposito(user, unidade, itemId, corpo);
  }

  // ── A cotação: o mesmo pedido de preço a até três ────────────────────────────

  @Get('cotacoes')
  listarCotacoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.cotacoes.listar(user, unidade);
  }

  /** Quanto pedir, em que medida e a quem: o que o diálogo já traz. */
  @Get('cotacoes/preparar/:itemId')
  prepararCotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('itemId') itemId: string) {
    return this.cotacoes.preparar(user, unidade, itemId);
  }

  /** Só escreve os textos. Quem manda é `POST envios`, com o "enviar" e os números. */
  @Post('cotacoes')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  criarCotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.cotacoes.criar(user, unidade, corpo);
  }

  @Get('cotacoes/:id')
  verCotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.cotacoes.ver(user, unidade, id);
  }

  /** A IA da empresa separa o que ele escreveu, para a pessoa conferir. Nada é gravado. */
  @Post('cotacoes/:id/propostas/:texto/ler')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  lerProposta(
    @CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('texto') texto: string, @Body() corpo: unknown,
  ) {
    return this.cotacoes.ler(user, unidade, id, texto, corpo);
  }

  @Post('cotacoes/:id/propostas/:texto')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  anotarProposta(
    @CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('texto') texto: string, @Body() corpo: unknown,
  ) {
    return this.cotacoes.anotar(user, unidade, id, texto, corpo);
  }

  /** O preço escolhido vira um pedido pronto. Nada sai daqui. */
  @Post('cotacoes/:id/pedir')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  pedirComACotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.cotacoes.pedir(user, unidade, id, corpo);
  }

  @Post('cotacoes/:id/encerrar')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  encerrarCotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.cotacoes.encerrar(user, unidade, id, corpo);
  }

  // ── Configurações › Compras ──────────────────────────────────────────────────

  @Get('ajustes')
  @Roles('presidente')
  lerAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Post('ajustes')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustes.salvar(user, corpo);
  }

  /** O modelo que a Meta aprova antes, só com o WhatsApp oficial: o do pedido, ou o da cobrança (`?qual=cobranca`). */
  @Get('modelo')
  @Roles('presidente')
  lerModelo(@CurrentUser() user: AuthUser, @Query('qual') qual?: unknown) {
    return this.modelo.ver(user, qual);
  }

  @Post('modelo')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  mandarModelo(@CurrentUser() user: AuthUser, @Query('qual') qual?: unknown) {
    return this.modelo.mandar(user, qual);
  }

  // ── Cadastros › Fornecedores › "Quando entrega" e "Aceitou receber pelo WhatsApp" ──

  @Get('fornecedores/:id/entrega')
  @RequirePerm('cadastros')
  lerEntrega(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ajustes.lerEntrega(user, id);
  }

  @Post('fornecedores/:id/entrega')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  salvarEntrega(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() corpo: unknown) {
    return this.ajustes.salvarEntrega(user, id, corpo);
  }

  @Post('fornecedores/:id/aceite')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  salvarAceite(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() corpo: unknown) {
    return this.ajustes.salvarAceite(user, id, corpo);
  }
}
