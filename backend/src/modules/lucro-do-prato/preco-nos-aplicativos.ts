import { sql, type SQL } from 'drizzle-orm';
import { envioDa99ParaTela } from '../integracoes/food99/food99-envios';
import { envioParaTela } from '../orzuni/envios-do-alvo';
import { linhas, uuids, type Executor } from './lucro.comum';

// O QUE CADA APLICATIVO FEZ COM O PREÇO NOVO (LP-6). O preço vai ao iFood e à 99 pelas filas de sempre (`orzuni_envio`, `food99_envio`), uma
// linha por loja: aqui só se lê o que elas dizem. Um aplicativo que recusa aparece com o motivo, e os outros valem.

export type Aplicativo = 'ifood' | '99food';
/** `indo`: na fila. `foi`: o aplicativo já tem este preço. `nao_foi`: ele recusou, ou não deu para mandar. */
export type ComoFoi = 'indo' | 'foi' | 'nao_foi';
export type NaLoja = { loja: string | null; como: ComoFoi; frase: string | null };
export type NoAplicativo = {
  /** `so_no_regem`: nada foi mandado. `mudou_depois`: o preço de agora já é outro, e o que o aplicativo diz é dele. */
  como: ComoFoi | 'so_no_regem' | 'mudou_depois';
  frase: string | null;
  lojas: NaLoja[];
};

const APP: Record<Aplicativo, { o: string; no: string }> = { ifood: { o: 'O iFood', no: 'no iFood' }, '99food': { o: 'A 99', no: 'na 99' } };

/** A situação de um envio, com a frase do motivo quando não deu. */
export function comoFoiNaLoja(app: Aplicativo, e: { loja: string | null; situacao: string; frase: string | null }): NaLoja {
  const { o, no } = APP[app];
  const foi = (como: ComoFoi, frase: string | null): NaLoja => ({ loja: e.loja, como, frase });
  if (e.situacao === 'na_fila' || e.situacao === 'enviando') return foi('indo', e.frase);
  if (e.situacao === 'aplicado' || e.situacao === 'sem_mudanca') return foi('foi', null);
  if (e.situacao === 'nao_encontrado') return foi('nao_foi', e.frase ?? `${o} não tem um item com o código deste produto.`);
  if (e.situacao === 'parcial') return foi('nao_foi', e.frase ?? `O preço mudou só em parte ${no}. Confira no aplicativo.`);
  return foi('nao_foi', e.frase ?? `${o} não aceitou o preço.`);
}

/** O que dizer de um preço num aplicativo, com as lojas em que ele foi mandado. */
export function resultadoNoAplicativo(app: Aplicativo, p: { mudouDepois: boolean; marcado: boolean; temCodigo: boolean }, lojas: readonly NaLoja[]): NoAplicativo {
  const { o, no } = APP[app];
  if (p.mudouDepois) return { como: 'mudou_depois', frase: 'O preço mudou de novo depois.', lojas: [] };
  if (!lojas.length) {
    const porque = !p.marcado ? `O produto não está marcado ${no}` : !p.temCodigo ? 'O produto está sem o código PDV' : `${o} não está ${app === '99food' ? 'ligada' : 'ligado'} a nenhuma loja daqui`;
    return { como: 'so_no_regem', frase: `${porque}: o preço fica só no Regem.`, lojas: [] };
  }
  const como = (['nao_foi', 'indo', 'foi'] as const).find((c) => lojas.some((l) => l.como === c))!;
  return { como, frase: lojas.find((l) => l.como === como && l.frase)?.frase ?? null, lojas: [...lojas] };
}

const daFila: Record<Aplicativo, (tenantId: string, ids: readonly string[], desde: SQL) => SQL> = {
  ifood: (tenantId, ids, desde) => sql`
    select e.ref_id::text as produto, e.unidade_id, u.nome as loja, e.tipo, e.situacao, e.resultado, e.resposta, e.tentativas, coalesce(e.enviado_em, e.marcado_em) as quando
      from orzuni_envio e left join unidade u on u.id = e.unidade_id and u.tenant_id = e.tenant_id
     where e.tenant_id = ${tenantId}::uuid and e.ref_id in (${uuids(ids)}) and e.tipo = 'preco_item' and e.marcado_em >= ${desde}
     order by u.nome nulls last, e.id`,
  '99food': (tenantId, ids, desde) => sql`
    select e.ref_id::text as produto, e.integracao_id, coalesce(u.nome, nullif(i.config->>'shopName', '')) as loja, e.tipo, e.situacao, e.resultado, e.resposta, e.tentativas,
           coalesce(e.enviado_em, e.marcado_em) as quando
      from food99_envio e
      join integracao i on i.id = e.integracao_id and i.tenant_id = e.tenant_id
      left join unidade u on u.id = i.unidade_id and u.tenant_id = e.tenant_id
     where e.tenant_id = ${tenantId}::uuid and e.ref_id in (${uuids(ids)}) and e.tipo = 'preco_item' and e.marcado_em >= ${desde}
     order by 3 nulls last, e.id`,
};

/** O último envio do preço de cada produto a um aplicativo, marcado de `desde` em diante. Uma consulta para todos. */
export async function lerEnvios(ex: Executor, tenantId: string, app: Aplicativo, produtoIds: readonly string[], desde: SQL): Promise<Map<string, NaLoja[]>> {
  const de = new Map<string, NaLoja[]>();
  if (!produtoIds.length) return de;
  const naTela = app === 'ifood' ? envioParaTela : envioDa99ParaTela;
  for (const l of linhas(await ex.execute(daFila[app](tenantId, [...new Set(produtoIds)], desde))))
    de.set(l.produto, [...(de.get(l.produto) ?? []), comoFoiNaLoja(app, naTela(l))]);
  return de;
}
