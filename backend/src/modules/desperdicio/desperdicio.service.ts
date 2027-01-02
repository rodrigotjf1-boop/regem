import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, gte, isNull, lte, desc, getTableColumns, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { consumirLotes } from '../../common/lotes';
import { colaborador, desperdicio, equipamento, itemEstoque, movimentoEstoque } from '../../db/schema';
import { AuthUser } from '../../auth/auth-user';
import { condUnidade, condUnidadeOuRede } from '../../common/filtro-unidade';
import { diaDaLojaDoEstoque, periodoDaListaDoEstoque, type ConsultaDoPeriodo } from '../../common/dia-do-estoque';
import { custoMedioDaSaida } from '../../common/custo-loja';
import { exigirLojaParaLancar } from '../../common/loja-lancamento';
import { travarInsumos } from '../../common/trava-do-insumo';
import { conferirInsumosVivos } from '../../common/insumo-vivo';
import type { Periodo } from '../../common/periodo';
import { CreateDesperdicioDto } from './dto/create-desperdicio.dto';
import { normalizarMotivo, type OrigemDaPerda } from './motivos';
import { uuidDeChave } from '../../common/id-deterministico';

/** A chave da intenção que a tela manda (um uuid por gaveta aberta) — o mesmo formato das baixas do Financeiro. */
const chaveDaPerda = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(chave);

@Injectable()
export class DesperdicioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // O aviso "o saldo mudou" para a pausa por estoque (EST-R1-02). Opcional: os testes montam sem ele.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // `txExterna`: quem já está numa transação (a perda de etiqueta trava a linha e
  // muda o status no mesmo commit) passa a dela. Sem isto o desperdício commitaria
  // sozinho e uma falha logo depois deixaria perda registrada com etiqueta aberta —
  // mesmo motivo do `produzir(…, txExterna)` da ordem de produção.
  async create(
    tenantId: string,
    dto: CreateDesperdicioDto,
    atual: string | null = null,
    txExterna?: any,
    atorId?: string | null,
    // De onde a anotação vem (mig 673). Só quem chama por dentro diz: pela porta da tela, a perda é sempre a anotada à mão.
    origem: OrigemDaPerda | null = null,
  ) {
    const db: any = txExterna ?? this.db;
    const unidadeRegistro = atual ?? dto.unidadeId ?? null;
    // A loja que vem no CORPO (a da etiqueta; a tela usa a do topo) se confere na empresa antes de qualquer gravação (V86,
    // EST-R1-48) — nunca gravada crua no registro e no movimento.
    if (!atual && dto.unidadeId) {
      const r: any = await db.execute(sql`select 1 from unidade where id = ${dto.unidadeId} and tenant_id = ${tenantId}`);
      if (!(r.rows ?? r).length) throw new BadRequestException('Loja inválida para esta empresa.');
    }

    // O ponto informado tem de ser um `ponto_baixa` DESTA empresa e desta loja (ou de
    // rede). O id vem do corpo porque é o próprio aparelho que se identifica — então é
    // conferido, nunca gravado cru.
    if (dto.equipamentoId) {
      const [eq_] = await db
        .select({ id: equipamento.id })
        .from(equipamento)
        .where(
          and(
            eq(equipamento.id, dto.equipamentoId),
            eq(equipamento.tenantId, tenantId),
            eq(equipamento.tipo, 'ponto_baixa'),
            condUnidadeOuRede(equipamento.unidadeId, unidadeRegistro),
          ),
        );
      if (!eq_) throw new BadRequestException('Ponto de registro inválido para esta loja.');
    }
    // Rastro do registro. `created_at` já é a hora do servidor; faltavam onde e quem.
    const rastro = {
      equipamentoId: dto.equipamentoId ?? null,
      registradoPorId: atorId ?? null,
    };
    // A data escolhida na tela fica; sem ela, o DIA DA LOJA do registro (EST-R4-10, auditoria do Estoque, rodada 4): o
    // `hojeISO()` é o de São Paulo — às 23h30 de 31/12 em Manaus a perda e a saída do estoque iam para janeiro.
    // O dia sai da loja do REGISTRO — na perda de insumo, a loja resolvida abaixo (EST-R1-48).
    const diaDa = async (loja: string | null): Promise<string> => dto.data ?? (await diaDaLojaDoEstoque(db, tenantId, loja));
    // A loja do registro: a do topo ou a do corpo; na perda de insumo, a resolvida abaixo. A repetição da intenção compara com ela.
    let lojaDoRegistro: string | null = unidadeRegistro;
    // A MESMA perda repetida (EST-R2-10 da auditoria do Estoque, 29/11/2026): a tela manda a chave da intenção (uma por
    // gaveta aberta) e o registro nasce com o id dela. A resposta que se perdeu e volta pelo "Registrar" de novo devolve a
    // primeira perda — antes, os 3 kg do lote B reenviados viravam outra baixa de 3 kg, que o FEFO tirava do lote A. O id
    // é a trava: o 2º `insert` espera o 1º terminar e cai no conflito, sem baixar nada. Duas perdas de verdade e iguais
    // têm chaves diferentes (a gaveta fecha depois de salvar).
    const idDaPerda = chaveDaPerda(dto.chave) ? uuidDeChave('desperdicio', tenantId, String(dto.chave)) : null;
    const comId = idDaPerda ? { id: idDaPerda } : {};
    // A repetição devolve a primeira SÓ se ela é a mesma perda (DP-10 da conferência da R2, 30/11/2026): a chave é da gaveta, não
    // do conteúdo — a resposta se perdia, a pessoa corrigia a quantidade (3 → 2) ou o produto e mandava de novo, e o servidor
    // devolvia a perda de 3 com a tela dizendo que deu certo. Mudou o produto ou a quantidade: 409, sem baixar nada.
    // A intenção inteira (EST-R2-10, reteste da rodada 3): também a LOJA e o LOTE — a mesma gaveta reenviada com a loja do topo
    // trocada, ou com outro lote, devolvia a perda anterior como sucesso.
    // E os campos que a gaveta EDITA (EST-R2-10, reteste da rodada 4): a mesma chave com só a descrição e o motivo trocados
    // ("Validade" → "Quebra") devolvia sucesso com o motivo ANTIGO. Agora a descrição, o motivo (pela lista: "quebra" e "Queda"
    // são o mesmo), a foto e a DATA — esta só quando a tela a escolheu: sem ela, o dia é o do servidor, e o reenvio depois da
    // meia-noite é a mesma perda.
    const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '') || null;
    const motivoDe = (v: unknown) => normalizarMotivo(v) ?? texto(v);
    const aPrimeira = async (x: any) => {
      const [p] = await x.select().from(desperdicio).where(and(eq(desperdicio.id, idDaPerda!), eq(desperdicio.tenantId, tenantId)));
      const mesmaQuantidade = (p?.quantidade == null ? null : Number(p.quantidade)) === (dto.quantidade == null ? null : Number(dto.quantidade));
      const mesmaLoja = (p?.unidadeId ?? null) === lojaDoRegistro;
      const mesmoConteudo =
        !p ||
        (texto(p.descricao) === texto(dto.descricao) &&
          motivoDe(p.motivo) === motivoDe(dto.motivo) &&
          texto(p.fotoRef) === texto(dto.fotoRef) &&
          (!dto.data || String(p.data).slice(0, 10) === String(dto.data).slice(0, 10)));
      // O LOTE ESCOLHIDO gravado na 1ª (EST-R1-95 da auditoria do Estoque, rodada 1 de 06/12/2026 — V149): antes a conferência
      // procurava o lote pedido entre os lotes que a 1ª BAIXOU — com 1 kg no B e 9 kg no A, a perda de 3 kg escolhendo o B baixava
      // B = 1 e A = 2 (o PVPS completa), e o reenvio escolhendo o A achava o A entre os baixados e dizia "sucesso" com a perda antiga.
      // Os lotes que o PVPS usou para completar não são a escolha de ninguém.
      const mesmoLote = !p || (p.loteId ?? null) === (dto.loteId ?? null);
      if (p && ((p.itemId ?? null) !== (dto.itemId ?? null) || !mesmaQuantidade || !mesmaLoja || !mesmoLote))
        throw new ConflictException('Esta perda já foi registrada com outro produto, lote, loja ou quantidade. Feche a gaveta, confira e registre de novo.');
      if (!mesmoConteudo)
        throw new ConflictException(
          `Esta perda já foi registrada em ${String(p.data).slice(8, 10)}/${String(p.data).slice(5, 7)} com a descrição "${texto(p.descricao) ?? ''}"${p.motivo ? ` e o motivo "${motivoDe(p.motivo)}"` : ' e sem motivo'}. Feche a gaveta, confira na lista e registre de novo se for outra perda.`,
        );
      return p;
    };
    // Desperdício vinculado a item baixa o estoque de verdade (movimento saída
    // motivo 'desperdicio') ao custo médio, e é valorizado por custo_unitario.
    // Sem item, permanece apenas um log textual (comportamento antigo).
    if (!dto.itemId) {
      const dia = await diaDa(unidadeRegistro);
      const [row] = await db
        .insert(desperdicio)
        .values({
          ...comId,
          tenantId,
          unidadeId: atual ?? dto.unidadeId,
          setorId: dto.setorId,
          colaboradorId: dto.colaboradorId,
          descricao: dto.descricao,
          quantidade:
            dto.quantidade != null ? String(dto.quantidade) : undefined,
          unidadeMedida: dto.unidadeMedida,
          motivo: dto.motivo,
          fotoRef: dto.fotoRef,
          data: dia,
          ...rastro,
        })
        .onConflictDoNothing({ target: desperdicio.id })
        .returning();
      return row ?? (await aPrimeira(db));
    }

    if (!dto.quantidade || dto.quantidade <= 0) {
      throw new BadRequestException(
        'Informe a quantidade para desperdício vinculado a item.',
      );
    }
    const [item] = await db
      .select({
        id: itemEstoque.id,
        unidadeMedida: itemEstoque.unidadeMedida,
        unidadeId: itemEstoque.unidadeId,
      })
      .from(itemEstoque)
      .where(
        and(
          eq(itemEstoque.id, dto.itemId),
          eq(itemEstoque.tenantId, tenantId),
          // Insumo da loja OU da rede (unidade nula) — a mesma regra do recebimento
          // e dos lotes. Com `= atual` estrito, o insumo de rede (a maioria em quem
          // nunca separou catálogo por filial) dava 404 para o usuário de loja.
          condUnidadeOuRede(itemEstoque.unidadeId, atual),
          isNull(itemEstoque.deletedAt),
        ),
      );
    if (!item) {
      // A MESMA perda reenviada depois que o produto saiu do estoque (V149, H1 da auditoria do Estoque, rodada 2 de 07/12/2026): a
      // resposta da 1ª se perdeu, o produto foi excluído e o "Registrar" de novo dava 404 — a pessoa achava que a perda não tinha
      // entrado. A 1ª foi gravada com o produto vivo: devolve ela (a mesma conferência de conteúdo), sem baixar nada.
      if (idDaPerda) {
        const [ja] = await db
          .select({ id: desperdicio.id })
          .from(desperdicio)
          .where(and(eq(desperdicio.id, idDaPerda), eq(desperdicio.tenantId, tenantId)));
        if (ja) return aPrimeira(db);
      }
      throw new NotFoundException('Item de estoque não encontrado.');
    }
    // A LOJA DA PERDA DE INSUMO (EST-R1-48, auditoria do Estoque, prompt único): em "Todas as lojas" (sem loja no topo) a perda do
    // insumo COMPARTILHADO nascia sem loja — o registro e o movimento sem unidade, e o consumo do lote, sem filtro, tirava do lote
    // exclusivo de OUTRA loja (o que vencia primeiro). Agora: a do topo; sem ela, a do corpo (a da etiqueta), a do LOTE escolhido (a
    // perda da etiqueta "da rede" daquele lote — EST-F-02: o pote está numa loja) ou a do insumo exclusivo de uma loja; com nenhuma,
    // recusa se a empresa tem mais de uma loja (400 com o motivo, antes de gravar — V86; uma loja só é ela: o gatilho da mig 253 grava
    // a única). A MESMA loja vai ao registro, ao movimento (explícita) e, pelo movimento, ao lote.
    let lojaDoLote: string | null = null;
    if (!unidadeRegistro && dto.loteId) {
      const rl: any = await db.execute(
        sql`select unidade_id from lote where id = ${dto.loteId} and tenant_id = ${tenantId} and item_id = ${item.id} and deleted_at is null`,
      );
      lojaDoLote = (rl.rows ?? rl)[0]?.unidade_id ?? null;
    }
    const loja = await exigirLojaParaLancar(db, tenantId, unidadeRegistro ?? lojaDoLote ?? item.unidadeId ?? null);
    lojaDoRegistro = loja;
    const dia = await diaDa(loja);

    let repetida = false;
    const corpo = async (tx: any) => {
      // Custo médio DA LOJA do registro (mig 257): a perda da loja B vale pelo custo da B. Lido com o insumo TRAVADO, na transação
      // que grava (EST-R1-35, auditoria do Estoque, prompt único — V114): lido antes e fora dela, a entrada de 10 kg a R$ 20 confirmada
      // no meio deixava a perda de 2 kg pelo custo de antes (R$ 20 em vez de R$ 30, com o custo médio já em R$ 15). A trava põe a perda
      // na fila de quem lê-e-grava o mesmo insumo (a entrada, a contagem) e não segura a venda; vale também na transação de fora.
      await travarInsumos(tx, tenantId, [item.id]);
      // O PRODUTO EXCLUÍDO NO MEIO (H1 da auditoria do Estoque, rodada 2 de 07/12/2026): a conferência lá em cima é de ANTES da
      // trava — a exclusão confirmada entre ela e esta linha deixava a perda gravada e a saída baixando o saldo de um produto que
      // não aparece mais em lista nenhuma. Relido aqui, com a linha travada (a exclusão em curso termina antes) e antes da 1ª
      // gravação: 409 `PRODUTO_EXCLUIDO` com o nome, nada gravado (`conferirInsumosVivos`, o auxiliar comum da frente A). A
      // repetição da MESMA perda (a resposta que se perdeu, V149) devolve a primeira — ela foi registrada com o produto vivo.
      try {
        await conferirInsumosVivos(tx, tenantId, [item.id], 'registrar esta perda');
      } catch (e) {
        const [ja] =
          e instanceof ConflictException && idDaPerda
            ? await tx.select({ id: desperdicio.id }).from(desperdicio).where(and(eq(desperdicio.id, idDaPerda), eq(desperdicio.tenantId, tenantId)))
            : [];
        if (!ja) throw e;
        repetida = true;
        return aPrimeira(tx);
      }
      const custoMedio = await custoMedioDaSaida(tx, tenantId, item.id, loja);
      const [row] = await tx
        .insert(desperdicio)
        .values({
          ...comId,
          tenantId,
          unidadeId: loja ?? undefined,
          setorId: dto.setorId,
          colaboradorId: dto.colaboradorId,
          descricao: dto.descricao,
          itemId: dto.itemId,
          // O lote que a pessoa escolheu (EST-R1-95): a intenção, guardada para a repetição comparar.
          loteId: dto.loteId ?? null,
          origem,
          custoUnitario: custoMedio ?? undefined,
          quantidade: String(dto.quantidade),
          unidadeMedida: dto.unidadeMedida ?? item.unidadeMedida,
          motivo: dto.motivo,
          fotoRef: dto.fotoRef,
          data: dia,
          ...rastro,
        })
        .onConflictDoNothing({ target: desperdicio.id })
        .returning();
      // Já registrada (a repetição da mesma intenção): devolve a primeira, sem nova baixa nem novo lote.
      if (!row) {
        repetida = true;
        return aPrimeira(tx);
      }

      const [mov] = await tx
        .insert(movimentoEstoque)
        .values({
          // A sobra de um item num dia é uma só, mesmo respondida na loja e na nuvem ao mesmo tempo: o movimento dela também.
          ...(origem ? { id: uuidDeChave('movimento_da_sobra', row.id) } : {}),
          tenantId,
          // A loja da perda, explícita: o gatilho só a adivinha pela origem — e o consumo do lote filtra pela loja do movimento.
          unidadeId: loja ?? undefined,
          itemId: dto.itemId!,
          tipo: 'saida',
          quantidade: String(dto.quantidade),
          custoUnitario: custoMedio ?? undefined,
          motivo: 'desperdicio',
          refTipo: 'desperdicio',
          refId: row.id,
          data: dia,
        })
        .returning({ id: movimentoEstoque.id });
      // PVPS/FEFO (mig 248): tira do lote que vence primeiro. Sobra sem lote não
      // trava a perda — o registro do desperdício é o que importa. Lote conhecido (a perda da etiqueta de um lote,
      // EST-F-02): sai DELE primeiro — antes a perda do pote do lote B baixava o lote A, que vencia antes.
      await consumirLotes(tx, tenantId, dto.itemId!, Number(dto.quantidade), mov.id, dto.loteId ?? null);
      return row;
    };
    const gravado = await (txExterna ? corpo(txExterna) : this.db.transaction(corpo));
    // A perda baixou o estoque → o cardápio recalcula a pausa (EST-R1-02); na transação da etiqueta, roda depois do commit dela.
    if (!repetida) this.events?.emit('estoque.baixado', { tenantId });
    return gravado;
  }

  /** O dia de hoje na loja em uso (EST-R4-10): a data padrão da gaveta — a mesma régua do registro sem data. */
  hoje(tenantId: string, atual: string | null = null): Promise<string> {
    return diaDaLojaDoEstoque(this.db, tenantId, atual);
  }

  /** O período da lista (EST-R1-97 R2): `dias=N` termina no dia de HOJE da loja em uso — a tela não sabe o fuso dela. */
  periodoDaLista(tenantId: string, atual: string | null, consulta: ConsultaDoPeriodo): Promise<Periodo> {
    return periodoDaListaDoEstoque(this.db, tenantId, atual, consulta);
  }

  // Escopo RBAC: supervisor vê só o próprio setor; demais perfis veem tudo do tenant.
  // `periodo` (pela DATA do desperdício) é o que a tela pede para a lista não crescer para
  // sempre; sem ele, devolve tudo — como sempre foi para quem não manda.
  async findAll(user: AuthUser, atual: string | null = null, periodo: Periodo = { inicio: null, fim: null }) {
    const conds = [
      eq(desperdicio.tenantId, user.tenantId),
      isNull(desperdicio.deletedAt),
    ];
    const cu = condUnidade(desperdicio.unidadeId, atual);
    if (cu) conds.push(cu);
    if (user.categoria === 'supervisao' && user.setorId) {
      conds.push(eq(desperdicio.setorId, user.setorId));
    }
    if (periodo.inicio) conds.push(gte(desperdicio.data, periodo.inicio));
    if (periodo.fim) conds.push(lte(desperdicio.data, periodo.fim));
    const linhas = await this.db
      .select({
        ...getTableColumns(desperdicio),
        // Onde e por quem (mig 251). `createdAt` é a hora do registro.
        pontoNome: equipamento.nome,
        registradoPorNome: colaborador.nome,
        // Saiu do estoque? A perda do cancelamento baixa VÁRIOS insumos (a ficha do item) e não tem `item_id`: quem diz
        // é o movimento de estoque da linha (`ref_tipo = 'desperdicio'`), não a coluna do insumo.
        baixouEstoque: sql<boolean>`(${desperdicio.itemId} is not null or exists (
          select 1 from movimento_estoque m
           where m.tenant_id = ${desperdicio.tenantId} and m.ref_tipo = 'desperdicio' and m.ref_id = ${desperdicio.id}))`,
      })
      .from(desperdicio)
      .leftJoin(
        equipamento,
        and(eq(equipamento.id, desperdicio.equipamentoId), eq(equipamento.tenantId, desperdicio.tenantId)),
      )
      .leftJoin(
        colaborador,
        and(eq(colaborador.id, desperdicio.registradoPorId), eq(colaborador.tenantId, desperdicio.tenantId)),
      )
      .where(and(...conds))
      .orderBy(desc(desperdicio.createdAt));
    // O motivo sai como o da LISTA quando corresponde (o "validade" que a perda por etiqueta
    // gravava vira "Validade"); texto livre antigo que não corresponde sai como está.
    return linhas.map((l) => ({ ...l, motivo: normalizarMotivo(l.motivo) ?? l.motivo }));
  }
}
