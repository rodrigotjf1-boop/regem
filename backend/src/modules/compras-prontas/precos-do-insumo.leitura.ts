import { sql, type SQL } from 'drizzle-orm';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { sqlEntradaDeCompra } from '../../common/custo-loja';
import { fusoValido } from '../../common/dia-util';
import type { DrizzleDB } from '../../db/drizzle.module';
import { casarDaEmpresa } from '../notas-compra/leitura-do-casamento';
import { notasSefazDisponivel } from '../notas-compra/notas-compra.regras';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { ufValida } from '../vencimento-regras/vencimento-regras';
import { linhas, listaPg, semTabela, type Executor, type Loja } from './compras-prontas.comum';
import { segundaDaSemana, type Fonte, type Nivel, type ProdutoDaConab } from './conab';
import { VALIDADE_DO_MERCADO, type Nota, type Publicado } from './preco-do-insumo';
import { arred } from './quanto-pedir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SE PAGOU POR CADA INSUMO, e o preço público dele. O preço é o do MOVIMENTO de entrada, que já está na unidade do estoque: a
// compra em caixa e a compra em quilo se comparam na mesma medida (V40). A nota corrigida vale pelo lançamento de agora, e a desfeita
// não vale (as duas ficam no histórico). Bonificação e brinde (preço zero) não são preço.
//
// Com a busca na SEFAZ ligada, a nota que já saiu e ainda não entrou no estoque também conta: é o preço mais novo que existe.

/** A nota, com a marca que veio (o pedido seguinte leva a mesma). `origem` diz se a mercadoria já entrou. */
export type NotaLida = Nota & { marca: string | null };

/** Quantas notas de cada insumo a tela mostra. */
export const NOTAS_OLHADAS = 6;
/** Duas linhas do mesmo produto na mesma nota são uma compra só: lê-se o dobro para sobrar seis. */
const LINHAS_POR_INSUMO = NOTAS_OLHADAS * 2;

/** `loja`: nula = a empresa inteira. Na empresa de uma loja só, a entrada sem loja é dela. */
type Onde = Pick<Loja, 'id' | 'sozinha'> | null;

/** A entrada que vale como compra: com preço, não desfeita, da loja. Uma régua só para as notas e para o gasto do mês. */
const compraViva = (tenantId: string, loja: Onde): SQL => sql`
         m.tenant_id = ${tenantId}::uuid and m.item_id = i.id
           and m.tipo = 'entrada' and m.quantidade > 0 and m.custo_unitario > 0
           and m.ref_tipo is distinct from 'correcao_estorno' and ${sqlEntradaDeCompra('m')}
           ${loja && !loja.sozinha ? sql`and m.unidade_id = ${loja.id}::uuid` : sql``}
           and not exists (select 1 from movimento_estoque x
                            where x.tenant_id = m.tenant_id and x.ref_tipo = 'correcao_estorno' and x.ref_id = m.id and x.item_id = m.item_id)`;

/** As últimas entradas de cada insumo, pelo índice `ix_movimento_entrada_com_preco` (mig 623), com o documento e o fornecedor. */
export function sqlDasNotas(tenantId: string, loja: Onde, itens: readonly string[]): SQL {
  return sql`
    select i.id::text as item, to_char(n.data, 'YYYY-MM-DD') as dia, n.quantidade::float8 as quantidade, n.custo_unitario::float8 as preco,
           coalesce(rc.id, cl.id, n.id)::text as documento, f.id::text as fornecedor_id, f.nome as fornecedor,
           nullif(btrim(coalesce(ci.marca_recebida, ci.marca)), '') as marca
      from unnest(${listaPg(itens)}::uuid[]) as i(id)
     cross join lateral (
       select m.id, m.data, m.created_at, m.quantidade, m.custo_unitario, coalesce(m.corrige_id, m.id) as raiz
         from movimento_estoque m
        where ${compraViva(tenantId, loja)}
        order by m.data desc, m.created_at desc, m.id desc
        limit ${LINHAS_POR_INSUMO}::int
     ) n
      join movimento_estoque r on r.id = n.raiz and r.tenant_id = ${tenantId}::uuid
      -- O documento é o da raiz: a correção aponta para ela. Toda junção casa a empresa (V130).
      left join recebimento_item ri on r.ref_tipo = 'recebimento_item' and ri.id = r.ref_id and ri.tenant_id = r.tenant_id
      left join recebimento rc on rc.id = ri.recebimento_id and rc.tenant_id = r.tenant_id
      left join compra_item ci on r.ref_tipo = 'compra_item' and ci.id = r.ref_id and ci.tenant_id = r.tenant_id
      left join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = r.tenant_id
      left join fornecedor f on f.id = coalesce(rc.fornecedor_id, ci.fornecedor_id, cl.fornecedor_id) and f.tenant_id = r.tenant_id
     order by i.id, n.data, n.created_at, n.id`;
}

/** As linhas do mesmo documento viram uma nota, com o preço médio delas. Da mais antiga para a mais nova, até seis. Função pura. */
export function juntarPorDocumento(lidas: readonly (NotaLida & { documento: string })[]): NotaLida[] {
  const porDocumento = new Map<string, NotaLida>();
  for (const { documento, ...n } of lidas) {
    const antes = porDocumento.get(documento);
    if (!antes) {
      porDocumento.set(documento, n);
      continue;
    }
    const quantidade = arred(antes.quantidade + n.quantidade);
    porDocumento.set(documento, {
      ...antes,
      quantidade,
      preco: arred((antes.preco * antes.quantidade + n.preco * n.quantidade) / quantidade),
      marca: n.marca ?? antes.marca,
    });
  }
  return [...porDocumento.values()].slice(-NOTAS_OLHADAS);
}

/** As últimas notas de cada insumo, da mais antiga para a mais nova. Quem não está no mapa nunca foi comprado com preço. */
export async function lerNotas(db: DrizzleDB, tenantId: string, loja: (Pick<Loja, 'id' | 'sozinha' | 'fuso'>) | null, itens: readonly string[], hoje: string): Promise<Map<string, NotaLida[]>> {
  const mapa = new Map<string, NotaLida[]>();
  if (!itens.length) return mapa;
  const [entradas, daSefaz] = await Promise.all([
    db.execute(sqlDasNotas(tenantId, loja, itens)).then(linhas),
    lerNotasDaSefaz(db, tenantId, loja, new Set(itens), hoje),
  ]);
  const cruas = new Map<string, (NotaLida & { documento: string })[]>();
  for (const l of entradas) {
    const n = {
      documento: String(l.documento), dia: l.dia, preco: arred(Number(l.preco)), quantidade: Number(l.quantidade),
      fornecedorId: l.fornecedor_id ?? null, fornecedor: l.fornecedor ?? null, marca: l.marca ?? null, origem: 'entrada' as const,
    };
    const lista = cruas.get(l.item);
    if (lista) lista.push(n);
    else cruas.set(l.item, [n]);
  }
  for (const item of new Set([...cruas.keys(), ...daSefaz.keys()])) {
    const entrou = cruas.get(item) ?? [];
    // Só a que saiu depois da última entrada: a mercadoria dela ainda não entrou, e nada conta duas vezes.
    const ultima = entrou[entrou.length - 1]?.dia ?? '';
    mapa.set(item, juntarPorDocumento([...entrou, ...(daSefaz.get(item) ?? []).filter((n) => n.dia > ultima)]));
  }
  return mapa;
}

/** Os itens das notas da SEFAZ já casados com um produto, cujo pedido ainda não foi recebido. Desligada a busca, nenhum. */
async function lerNotasDaSefaz(
  db: DrizzleDB, tenantId: string, loja: (Pick<Loja, 'id' | 'sozinha' | 'fuso'>) | null, itens: ReadonlySet<string>, hoje: string,
): Promise<Map<string, (NotaLida & { documento: string })[]>> {
  const mapa = new Map<string, (NotaLida & { documento: string })[]>();
  if (!notasSefazDisponivel()) return mapa;
  try {
    const { casamentos } = await casarDaEmpresa(db, tenantId, hoje);
    const aCaminho = [...casamentos].filter(([, c]) => !c.pedido?.recebido && c.itens.some((i) => i.produtoId && itens.has(i.produtoId) && (i.precoNaNota ?? 0) > 0));
    if (!aCaminho.length) return mapa;
    const notas = new Map(
      linhas(
        await db.execute(sql`
          select n.id::text as id, to_char(n.emitida_em at time zone ${fusoValido(loja?.fuso)}::text, 'YYYY-MM-DD') as dia, f.id::text as fornecedor_id,
                 coalesce(f.nome, n.emitente_nome) as fornecedor
            from nota_compra n
            left join lateral (
              select f.id, f.nome from fornecedor f
               where f.tenant_id = n.tenant_id and f.deleted_at is null and f.cnpj is not null
                 and ${sqlCnpjLimpo(sql`f.cnpj`)} = ${sqlCnpjLimpo(sql`n.emitente_documento`)} and ${sqlCnpjLimpo(sql`n.emitente_documento`)} <> ''
               order by f.created_at, f.id limit 1
            ) f on true
           where n.tenant_id = ${tenantId}::uuid and n.id = any(${listaPg(aCaminho.map(([id]) => id))}::uuid[]) and n.emitida_em is not null
             ${loja ? sql`and n.unidade_id = ${loja.id}::uuid` : sql``}
           order by n.emitida_em, n.id`),
      ).map((n: any) => [String(n.id), n] as const),
    );
    for (const [id, n] of notas) {
      for (const i of casamentos.get(id)?.itens ?? []) {
        if (!i.produtoId || !itens.has(i.produtoId) || !(i.precoNaNota && i.precoNaNota > 0) || !(i.naNota && i.naNota > 0)) continue;
        const nota = {
          documento: id, dia: n.dia, preco: arred(i.precoNaNota), quantidade: i.naNota, fornecedorId: n.fornecedor_id ?? null, fornecedor: n.fornecedor ?? null,
          marca: null, origem: 'sefaz' as const,
        };
        const lista = mapa.get(i.produtoId);
        if (lista) lista.push(nota);
        else mapa.set(i.produtoId, [nota]);
      }
    }
    return mapa;
  } catch (e) {
    if (semTabela(e)) return mapa;
    throw e;
  }
}

/** Os últimos 30 dias contando hoje: o "mês" do gasto e do que a alta custa. */
export const DIAS_DO_MES = 30;

/** Quanto se gastou com cada insumo no mês, em reais. */
export async function lerGastoDoMes(ex: Executor, tenantId: string, loja: Onde, itens: readonly string[], hoje: string): Promise<Map<string, number>> {
  if (!itens.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select i.id::text as item, g.gasto from unnest(${listaPg(itens)}::uuid[]) as i(id)
       cross join lateral (
         select sum(m.quantidade * m.custo_unitario)::float8 as gasto from movimento_estoque m
          where ${compraViva(tenantId, loja)} and m.data > ${somarDias(hoje, -DIAS_DO_MES)}::date and m.data <= ${hoje}::date
       ) g
       where g.gasto > 0`),
  );
  return new Map(lidas.map((l) => [String(l.item), Number(l.gasto)]));
}

// ─── O mercado ───────────────────────────────────────────────────────────────

/**
 * O estado de cada loja, na ordem da cidade dos Vencimentos (`lugaresDasLojas`): a configuração fiscal dela; depois, o endereço do
 * cardápio dela. O cadastro da empresa inteira (sem loja) só serve à empresa de uma loja só: com duas, não se sabe de qual ele fala.
 */
export async function lerUfs(ex: Executor, tenantId: string, lojas: readonly Pick<Loja, 'id' | 'sozinha'>[]): Promise<(string | null)[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select 'fiscal' as de, unidade_id::text as loja, uf from fiscal_config where tenant_id = ${tenantId}::uuid
      union all
      select 'cardapio', unidade_id::text, end_estado from cardapio_config where tenant_id = ${tenantId}::uuid`),
  );
  const uf = (de: string, loja: string | null) => ufValida(lidas.find((l) => l.de === de && (l.loja ?? null) === loja && ufValida(l.uf))?.uf);
  return lojas.map((l) => {
    const daqui = (de: string) => uf(de, l.id) ?? (l.sozinha ? uf(de, null) : null);
    return daqui('fiscal') ?? daqui('cardapio');
  });
}

/** Em que estado se compara o preço: em todas as lojas, só quando ele é um só. */
export type EstadoDoMercado = { uf: string; motivo: null } | { uf: null; motivo: 'sem_estado' | 'estados_diferentes' };
export function estadoDoMercado(ufs: readonly (string | null)[]): EstadoDoMercado {
  const deles = [...new Set(ufs.filter((u): u is string => !!u))];
  return deles.length === 1 ? { uf: deles[0], motivo: null } : { uf: null, motivo: deles.length ? 'estados_diferentes' : 'sem_estado' };
}

/** Um produto que a Conab publica hoje no estado, com o preço mais novo. */
export type ProdutoPublicado = ProdutoDaConab & Publicado & { unidade: string };

/** O que se pode ligar a um insumo: só o que teve publicação dentro da validade. */
export async function lerCatalogo(ex: Executor, uf: string, hoje: string): Promise<ProdutoPublicado[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select distinct on (fonte, chave) fonte, chave, nome, unidade, to_char(data, 'YYYY-MM-DD') as data, preco::float8 as preco
        from conab_preco
       where uf = ${uf} and semana >= ${segundaDaSemana(somarDias(hoje, -VALIDADE_DO_MERCADO))}::date
       order by fonte, chave, semana desc, (nivel = 'atacado') desc`),
  );
  return lidos.map((l) => ({ fonte: l.fonte as Fonte, chave: String(l.chave), nome: String(l.nome), unidade: String(l.unidade), data: l.data, preco: Number(l.preco) }));
}

export type ProdutoDoMercado = { fonte: Fonte; chave: string };
export type SerieDoMercado = { nivel: Nivel; nome: string; unidade: string; serie: Publicado[] };
export const chaveDoMercado = (p: ProdutoDoMercado): string => `${p.fonte}|${p.chave}`;

/**
 * O preço publicado de cada produto no estado da loja, da semana mais antiga para a mais nova. O nível é um só na série inteira:
 * atacado e varejo não se comparam. Vale o que tem a publicação mais nova; empate, o atacado, que é onde o fornecedor compra.
 */
export async function lerMercado(ex: Executor, uf: string | null, produtos: readonly ProdutoDoMercado[]): Promise<Map<string, SerieDoMercado>> {
  const mapa = new Map<string, SerieDoMercado>();
  if (!uf || !produtos.length) return mapa;
  const lidas = linhas(
    await ex.execute(sql`
      select fonte, nivel, chave, nome, unidade, to_char(data, 'YYYY-MM-DD') as data, preco::float8 as preco
        from conab_preco
       where uf = ${uf} and fonte in ('semanal', 'ceasa') and nivel in ('atacado', 'varejo')
         and chave in (select value from jsonb_array_elements_text(${JSON.stringify([...new Set(produtos.map((p) => p.chave))])}::jsonb))
       order by fonte, nivel, chave, semana`),
  );
  const pedidos = new Set(produtos.map(chaveDoMercado));
  const porNivel = new Map<string, SerieDoMercado>();
  for (const l of lidas) {
    const id = chaveDoMercado(l);
    if (!pedidos.has(id)) continue;
    const s = porNivel.get(`${id}|${l.nivel}`) ?? { nivel: l.nivel as Nivel, nome: '', unidade: '', serie: [] };
    s.nome = String(l.nome);
    s.unidade = String(l.unidade);
    s.serie.push({ data: l.data, preco: Number(l.preco) });
    porNivel.set(`${id}|${l.nivel}`, s);
  }
  for (const id of pedidos) mapa.set(id, maisNova(porNivel.get(`${id}|atacado`), porNivel.get(`${id}|varejo`)) as SerieDoMercado);
  for (const [id, s] of mapa) if (!s) mapa.delete(id);
  return mapa;
}

export function maisNova(atacado: SerieDoMercado | undefined, varejo: SerieDoMercado | undefined): SerieDoMercado | undefined {
  const ultima = (s?: SerieDoMercado) => s?.serie[s.serie.length - 1]?.data ?? '';
  return ultima(varejo) > ultima(atacado) ? varejo : (atacado ?? varejo);
}
