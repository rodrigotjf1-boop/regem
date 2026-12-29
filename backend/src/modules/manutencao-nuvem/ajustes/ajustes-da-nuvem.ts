import { sql } from 'drizzle-orm';
import { emMs, type Executor, linhas, listaPg, versaoDe } from '../../manutencao/manutencao.comum';
import { LIMITE_DE_FABRICA, LIMITES_DA_CONTA, type LimiteDaConta } from '../consertos/conta-da-troca';
import { MINUTOS_FORA, MINUTOS_FORA_DE_FABRICA, type MinutosFora } from '../luz/queda.regras';

// OS AJUSTES DA MANUTENÇÃO QUE SÃO SÓ DA NUVEM (mig 641), um por loja. Os outros continuam em `manutencao_config`, que o servidor da loja também
// lê; a tela mostra os dois juntos. A loja que nunca mexeu tem os de fábrica: a pergunta da queda de luz nasce desligada.

/** "Quem manda o pedido de orçamento": `gerente` = ele e o presidente. */
export const QUEM_MANDA = ['gerente', 'presidente'] as const;
export type QuemManda = (typeof QUEM_MANDA)[number];
/** "Quantas empresas de cada vez". */
export const EMPRESAS_DE_CADA_VEZ = [1, 2, 3] as const;
export type EmpresasDeCadaVez = (typeof EMPRESAS_DE_CADA_VEZ)[number];

export interface AjustesDaNuvem {
  limitePct: LimiteDaConta;
  quemManda: QuemManda;
  quantasEmpresas: EmpresasDeCadaVez;
  perguntaQueda: boolean;
  foraMinutos: MinutosFora;
  /** "0" = a loja ainda não mexeu: valem os de fábrica. */
  versao: string;
  mudadoEm: number | null;
  mudadoPor: string | null;
}
export const DE_FABRICA: AjustesDaNuvem = {
  limitePct: LIMITE_DE_FABRICA,
  quemManda: 'gerente',
  quantasEmpresas: 3,
  perguntaQueda: false,
  foraMinutos: MINUTOS_FORA_DE_FABRICA,
  versao: '0',
  mudadoEm: null,
  mudadoPor: null,
};

const umDe = <T extends string | number>(opcoes: readonly T[], v: unknown, padrao: T): T => opcoes.find((o) => String(o) === String(v)) ?? padrao;

export async function lerAjustesDaNuvem(ex: Executor, tenantId: string, lojas: readonly string[], travar = false): Promise<Map<string, AjustesDaNuvem>> {
  const de = new Map(lojas.map((l) => [l, DE_FABRICA]));
  if (!lojas.length) return de;
  const lidos = linhas(
    await ex.execute(sql`
      select unidade_id::text as loja, limite_pct as "limitePct", quem_manda as "quemManda", quantas_empresas as "quantasEmpresas", pergunta_queda as "perguntaQueda",
             fora_minutos as "foraMinutos", ${versaoDe(sql`updated_at`)} as versao, ${emMs(sql`updated_at`)} as "mudadoEm", mudado_por_nome as "mudadoPor"
        from manutencao_ajuste
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[]) ${travar ? sql`for update` : sql``}`),
  );
  for (const l of lidos)
    de.set(String(l.loja), {
      limitePct: umDe(LIMITES_DA_CONTA, l.limitePct, DE_FABRICA.limitePct),
      quemManda: umDe(QUEM_MANDA, l.quemManda, DE_FABRICA.quemManda),
      quantasEmpresas: umDe(EMPRESAS_DE_CADA_VEZ, l.quantasEmpresas, DE_FABRICA.quantasEmpresas),
      perguntaQueda: l.perguntaQueda === true,
      foraMinutos: umDe(MINUTOS_FORA, l.foraMinutos, DE_FABRICA.foraMinutos),
      versao: String(l.versao),
      mudadoEm: l.mudadoEm === null ? null : Number(l.mudadoEm),
      mudadoPor: l.mudadoPor === null ? null : String(l.mudadoPor),
    });
  return de;
}
