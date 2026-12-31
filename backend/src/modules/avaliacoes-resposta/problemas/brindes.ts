import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { noPeriodoDeDias } from '../../../common/fuso-sql';
import { precoAnunciadoNoCanal } from '../../../common/preco-do-canal';
import { comandasQueContam } from '../../../common/vendas-que-contam';
import { foraDoCardapio } from '../../campanhas-com-teto/oferta-de-agora';
import { lerBebidas } from '../../cardapio/bebida-do-cardapio';
import { LIMITES_DA_RECLAMACAO, podeMandarDesculpas, type TipoDePremio } from '../../clube/clube.regras';
import type { ClubeService } from '../../clube/clube.service';
import { linhas, type Executor } from '../avaliacoes.comum';
import { DIAS_DO_BRINDE, valorDoPremio } from './problemas.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE PODE IR JUNTO DA DESCULPA (RC3). Nada novo: o prêmio que o presidente já liberou no Clube para "Depois de uma reclamação", com a regra e a
// validade dele, ou um cupom só da pessoa, no valor de um produto que a loja vende agora. Conta sempre o preço do cardápio digital (RC-11).
//
// Fica de fora o que não tem valor certo em reais (frete grátis, produto do Clube, porcentagem sem teto) e a bebida alcoólica.

export interface Brinde {
  /** `premio:<id>` ou `cupom:<id do produto>`: é o que a tela manda de volta. */
  chave: string;
  tipo: 'premio' | 'cupom';
  id: string;
  nome: string;
  /** Em centavos. */
  valor: number;
  valeDias: number;
  premio: { id: string; nome: string; tipo: TipoDePremio; valor: number; teto: number | null; minimo: number; validadeDias: number } | null;
}
export interface OsBrindes {
  /** Na ordem em que se oferecem: o primeiro é o sugerido. */
  lista: Brinde[];
  /** O mais vendido que passa do limite por problema: a tela diz por que ele não está ali. */
  passa: string | null;
  /** Quantas desculpas do Clube a mesma pessoa pode ganhar, pela regra de lá. */
  doClube: { dias: number; maximo: number } | null;
  forma: 'raspadinha' | 'roleta';
}

const DIAS_DOS_MAIS_VENDIDOS = 30;
const PRODUTOS_NA_LISTA = 12;

/** O que a tela mostrou deste brinde. Se o preço ou o nome mudar antes do toque, a marca é outra e nada sai (V141). */
export const marcaDoBrinde = (b: Pick<Brinde, 'chave' | 'nome' | 'valor' | 'valeDias'> | null): string =>
  b ? createHash('sha256').update([b.chave, b.nome, b.valor, b.valeDias].join('|')).digest('hex').slice(0, 16) : '';

export interface ParaOsBrindes {
  tenantId: string;
  lojaId: string | null;
  perfil: string;
  /** O limite por problema, em centavos. */
  caso: number;
  hoje: string;
}

export async function brindesDaLoja(ex: Executor, clube: ClubeService, o: ParaOsBrindes): Promise<OsBrindes> {
  const [premios, produtos, ultimo] = await Promise.all([premiosDoClube(clube, o), produtosQueCabem(ex, o), ultimoDado(ex, o)]);
  const todos = [...premios.lista, ...produtos.lista];
  // O que a loja costuma dar vem primeiro; sem nenhum, o prêmio do Clube, e depois o mais vendido.
  const costume = todos.findIndex((b) => b.chave === ultimo);
  if (costume > 0) todos.unshift(...todos.splice(costume, 1));
  return { lista: todos, passa: produtos.passa, doClube: premios.regra, forma: premios.forma };
}

async function premiosDoClube(clube: ClubeService, o: ParaOsBrindes): Promise<{ lista: Brinde[]; regra: OsBrindes['doClube']; forma: OsBrindes['forma'] }> {
  const config = await clube.config(o.tenantId);
  const gatilhos = await clube.gatilhos(o.tenantId);
  const g = gatilhos.reclamacao;
  if (!config.surpresaAtivo || !g.ativo || !podeMandarDesculpas(g.quem, o.perfil)) return { lista: [], regra: null, forma: config.surpresaForma };
  const lista = (await clube.premios(o.tenantId, config, gatilhos)).flatMap((p): Brinde[] => {
    const valor = g.premios.includes(p.id) ? valorDoPremio(p) : null;
    if (!valor || valor > o.caso) return [];
    return [{
      chave: `premio:${p.id}`, tipo: 'premio', id: p.id, nome: p.nome, valor, valeDias: p.validadeDias,
      premio: { id: p.id, nome: p.nome, tipo: p.tipo, valor: p.valor, teto: p.teto, minimo: p.minimo, validadeDias: p.validadeDias },
    }];
  });
  return { lista, regra: LIMITES_DA_RECLAMACAO[g.limite], forma: config.surpresaForma };
}

/** Os produtos sem variação que a loja vende agora, do mais vendido para o menos, até o limite por problema. */
async function produtosQueCabem(ex: Executor, o: ParaOsBrindes): Promise<{ lista: Brinde[]; passa: string | null }> {
  const { tenantId, lojaId } = o;
  const vendas = comandasQueContam({ tenantId, unidade: lojaId, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), somarDias(o.hoje, -(DIAS_DOS_MAIS_VENDIDOS - 1)), o.hoje) });
  const lidos = linhas(await ex.execute(sql`
    with vendidos as materialized (
      select ci.produto_id, sum(ci.quantidade) as qtd from (${vendas}) x join comanda_item ci on ci.comanda_id = x.comanda_id and ci.tenant_id = ${tenantId}::uuid
       where ci.produto_id is not null group by ci.produto_id)
    select p.id::text as id, p.nome, p.preco_venda::text as "precoVenda", p.preco_cardapio::text as "precoCardapio", p.preco_promocional::text as "precoPromocional", coalesce(v.qtd, 0)::float8 as qtd
      from produto p left join vendidos v on v.produto_id = p.id
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo and p.disponivel_cardapio and p.tipo <> 'variavel'
       and not exists (select 1 from produto_variacao pv where pv.tenant_id = p.tenant_id and pv.produto_id = p.id and pv.ativo and pv.deleted_at is null)
     order by qtd desc, p.nome collate "C", p.id limit 200`));
  if (!lidos.length) return { lista: [], passa: null };
  const [fora, bebidas] = await Promise.all([foraDoCardapio(ex, tenantId, lojaId), lerBebidas(ex, tenantId, { produtoIds: lidos.map((p) => p.id) })]);
  const aVenda = lidos
    .filter((p) => !fora.has(p.id) && bebidas.get(p.id)?.eh === 'nao')
    .map((p) => ({ id: String(p.id), nome: String(p.nome).trim(), valor: Math.round(precoAnunciadoNoCanal('cardapio', p).preco * 100), vendeu: Number(p.qtd) > 0 }))
    .filter((p) => p.valor > 0);
  const lista = aVenda
    .filter((p) => p.valor <= o.caso)
    .slice(0, PRODUTOS_NA_LISTA)
    .map((p): Brinde => ({ chave: `cupom:${p.id}`, tipo: 'cupom', id: p.id, nome: p.nome, valor: p.valor, valeDias: DIAS_DO_BRINDE, premio: null }));
  return { lista, passa: aVenda.find((p) => p.vendeu && p.valor > o.caso)?.nome ?? null };
}

/** O último brinde que esta loja deu, para sugerir o mesmo. */
async function ultimoDado(ex: Executor, o: ParaOsBrindes): Promise<string | null> {
  const [l] = linhas(await ex.execute(sql`
    select compensacao, premio_id::text as premio, produto_id::text as produto from avaliacao_desculpa
     where tenant_id = ${o.tenantId}::uuid and unidade_id is not distinct from ${o.lojaId}::uuid and situacao <> 'falhou' and compensacao <> 'nada' and (premio_id is not null or produto_id is not null)
     order by dada_em desc, id limit 1`));
  return l ? (l.compensacao === 'premio' ? `premio:${l.premio}` : `cupom:${l.produto}`) : null;
}
