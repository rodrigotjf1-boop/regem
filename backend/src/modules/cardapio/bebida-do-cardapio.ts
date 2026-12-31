import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import {
  aRegraDaBebidaVale,
  bebidaNoCardapio,
  ehBebidaAlcoolica,
  lembraBebidaAlcoolica,
  lerEscolha,
  type BebidaNoCardapio,
  type EhBebidaAlcoolica,
} from '../../common/bebida-pela-internet';
import { fusoDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { COM_A_ORIGEM, opcaoEhOProduto } from '../../common/fora-de-venda';
import { ehServidorLocal } from '../../common/modo';
import type { DrizzleDB } from '../../db/drizzle.module';
import { type AlergenosLidos, lerAlergenosDoCardapio } from './alergenos-do-cardapio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BEBIDA ALCOÓLICA NO CADASTRO E NO CARDÁPIO DIGITAL (fase AP4 de "A loja certa em todos os aplicativos"). A regra e a data moram em
// `common/bebida-pela-internet.ts`; aqui, as leituras. Quem usa:
//   · o cardápio digital, o "Peça também" e o fechamento do pedido (`cardapio.service.ts`), só na nuvem;
//   · o atendente do WhatsApp, que vende pelo mesmo fechamento;
//   · a via do entregador (`delivery/documento-da-via.ts`), na nuvem e no servidor da loja;
//   · Cadastros › Cardápio › "Bebida alcoólica" (`lojas-nos-aplicativos/bebida`).
// O QR da mesa, o balcão, o garçom, o totem, o iFood e a 99 não passam por aqui.

const log = new Logger('BebidaDoCardapio');
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const soIds = (l: readonly unknown[]): string[] => [...new Set(l.filter((x): x is string => typeof x === 'string' && UUID.test(x)).map((x) => x.toLowerCase()))];
const lista = (ids: readonly string[]): SQL => sql`${`{${ids.join(',')}}`}::uuid[]`;

export interface Bebida {
  id: string;
  nome: string;
  /** O grupo do cardápio em que ele aparece primeiro. */
  grupo: string | null;
  /** O produto inteiro, com o que o combo leva. */
  eh: EhBebidaAlcoolica;
  /** Só o próprio produto, sem o que o combo leva: é o que a pessoa responde nele. */
  proprio: EhBebidaAlcoolica;
  /** As bebidas alcoólicas que o combo leva, pelo nome. */
  leva: string[];
  /** O que a pessoa respondeu (`produto.bebida_alcoolica`); nulo = ninguém. */
  resposta: boolean | null;
  /** Fala de bebida com álcool, mesmo a que não tem: a "cerveja sem álcool" entra na lista da tela. */
  lembra: boolean;
}

type Avisos = Map<string, Pick<AlergenosLidos, 'alcool' | 'proprio'>>;

/**
 * O que cada produto é (todos os vivos da empresa, ou só `produtoIds` com o que os combos deles levam). `avisos` = a leitura dos avisos do
 * prato, quando quem chama já a tem.
 */
export async function lerBebidas(
  db: Pick<DrizzleDB, 'execute'>,
  tenantId: string,
  o: { produtoIds?: readonly unknown[]; avisos?: Avisos } = {},
): Promise<Map<string, Bebida>> {
  const pedidos = o.produtoIds ? soIds(o.produtoIds) : null;
  if (pedidos && !pedidos.length) return new Map();
  const prods = linhas(
    await db.execute(sql`
      with recursive partes as (
        select p.id, 0 as nivel from produto p
         where p.tenant_id = ${tenantId}::uuid and ${pedidos ? sql`p.id = any(${lista(pedidos)})` : sql`p.deleted_at is null`}
        union
        select ci.componente_produto_id, partes.nivel + 1
          from partes join produto_combo_item ci on ci.combo_produto_id = partes.id and ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null
         where partes.nivel < ${pedidos ? 6 : 0}
      )
      select p.id::text as id, p.nome, p.ncm, p.bebida_alcoolica as resposta, c.nome as grupo,
             (select string_agg(x.nome, ' · ' order by x.nome)
                from produto_categoria_extra e join categoria_produto x on x.id = e.categoria_id and x.tenant_id = e.tenant_id and x.deleted_at is null
               where e.tenant_id = p.tenant_id and e.produto_id = p.id and e.deleted_at is null) as outros_grupos,
             (select array_agg(ci.componente_produto_id::text order by ci.created_at, ci.id)
                from produto_combo_item ci where ci.tenant_id = p.tenant_id and ci.combo_produto_id = p.id and ci.deleted_at is null) as leva
        from produto p
        left join categoria_produto c on c.id = p.categoria_id and c.tenant_id = p.tenant_id and c.deleted_at is null
       where p.tenant_id = ${tenantId}::uuid and p.id in (select id from partes)`),
  );
  if (!prods.length) return new Map();
  const avisos: Avisos = o.avisos ?? (await lerAlergenosDoCardapio(db as DrizzleDB, tenantId, pedidos ? { produtoIds: prods.map((p) => p.id) } : {}));
  const porId = new Map(prods.map((p) => [String(p.id), p]));

  const prontas = new Map<string, Bebida>();
  const ler = (id: string, dentroDe: readonly string[]): Bebida | null => {
    const pronta = prontas.get(id);
    if (pronta) return pronta;
    const p = porId.get(id);
    if (!p || dentroDe.includes(id)) return null;
    const partes = ((p.leva ?? []) as string[]).map((c) => ler(c, [...dentroDe, id])).filter((b): b is Bebida => b !== null);
    const a = avisos.get(id);
    // A marca do combo já soma a do que ele leva: quando é uma parte que a explica, o combo responde só pela marca dele mesmo.
    const alcool = partes.some((b) => avisos.get(b.id)?.alcool === 'sim') ? (a?.proprio.alcool ?? null) : (a?.alcool ?? null);
    const grupo = [p.grupo, p.outros_grupos].filter(Boolean).join(' · ') || null;
    const dados = { nome: p.nome, grupo, ncm: p.ncm as string | null, alcool, resposta: (p.resposta ?? null) as boolean | null };
    const proprio = ehBebidaAlcoolica(dados);
    // O "não" do combo não fala pelo que ele leva.
    const leva = [...new Set(partes.flatMap((b) => (b.leva.length ? b.leva : b.eh === 'sim' ? [b.nome] : [])))];
    const eh = proprio === 'sim' || leva.length ? 'sim' : proprio === 'falta' || partes.some((b) => b.eh === 'falta') ? 'falta' : 'nao';
    const bebida: Bebida = { id, nome: String(p.nome ?? ''), grupo: p.grupo ?? null, eh, proprio, leva, resposta: dados.resposta, lembra: lembraBebidaAlcoolica(dados) };
    prontas.set(id, bebida);
    return bebida;
  };
  for (const id of porId.keys()) ler(id, []);
  return prontas;
}

/**
 * As opções do cardápio que SÃO bebida alcoólica: a ligada a um produto que é, pela mesma ligação da venda, e a ligada a um insumo que
 * contém álcool e tem nome de bebida. `opcaoIds` = só entre estas. Devolve o nome de cada uma.
 */
export async function opcoesDeBebida(
  db: Pick<DrizzleDB, 'execute'>,
  tenantId: string,
  bebidas: ReadonlyMap<string, Pick<Bebida, 'eh'>>,
  opcaoIds?: readonly unknown[],
): Promise<Map<string, string>> {
  const so = opcaoIds ? soIds(opcaoIds) : null;
  const saem = new Map<string, string>();
  if (so && !so.length) return saem;
  const sims = [...bebidas].filter(([, b]) => b.eh === 'sim').map(([id]) => id);
  const r = await db.execute(sql`
    select o.id::text as id, o.nome, p.id::text as produto
      from complemento_opcao o ${COM_A_ORIGEM}
      left join produto p on p.tenant_id = o.tenant_id and p.id = any(${lista(sims)}) and ${opcaoEhOProduto}
      left join item_estoque ie on p.id is null and ie.id = coalesce(o.item_id, origem.item_id) and ie.tenant_id = o.tenant_id and ie.alcool = 'sim'
     where o.tenant_id = ${tenantId}::uuid and o.deleted_at is null and (p.id is not null or ie.id is not null)
       ${so ? sql`and o.id = any(${lista(so)})` : sql``}`);
  for (const l of linhas(r))
    if (l.produto || ehBebidaAlcoolica({ nome: l.nome, alcool: 'sim', resposta: null }) === 'sim') saem.set(String(l.id), String(l.nome ?? ''));
  return saem;
}

/** Os produtos que as opções escolhidas SÃO, pela mesma ligação da venda: o drinque escolhido dentro do combo. */
async function produtosDasOpcoes(db: Pick<DrizzleDB, 'execute'>, tenantId: string, opcaoIds: readonly string[]): Promise<string[]> {
  if (!opcaoIds.length) return [];
  const r = await db.execute(sql`
    select distinct p.id::text as id from complemento_opcao o ${COM_A_ORIGEM}
      join produto p on p.tenant_id = o.tenant_id and p.deleted_at is null and ${opcaoEhOProduto}
     where o.tenant_id = ${tenantId}::uuid and o.id = any(${lista(opcaoIds)})`);
  return linhas(r).map((x) => String(x.id));
}

/** As bebidas alcoólicas deste pedido, pelo nome que a pessoa viu: o produto, o combo que leva uma e a opção escolhida que é uma. */
export async function bebidasDoPedido(
  db: Pick<DrizzleDB, 'execute'>,
  tenantId: string,
  produtoIds: readonly unknown[],
  opcaoIds: readonly unknown[] = [],
): Promise<string[]> {
  const ids = soIds(produtoIds);
  const opcoes = soIds(opcaoIds);
  const bebidas = await lerBebidas(db, tenantId, { produtoIds: [...ids, ...(await produtosDasOpcoes(db, tenantId, opcoes))] });
  const escolhidas = opcoes.length ? await opcoesDeBebida(db, tenantId, bebidas, opcoes) : new Map<string, string>();
  return [...new Set([...ids.filter((id) => bebidas.get(id)?.eh === 'sim').map((id) => bebidas.get(id)!.nome), ...escolhidas.values()])];
}

/** Antes de o dia virar no fuso mais adiantado do mundo, a regra não vale em loja nenhuma, e nada se pergunta ao banco. */
export const aRegraPodeValer = (agora: Date = new Date(Date.now())): boolean => !ehServidorLocal() && aRegraDaBebidaVale(agora, 'Pacific/Kiritimati');

/**
 * Como o cardápio digital desta loja trata a bebida agora. A escolha é da empresa; o dia vira no relógio da loja. No servidor da loja é sempre
 * "vende": o cardápio digital vive na nuvem, e a escolha também. No banco sem a tabela (mig 661, só nuvem), ninguém pôde escolher: é como sem
 * escolha. Qualquer outra falha sobe, e o fechamento não chuta.
 */
export async function regraDaBebidaAgora(
  db: Pick<DrizzleDB, 'execute'>,
  cfg: { tenantId: string; unidadeId?: string | null },
  agora: Date = new Date(Date.now()),
): Promise<BebidaNoCardapio> {
  if (!aRegraPodeValer(agora)) return 'vende';
  const lida = await db.execute(sql`select escolha from bebida_internet where tenant_id = ${cfg.tenantId}::uuid`).catch((e: any) => {
    if ((e?.code ?? e?.cause?.code) === '42P01') return [];
    throw e;
  });
  const [l] = linhas(lida);
  const escolha = lerEscolha(l?.escolha);
  if (!escolha || escolha === 'seguir') return 'vende';
  return bebidaNoCardapio(escolha, agora, await fusoDaLojaDoEstoque(db, cfg.tenantId, cfg.unidadeId ?? null));
}

export interface BebidasDoMenu {
  como: BebidaNoCardapio;
  /** Os produtos que são bebida alcoólica (o combo que leva uma também). */
  produtos: ReadonlySet<string>;
  /** As opções que são bebida alcoólica. */
  opcoes: ReadonlySet<string>;
}
const NENHUMA: BebidasDoMenu = { como: 'vende', produtos: new Set(), opcoes: new Set() };

/**
 * O que o menu do cardápio digital precisa. Nunca derruba o cardápio: sem conseguir ler a escolha, ele segue como hoje e o fechamento confere de
 * novo; sem conseguir ler o cadastro na loja que tirou a bebida, sai também o que só tem NOME de bebida. A empresa que nunca marcou álcool e não
 * tem regra valendo não paga nenhuma leitura a mais. `avisos` nulo = o menu não conseguiu ler as marcas: com a regra valendo, tenta-se de novo.
 */
export async function bebidasDoMenu(
  db: Pick<DrizzleDB, 'execute'>,
  cfg: { tenantId: string; unidadeId?: string | null },
  o: { avisos: Avisos | null; produtos: readonly { id: string; nome: string; grupo: string | null; ncm: string | null; bebidaAlcoolica: boolean | null }[]; agora?: Date },
): Promise<BebidasDoMenu> {
  const como = await regraDaBebidaAgora(db, cfg, o.agora).catch((e): BebidaNoCardapio => {
    log.error(`menu: a escolha da bebida não foi lida; o fechamento confere de novo: ${String(e?.message ?? e).slice(0, 300)}`);
    return 'vende';
  });
  const temMarca = o.produtos.some((p) => p.bebidaAlcoolica === true) || [...(o.avisos?.values() ?? [])].some((a) => a.alcool === 'sim');
  if (como === 'vende' && !temMarca) return NENHUMA;
  try {
    const bebidas = await lerBebidas(db, cfg.tenantId, { avisos: o.avisos ?? undefined });
    const produtos = new Set([...bebidas.values()].filter((b) => b.eh === 'sim').map((b) => b.id));
    return { como, produtos, opcoes: new Set((await opcoesDeBebida(db, cfg.tenantId, bebidas)).keys()) };
  } catch (e: any) {
    log.error(`menu: a bebida do cadastro não foi lida: ${String(e?.message ?? e).slice(0, 300)}`);
    if (como === 'vende') return NENHUMA;
    const pelaMarca = o.produtos.filter((p) => ehBebidaAlcoolica({ ...p, alcool: o.avisos?.get(p.id)?.alcool ?? null, resposta: p.bebidaAlcoolica }) !== 'nao');
    return { como, produtos: new Set(pelaMarca.map((p) => p.id)), opcoes: new Set() };
  }
}
