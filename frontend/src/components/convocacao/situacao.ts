import type { Tom } from '@/components/ui/lista';
import type { SituacaoDaConvocacao } from '@/lib/api-convocacao';

// O tom do selo de cada situação da convocação (protótipo, aba "Convocação", A:214–218: a que espera chama a atenção, a aceita
// é ok, as outras ficam neutras) e o horário do turno escrito como o resto do Regem ("19h às 3h, intervalo das 21h às 22h").

export function tomDaSituacao(s: SituacaoDaConvocacao): Tom {
  if (s === 'esperando') return 'aviso';
  if (s === 'aceita') return 'ok';
  return 'neutro';
}

/** "19:00" → "19h"; "09:30" → "9h30". */
export function horaCurta(hhmm: string | null | undefined): string {
  const [h, m] = String(hhmm ?? '').split(':');
  if (!h) return '';
  return `${Number(h)}h${m && m !== '00' ? m : ''}`;
}

export function horarioDoTurno(t: { inicio: string; fim: string; pausaInicio?: string | null; pausaFim?: string | null }): string {
  const base = `${horaCurta(t.inicio)} às ${horaCurta(t.fim)}`;
  return t.pausaInicio && t.pausaFim ? `${base}, intervalo das ${horaCurta(t.pausaInicio)} às ${horaCurta(t.pausaFim)}` : base;
}
