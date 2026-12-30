import { sql, type SQL } from 'drizzle-orm';
import { cnpjComMascara } from '../../common/cnpj';
import { sqlQuantidadeComSinal } from '../../common/custo-loja';
import { somarDias } from '../../common/data';
import { escreverXlsxComFolhas } from '../../common/escrever-planilha';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { chaveLimpa, FORMA_DA_CHAVE } from '../../common/nota-por-foto';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { dataInteira, mil } from '../dados-da-loja/dados.frases';
import { linhas, listaPg } from './fiscalizacao.comum';
import { limpo } from './pasta.estoque';
import { type FatoFornecedores, type FatoNotas, type FatoVendas, type NotaDaPasta, type Periodo, temNota } from './pasta.fatos';
import { asEtiquetas } from './pasta.leitura.comida';
import { type Alvo, type ArquivoDaPasta, type Colhido, PDF, XLSX, daLoja, extensaoDe, umaVez, umArquivo } from './pasta.leitura.comum';
import { mesesDo, osCitados } from './pasta.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS NOTAS DE COMPRA E OS DESTILADOS (QF3). A venda é a dos relatórios (`vendas-que-contam.ts`), a bebida de cada venda é a que o caixa guardou na hora, a compra é
// a entrada que a loja lançou e a contagem é a que alguém fez. Nada é recalculado pela ficha de agora, e a compra sem nota aparece como sem nota.

// ── o que entrou ────────────────────────────────────────────────────────────────────────────

/** Quantos dias antes da visita a compra de um alimento etiquetado ainda é a dele. */
const DIAS_DA_COMPRA = 7;
interface Entrada { id: string; dia: string; itemId: string; item: string; unidade: string; destilado: boolean; quantidade: number; doc: string | null; nota: string | null; chave: string | null; fornecedorId: string | null; fornecedor: string | null; cnpj: string | null; lancou: string | null; foto: string | null }

/** Cada entrada de compra do período, já com as correções dela: a que foi desfeita não aparece. */
function asEntradas(a: Alvo, p: Periodo): Promise<Entrada[]> {
  return umaVez(a, `entradas ${p.de} ${p.ate}`, async () =>
    linhas(
      await a.ex.execute(sql`
        select r.id::text as id, r.data::text as dia, i.id::text as "itemId", i.nome as item, i.unidade_medida as unidade, coalesce(i.destilado = 'sim', false) as destilado,
               (select sum(${sqlQuantidadeComSinal}) from movimento_estoque m where m.tenant_id = r.tenant_id and (m.id = r.id or m.corrige_id = r.id))::float8 as quantidade,
               coalesce(rc.id, cl.id)::text as doc, btrim(coalesce(rc.nota_ref, cl.nota_ref, '')) as nota, d.chave, f.id::text as "fornecedorId", f.nome as fornecedor,
               nullif(btrim(coalesce(f.cnpj, '')), '') as cnpj, q.nome as lancou, nullif(btrim(coalesce(rc.nota_foto_ref, '')), '') as foto
          from movimento_estoque r
          join item_estoque i on i.id = r.item_id and i.tenant_id = r.tenant_id
          left join recebimento_item ri on r.ref_tipo = 'recebimento_item' and ri.id = r.ref_id and ri.tenant_id = r.tenant_id
          left join recebimento rc on rc.id = ri.recebimento_id and rc.tenant_id = r.tenant_id
          left join compra_item ci on r.ref_tipo = 'compra_item' and ci.id = r.ref_id and ci.tenant_id = r.tenant_id
          left join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = r.tenant_id
          left join fornecedor f on f.id = coalesce(rc.fornecedor_id, ci.fornecedor_id, cl.fornecedor_id) and f.tenant_id = r.tenant_id
          left join colaborador q on q.id = rc.conferido_por_id and q.tenant_id = r.tenant_id
          left join lateral (select x.chave from destilado_entrada x where x.tenant_id = r.tenant_id and x.movimento_id = r.id and x.desfeita_em is null order by x.conferida_em desc, x.id limit 1) d on true
         where r.tenant_id = ${a.tenantId}::uuid and ${daLoja(a, sql`r.unidade_id`)} and r.tipo = 'entrada' and r.corrige_id is null and r.motivo in ('recebimento', 'compra')
           and r.data between ${p.de}::date and ${p.ate}::date
         order by r.data, r.created_at, item, r.id`),
    )
      // "Sem nota" escrito no campo do número não é número: nota que é nota tem algarismo.
      .map((l): Entrada => ({ ...l, item: String(l.item).trim(), nota: /\d/.test(l.nota) ? l.nota : null, quantidade: limpo(Number(l.quantidade ?? 0)) }) as Entrada)
      .filter((e) => e.quantidade > 0),
  );
}

/** O número que a pessoa escreveu, ou o que está dentro da chave de 44. O CNPJ dentro dela pode ter letras (ERR-2076). */
export function numeroEChave(nota: string | null, chaveGuardada: string | null): { numero: string | null; chave: string | null } {
  const limpa = chaveLimpa(nota);
  const ehChave = FORMA_DA_CHAVE.test(limpa);
  const chave = ehChave ? limpa : chaveGuardada;
  return { chave, numero: nota && !ehChave ? nota : chave ? String(Number(chave.slice(25, 34))) : null };
}

/** As entradas do mesmo documento e do mesmo fornecedor são uma nota só. */
export function emNotas(l: readonly Entrada[]): (NotaDaPasta & { foto: string | null })[] {
  const por = new Map<string, NotaDaPasta & { foto: string | null }>();
  for (const e of l) {
    const { numero, chave } = numeroEChave(e.nota, e.chave);
    const id = `${e.doc ?? e.id}${e.fornecedorId && e.doc ? `_${e.fornecedorId}` : ''}${chave && !e.nota ? `_${chave}` : ''}`;
    const n = por.get(id) ?? { id, dia: e.dia, numero, chave, fornecedor: e.fornecedor, cnpj: e.cnpj, lancou: e.lancou, temFoto: !!e.foto, foto: e.foto, itens: [] };
    const ja = n.itens.find((i) => i.itemId === e.itemId);
    if (ja) ja.quantidade = limpo(ja.quantidade + e.quantidade);
    else n.itens.push({ itemId: e.itemId, nome: e.item, unidade: e.unidade, quantidade: e.quantidade });
    por.set(id, n);
  }
  return [...por.values()];
}

/**
 * De que compras o papel fala: com destilado no papel, as de destilado; com etiqueta, a última compra de cada alimento etiquetado (ou citado) antes da visita; senão,
 * todas as do período.
 */
function asNotas(a: Alvo): Promise<{ p: Periodo; notas: ReturnType<typeof emNotas> }> {
  return umaVez(a, 'notas', async () => {
    if (a.chaves.includes('vendas') || !a.chaves.includes('etiquetas') || !a.caso.recebidoDia) {
      const l = await asEntradas(a, a.periodo);
      return { p: a.periodo, notas: emNotas(a.chaves.includes('vendas') ? l.filter((e) => e.destilado) : l) };
    }
    const p = { de: somarDias(a.caso.recebidoDia, -DIAS_DA_COMPRA), ate: a.caso.recebidoDia };
    const l = await asEntradas(a, p);
    const etiquetados = new Set((await asEtiquetas(a)).map((e) => e.itemId));
    const citados = osCitados(l, (e) => e.item, a.palavras);
    const dele = l.filter((e) => etiquetados.has(e.itemId) || (citados.length < l.length && citados.includes(e)));
    const ultima = new Map(dele.map((e) => [e.itemId, e.dia]));
    return { p, notas: emNotas(dele.filter((e) => ultima.get(e.itemId) === e.dia)) };
  });
}

export const oNumeroDela = (n: Pick<NotaDaPasta, 'numero' | 'chave'>): string => (n.numero ? `Nota ${n.numero}` : 'Sem nota');

export async function lerNotas(a: Alvo): Promise<Colhido<FatoNotas>> {
  const { p, notas } = await asNotas(a);
  if (!notas.length) return { nao: 'nada' };
  return {
    v: { ...p, notas: notas.map(({ foto: _, ...n }) => n) },
    marca: notas.map((n) => [n.id, n.foto]),
    arquivos: async (quer) => {
      const com = notas.filter(temNota);
      if (!quer('notas') || !com.length) return [];
      const bytes = await gerarFolha({
        titulo: 'Notas de compra', sub: [a.loja.nome, `De ${dataInteira(p.de)} a ${dataInteira(p.ate)}`],
        secoes: [{
          titulo: 'As notas',
          blocos: com.map((n) => ({
            titulo: `${oNumeroDela(n)}, de ${dataInteira(n.dia)}`,
            campos: ([['Fornecedor', n.fornecedor ?? ''], ['CNPJ', cnpjComMascara(n.cnpj)], ['Chave da nota', n.chave ?? '']] as [string, string][]).filter(([, v]) => v),
            linhas: n.itens.map((i) => ({ texto: `${i.nome}: ${mil(i.quantidade)} ${i.unidade}` })),
          })),
        }],
        rodape: `${a.loja.nome}. Notas de compra lançadas no Regem`,
      });
      const fotos: ArquivoDaPasta[] = [];
      for (const n of com) {
        if (!n.foto) continue;
        const f = await a.abrir(n.foto, `a foto da nota ${n.numero ?? ''}`.trim());
        fotos.push(umArquivo({ chave: 'notas', peca: n.id, mime: f.mime, bytes: f.bytes }, `${oNumeroDela(n)}, ${n.dia}`, extensaoDe(f.mime)));
      }
      return [umArquivo({ chave: 'notas', mime: PDF, bytes }, 'Notas de compra', 'pdf'), ...fotos];
    },
  };
}

export async function lerFornecedores(a: Alvo): Promise<Colhido<FatoFornecedores>> {
  const { notas } = await asNotas(a);
  // De quem veio com nota. O da compra sem nota aparece na linha dela, do lado de quem responde.
  const por = new Map(notas.filter((n) => n.fornecedor && temNota(n)).map((n) => [`${n.fornecedor} ${n.cnpj}`, { nome: n.fornecedor as string, cnpj: n.cnpj }]));
  const lista = [...por.values()].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));
  if (!lista.length) return { nao: 'nada' };
  return {
    v: { lista },
    arquivos: async (quer) => {
      if (!quer('fornecedores')) return [];
      const bytes = await gerarFolha({
        titulo: 'Fornecedores', sub: [a.loja.nome], rodape: `${a.loja.nome}. Fornecedores das compras`,
        // Quem está sem CNPJ aparece do lado de quem responde: aqui vai o nome, como está no cadastro.
        secoes: [{ titulo: 'De quem a loja comprou', blocos: [{ linhas: lista.map((f) => (f.cnpj ? { forte: f.nome, texto: `CNPJ ${cnpjComMascara(f.cnpj)}` } : { texto: f.nome })) }] }],
      });
      return [umArquivo({ chave: 'fornecedores', mime: PDF, bytes }, 'Fornecedores', 'pdf')];
    },
  };
}

// ── o que vendeu ────────────────────────────────────────────────────────────────────────────

interface Bebida { id: string; nome: string; unidade: string }
interface Vendido { dia: string; chave: string; produto: string | null; quantidade: number | null; itens: { itemId: string; consumo: number }[] }

/** As vendas que contam nos relatórios, com a bebida que cada produto levou. */
async function osVendidos(a: Alvo, p: Periodo): Promise<{ vendidos: Vendido[]; dose: Map<string, number | null>; semOProduto: number }> {
  const vendas = vendasQueContam({ tenantId: a.tenantId, unidade: a.sozinha ? null : a.loja.id, periodo: (c) => noPeriodoDeDias(sql.raw(c), p.de, p.ate) });
  const l = linhas(
    await a.ex.execute(sql`
      with v as materialized (select x.comanda_id, min(x.quando) as quando from (${vendas}) x where x.comanda_id is not null group by x.comanda_id),
      dest as (select i.id::text as id from item_estoque i where i.tenant_id = ${a.tenantId}::uuid and i.destilado = 'sim'),
      linha as (
        select ci.id, ci.comanda_id, ${noFuso('v.quando')}::date::text as dia, coalesce(ci.produto_id::text, btrim(ci.descricao)) as chave, ci.produto_id, btrim(ci.descricao) as descricao,
               ci.quantidade, ci.consumo_registrado as consumo
          from v join comanda_item ci on ci.comanda_id = v.comanda_id and ci.tenant_id = ${a.tenantId}::uuid
      ),
      bebida as (
        select x.id, x.comanda_id, x.dia, x.chave, x.produto_id, x.descricao, x.quantidade, e.key as item, e.value::numeric as consumo
          from linha x cross join lateral jsonb_each_text(x.consumo) e join dest d on d.id = e.key
         where jsonb_typeof(x.consumo) = 'object' and e.value::numeric > 0
      ),
      antiga as (select x.comanda_id, min(x.dia) as dia from linha x group by x.comanda_id having bool_or(x.consumo is null)),
      saiu as (
        select o.comanda_id, o.dia, m.item_id::text as item,
               sum(m.quantidade) - coalesce((select sum(b.consumo) from bebida b where b.comanda_id = o.comanda_id and b.item = m.item_id::text), 0) as consumo
          from antiga o join movimento_estoque m on m.tenant_id = ${a.tenantId}::uuid and m.ref_tipo = 'venda' and m.ref_id = o.comanda_id and m.tipo = 'saida' and m.corrige_id is null
          join dest d on d.id = m.item_id::text
         group by o.comanda_id, o.dia, m.item_id
      )
      select 'produto' as que, q.dia, q.chave, max(coalesce(pr.nome, q.descricao)) as nome, sum(q.quantidade)::float8 as n, null::text as item
        from (select distinct id, dia, chave, produto_id, descricao, quantidade from bebida) q
        left join produto pr on pr.id = q.produto_id and pr.tenant_id = ${a.tenantId}::uuid
       group by q.dia, q.chave
      union all
      select 'consumo', b.dia, b.chave, null, sum(b.consumo)::float8, b.item from bebida b group by b.dia, b.chave, b.item
      union all
      select 'dose', null, null, null, (b.consumo / b.quantidade)::float8, b.item from bebida b where b.quantidade > 0 group by b.item, b.consumo / b.quantidade
      union all
      select 'antiga', s.dia, null, null, sum(s.consumo)::float8, s.item from saiu s where s.consumo > 0.0000001 group by s.dia, s.item
      union all
      select 'antigas', null, null, null, count(distinct s.comanda_id)::float8, null from saiu s where s.consumo > 0.0000001`),
  );
  const por = new Map<string, Vendido>();
  const de = (dia: string, chave: string): Vendido => {
    const k = `${dia} ${chave}`;
    const v = por.get(k) ?? { dia, chave, produto: null, quantidade: null, itens: [] };
    por.set(k, v);
    return v;
  };
  const doses = new Map<string, number[]>();
  let semOProduto = 0;
  for (const x of l) {
    const n = limpo(Number(x.n));
    if (x.que === 'produto') Object.assign(de(x.dia, x.chave), { produto: x.nome, quantidade: n });
    else if (x.que === 'consumo') de(x.dia, x.chave).itens.push({ itemId: x.item, consumo: n });
    else if (x.que === 'antiga') de(x.dia, '').itens.push({ itemId: x.item, consumo: n });
    else if (x.que === 'dose') doses.set(x.item, [...(doses.get(x.item) ?? []), n]);
    else semOProduto = n;
  }
  const dose = new Map([...doses].map(([item, d]) => [item, aDose(d)] as const));
  // Com venda antiga no meio, só dá para falar em dose do que tem o produto: a bebida que ela levou fica na medida do estoque.
  for (const v of por.values()) if (v.produto === null) for (const i of v.itens) if (!doses.has(i.itemId)) dose.set(i.itemId, null);
  return { vendidos: [...por.values()].sort((x, y) => x.dia.localeCompare(y.dia) || (x.produto ?? 'ÿ').localeCompare(y.produto ?? 'ÿ', 'pt-BR') || x.chave.localeCompare(y.chave)), dose, semOProduto };
}
/** A menor quantidade que uma venda leva, quando todas as outras são múltiplas dela: a dose e a dose dupla. Senão, não há dose para contar. */
export function aDose(d: readonly number[]): number | null {
  const menor = Math.min(...d);
  return d.length && menor > 0 && d.every((x) => Math.abs(x / menor - Math.round(x / menor)) < 1e-3) ? menor : null;
}

/** O que o estoque diz de cada bebida: quanto tinha, o que saiu sem ser venda e a última contagem do período. */
async function oEstoque(a: Alvo, p: Periodo, ids: readonly string[]) {
  if (!ids.length) return new Map<string, { tinha: number; contou: { dia: string; quantidade: number } | null }>();
  const I = sql`any(${listaPg(ids)}::uuid[])`;
  const l = linhas(
    await a.ex.execute(sql`
      select i.id::text as id,
             (select coalesce(sum(${sqlQuantidadeComSinal}), 0) from movimento_estoque m where m.tenant_id = i.tenant_id and m.item_id = i.id and ${daLoja(a, sql`m.unidade_id`)} and m.data < ${p.de}::date)::float8 as tinha,
             c.dia, c.quantidade::float8 as contou
        from item_estoque i
        left join lateral (
          select x.dia::text as dia, x.quantidade from (
            select e.data as dia, ci.contado as quantidade, coalesce(ci.contado_em, e.concluida_em, e.created_at) as em
              from contagem_item ci join contagem_execucao e on e.id = ci.execucao_id and e.tenant_id = ci.tenant_id join contagem_lista cl on cl.id = e.lista_id and cl.tenant_id = e.tenant_id
             where ci.tenant_id = i.tenant_id and ci.item_id = i.id and ci.contado is not null and e.status = 'concluida' and e.data between ${p.de}::date and ${p.ate}::date and ${daLoja(a, sql`cl.unidade_id`)}
            union all
            select s.data, (select coalesce(sum(${sqlQuantidadeComSinal}), 0) from movimento_estoque m where m.tenant_id = s.tenant_id and m.item_id = s.item_id
                             and m.unidade_id is not distinct from s.unidade_id and m.created_at <= s.created_at), s.created_at
              from movimento_estoque s
             where s.tenant_id = i.tenant_id and s.item_id = i.id and s.ref_tipo = 'saldo_contado' and s.corrige_id is null and s.data between ${p.de}::date and ${p.ate}::date and ${daLoja(a, sql`s.unidade_id`)}
          ) x order by x.dia desc, x.em desc limit 1
        ) c on true
       where i.tenant_id = ${a.tenantId}::uuid and i.id = ${I}`),
  );
  return new Map(l.map((x) => [String(x.id), { tinha: limpo(Number(x.tinha)), contou: x.dia ? { dia: String(x.dia), quantidade: limpo(Number(x.contou)) } : null }] as const));
}
/** O que saiu sem ser venda, dia a dia: a perda anotada e o que foi para a produção. O acerto da contagem fica de fora: ele é a própria diferença. */
async function oQueSaiuSemVender(a: Alvo, p: Periodo, ids: readonly string[]): Promise<{ itemId: string; dia: string; perdas: number; producao: number }[]> {
  if (!ids.length) return [];
  const soma = (onde: SQL): SQL => sql`coalesce(sum(-(${sqlQuantidadeComSinal})) filter (where ${onde}), 0)::float8`;
  const deOnde = sql`coalesce(r.ref_tipo, m.ref_tipo, '')`;
  return linhas(
    await a.ex.execute(sql`
      select m.item_id::text as "itemId", m.data::text as dia, ${soma(sql`${deOnde} <> 'producao'`)} as perdas, ${soma(sql`${deOnde} = 'producao'`)} as producao
        from movimento_estoque m left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
       where m.tenant_id = ${a.tenantId}::uuid and m.item_id = any(${listaPg(ids)}::uuid[]) and ${daLoja(a, sql`m.unidade_id`)} and m.data between ${p.de}::date and ${p.ate}::date
         and ${deOnde} not in ('venda', 'estorno', 'contagem_item', 'saldo_contado')
         and not (coalesce(r.tipo, m.tipo) = 'entrada' and coalesce(r.motivo, m.motivo, '') in ('recebimento', 'compra'))
       group by m.item_id, m.data`),
  ).map((l) => ({ itemId: l.itemId, dia: l.dia, perdas: limpo(Number(l.perdas)), producao: limpo(Number(l.producao)) }));
}

export async function lerVendas(a: Alvo): Promise<Colhido<FatoVendas>> {
  const p = a.periodo;
  const { vendidos, dose, semOProduto } = await osVendidos(a, p);
  const compras = (await asEntradas(a, p)).filter((e) => e.destilado);
  const ids = [...new Set([...vendidos.flatMap((v) => v.itens.map((i) => i.itemId)), ...compras.map((e) => e.itemId)])];
  if (!ids.length) return { nao: 'nada' };
  const cadastro: Bebida[] = linhas(
    await a.ex.execute(sql`select id::text as id, btrim(nome) as nome, unidade_medida as unidade from item_estoque where tenant_id = ${a.tenantId}::uuid and id = any(${listaPg(ids)}::uuid[]) order by nome, id`),
  );
  const estoque = await oEstoque(a, p, ids);
  const saidas = await oQueSaiuSemVender(a, p, ids);
  const notas = emNotas(compras);
  const meses = mesesDo(p);
  /** Até um dia: o período inteiro, ou só até a loja contar. */
  const ate = (id: string, dia: string) => {
    const soma = (l: readonly number[]): number => limpo(l.reduce((s, n) => s + n, 0));
    const entrou = (com: boolean): number => soma(notas.filter((n) => n.dia <= dia && temNota(n) === com).flatMap((n) => n.itens.filter((i) => i.itemId === id).map((i) => i.quantidade)));
    const delas = saidas.filter((s) => s.itemId === id && s.dia <= dia);
    return {
      comNota: entrou(true), semNota: entrou(false), vendeu: soma(vendidos.filter((v) => v.dia <= dia).flatMap((v) => v.itens.filter((i) => i.itemId === id).map((i) => i.consumo))),
      perdas: soma(delas.map((s) => s.perdas)), producao: soma(delas.map((s) => s.producao)),
    };
  };
  const bebidas = cadastro.map((b) => {
    const { tinha, contou } = estoque.get(b.id) ?? { tinha: 0, contou: null };
    return {
      itemId: b.id, nome: b.nome, unidade: b.unidade, dose: dose.get(b.id) ?? null, tinha, contou, ...ate(b.id, p.ate), ateAContagem: contou && contou.dia < p.ate ? ate(b.id, contou.dia) : null,
      meses: meses.map((mes) => ({ mes, vendeu: limpo(vendidos.filter((v) => v.dia.startsWith(mes)).flatMap((v) => v.itens.filter((i) => i.itemId === b.id)).reduce((s, i) => s + i.consumo, 0)) })),
    };
  });
  const v: FatoVendas = { ...p, bebidas, semOProduto, porDia: vendidos.map(({ dia, produto, quantidade, itens }) => ({ dia, produto: produto ?? SEM_O_PRODUTO, quantidade, itens })) };
  return { v, arquivos: async (quer) => (quer('vendas') ? [umArquivo({ chave: 'vendas', mime: XLSX, bytes: planilhaDosVendidos(v) }, 'Destilados vendidos', 'xlsx')] : []) };
}
const SEM_O_PRODUTO = 'Venda antiga, sem o produto anotado';

/** Dia, produto e bebida: sem cliente, sem valor, e sem a conta do estoque, que fica com quem responde. */
export function planilhaDosVendidos(v: FatoVendas): Buffer {
  const bebida = new Map(v.bebidas.map((b) => [b.itemId, b]));
  const quanto = (id: string, n: number): [number, string] => {
    const b = bebida.get(id);
    return b?.dose ? [Math.round((n / b.dose) * 100) / 100, 'dose'] : [limpo(n), b?.unidade ?? ''];
  };
  return escreverXlsxComFolhas([
    {
      nome: 'Por dia', larguras: [12, 34, 12, 26, 14, 12],
      linhas: [['Dia', 'Produto', 'Vendidos', 'Bebida', 'Quanto levou', 'Medida'], ...v.porDia.flatMap((d) => d.itens.map((i) => [dataInteira(d.dia), d.produto, d.quantidade, bebida.get(i.itemId)?.nome ?? '', ...quanto(i.itemId, i.consumo)]))],
    },
    {
      nome: 'Por mês', larguras: [12, 26, 14, 12],
      linhas: [['Mês', 'Bebida', 'Quanto vendeu', 'Medida'], ...v.bebidas.flatMap((b) => b.meses.map((m) => [`${m.mes.slice(5)}/${m.mes.slice(0, 4)}`, b.nome, ...quanto(b.itemId, m.vendeu)]))],
    },
  ]);
}
