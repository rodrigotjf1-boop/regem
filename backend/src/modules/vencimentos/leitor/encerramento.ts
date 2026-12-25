import { sql } from 'drizzle-orm';
import { fraseDoEncerramento, type Encerramento } from '../vencimentos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD2) — O AUTO ENCERRADO (mig 617): a defesa entregue ou a multa paga, com o dia, o protocolo e quem marcou.
// Encerrado, o papel sai do que pede atenção (a lista, a contagem e os avisos), e continua guardado com tudo o que tem. Só se lê
// com o leitor ligado: desligado, nada da mig 617 é lido.

export interface EncerramentoNaTela extends Encerramento {
  /** Quem marcou. */
  quem: string | null;
  /** Com os microssegundos do banco: é por ele que o "Desfazer" confere que a tela viu ESTE encerramento. */
  em: string;
  /** "Defesa entregue em 14/01, protocolo 123". */
  frase: string;
}

/** O encerramento do papel `p`, ou nulo. */
export const sqlEncerramento = sql.raw(`case when p.encerrado_em is not null then jsonb_build_object(
    'como', p.encerrado_como, 'dia', p.encerrado_dia, 'protocolo', p.encerrado_protocolo, 'quem', p.encerrado_por_nome,
    'em', to_char(p.encerrado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) end`);

export function encerramentoNaTela(cru: any, hoje: string): EncerramentoNaTela | null {
  if (!cru) return null;
  const e: Encerramento = { como: cru.como, dia: String(cru.dia), protocolo: cru.protocolo ?? null };
  return { ...e, quem: cru.quem ?? null, em: String(cru.em), frase: fraseDoEncerramento(e, hoje) };
}
