import { sql, type SQL } from 'drizzle-orm';
import { paraCentavos } from '../../../util/dinheiro';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import { COLUNAS_DO_CONSUMO, linhaDoConsumo, soDoPapelQueVe } from '../../vencimentos/leitor/o-que-a-loja-tem';
import { linhas, listaPg, type Executor } from '../lucro.comum';
import type { AparelhoQueimado, ContaLida } from './tela-do-consumo';

// O QUE CADA CONTA DE CONSUMO DISSE (LP4). O consumo, os dias e o valor são os que o leitor de documentos guardou (mig 617); a bandeira é o campo
// que ele leu da conta de luz; a iluminação da rua é a que a pessoa copiou da conta (mig 659). Só leitura. Conta que ninguém guardou não aparece
// aqui: ela não vale zero.

/** A conta mais nova pode ter uns meses, e a de comparar é a do ano anterior a ela. */
const MESES_PARA_TRAS = 15;

/** A bandeira, como o leitor guardou: a cor e o valor em reais. A verde não custa nada, e a conta nem sempre escreve o zero. */
function bandeira(partes: { cor?: unknown; valor?: unknown } | null): { cor: string | null; centavos: number | null } {
  const cor = typeof partes?.cor === 'string' && partes.cor ? partes.cor : null;
  const v = partes?.valor;
  const centavos = v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : paraCentavos(Number(v));
  return { cor, centavos: centavos ?? (cor === 'verde' ? 0 : null) };
}

/**
 * As contas lidas destas lojas, da mais nova à mais antiga. `quemVe` é a régua dos papéis da pessoa (`sqlQuemVe`): a conta marcada "só presidente"
 * não aparece ao gerente nem pelo número. Quem lê sem pessoa passa `sql```.
 */
export async function lerContas(ex: Executor, tenantId: string, lojas: readonly string[], hoje: string, quemVe: SQL, tipo?: 'luz' | 'agua' | 'gas'): Promise<ContaLida[]> {
  if (!lojas.length) return [];
  const desde = somarMeses(`${hoje.slice(0, 7)}-01`, -MESES_PARA_TRAS);
  const r = await ex.execute(sql`
    select c.unidade_id::text as loja, ${COLUNAS_DO_CONSUMO}, c.papel_id::text as papel, i.centavos as iluminacao,
           (select jsonb_path_query_first(f.campos, '$[*] ? (@.chave == "band").partes') from vencimento_ficha f where f.papel_id = c.papel_id and f.tenant_id = c.tenant_id) as band
      from vencimento_consumo c
      left join lucro_iluminacao i on c.tipo = 'luz' and i.unidade_id = c.unidade_id and i.mes = c.mes and i.tenant_id = c.tenant_id
     where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojas)}::uuid[]) and c.mes >= ${desde}::date and c.dias > 0
       ${tipo ? sql`and c.tipo = ${tipo}` : sql``} ${soDoPapelQueVe(quemVe)}
     order by c.unidade_id, c.tipo, c.mes desc`);
  return linhas(r).map((l) => {
    const c = linhaDoConsumo(l);
    const b = c.tipo === 'luz' ? bandeira(l.band ?? null) : { cor: null, centavos: null };
    return {
      unidadeId: String(l.loja), tipo: c.tipo, mes: c.mes, dias: c.dias, de: c.de, ate: c.ate, consumo: c.consumo, medida: c.medida, centavos: c.valor === null ? null : paraCentavos(c.valor),
      bandeiraCentavos: b.centavos, bandeiraCor: b.cor, iluminacaoCentavos: l.iluminacao === null || l.iluminacao === undefined ? null : Number(l.iluminacao), papelId: l.papel ?? null,
    };
  });
}

/** Os aparelhos que pararam depois de uma falta de luz e ainda têm o pedido à distribuidora correndo (Manutenção, mig 641). */
export async function lerAparelhosQueimados(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Omit<AparelhoQueimado, 'loja'>[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select c.id::text as id, c.unidade_id::text as loja, a.nome
        from caso_de_luz c
        join aparelho a on a.id = c.aparelho_id and a.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojas)}::uuid[])
         and not exists (select 1 from caso_de_luz_passo p
                          where p.caso_id = c.id and p.tipo in ('fim', 'pago') and not exists (select 1 from caso_de_luz_passo d where d.desfaz_id = p.id))
       order by c.criado_em desc, c.id`),
  ).map((l) => ({ casoId: String(l.id), unidadeId: String(l.loja), aparelho: String(l.nome) }));
}
