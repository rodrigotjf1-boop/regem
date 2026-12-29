import { sql } from 'drizzle-orm';
import { opcoesDosForaDeVenda } from '../../common/fora-de-venda';
import { pedidoNoCanal } from '../../common/via-do-pedido';
import { type RelogioDaLoja, relogioDaLoja } from '../cozinha/cozinha-contas';
import { quandoDito } from '../cozinha/cozinha-textos';
import { sqlEsperaOPagamentoOnline } from '../delivery/deve-materializar';
import { emMs, instante, linhas, listaPg, type Executor, type LojaDaCozinha } from './alimentos.comum';
import { itemDito } from './caso-contas';
import { itensCrus, produtosDosItens } from './itens-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PEDIDOS QUE JÁ ESTÃO COM O PRATO (SA-13): tirar de venda não cancela nenhum. A tela mostra quais são e onde cada um está, e quem decide
// é a pessoa. Entra tudo o que ainda não terminou: o que chegou e ninguém aceitou, o que está na cozinha, o pronto, o que saiu para a rua, a
// mesa aberta e o agendado. O pedido que ainda espera o pagamento online não chegou à loja (V170): aparece quando o Pix cair.

export const SITUACOES_DO_PEDIDO = ['cozinha', 'novo', 'pronto', 'mesa', 'rua', 'agendado'] as const;
export type SituacaoDoPedido = (typeof SITUACOES_DO_PEDIDO)[number];
export const NOME_DA_SITUACAO_DO_PEDIDO: Record<SituacaoDoPedido, string> = {
  novo: 'Ainda não aceito',
  cozinha: 'Na cozinha',
  pronto: 'Pronto',
  rua: 'Saiu para entrega',
  mesa: 'Na mesa',
  agendado: 'Agendado',
};

export interface PedidoComOPrato {
  /** "Pedido 118 · iFood 6214", "Mesa 12", "Balcão, senha 45". */
  numero: string;
  /** Nula: o pedido chegou sem a loja. */
  loja: string | null;
  situacao: SituacaoDoPedido;
  situacaoDita: string;
  /** De quando é; no agendado, para quando é. */
  quando: string;
  leva: string[];
}

/** O que saiu para a rua, ou ficou aberto no balcão, há mais que isto já terminou, e ninguém deu baixa. */
const AINDA_NA_RUA_MS = 12 * 3_600_000;

export const numeroDito = (canal: string | null, displayId: string | null, numero: unknown): string =>
  [numero != null ? `Pedido ${numero}` : null, pedidoNoCanal(canal, displayId, numero as number | null)].filter(Boolean).join(' · ') || 'Pedido';

/**
 * Os pedidos em aberto, nestas lojas (e os que chegaram sem loja — V4), que levam um destes produtos: o próprio, o combo que o leva (quem
 * chama já passa os dois) e a opção escolhida que É ele. `lojas` são as que a trava pega.
 */
export async function pedidosComOPrato(ex: Executor, tenantId: string, lojas: readonly LojaDaCozinha[], produtos: readonly string[], agora: number): Promise<PedidoComOPrato[]> {
  if (!produtos.length) return [];
  const alvo = new Set(produtos);
  const opcoes = await opcoesDosForaDeVenda(ex, tenantId, alvo);
  const [L, P, O] = [listaPg(lojas.map((l) => l.id)), listaPg(produtos), listaPg([...opcoes])];
  const desde = instante(agora - AINDA_NA_RUA_MS);

  const aceitos = linhas(
    await ex.execute(sql`
      with abertos as (
        select pe.comanda_id, 'canal' as de, pe.numero, pe.canal, pe.display_id, null::text as lugar, pe.unidade_id, pe.criado_em, pe.agendamento,
               case pe.status when 'pronto' then 'pronto' when 'despachado' then 'rua' else 'cozinha' end as situacao
          from pedido_externo pe
         where pe.tenant_id = ${tenantId}::uuid and pe.deleted_at is null and pe.comanda_id is not null
           and (pe.unidade_id = any(${L}::uuid[]) or pe.unidade_id is null)
           and (pe.status in ('confirmado', 'pronto') or (pe.status = 'despachado' and coalesce(pe.despachado_em, pe.criado_em) > ${desde}))
        union all
        select c.id, 'mesa', null, null, null,
               -- A mesa que a loja já escreve "Mesa 12" não vira "Mesa Mesa 12".
               coalesce(regexp_replace('Mesa ' || nullif(btrim(coalesce(m.numero, c.mesa)), ''), '^Mesa mesa +', 'Mesa ', 'i'), 'Comanda ' || nullif(btrim(c.identificador), ''), 'Comanda aberta'),
               c.unidade_id, c.aberta_em, null, 'mesa'
          from comanda c left join mesa m on m.id = c.mesa_id and m.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.status = 'aberta' and (c.unidade_id = any(${L}::uuid[]) or c.unidade_id is null)
           and not exists (select 1 from pedido_externo x where x.tenant_id = c.tenant_id and x.comanda_id = c.id)
        union all
        select c.id, 'balcao', null, null, null, 'Balcão' || coalesce(', senha ' || coalesce(c.senha_prefixo, '') || c.senha::text, ''), c.unidade_id, c.aberta_em, null, 'balcao'
          from comanda c
         where c.tenant_id = ${tenantId}::uuid and c.status = 'fechada' and (c.unidade_id = any(${L}::uuid[]) or c.unidade_id is null)
           and c.id in (select pp.comanda_id from producao_pedido pp
                         where pp.tenant_id = ${tenantId}::uuid and pp.status in ('recebido', 'preparo', 'pronto') and pp.criado_em > ${desde})
           and not exists (select 1 from pedido_externo x where x.tenant_id = c.tenant_id and x.comanda_id = c.id)
      )
      select a.comanda_id::text as comanda, a.de, a.numero, a.canal, a.display_id, a.lugar, a.unidade_id::text as loja, a.situacao,
             ${emMs(sql`a.criado_em`)} as em, ${emMs(sql`a.agendamento`)} as para, ci.descricao as nome, ci.quantidade::float8 as quantidade,
             (select jsonb_agg(distinct pp.status)
                from producao_pedido_item pi join producao_pedido pp on pp.id = pi.pedido_id and pp.tenant_id = pi.tenant_id
               where pi.comanda_item_id = ci.id and pi.tenant_id = ci.tenant_id and pp.status <> 'cancelado') as cartoes
        from abertos a
        join comanda_item ci on ci.comanda_id = a.comanda_id and ci.tenant_id = ${tenantId}::uuid and ci.quantidade > 0
       where ci.produto_id = any(${P}::uuid[])
          or exists (select 1 from comanda_item_complemento cc
                      where cc.comanda_item_id = ci.id and cc.tenant_id = ci.tenant_id
                        and (cc.produto_ref_id = any(${P}::uuid[]) or cc.opcao_id = any(${O}::uuid[])))
       order by a.criado_em, a.comanda_id, ci.created_at, ci.id`),
  );
  const chegando = linhas(
    await ex.execute(sql`
      select pe.id::text as comanda, pe.numero, pe.canal, pe.display_id, pe.unidade_id::text as loja, ${emMs(sql`pe.criado_em`)} as em, ${emMs(sql`pe.agendamento`)} as para,
             pe.itens
        from pedido_externo pe
       where pe.tenant_id = ${tenantId}::uuid and pe.deleted_at is null and pe.status = 'novo' and pe.comanda_id is null
         and (pe.unidade_id = any(${L}::uuid[]) or pe.unidade_id is null) and not ${sqlEsperaOPagamentoOnline('pe')}`),
  );

  const daLoja = new Map(lojas.map((l) => [l.id, { nome: l.nome, relogio: relogioDaLoja(l.fuso) }]));
  const relogioDeFora = relogioDaLoja(lojas.length === 1 ? lojas[0].fuso : null);
  const pedidos = new Map<string, PedidoComOPrato & { em: number }>();
  const ponha = (x: any, numero: string, situacao: SituacaoDoPedido, leva: string) => {
    const existe = pedidos.get(x.comanda);
    if (existe) {
      // O mesmo pedido com dois itens: vale a situação do que falta mais.
      if (SITUACOES_DO_PEDIDO.indexOf(situacao) < SITUACOES_DO_PEDIDO.indexOf(existe.situacao)) Object.assign(existe, { situacao, situacaoDita: NOME_DA_SITUACAO_DO_PEDIDO[situacao] });
      existe.leva.push(leva);
      return;
    }
    const loja = x.loja ? daLoja.get(x.loja) : undefined;
    const relogio: RelogioDaLoja = loja?.relogio ?? relogioDeFora;
    const em = situacao === 'agendado' ? Number(x.para) : Number(x.em);
    const quando = quandoDito(em, agora, relogio);
    pedidos.set(x.comanda, {
      numero, loja: loja?.nome ?? null, situacao, situacaoDita: NOME_DA_SITUACAO_DO_PEDIDO[situacao], quando: situacao === 'agendado' ? `Para ${quando}` : quando, leva: [leva], em,
    });
  };
  /** O agendado para daqui a mais de uma hora ainda não começou. */
  const paraDepois = (x: any): boolean => x.para !== null && Number(x.para) - agora > 3_600_000;

  for (const x of aceitos) {
    const cartoes: string[] = x.cartoes ?? [];
    const naCozinha: SituacaoDoPedido | null = cartoes.some((c) => c === 'recebido' || c === 'preparo') ? 'cozinha' : cartoes.includes('pronto') ? 'pronto' : null;
    if (x.de === 'balcao' && !naCozinha) continue; // este item já foi entregue: o que falta no pedido é outro
    const situacao: SituacaoDoPedido = x.de === 'canal' ? (x.situacao === 'cozinha' && paraDepois(x) ? 'agendado' : x.situacao) : (naCozinha ?? 'mesa');
    ponha(x, x.de === 'canal' ? numeroDito(x.canal, x.display_id, x.numero) : x.lugar, situacao, itemDito({ nome: String(x.nome), quantidade: Number(x.quantidade) }));
  }

  const novos = chegando.map((x) => ({ x, itens: itensCrus(x.itens) }));
  const leva = novos.length ? await quemLeva(ex, tenantId, novos.flatMap((n) => n.itens), alvo, opcoes) : null;
  for (const { x, itens } of novos)
    for (const i of itens)
      if (leva?.(i)) ponha(x, numeroDito(x.canal, x.display_id, x.numero), paraDepois(x) ? 'agendado' : 'novo', itemDito({ nome: String(i.descricao ?? 'Item'), quantidade: Number(i.quantidade) || 1 }));

  return [...pedidos.values()]
    .sort((a, b) => SITUACOES_DO_PEDIDO.indexOf(a.situacao) - SITUACOES_DO_PEDIDO.indexOf(b.situacao) || a.em - b.em || (a.numero < b.numero ? -1 : 1))
    .map(({ em: _em, ...p }) => p);
}

/** Quais itens de um pedido que ainda não virou venda levam um destes produtos: o próprio, um adicional dele ou a opção escolhida que É ele. */
async function quemLeva(ex: Executor, tenantId: string, itens: readonly any[], alvo: ReadonlySet<string>, opcoes: ReadonlySet<string>): Promise<(item: any) => boolean> {
  const produtosDe = await produtosDosItens(ex, tenantId, itens);
  return (i) => produtosDe(i).some((p) => alvo.has(p)) || (Array.isArray(i.opcaoIds) && i.opcaoIds.some((o: unknown) => typeof o === 'string' && opcoes.has(o)));
}
