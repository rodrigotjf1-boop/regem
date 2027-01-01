import { sql } from 'drizzle-orm';
import { divisorDaHora } from './regras-escala';
import { salarioMinimoNaData } from './salario-minimo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PISO DA FUNÇÃO NUMA DATA (frente 3 da contratação; o mapa §4 da frente 2, que o "Contratar" já usa). O maior piso VIGENTE
// na data (da loja ou da empresa toda — V4), com a fonte dele (a convenção coletiva, o piso normal…). A hora mínima de um
// contrato é o maior entre o piso e o salário mínimo, pelo divisor da data (÷210 desde 16/12/2026 — `divisorDaHora`).
// O salário mínimo é o da data (`salario-minimo.ts`); os pisos de 2027 ficam a confirmar com a contabilidade (protótipo A:315).

const centavosDoBanco = (v: unknown): number | null => (v === null || v === undefined ? null : Math.round(Number(v) * 100));
/** A hora de um salário do mês pelo divisor, em centavos — a MESMA conta do `horaDoSalario` (`admissao/contratar.ts`). */
const horaDoSalario = (salarioMesCentavos: number, divisor: number): number => Math.round(salarioMesCentavos / divisor);

export interface PisoNaData {
  /** O piso mensal, em centavos. */
  centavos: number;
  /** De onde ele vem ("a convenção coletiva dos garçons e atendentes de mesa, piso normal"), ou nulo. */
  fonte: string | null;
}

/** O maior piso da função vigente na data (`vigencia_inicio <= data`), da loja ou da empresa toda. Nulo = sem piso cadastrado. */
export async function maiorPisoNaData(
  conn: any,
  tenantId: string,
  unidadeId: string | null,
  funcaoId: string | null,
  data: string,
): Promise<PisoNaData | null> {
  if (!funcaoId) return null;
  const r: any = await conn.execute(sql`
    select valor_mes, fonte from funcao_piso
     where tenant_id = ${tenantId}::uuid and funcao_id = ${funcaoId}::uuid and excluido_em is null
       and (unidade_id = ${unidadeId}::uuid or unidade_id is null) and vigencia_inicio <= ${data}::date
     order by valor_mes desc, vigencia_inicio desc, id
     limit 1`);
  const [p] = (r?.rows ?? r ?? []) as any[];
  if (!p) return null;
  return { centavos: centavosDoBanco(p.valor_mes) ?? 0, fonte: p.fonte ? String(p.fonte) : null };
}

export interface HoraMinimaNaData {
  /** O divisor da hora na data (210 desde 16/12/2026). */
  divisor: number;
  /** O piso da função por hora, em centavos (nulo sem piso cadastrado). */
  pisoHora: number | null;
  /** O salário mínimo por hora, em centavos. */
  minimoHora: number;
  /** A hora que o contrato precisa alcançar: o maior dos dois. */
  minima: number;
}

/** A hora mínima na data: o piso da função e o salário mínimo, pelo divisor da data (função pura). */
export function horaMinimaNaData(piso: PisoNaData | null, data: string): HoraMinimaNaData {
  const divisor = divisorDaHora(data);
  const minimoHora = horaDoSalario(salarioMinimoNaData(data).centavos, divisor);
  const pisoHora = piso && piso.centavos > 0 ? horaDoSalario(piso.centavos, divisor) : null;
  return { divisor, pisoHora, minimoHora, minima: Math.max(minimoHora, pisoHora ?? 0) };
}
