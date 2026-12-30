import { sql } from 'drizzle-orm';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { conflito, inteiro, linhas, type Executor } from '../contas-a-pagar/contas.comum';
import type { DitoAoCaixa } from './base-do-caixa.service';
import { AJUSTE_DE_FABRICA, type AjusteDoCaixa } from './caixa.regras';
import type { SaldoDigitado } from './saldo-do-caixa';
import type { DataCombinada } from './saidas-do-caixa';

// As peças que os serviços do caixa dos próximos dias dividem: a chave, a vez de quem grava e o que a pessoa já disse. Quem está pedindo e as
// recusas são as de Contas a pagar (`contas.comum.ts`): o caixa mora no mesmo Financeiro.

export const TEXTOS_DO_CAIXA = {
  desligado: 'O caixa dos próximos dias ainda não está disponível nesta empresa.',
  ajustesMudaram: 'Os ajustes mudaram enquanto você olhava. Veja como estão agora e tente de novo.',
  mudou: 'O caixa mudou enquanto você olhava. Veja como ele está agora e tente de novo.',
} as const;

/** Toda porta confere antes de ler o corpo e o banco: desligado, nada é lido nem gravado. */
export function exigirCaixa(): void {
  if (!caixa90DiasLigado()) throw conflito(TEXTOS_DO_CAIXA.desligado, 'CAIXA_DESLIGADO');
}

/** Uma gravação do caixa por vez em cada empresa, até o fim da transação. Sempre a PRIMEIRA instrução dela. */
export async function pegarAVez(tx: Executor, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`caixa-90-dias:${tenantId}`}, 0))`);
}

// ─── O que a pessoa já disse ────────────────────────────────────────────────────────

/** `versao` 0: a empresa ainda não abriu o caixa, e valem os de fábrica. */
export type AjusteGuardado = { ajuste: AjusteDoCaixa; versao: number; registratoEm: string | null; protegeEm: string | null };

export async function lerAjuste(ex: Executor, tenantId: string): Promise<AjusteGuardado> {
  const [l] = linhas(
    await ex.execute(sql`
      select dias, avisar_antes as "avisarAntes", minimo_centavos as "minimoCentavos", so_se_faltar_centavos as "soSeFaltarCentavos", costume, perguntar_retirada as "perguntarRetirada",
             avisar_juro as "avisarJuro", lembrar_registrato as "lembrarRegistrato", registrato_em::text as "registratoEm", protege_em::text as "protegeEm", versao
        from caixa_dias_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  if (!l) return { ajuste: AJUSTE_DE_FABRICA, versao: 0, registratoEm: null, protegeEm: null };
  const { registratoEm, protegeEm, versao, ...a } = l;
  return {
    ajuste: { ...(a as AjusteDoCaixa), dias: Number(a.dias) as AjusteDoCaixa['dias'], avisarAntes: Number(a.avisarAntes) as AjusteDoCaixa['avisarAntes'], minimoCentavos: Number(a.minimoCentavos),
      soSeFaltarCentavos: Number(a.soSeFaltarCentavos) as AjusteDoCaixa['soSeFaltarCentavos'] },
    versao: Number(versao), registratoEm: registratoEm ?? null, protegeEm: protegeEm ?? null,
  };
}

/** O último saldo digitado. Se ele ainda vale, quem diz é `saldoDeHoje`: o extrato que chegou depois sempre vale mais. */
export async function lerDigitado(ex: Executor, tenantId: string): Promise<SaldoDigitado | null> {
  const [l] = linhas(
    await ex.execute(sql`select centavos, dia::text as dia, criado_em as quando, por_nome as quem from caixa_dias_saldo where tenant_id = ${tenantId}::uuid order by ordem desc limit 1`),
  );
  return l ? { centavos: Number(l.centavos), dia: l.dia, quando: new Date(l.quando), quem: String(l.quem ?? '') } : null;
}

/** As datas que a pessoa combinou e não desfez. A que já não muda nada sai da conta sozinha (`comAsCombinadas`). */
export async function lerCombinadas(ex: Executor, tenantId: string): Promise<DataCombinada[]> {
  const L = linhas(
    await ex.execute(sql`
      select id::text as id, chave, de_onde as "deOnde", de::text as de, para::text as para, centavos, total_centavos as "totalCentavos", nome, unidade_id::text as "lojaId", fornecedor_id::text as "fornecedorId"
        from caixa_dias_data where tenant_id = ${tenantId}::uuid and desfeita_em is null order by criado_em, id`),
  );
  return L.map((l) => ({ ...l, centavos: inteiro(l.centavos)!, totalCentavos: inteiro(l.totalCentavos)!, lojaId: l.lojaId ?? null, fornecedorId: l.fornecedorId ?? null }) as DataCombinada);
}

/** Tudo o que a conta precisa saber da pessoa, uma consulta depois da outra. */
export async function lerODito(ex: Executor, tenantId: string): Promise<DitoAoCaixa & { guardado: AjusteGuardado }> {
  const guardado = await lerAjuste(ex, tenantId);
  const digitado = await lerDigitado(ex, tenantId);
  return { ajuste: guardado.ajuste, digitado, combinadas: await lerCombinadas(ex, tenantId), guardado };
}
