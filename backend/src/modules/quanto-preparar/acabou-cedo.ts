import { sql } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { sqlTrava } from '../../common/fora-de-venda';
import type { DrizzleDB } from '../../db/drizzle.module';
import { instanteNaLoja } from '../compras-prontas/compras-prontas.comum';
import { carregarFichas } from '../fichas/fichas-carga';
import { lerCadastro, lerCombos } from '../lucro-do-prato/custos-dos-pratos';
import { VIRADA_DO_DIA } from '../mister/mister-analises';
import type { AcabouSozinho } from './preparo.banco';
import { linhas, type Loja } from './preparo.comum';
import { lerItens, lerSaidas, lerSaldos, posicaoNoDia } from './preparo.leitura';
import { horaDe } from './quanto-fazer';
import { porPratoVendido, usadosComoReceita, type ItemPreparado } from './receita-do-preparo';

// O QUE ACABOU HOJE, sem ninguém contar (QP-3). O dia em que o hambúrguer acabou às 21h não ensina que a loja precisava de menos. Só vale o que
// está registrado: o produto que o estoque pausou hoje, com o item dele zerado; e, na empresa de uma loja só, o produto que É o item e que
// alguém pausou à mão (a pausa à mão é da empresa inteira, e com mais lojas não se sabe em qual acabou). O resto, uma pessoa conta.

export type Pausado = { produto: string; hora: string };
export type OQueSeSabe = {
  itens: readonly (ItemPreparado & { pelaReceita: boolean })[];
  saldos: ReadonlyMap<string, number>;
  saiuHoje: ReadonlyMap<string, number>;
  porEstoque: readonly Pausado[];
  aMao: readonly Pausado[];
  /** O produto leva o item; e o produto é o próprio item, vendido como está. */
  leva: (item: ItemPreparado, produto: string) => boolean;
  ehOItem: (item: ItemPreparado, produto: string) => boolean;
};

const maisCedo = (l: readonly Pausado[]): string | null => l.reduce<string | null>((m, p) => (m === null || posicaoNoDia(p.hora) < posicaoNoDia(m) ? p.hora : m), null);

/** Função pura. O item que voltou a ter some daqui: quem grava tira a anotação dele. */
export function acabaramHoje(s: OQueSeSabe): AcabouSozinho[] {
  return s.itens.flatMap((i): AcabouSozinho[] => {
    const [saldo, saiu] = [s.saldos.get(i.itemId), s.saiuHoje.get(i.itemId) ?? 0];
    // Zerado, e já teve hoje. O que nunca teve entrada lançada só desce, e não diz que acabou.
    const zerou = !i.pelaReceita && saldo !== undefined && saldo <= 0 && saldo + saiu > 0;
    const noEstoque = zerou ? maisCedo(s.porEstoque.filter((p) => s.leva(i, p.produto))) : null;
    if (noEstoque) return [{ item: i.itemId, hora: noEstoque, origem: 'estoque' }];
    const naMao = maisCedo(s.aMao.filter((p) => s.ehOItem(i, p.produto)));
    return naMao ? [{ item: i.itemId, hora: naMao, origem: 'pausa' }] : [];
  });
}

/** O produto que o estoque pausou nesta loja desde as 6h e segue pausado. O tirado de venda por segurança não é falta. */
async function lerPausados(db: DrizzleDB, tenantId: string, loja: Loja, desde: string): Promise<Pausado[]> {
  return linhas(
    await db.execute(sql`
      select pe.produto_id::text as produto, to_char(pe.updated_at at time zone ${fusoValido(loja.fuso)}::text, 'HH24:MI') as hora
        from produto_pausa_estoque pe
       where pe.tenant_id = ${tenantId}::uuid and pe.unidade_id = ${loja.id}::uuid and pe.pausado and pe.deleted_at is null and pe.updated_at >= ${desde}::timestamptz and not ${sqlTrava('pe')}`),
  );
}
/** O que alguém pausou à mão desde as 6h, no balcão e no cardápio digital, e não religou. */
async function lerPausadosAMao(db: DrizzleDB, tenantId: string, loja: Loja, desde: string): Promise<Pausado[]> {
  if (!loja.sozinha) return [];
  const lidos = linhas(
    await db.execute(sql`
      select distinct on (a.entidade_id) a.entidade_id::text as produto, a.acao, to_char(a.created_at at time zone ${fusoValido(loja.fuso)}::text, 'HH24:MI') as hora
        from audit_log a
       where a.tenant_id = ${tenantId}::uuid and a.created_at >= ${desde}::timestamptz and a.tipo = 'cadastro' and a.acao in ('pausou_produto_no_canal', 'reativou_produto_no_canal')
         and a.detalhe->>'canal' = 'regem' and a.entidade_id is not null
       order by a.entidade_id, a.created_at desc, a.id desc`),
  );
  return lidos.filter((l) => l.acao === 'pausou_produto_no_canal').map(({ produto, hora }) => ({ produto, hora }));
}

export async function lerOQueAcabou(db: DrizzleDB, tenantId: string, loja: Loja, hoje: string): Promise<AcabouSozinho[]> {
  const desde = instanteNaLoja(hoje, horaDe(VIRADA_DO_DIA * 60), loja.fuso).toISOString();
  const [porEstoque, aMao] = [await lerPausados(db, tenantId, loja, desde), await lerPausadosAMao(db, tenantId, loja, desde)];
  if (!porEstoque.length && !aMao.length) return [];
  const [lidos, fichas, cadastro, combos] = [await lerItens(db, tenantId, loja), await carregarFichas(db, tenantId, loja.id), await lerCadastro(db, tenantId), await lerCombos(db, tenantId)];
  const preparados = lidos.map((i): ItemPreparado => ({ itemId: i.id, fichaId: i.fichaId }));
  const pelaReceita = usadosComoReceita(fichas, preparados, cadastro);
  const doEstoque = preparados.filter((i) => !pelaReceita.has(i.itemId)).map((i) => i.itemId);
  const saiuHoje = new Map<string, number>();
  for (const [item, dias] of await lerSaidas(db, tenantId, loja, doEstoque, hoje, hoje)) saiuHoje.set(item, dias.get(hoje) ?? 0);
  const contas = new Map(preparados.map((i) => [i.itemId, porPratoVendido(fichas, i, cadastro, combos)]));
  return acabaramHoje({
    itens: preparados.map((i) => ({ ...i, pelaReceita: pelaReceita.has(i.itemId) })), saldos: await lerSaldos(db, tenantId, loja, doEstoque, hoje), saiuHoje, porEstoque, aMao,
    leva: (i, produtoId) => (['balcao', 'delivery'] as const).some((como) => contas.get(i.itemId)!({ produtoId, variacaoId: null, como }) > 0),
    ehOItem: (i, produtoId) => cadastro.some((l) => l.produtoId === produtoId && !l.combo && (l.itemId === i.itemId || l.fichaId === i.fichaId)),
  });
}
