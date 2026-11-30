import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { consumirLotes } from '../../common/lotes';
import { travarInsumos } from '../../common/trava-do-insumo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import {
  contagemLista,
  contagemListaItem,
  contagemExecucao,
  contagemItem,
  itemEstoque,
  movimentoEstoque,
  colaborador,
} from '../../db/schema';
import {
  CreateContagemListaDto,
  SalvarContagemDto,
} from './dto/create-contagem-lista.dto';
import { condUnidade, condUnidadeOuRede } from '../../common/filtro-unidade';
import { dataNoFuso, hojeISO } from '../../common/data';
import { pendente, venceHoje } from './contagem-recorrencia';
import { acharMarca } from '../estoque/produto-nome';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';

/** Por que uma leitura ficou no histórico sem ajustar o estoque (EST-R2-12, EST-R2-13 e EST-R3-07). */
export type MotivoDaRecontagem = 'leitura_mais_nova' | 'movimento_entre_marcas' | 'movimento_na_hora';

/**
 * A margem do relógio da leitura (EST-R3-07): a tela que corrige a hora pelo servidor manda a incerteza dela; sem isso (a tela
 * antiga, com o relógio do aparelho), 1 min para cada lado — o aparelho 35 s atrasado punha a leitura ANTES da venda e a venda
 * descontava duas vezes (10 → 6 em vez de 8).
 */
export const MARGEM_SEM_RELOGIO_MS = 60_000;
export function margemDaLeitura(margemRelogioMs: unknown): number {
  const m = Number(margemRelogioMs);
  if (margemRelogioMs == null || !Number.isFinite(m)) return MARGEM_SEM_RELOGIO_MS;
  return Math.min(600_000, Math.max(1_000, Math.round(m)));
}

@Injectable()
export class ContagemService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly events: EventEmitter2,
    private readonly auditoria: AuditoriaService,
  ) {}

  // Saldo (ledger) por item, para o snapshot da contagem.
  // Loja da lista de contagem. A contagem é de UMA loja: saldo, movimento durante a
  // contagem e saldo no instante são todos dela (mig 253).
  private async lojaDaLista(tenantId: string, listaId: string): Promise<string | null> {
    const [l] = await this.db
      .select({ unidadeId: contagemLista.unidadeId })
      .from(contagemLista)
      .where(and(eq(contagemLista.id, listaId), eq(contagemLista.tenantId, tenantId)));
    return l?.unidadeId ?? null;
  }

  private async saldos(tenantId: string, itemIds: string[], unidadeId: string | null = null) {
    const map = new Map<string, number>();
    if (!itemIds.length) return map;
    const res: any = await this.db.execute(sql`
      select item_id as "itemId",
             coalesce(sum(case tipo when 'entrada' then quantidade
               when 'saida' then -quantidade else quantidade end), 0) as saldo
      from movimento_estoque
      where tenant_id = ${tenantId} and item_id in ${itemIds}
        ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
      group by item_id
    `);
    for (const r of res.rows ?? res) map.set(r.itemId, Number(r.saldo));
    return map;
  }

  // A LISTA E OS PRODUTOS DELA NUMA TRANSAÇÃO SÓ, com a chave da intenção (EST-R3-10 da auditoria do Estoque, rodada 3): antes o
  // cabeçalho era gravado sozinho e a falha nos produtos deixava a lista vazia; o reenvio criava outra com o mesmo nome. Agora entra
  // tudo ou nada, e a mesma chave (uma por gaveta "Nova lista") devolve a lista já criada — com outro nome ou outros produtos, 409.
  async createLista(tenantId: string, dto: CreateContagemListaDto, atual: string | null = null) {
    // Só itens do tenant (e da unidade atual, quando escopada).
    const validos = (
      await this.db
        .select({ id: itemEstoque.id })
        .from(itemEstoque)
        .where(
          and(
            eq(itemEstoque.tenantId, tenantId),
            // Insumo da loja OU compartilhado: com estoque por loja, a loja precisa poder
            // contar o insumo de cadastro compartilhado (o saldo dele é dela).
            condUnidadeOuRede(itemEstoque.unidadeId, atual),
            inArray(itemEstoque.id, dto.itemIds),
            isNull(itemEstoque.deletedAt),
          ),
        )
    ).map((i) => i.id);
    const chave = typeof dto.chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(dto.chave) ? dto.chave : null;
    const id = chave ? uuidDeChave('contagem-lista', tenantId, chave) : undefined;
    return this.db.transaction(async (tx) => {
      const [lista] = await tx
        .insert(contagemLista)
        .values({
          ...(id ? { id } : {}),
          tenantId,
          unidadeId: atual,
          nome: dto.nome,
          recorrencia: dto.recorrencia ?? 'semanal',
          diaSemana: dto.diaSemana,
          diaMes: dto.diaMes,
          hora: dto.hora,
          delegadoId: dto.delegadoId,
          enviarKds: dto.enviarKds ?? true,
          enviarDashboard: dto.enviarDashboard ?? true,
        })
        .onConflictDoNothing({ target: contagemLista.id })
        .returning();
      if (!lista) {
        // A mesma intenção de novo (a resposta se perdeu): devolve a lista já criada, se é a mesma.
        const [ja] = await tx.select().from(contagemLista).where(and(eq(contagemLista.id, id!), eq(contagemLista.tenantId, tenantId)));
        const itensJa = ja
          ? (await tx.select({ itemId: contagemListaItem.itemId }).from(contagemListaItem).where(eq(contagemListaItem.listaId, ja.id))).map((x) => x.itemId)
          : [];
        const mesma = !!ja && ja.nome === dto.nome && itensJa.length === validos.length && validos.every((v) => itensJa.includes(v));
        if (!mesma) throw new ConflictException('Esta lista já foi criada com outro nome ou outros produtos. Feche a gaveta e confira a lista.');
        return { ...ja, itens: itensJa.length, repetida: true };
      }
      if (validos.length)
        await tx.insert(contagemListaItem).values(validos.map((itemId) => ({ tenantId, listaId: lista.id, itemId })));
      return { ...lista, itens: validos.length };
    });
  }

  async listListas(tenantId: string, atual: string | null = null) {
    const listas = await this.db
      .select()
      .from(contagemLista)
      .where(and(eq(contagemLista.tenantId, tenantId), condUnidade(contagemLista.unidadeId, atual), isNull(contagemLista.deletedAt)))
      .orderBy(contagemLista.nome);
    // produtos de cada lista + última execução por lista (em memória). Os ids vão junto: a tela
    // de edição abre com os produtos da lista já marcados.
    const ids = listas.map((l) => l.id);
    const linhas = ids.length
      ? await this.db
          .select({ listaId: contagemListaItem.listaId, itemId: contagemListaItem.itemId })
          .from(contagemListaItem)
          .where(inArray(contagemListaItem.listaId, ids))
      : [];
    const itensDe = new Map<string, string[]>();
    for (const x of linhas) itensDe.set(x.listaId, [...(itensDe.get(x.listaId) ?? []), x.itemId]);
    // Nome do responsável (do MESMO tenant).
    const delegados = [...new Set(listas.map((l) => l.delegadoId).filter((d): d is string => !!d))];
    const nomes = delegados.length
      ? await this.db
          .select({ id: colaborador.id, nome: colaborador.nome })
          .from(colaborador)
          .where(and(eq(colaborador.tenantId, tenantId), inArray(colaborador.id, delegados)))
      : [];
    const nomeDe = new Map(nomes.map((c) => [c.id, c.nome]));
    const execs = ids.length
      ? await this.db
          .select({
            listaId: contagemExecucao.listaId,
            data: contagemExecucao.data,
            status: contagemExecucao.status,
          })
          .from(contagemExecucao)
          .where(inArray(contagemExecucao.listaId, ids))
          .orderBy(desc(contagemExecucao.data))
      : [];
    // A última contagem CONCLUÍDA de cada lista (DP-03 da conferência da R2, vizinho A): a execução aberta e abandonada não tira
    // a lista de "Nunca contada".
    const ultima = new Map<string, any>();
    for (const e of execs) if (e.status === 'concluida' && !ultima.has(e.listaId)) ultima.set(e.listaId, e);
    // EST-R2-20 e DP-03 (auditoria do Estoque, rodada 2): "para hoje" é a lista que VENCEU — hoje ou num dia que passou sem
    // contagem — e não tem contagem concluída desde esse dia (`contagem-recorrencia.ts`, a mesma regra do "Hora de contar").
    // Antes a semanal contada há 3 meses (ou que perdeu o dia) aparecia "Em dia", e a mensal do dia 31 nunca vencia em
    // novembro. O dia é o da operação (`hojeISO`, o mesmo que a execução grava em `data`).
    const hoje = hojeISO();
    return listas.map((l) => {
      const ultimaConcluida = ultima.get(l.id)?.data ? String(ultima.get(l.id).data) : null;
      return {
        ...l,
        itens: (itensDe.get(l.id) ?? []).length,
        itemIds: itensDe.get(l.id) ?? [],
        delegadoNome: l.delegadoId ? (nomeDe.get(l.delegadoId) ?? null) : null,
        ultimaContagem: ultimaConcluida,
        previstaHoje: venceHoje(l, hoje),
        pendenteHoje: pendente(l, hoje, ultimaConcluida, l.createdAt ? dataNoFuso(new Date(l.createdAt)) : null),
      };
    });
  }

  // Edita a lista: nome, recorrência, horário, responsável, avisos e os produtos (troca o
  // conjunto). As contagens já feitas não mudam — guardam os produtos que tinham na hora.
  async updateLista(tenantId: string, id: string, dto: CreateContagemListaDto, atual: string | null = null) {
    const daLista = and(
      eq(contagemLista.id, id),
      eq(contagemLista.tenantId, tenantId),
      condUnidade(contagemLista.unidadeId, atual),
      isNull(contagemLista.deletedAt),
    );
    const [antes] = await this.db.select({ unidadeId: contagemLista.unidadeId }).from(contagemLista).where(daLista);
    if (!antes) throw new NotFoundException('Lista não encontrada');
    // Só produtos do tenant, da loja DA LISTA ou compartilhados (a mesma regra da criação).
    const validos = (
      await this.db
        .select({ id: itemEstoque.id })
        .from(itemEstoque)
        .where(
          and(
            eq(itemEstoque.tenantId, tenantId),
            condUnidadeOuRede(itemEstoque.unidadeId, antes.unidadeId),
            inArray(itemEstoque.id, dto.itemIds),
            isNull(itemEstoque.deletedAt),
          ),
        )
    ).map((i) => i.id);
    if (!validos.length) throw new BadRequestException('Escolha ao menos um produto desta loja.');
    return this.db.transaction(async (tx) => {
      const [lista] = await tx
        .update(contagemLista)
        .set({
          nome: dto.nome,
          recorrencia: dto.recorrencia ?? 'semanal',
          // dia que não é da recorrência escolhida não fica guardado (o aviso é por ele)
          diaSemana: dto.recorrencia === 'semanal' ? (dto.diaSemana ?? null) : null,
          diaMes: dto.recorrencia === 'mensal' ? (dto.diaMes ?? null) : null,
          hora: dto.hora ?? null,
          delegadoId: dto.delegadoId ?? null,
          enviarKds: dto.enviarKds ?? true,
          enviarDashboard: dto.enviarDashboard ?? true,
          updatedAt: new Date(),
        })
        .where(daLista)
        .returning();
      if (!lista) throw new NotFoundException('Lista não encontrada');
      await tx.delete(contagemListaItem).where(and(eq(contagemListaItem.tenantId, tenantId), eq(contagemListaItem.listaId, id)));
      await tx.insert(contagemListaItem).values(validos.map((itemId) => ({ tenantId, listaId: id, itemId })));
      return { ...lista, itens: validos.length };
    });
  }

  // Histórico da lista: as contagens feitas, da mais nova para a mais antiga (últimas 30), com
  // quantos produtos foram contados e quantos deram diferença contra o saldo da abertura.
  async historico(tenantId: string, listaId: string, atual: string | null = null) {
    const [lista] = await this.db
      .select({ id: contagemLista.id })
      .from(contagemLista)
      .where(and(eq(contagemLista.id, listaId), eq(contagemLista.tenantId, tenantId), condUnidade(contagemLista.unidadeId, atual)));
    if (!lista) throw new NotFoundException('Lista não encontrada');
    const r: any = await this.db.execute(sql`
      select e.id, e.data, e.status, e.concluida_em as "concluidaEm", c.nome as "quemNome",
             (select count(*)::int from contagem_item ci where ci.execucao_id = e.id) as itens,
             (select count(*)::int from contagem_item ci where ci.execucao_id = e.id and ci.contado is not null) as contados,
             (select count(*)::int from contagem_item ci
               where ci.execucao_id = e.id and ci.contado is not null and ci.contado <> ci.saldo_sistema) as "comDiferenca"
        from contagem_execucao e
        left join colaborador c on c.id = e.criada_por_id and c.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId} and e.lista_id = ${listaId}
       order by e.created_at desc
       limit 30
    `);
    const execucoes: any[] = r.rows ?? r;
    // O detalhe por marca (mig 312): só os produtos contados marca a marca, por contagem.
    const ids = execucoes.map((e) => e.id);
    const d: any = ids.length
      ? await this.db.execute(sql`
          select ci.execucao_id as "execucaoId", i.nome, i.unidade_medida as "unidadeMedida",
                 ci.contado::float8 as contado, ci.por_marca as "porMarca"
            from contagem_item ci
            join item_estoque i on i.id = ci.item_id
           where ci.tenant_id = ${tenantId} and ci.por_marca is not null
             and ci.execucao_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
           order by i.nome
        `)
      : [];
    const porExecucao = new Map<string, any[]>();
    for (const x of d.rows ?? d) {
      const lista = porExecucao.get(x.execucaoId) ?? [];
      lista.push({ nome: x.nome, unidadeMedida: x.unidadeMedida, contado: x.contado, porMarca: x.porMarca });
      porExecucao.set(x.execucaoId, lista);
    }
    return execucoes.map((e) => ({ ...e, porMarca: porExecucao.get(e.id) ?? [] }));
  }

  async removerLista(tenantId: string, id: string, atual: string | null = null) {
    const [row] = await this.db
      .update(contagemLista)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(contagemLista.id, id),
          eq(contagemLista.tenantId, tenantId),
          condUnidade(contagemLista.unidadeId, atual),
          isNull(contagemLista.deletedAt),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Lista não encontrada');
    return { ok: true };
  }

  // Abre uma execução: snapshot do saldo de cada item da lista.
  async iniciarExecucao(tenantId: string, listaId: string, atorId: string, atual: string | null = null) {
    // Com a LISTA travada (EST-E-01 da revisão de 25/11/2026): dois aparelhos que apertam "Contar" na mesma lista no
    // mesmo dia ficam com a MESMA contagem aberta. Antes cada um ganhava a sua, as duas aplicavam a mesma diferença e o
    // saldo andava duas vezes (10 → 8 com 9 contados nos dois). A contagem aberta de outro dia não é reaproveitada.
    const execId = await this.db.transaction(async (tx) => {
      const [lista] = await tx
        .select()
        .from(contagemLista)
        .where(
          and(
            eq(contagemLista.id, listaId),
            eq(contagemLista.tenantId, tenantId),
            condUnidade(contagemLista.unidadeId, atual),
            isNull(contagemLista.deletedAt),
          ),
        )
        .for('update');
      if (!lista) throw new NotFoundException('Lista não encontrada');
      const [aberta] = await tx
        .select({ id: contagemExecucao.id })
        .from(contagemExecucao)
        .where(
          and(
            eq(contagemExecucao.tenantId, tenantId),
            eq(contagemExecucao.listaId, listaId),
            eq(contagemExecucao.status, 'aberta'),
            eq(contagemExecucao.data, hojeISO()),
          ),
        )
        .orderBy(desc(contagemExecucao.createdAt))
        .limit(1);
      if (aberta) return aberta.id;
      const itens = await tx
        .select({ itemId: contagemListaItem.itemId })
        .from(contagemListaItem)
        .where(eq(contagemListaItem.listaId, listaId));
      const itemIds = itens.map((i) => i.itemId);
      const saldos = await this.saldos(tenantId, itemIds, lista.unidadeId ?? null);
      const [exec] = await tx
        .insert(contagemExecucao)
        .values({ tenantId, listaId, delegadoId: lista.delegadoId, criadaPorId: atorId, data: hojeISO() })
        .returning();
      if (itemIds.length)
        await tx.insert(contagemItem).values(
          itemIds.map((itemId) => ({
            tenantId,
            execucaoId: exec.id,
            itemId,
            saldoSistema: String(saldos.get(itemId) ?? 0),
          })),
        );
      return exec.id;
    });
    return this.getExecucao(tenantId, execId);
  }

  // Movimento líquido de cada item DESDE a abertura da contagem.
  //
  // É o dado que falta para o ajuste ser confiável. O `saldo_sistema` de cada item é
  // congelado quando a contagem abre; o ajuste lançado é `contado − saldo_sistema`.
  // Isso só está certo se o operador contou o item NO INSTANTE da abertura. Se houve
  // venda/produção no meio, o resultado depende de o item ter sido contado antes ou
  // depois desse movimento — e o sistema não sabe qual. Em vez de escolher em silêncio
  // uma base errada, expomos o movimento e deixamos quem conta decidir.
  private async movimentoDesde(
    tenantId: string,
    itemIds: string[],
    desde: Date,
    unidadeId: string | null = null,
  ) {
    const mapa = new Map<string, { qtd: number; n: number }>();
    if (!itemIds.length) return mapa;
    const res: any = await this.db.execute(sql`
      select item_id as "itemId",
             coalesce(sum(case tipo when 'entrada' then quantidade
               when 'saida' then -quantidade else quantidade end), 0) as qtd,
             count(*)::int as n
      from movimento_estoque
      where tenant_id = ${tenantId} and item_id in ${itemIds}
        ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
        and created_at > ${desde}
        -- o próprio ajuste da contagem não conta como "movimento durante a contagem"
        and coalesce(motivo, '') <> 'contagem'
      group by item_id
    `);
    for (const r of res.rows ?? res) mapa.set(r.itemId, { qtd: Number(r.qtd), n: Number(r.n) });
    return mapa;
  }

  // Saldo de cada item NO INSTANTE em que ele foi contado (mig 244).
  //
  // É a base correta do ajuste. O snapshot da abertura só acerta se o item tiver sido
  // contado no instante em que a contagem abriu — o que não acontece num inventário de
  // expediente: conta-se item a item, andando entre câmara e freezer, enquanto a chapa
  // consome. Com a hora de cada linha, cada item ganha a base do seu próprio momento.
  //
  // `instantes` é um mapa itemId → Date JÁ VALIDADA pelo chamador.
  //
  // Mais os AJUSTES lançados DEPOIS da hora da contagem (EST-E-01 da revisão de 25/11/2026): o ajuste é uma correção
  // do mesmo estoque físico que foi contado (outra contagem da mesma lista, uma lista que se sobrepõe, o "saldo contado"
  // à mão). Sem ele na base, a segunda contagem — contada às 10h e salva depois de a primeira ter ajustado às 10h05 —
  // lançava de novo a mesma diferença. A venda e a produção depois da contagem continuam fora da base (são movimentos
  // de verdade que vêm depois do que se contou).
  private async saldosNoInstante(
    tenantId: string,
    instantes: Map<string, Date>,
    unidadeId: string | null = null,
    db: any = this.db,
  ): Promise<Map<string, number>> {
    const saldos = new Map<string, number>();
    if (!instantes.size) return saldos;
    // Uma consulta só para todos os itens: `values` pareia item × instante e a soma
    // corre por item. Um SELECT por item seria N viagens ao banco numa contagem de 200.
    const pares = [...instantes.entries()].map(
      ([itemId, t]) => sql`(${itemId}::uuid, ${t.toISOString()}::timestamptz)`,
    );
    const res: any = await db.execute(sql`
      with alvo(item_id, ate) as (values ${sql.join(pares, sql`, `)})
      select a.item_id as "itemId",
             coalesce(sum(case m.tipo when 'entrada' then m.quantidade
               when 'saida' then -m.quantidade else m.quantidade end) filter (where m.created_at <= a.ate), 0)
             + coalesce(sum(m.quantidade) filter (where m.created_at > a.ate and m.tipo = 'ajuste'), 0) as saldo
        from alvo a
        left join movimento_estoque m
          on m.tenant_id = ${tenantId} and m.item_id = a.item_id
             ${unidadeId ? sql`and m.unidade_id = ${unidadeId}` : sql``}
       group by a.item_id
    `);
    for (const r of res.rows ?? res) saldos.set(r.itemId, Number(r.saldo));
    return saldos;
  }

  async getExecucao(tenantId: string, execId: string) {
    const [exec] = await this.db
      .select()
      .from(contagemExecucao)
      .where(and(eq(contagemExecucao.id, execId), eq(contagemExecucao.tenantId, tenantId)));
    if (!exec) throw new NotFoundException('Contagem não encontrada');
    const itens = await this.db
      .select({
        itemId: contagemItem.itemId,
        nome: itemEstoque.nome,
        unidadeMedida: itemEstoque.unidadeMedida,
        saldoSistema: contagemItem.saldoSistema,
        contado: contagemItem.contado,
        // Produto com duas ou mais marcas é contado marca a marca (mig 312); o estoque é um só.
        marcas: itemEstoque.marcas,
        porMarca: contagemItem.porMarca,
      })
      .from(contagemItem)
      .leftJoin(itemEstoque, eq(contagemItem.itemId, itemEstoque.id))
      .where(eq(contagemItem.execucaoId, execId));
    // Movimento desde a abertura: o operador vê, ENQUANTO conta, que aquele item saiu
    // ou entrou depois do snapshot — e decide se conta de novo ou aceita a diferença.
    const mov = await this.movimentoDesde(
      tenantId,
      itens.map((i) => i.itemId),
      exec.createdAt,
      await this.lojaDaLista(tenantId, exec.listaId),
    );
    return {
      ...exec,
      // A hora do SERVIDOR (EST-R3-07): a tela mede o desvio do relógio do aparelho e carimba cada leitura na hora corrigida.
      agora: new Date().toISOString(),
      itens: itens.map((i) => ({
        ...i,
        movimentoDesdeAbertura: mov.get(i.itemId)?.qtd ?? 0,
        movimentosDesdeAbertura: mov.get(i.itemId)?.n ?? 0,
      })),
      itensComMovimento: itens.filter((i) => (mov.get(i.itemId)?.n ?? 0) > 0).length,
    };
  }

  // Salva os contados; opcionalmente ajusta o estoque (movimento 'ajuste').
  async salvarContagem(
    tenantId: string,
    execId: string,
    atorId: string,
    dto: SalvarContagemDto,
  ) {
    // CONTADO NUNCA NEGATIVO (EST-R3-06 da auditoria do Estoque, rodada 3): a tela deixava salvar −2, o pipe aceitava e o ajuste
    // levava o saldo de 10 a −2. Zero continua valendo (acabou). Conferido ANTES de gravar qualquer coisa.
    for (const it of dto.itens ?? []) {
      const n = Number(it?.contado);
      if (!Number.isFinite(n) || n < 0) throw new BadRequestException('O contado não pode ser negativo: informe 0 ou mais em cada produto.');
    }
    // TUDO numa transação, com a execução TRAVADA. Antes cada update/insert ia solto:
    // (a) falha no meio do laço deixava metade dos ajustes aplicados com a contagem ainda
    // aberta; (b) sem guarda de status, reenviar o formulário lançava o MESMO ajuste de
    // novo — o estoque andava duas vezes. O `ref` por linha (índice único da mig 024) é a
    // trava final: mesmo com trava vencida, o banco recusa o segundo ajuste.
    const resumo = await this.db.transaction(async (tx) => {
      const [exec] = await tx
        .select()
        .from(contagemExecucao)
        .where(and(eq(contagemExecucao.id, execId), eq(contagemExecucao.tenantId, tenantId)))
        .for('update');
      if (!exec) throw new NotFoundException('Contagem não encontrada');
      if (exec.status === 'concluida')
        throw new BadRequestException('Contagem já concluída — o ajuste não é lançado duas vezes.');

      const atuais = await tx
        .select()
        .from(contagemItem)
        .where(and(eq(contagemItem.execucaoId, execId), eq(contagemItem.tenantId, tenantId)));
      const linhaDe = new Map(atuais.map((a) => [a.itemId, a]));
      // CONTAGEM POR MARCA (decisão do dono, 09/10/2026): o produto com duas ou mais marcas é
      // contado marca a marca. O que conta para o estoque é a SOMA — o estoque é um só por
      // produto; o detalhe fica guardado na contagem. Tudo é conferido ANTES de gravar.
      const produtos = atuais.length
        ? await tx
            .select({ id: itemEstoque.id, nome: itemEstoque.nome, marcas: itemEstoque.marcas })
            .from(itemEstoque)
            .where(and(eq(itemEstoque.tenantId, tenantId), inArray(itemEstoque.id, atuais.map((a) => a.itemId))))
        : [];
      const produtoDe = new Map(produtos.map((p) => [p.id, p]));
      const porMarcaDe = new Map<string, Record<string, number> | null>();
      for (const it of dto.itens) {
        if (!linhaDe.has(it.itemId)) continue;
        const produto = produtoDe.get(it.itemId);
        const marcas: string[] = Array.isArray(produto?.marcas) ? (produto!.marcas as string[]) : [];
        // Com uma marca só (ou nenhuma) não há o que separar: vale o contado.
        if (!it.porMarca?.length || marcas.length < 2) {
          porMarcaDe.set(it.itemId, null);
          continue;
        }
        const detalhe: Record<string, number> = {};
        for (const m of it.porMarca) {
          const marca = acharMarca(marcas, m.marca);
          if (!marca)
            throw new BadRequestException(`"${m.marca}" não é marca cadastrada de "${produto?.nome}". Marcas: ${marcas.join(', ')}.`);
          detalhe[marca] = Math.round(((detalhe[marca] ?? 0) + Number(m.quantidade)) * 1e6) / 1e6;
        }
        const soma = Math.round(Object.values(detalhe).reduce((s, v) => s + v, 0) * 1e6) / 1e6;
        if (Math.abs(soma - Number(it.contado)) > 1e-6)
          throw new BadRequestException(`"${produto?.nome}": a soma das marcas (${soma}) não bate com o total contado (${it.contado}).`);
        porMarcaDe.set(it.itemId, detalhe);
      }
      // Quais itens se moveram DURANTE a contagem. O ajuste segue sendo lançado contra o
      // snapshot da abertura (é a base que o operador viu na tela), mas o que se moveu
      // fica REGISTRADO: sem isso, um ajuste possivelmente errado some sem deixar pista.
      const lojaExec = await this.lojaDaLista(tenantId, exec.listaId);
      const mov = await this.movimentoDesde(tenantId, [...linhaDe.keys()], exec.createdAt, lojaExec);

      // Hora de cada item, LIMITADA ao intervalo [abertura, agora]. O valor vem do
      // cliente: relógio adiantado/atrasado — ou adulterado — não pode escolher a base
      // do estoque. Sem hora (app antigo, ou digitação em lote), cai em "agora".
      const agora = new Date();
      const abertura = exec.createdAt;
      const instantes = new Map<string, Date>();
      for (const it of dto.itens) {
        if (!linhaDe.has(it.itemId)) continue;
        const bruto = it.contadoEm ? new Date(it.contadoEm) : agora;
        const t = Number.isNaN(bruto.getTime()) ? agora : bruto;
        instantes.set(it.itemId, t < abertura ? abertura : t > agora ? agora : t);
      }
      // Os insumos TRAVADOS antes de ler a base (EST-E-01): a outra contagem (ou o ajuste à mão) do mesmo insumo que
      // está gravando agora termina antes, e a leitura abaixo já vê o ajuste dela (`travarInsumos`).
      if (dto.aplicarAjuste) await travarInsumos(tx, tenantId, [...instantes.keys()]);
      const saldoNo = await this.saldosNoInstante(tenantId, instantes, lojaExec, tx);
      // Leituras que ficam no histórico mas NÃO ajustam — decididas sob a trava dos insumos (auditoria do Estoque, rodada 2).
      const recontarDe = dto.aplicarAjuste
        ? await this.leiturasQuePedemRecontagem(tx, tenantId, execId, abertura, lojaExec, instantes, dto.itens, porMarcaDe, margemDaLeitura(dto.margemRelogioMs))
        : new Map<string, MotivoDaRecontagem>();

      let ajustados = 0;
      let contados = 0;
      const suspeitos: { itemId: string; movimento: number; diff: number; base: number }[] = [];
      const recontar: { itemId: string; motivo: MotivoDaRecontagem }[] = [];
      for (const it of dto.itens) {
        const linha = linhaDe.get(it.itemId);
        if (!linha) continue;
        const quando = instantes.get(it.itemId) ?? agora;
        await tx
          .update(contagemItem)
          .set({ contado: String(it.contado), contadoEm: quando, porMarca: porMarcaDe.get(it.itemId) ?? null })
          .where(
            and(eq(contagemItem.execucaoId, execId), eq(contagemItem.itemId, it.itemId)),
          );
        contados++;
        const motivo = recontarDe.get(it.itemId);
        // Venda/produção entre as marcas (EST-R2-13) ou na margem do relógio da leitura (EST-R3-07): nenhuma base serve, nem a
        // diferença zero prova a leitura.
        if (motivo === 'movimento_entre_marcas' || motivo === 'movimento_na_hora') {
          recontar.push({ itemId: it.itemId, motivo });
          continue;
        }
        if (dto.aplicarAjuste) {
          // Base = saldo no instante da contagem DAQUELE item. Caindo de volta no
          // snapshot da abertura só se o item não tiver movimento nenhum no período
          // (aí os dois valores são idênticos de qualquer forma).
          const base = saldoNo.get(it.itemId) ?? (Number(linha.saldoSistema) || 0);
          const diff = Number(it.contado) - base;
          if (Math.abs(diff) > 1e-9) {
            // Leitura mais nova já aplicada e esta discorda dela (EST-R2-12): fica no histórico, sem ajuste. Concordando
            // (diferença zero) não há o que lançar nem o que reconferir.
            if (motivo === 'leitura_mais_nova') {
              recontar.push({ itemId: it.itemId, motivo });
              continue;
            }
            const [movAj] = await tx
              .insert(movimentoEstoque)
              .values({
                tenantId,
                itemId: it.itemId,
                tipo: 'ajuste',
                quantidade: String(diff),
                motivo: 'contagem',
                refTipo: 'contagem_item', // ref por LINHA da contagem
                refId: linha.id,
                data: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
              })
              .returning({ id: movimentoEstoque.id });
            // Ajuste NEGATIVO (contou menos do que o sistema tinha) sai de lote em
            // FEFO (mig 248) — senão a perda sumiria do estoque mas o lote seguiria
            // "cheio" alertando validade de mercadoria que não existe mais. Ajuste
            // positivo é sobra sem origem conhecida: não inventa lote.
            if (movAj && diff < 0)
              await consumirLotes(tx, tenantId, it.itemId, -diff, movAj.id);
            ajustados++;
            const m = mov.get(it.itemId);
            if (m && m.n > 0) suspeitos.push({ itemId: it.itemId, movimento: m.qtd, diff, base });
          }
        }
      }

      await tx
        .update(contagemExecucao)
        .set({ status: 'concluida', concluidaEm: new Date() })
        .where(and(eq(contagemExecucao.id, execId), eq(contagemExecucao.tenantId, tenantId)));
      return { contados, ajustados, listaId: exec.listaId, suspeitos, recontar };
    });

    // Ajuste de saldo SEM rastro era o pior da contagem: o `atorId` chegava aqui e era
    // ignorado, então ninguém sabia quem mudou o estoque nem em quanto.
    await this.auditoria.registrar({
      tenantId,
      atorId: atorId ?? null,
      atorPerfil: '',
      tipo: 'estoque',
      acao: dto.aplicarAjuste ? 'ajustou_estoque_por_contagem' : 'registrou_contagem',
      entidadeTipo: 'contagem_execucao',
      entidadeId: execId,
      detalhe: { ...resumo, aplicarAjuste: !!dto.aplicarAjuste },
    });

    // O ajuste mexeu no saldo → o cardápio recalcula a pausa por estoque (EST-R1-02).
    if (resumo.ajustados) this.events.emit('estoque.baixado', { tenantId });
    const nSusp = resumo.suspeitos.length;
    const nRec = resumo.recontar.length;
    // Avisa dashboard/KDS que a contagem foi concluída. Item que se moveu durante a
    // contagem sobe a prioridade: é um ajuste que pode estar errado e alguém precisa ver.
    // Com a LOJA da lista (ERR-494): a contagem é de uma loja, e o aviso sem ela ia às telas de gestão de todas.
    this.events.emit('kds.alerta.sistema', {
      tenantId,
      unidadeId: await this.lojaDaLista(tenantId, resumo.listaId),
      titulo: nSusp || nRec ? 'Contagem concluída — confira' : 'Contagem concluída',
      detalhe: [
        nRec ? `${nRec} item(ns) ficaram sem ajuste e pedem nova contagem.` : '',
        nSusp ? `${nSusp} item(ns) tiveram movimento durante a contagem; o ajuste desses pode estar errado.` : '',
      ].filter(Boolean).join(' ') || (dto.aplicarAjuste ? 'Estoque ajustado pela contagem.' : 'Contagem registrada.'),
      prioridade: nSusp || nRec ? 'media' : 'baixa',
      tipo: 'gestao', // aviso de gestão: as telas de preparo não recebem por padrão (mig 408)
    });
    return {
      ok: true,
      contados: resumo.contados,
      ajustados: resumo.ajustados,
      // O front avisa quem acabou de contar — é o único momento em que dá para conferir
      // enquanto a informação ainda está fresca.
      itensComMovimento: nSusp,
      suspeitos: resumo.suspeitos,
      // Contados e guardados no histórico, mas SEM ajuste: a tela pede a recontagem (EST-R2-12/13).
      recontar: resumo.recontar,
    };
  }

  // As leituras desta contagem que NÃO podem ajustar o estoque (auditoria do Estoque, rodada 2, 29/11/2026). Roda dentro
  // da transação, DEPOIS de `travarInsumos`: a outra contagem do mesmo insumo que gravava junto já terminou e é vista aqui.
  //
  // (EST-R2-12) Leitura mais nova já aplicada: outra contagem concluída leu o MESMO insumo DEPOIS desta (e salvou antes).
  // A base desta (saldo no instante + ajustes posteriores, EST-E-01) só zera a diferença quando as duas leituras batem;
  // quando não batem, a atrasada desfazia a mais nova — 10 → 7 pela leitura de 10h15, depois 7 → 9 pela de 10h salva às
  // 10h30, com uma perda física no meio. A mais nova vale; esta fica no histórico e o produto pede nova conferência.
  // A busca parte das execuções concluídas DEPOIS da abertura desta (uma leitura mais nova só pode estar nelas) e chega
  // aos itens pelo índice de `execucao_id` — nada de varrer `contagem_item` da empresa inteira.
  //
  // (EST-R2-13) Produto contado marca a marca com venda ou produção ENTRE a primeira e a última marca: a baixa não diz a
  // marca, então nenhuma hora única serve de base para a soma (A contada antes da venda, B depois). Pede a recontagem
  // do produto — antes a tela mandava a hora da última marca e a venda de A voltava ao saldo.
  private async leiturasQuePedemRecontagem(
    tx: any,
    tenantId: string,
    execId: string,
    abertura: Date,
    lojaExec: string | null,
    instantes: Map<string, Date>,
    itens: SalvarContagemDto['itens'],
    porMarcaDe: Map<string, Record<string, number> | null>,
    margemMs: number = MARGEM_SEM_RELOGIO_MS,
  ): Promise<Map<string, MotivoDaRecontagem>> {
    const motivos = new Map<string, MotivoDaRecontagem>();
    if (!instantes.size) return motivos;
    // A LEITURA SEM HORA (EST-R2-12, reteste da rodada 3): o app antigo não manda `contadoEm` e a leitura caía em "agora" — uma
    // leitura de 10h salva às 10h30 virava a mais nova e desfazia a de 10h15 (7 → 9). Sem a hora, não se sabe se ela é mais nova
    // do que outra conferência deste insumo desde que ESTA contagem abriu: a procura parte da abertura e, achando, pede recontagem.
    const comHora = new Set(
      itens.filter((it) => it.contadoEm && !Number.isNaN(new Date(it.contadoEm).getTime())).map((it) => it.itemId),
    );
    const pares = [...instantes.entries()].map(
      ([itemId, t]) => sql`(${itemId}::uuid, ${(comHora.has(itemId) ? t : abertura).toISOString()}::timestamptz)`,
    );
    const maisNova: any = await tx.execute(sql`
      with alvo(item_id, ate) as (values ${sql.join(pares, sql`, `)})
      select distinct a.item_id as "itemId"
        from contagem_execucao e
        join contagem_lista l on l.id = e.lista_id and l.tenant_id = ${tenantId}
        join contagem_item ci on ci.execucao_id = e.id and ci.tenant_id = ${tenantId}
        join alvo a on a.item_id = ci.item_id and ci.contado_em > a.ate
       where e.tenant_id = ${tenantId} and e.status = 'concluida' and e.id <> ${execId}
         and e.concluida_em > ${abertura.toISOString()}::timestamptz
         and ci.contado is not null
         ${lojaExec ? sql`and (l.unidade_id = ${lojaExec} or l.unidade_id is null)` : sql``}
    `);
    for (const r of maisNova.rows ?? maisNova) motivos.set(r.itemId, 'leitura_mais_nova');
    // O "saldo contado" lançado à mão DEPOIS da leitura também é uma leitura mais nova (DP-09 da conferência da R2, 30/11/2026):
    // o saldo em 10, a lista conta 9 às 10h, o gerente acerta para 7 às 10h15 e a lista salva às 10h30 lançava +2 — o saldo
    // voltava a 9. Agora a leitura antiga fica no histórico e pede recontagem, como diante de outra contagem.
    const acertoMaisNovo: any = await tx.execute(sql`
      with alvo(item_id, ate) as (values ${sql.join(pares, sql`, `)})
      select distinct a.item_id as "itemId"
        from alvo a
        join movimento_estoque m
          on m.tenant_id = ${tenantId} and m.item_id = a.item_id
         and m.ref_tipo = 'saldo_contado' and m.created_at > a.ate
       ${lojaExec ? sql`where (m.unidade_id = ${lojaExec} or m.unidade_id is null)` : sql``}
    `);
    for (const r of acertoMaisNovo.rows ?? acertoMaisNovo) motivos.set(r.itemId, 'leitura_mais_nova');

    // O intervalo de cada produto contado por marca: da 1ª marca (limitada à abertura) até a hora da leitura. Sem a hora da 1ª
    // marca (o formato ANTIGO da tela, só a hora final — EST-R2-13, reteste da rodada 3), o intervalo começa na ABERTURA desta
    // contagem: não se sabe quando a 1ª marca foi lida, e a venda de A entre as marcas voltava ao saldo (o ajuste somava 2).
    const intervalos: any[] = [];
    for (const it of itens) {
      const ate = instantes.get(it.itemId);
      if (!ate || motivos.has(it.itemId) || !porMarcaDe.get(it.itemId)) continue;
      const bruto = it.contadoDesde ? new Date(it.contadoDesde) : abertura;
      const desde = Number.isNaN(bruto.getTime()) || bruto < abertura ? abertura : bruto;
      if (desde < ate) intervalos.push(sql`(${it.itemId}::uuid, ${desde.toISOString()}::timestamptz, ${ate.toISOString()}::timestamptz)`);
    }
    if (intervalos.length) {
      const entre: any = await tx.execute(sql`
        with alvo(item_id, desde, ate) as (values ${sql.join(intervalos, sql`, `)})
        select distinct a.item_id as "itemId"
          from alvo a
          join movimento_estoque m
            on m.tenant_id = ${tenantId} and m.item_id = a.item_id
           and m.created_at > a.desde and m.created_at <= a.ate
           -- o ajuste de outra contagem não é venda nem produção (a mesma regra do "movimento durante a contagem")
           and coalesce(m.motivo, '') <> 'contagem'
           ${lojaExec ? sql`and m.unidade_id = ${lojaExec}` : sql``}
      `);
      for (const r of entre.rows ?? entre) motivos.set(r.itemId, 'movimento_entre_marcas');
    }
    // A MARGEM DO RELÓGIO DA LEITURA (EST-R3-07 da auditoria do Estoque, rodada 3): a hora da leitura vem do aparelho. Com o
    // relógio 35 s atrasado, a contagem de 8 feita 15 s DEPOIS da venda de 2 chegava com a hora de ANTES dela — a base era 10 e o
    // ajuste −2 descontava a venda outra vez (10 → 6). A tela nova corrige a hora pelo servidor e manda a incerteza (`margemMs`);
    // a antiga fica com 1 min. Venda, produção ou entrada DENTRO dessa margem: não se sabe de que lado dela a leitura caiu — o
    // produto fica no histórico e pede recontagem, sem ajuste.
    // A margem não volta antes da ABERTURA desta contagem: a leitura nunca é anterior a ela (a hora é limitada a [abertura, agora]),
    // então o que se moveu antes da abertura está, com certeza, na base.
    const naHora: any[] = [];
    for (const [itemId, ate] of instantes) {
      if (motivos.has(itemId) || !comHora.has(itemId)) continue;
      const desde = new Date(Math.max(ate.getTime() - margemMs, abertura.getTime()));
      naHora.push(
        sql`(${itemId}::uuid, ${desde.toISOString()}::timestamptz, ${new Date(ate.getTime() + margemMs).toISOString()}::timestamptz)`,
      );
    }
    if (naHora.length) {
      const r: any = await tx.execute(sql`
        with alvo(item_id, desde, ate) as (values ${sql.join(naHora, sql`, `)})
        select distinct a.item_id as "itemId"
          from alvo a
          join movimento_estoque m
            on m.tenant_id = ${tenantId} and m.item_id = a.item_id
           and m.created_at > a.desde and m.created_at <= a.ate
           and coalesce(m.motivo, '') <> 'contagem'
           ${lojaExec ? sql`and m.unidade_id = ${lojaExec}` : sql``}
      `);
      for (const x of r.rows ?? r) motivos.set(x.itemId, 'movimento_na_hora');
    }
    return motivos;
  }

  // Alerta por horário: avisa as listas cuja HORA (hora e minuto) chegou.
  // ONDE RODA: nos DOIS lados, cada um para as telas DELE (como os alertas programados do KDS): o servidor da loja só tem
  // as listas dela; a nuvem, as de todas. O aviso vai com a LOJA da lista (ERR-494): sem ela, numa rede de várias lojas a
  // "hora de contar" de uma lista aparecia nas telas de gestão de todas as lojas.
  //
  // HORA E MINUTO (EST-R3-11 da auditoria do Estoque, rodada 3): a rotina rodava na hora cheia e comparava só a hora — a lista
  // das 15h45 recebia o aviso às 15h, 45 min antes. Agora roda a cada 5 min (relógio, `@Cron` — V104: não recomeça no deploy) e
  // avisa a lista cuja hora caiu nos últimos 30 min (a margem cobre uma volta perdida no deploy); cada aviso tem o id da lista,
  // do dia, da hora e do lado (`uuidDeChave`) e vai com `soNovo`: a mesma lista no mesmo dia e hora nunca avisa duas vezes.
  @Cron('*/5 * * * *')
  async alertasContagem(agora: Date = new Date()) {
    const listas = await this.db
      .select()
      .from(contagemLista)
      .where(
        and(
          eq(contagemLista.ativo, true),
          eq(contagemLista.enviarKds, true),
          isNull(contagemLista.deletedAt),
        ),
      );
    const hhmm = (d: Date) => d.toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).slice(0, 5);
    const ate = hhmm(agora);
    const desde = hhmm(new Date(agora.getTime() - 30 * 60_000));
    // A janela (desde, ate] em "HH:MM" do dia de hoje; perto da meia-noite ela não volta ao dia anterior (o aviso é do dia).
    const naJanela = (h: string) => (desde < ate ? h > desde && h <= ate : h <= ate);
    // EST-R2-20 e DP-02: a MESMA regra da tela (`pendente`, `contagem-recorrencia.ts`) — a lista que vence hoje e JÁ FOI
    // CONCLUÍDA hoje não recebe o aviso. Uma consulta para a última concluída de cada lista.
    const hoje = dataNoFuso(agora);
    const daHora = listas.filter((l) => l.hora != null && naJanela(String(l.hora).slice(0, 5)) && venceHoje(l, hoje));
    const ultimaConcluida = new Map<string, string>();
    if (daHora.length) {
      const r = await this.db
        .select({ listaId: contagemExecucao.listaId, data: sql<string>`max(${contagemExecucao.data})::text` })
        .from(contagemExecucao)
        .where(and(inArray(contagemExecucao.listaId, daHora.map((l) => l.id)), eq(contagemExecucao.status, 'concluida')))
        .groupBy(contagemExecucao.listaId);
      for (const x of r) if (x.data) ultimaConcluida.set(x.listaId, String(x.data).slice(0, 10));
    }
    const lado = ehServidorLocal() ? 'loja' : 'nuvem';
    for (const l of daHora) {
      if (!pendente(l, hoje, ultimaConcluida.get(l.id) ?? null, null)) continue;
      let alvo = '';
      if (l.delegadoId) {
        const [c] = await this.db
          .select({ nome: colaborador.nome })
          .from(colaborador)
          .where(eq(colaborador.id, l.delegadoId));
        if (c?.nome) alvo = ` — responsável: ${c.nome}`;
      }
      this.events.emit('kds.alerta.sistema', {
        // Um aviso por lista, dia, hora e lado: a volta seguinte (5 min depois, ainda na janela) não repete (`soNovo`).
        id: uuidDeChave('contagem-hora', lado, l.tenantId, l.id, hoje, String(l.hora).slice(0, 5)),
        soNovo: true,
        tenantId: l.tenantId,
        unidadeId: l.unidadeId ?? null,
        titulo: `Contagem: ${l.nome}`,
        detalhe: `Hora de contar o estoque desta lista${alvo}.`,
        prioridade: 'media',
        tipo: 'gestao',
      });
    }
  }
}
