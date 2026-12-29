import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, inArray, isNotNull, isNull, desc, sql } from 'drizzle-orm';
import { exigirBooleano } from '../../common/exigir';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  itemEstoque,
  itemFornecedor,
  movimentoEstoque,
  alertaEstoque,
  categoriaItem,
  itemConversao,
  fichaIngrediente,
  fornecedor,
  setor,
  produto,
  opcao,
  complementoOpcao,
} from '../../db/schema';
import { arredondarEstoque, CASAS_INFORMADO, chaveUnidade, fatorParaEstoque, type Conversao } from '../../common/conversao-unidade';
import { chaveNome, limparMarcas, limparNome } from './produto-nome';
import { lerMarcacaoDeAlergenos } from '../../common/alergenos';
import {
  alcoolDoDto, avisosDaLinhaDoInsumo, avisosDoInsumoMudado, avisosDoInsumoNovo, destiladoDoDto, gravarRotuloPelaLoja, type MudancaDosAvisos,
} from './avisos-do-insumo';
import { produtosComEntradaForaDoCusto } from '../../common/custo-fora-da-faixa';
import { apelidosDeUnidade, conferirConversoes, exigirUnidade, normalizarUnidade, UNIDADES_ESTOQUE } from './unidades';
import { ConferirRotuloDto } from './dto/conferir-rotulo.dto';
import { CreateItemDto } from './dto/create-item.dto';
import { CreateMovimentoDto } from './dto/create-movimento.dto';
import { furoCmv } from '../../common/regras-negocio';
import { hojeISO, somarDias } from '../../common/data';
import { diasCivisDoPeriodo, periodoDaTela } from '../../common/periodo';
import { exigirLojaParaLancar } from '../../common/loja-lancamento';
import { diaDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { consumirLotes } from '../../common/lotes';
import { travarInsumos } from '../../common/trava-do-insumo';
import { conferirInsumosVivos } from '../../common/insumo-vivo';
import { exigirQueCaiba, recusarSemNota } from '../../common/destilado';
import { sqlEntradaDeCompra } from '../../common/custo-refeito';
import { uuidDeChave } from '../../common/id-deterministico';
import {
  contarLojas,
  gravarEstoqueMinimoDaLoja,
  sqlCustoDaLoja,
  sqlDiasSegurancaDaLoja,
  sqlLojasDoItem,
  sqlMinimoDaLoja,
  sqlSaldoDaLoja,
  sqlSaldoEGiroDaLoja,
} from '../../common/custo-loja';
import { sqlUnidade, sqlUnidadeOuRede, condUnidade, condUnidadeOuRede } from '../../common/filtro-unidade';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { conferirFichaDoProduto, custoDosProdutosFeitos, fichaExiste } from '../fichas/fichas-carga';
import { diasParaVencerNaLoja, fusoDoLoteSemLoja } from '../../common/validade-do-lote';

// Ator da operação (para auditoria) — vem do @CurrentUser do controller.
type Ator = { colaboradorId?: string; categoria?: string };

/** Os alérgenos que a tela manda (mig 454): null limpa; a marcação passa pela regra comum (fora da lista = 400). */
function alergenosDoDto(v: Record<string, unknown> | null | undefined) {
  if (v == null) return null;
  try {
    return lerMarcacaoDeAlergenos(v);
  } catch (e) {
    throw new BadRequestException((e as Error)?.message ?? 'Alérgenos inválidos.');
  }
}

/**
 * A CATEGORIA DO PRODUTO (H2 da auditoria do Estoque, rodada 2 de 07/12/2026): criar e editar gravavam qualquer id — a categoria
 * excluída (o seletor ainda aberto em outra tela) e a de OUTRA empresa (a lista mostrava o nome dela, V130). E o cruzamento com a
 * exclusão (`removerCategoria`, frente B): a exclusão contava "nenhum produto ativo", o produto era ligado logo depois e ficava numa
 * categoria excluída — a chave estrangeira pega `for key share`, que a exclusão lógica (um `update`) não respeita (ERR-1494).
 * Lida `for share`, na transação que grava e antes da 1ª gravação (V86):
 *  • a exclusão em curso (`for update`) termina antes e esta leitura já a vê → 409 `CATEGORIA_EXCLUIDA`;
 *  • a exclusão que chega depois espera esta gravação e conta o produto → 409 `CATEGORIA_EM_USO` (o da frente B).
 * Sem categoria (vazio), nada a conferir.
 */
/**
 * O FORNECEDOR DO PRODUTO (lateral da frente H, auditoria do Estoque de 07/12/2026 — V130): criar e editar gravavam qualquer id em
 * `item_estoque.fornecedor_id` e `item_fornecedor` (a chave estrangeira só confere que o fornecedor EXISTE, em qualquer empresa) e as
 * telas que juntam o fornecedor pelo id sem a empresa (Estoque › Inteligência, a gaveta Movimentações) mostravam o nome do fornecedor
 * de OUTRA empresa. Só os ids NOVOS se conferem (o editar reenvia os que o produto já tem, inclusive o fornecedor que depois foi
 * excluído — ele continua editável); id que não é desta empresa → 400 `FORNECEDOR_INVALIDO`, nada salvo, antes da 1ª gravação (V86).
 */
async function exigirFornecedoresDaEmpresa(tx: any, tenantId: string, ids: (string | null | undefined)[], jaLigados: string[] = []): Promise<void> {
  const novos = [...new Set(ids.filter((x): x is string => !!x))].filter((x) => !jaLigados.includes(x));
  if (!novos.length) return;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validos = novos.filter((x) => uuid.test(x));
  const r: any = validos.length
    ? await tx.execute(sql`
        select id::text as id from fornecedor
         where tenant_id = ${tenantId} and id in (${sql.join(validos.map((x) => sql`${x}::uuid`), sql`, `)})`)
    : [];
  const achados = new Set(((r.rows ?? r) as { id: string }[]).map((x) => x.id.toLowerCase()));
  if (novos.some((x) => !achados.has(x.toLowerCase())))
    throw new BadRequestException({
      statusCode: 400,
      code: 'FORNECEDOR_INVALIDO',
      message: 'O fornecedor escolhido não existe nesta empresa: nada foi salvo. Feche, abra o produto de novo e escolha o fornecedor na lista.',
    });
}

async function exigirCategoriaAtiva(tx: any, tenantId: string, categoriaItemId: string | null | undefined): Promise<void> {
  if (!categoriaItemId) return;
  const r: any = await tx.execute(sql`
    select nome, deleted_at is not null as excluida from categoria_item
     where id = ${categoriaItemId}::uuid and tenant_id = ${tenantId}
       for share`);
  const [cat] = (r.rows ?? r) as { nome: string; excluida: boolean }[];
  if (!cat)
    throw new BadRequestException({
      statusCode: 400,
      code: 'CATEGORIA_INVALIDA',
      message: 'A categoria escolhida não existe nesta empresa: nada foi salvo. Feche, abra o produto de novo e escolha a categoria na lista.',
    });
  if (cat.excluida)
    throw new ConflictException({
      statusCode: 409,
      code: 'CATEGORIA_EXCLUIDA',
      message: `A categoria "${cat.nome}" foi excluída: nada foi salvo. Escolha outra categoria (ou nenhuma).`,
    });
}

@Injectable()
export class EstoqueService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    // O aviso "o saldo mudou" para a pausa por estoque (EST-R1-02). Opcional: os testes montam sem ele.
    @Optional() readonly events?: EventEmitter2,
  ) {}

  async createItem(
    tenantId: string,
    dto: CreateItemDto,
    atual: string | null = null,
    ator?: Ator,
  ) {
    const nome = limparNome(dto.nome);
    if (!nome) throw new BadRequestException('Dê um nome ao produto.');
    // Unidade da LISTA (unidades.ts): "L" vira litro, texto fora dela é recusado.
    const unidadeMedida =
      dto.unidadeMedida === undefined ? 'unidade' : exigirUnidade(dto.unidadeMedida, 'Unidade principal');
    const conversoes = this.validarConversoes(dto.conversoes);
    // Usuário de loja (ou presidente com filial escolhida) grava sempre na
    // unidade atual; o dto só vale quando não há unidade no contexto.
    const unidadeId = atual ?? dto.unidadeId ?? null;
    // Fornecedor principal: 1º da lista N:N, ou o campo legado.
    const principal = dto.fornecedorIds?.length ? dto.fornecedorIds[0] : dto.fornecedorId;
    const marcas = limparMarcas(dto.marcas);
    const alergenos = alergenosDoDto(dto.alergenos) ?? null;
    const alcool = alcoolDoDto(dto.alcool) ?? null;
    const destilado = destiladoDoDto(dto.destilado);
    const row = await this.db.transaction(async (tx) => {
      await this.travarNomes(tx, tenantId);
      await this.exigirNomeLivre(tx, tenantId, nome, unidadeId);
      const setores = await this.resolverSetores(tx, tenantId, dto);
      // FEITO NA LOJA (mig 314): a ficha tem de existir e render na unidade do produto.
      const fichaId = dto.fichaId
        ? (await conferirFichaDoProduto(tx, tenantId, { fichaId: dto.fichaId, unidade: unidadeMedida, nome })).id
        : null;
      await exigirCategoriaAtiva(tx, tenantId, dto.categoriaItemId); // H2: só a categoria ativa desta empresa, travada
      await exigirFornecedoresDaEmpresa(tx, tenantId, [principal, ...(dto.fornecedorIds ?? [])]); // V130: só fornecedor desta empresa
      const avisos = await avisosDoInsumoNovo(tx, tenantId, { marcacao: alergenos, alcool, destilado, marcas, fornecedores: [principal, ...(dto.fornecedorIds ?? [])] }, ator?.colaboradorId ?? null);
      const [novo] = await tx
        .insert(itemEstoque)
        .values({
          tenantId,
          unidadeId: unidadeId ?? undefined,
          nome,
          nomeComercial: limparNome(dto.nomeComercial) || null,
          marcas,
          alergenos,
          ...avisos, // contém álcool e o retrato do rótulo conferido (mig 628); destilado e desde quando (mig 635)
          fichaId,
          unidadeMedida,
          estoqueMinimo:
            dto.estoqueMinimo != null ? String(dto.estoqueMinimo) : undefined,
          categoria: dto.categoria,
          fornecedorId: principal,
          categoriaItemId: dto.categoriaItemId,
          setorId: setores?.setorId ?? undefined,
          setoresExtras: setores?.setoresExtras ?? [],
          validade: dto.validade || undefined,
          validadeAbertoDias: dto.validadeAbertoDias ?? undefined,
          validadeObrigatoria: dto.validadeObrigatoria === undefined ? false : exigirBooleano(dto.validadeObrigatoria, 'Validade obrigatória no recebimento'),
        })
        .returning();
      await this.gravarConversoes(tx, tenantId, novo.id, conversoes);
      await this.gravarFornecedores(tx, tenantId, novo.id, dto.fornecedorIds, dto.fornecedorId);
      return novo;
    });
    // Auditoria: insumo criado.
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria,
      tipo: 'estoque',
      acao: 'item_criado',
      entidadeTipo: 'item_estoque',
      entidadeId: row.id,
      origem: 'web',
    });
    return row;
  }

  // Nome de produto não se repete. Não há índice único no banco de propósito: o cadastro
  // sincroniza nos dois sentidos, e um índice faria o sync recusar para sempre o produto criado
  // com o mesmo nome na loja e na nuvem. A trava é da TRANSAÇÃO e por empresa (mesma técnica da
  // auditoria; chave 1 = cadastro de produto): sem ela, duas gravações simultâneas passariam as
  // duas pela conferência. Some sozinha no commit ou no rollback. (Pública: a importação de
  // planilha grava produtos por outro caminho e usa a mesma trava.)
  async travarNomes(tx: any, tenantId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}), 1)`);
  }

  // Recusa (409) o nome que já existe — sem diferenciar maiúscula, acento, espaço e pontuação.
  // Produto exclusivo de uma loja só esbarra nos da própria loja e nos compartilhados; o
  // compartilhado esbarra em todos (é o cadastro que as lojas enxergam).
  private async exigirNomeLivre(
    tx: any,
    tenantId: string,
    nome: string,
    unidadeId: string | null,
    ignorarId?: string,
  ) {
    const outros: { id: string; nome: string; unidadeId: string | null }[] = await tx
      .select({ id: itemEstoque.id, nome: itemEstoque.nome, unidadeId: itemEstoque.unidadeId })
      .from(itemEstoque)
      .where(and(eq(itemEstoque.tenantId, tenantId), isNull(itemEstoque.deletedAt)));
    const chave = chaveNome(nome);
    const igual = outros.find(
      (o) =>
        o.id !== ignorarId &&
        chaveNome(o.nome) === chave &&
        (o.unidadeId == null || unidadeId == null || o.unidadeId === unidadeId),
    );
    if (igual) throw new ConflictException(`Já existe um produto com este nome: "${igual.nome}".`);
  }

  // Setores de estoque do produto (mig 307). `setorIds` (lista: o 1º é o principal) ou, na
  // ausência, o campo legado `setorId` — que mexe só no principal e mantém os demais.
  // Nenhum dos dois = não mexe (null). Setor de outra empresa ou excluído é recusado.
  private async resolverSetores(
    tx: any,
    tenantId: string,
    dto: { setorId?: string; setorIds?: string[] },
  ): Promise<{ setorId: string | null; setoresExtras?: string[] } | null> {
    if (dto.setorIds === undefined && dto.setorId === undefined) return null;
    const ids =
      dto.setorIds !== undefined
        ? [...new Set(dto.setorIds.filter(Boolean))]
        : dto.setorId
          ? [dto.setorId]
          : [];
    if (ids.length) {
      const achados = await tx
        .select({ id: setor.id })
        .from(setor)
        .where(and(eq(setor.tenantId, tenantId), inArray(setor.id, ids), isNull(setor.deletedAt)));
      if (achados.length !== ids.length)
        throw new BadRequestException('Setor de estoque não encontrado. Atualize a tela e escolha de novo.');
    }
    return dto.setorIds !== undefined
      ? { setorId: ids[0] ?? null, setoresExtras: ids.slice(1) }
      : { setorId: ids[0] ?? null };
  }

  // Replace-all dos fornecedores (N:N) de um insumo. Aceita a lista nova (fornecedorIds)
  // ou, na ausência, o campo legado (fornecedorId). Só grava quando algum é informado.
  private async gravarFornecedores(
    tx: any,
    tenantId: string,
    itemId: string,
    fornecedorIds?: string[],
    legado?: string,
  ) {
    if (fornecedorIds === undefined && legado === undefined) return; // nada a mexer
    const ids = [...new Set((fornecedorIds ?? (legado ? [legado] : [])).filter(Boolean))];
    await tx
      .delete(itemFornecedor)
      .where(and(eq(itemFornecedor.tenantId, tenantId), eq(itemFornecedor.itemId, itemId)));
    if (ids.length)
      await tx
        .insert(itemFornecedor)
        .values(ids.map((fornecedorId) => ({ tenantId, itemId, fornecedorId })))
        .onConflictDoNothing();
  }

  // Edita um insumo (campos + conversões replace-all).
  async updateItem(
    tenantId: string,
    id: string,
    dto: CreateItemDto,
    atual: string | null = null,
    ator?: Ator,
  ) {
    // Estoque mínimo é DA LOJA numa empresa de duas lojas (mig 257):
    //  • com loja escolhida, grava o da loja — inclusive em insumo de cadastro compartilhado,
    //    em que a loja não edita o cadastro (continua só do dono do cadastro), só o mínimo dela;
    //  • em "todas", a tela mostra a SOMA das lojas e trava o campo; o valor que vier é
    //    ignorado para não gravar a soma como mínimo do cadastro.
    // Empresa de uma loja: segue no cadastro, como sempre.
    const lojas = await contarLojas(this.db, tenantId);
    const minimoDaLoja = lojas > 1 && !!atual && dto.estoqueMinimo != null;
    if (minimoDaLoja) {
      const [alvo] = await this.db
        .select({ id: itemEstoque.id, unidadeId: itemEstoque.unidadeId })
        .from(itemEstoque)
        .where(
          and(
            eq(itemEstoque.id, id),
            eq(itemEstoque.tenantId, tenantId),
            condUnidadeOuRede(itemEstoque.unidadeId, atual),
            isNull(itemEstoque.deletedAt),
          ),
        );
      if (!alvo) throw new NotFoundException('Item não encontrado');
      // O mínimo do produto DA PRÓPRIA LOJA vai na MESMA transação do cadastro, depois das conferências (EST-R3-08 da auditoria do
      // Estoque, rodada 3): antes era gravado aqui, fora dela — a troca de kg para g era recusada (o produto tem histórico) e o
      // mínimo da filial já tinha ido de 1 para 50 kg. O produto compartilhado (sem loja) só grava o mínimo da loja e sai.
      // O que o rótulo diz (mig 628) vai junto com ele: a embalagem está na mão de quem está na loja (como em `conferirRotulo`).
      if (alvo.unidadeId == null) {
        const { row, avisos } = await this.db.transaction(async (tx) => {
          const avisos = await gravarRotuloPelaLoja(
            tx,
            tenantId,
            id,
            {
              marcacao: dto.alergenos === undefined ? undefined : alergenosDoDto(dto.alergenos),
              alcool: alcoolDoDto(dto.alcool),
              destilado: destiladoDoDto(dto.destilado),
              marcas: dto.marcas === undefined ? undefined : limparMarcas(dto.marcas),
              fornecedorIds: dto.fornecedorIds,
              fornecedorId: dto.fornecedorId,
              conferiu: dto.rotuloConferido === true ? 'tudo' : undefined,
            },
            ator?.colaboradorId ?? null,
          );
          await gravarEstoqueMinimoDaLoja(tx, tenantId, id, atual!, Number(dto.estoqueMinimo));
          const [row] = await tx.select().from(itemEstoque).where(eq(itemEstoque.id, id));
          return { row, avisos };
        });
        await this.auditoria.registrar({
          tenantId,
          atorId: ator?.colaboradorId,
          atorPerfil: ator?.categoria,
          tipo: 'estoque',
          acao: 'item_minimo_loja',
          entidadeTipo: 'item_estoque',
          entidadeId: id,
          detalhe: { unidadeId: atual, estoqueMinimo: Number(dto.estoqueMinimo), ...(avisos ? { nome: row.nome, avisos } : {}) },
          origem: 'web',
        });
        return { ...row, estoqueMinimo: String(dto.estoqueMinimo) };
      }
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    const nome = dto.nome !== undefined ? limparNome(dto.nome) : undefined;
    if (nome !== undefined) {
      if (!nome) throw new BadRequestException('Dê um nome ao produto.');
      patch.nome = nome;
    }
    // Nome comercial e marcas (mig 311): ausente mantém; vazio limpa.
    if (dto.nomeComercial !== undefined) patch.nomeComercial = limparNome(dto.nomeComercial) || null;
    if (dto.marcas !== undefined) patch.marcas = limparMarcas(dto.marcas);
    // Alérgenos (mig 454): ausente mantém; null limpa (ninguém conferiu); a marcação conferida pela regra comum.
    if (dto.alergenos !== undefined) patch.alergenos = alergenosDoDto(dto.alergenos);
    if (dto.unidadeMedida !== undefined)
      patch.unidadeMedida = exigirUnidade(dto.unidadeMedida, 'Unidade principal');
    const conversoes = this.validarConversoes(dto.conversoes);
    if (dto.estoqueMinimo != null && lojas <= 1) patch.estoqueMinimo = String(dto.estoqueMinimo);
    if (dto.categoria !== undefined) patch.categoria = dto.categoria;
    // Fornecedor principal segue o 1º da lista N:N (quando enviada); senão o campo legado.
    if (dto.fornecedorIds !== undefined) patch.fornecedorId = dto.fornecedorIds[0] ?? null;
    else if (dto.fornecedorId !== undefined) patch.fornecedorId = dto.fornecedorId || null;
    if (dto.categoriaItemId !== undefined)
      patch.categoriaItemId = dto.categoriaItemId || null;
    if (dto.validade !== undefined) patch.validade = dto.validade || null;
    if (dto.validadeAbertoDias !== undefined) patch.validadeAbertoDias = dto.validadeAbertoDias ?? null;
    // Validade obrigatória no recebimento (mig 504): ausente mantém (V16); liga/desliga conferido (V15).
    if (dto.validadeObrigatoria !== undefined) patch.validadeObrigatoria = exigirBooleano(dto.validadeObrigatoria, 'Validade obrigatória no recebimento');
    const doItem = and(
      eq(itemEstoque.id, id),
      eq(itemEstoque.tenantId, tenantId),
      condUnidade(itemEstoque.unidadeId, atual), // só edita item da própria unidade
      isNull(itemEstoque.deletedAt),
    );
    let fichasAjustadas = 0;
    let vinculosAjustados = 0;
    const alcool = alcoolDoDto(dto.alcool);
    const destilado = destiladoDoDto(dto.destilado);
    let mudancaDosAvisos: MudancaDosAvisos | null = null;
    const row = await this.db.transaction(async (tx) => {
      // A TROCA DA UNIDADE PRINCIPAL e o movimento do mesmo insumo em FILA (EST-R1-23 da auditoria do Estoque, 04/12/2026): a
      // conferência do histórico (abaixo) era feita sem trava — a entrada de 10 kg gravada entre ela e a gravação da troca virava
      // 10 g. Com o insumo travado ANTES de ler (`travarInsumos`, a mesma trava do movimento à mão e da contagem), quem chega
      // depois espera: a troca que vem depois da entrada acha o histórico e recusa; a entrada que vem depois da troca confere a
      // unidade que a pessoa viu e recusa (`createMovimento`).
      if (patch.unidadeMedida !== undefined) await travarInsumos(tx, tenantId, [id]);
      // Como o produto estava antes (unidade e conversões): as linhas de ficha que usam uma
      // unidade convertida dele dependem disso — ver `reconverterFichas`.
      const mexeNaUnidade = !!conversoes || patch.unidadeMedida !== undefined;
      const [velho] = mexeNaUnidade
        ? await tx.select({ unidade: itemEstoque.unidadeMedida }).from(itemEstoque).where(doItem)
        : [];
      const conversoesVelhas: Conversao[] = velho
        ? await tx
            .select({ unidadeDe: itemConversao.unidadeDe, fator: itemConversao.fator, unidadePara: itemConversao.unidadePara })
            .from(itemConversao)
            .where(and(eq(itemConversao.tenantId, tenantId), eq(itemConversao.itemId, id)))
        : [];
      // A UNIDADE PRINCIPAL não muda em produto com histórico (EST-A-01 da revisão de 25/11/2026): o saldo, os lotes, o custo
      // médio e o mínimo já gravados estão na unidade antiga — trocar kg por grama só trocava o rótulo, e 10 kg a R$ 20/kg
      // viravam 10 g a R$ 20/g. Trocar a grafia da mesma unidade ("KG" → "kg") segue livre; produto sem movimento nem lote, também.
      if (velho && patch.unidadeMedida !== undefined && normalizarUnidade(velho.unidade) !== patch.unidadeMedida) {
        // A conferência sem diferença (o ajuste de 0, EST-R1-22) não é histórico de saldo: não prende a unidade.
        const hist: any = await tx.execute(sql`
          select exists (select 1 from movimento_estoque where tenant_id = ${tenantId} and item_id = ${id} and quantidade <> 0) as mov,
                 exists (select 1 from lote where tenant_id = ${tenantId} and item_id = ${id} and deleted_at is null) as lote`);
        const h = (hist.rows ?? hist)[0] ?? {};
        if (h.mov || h.lote)
          throw new ConflictException(
            `A unidade principal não muda em produto que já tem ${h.mov ? 'movimentos de estoque' : 'lotes'}: o saldo, o custo e o mínimo estão em "${velho.unidade}". ` +
              'Para usar outra unidade, crie uma conversão (ex.: 1 kg = 1000 grama) ou cadastre um produto novo na unidade certa.',
          );
        // OS DOCUMENTOS AINDA ABERTOS (EST-R1-72 da auditoria do Estoque, rodada 1 de 06/12/2026): o pedido e a nota avulsa que ainda
        // não entraram guardam a quantidade e o custo NA UNIDADE DE AGORA — 2 a R$ 20 eram 2 kg a R$ 20/kg; trocada para grama, a
        // confirmação lançava 2 g a R$ 20/g (o certo: 2.000 g a R$ 0,02/g). A troca é recusada enquanto um deles estiver aberto,
        // dizendo quais. Lido DEPOIS da trava do insumo (acima): a confirmação do documento pega a mesma trava (`compras.receber`,
        // `recebimento.confirmar`) e a criação também (`createLista`, `recebimento.create`) — a troca e o documento ficam em fila.
        const abertos: any = await tx.execute(sql`
          select d.tipo, d.nome, count(*) over ()::int as total
            from (
              select distinct 'pedido' as tipo, l.id, ('pedido "' || l.nome || '"') as nome, l.created_at as em
                from compra_item ci
                join compra_lista l on l.id = ci.lista_id and l.tenant_id = ci.tenant_id
               where ci.tenant_id = ${tenantId} and ci.item_id = ${id}
                 and l.deleted_at is null and l.status not in ('recebida', 'cancelada')
              union all
              select distinct 'nota', r.id, coalesce('nota ' || nullif(btrim(r.nota_ref), ''), 'nota sem número'), r.created_at
                from recebimento_item ri
                join recebimento r on r.id = ri.recebimento_id and r.tenant_id = ri.tenant_id
               where ri.tenant_id = ${tenantId} and ri.item_id = ${id}
                 and r.deleted_at is null and r.status <> 'conferido'
            ) d
           order by d.em, d.id
           limit 5`);
        const docs = (abertos.rows ?? abertos) as { tipo: string; nome: string; total: number }[];
        if (docs.length) {
          const total = Number(docs[0].total);
          const nomes = docs.map((d) => d.nome).join(', ') + (total > docs.length ? ` e mais ${total - docs.length}` : '');
          throw new ConflictException({
            statusCode: 409,
            code: 'UNIDADE_COM_DOCUMENTO_ABERTO',
            message:
              `A unidade principal não muda enquanto houver pedido ou nota em aberto com este produto (${nomes}): a quantidade e o custo ` +
              `deles estão em "${velho.unidade}" e entrariam no estoque como "${patch.unidadeMedida}". Receba ou exclua esses documentos ` +
              'antes, ou crie uma conversão (ex.: 1 kg = 1000 grama).',
            details: { documentos: docs.map(({ tipo, nome }) => ({ tipo, nome })), total },
          });
        }
      }
      if (nome !== undefined) {
        // Só confere o nome quando ele MUDA: produto que já estava repetido antes desta regra
        // continua editável (para o dono poder arrumar), mas ninguém vira repetido por edição.
        await this.travarNomes(tx, tenantId);
        const [antes] = await tx
          .select({ nome: itemEstoque.nome, unidadeId: itemEstoque.unidadeId })
          .from(itemEstoque)
          .where(doItem);
        if (!antes) throw new NotFoundException('Item não encontrado');
        if (chaveNome(antes.nome) !== chaveNome(nome))
          await this.exigirNomeLivre(tx, tenantId, nome, antes.unidadeId, id);
      }
      // FEITO NA LOJA (mig 314): ligar, trocar ou desfazer a ligação com a ficha. E quando a UNIDADE
      // do produto muda, a ligação que já existe é conferida de novo (a ficha rende na unidade
      // antiga) — menos a que aponta para ficha já excluída, que só é desfeita.
      if (dto.fichaId !== undefined || patch.unidadeMedida !== undefined) {
        const [agora] = await tx
          .select({ nome: itemEstoque.nome, unidade: itemEstoque.unidadeMedida, fichaId: itemEstoque.fichaId })
          .from(itemEstoque)
          .where(doItem);
        if (!agora) throw new NotFoundException('Item não encontrado');
        const alvo = dto.fichaId !== undefined ? dto.fichaId || null : agora.fichaId;
        if (dto.fichaId !== undefined) patch.fichaId = alvo;
        if (alvo && dto.fichaId === undefined && !(await fichaExiste(tx, tenantId, alvo))) patch.fichaId = null;
        else if (alvo)
          await conferirFichaDoProduto(tx, tenantId, {
            itemId: id,
            fichaId: alvo,
            unidade: (patch.unidadeMedida as string | undefined) ?? agora.unidade,
            nome: (patch.nome as string | undefined) ?? agora.nome,
          });
      }
      // A CATEGORIA (H2 da auditoria do Estoque, rodada 2 de 07/12/2026): conferida só quando MUDA — o produto antigo numa categoria
      // já excluída continua editável (o mesmo id reenviado pela gaveta não liga nada de novo); a troca vai só para uma ativa desta
      // empresa, travada contra a exclusão (`exigirCategoriaAtiva`).
      if (patch.categoriaItemId) {
        const [antes] = await tx.select({ categoria: itemEstoque.categoriaItemId }).from(itemEstoque).where(doItem);
        if (!antes) throw new NotFoundException('Item não encontrado');
        if (antes.categoria !== patch.categoriaItemId) await exigirCategoriaAtiva(tx, tenantId, patch.categoriaItemId as string);
      }
      // O FORNECEDOR (V130): só os ids NOVOS se conferem — os que o produto já tem (principal e N:N) seguem como estão.
      if (dto.fornecedorIds !== undefined || dto.fornecedorId !== undefined) {
        const [antes] = await tx.select({ fornecedor: itemEstoque.fornecedorId }).from(itemEstoque).where(doItem);
        if (!antes) throw new NotFoundException('Item não encontrado');
        const ligados = await tx
          .select({ id: itemFornecedor.fornecedorId })
          .from(itemFornecedor)
          .where(and(eq(itemFornecedor.tenantId, tenantId), eq(itemFornecedor.itemId, id)));
        await exigirFornecedoresDaEmpresa(
          tx,
          tenantId,
          [...(dto.fornecedorIds ?? []), dto.fornecedorId],
          [antes.fornecedor, ...ligados.map((l: { id: string }) => l.id)].filter((x): x is string => !!x),
        );
      }
      const setores = await this.resolverSetores(tx, tenantId, dto);
      if (setores) {
        patch.setorId = setores.setorId;
        if (setores.setoresExtras !== undefined) patch.setoresExtras = setores.setoresExtras;
      }
      // CONTÉM ÁLCOOL e O RÓTULO CONFERIDO (mig 628): entrou marca ou fornecedor que ninguém conferiu, e os pratos que usam este insumo
      // voltam para "falta conferir". Lido com a linha travada, depois das conferências.
      const avisos = await avisosDoInsumoMudado(
        tx,
        tenantId,
        id,
        {
          marcacao: patch.alergenos as ReturnType<typeof alergenosDoDto> | undefined,
          alcool,
          destilado,
          marcas: patch.marcas as string[] | undefined,
          fornecedorIds: dto.fornecedorIds,
          fornecedorId: dto.fornecedorId,
          conferiu: dto.rotuloConferido === true ? 'tudo' : undefined,
        },
        ator?.colaboradorId ?? null,
      );
      Object.assign(patch, avisos.patch);
      mudancaDosAvisos = avisos.mudou;
      const [salvo] = await tx.update(itemEstoque).set(patch).where(doItem).returning();
      if (!salvo) throw new NotFoundException('Item não encontrado');
      if (minimoDaLoja) await gravarEstoqueMinimoDaLoja(tx, tenantId, id, atual!, Number(dto.estoqueMinimo)); // EST-R3-08
      if (conversoes) await this.gravarConversoes(tx, tenantId, id, conversoes);
      if (velho)
        fichasAjustadas = await this.reconverterFichas(
          tx, tenantId, id,
          { unidade: velho.unidade, conversoes: conversoesVelhas },
          { unidade: salvo.unidadeMedida, conversoes: conversoes ?? conversoesVelhas },
        );
      if (velho)
        vinculosAjustados = await this.reconverterVinculos(tx, tenantId, id, {
          unidade: salvo.unidadeMedida,
          conversoes: conversoes ?? conversoesVelhas,
        });
      if (dto.fornecedorIds !== undefined || dto.fornecedorId !== undefined)
        await this.gravarFornecedores(tx, tenantId, id, dto.fornecedorIds, dto.fornecedorId);
      return salvo;
    });
    // Auditoria: insumo editado.
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria,
      tipo: 'estoque',
      acao: 'item_editado',
      entidadeTipo: 'item_estoque',
      entidadeId: id,
      ...(mudancaDosAvisos ? { detalhe: { nome: row.nome, avisos: mudancaDosAvisos } } : {}),
      origem: 'web',
    });
    return { ...row, fichasAjustadas, vinculosAjustados };
  }

  /**
   * "Conferi o rótulo" (mig 628), da tela Avisos ao cliente: só os avisos do insumo, e a conferência passa a valer para as marcas e os
   * fornecedores de agora. Basta uma resposta: os alérgenos conferidos, ou só o "sim" ou "não" do álcool. O insumo compartilhado pela
   * rede também se confere com uma loja escolhida: quem tem a embalagem na mão está na loja. O resto do cadastro dele continua como em
   * `updateItem`.
   */
  async conferirRotulo(tenantId: string, id: string, dto: ConferirRotuloDto, atual: string | null, ator: Ator) {
    const marcacao = dto.alergenos === undefined ? undefined : alergenosDoDto(dto.alergenos);
    const alcool = alcoolDoDto(dto.alcool);
    const { item, mudou } = await this.db.transaction(async (tx) => {
      const avisos = await avisosDoInsumoMudado(tx, tenantId, id, { marcacao, alcool, conferiu: 'o_que_veio', vistas: dto.marcas }, ator.colaboradorId ?? null);
      const [salvo] = await tx
        .update(itemEstoque)
        .set({ ...(marcacao !== undefined ? { alergenos: marcacao } : {}), ...avisos.patch, updatedAt: new Date() })
        .where(and(eq(itemEstoque.id, id), eq(itemEstoque.tenantId, tenantId), condUnidadeOuRede(itemEstoque.unidadeId, atual), isNull(itemEstoque.deletedAt)))
        .returning({ id: itemEstoque.id, nome: itemEstoque.nome });
      if (!salvo) throw new NotFoundException('Item não encontrado');
      return { item: salvo, mudou: avisos.mudou };
    });
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.colaboradorId,
      atorPerfil: ator.categoria,
      tipo: 'estoque',
      acao: 'rotulo_conferido',
      entidadeTipo: 'item_estoque',
      entidadeId: id,
      detalhe: { nome: item.nome, avisos: mudou },
      origem: 'web',
    });
    return item;
  }

  // A linha de ficha guarda a quantidade JÁ na unidade do estoque (2 fatias de um bacon em kg
  // = 0,02778 kg) e, ao lado, a unidade que a pessoa escolheu. Se a conversão do produto muda
  // (1 kg passa a ser 60 fatias), o que a pessoa informou — "2 fatias" — tem de continuar
  // valendo: a quantidade gravada é refeita pelo fator novo. O custo gravado é o da unidade do
  // estoque (o kg custa o mesmo) e não é tocado — a linha fica mais cara porque as mesmas 2
  // fatias passaram a pesar mais, que é a verdade. Se a unidade da linha deixou
  // de existir no produto, a quantidade gravada continua certa: a linha só passa a ser mostrada
  // na unidade do estoque. Devolve quantas linhas foram regravadas.
  private async reconverterFichas(
    tx: any,
    tenantId: string,
    itemId: string,
    antes: { unidade: string; conversoes: Conversao[] },
    depois: { unidade: string; conversoes: Conversao[] },
  ): Promise<number> {
    const linhas = await tx
      .select({ id: fichaIngrediente.id, unidade: fichaIngrediente.unidade })
      .from(fichaIngrediente)
      .where(
        and(
          eq(fichaIngrediente.tenantId, tenantId),
          eq(fichaIngrediente.itemId, itemId),
          isNull(fichaIngrediente.deletedAt),
        ),
      );
    // Um UPDATE por unidade usada (são poucas), não um por linha.
    const porUnidade = new Map<string, { unidade: string | null; ids: string[] }>();
    for (const l of linhas) {
      const g = porUnidade.get(chaveUnidade(l.unidade)) ?? { unidade: l.unidade as string | null, ids: [] as string[] };
      g.ids.push(l.id);
      porUnidade.set(chaveUnidade(l.unidade), g);
    }
    let ajustadas = 0;
    for (const g of porUnidade.values()) {
      const fAntes = fatorParaEstoque(g.unidade, antes.unidade, antes.conversoes) ?? 1;
      const fDepois = fatorParaEstoque(g.unidade, depois.unidade, depois.conversoes);
      if (fDepois == null) {
        await tx.update(fichaIngrediente).set({ unidade: depois.unidade }).where(inArray(fichaIngrediente.id, g.ids));
        ajustadas += g.ids.length;
        continue;
      }
      if (Math.abs(fDepois / fAntes - 1) < 1e-12) continue;
      // Volta ao que a pessoa informou (÷ fator antigo, com o mesmo corte da tela) e converte de novo.
      await tx
        .update(fichaIngrediente)
        .set({
          quantidade: sql`round(round(${fichaIngrediente.quantidade} / ${String(fAntes)}::numeric, ${CASAS_INFORMADO}) * ${String(fDepois)}::numeric, 15)`,
        })
        .where(inArray(fichaIngrediente.id, g.ids));
      ajustadas += g.ids.length;
    }
    return ajustadas;
  }

  // Ligações DIRETAS com este produto do estoque por uma unidade convertida (mig 309): o produto
  // de revenda guarda o fator em `produto.item_fator` e o adicional, na quantidade das opções já
  // copiadas para os produtos (`complemento_opcao.quantidade`) — é o que a venda baixa. Mudou a
  // conversão (1 fardo passa a ter 6) → o fator é refeito e a ligação continua valendo "1
  // unidade". A unidade escolhida deixou de existir no produto → a ligação volta para a unidade
  // do estoque (fator 1), como era antes de existir a escolha. Devolve quantas mudaram.
  // A unidade que passa a valer 1 (1 caixa = 1 unidade) CONTINUA gravada, com fator 1: apagá-la fazia a próxima mudança da
  // embalagem (1 → 4) não achar mais a ligação, e a venda seguia baixando 1 unidade por caixa (EST-R1-26).
  private async reconverterVinculos(
    tx: any,
    tenantId: string,
    itemId: string,
    depois: { unidade: string; conversoes: Conversao[] },
  ): Promise<number> {
    let ajustados = 0;
    const novoFator = (unidade: string | null) => {
      const f = fatorParaEstoque(unidade, depois.unidade, depois.conversoes);
      return f == null ? null : arredondarEstoque(f); // null = a unidade não existe mais: volta para a do estoque
    };
    const revendas = await tx
      .select({ id: produto.id, unidade: produto.itemUnidade, fator: produto.itemFator })
      .from(produto)
      .where(
        and(
          eq(produto.tenantId, tenantId),
          eq(produto.itemId, itemId),
          isNotNull(produto.itemUnidade),
          isNull(produto.deletedAt),
        ),
      );
    for (const p of revendas) {
      const f = novoFator(p.unidade);
      if (f != null && Math.abs(f / (Number(p.fator) || 1) - 1) < 1e-12) continue;
      await tx
        .update(produto)
        .set(f == null ? { itemUnidade: null, itemFator: '1' } : { itemFator: String(f) })
        .where(eq(produto.id, p.id));
      ajustados++;
    }
    const adicionais = await tx
      .select({ id: opcao.id, unidade: opcao.itemUnidade })
      .from(opcao)
      .where(
        and(
          eq(opcao.tenantId, tenantId),
          eq(opcao.itemId, itemId),
          eq(opcao.tipo, 'insumo'),
          isNotNull(opcao.itemUnidade),
          isNull(opcao.deletedAt),
        ),
      );
    for (const o of adicionais) {
      const f = novoFator(o.unidade);
      if (f == null) await tx.update(opcao).set({ itemUnidade: null }).where(eq(opcao.id, o.id));
      const quantidade = String(f ?? 1);
      const mudadas = await tx
        .update(complementoOpcao)
        .set({ quantidade })
        .where(
          and(
            eq(complementoOpcao.tenantId, tenantId),
            eq(complementoOpcao.origemOpcaoId, o.id),
            eq(complementoOpcao.itemId, itemId),
            isNull(complementoOpcao.deletedAt),
            sql`${complementoOpcao.quantidade} <> ${quantidade}::numeric`,
          ),
        )
        .returning({ id: complementoOpcao.id });
      if (f == null || mudadas.length) ajustados++;
    }
    return ajustados;
  }

  // Conversões como vão ser gravadas — a regra é a mesma da ficha técnica (`conferirConversoes`,
  // em `unidades.ts`). Roda ANTES de abrir a transação: recusa sem ter apagado nada.
  private validarConversoes(
    conversoes?: { unidadeDe: string; fator: number; unidadePara: string }[],
  ): { unidadeDe: string; fator: number; unidadePara: string }[] | undefined {
    return conferirConversoes(conversoes);
  }

  // Replace-all das conversões do item (já validadas por `validarConversoes`).
  private async gravarConversoes(
    tx: any,
    tenantId: string,
    itemId: string,
    conversoes?: { unidadeDe: string; fator: number; unidadePara: string }[],
  ) {
    if (!conversoes) return;
    await tx
      .delete(itemConversao)
      .where(
        and(
          eq(itemConversao.tenantId, tenantId),
          eq(itemConversao.itemId, itemId),
        ),
      );
    if (conversoes.length)
      await tx.insert(itemConversao).values(
        conversoes.map((c) => ({
          tenantId,
          itemId,
          unidadeDe: c.unidadeDe,
          fator: String(c.fator),
          unidadePara: c.unidadePara,
        })),
      );
  }

  // ----- Exclusão de produto -----
  //
  // O produto não some do banco: recebe `deleted_at` (o histórico de movimentos, perdas,
  // compras e etiquetas aponta para ele, e o sync leva a marca para a loja). O que a exclusão
  // quebraria em silêncio é recusado ANTES, com o motivo: saldo que deixaria de aparecer, ficha
  // técnica que deixaria de dar baixa e item do cardápio que deixaria de ter custo e baixa.
  //
  // `db`: a transação de `removerItem`, que já TRAVOU o insumo — a conferência roda depois da trava (EST-R1-74). Sem ela (a
  // pergunta "pode excluir?" da tela), a leitura avulsa de sempre.
  async exclusaoDoItem(tenantId: string, id: string, atual: string | null = null, db: any = this.db) {
    const [alvo] = await db
      .select({ id: itemEstoque.id, nome: itemEstoque.nome, unidadeId: itemEstoque.unidadeId, unidadeMedida: itemEstoque.unidadeMedida })
      .from(itemEstoque)
      .where(
        and(
          eq(itemEstoque.id, id),
          eq(itemEstoque.tenantId, tenantId),
          condUnidadeOuRede(itemEstoque.unidadeId, atual),
          isNull(itemEstoque.deletedAt),
        ),
      );
    if (!alvo) throw new NotFoundException('Produto não encontrado');
    const motivos: string[] = [];
    const comoResolver: string[] = [];
    // Cadastro compartilhado entre as lojas, visto de dentro de UMA loja: a exclusão tiraria o
    // produto das outras. Mesma fronteira da edição (a loja só edita o que é dela).
    if (atual && alvo.unidadeId == null) {
      motivos.push('é um cadastro compartilhado entre as lojas');
      comoResolver.push('Escolha "todas as lojas" para excluir.');
    }
    const res: any = await db.execute(sql`
      select
        (select count(*)::int from (
           select 1 from movimento_estoque m
            where m.tenant_id = ${tenantId} and m.item_id = ${id}
            group by m.unidade_id
           having sum(case m.tipo when 'entrada' then m.quantidade
                                  when 'saida'   then -m.quantidade
                                  else m.quantidade end) <> 0) x) as "lojasComSaldo",
        (select coalesce(sum(case m.tipo when 'entrada' then m.quantidade
                                         when 'saida'   then -m.quantidade
                                         else m.quantidade end), 0)::float8
           from movimento_estoque m
          where m.tenant_id = ${tenantId} and m.item_id = ${id}) as saldo,
        -- Só o ingrediente que ainda está na ficha (EST-R1-29 da auditoria do Estoque, 04/12/2026): o tirado da ficha fica com a
        -- marca de exclusão (o "removeIngrediente", a exclusão que desce para a loja) e impedia excluir o insumo sem saldo ("Molho").
        (select coalesce(array_agg(distinct ft.nome), '{}')
           from ficha_ingrediente fi join ficha_tecnica ft on ft.id = fi.ficha_id
          where fi.tenant_id = ${tenantId} and fi.item_id = ${id} and fi.deleted_at is null and ft.deleted_at is null) as fichas,
        (select coalesce(array_agg(distinct p.nome), '{}')
           from produto p
          where p.tenant_id = ${tenantId} and p.item_id = ${id} and p.deleted_at is null) as produtos,
        (select coalesce(array_agg(distinct o.nome), '{}')
           from (select nome from opcao
                  where tenant_id = ${tenantId} and item_id = ${id} and deleted_at is null
                 union all
                 select nome from complemento_opcao
                  where tenant_id = ${tenantId} and item_id = ${id} and deleted_at is null) o) as complementos,
        -- Pedido de compra ABERTO e nota ainda não confirmada com este produto (EST-D-03 da revisão de 25/11/2026): a
        -- entrega chegaria num produto excluído — entrada e conta a pagar sem o produto aparecer na lista.
        (select count(distinct c.id)::int from compra_lista c join compra_item ci on ci.lista_id = c.id
          where c.tenant_id = ${tenantId} and ci.item_id = ${id} and c.status = 'aberta' and c.deleted_at is null) as "comprasAbertas",
        (select count(distinct r.id)::int from recebimento r join recebimento_item ri on ri.recebimento_id = r.id
          where r.tenant_id = ${tenantId} and ri.item_id = ${id} and r.status <> 'conferido' and r.deleted_at is null) as "notasAbertas"
    `);
    const r = (res.rows ?? res)[0] ?? {};
    const lista = (nomes: string[]) =>
      nomes.slice(0, 3).join(', ') + (nomes.length > 3 ? ` e mais ${nomes.length - 3}` : '');
    const num = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
    if (Number(r.lojasComSaldo) > 0) {
      motivos.push(
        Number(r.lojasComSaldo) > 1
          ? `tem saldo em ${r.lojasComSaldo} lojas (${num(r.saldo)} ${alvo.unidadeMedida} no total)`
          : `tem ${num(r.saldo)} ${alvo.unidadeMedida} em estoque`,
      );
      comoResolver.push('Zere o saldo com um ajuste.');
    }
    const fichas: string[] = r.fichas ?? [];
    if (fichas.length) {
      motivos.push(`é ingrediente de ${fichas.length === 1 ? 'uma ficha técnica' : `${fichas.length} fichas técnicas`} (${lista(fichas)})`);
      comoResolver.push('Troque ou tire o ingrediente nas fichas.');
    }
    const cardapio: string[] = [...(r.produtos ?? []), ...(r.complementos ?? [])];
    if (cardapio.length) {
      motivos.push(`está ligado ao cardápio (${lista(cardapio)})`);
      comoResolver.push('Desligue o produto do cardápio deste item de estoque.');
    }
    const compras = Number(r.comprasAbertas ?? 0);
    const notas = Number(r.notasAbertas ?? 0);
    if (compras || notas) {
      const partes = [
        compras ? (compras === 1 ? 'um pedido de compra em aberto' : `${compras} pedidos de compra em aberto`) : '',
        notas ? (notas === 1 ? 'uma nota ainda não confirmada' : `${notas} notas ainda não confirmadas`) : '',
      ].filter(Boolean);
      motivos.push(`está em ${partes.join(' e ')}`);
      comoResolver.push('Receba ou cancele o pedido (ou tire o produto dele) antes de excluir.');
    }
    return { id: alvo.id, nome: alvo.nome, pode: motivos.length === 0, motivos, comoResolver };
  }

  async removerItem(tenantId: string, id: string, atual: string | null = null, ator?: Ator) {
    // A conferência e a gravação na MESMA transação, com o insumo TRAVADO antes de ler (EST-R1-74 da auditoria do Estoque,
    // 06/12/2026; V114): a conferência lia saldo 0, a entrada de 8 kg concluía no meio e a gravação tirava dos ativos um produto
    // com 8 kg no razão. A trava é a do movimento à mão, da contagem e das notas (`travarInsumos`): quem lança espera a exclusão
    // terminar (e relê a situação depois da trava — `createMovimento`), e a exclusão que chega atrás de um lançamento relê o
    // saldo que ele deixou e recusa.
    const exame = await this.db.transaction(async (tx) => {
      await travarInsumos(tx, tenantId, [id]);
      const exame = await this.exclusaoDoItem(tenantId, id, atual, tx);
      if (!exame.pode)
        throw new ConflictException(
          `"${exame.nome}" não pode ser excluído agora: ${exame.motivos.join('; ')}. ${exame.comoResolver.join(' ')}`,
        );
      const [row] = await tx
        .update(itemEstoque)
        // `updated_at` junto: é por ele que o sync leva a exclusão para a loja (e para a nuvem).
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(itemEstoque.id, id), eq(itemEstoque.tenantId, tenantId), isNull(itemEstoque.deletedAt)))
        .returning({ id: itemEstoque.id });
      if (!row) throw new NotFoundException('Produto não encontrado');
      return exame;
    });
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria,
      tipo: 'estoque',
      acao: 'item_excluido',
      entidadeTipo: 'item_estoque',
      entidadeId: id,
      detalhe: { nome: exame.nome },
      origem: 'web',
    });
    return { ok: true };
  }

  // ----- Categorias de insumo (cadastro próprio) -----
  listCategorias(tenantId: string) {
    return this.db
      .select()
      .from(categoriaItem)
      .where(and(eq(categoriaItem.tenantId, tenantId), isNull(categoriaItem.deletedAt)))
      .orderBy(categoriaItem.nome);
  }
  // Com a chave da intenção (EST-R3-12 da auditoria do Estoque, rodada 3 — o padrão do fornecedor, EST-R2-21): dois cliques em
  // "Criar categoria" na ficha do produto criavam duas categorias iguais. A categoria nasce com o id da chave e o 2º envio (ou o
  // reenvio depois de a resposta se perder) devolve a primeira. Sem chave (outras telas), como antes.
  async createCategoria(tenantId: string, dto: { nome: string; cor?: string; chave?: string }) {
    const chave = typeof dto?.chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(dto.chave) ? dto.chave : null;
    const id = chave ? uuidDeChave('categoria-item', tenantId, chave) : null;
    const [row] = await this.db
      .insert(categoriaItem)
      .values({ ...(id ? { id } : {}), tenantId, nome: dto.nome, cor: dto.cor })
      .onConflictDoNothing({ target: categoriaItem.id })
      .returning();
    if (row || !id) return row;
    const [ja] = await this.db.select().from(categoriaItem).where(and(eq(categoriaItem.id, id), eq(categoriaItem.tenantId, tenantId)));
    return ja;
  }
  // Só sem produto ATIVO ligado (decisão do dono "Categoria excluída" da auditoria do Estoque de 06/12/2026 — a recomendada): o seletor
  // tirava "Grãos" das categorias, mas o produto ligado continuava mostrando o nome, e ninguém sabia. Agora 409 com o motivo, quantos e
  // até 5 nomes; nada se apaga em silêncio. A categoria TRAVADA (`for update`) antes de contar: o produto que está sendo ligado a ela
  // agora (a chave estrangeira pega `for key share`) termina antes, e a contagem o vê.
  async removerCategoria(tenantId: string, id: string) {
    return this.db.transaction(async (tx) => {
      const [cat] = await tx
        .select({ id: categoriaItem.id, nome: categoriaItem.nome })
        .from(categoriaItem)
        .where(and(eq(categoriaItem.id, id), eq(categoriaItem.tenantId, tenantId), isNull(categoriaItem.deletedAt)))
        .for('update');
      if (!cat) throw new NotFoundException('Categoria não encontrada');
      // Os nomes em ordem TOTAL (V168): o mesmo pedido mostra sempre os mesmos 5.
      const res: any = await tx.execute(sql`
        select count(*)::int as n,
               coalesce((array_agg(i.nome order by i.nome collate "C", i.id))[1:5], '{}') as nomes
          from item_estoque i
         where i.tenant_id = ${tenantId} and i.categoria_item_id = ${id} and i.deleted_at is null`);
      const r = (res.rows ?? res)[0] ?? {};
      const n = Number(r.n ?? 0);
      if (n > 0) {
        const nomes: string[] = r.nomes ?? [];
        const lista = nomes.map((x) => `"${x}"`).join(', ') + (n > nomes.length ? ` e mais ${n - nomes.length}` : '');
        throw new ConflictException({
          statusCode: 409,
          code: 'CATEGORIA_EM_USO',
          message:
            `A categoria "${cat.nome}" não pode ser excluída: ${n === 1 ? 'está em 1 produto ativo' : `está em ${n} produtos ativos`} ` +
            `(${lista}). Mude a categoria destes produtos antes de excluir.`,
          details: { produtos: n, nomes },
        });
      }
      await tx
        .update(categoriaItem)
        .set({ deletedAt: new Date() })
        .where(and(eq(categoriaItem.id, id), eq(categoriaItem.tenantId, tenantId), isNull(categoriaItem.deletedAt)));
      return { ok: true };
    });
  }

  // Saldo derivado do ledger (entrada +, saida -, ajuste sinalizado).
  async listItens(tenantId: string, verFin = true, atual: string | null = null) {
    const res: any = await this.db.execute(sql`
      -- Por LOJA (migs 253 e 257): cada insumo é expandido nas lojas que o usam, com o saldo,
      -- o custo e o mínimo de cada uma, e somado. Com loja escolhida é uma linha só (a dela);
      -- em "todas", o valor é a soma de saldo × custo de CADA loja (nunca o saldo total vezes
      -- um custo único) e o mínimo é a soma dos mínimos.
      select i.id, i.nome, i.unidade_medida as "unidadeMedida", i.unidade_id as "unidadeId",
             -- Como o produto é comprado e as marcas dele (mig 311); o nome continua o da ficha.
             i.nome_comercial as "nomeComercial", i.marcas,
             -- Alérgenos pelo rótulo (mig 454): a gaveta mostra e edita; null = ninguém conferiu. Contém álcool e o retrato da
             -- conferência (mig 628): o retrato não vai à tela, só o que ele diz. Destilado (mig 635).
             i.alergenos, i.alcool, i.rotulo, i.destilado,
             -- Feito na loja (mig 314): a ficha que o produz — só a que ainda existe.
             ft.id as "fichaId", ft.nome as "fichaNome",
             sum(${sqlMinimoDaLoja}) as "estoqueMinimo",
             case when sum(greatest(mv.saldo, 0)) > 0
                  then sum(greatest(mv.saldo, 0) * ${sqlCustoDaLoja}) / sum(greatest(mv.saldo, 0))
                  else max(${sqlCustoDaLoja}) end::float8 as "custoMedio",
             sum(mv.saldo * ${sqlCustoDaLoja}) as "valorEstoque",
             coalesce(bool_or(not u.orfao and mv.saldo < ${sqlMinimoDaLoja}), false) as "abaixoMinimo",
             i.categoria_item_id as "categoriaItemId",
             i.fornecedor_id as "fornecedorId",
             i.setor_id as "setorId", i.setores_extras as "setoresExtras",
             i.validade, i.validade_aberto_dias as "validadeAbertoDias",
             i.validade_obrigatoria as "validadeObrigatoria",
             cat.nome as "categoriaNome", cat.cor as "categoriaCor",
             f.nome as "fornecedorNome",
             st.nome as "setorNome",
             sum(mv.saldo) as saldo
      from item_estoque i
      ${sqlLojasDoItem(atual)}
      -- O saldo de cada (insumo, loja) somado UMA vez, não uma volta no histórico por linha (DES-R1-01).
      ${sqlSaldoDaLoja(tenantId, atual)}
      -- A categoria, o fornecedor e o setor SÓ da mesma empresa (V130; H2 da auditoria do Estoque, rodada 2 de 07/12/2026): o id de
      -- outra empresa gravado no produto (a gravação não conferia) mostrava o NOME do cadastro dela na lista desta.
      left join categoria_item cat on cat.id = i.categoria_item_id and cat.tenant_id = i.tenant_id
      left join fornecedor f on f.id = i.fornecedor_id and f.tenant_id = i.tenant_id
      left join setor st on st.id = i.setor_id and st.tenant_id = i.tenant_id
      left join ficha_tecnica ft on ft.id = i.ficha_id and ft.tenant_id = i.tenant_id and ft.deleted_at is null
      -- Insumo da loja OU de cadastro compartilhado: o cadastro pode servir às duas lojas,
      -- o saldo é que é de cada uma.
      where i.tenant_id = ${tenantId} and i.deleted_at is null ${sqlUnidadeOuRede('i.unidade_id', atual)}
      group by i.id, cat.nome, cat.cor, f.nome, st.nome, ft.id, ft.nome
      order by i.nome
    `);
    const rows = res.rows ?? res;
    // FEITO NA LOJA (mig 314): o custo pela ficha que produz o produto — é o que ele leva para as
    // outras fichas. Só é calculado quando há produto ligado, e só sai para quem vê valores em R$.
    const custoPelaFicha =
      verFin && rows.some((r: any) => r.fichaId) ? await custoDosProdutosFeitos(this.db, tenantId, atual) : new Map<string, number>();
    // MV-12 (frente "Movimentações do estoque", M2): o selo "Entrada fora do custo" — vem do custo, então só para quem vê valores.
    const foraDoCusto = verFin && rows.length ? await produtosComEntradaForaDoCusto(this.db, tenantId, atual) : new Set<string>();
    // Conversões por item (anexadas em memória).
    const convs = await this.db
      .select()
      .from(itemConversao)
      .where(eq(itemConversao.tenantId, tenantId));
    const porItem = new Map<string, any[]>();
    for (const c of convs) {
      const arr = porItem.get(c.itemId) ?? [];
      arr.push({
        unidadeDe: c.unidadeDe,
        fator: Number(c.fator),
        unidadePara: c.unidadePara,
        // A unidade da LISTA que corresponde ao que está gravado (conversão antiga em texto
        // livre: "pacotes" → pacote). A tela abre o campo já nela; salvar corrige o gravado.
        unidadeDeLista: normalizarUnidade(c.unidadeDe),
        unidadeParaLista: normalizarUnidade(c.unidadePara),
      });
      porItem.set(c.itemId, arr);
    }
    // Fornecedores (N:N) por item (anexados em memória).
    const fs = await this.db
      .select({ itemId: itemFornecedor.itemId, fornecedorId: itemFornecedor.fornecedorId })
      .from(itemFornecedor)
      .where(eq(itemFornecedor.tenantId, tenantId));
    const fornPorItem = new Map<string, string[]>();
    for (const x of fs) {
      const arr = fornPorItem.get(x.itemId) ?? [];
      arr.push(x.fornecedorId);
      fornPorItem.set(x.itemId, arr);
    }
    // Nomes de fornecedor e de setor (a lista mostra TODOS os do produto, não só o principal).
    const nomeForn = new Map<string, string>(
      (
        await this.db
          .select({ id: fornecedor.id, nome: fornecedor.nome })
          .from(fornecedor)
          .where(and(eq(fornecedor.tenantId, tenantId), isNull(fornecedor.deletedAt)))
      ).map((f) => [f.id, f.nome]),
    );
    const nomeSetor = new Map<string, string>(
      (
        await this.db
          .select({ id: setor.id, nome: setor.nome })
          .from(setor)
          .where(and(eq(setor.tenantId, tenantId), isNull(setor.deletedAt)))
      ).map((s) => [s.id, s.nome]),
    );
    // Setores do produto: o principal primeiro, depois os extras (mig 307) — sem repetir e sem
    // setor que já foi excluído.
    const setoresDe = (r: any): string[] => {
      const extras: string[] = Array.isArray(r.setoresExtras) ? r.setoresExtras : [];
      return [...new Set([r.setorId, ...extras].filter((s): s is string => !!s && nomeSetor.has(s)))];
    };
    // Em "todas" numa empresa de duas lojas o mínimo mostrado é a SOMA das lojas: não é um
    // valor editável (cada loja tem o seu). A tela trava o campo e pede a loja.
    const lojas = await contarLojas(this.db, tenantId);
    // Valor em estoque = Σ saldo × custo médio de cada loja (derivado, nunca armazenado).
    // Valores em R$ (custo médio e valor) são financeiros → só presidente/C&O.
    return rows.map(({ rotulo, ...r }: any) => {
      // Lista completa de fornecedores, o principal primeiro; cai nele quando ainda não há N:N.
      const fornecedorIds = [
        ...new Set([r.fornecedorId, ...(fornPorItem.get(r.id) ?? [])].filter((f): f is string => !!f)),
      ];
      const setorIds = setoresDe(r);
      return {
        ...r,
        ...avisosDaLinhaDoInsumo({ ...r, rotulo }),
        unidadeLista: normalizarUnidade(r.unidadeMedida), // idem conversões: "L" → litro
        custoFicha: custoPelaFicha.get(r.id) ?? null,
        custoMedio: verFin ? r.custoMedio : null,
        valorEstoque: verFin ? Number(r.valorEstoque ?? 0) : null,
        ...(foraDoCusto.has(String(r.id)) ? { custoForaDaFaixa: true } : {}),
        minimoPorLoja: lojas > 1 && !atual,
        minimoDaLoja: lojas > 1 && !!atual,
        conversoes: porItem.get(r.id) ?? [],
        fornecedorIds,
        fornecedorNomes: fornecedorIds.map((f) => nomeForn.get(f)).filter(Boolean),
        setorIds,
        setorNomes: setorIds.map((s) => nomeSetor.get(s)),
      };
    });
  }

  /** Lista fechada de unidades de medida (a tela não guarda cópia) e as outras formas de escrever
   *  cada uma — para a tela abrir "un" já como "unidade". */
  listUnidades() {
    return { unidades: [...UNIDADES_ESTOQUE], apelidos: apelidosDeUnidade() };
  }

  async createMovimento(
    tenantId: string,
    dto: CreateMovimentoDto,
    atual: string | null = null,
    ator?: Ator,
  ) {
    const [it] = await this.db
      .select({ id: itemEstoque.id, unidadeId: itemEstoque.unidadeId })
      .from(itemEstoque)
      .where(
        and(
          eq(itemEstoque.id, dto.itemId),
          eq(itemEstoque.tenantId, tenantId),
          // Insumo da loja OU compartilhado. Com o filtro estrito, a loja não conseguia
          // ajustar o saldo de um insumo de cadastro compartilhado — e o modelo é justamente
          // cadastro compartilhado com estoque separado por loja.
          condUnidadeOuRede(itemEstoque.unidadeId, atual),
          isNull(itemEstoque.deletedAt),
        ),
      );
    if (!it) throw new BadRequestException('Item inválido para esta unidade');

    // Loja do lançamento: a da sessão; sem ela, a do insumo exclusivo. Insumo compartilhado
    // sem loja escolhida, em empresa de duas lojas, é recusado — não há como saber de qual
    // loja é o saldo.
    const unidadeId = await exigirLojaParaLancar(this.db, tenantId, atual ?? it.unidadeId);

    if (!(dto.tipo === 'ajuste' && dto.saldoContado !== undefined)) {
      const q = Number(dto.quantidade);
      if (!Number.isFinite(q)) throw new BadRequestException('Informe a quantidade.');
      if (dto.tipo !== 'ajuste' && q <= 0)
        throw new BadRequestException('A quantidade da entrada ou da saída tem de ser maior que zero.');
      if (dto.tipo === 'ajuste' && q === 0)
        throw new BadRequestException('O ajuste precisa de uma diferença (ou do saldo contado).');
    }

    // A CHAVE DA INTENÇÃO (EST-R1-21 da auditoria do Estoque, 04/12/2026; V149): a entrada de 2 gravada, a resposta perdida e o
    // "Salvar" de novo lançava outra entrada de 2 (saldo 14 no lugar de 12). Com a chave, o movimento nasce com o id dela: o reenvio
    // do MESMO conteúdo devolve o lançamento já gravado (sem auditoria nem aviso de novo); outro conteúdo na mesma chave é 409 com o
    // que ficou gravado. No ajuste pelo SALDO CONTADO a diferença é calculada na hora — o que se compara é o contado, guardado na
    // origem do lançamento (`ref_id` da chave + o contado). Sem chave (o Mister, cliente antigo), como antes.
    const chave = typeof dto.chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(dto.chave) ? dto.chave : null;
    const idDaIntencao = chave ? uuidDeChave('movimento_manual', tenantId, chave) : null;
    const pelaContagem = dto.tipo === 'ajuste' && dto.saldoContado !== undefined;
    const contadoDaIntencao = chave && pelaContagem ? uuidDeChave('saldo_contado', tenantId, chave, String(Number(dto.saldoContado))) : null;
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const aPrimeira = (ja: typeof movimentoEstoque.$inferSelect | undefined) => {
      const mesma =
        !!ja &&
        ja.itemId === dto.itemId &&
        ja.tipo === dto.tipo &&
        (unidadeId == null || ja.unidadeId === unidadeId) &&
        texto(ja.motivo) === texto(dto.motivo) &&
        (dto.data === undefined || String(ja.data).slice(0, 10) === String(dto.data).slice(0, 10)) &&
        (pelaContagem
          ? ja.refTipo === 'saldo_contado' && ja.refId === contadoDaIntencao
          : ja.refTipo !== 'saldo_contado' && Number(ja.quantidade) === Number(dto.quantidade));
      if (!mesma) {
        const q = ja ? Number(ja.quantidade) : 0;
        const dia = ja ? String(ja.data).slice(0, 10).split('-').reverse().join('/') : '';
        const oQue = !ja
          ? 'outro movimento'
          : ja.tipo === 'ajuste'
            ? `ajuste de ${q > 0 ? '+' : q < 0 ? '−' : ''}${Math.abs(q)}`
            : `${ja.tipo === 'entrada' ? 'entrada' : 'saída'} de ${q}`;
        throw new ConflictException({
          statusCode: 409,
          code: 'MOVIMENTO_JA_LANCADO',
          message:
            `Este movimento já foi lançado: ${oQue}${dia ? ` em ${dia}` : ''}${ja && texto(ja.motivo) ? ` (${texto(ja.motivo)})` : ''}. ` +
            'O que está na gaveta agora não foi lançado. Feche, confira o saldo e lance de novo se for outro movimento.',
          details: ja
            ? { id: ja.id, itemId: ja.itemId, tipo: ja.tipo, quantidade: q, data: String(ja.data).slice(0, 10), motivo: ja.motivo ?? null }
            : undefined,
        });
      }
      return { row: ja!, quantidade: String(ja!.quantidade), repetido: true };
    };

    // TUDO numa transação com o insumo TRAVADO (EST-B-01 da revisão de 25/11/2026): antes, o saldo era lido numa
    // consulta e o ajuste gravado noutra — dois terminais que contaram 8 com o sistema em 10 liam 10 os dois e lançavam
    // −2 cada um (saldo 6). `for no key update` põe em fila os lançamentos manuais e a contagem do mesmo insumo e não
    // segura a venda (a chave estrangeira do movimento pega `for key share`, que não conflita). A segunda leitura, feita
    // depois da trava, já vê o ajuste da primeira e não lança nada.
    const lancado = await this.db.transaction(async (tx) => {
      await travarInsumos(tx, tenantId, [dto.itemId]);
      // O reenvio da mesma intenção (EST-R1-21): lido depois da trava, já vê o lançamento do 1º envio que acabou de gravar. Antes da
      // conferência da unidade — o que já foi lançado foi lançado na unidade que a pessoa viu.
      if (idDaIntencao) {
        const [ja] = await tx
          .select()
          .from(movimentoEstoque)
          .where(and(eq(movimentoEstoque.id, idDaIntencao), eq(movimentoEstoque.tenantId, tenantId)));
        if (ja) return aPrimeira(ja);
      }
      // O produto AINDA ATIVO, relido depois da trava (EST-R1-74 da auditoria do Estoque, 06/12/2026): a conferência acima da
      // transação viu o produto ativo, a exclusão (que pega a mesma trava — `removerItem`) terminou enquanto este lançamento
      // esperava, e a entrada de 8 kg ia para um produto que não aparece mais em lista nenhuma. A recusa é a do auxiliar comum
      // (`conferirInsumosVivos`, H1 da rodada 2 de 07/12/2026 — a mesma da nota, do pedido, da perda, da produção e do desfazer):
      // 409 `PRODUTO_EXCLUIDO` com o nome e `details.itemIds`.
      await conferirInsumosVivos(tx, tenantId, [dto.itemId], 'lançar este movimento');
      // A UNIDADE QUE A PESSOA VIU (EST-R1-23 da auditoria do Estoque, 04/12/2026): a gaveta aberta em kg, o cadastro trocado para g
      // (sem histórico, a troca passa) e a entrada de 2 confirmada gravava 2 g. A tela manda a unidade que mostra; lida aqui, sob a
      // trava do insumo (a troca da unidade pega a mesma — `updateItem`), outra unidade recusa com a de agora. A grafia da mesma
      // unidade ("KG" × "kg") não é troca. Sem a unidade (o Mister, cliente antigo), não há o que conferir.
      if (dto.unidade !== undefined) {
        const [agora] = await tx
          .select({ nome: itemEstoque.nome, unidade: itemEstoque.unidadeMedida })
          .from(itemEstoque)
          .where(and(eq(itemEstoque.id, dto.itemId), eq(itemEstoque.tenantId, tenantId)));
        const daLista = (u: unknown) => normalizarUnidade(u) ?? (typeof u === 'string' ? u.trim() : '');
        const atualDoCadastro = daLista(agora?.unidade);
        if (!agora || atualDoCadastro !== daLista(dto.unidade))
          throw new ConflictException({
            statusCode: 409,
            code: 'UNIDADE_MUDOU',
            message:
              `A unidade de "${agora?.nome ?? 'este produto'}" mudou para "${atualDoCadastro}" depois que a gaveta abriu: o que você ` +
              `digitou em "${daLista(dto.unidade)}" não foi lançado. Feche, abra de novo e lance em "${atualDoCadastro}".`,
            details: { unidade: atualDoCadastro },
          });
      }
      // Quantidade do lançamento. No ajuste com `saldoContado`, é a diferença para o saldo da
      // loja NESTE instante (conta feita no banco, em numeric — não com o saldo que a tela tinha).
      let quantidade: string;
      if (dto.tipo === 'ajuste' && dto.saldoContado !== undefined) {
        const res: any = await tx.execute(sql`
          select (${String(dto.saldoContado)}::numeric
                  - coalesce(sum(case m.tipo when 'entrada' then m.quantidade
                                             when 'saida'   then -m.quantidade
                                             else m.quantidade end), 0))::text as diferenca
            from movimento_estoque m
           where m.tenant_id = ${tenantId} and m.item_id = ${dto.itemId}
             ${unidadeId ? sql`and m.unidade_id = ${unidadeId}` : sql``}`);
        quantidade = String((res.rows ?? res)[0]?.diferenca ?? '0');
        // Contou e bateu: o saldo não muda, mas a CONFERÊNCIA fica gravada — um ajuste de 0 com a marca de leitura do estoque
        // (EST-R1-22 da auditoria do Estoque, 04/12/2026). Antes nada era gravado: a lista lida às 10h com 12, salva depois da
        // conferência física de 10, não achava leitura mais nova e levava o saldo a 12 sem pedir recontagem. A contagem trata
        // este ajuste de 0 como leitura (`leiturasQuePedemRecontagem`), não como movimento (venda, produção, entrada).
      } else {
        quantidade = String(Number(dto.quantidade));
      }
      // DESTILADO (mig 635): só entra com a chave da nota, pelo recebimento. O ajuste para mais vai até o que saiu desde a última contagem.
      if (dto.tipo === 'entrada') await recusarSemNota(tx, tenantId, dto.itemId, 'lancamento');
      if (dto.tipo === 'ajuste') await exigirQueCaiba(tx, tenantId, unidadeId, { itemId: dto.itemId, sobe: Number(quantidade) });
      const [row] = await tx
        .insert(movimentoEstoque)
        .values({
          ...(idDaIntencao ? { id: idDaIntencao } : {}),
          tenantId,
          unidadeId: unidadeId ?? undefined,
          itemId: dto.itemId,
          tipo: dto.tipo,
          quantidade,
          motivo: dto.motivo,
          // O acerto pelo SALDO CONTADO é uma leitura do estoque, como a contagem (DP-09 da conferência da R2, 30/11/2026): marcado,
          // a contagem salva depois com uma leitura MAIS ANTIGA não o desfaz (`leiturasQuePedemRecontagem`). Sem chave, sem `ref_id`;
          // com a chave da intenção (EST-R1-21), o `ref_id` é a chave + o contado — único por intenção, e é o que o reenvio compara.
          ...(pelaContagem ? { refTipo: 'saldo_contado', ...(contadoDaIntencao ? { refId: contadoDaIntencao } : {}) } : {}),
          // Sem data, o DIA DA LOJA do lançamento (EST-R1-25 da auditoria do Estoque, 04/12/2026): o `hojeISO()` é o de São Paulo —
          // às 23h30 de 31/12 em Manaus a entrada ia para 01/01 (o mês e o ano seguintes). A régua da nota e do desperdício.
          data: dto.data ?? (await diaDaLojaDoEstoque(tx, tenantId, unidadeId)),
        })
        .onConflictDoNothing({ target: movimentoEstoque.id })
        .returning();
      // A mesma chave gravada por outro envio que travou OUTRO insumo (a chave reusada com outro produto): o `do nothing` esperou a
      // gravação dele terminar; relida, é a 1ª — devolvida se é a mesma coisa, 409 se não é.
      if (!row) {
        const [ja] = idDaIntencao
          ? await tx
              .select()
              .from(movimentoEstoque)
              .where(and(eq(movimentoEstoque.id, idDaIntencao), eq(movimentoEstoque.tenantId, tenantId)))
          : [];
        return aPrimeira(ja);
      }
      // O que SAI à mão (saída, ou ajuste para menos) sai também do lote, em FEFO (EST-B-02): antes só a contagem, a
      // venda, a produção e o desperdício consumiam lote — a saída manual de 4 kg deixava 6 no estoque e 10 no lote, e a
      // validade alertava mercadoria que já tinha saído. A sobra sem lote não trava (a regra de `consumirLotes`).
      const sai = dto.tipo === 'saida' ? Number(quantidade) : dto.tipo === 'ajuste' && Number(quantidade) < 0 ? -Number(quantidade) : 0;
      if (sai > 0) await consumirLotes(tx, tenantId, dto.itemId, sai, row.id);
      return { row, quantidade, repetido: false };
    });
    const { row, quantidade, repetido } = lancado;
    const semMudanca = Number(quantidade) === 0; // a conferência sem diferença (EST-R1-22): gravada, o saldo não mudou
    // O reenvio da mesma intenção (EST-R1-21): o lançamento já gravado, sem auditoria nem aviso de novo — nada mudou agora.
    if (repetido) return { ...row, repetido: true, ...(semMudanca ? { semMudanca: true } : {}) };
    // Auditoria: movimento manual de estoque (entrada/saída/ajuste).
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria,
      tipo: 'estoque',
      acao: 'movimento_manual',
      entidadeTipo: 'item_estoque',
      entidadeId: dto.itemId,
      detalhe: {
        tipo: dto.tipo,
        quantidade: Number(quantidade),
        ...(dto.saldoContado !== undefined ? { saldoContado: dto.saldoContado } : {}),
        motivo: dto.motivo,
      },
      origem: 'web',
    });
    if (semMudanca) return { ...row, semMudanca: true };
    // O saldo mudou → o cardápio recalcula a pausa por estoque (EST-R1-02: o movimento manual não avisava).
    this.events?.emit('estoque.baixado', { tenantId });
    return row;
  }

  /** O dia de hoje na loja em uso (EST-R1-25): a data inicial da gaveta de movimento — a mesma régua do movimento sem data. */
  hoje(tenantId: string, atual: string | null = null): Promise<string> {
    return diaDaLojaDoEstoque(this.db, tenantId, atual);
  }

  // `verValores` (frente das Movimentações, M1): o custo de cada lançamento é valor em R$ — sem "Ver valores em R$" ele não sai
  // (antes a rota devolvia o `custo_unitario` a qualquer perfil com "Estoque · ver"; a tela só escondia).
  async listMovimentos(tenantId: string, itemId: string, atual: string | null = null, verValores = true) {
    const lista = await this.db
      .select()
      .from(movimentoEstoque)
      .where(
        and(
          eq(movimentoEstoque.tenantId, tenantId),
          eq(movimentoEstoque.itemId, itemId),
          // Com a loja: os movimentos DELA, pela loja GRAVADA no movimento (mig 253), de um insumo que ela enxerga — o dela ou o da
          // rede (EST-R1-24 da auditoria do Estoque, 04/12/2026). Antes o filtro era a loja do INSUMO: o insumo compartilhado (sem
          // loja, a maioria) vinha com o histórico vazio em toda loja, e o exclusivo trazia também o que fosse de outra.
          atual
            ? and(
                eq(movimentoEstoque.unidadeId, atual),
                sql`exists (select 1 from item_estoque i
                             where i.id = ${movimentoEstoque.itemId} and i.tenant_id = ${tenantId}
                               and (i.unidade_id = ${atual} or i.unidade_id is null))`,
              )
            : undefined,
        ),
      )
      .orderBy(desc(movimentoEstoque.createdAt));
    return verValores ? lista : lista.map(({ custoUnitario: _custo, ...resto }) => resto);
  }

  // G2/G3/G4 — Inteligência de estoque (tudo derivado do ledger + custo médio).
  // Valorização (valor em estoque + compras), reposição (ROP) e curva ABC no período.
  // Lead time é POR FORNECEDOR (item.fornecedor_id → fornecedor.lead_time_dias);
  // item sem fornecedor cai no padrão.
  async inteligencia(tenantId: string, inicio: string, fim: string, verFin = true, atual: string | null = null) {
    const LEAD_TIME_PADRAO = 7;
    const COBERTURA_ALVO_DIAS = 7;
    // REL-R1-10: o consumo diário divide a saída do período pelo número de DATAS CIVIS dele (05/12 a 05/12 = 1 dia; a noite de
    // 05/12 18:00 a 06/12 02:00 = 2), no relógio da operação — separado da janela que filtra os movimentos. Antes a conta saía de
    // `new Date(…)` das pontas: com a hora da tela (`2026-12-05 23:59:59`) o fim virava o fim do dia no fuso do SERVIDOR, a
    // diferença arredondava para mais um dia e a cobertura de 30 kg com 30 kg de saída no dia aparecia como 2 dias.
    const periodo = periodoDaTela(inicio, fim);
    if (!periodo.diaInicial || !periodo.diaFinal) throw new BadRequestException('Período: informe o início e o fim.');
    const dias = diasCivisDoPeriodo(periodo.diaInicial, periodo.diaFinal);
    const res: any = await this.db.execute(sql`
      -- Saldo, consumo, compras, custo, mínimo e dias de segurança DA LOJA (migs 253 e 257)
      -- — é o que decide o ponto de pedido dela. Em "todas", soma por loja: o estoque de
      -- segurança é Σ consumo × dias de cada loja (dias ponderados pelo consumo), o valor
      -- consumido é Σ saída × custo de cada loja.
      select i.id, i.nome, i.unidade_medida as "unidadeMedida",
             sum(${sqlMinimoDaLoja}) as "estoqueMinimo",
             case when sum(greatest(mv.saldo, 0)) > 0
                  then sum(greatest(mv.saldo, 0) * ${sqlCustoDaLoja}) / sum(greatest(mv.saldo, 0))
                  else max(${sqlCustoDaLoja}) end as "custoMedio",
             coalesce(sum(mv.saida * ${sqlDiasSegurancaDaLoja}) / nullif(sum(mv.saida), 0),
                      max(${sqlDiasSegurancaDaLoja})) as "diasSeguranca",
             f.lead_time_dias as "leadTimeDias", f.nome as "fornecedorNome",
             sum(mv.saldo) as saldo,
             sum(mv.saida) as "saidaPeriodo",
             sum(mv.saldo * ${sqlCustoDaLoja}) as "valorEstoque",
             sum(mv.saida * ${sqlCustoDaLoja}) as "valorConsumido",
             coalesce(bool_or(not u.orfao and mv.saldo < ${sqlMinimoDaLoja}), false) as "abaixoMinimo",
             sum(mv.compras) as "comprasValor"
      from item_estoque i
      left join fornecedor f on f.id = i.fornecedor_id and f.tenant_id = i.tenant_id and f.deleted_at is null
      ${sqlLojasDoItem(atual)}
      -- Saldo, saída e compras do período de cada (insumo, loja) somados UMA vez (DES-R1-01); a compra sem custo no
      -- movimento vale o custo da loja, como antes.
      ${sqlSaldoEGiroDaLoja(tenantId, atual, inicio, fim)}
      where i.tenant_id = ${tenantId} and i.deleted_at is null ${sqlUnidadeOuRede('i.unidade_id', atual)}
      group by i.id, f.lead_time_dias, f.nome
      order by i.nome
    `);
    const rows = res.rows ?? res;

    let itens = rows.map((r: any) => {
      const saldo = Number(r.saldo);
      const custoMedio = Number(r.custoMedio ?? 0);
      const saidaPeriodo = Number(r.saidaPeriodo);
      const consumoDiario = saidaPeriodo / dias;
      const diasCobertura = consumoDiario > 0 ? saldo / consumoDiario : null;
      // §1.4: ES = CMD × dias_seguranca; ROP = CMD × lead_time + ES.
      // Lead time do fornecedor do item (fallback = padrão).
      const diasSeguranca = Number(r.diasSeguranca ?? 2);
      const leadTime = Number(r.leadTimeDias ?? LEAD_TIME_PADRAO);
      const es = consumoDiario * diasSeguranca;
      const rop = consumoDiario * leadTime + es;
      const qtdSugerida = Math.max(
        0,
        consumoDiario * COBERTURA_ALVO_DIAS + es - saldo,
      );
      return {
        id: r.id,
        nome: r.nome,
        unidadeMedida: r.unidadeMedida,
        estoqueMinimo: Number(r.estoqueMinimo ?? 0),
        custoMedio,
        saldo,
        valorEstoque: Number(r.valorEstoque ?? 0),
        consumoDiario: Number(consumoDiario.toFixed(3)),
        diasCobertura: diasCobertura != null ? Number(diasCobertura.toFixed(1)) : null,
        valorConsumido: Number(r.valorConsumido ?? 0),
        estoqueSeguranca: Number(es.toFixed(2)),
        leadTime,
        fornecedorNome: r.fornecedorNome ?? null,
        rop: Number(rop.toFixed(2)),
        qtdSugerida: Number(qtdSugerida.toFixed(2)),
        repor: saldo <= rop && rop > 0,
        abaixoMinimo: !!r.abaixoMinimo,
        comprasValor: Number(r.comprasValor),
      };
    });

    // Curva ABC pelo valor consumido no período (A ≤80% acumulado, B ≤95%, C resto).
    const totalConsumo = itens.reduce((s: number, i: any) => s + i.valorConsumido, 0);
    const ordenados = [...itens].sort((a, b) => b.valorConsumido - a.valorConsumido);
    let acum = 0;
    const classe: Record<string, string> = {};
    for (const it of ordenados) {
      acum += it.valorConsumido;
      const pct = totalConsumo > 0 ? (acum / totalConsumo) * 100 : 100;
      classe[it.id] = it.valorConsumido === 0 ? 'C' : pct <= 80 ? 'A' : pct <= 95 ? 'B' : 'C';
    }
    itens = itens.map((i: any) => ({ ...i, classeAbc: classe[i.id] }));

    // Curva ABC (classeAbc) já calculada com os valores reais acima. Agora, se o
    // usuário não pode ver financeiro (gerente), anula os campos em R$ — mantendo
    // saldo, giro, cobertura, ROP e sugestão de compra (operacional).
    const resumo = {
      valorEstoque: verFin ? itens.reduce((s: number, i: any) => s + i.valorEstoque, 0) : null,
      comprasPeriodo: verFin ? itens.reduce((s: number, i: any) => s + i.comprasValor, 0) : null,
      valorConsumido: verFin ? totalConsumo : null,
      itensAbaixoMinimo: itens.filter((i: any) => i.abaixoMinimo).length,
      itensRepor: itens.filter((i: any) => i.repor).length,
      leadTimePadrao: LEAD_TIME_PADRAO,
      dias,
    };
    if (!verFin) {
      itens = itens.map((i: any) => ({
        ...i,
        custoMedio: null,
        valorEstoque: null,
        valorConsumido: null,
        comprasValor: null,
      }));
    }
    return { resumo, itens };
  }

  // §1.6 — Validades FEFO: lotes por vencimento com status (crítico/atenção/vencido).
  // O saldo do lote é o que ENTROU menos o que saiu dele (mig 248), não mais o valor
  // congelado da entrada.
  //
  // Escopo igual ao de `GET /lotes`: insumo DA LOJA ou da REDE. Com `= atual` puro, o
  // insumo de unidade nula — que é a maioria em quem nunca separou catálogo por filial —
  // sumia da tela, enquanto o job das 06:10 (que chama sem `atual`) alertava sobre ele.
  async validades(tenantId: string, atual: string | null = null, agora: Date = new Date()) {
    // O DIA DE CADA LOTE no fuso da LOJA DELE (EST-R1-33, auditoria do Estoque do prompt único): era o dia de São Paulo — às 23h30
    // de 31/12 em Manaus o lote que vence em 31/12 saía "vencido". O instante é o do serviço (o do banco, na nuvem, é UTC — ERR-460);
    // o lote sem loja conta pelo fuso da loja escolhida ou da única loja (`common/validade-do-lote.ts`).
    const reserva = await fusoDoLoteSemLoja(this.db, tenantId, atual);
    const res: any = await this.db.execute(sql`
      select l.id, l.item_id as "itemId", i.nome as "itemNome",
             i.unidade_medida as "unidadeMedida", l.validade, l.codigo,
             (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0)) as quantidade,
             l.custo_unitario as "custoUnitario",
             u.timezone as "fusoDaLoja"
      from lote l
      join item_estoque i on i.id = l.item_id and i.tenant_id = l.tenant_id
      left join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id
      where l.tenant_id = ${tenantId} and l.esgotado = false
        and l.validade is not null and l.deleted_at is null
        -- Saldo DERIVADO (mig 248). Sem isto o alerta das 06:10 avisava "vence em 2
        -- dias, 10 kg" de um lote já inteiramente consumido — e alerta que mente é
        -- pior do que alerta nenhum, porque o lojista para de olhar.
        -- Pela loja do LOTE (mig 246): o lote da loja B não aparece na validade da loja A,
        -- mesmo sendo de um insumo compartilhado. Lote antigo sem loja aparece para as duas.
        and (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0)) > 0 ${sqlUnidadeOuRede('l.unidade_id', atual)}
      order by l.validade asc
    `);
    const rows = res.rows ?? res;
    return rows.map((r: any) => {
      const d = Number(diasParaVencerNaLoja(r.validade, r.fusoDaLoja ?? reserva, agora));
      const status = d < 0 ? 'vencido' : d <= 2 ? 'critico' : d <= 5 ? 'atencao' : 'ok';
      return {
        id: r.id,
        itemId: r.itemId,
        itemNome: r.itemNome,
        codigo: r.codigo ?? null,
        unidadeMedida: r.unidadeMedida,
        validade: r.validade,
        quantidade: Number(r.quantidade),
        custoUnitario: r.custoUnitario != null ? Number(r.custoUnitario) : null,
        diasParaVencer: d,
        status,
        valor: Number(r.quantidade) * Number(r.custoUnitario ?? 0),
      };
    });
  }

  // §1.3 — Grava o snapshot de estoque de UMA data (saldo até a data × custo médio atual).
  // Upsert: reexecutar no mesmo dia atualiza. (custo_medio é o cache atual — snapshot é "ao vivo".)
  async gerarSnapshot(tenantId: string, data?: string, atual: string | null = null) {
    const d = data ?? hojeISO();
    // Um snapshot POR LOJA (mig 255). Insumo compartilhado gera uma linha em cada loja,
    // com o saldo dos movimentos daquela loja; insumo exclusivo, só na loja dele; empresa
    // sem loja cadastrada fica com a linha sem loja. Movimento sem loja (antigo, sem origem,
    // insumo compartilhado em empresa de duas lojas) não entra em loja nenhuma — a próxima
    // contagem restabelece o saldo (decisão do dono: não se atribui por palpite).
    //
    // A mesma expansão por loja está na mig 256, que reconstruiu os snapshots antigos.
    await this.db.execute(sql`
      insert into estoque_snapshot (tenant_id, unidade_id, item_id, data, saldo, custo_medio)
      select i.tenant_id, u.uid, i.id, ${d}::date,
        coalesce(sum(case m.tipo when 'entrada' then m.quantidade
          when 'saida' then -m.quantidade else m.quantidade end),0),
        -- Custo médio DA LOJA naquele dia (mig 257).
        coalesce(max(iu.custo_medio), i.custo_medio)
      from item_estoque i
      cross join lateral (
        select un.id as uid from unidade un
         where un.tenant_id = i.tenant_id and un.deleted_at is null
           and (i.unidade_id is null or un.id = i.unidade_id)
        union all
        select null::uuid
         where not exists (
           select 1 from unidade un2 where un2.tenant_id = i.tenant_id and un2.deleted_at is null
         )
      ) u
      left join item_estoque_unidade iu
        on iu.item_id = i.id and iu.unidade_id = u.uid and iu.deleted_at is null
      left join movimento_estoque m
        on m.item_id = i.id and m.data <= ${d} and m.unidade_id is not distinct from u.uid
      where i.tenant_id = ${tenantId} and i.deleted_at is null
        ${atual ? sql`and u.uid = ${atual}` : sql``}
      group by i.id, u.uid
      on conflict (tenant_id, coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid), item_id, data)
        do update set saldo = excluded.saldo, custo_medio = excluded.custo_medio
    `);
    return { ok: true, data: d };
  }

  /**
   * Falta o fechamento (snapshot) do dia `data` em alguma loja que tem produto? (EST-G-04 da revisão de 25/11/2026) A rotina diária
   * pulava a empresa inteira se achasse UMA linha do dia — o fechamento avulso de uma loja deixava a outra sem. Empresa sem loja
   * cadastrada: o balde sem loja. Empresa sem produto: nada falta.
   */
  async fechamentoIncompleto(tenantId: string, data: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select (
        exists (select 1 from unidade u
                 where u.tenant_id = ${tenantId} and u.deleted_at is null
                   and exists (select 1 from item_estoque i where i.tenant_id = u.tenant_id and i.deleted_at is null
                                 and (i.unidade_id is null or i.unidade_id = u.id))
                   and not exists (select 1 from estoque_snapshot s where s.tenant_id = u.tenant_id and s.data = ${data}
                                     and s.unidade_id = u.id))
        or (not exists (select 1 from unidade u where u.tenant_id = ${tenantId} and u.deleted_at is null)
            and exists (select 1 from item_estoque i where i.tenant_id = ${tenantId} and i.deleted_at is null)
            and not exists (select 1 from estoque_snapshot s where s.tenant_id = ${tenantId} and s.data = ${data}))
      ) as falta`);
    return !!(r.rows ?? r)[0]?.falta;
  }

  // §1.3 — CMV real (EI + Compras − EF) × CMV teórico consumido → desvio.
  async cmvReal(tenantId: string, inicio: string, fim: string, atual: string | null = null) {
    // Valor do snapshot mais recente com data <= alvo (EI/EF) E se há fechamento nenhum (EST-G-01 da revisão de 25/11/2026): o
    // fechamento que vale R$ 0 é um fechamento — antes "zero" e "nenhuma linha" eram o mesmo número, e o estoque final de R$ 0
    // virava o estoque de HOJE (o CMV do mês encerrado mudava quando a loja repunha depois).
    const valorSnapshot = async (alvo: string): Promise<{ valor: number; linhas: number }> => {
      const r: any = await this.db.execute(sql`
        -- Snapshot mais recente POR INSUMO E LOJA (mig 255). Agrupando só por insumo, a loja
        -- A com snapshot num dia e a B noutro pegaria a data errada para uma delas.
        with ult as (
          select item_id, unidade_id, max(data) as data from estoque_snapshot
          where tenant_id=${tenantId} and data <= ${alvo} ${sqlUnidade('unidade_id', atual)}
          group by item_id, unidade_id
        )
        select coalesce(sum(s.saldo * s.custo_medio),0) as v, count(*)::int as n
        from estoque_snapshot s
        join ult on ult.item_id = s.item_id and ult.data = s.data
                and ult.unidade_id is not distinct from s.unidade_id
        where s.tenant_id = ${tenantId} ${sqlUnidade('s.unidade_id', atual)}
      `);
      const linha = (r.rows ?? r)[0];
      return { valor: Number(linha.v), linhas: Number(linha.n) };
    };
    const valorAtual = async (): Promise<number> => {
      const r: any = await this.db.execute(sql`
        -- Σ saldo × custo médio de CADA loja (mig 257).
        select coalesce(sum(mv.saldo * ${sqlCustoDaLoja}),0) as v
          from item_estoque i
          ${sqlLojasDoItem(atual)}
          ${sqlSaldoDaLoja(tenantId, atual)}
          where i.tenant_id=${tenantId} and i.deleted_at is null ${sqlUnidadeOuRede('i.unidade_id', atual)}
      `);
      return Number((r.rows ?? r)[0].v);
    };

    // Estoque INICIAL = fechamento da VÉSPERA. O snapshot do dia D soma os movimentos com
    // data <= D; usar o do próprio `inicio` punha as compras do 1º dia dentro do estoque
    // inicial E dentro de `compras` — contadas duas vezes. O erro ficava escondido porque
    // o job das 02:00 fotografava o dia recém-começado; consertar só a hora o exporia.
    const ei = await valorSnapshot(somarDias(inicio, -1));
    const estoqueInicial = ei.valor;
    const semSnapshotInicial = ei.linhas === 0;

    const ef = await valorSnapshot(fim);
    let estoqueFinal = ef.valor;
    let efFonte = 'snapshot';
    if (ef.linhas === 0) {
      estoqueFinal = await valorAtual(); // sem snapshot final → valorização atual
      efFonte = 'atual';
    }

    const somaMov = async (
      cond: any,
    ): Promise<number> => {
      const r: any = await this.db.execute(sql`
        select coalesce(sum(m.quantidade * coalesce(m.custo_unitario, iu.custo_medio, i.custo_medio)),0) as v
        from movimento_estoque m join item_estoque i on i.id = m.item_id
        left join item_estoque_unidade iu
          on iu.item_id = m.item_id and iu.unidade_id = m.unidade_id and iu.deleted_at is null
        -- Compras, consumo e desperdício DA LOJA: pela loja do movimento, não do insumo.
        where m.tenant_id=${tenantId} and m.data between ${inicio} and ${fim} ${sqlUnidade('m.unidade_id', atual)} and ${cond}
      `);
      return Number((r.rows ?? r)[0].v);
    };
    // Compras do período. A loja compra por `compras.receber()`, que grava motivo 'compra';
    // o CMV só somava 'recebimento' — o fluxo com ZERO notas em produção. Resultado: toda
    // compra ficava FORA do CMV, que virava estoque inicial menos final e nada mais.
    const compras = await somaMov(sqlEntradaDeCompra('m'));
    // A PRODUÇÃO que deu entrada num produto acabado é TRANSFORMAÇÃO, não consumo (EST-G-02 da revisão de 25/11/2026): a matéria-prima
    // vira o produto pronto, e o custo dele conta quando ELE sai na venda. Contar as duas saídas punha R$ 20 de carne produzida e
    // vendida como R$ 40 de CMV teórico (furo de −R$ 20 sem perda nenhuma). A produção SEM produto de saída continua consumo.
    const cmvTeorico = await somaMov(
      sql`m.tipo='saida' and (m.motivo = 'venda' or (m.motivo = 'producao' and not exists (
            select 1 from movimento_estoque pe
             where pe.tenant_id = m.tenant_id and pe.tipo = 'entrada' and pe.motivo = 'producao'
               and pe.ref_tipo = 'producao' and pe.ref_id = m.ref_id)))`,
    );
    // Desperdício valorizado no período (saídas com motivo 'desperdicio').
    const desperdicioValor = await somaMov(
      sql`m.tipo='saida' and m.motivo='desperdicio'`,
    );

    const cmvReal = estoqueInicial + compras - estoqueFinal;
    const desvio = cmvReal - cmvTeorico;
    // Furo = parte do desvio não explicada pelo desperdício registrado
    // (porção fora do padrão + perda/erro de contagem). §1.3.
    const furo = furoCmv(desvio, desperdicioValor);
    return {
      periodo: { inicio, fim },
      estoqueInicial: Number(estoqueInicial.toFixed(2)),
      compras: Number(compras.toFixed(2)),
      estoqueFinal: Number(estoqueFinal.toFixed(2)),
      efFonte,
      semSnapshotInicial,
      cmvReal: Number(cmvReal.toFixed(2)),
      cmvTeorico: Number(cmvTeorico.toFixed(2)),
      desvio: Number(desvio.toFixed(2)),
      desperdicioValor: Number(desperdicioValor.toFixed(2)),
      furo: Number(furo.toFixed(2)),
    };
  }

  // ── Alertas de estoque (ROP/FEFO) persistidos ────────────────────────────────
  // Mantém UM alerta aberto por (tenant, tipo): atualiza o existente ou cria.
  // Alerta de sistema é UM aberto por (empresa, LOJA, tipo) — mig 249. A chave inclui a
  // unidade, e unidade nula é uma chave própria (rede de loja única), não um coringa.
  private condAlertaUnidade(unidadeId: string | null | undefined) {
    return unidadeId ? eq(alertaEstoque.unidadeId, unidadeId) : isNull(alertaEstoque.unidadeId);
  }

  async registrarAlerta(
    tenantId: string,
    tipo: 'ponto_pedido' | 'validade',
    dados: { titulo: string; detalhe?: string; prioridade?: string; unidadeId?: string | null },
  ) {
    const atualizado = await this.db
      .update(alertaEstoque)
      .set({
        titulo: dados.titulo,
        detalhe: dados.detalhe,
        prioridade: dados.prioridade ?? 'alta',
        criadoEm: new Date(),
      })
      .where(
        and(
          eq(alertaEstoque.tenantId, tenantId),
          eq(alertaEstoque.tipo, tipo),
          this.condAlertaUnidade(dados.unidadeId),
          isNull(alertaEstoque.resolvidoEm),
        ),
      )
      .returning();
    if (atualizado.length) return atualizado[0];
    const [novo] = await this.db
      .insert(alertaEstoque)
      .values({
        tenantId,
        unidadeId: dados.unidadeId ?? null,
        tipo,
        titulo: dados.titulo,
        detalhe: dados.detalhe,
        prioridade: dados.prioridade ?? 'alta',
      })
      // Corrida entre dois disparos do mesmo job: o índice da mig 249 barra a duplicata.
      .onConflictDoNothing()
      .returning();
    return novo;
  }

  listarAlertas(tenantId: string, atual: string | null = null) {
    return this.db
      .select()
      .from(alertaEstoque)
      .where(
        and(
          eq(alertaEstoque.tenantId, tenantId),
          condUnidadeOuRede(alertaEstoque.unidadeId, atual),
          isNull(alertaEstoque.resolvidoEm),
        ),
      )
      .orderBy(desc(alertaEstoque.criadoEm));
  }

  // Auto-resolve (pelo sistema) quando a condição some — mantém a lista limpa.
  // Resolve o alerta DAQUELA loja. Sem a unidade na chave, a loja A que zerou as
  // pendências fecharia também o alerta da loja B, que ainda tem.
  async resolverAlertasSistema(tenantId: string, tipo: string, unidadeId: string | null = null) {
    await this.db
      .update(alertaEstoque)
      .set({ resolvidoEm: new Date() })
      .where(
        and(
          eq(alertaEstoque.tenantId, tenantId),
          eq(alertaEstoque.tipo, tipo),
          this.condAlertaUnidade(unidadeId),
          isNull(alertaEstoque.resolvidoEm),
        ),
      );
  }

  async resolverAlerta(tenantId: string, id: string, colaboradorId: string, atual: string | null = null) {
    await this.db
      .update(alertaEstoque)
      .set({ resolvidoEm: new Date(), resolvidoPor: colaboradorId })
      .where(
        and(
          eq(alertaEstoque.id, id),
          eq(alertaEstoque.tenantId, tenantId),
          condUnidadeOuRede(alertaEstoque.unidadeId, atual),
        ),
      );
    return { ok: true };
  }
}
