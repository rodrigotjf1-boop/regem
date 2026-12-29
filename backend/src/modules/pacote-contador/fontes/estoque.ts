// A CONTAGEM DE 31/12: o que a loja contou na virada (Estoque › Contagem, ou o acerto pelo saldo contado), levado para a meia-noite de 31/12
// pelos movimentos do meio do caminho, com o custo médio daquele dia. A conta é a de `pacote.contagem.ts`; aqui só se lê.
import { sql } from 'drizzle-orm';
import { custosMediosNaLoja, sqlQuantidadeComSinal } from '../../../common/custo-loja';
import { dataNoFusoDaLoja } from '../../../common/data';
import { meiaNoiteNoFuso } from '../../../common/dia-util';
import { noPeriodoAte } from '../../../common/fuso-sql';
import { comValor, leituraQueVale, naVirada, type ItemDaContagem, type Leitura, type Movimento } from '../pacote.contagem';
import type { ContagemDaLoja, FatosEstoque, Loja } from '../pacote.fatos';
import { janelaDaContagem, mesSeguinte, primeiroDiaDoMes, somarDias, ultimoDiaDoMes } from '../pacote.prazos';
import {
  agrupar, daLoja, idDaLoja, inteiro, ligada, linhas, listaDeTexto, listaPg, lojaDe, lojasComLinha, mesmaLoja, texto, type Executor, type Lida, type Recorte,
} from './comum';

/** `instante`: a hora da leitura como o banco a guarda, para comparar com a dos movimentos sem perder os microssegundos. */
type LidaNaLoja = Leitura & { loja: Loja; instante: string };

/**
 * O que foi contado perto da virada: cada item das listas de contagem e o acerto pelo saldo contado. A leitura que pediu recontagem não
 * vale, e o acerto desfeito também não; do acerto corrigido vale o número novo.
 */
async function lerLeituras(ex: Executor, r: Recorte, janela: { de: string; ate: string }, fusos: ReadonlyMap<string, string | null>): Promise<LidaNaLoja[]> {
  // Um dia de folga de cada lado: o dia de cada leitura é o do relógio da loja, e quem o confere é `leituraQueVale`.
  const perto = (coluna: string) => noPeriodoAte(coluna, `${somarDias(janela.de, -1)} 00:00:00`, `${somarDias(janela.ate, 2)} 00:00:00`);
  const lidas = linhas(await ex.execute(sql`
    select ci.item_id::text as item, cl.unidade_id::text as loja, ci.contado::float8 as contado, ci.contado_em as em, ci.contado_em::text as instante
      from contagem_item ci
      join contagem_execucao ce on ce.id = ci.execucao_id and ce.tenant_id = ci.tenant_id
      join contagem_lista cl on cl.id = ce.lista_id and cl.tenant_id = ci.tenant_id
     where ci.tenant_id = ${r.tenantId}::uuid and ci.contado is not null and ci.recontar_motivo is null and ${perto('ci.contado_em')} ${daLoja('cl.unidade_id', r)}
    union all
    select a.item_id::text, a.unidade_id::text, s.contado, a.created_at, a.created_at::text
      from movimento_estoque a
     cross join lateral (
       select coalesce(sum(${sqlQuantidadeComSinal}), 0)::float8 as contado
         from movimento_estoque m left join movimento_estoque o on o.id = m.corrige_id and o.tenant_id = m.tenant_id
        where m.tenant_id = a.tenant_id and m.item_id = a.item_id ${mesmaLoja('m.unidade_id', 'a.unidade_id', r)}
          and coalesce(o.created_at, m.created_at) <= a.created_at) s
     where a.tenant_id = ${r.tenantId}::uuid and a.tipo = 'ajuste' and a.ref_tipo = 'saldo_contado' and a.corrige_id is null
       and ${perto('a.created_at')} ${daLoja('a.unidade_id', r)}
       and (select count(*) filter (where c.ref_tipo = 'correcao') >= count(*) filter (where c.ref_tipo = 'correcao_estorno')
              from movimento_estoque c where c.tenant_id = a.tenant_id and c.item_id = a.item_id and c.corrige_id = a.id)`));
  return lidas.map((l): LidaNaLoja => {
    const [loja, em] = [lojaDe(r, l.loja), new Date(l.em)];
    return { loja, itemId: String(l.item), contado: Number(l.contado), em, instante: String(l.instante), dia: dataNoFusoDaLoja(em, fusos.get(loja.id)) };
  });
}

/** O que entrou e saiu de cada item contado, na janela: por dia e pelo lado da hora da leitura, para não trazer uma linha por venda. */
async function lerMovimentos(ex: Executor, r: Recorte, janela: { de: string; ate: string }, L: readonly LidaNaLoja[]): Promise<Movimento[][]> {
  const deCada = L.map((): Movimento[] => []);
  if (!L.length) return deCada;
  // O lançamento corrigido depois vale pela hora do original: a nota acertada no dia 4 já estava na prateleira contada no dia 2.
  for (const m of linhas(await ex.execute(sql`
    select l.n::int as n, m.tipo, m.data::text as dia, (coalesce(o.created_at, m.created_at) <= l.em) as ate_a_leitura, sum(m.quantidade)::float8 as quantidade
      from unnest(${listaPg(L.map((l) => l.itemId))}::uuid[], ${listaPg(L.map((l) => idDaLoja(l.loja.id) ?? 'null'))}::uuid[],
                  ${listaDeTexto(L.map((l) => l.instante))}::timestamptz[]) with ordinality as l(item_id, unidade_id, em, n)
      join movimento_estoque m on m.tenant_id = ${r.tenantId}::uuid and m.item_id = l.item_id ${mesmaLoja('m.unidade_id', 'l.unidade_id', r)}
      left join movimento_estoque o on o.id = m.corrige_id and o.tenant_id = m.tenant_id
     where m.tipo in ('entrada', 'saida') and m.data between ${janela.de}::date and ${janela.ate}::date
     group by 1, 2, 3, 4 having sum(m.quantidade) <> 0`))) {
    const l = L[inteiro(m.n) - 1];
    deCada[inteiro(m.n) - 1].push({
      itemId: l.itemId, tipo: m.tipo, quantidade: Number(m.quantidade), dia: String(m.dia), em: new Date(l.em.getTime() + (m.ate_a_leitura ? 0 : 1)),
    });
  }
  return deCada;
}

export async function lerEstoque(ex: Executor, r: Recorte): Promise<Lida<FatosEstoque>> {
  const [ultimoDia, janela] = [ultimoDiaDoMes(r.mes), janelaDaContagem(r.mes)];
  const fusos = new Map(linhas(await ex.execute(sql`
    select id::text as id, timezone as fuso from unidade where tenant_id = ${r.tenantId}::uuid and id = any(${listaPg(r.lojas.map((l) => l.id))}::uuid[])`))
    .map((u) => [String(u.id), texto(u.fuso)] as const));
  const virada = (loja: Loja): Date => meiaNoiteNoFuso(primeiroDiaDoMes(mesSeguinte(r.mes)), fusos.get(loja.id));

  const valem = agrupar(await lerLeituras(ex, r, janela, fusos), (l) => `${l.loja.id}|${l.itemId}`, (): LidaNaLoja[] => [], (g, l) => { g.push(l); })
    .flatMap((L) => {
      const v = leituraQueVale(L, janela, virada(L[0].loja));
      return v ? [v as LidaNaLoja] : [];
    });
  const movimentos = await lerMovimentos(ex, r, janela, valem);

  // A foto do dia 31/12 é tirada na manhã seguinte, com o saldo e o custo médio de cada loja.
  const foto = linhas(await ex.execute(sql`
    select unidade_id::text as loja, item_id::text as item, saldo::float8 as saldo, custo_medio::float8 as custo
      from estoque_snapshot where tenant_id = ${r.tenantId}::uuid and data = ${ultimoDia}::date ${daLoja('unidade_id', r)}`))
    .map((f) => ({ loja: lojaDe(r, f.loja), item: String(f.item), saldo: Number(f.saldo), custo: Number(f.custo) }));
  const naFoto = new Map(foto.map((f) => [`${f.loja.id}|${f.item}`, f.custo] as const));
  const deHoje = new Map<string, ReadonlyMap<string, number | null>>();
  for (const [loja, itens] of agrupar(valem.filter((l) => !naFoto.has(`${l.loja.id}|${l.itemId}`)), (l) => l.loja.id, (l): [string, string[]] => [l.loja.id, []], (g, l) => { g[1].push(l.itemId); }))
    deHoje.set(loja, await custosMediosNaLoja(ex, r.tenantId, itens, idDaLoja(loja)));

  const cadastro = new Map(linhas(await ex.execute(sql`
    select id::text as id, nome, unidade_medida as unidade from item_estoque
     where tenant_id = ${r.tenantId}::uuid and id = any(${listaPg([...new Set(valem.map((l) => l.itemId))])}::uuid[])`))
    .map((i) => [String(i.id), { nome: String(i.nome ?? '').trim(), unidade: String(i.unidade ?? '').trim() }] as const));

  // O que tinha saldo na virada, pela foto. A loja sem a foto daquele dia: a soma dos movimentos até ele.
  const comFoto = new Set(foto.map((f) => f.loja.id));
  const tinham = foto.filter((f) => f.saldo > 0).map((f) => ({ loja: f.loja, item: f.item }));
  if (r.lojas.some((l) => !comFoto.has(l.id)))
    tinham.push(...linhas(await ex.execute(sql`
      select m.unidade_id::text as loja, m.item_id::text as item from movimento_estoque m join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id
       where m.tenant_id = ${r.tenantId}::uuid and m.data <= ${ultimoDia}::date ${daLoja('m.unidade_id', r)}
         and (i.deleted_at is null or ${noPeriodoAte('i.deleted_at', `${primeiroDiaDoMes(mesSeguinte(r.mes))} 00:00:00`, null)})
       group by 1, 2 having sum(${sqlQuantidadeComSinal}) > 0`)).map((m) => ({ loja: lojaDe(r, m.loja), item: String(m.item) })).filter((m) => !comFoto.has(m.loja.id)));
  const contados = new Set(valem.map((l) => `${l.loja.id}|${l.itemId}`));

  const itens = valem.map((l, i): ItemDaContagem & { loja: Loja } => {
    const custo = naFoto.get(`${l.loja.id}|${l.itemId}`);
    const c = cadastro.get(l.itemId);
    return {
      loja: l.loja,
      ...comValor({
        itemId: l.itemId, nome: c?.nome || 'Item sem nome', unidade: c?.unidade || 'un', contado: l.contado, dia: l.dia,
        custo: custo ?? deHoje.get(l.loja.id)?.get(l.itemId) ?? 0, deHoje: custo === undefined, ...naVirada(l, movimentos[i], ultimoDia),
      }),
    };
  }).sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.itemId < b.itemId ? -1 : 1));

  return ligada({
    ultimoDia,
    contaAte: janela.ate,
    porLoja: lojasComLinha(r, [itens]).map((loja): ContagemDaLoja => ({
      loja,
      itens: itens.filter((i) => i.loja.id === loja.id).map(({ loja: _loja, ...i }) => i),
      semContar: new Set(tinham.filter((t) => t.loja.id === loja.id && !contados.has(`${loja.id}|${t.item}`)).map((t) => t.item)).size,
    })),
  });
}
