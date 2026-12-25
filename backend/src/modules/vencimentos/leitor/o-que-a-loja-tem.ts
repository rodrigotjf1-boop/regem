import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { contarLojas, sqlCustoDaLoja, sqlLojasDoItem, sqlSaldoDaLoja } from '../../../common/custo-loja';
import { noFuso, noPeriodoDeDias } from '../../../common/fuso-sql';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { vendasQueContam } from '../../../common/vendas-que-contam';
import { diasEntre, somarMeses } from '../../vencimento-regras/vencimento-regras';
import { MESES_DA_BASE, baseDoConsumo, type BaseDoConsumo } from './consumo';
import type { ConsumoDoMes } from './contas';
import { familiaDoTipo, type TipoDeConsumo } from './leitor.regras';
import type { OQueALojaTem } from './para-conferir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD1) — O QUE A LOJA JÁ TEM NO REGEM sobre o assunto do papel, para "Para conferir": a conta de todo mês
// do aluguel, quanto vale o estoque (o seguro) e o consumo normal da loja com a venda dos dois períodos (a conta de luz, água e
// gás). Só leitura, e só o que o papel pede. O dado que não existe, ou que não dá para comparar com segurança, volta
// `null` — a linha não aparece, em vez de aparecer errada.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

/**
 * O valor da conta de todo mês do aluguel desta loja. Mais de um valor aberto (o da loja e o de uma máquina, o antigo e o
 * reajustado) não diz qual comparar: `null`.
 */
export async function contaDoAluguel(db: any, tenantId: string, unidadeId: string): Promise<number | null> {
  const lidas = linhas(
    await db.execute(sql`
      select distinct t.valor::float8 as valor
        from titulo_financeiro t
       where t.tenant_id = ${tenantId}::uuid and (t.unidade_id = ${unidadeId}::uuid or t.unidade_id is null)
         and t.tipo = 'pagar' and t.status = 'aberto' and t.recorrencia = 'mensal' and t.valor > 0
         and (lower(coalesce(t.categoria, '')) like '%aluguel%' or lower(t.descricao) like '%aluguel%')
       limit 2`),
  );
  return lidas.length === 1 ? Number(lidas[0].valor) : null;
}

/** Quanto vale o estoque da loja agora: a mesma conta de Estoque (saldo × custo médio de cada loja, mig 257). */
export async function valorDoEstoque(db: any, tenantId: string, unidadeId: string): Promise<number | null> {
  // Na empresa de uma loja só, o movimento sem loja também é dela.
  const atual = (await contarLojas(db, tenantId)) > 1 ? unidadeId : null;
  const [r] = linhas(
    await db.execute(sql`
      select coalesce(sum(mv.saldo * ${sqlCustoDaLoja}), 0)::float8 as v
        from item_estoque i
        ${sqlLojasDoItem(atual)}
        ${sqlSaldoDaLoja(tenantId, atual)}
       where i.tenant_id = ${tenantId} and i.deleted_at is null ${sqlUnidadeOuRede('i.unidade_id', atual)}`),
  );
  const v = Math.round(Number(r?.v ?? 0) * 100) / 100;
  return v > 0 ? v : null;
}

/** As colunas do consumo guardado, como a conta e o histórico leem. */
export const COLUNAS_DO_CONSUMO = sql.raw(`c.tipo, c.mes::text as mes, c.dias, c.leitura_de::text as de, c.leitura_ate::text as ate,
  c.consumo::float8 as consumo, c.medida, c.valor::float8 as valor`);
export const linhaDoConsumo = (l: any): ConsumoDoMes => ({
  tipo: l.tipo as TipoDeConsumo,
  mes: String(l.mes),
  dias: Number(l.dias),
  de: l.de ?? null,
  ate: l.ate ?? null,
  consumo: Number(l.consumo),
  medida: String(l.medida),
  valor: l.valor === null || l.valor === undefined ? null : Number(l.valor),
});

/**
 * O consumo segue o papel de onde saiu: a conta marcada "Só presidente e C&O" não aparece ao gerente nem pelo número. `quemVe`
 * é o `sqlQuemVe` da pessoa (alias `p`); o consumo que ficou sem o papel (saiu na retenção) é da loja.
 */
export const soDoPapelQueVe = (quemVe: SQL) =>
  sql`and (c.papel_id is null or exists (select 1 from vencimento_papel p where p.id = c.papel_id and p.tenant_id = c.tenant_id ${quemVe}))`;

/** O normal desta conta: o mesmo mês do ano passado ou a média dos meses anteriores (`baseDoConsumo`). */
export async function normalDaLoja(db: any, tenantId: string, unidadeId: string, c: ConsumoDoMes, quemVe: SQL): Promise<BaseDoConsumo | null> {
  const guardados = linhas(
    await db.execute(sql`
      select ${COLUNAS_DO_CONSUMO} from vencimento_consumo c
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${unidadeId}::uuid and c.tipo = ${c.tipo}
         and c.mes >= ${somarMeses(c.mes, -MESES_DA_BASE)}::date and c.mes < ${c.mes}::date ${soDoPapelQueVe(quemVe)}`),
  );
  return baseDoConsumo(c, guardados.map(linhaDoConsumo));
}

/** Os dias medidos, do primeiro até a véspera da leitura seguinte; sem eles no papel, o mês de referência inteiro. */
function diasMedidos(c: Pick<ConsumoDoMes, 'mes' | 'de' | 'ate'>): { de: string; ate: string; dias: number } {
  const [de, ate] = c.de && c.ate && c.de < c.ate ? [c.de, c.ate] : [c.mes, somarMeses(c.mes, 1)];
  return { de, ate: somarDias(ate, -1), dias: diasEntre(de, ate) };
}

/** Metade dos dias a mais num dos períodos já não é comparação: a loja começou no Regem, ou ficou fechada. */
const DIAS_COM_VENDA_PARECIDOS = 0.7;

/**
 * Quanto por cento a venda por dia mudou entre os dias medidos das duas contas. `null` sem venda num deles, ou quando os dias
 * com venda são muito diferentes.
 */
export async function mudancaDaVenda(db: any, tenantId: string, unidadeId: string, agora: ConsumoDoMes, antes: ConsumoDoMes): Promise<number | null> {
  const ler = async (c: ConsumoDoMes): Promise<{ porDia: number; comVenda: number }> => {
    const p = diasMedidos(c);
    const [l] = linhas(
      await db.execute(sql`
        select coalesce(sum(v.fat), 0)::float8 as fat, count(distinct ${noFuso('v.quando')}::date)::int as dias
          from (${vendasQueContam({ tenantId, unidade: unidadeId, periodo: (col) => noPeriodoDeDias(sql.raw(col), p.de, p.ate) })}) v`),
    );
    return { porDia: Number(l?.fat ?? 0) / p.dias, comVenda: Number(l?.dias ?? 0) / p.dias };
  };
  const [a, b] = await Promise.all([ler(agora), ler(antes)]);
  if (!(a.porDia > 0) || !(b.porDia > 0)) return null;
  if (Math.min(a.comVenda, b.comVenda) / Math.max(a.comVenda, b.comVenda) < DIAS_COM_VENDA_PARECIDOS) return null;
  return Math.round((a.porDia / b.porDia - 1) * 100);
}

export interface AssuntoDoPapel {
  tenantId: string;
  unidadeId: string;
  tipo: string;
  /** O consumo desta conta (`consumoDaConta`). */
  consumo: ConsumoDoMes | null;
  /** A pessoa vê valores em reais? Sem isso, nada do que sai daqui em dinheiro (nem a venda) é lido. */
  verValores: boolean;
  /** O ajuste "Consumo fora do normal". */
  acimaDe: number | null;
  /** A régua de quem vê cada papel, da pessoa que pergunta (`sqlQuemVe`). */
  quemVe: SQL;
}

/** O que a loja tem sobre este papel: só as consultas que a família dele usa. */
export async function oQueALojaTem(db: any, a: AssuntoDoPapel): Promise<Pick<OQueALojaTem, 'contaDoAluguel' | 'valorDoEstoque' | 'consumo'>> {
  switch (familiaDoTipo(a.tipo)) {
    case 'aluguel':
      return a.verValores ? { contaDoAluguel: await contaDoAluguel(db, a.tenantId, a.unidadeId) } : {};
    case 'seguro':
      return a.verValores ? { valorDoEstoque: await valorDoEstoque(db, a.tenantId, a.unidadeId) } : {};
    case 'conta': {
      if (!a.consumo) return {};
      const antes = await normalDaLoja(db, a.tenantId, a.unidadeId, a.consumo, a.quemVe);
      const venda = antes && a.verValores ? await mudancaDaVenda(db, a.tenantId, a.unidadeId, a.consumo, antes) : null;
      return { consumo: { agora: a.consumo, antes, venda, acimaDe: a.acimaDe } };
    }
    default:
      return {};
  }
}
