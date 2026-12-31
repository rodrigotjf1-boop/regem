import { sql, type SQL } from 'drizzle-orm';
import { sqlForaDeVenda, sqlTravaNoProduto } from '../../common/fora-de-venda';
import { precoAnunciadoNoCanal, precoDaLinhaNoCanal } from '../../common/preco-do-canal';
import { conflito, linhas, listaPg, type Executor } from './campanhas.comum';
import type { ContaDoPedido } from './proposta.montagem';
import { reais } from './teto.service';

// O QUE A MENSAGEM ANUNCIA AINDA É O QUE A LOJA VENDE E COBRA? Uma pergunta só, com uma resposta só, feita em três horas: quando a tela mostra a
// campanha, quando o presidente a manda e quando ela sai. O texto guarda o preço do dia em que foi escrito, e o cardápio pode mudar depois.
//
// O preço de agora é o do cardápio digital, pela mesma regra da vitrine (`common/preco-do-canal.ts`), e a pausa também. Só o preço que a mensagem
// cita é conferido; a que não cita nenhum só precisa que o prato esteja à venda. Só funções: o envio das campanhas não importa o módulo da peça.

/** O preço que a mensagem diz já não é o cobrado (em centavos), ou o prato dela não está à venda. */
export type OfertaMudou = { tipo: 'preco'; produto: string; de: number; para: number } | { tipo: 'fora'; produto: string | null };

// ─── o preço dentro do texto ─────────────────────────────────────────────

// "R$ 29,90", "29,90", "R$ 1.234,56", "R$ 30" e "30 reais". O número sem centavos só é preço com o "R$" antes ou o "reais" depois.
const PRECO = /(R\$\s*)?(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d]|[.,]\d)(\s*reais\b)?/gi;
const valorDe = (inteiro: string, resto: string | undefined): number => Number(inteiro.replace(/\./g, '')) * 100 + Number((resto ?? '').padEnd(2, '0'));

/** Troca no texto, do jeito que cada um está escrito, os preços iguais a `de`. */
export function trocarPreco(texto: string, de: number, para: number): string {
  return texto.replace(PRECO, (tudo, cifrao: string | undefined, inteiro: string, resto: string | undefined, porExtenso: string | undefined) => {
    if (!(cifrao || resto || porExtenso) || valorDe(inteiro, resto) !== de) return tudo;
    const valor = reais(para).replace(/^R\$\s*/, '');
    return `${cifrao ?? ''}${resto === undefined && para % 100 === 0 ? valor.replace(/,00$/, '') : valor}${porExtenso ?? ''}`;
  });
}
export function citaOPreco(texto: string, centavos: number): boolean {
  let cita = false;
  for (const [, cifrao, inteiro, resto, porExtenso] of texto.matchAll(PRECO)) cita ||= !!(cifrao || resto || porExtenso) && valorDe(inteiro, resto) === centavos;
  return cita;
}

// ─── a pergunta ──────────────────────────────────────────────────────────

type Variacao = { id: string; precoVenda: string; precoCardapio: string | null };
/** A proposta e o prato dela como estão agora. */
export type LidaAgora = {
  mensagem: string; conta: Pick<ContaDoPedido, 'preco'> | null; produtoId: string | null; variacaoId: string | null;
  /** Nulo quando o cadastro do prato foi apagado. */
  produto: string | null; ativo: boolean; noCardapio: boolean; pausado: boolean; precoVenda: string | null; precoCardapio: string | null; precoPromocional: string | null; variacoes: Variacao[];
};

export function ofertaMudou(l: LidaAgora): OfertaMudou | null {
  // Sem prato conhecido no texto não há o que conferir. Com a conta guardada, havia um, e o cadastro dele foi apagado.
  if (!l.produtoId) return l.conta ? { tipo: 'fora', produto: null } : null;
  const fora: OfertaMudou = { tipo: 'fora', produto: l.produto };
  // Sem conta, o prato já não estava no cardápio digital quando a mensagem foi escrita: ela fala do que se vende na loja.
  if (!l.produto || !l.ativo || l.pausado || (l.conta && !l.noCardapio)) return fora;
  if (!l.conta || !citaOPreco(l.mensagem, l.conta.preco)) return null;
  const variacao = l.variacaoId ? l.variacoes.find((v) => v.id === l.variacaoId) : null;
  if (l.variacaoId && !variacao) return fora;
  const p = { precoVenda: l.precoVenda, precoCardapio: l.precoCardapio, precoPromocional: l.precoPromocional };
  const para = Math.round((variacao ? precoDaLinhaNoCanal('cardapio', p, variacao) : precoAnunciadoNoCanal('cardapio', p, l.variacoes).preco) * 100);
  if (para === l.conta.preco) return null;
  return para > 0 ? { tipo: 'preco', produto: l.produto, de: l.conta.preco, para } : fora;
}

/**
 * O prato `p` está pausado no cardápio desta loja? A pausa por falta de estoque e o tirado de venda são por loja; `loja` nula é a empresa com
 * várias lojas, ou sem nenhuma: vale o que está parado em todas, como no cardápio da rede.
 */
const sqlPausado = (loja: SQL): SQL => sql`(case when ${loja} is null then p.pausado_estoque or ${sqlForaDeVenda('p', null)} else ${sqlTravaNoProduto('p')} or exists (
  select 1 from produto_pausa_estoque pe where pe.tenant_id = p.tenant_id and pe.produto_id = p.id and pe.unidade_id = ${loja} and pe.pausado and pe.deleted_at is null) end)`;
/** A loja da campanha; na que fala para todas, a única que existe. */
const sqlALoja = (tenantId: string, loja: SQL): SQL =>
  sql`coalesce(${loja}, (select min(u.id::text)::uuid from unidade u where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null having count(*) = 1))`;

/** Dos produtos desta empresa, os que esta loja não vende agora no cardápio digital. */
export async function foraDoCardapio(ex: Executor, tenantId: string, lojaId: string | null): Promise<Set<string>> {
  const r = linhas(await ex.execute(sql`
    select p.id::text as id from produto p cross join lateral (select ${sqlALoja(tenantId, sql`${lojaId}::uuid`)} as loja) x
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and (not p.ativo or not p.disponivel_cardapio or ${sqlPausado(sql`x.loja`)})`));
  return new Set(r.map((l) => String(l.id)));
}

async function ler(ex: Executor, tenantId: string, quais: SQL): Promise<Map<string, OfertaMudou>> {
  const lidas = linhas(await ex.execute(sql`
    select a.id::text as id, a.mensagem, a.conta, a.produto_id::text as "produtoId", a.variacao_id::text as "variacaoId", p.nome as produto, coalesce(p.ativo, false) as ativo,
           coalesce(p.disponivel_cardapio, false) as "noCardapio", coalesce(${sqlPausado(sql`x.loja`)}, false) as pausado, p.preco_venda::text as "precoVenda",
           p.preco_cardapio::text as "precoCardapio", p.preco_promocional::text as "precoPromocional",
           (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'precoVenda', v.preco_venda::text, 'precoCardapio', v.preco_cardapio::text)), '[]'::jsonb)
              from produto_variacao v where v.tenant_id = p.tenant_id and v.produto_id = p.id and v.ativo and v.deleted_at is null) as variacoes
      from campanha_proposta a
      cross join lateral (select ${sqlALoja(tenantId, sql`a.unidade_id`)} as loja) x
      left join produto p on p.id = a.produto_id and p.tenant_id = a.tenant_id and p.deleted_at is null
     where a.tenant_id = ${tenantId}::uuid and ${quais}`));
  return new Map(lidas.flatMap((l): [string, OfertaMudou][] => {
    const mudou = ofertaMudou(l as LidaAgora);
    return mudou ? [[String(l.id), mudou]] : [];
  }));
}

/** Destas propostas, as que anunciam o que já não vale. Quem não está no mapa está como a loja vende. */
export const ofertasQueMudaram = async (ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, OfertaMudou>> =>
  ids.length ? ler(ex, tenantId, sql`a.id = any(${listaPg(ids)}::uuid[])`) : new Map();
/** A mesma pergunta, para a campanha que nasceu da proposta. */
export const ofertaDaCampanha = async (ex: Executor, tenantId: string, campanhaId: string): Promise<OfertaMudou | null> =>
  [...(await ler(ex, tenantId, sql`a.campanha_id = ${campanhaId}::uuid`)).values()][0] ?? null;

export const recusaDaOferta = (m: OfertaMudou) =>
  m.tipo === 'preco'
    ? conflito(`${m.produto} passou de ${reais(m.de)} para ${reais(m.para)} depois que esta mensagem foi escrita. Use o preço novo no texto, e mande.`, 'PRECO_MUDOU', {
        produto: m.produto, de: m.de, para: m.para,
      })
    : conflito(`${m.produto ?? 'O prato desta mensagem'} não está à venda no cardápio digital agora. Volte a vender, ou escreva outro texto.`, 'PRATO_FORA', { produto: m.produto });
