import { sql } from 'drizzle-orm';
import { dataNoFuso, dataNoFusoDaLoja, hojeISO, somarDias } from '../../common/data';
import type { ContaAgora } from './conta-agora';
import { linhas, listaPg, type Executor } from './contas.comum';
import { acharNoExtrato, EXTRATO_ANTES, EXTRATO_DEPOIS, type ContaParaOExtrato, type LinhaDoExtrato } from './contas.regras';

// O PAGAMENTO NO EXTRATO (CB-5) — lê as saídas de Financeiro › Banco e repasses que podem ser o pagamento de cada conta. Só LÊ: a
// linha do banco não muda, e a baixa só acontece quando o presidente toca nela (`baixaPeloExtrato`). A linha que já fechou uma conta
// não serve a outra; a que o banco trocou ou excluiu (`retificado_em`) não conta.

/** O dia de hoje no fuso gravado da loja; sem loja, o da operação. */
export async function hojeNaLoja(ex: Executor, tenantId: string, lojaId: string | null): Promise<string> {
  if (!lojaId) return hojeISO();
  const [l] = linhas(await ex.execute(sql`select timezone from unidade where id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid`));
  return dataNoFusoDaLoja(new Date(), l?.timezone ?? null);
}

/** Em que dias o pagamento desta conta é procurado: um pouco antes de ela chegar, até uns dias depois do "Já paguei". */
export function janelaDoPagamento(c: { id: string; lojaId: string | null; centavos: number; chegouEm: string | null; jaPagueiEm: string | null; vencimento: string | null; nomes: readonly (string | null)[] }, hoje: string): ContaParaOExtrato {
  const dia = (v: string | null) => (v ? dataNoFuso(new Date(v)) : null);
  const pagueiEm = dia(c.jaPagueiEm);
  return {
    id: c.id,
    lojaId: c.lojaId,
    centavos: c.centavos,
    de: somarDias(dia(c.chegouEm) ?? hoje, -EXTRATO_ANTES),
    ate: somarDias(pagueiEm ?? hoje, EXTRATO_DEPOIS),
    perto: pagueiEm ?? c.vencimento ?? hoje,
    nomes: c.nomes,
  };
}

/** A mesma janela na gaveta e na baixa: o que falta pagar, de quando a conta chegou (o papel ou a mercadoria, o que veio antes). */
export function janelaDaConta(c: ContaAgora, hoje: string): ContaParaOExtrato {
  return janelaDoPagamento({
    id: c.id, lojaId: c.lojaId, centavos: c.saldoCentavos ?? 0, chegouEm: [c.mandada.em, c.tituloEm].filter((v): v is string => !!v).sort()[0] ?? null,
    jaPagueiEm: c.esperando?.em ?? null, vencimento: c.vencimento, nomes: [c.quem, c.recebeNome, c.fornecedor],
  }, hoje);
}

/**
 * A linha do extrato que pode ser o pagamento de cada conta. `linhaId` = só esta linha: a baixa confere de novo a que a pessoa viu. A
 * linha que a pessoa já disse que não é desta conta ("Não é este") não volta a ser oferecida; a que ela escolheu agora vale.
 */
export async function procurarNoExtrato(ex: Executor, tenantId: string, contas: readonly ContaParaOExtrato[], linhaId: string | null = null): Promise<Map<string, LinhaDoExtrato>> {
  const procuram = contas.filter((c) => c.lojaId && c.centavos > 0);
  if (!procuram.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select l.id::text as id, l.unidade_id::text as "lojaId", -l.valor_centavos as centavos, to_char(l.data, 'YYYY-MM-DD') as data, l.descricao
        from banco_lancamento l
       where l.tenant_id = ${tenantId}::uuid and l.unidade_id = any(${listaPg([...new Set(procuram.map((c) => c.lojaId as string))])}::uuid[])
         and l.data between ${procuram.map((c) => c.de).sort()[0]}::date and ${procuram.map((c) => c.ate).sort().at(-1)}::date
         and -l.valor_centavos = any(${listaPg([...new Set(procuram.map((c) => String(c.centavos)))])}::bigint[])
         and l.retificado_em is null and l.situacao in ('so_no_banco', 'a_conferir') ${linhaId ? sql`and l.id = ${linhaId}::uuid` : sql``}
         and not exists (select 1 from conta_pagar_baixa b where b.tenant_id = l.tenant_id and b.banco_lancamento_id = l.id and b.situacao = 'feita')
       order by l.data, l.id`),
  );
  if (!lidas.length) return new Map();
  const naoSao = linhaId ? new Map<string, string[]>() : await linhasRecusadas(ex, tenantId, procuram.map((c) => c.id));
  return acharNoExtrato(
    procuram.map((c) => (naoSao.has(c.id) ? { ...c, naoSao: naoSao.get(c.id) } : c)),
    lidas.map((l) => ({ id: String(l.id), lojaId: l.lojaId ?? null, centavos: Number(l.centavos), data: String(l.data), descricao: String(l.descricao ?? '') })),
  );
}

/** As linhas do banco que alguém já disse que não são o pagamento de cada conta. O que foi dito fica no que aconteceu com ela. */
async function linhasRecusadas(ex: Executor, tenantId: string, contas: readonly string[]): Promise<Map<string, string[]>> {
  const lidas = linhas(
    await ex.execute(sql`
      select e.conta_id::text as conta, array_agg(distinct e.detalhe->>'linhaId') as recusadas
        from conta_pagar_evento e
       where e.tenant_id = ${tenantId}::uuid and e.conta_id = any(${listaPg(contas)}::uuid[]) and e.acao = 'nao_e_este' and e.detalhe->>'linhaId' is not null
       group by e.conta_id`),
  );
  return new Map(lidas.map((l) => [String(l.conta), (l.recusadas ?? []) as string[]]));
}

/** Até que dia o extrato de cada loja foi importado. A loja que não está no mapa ainda não tem extrato. */
export async function extratosDasLojas(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Map<string, string>> {
  if (!lojas.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select unidade_id::text as loja, to_char(max(periodo_ate), 'YYYY-MM-DD') as ate
        from banco_importacao
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[]) and periodo_ate is not null
       group by unidade_id`),
  );
  return new Map(lidas.map((l) => [String(l.loja), String(l.ate)]));
}

/** Até que dia o extrato da loja foi importado. `null` = ainda não há extrato. */
export async function extratoAte(ex: Executor, tenantId: string, lojaId: string | null): Promise<string | null> {
  return lojaId ? ((await extratosDasLojas(ex, tenantId, [lojaId])).get(lojaId) ?? null) : null;
}
