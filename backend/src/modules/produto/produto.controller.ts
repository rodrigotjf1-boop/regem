import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm, RequirePermUmaDe } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ProdutoService } from './produto.service';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { podeAcessar } from '../../auth/permissoes';
import { CreateProdutoDto } from './dto/create-produto.dto';
import { UpdateProdutoDto } from './dto/update-produto.dto';
import { CreateCategoriaDto } from './dto/create-categoria.dto';
import { PausarVariosDto } from './dto/pausar-varios.dto';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';

const GESTOR = ['presidente', 'gerente', 'supervisao'];

// Quem VENDE lê o cardápio: o Balcão (`pdv`), a Mesa e o Garçom (`mesas`) e o Novo pedido do Delivery (`delivery`) montam
// o pedido pelo mesmo seletor, com a lista, as categorias e o produto (variações e complementos). Antes só a `loja`
// (o cadastro) abria essas leituras, e o operador de caixa de nível execução — com o "PDV · Balcão" ligado no perfil —
// recebia 403 e o Balcão não abria (22/12/2026). A escrita continua com `@Roles(GESTOR)` e a `loja` da classe.
const QUEM_VENDE_LE = ['loja', 'pdv', 'mesas', 'delivery'] as const;

/** O custo do produto só vai a quem vê valores ou cuida do cadastro (o editor de Cadastros lê o custo manual daqui). */
function veCustoDoProduto(user: AuthUser): boolean {
  return user.categoria === 'presidente' || !!user.permissoes?.ver_financeiro || podeAcessar(user.permissoes, 'loja');
}

/** "Ver valores em R$" (o presidente sempre). */
function podeVerValores(user: AuthUser): boolean {
  return user.categoria === 'presidente' || !!user.permissoes?.ver_financeiro;
}

/** Mudar preço pede "Ver valores em R$" (o presidente sempre) — a regra da tela, no servidor. */
function exigirVerValores(user: AuthUser) {
  if (!podeVerValores(user)) {
    throw new ForbiddenException('Seu perfil não tem "Ver valores em R$": quem tem pode mudar o preço.');
  }
}

@Controller('produtos')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('loja')
export class ProdutoController {
  constructor(private readonly service: ProdutoService) {}

  @Get('categorias')
  @RequirePermUmaDe(...QUEM_VENDE_LE)
  listarCategorias(@CurrentUser() user: AuthUser) {
    return this.service.listarCategorias(user.tenantId);
  }

  @Post('categorias')
  @Roles(...GESTOR)
  criarCategoria(@CurrentUser() user: AuthUser, @Body() dto: CreateCategoriaDto) {
    return this.service.criarCategoria(user.tenantId, dto);
  }

  // Reordenação por arrastar: recebe a lista de ids na ordem desejada.
  @Post('categorias/reordenar')
  @Roles(...GESTOR)
  reordenarCategorias(@CurrentUser() user: AuthUser, @Body() dto: { ids?: string[] }) {
    return this.service.reordenarCategorias(user.tenantId, dto?.ids ?? []);
  }

  @Patch('categorias/:id')
  @Roles(...GESTOR)
  atualizarCategoria(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.atualizarCategoria(user.tenantId, id, dto);
  }

  @Delete('categorias/:id')
  @Roles(...GESTOR)
  excluirCategoria(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.excluirCategoria(user.tenantId, id);
  }

  // ----- Direcionamento do catálogo (produto → KDS/impressora, em massa) -----
  @Get('direcionamento')
  listarDirecionamento(@CurrentUser() user: AuthUser) {
    return this.service.listarDirecionamento(user.tenantId);
  }

  @Put('direcionamento')
  @Roles(...GESTOR)
  @RequirePerm('direcionamento_impressao')
  setDirecionamento(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.setDirecionamentoLote(
      user.tenantId,
      dto?.produtoIds ?? [],
      dto?.equipamentoIds ?? [],
      dto?.modo === 'adicionar' ? 'adicionar' : 'substituir',
      { id: user.colaboradorId ?? null, perfil: user.categoria ?? null },
    );
  }

  // iFood pelo Orzuni (mig 369): a tela só mostra o preço no iFood e o "está no iFood" com o direito
  // ligado na empresa. Quem liga é a distribuição — não há rota do lojista que grave o direito.
  @Get('ifood-pelo-orzuni')
  async ifoodPeloOrzuni(@CurrentUser() user: AuthUser) {
    return { ligado: await this.service.ifoodPeloOrzuni(user.tenantId) };
  }

  // A 99 (mig 401; R3 F2): a tela só mostra o preço na 99 e o "está na 99" com o direito `precos_na_99` ligado na
  // empresa. Quem liga é a distribuição — não há rota do lojista que grave o direito.
  @Get('precos-na-99')
  async precosNa99(@CurrentUser() user: AuthUser) {
    return { ligado: await this.service.precosNa99(user.tenantId) };
  }

  // O "último envio ao iFood" de uma opção e de um produto, por loja (R2b; mig 370). No servidor da loja, vem da nuvem.
  @Get('opcoes/:id/ifood-envios')
  ifoodEnviosOpcao(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.ifoodEnvios(user.tenantId, 'opcao', id);
  }

  // O "último envio à 99" de um complemento (R3 F3b; mig 404 — a mesma fila do produto, pelo id da opção).
  @Get('opcoes/:id/99-envios')
  food99EnviosOpcao(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.food99Envios(user.tenantId, id);
  }

  @Get(':id/ifood-envios')
  ifoodEnviosProduto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.ifoodEnvios(user.tenantId, 'produto', id);
  }

  // O "último envio à 99" de um produto, por loja (R3 F2; mig 402). No servidor da loja, vem da nuvem.
  @Get(':id/99-envios')
  food99EnviosProduto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.food99Envios(user.tenantId, id);
  }

  // O código PDV de vários produtos e opções, direto da lista de Cadastros › Cardápio: um pedido, tudo ou nada.
  @Patch('codigos-pdv')
  @Roles(...GESTOR)
  trocarCodigosPdv(@CurrentUser() user: AuthUser, @Body() corpo: any) {
    return this.service.trocarCodigosPdv(user.tenantId, corpo, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  // ----- Opções (catálogo reutilizável, Fase 2) -----
  @Get('opcoes')
  listarOpcoes(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null = null) {
    // O custo que vem da ficha segue a regra da própria ficha (GET /fichas): presidente ou
    // quem tem a permissão "Fichas técnicas".
    const veCustoDaFicha = user.categoria === 'presidente' || podeAcessar(user.permissoes, 'fichas');
    // O custo que vem do estoque segue a regra do custo do produto (ver_financeiro).
    return this.service.listarOpcoes(user.tenantId, veCustoDaFicha, !!user.permissoes?.ver_financeiro, atual);
  }

  @Post('opcoes')
  @Roles(...GESTOR)
  criarOpcaoCatalogo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.criarOpcaoCatalogo(user.tenantId, dto, !!user.permissoes?.ver_financeiro);
  }

  @Patch('opcoes/:id')
  @Roles(...GESTOR)
  atualizarOpcao(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.atualizarOpcao(user.tenantId, id, dto, !!user.permissoes?.ver_financeiro);
  }

  @Delete('opcoes/:id')
  @Roles(...GESTOR)
  excluirOpcao(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.excluirOpcao(user.tenantId, id);
  }

  // Ações em MASSA (path de 3 segmentos p/ não colidir com opcoes/:id).
  @Post('opcoes/massa/excluir')
  @Roles(...GESTOR)
  excluirOpcoesMassa(@CurrentUser() user: AuthUser, @Body() dto: { ids?: string[] }) {
    // A lista e o teto (5.000) são conferidos no serviço, antes de alterar (EST-R1-49).
    return this.service.excluirOpcoesMassa(user.tenantId, dto?.ids);
  }

  @Patch('opcoes/massa/preco')
  @Roles(...GESTOR)
  precoCustoOpcoesMassa(@CurrentUser() user: AuthUser, @Body() dto: { ids?: string[]; precoCusto?: number }) {
    // Custo é valor em R$: só altera quem pode vê-lo.
    if (!user.permissoes?.ver_financeiro)
      throw new ForbiddenException('Seu perfil não pode alterar valores de custo. Fale com o presidente/C&O.');
    // O valor vai como veio: o serviço recusa o que não é preço (V158) — o `Number(x) || 0` zerava o custo.
    return this.service.precoCustoOpcoesMassa(user.tenantId, dto?.ids, dto?.precoCusto);
  }

  // Destino de produção PRÓPRIO da opção (mig 127). Vazio = herda do produto.
  @Get('opcoes/:id/destinos')
  opcaoDestinos(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getOpcaoDestinos(user.tenantId, id);
  }

  @Put('opcoes/:id/destinos')
  @Roles(...GESTOR)
  setOpcaoDestinos(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.setOpcaoDestinos(user.tenantId, id, dto?.equipamentoIds ?? []);
  }

  // ----- Complementos (etapas reutilizáveis, Fase 3) -----
  @Get('complementos-catalogo')
  listarComplementos(@CurrentUser() user: AuthUser) {
    return this.service.listarComplementos(user.tenantId);
  }

  // ----- Gestão do catálogo › Complementos (R3 F3a): o preço no grupo, o preço de cada app e a pausa de cada canal -----

  // Os grupos com as opções e os produtos que os usam (antes de `:id`, que pegaria "complementos-gestao").
  @Get('complementos-gestao')
  gestaoDosComplementos(@CurrentUser() user: AuthUser) {
    return this.service.gestaoDosComplementos(user.tenantId);
  }

  // O preço do complemento num grupo do Regem: pede "Ver valores em R$" (o presidente sempre), como o do produto.
  @Put('complementos-catalogo/:id/opcoes/:opcaoId/preco')
  @Roles(...GESTOR)
  precoDaOpcaoNoGrupo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('opcaoId') opcaoId: string,
    @Body() dto: { valor?: unknown },
  ) {
    exigirVerValores(user);
    return this.service.precoDaOpcaoNoGrupo(user.tenantId, id, opcaoId, dto?.valor, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  @Put('opcoes/:id/preco-canal')
  @Roles(...GESTOR)
  precoDaOpcaoNoCanal(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { canal?: unknown; valor?: unknown }) {
    exigirVerValores(user);
    return this.service.precoDaOpcaoNoCanal(user.tenantId, id, dto?.canal, dto?.valor, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  @Put('opcoes/:id/pausa-canal')
  @Roles(...GESTOR)
  pausaDaOpcaoNoCanal(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { canal?: unknown; pausado?: unknown }) {
    return this.service.pausaDaOpcaoNoCanal(user.tenantId, id, dto?.canal, dto?.pausado, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  // R3 G3: a FOTO do complemento (só `imagem_ref`, com auditoria) — da gaveta do complemento na Gestão do catálogo.
  @Put('opcoes/:id/foto')
  @Roles(...GESTOR)
  fotoDaOpcao(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { imagemRef?: unknown }) {
    return this.service.fotoDaOpcao(user.tenantId, id, dto?.imagemRef ?? null, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  @Post('complementos-catalogo')
  @Roles(...GESTOR)
  criarComplementoCatalogo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.criarComplemento(user.tenantId, dto);
  }

  // Sobe os complementos que vieram direto no motor (imports Anota Aí/Cardápio Web e
  // editor antigo) para o catálogo reutilizável — dedup por conteúdo idêntico.
  @Post('complementos-catalogo/sincronizar')
  @Roles(...GESTOR)
  sincronizarComplementos(@CurrentUser() user: AuthUser) {
    return this.service.promoverComplementosParaCatalogo(user.tenantId);
  }

  @Patch('complementos-catalogo/:id')
  @Roles(...GESTOR)
  atualizarComplementoCatalogo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.atualizarComplemento(user.tenantId, id, dto);
  }

  // Destino de produção PRÓPRIO da etapa/complemento (mig 127). Vazio = herda do produto.
  @Get('complementos-catalogo/:id/destinos')
  complementoDestinos(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getComplementoDestinos(user.tenantId, id);
  }

  @Put('complementos-catalogo/:id/destinos')
  @Roles(...GESTOR)
  setComplementoDestinos(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.setComplementoDestinos(user.tenantId, id, dto?.equipamentoIds ?? []);
  }

  @Delete('complementos-catalogo/:id')
  @Roles(...GESTOR)
  excluirComplementoCatalogo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.excluirComplemento(user.tenantId, id);
  }

  // ----- Produto ↔ complementos (etapas) reutilizáveis (Fase 4) -----
  @Get(':id/complementos-catalogo')
  getProdutoComplementos(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getProdutoComplementos(user.tenantId, id);
  }

  @Put(':id/complementos-catalogo')
  @Roles(...GESTOR)
  setProdutoComplementos(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { ids?: string[] }) {
    return this.service.setProdutoComplementos(user.tenantId, id, dto?.ids ?? []);
  }

  // Alérgenos do cardápio (mig 454, A8): a conferência de Cadastros › Cardápio › Avisos ao cliente e a gaveta de um produto.
  @Get('alergenos')
  alergenos(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.alergenosDoCardapio(user.tenantId, atual);
  }

  @Get(':id/alergenos')
  alergenosDoProduto(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.alergenosDoCardapio(user.tenantId, atual, id);
  }

  @Get()
  @RequirePermUmaDe(...QUEM_VENDE_LE)
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.listar(user.tenantId, !!user.permissoes?.ver_financeiro, atual);
  }

  // "Pausar os N drinques" da bebida separada para conferência (mig 635): vários produtos, cada um nos canais dele, tudo ou nada.
  @Post('pausar-varios')
  @Roles(...GESTOR)
  pausarVarios(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.service.pausarVarios(user.tenantId, lerPelaPorta(PausarVariosDto, corpo).produtos, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  // "Juntar cópias" (mig 610, VC-8): os produtos sem código que são cópia de um produto com código, em outra categoria.
  // Antes do `:id` (senão o Nest lê "copias-para-juntar" como id).
  @Get('copias-para-juntar')
  @Roles(...GESTOR)
  copiasParaJuntar(@CurrentUser() user: AuthUser) {
    return this.service.copiasParaJuntar(user.tenantId);
  }

  // Junta a cópia ao original: a categoria dela vira "Também aparece em" do original, o canal em que só ela vendia passa ao
  // original e ela é inativada (nunca apagada — as vendas dela ficam nos relatórios). Auditado com o "de"; sem senha (desmarcar
  // não pede senha). O corpo `{ originalId, esperado }` é conferido campo a campo no serviço (`lerPedidoDoJuntar`, V158).
  @Post(':id/juntar-ao-original')
  @Roles(...GESTOR)
  juntarAoOriginal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.service.juntarCopia(user.tenantId, id, corpo, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  // "Reativar" o produto inativo (a cópia que o "Juntar" inativou): só o `ativo` volta, auditado com o "de → para". Sem corpo:
  // o PATCH não aceita `ativo` (inativar é só pelo "Juntar", que confere onde o produto é usado).
  @Post(':id/reativar')
  @Roles(...GESTOR)
  reativar(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UnidadeAtual() atual: string | null = null) {
    return this.service.reativarProduto(user.tenantId, id, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null }, atual);
  }

  @Get(':id')
  @RequirePermUmaDe(...QUEM_VENDE_LE)
  getOne(@CurrentUser() user: AuthUser, @Param('id') id: string, @UnidadeAtual() atual: string | null = null) {
    return this.service.getOne(user.tenantId, id, { comCusto: veCustoDoProduto(user), unidadeAtual: atual });
  }

  @Post()
  @Roles(...GESTOR)
  criar(@CurrentUser() user: AuthUser, @Body() dto: CreateProdutoDto) {
    return this.service.criar(user.tenantId, user.colaboradorId, user.categoria, dto);
  }

  // Edição PARCIAL (só o que veio muda): o "Ocultar/Retomar" da lista e a tela de Catálogo mandam um campo só.
  @Patch(':id')
  @Roles(...GESTOR)
  atualizar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateProdutoDto,
    @UnidadeAtual() atual: string | null = null,
  ) {
    // Mudar o preço do produto (o do balcão ou o do cardápio digital, mig 609) pede "Ver valores em R$" — a mesma régua da
    // Gestão do catálogo (`preco-canal`), em todas as portas.
    if (dto.precoVenda !== undefined || dto.precoCardapio !== undefined) exigirVerValores(user);
    // O preço das VARIAÇÕES (os dois) o serviço confere contra o de hoje, dentro da troca: a tela manda a lista inteira, e só o
    // preço que MUDA (ou a variação nova) pede "Ver valores em R$" (achados 3 e 7 da revisão).
    return this.service.atualizar(user.tenantId, id, dto, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null }, podeVerValores(user), atual);
  }

  // ----- Gestão do catálogo › Produtos e preços (R3 F1): o preço e a pausa de UM canal, com auditoria -----

  // Mudar preço pede "Ver valores em R$" (o presidente sempre) — a regra da tela, agora no servidor.
  @Put(':id/preco-canal')
  @Roles(...GESTOR)
  precoDoCanal(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { canal?: unknown; valor?: unknown }) {
    exigirVerValores(user);
    return this.service.precoDoCanal(user.tenantId, id, dto?.canal, dto?.valor, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null });
  }

  @Put(':id/pausa-canal')
  @Roles(...GESTOR)
  pausaDoCanal(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { canal?: unknown; pausado?: unknown }, @UnidadeAtual() atual: string | null = null) {
    return this.service.pausaDoCanal(user.tenantId, id, dto?.canal, dto?.pausado, { id: user.colaboradorId ?? null, perfil: user.categoria ?? null }, atual);
  }

  @Delete(':id')
  @Roles(...GESTOR)
  remover(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.remover(user.tenantId, id);
  }

  // Duplica o produto (variações, combo, complementos, faixas e destinos).
  @Post(':id/duplicar')
  @Roles(...GESTOR)
  duplicar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.duplicar(user.tenantId, id);
  }

  // Reativar produto esgotado sem dar entrada (liga/desliga a contagem negativa).
  @Post(':id/permite-negativo')
  @Roles(...GESTOR)
  permiteNegativo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { ativo?: boolean },
    @UnidadeAtual() atual: string | null = null,
  ) {
    return this.service.permiteNegativo(user.tenantId, id, dto?.ativo !== false, atual);
  }

  // ----- Complementos (opcionais/adicionais) -----
  @Get(':id/complementos')
  complementos(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.complementosDe(user.tenantId, id);
  }

  @Post(':id/complementos/grupos')
  @Roles(...GESTOR)
  criarGrupo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.criarGrupo(user.tenantId, id, dto);
  }

  @Post('complementos/grupos/:gid/opcoes')
  @Roles(...GESTOR)
  criarOpcao(
    @CurrentUser() user: AuthUser,
    @Param('gid') gid: string,
    @Body() dto: any,
  ) {
    return this.service.criarOpcao(user.tenantId, gid, dto);
  }

  @Delete('complementos/grupos/:gid')
  @Roles(...GESTOR)
  removerGrupo(@CurrentUser() user: AuthUser, @Param('gid') gid: string) {
    return this.service.removerGrupo(user.tenantId, gid);
  }

  @Delete('complementos/opcoes/:oid')
  @Roles(...GESTOR)
  removerOpcao(@CurrentUser() user: AuthUser, @Param('oid') oid: string) {
    return this.service.removerOpcao(user.tenantId, oid);
  }

  // ----- Faixas de preço por volume (B2B) -----
  @Get(':id/faixas')
  faixas(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.faixasDe(user.tenantId, id);
  }

  @Put(':id/faixas')
  @Roles(...GESTOR)
  setFaixas(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.service.setFaixas(user.tenantId, id, dto?.faixas ?? []);
  }
}
