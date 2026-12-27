import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { EstoqueService } from './estoque.service';
import { hojeISO, somarDias } from '../../common/data';
import { ProdutosPlanilhaService } from './produtos-planilha.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { idDaRota } from '../cozinha/dto/cozinha.dto';
import { MovimentacoesService } from './movimentacoes.service';
import { DestiladosService } from './destilados.service';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { ConferirRotuloDto } from './dto/conferir-rotulo.dto';
import { CreateItemDto } from './dto/create-item.dto';
import { CreateMovimentoDto } from './dto/create-movimento.dto';

@Controller('estoque')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class EstoqueController {
  constructor(
    private readonly service: EstoqueService,
    private readonly planilha: ProdutosPlanilhaService,
    private readonly movimentacoesSvc: MovimentacoesService,
    private readonly destilados: DestiladosService,
  ) {}

  // Lista FECHADA de unidades de medida (cadastro, conversões e importação escolhem daqui).
  // Sem @RequirePerm de propósito: a lista é fixa, não é dado da loja, e quem edita ficha técnica,
  // ordem de produção ou produto do catálogo (sem a permissão de estoque) também escolhe dela.
  @Get('unidades-medida')
  listUnidades() {
    return this.service.listUnidades();
  }

  @Post('itens')
  @RequirePerm('estoque', 'criar')
  createItem(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: CreateItemDto,
  ) {
    return this.service.createItem(user.tenantId, dto, atual, user);
  }

  @Get('itens')
  @RequirePerm('estoque', 'ver')
  listItens(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    // Custo/valor em R$ conforme a permissão "ver_financeiro" do perfil.
    return this.service.listItens(user.tenantId, !!user.permissoes?.ver_financeiro, atual);
  }

  @Patch('itens/:id')
  @RequirePerm('estoque', 'editar')
  updateItem(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: CreateItemDto,
  ) {
    return this.service.updateItem(user.tenantId, id, dto, atual, user);
  }

  // "Conferi o rótulo", da tela Avisos ao cliente (mig 628): só os alérgenos e o álcool deste insumo, também do compartilhado pela rede.
  @Post('itens/:id/rotulo')
  @HttpCode(200)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'editar')
  conferirRotulo(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: unknown,
  ) {
    return this.service.conferirRotulo(user.tenantId, idDaRota(id), lerPelaPorta(ConferirRotuloDto, dto), atual, user);
  }

  // Excluir produto: só gerente e presidente. A 1ª rota diz ANTES se pode e, se não, por quê
  // (saldo, ficha técnica, cardápio) — a tela mostra o motivo no lugar da confirmação. A 2ª
  // confere de novo e exclui (o produto recebe `deleted_at`; o histórico fica).
  @Get('itens/:id/exclusao')
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'editar')
  exclusaoDoItem(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
  ) {
    return this.service.exclusaoDoItem(user.tenantId, id, atual);
  }

  @Delete('itens/:id')
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'editar')
  removerItem(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
  ) {
    return this.service.removerItem(user.tenantId, id, atual, user);
  }

  // ----- Importar / exportar o cadastro por planilha (Excel .xlsx ou CSV) -----
  // Prévia em memória: NÃO grava. Devolve cada produto como novo, igual ou parecido.
  @Post('itens/importar/previa')
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  @UseInterceptors(FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: 5 * 1024 * 1024 } }))
  importarPrevia(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @UploadedFile() file?: { buffer?: Buffer; originalname?: string },
  ) {
    return this.planilha.previa(user.tenantId, file?.buffer ?? Buffer.alloc(0), file?.originalname ?? '', atual);
  }

  // Grava os produtos conferidos (um envio só). Nome que já existe é pulado, não duplicado.
  @Post('itens/importar')
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  importar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @Body() dto: any,
  ) {
    return this.planilha.importar(user.tenantId, dto, atual, user);
  }

  // Exporta o cadastro (ou só os `ids` da lista filtrada). Custo e valor em R$ só saem para
  // quem tem a permissão "ver_financeiro" — a mesma regra da lista.
  @Post('itens/exportar')
  @RequirePerm('estoque', 'ver')
  exportar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: { formato?: string; ids?: string[] },
  ) {
    return this.planilha.exportar(user.tenantId, !!user.permissoes?.ver_financeiro, atual, dto?.formato, dto?.ids);
  }

  // ----- Destilado: só entra com a chave da nota (mig 635; a trava mora em `common/destilado.ts`) -----
  // O que a tela da entrada precisa: os destilados do pedido ou da nota, quem pode ter aberto a caixa e o vendedor. ANTES de `:id`.
  @Get('destilados/entrada')
  @RequirePerm('estoque', 'ver')
  destiladosDaEntrada(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('tipo') tipo?: string,
    @Query('id') id?: string,
  ) {
    return this.destilados.daEntrada(user, tipo, idDaRota(id ?? ''), atual);
  }

  // "Desconfiei desta bebida": o que já está junto, o que se vendeu desde a entrada e o que tirar do cardápio. `entrada`: qual delas.
  @Get('destilados/:id')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  suspeita(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Query('entrada') entrada?: string) {
    return this.destilados.suspeita(user, idDaRota(id), entrada ? idDaRota(entrada) : null, atual);
  }

  @Get('destilados/:id/pasta')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  async pastaDaSuspeita(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Query('entrada') entrada?: string) {
    const p = await this.destilados.pasta(user, idDaRota(id), entrada ? idDaRota(entrada) : null, atual);
    return new StreamableFile(p.bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(p.nome), length: p.bytes.length });
  }

  // ----- Categorias de insumo (cadastro próprio) -----
  @Get('categorias-item')
  @RequirePerm('estoque', 'ver')
  listCategorias(@CurrentUser() user: AuthUser) {
    return this.service.listCategorias(user.tenantId);
  }

  @Post('categorias-item')
  @Roles('presidente', 'gerente', 'supervisao')
  createCategoria(
    @CurrentUser() user: AuthUser,
    @Body() dto: { nome: string; cor?: string; chave?: string }, // `chave`: a intenção (EST-R3-12) — o 2º clique devolve a 1ª
  ) {
    return this.service.createCategoria(user.tenantId, dto);
  }

  @Delete('categorias-item/:id')
  @Roles('presidente', 'gerente', 'supervisao')
  removerCategoria(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.removerCategoria(user.tenantId, id);
  }

  @Post('movimentos')
  @RequirePerm('estoque', 'editar')
  createMovimento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: CreateMovimentoDto,
  ) {
    return this.service.createMovimento(user.tenantId, dto, atual, user);
  }

  // O dia de hoje NA LOJA em uso, pelo fuso dela (EST-R1-25): a data inicial da gaveta de movimento — a mesma régua do movimento sem
  // data (`diaDaLojaDoEstoque`), como `GET /recebimentos/hoje` e `GET /desperdicios/hoje`.
  @Get('hoje')
  @RequirePerm('estoque', 'ver')
  hoje(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.hoje(user.tenantId, atual).then((hoje) => ({ hoje }));
  }

  @Get('movimentos')
  @RequirePerm('estoque', 'ver')
  listMovimentos(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('itemId') itemId: string,
  ) {
    return this.service.listMovimentos(user.tenantId, itemId, atual, !!user.permissoes?.ver_financeiro);
  }

  // MOVIMENTAÇÕES DO PRODUTO (frente "Movimentações do estoque", M1; protótipo `regem-estoque-movimentacoes.html`): a lista com o
  // saldo e o custo médio depois de cada linha, as vendas por dia e a correção dobrada na linha original. Sem "Ver valores em R$",
  // nenhum valor em R$ sai.
  @Get('movimentacoes')
  @RequirePerm('estoque', 'ver')
  movimentacoes(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('itemId') itemId?: string,
    @Query('dias') dias?: string,
    @Query('tipo') tipo?: string,
    @Query('antesDe') antesDe?: string,
    @Query('limite') limite?: string,
    // EST-R1-102: o "Personalizar…" manda a data de início (a data operacional, no dia da loja), não os dias.
    @Query('desde') desde?: string,
    // EST-R1-103: a busca no servidor, antes da página e das contagens.
    @Query('busca') busca?: string,
    // EST-R1-104: a planilha — o conjunto inteiro com os mesmos filtros, sem página.
    @Query('todas') todas?: string,
  ) {
    return this.movimentacoesSvc.listar(user.tenantId, { itemId, dias, desde, tipo, antesDe, limite, busca, todas }, atual, !!user.permissoes?.ver_financeiro);
  }

  // OS LANÇAMENTOS DE UM DOCUMENTO (M3, "Pela nota e pela contagem"): o pedido, a nota avulsa ou a contagem, item a item, cada um
  // com a linha no formato da gaveta Movimentações (o que corrige e o que desfaz) e, no pedido e na nota, se o recebimento
  // inteiro ainda se desfaz. Sem "Ver valores em R$", nenhum valor em R$ sai.
  @Get('movimentacoes/documento')
  @RequirePerm('estoque', 'ver')
  movimentacoesDoDocumento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('tipo') tipo?: string,
    @Query('id') id?: string,
  ) {
    return this.movimentacoesSvc.lancamentosDoDocumento(user.tenantId, { tipo, id }, atual, !!user.permissoes?.ver_financeiro);
  }

  // CORRIGIR e DESFAZER um lançamento (MV-2 a MV-10): estorno + lançamento novo, com a senha de quem libera (presidente, gerente
  // ou supervisão; 5 erros em 10 min travam a pessoa por 10 min), o motivo e a chave da intenção. `previa: true` só calcula.
  // O corpo vai CRU ao serviço, que o confere por inteiro (campo desconhecido = 400; o pipe global o descartaria calado).
  @Post('movimentos/:id/corrigir')
  @RequirePerm('estoque', 'editar')
  corrigirMovimento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() corpo: unknown,
  ) {
    return this.movimentacoesSvc.corrigir(user.tenantId, id, corpo, atual, user);
  }

  @Post('movimentos/:id/desfazer')
  @RequirePerm('estoque', 'editar')
  desfazerMovimento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() corpo: unknown,
  ) {
    return this.movimentacoesSvc.desfazer(user.tenantId, id, corpo, atual, user);
  }

  // DESFAZER O RECEBIMENTO INTEIRO (MV-9): cada entrada viva do pedido ou da nota ganha o estorno, o documento volta a receber
  // (o novo recebimento entra na cadeia de cada linha) e a conta a pagar não muda. A mesma senha, chave e prévia da correção.
  @Post('recebimento/pedidos/:id/desfazer')
  @RequirePerm('estoque', 'editar')
  desfazerRecebimentoDoPedido(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() corpo: unknown,
  ) {
    return this.movimentacoesSvc.desfazerRecebimento(user.tenantId, { tipo: 'pedido', id }, corpo, atual, user);
  }

  @Post('recebimento/notas/:id/desfazer')
  @RequirePerm('estoque', 'editar')
  desfazerRecebimentoDaNota(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() corpo: unknown,
  ) {
    return this.movimentacoesSvc.desfazerRecebimento(user.tenantId, { tipo: 'nota', id }, corpo, atual, user);
  }

  // CORRIGIR O CONTADO DE UM ITEM DA CONTAGEM (o lápis por item): com ajuste, pela cadeia dele; o que bateu (sem lançamento)
  // ganha o ajuste agora, ligado ao item. A contagem depois trava (MV-6).
  @Post('contagens/itens/:id/corrigir')
  @RequirePerm('estoque', 'editar')
  corrigirItemDaContagem(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() corpo: unknown,
  ) {
    return this.movimentacoesSvc.corrigirItemDaContagem(user.tenantId, id, corpo, atual, user);
  }

  // Inteligência de estoque: valorização + reposição (ROP) + curva ABC no período.
  @Get('inteligencia')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  inteligencia(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio: string,
    @Query('fim') fim: string,
  ) {
    // O padrão (os últimos 30 dias) pelo dia da OPERAÇÃO (V46): o `toISOString()` dava o dia de amanhã depois das 21h.
    const hoje = hojeISO();
    return this.service.inteligencia(
      user.tenantId,
      inicio || somarDias(hoje, -29),
      fim || hoje,
      !!user.permissoes?.ver_financeiro,
      atual,
    );
  }

  // Validades FEFO: lotes por vencimento com status.
  @Get('validades')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  validades(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.validades(user.tenantId, atual);
  }

  // CMV real (EI + Compras − EF) × teórico → desvio. Período padrão: mês corrente.
  // CMV é relatório de custo (financeiro) → exige a permissão "ver_financeiro".
  @Get('cmv')
  @RequirePerm('ver_financeiro')
  cmv(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    // O mês corrente DA LOJA (EST-G-03 da revisão de 25/11/2026): antes o relógio do servidor — na nuvem (UTC), às 21h30 do
    // dia 30 o painel já mostrava "01/12 a 01/12". O intervalo que a pessoa escolhe continua valendo.
    const hoje = hojeISO();
    return this.service.cmvReal(user.tenantId, inicio || `${hoje.slice(0, 8)}01`, fim || hoje, atual);
  }

  // Gera o snapshot de estoque de hoje (bootstrap/teste; o job mensal faz automático).
  @Post('snapshot')
  @Roles('presidente', 'gerente')
  snapshot(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.gerarSnapshot(user.tenantId, undefined, atual);
  }

  // Alertas persistidos (ROP/FEFO) — gerados pelos jobs, resolvidos pelo gestor.
  @Get('alertas')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  alertas(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.listarAlertas(user.tenantId, atual);
  }

  @Post('alertas/:id/resolver')
  @Roles('presidente', 'gerente', 'supervisao')
  resolverAlerta(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
  ) {
    return this.service.resolverAlerta(user.tenantId, id, user.colaboradorId, atual);
  }
}
