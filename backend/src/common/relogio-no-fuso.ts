// O HORÁRIO DA LOJA → INSTANTE (EDGE-R3-07, auditoria do edge, rodada 3, 29/11/2026).
//
// "Instalar às 04h" na tela Servidor local era lido no fuso do NAVEGADOR: a loja em Manaus, com o PC do gerente em São Paulo,
// gravava 07:00Z (04h de São Paulo = 03h de Manaus) — a instalação começava uma hora antes, no meio da operação — e as duas
// telas confirmavam "30/11, 04:00". Agora o horário que a pessoa escolhe (o relógio de parede, sem fuso: `AAAA-MM-DDTHH:mm`) é
// lido no fuso CADASTRADO da loja (`unidade.timezone`), aqui no servidor. Puro (só o Intl), sem banco.

const RELOGIO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** O relógio de parede de um instante num fuso (as partes), ou null se o fuso não existe. */
function partesNoFuso(t: number, fuso: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } | null {
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return null;
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(t))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second };
}

/** O fuso existe (o Intl o conhece)? */
export function fusoValido(fuso: unknown): fuso is string {
  return typeof fuso === 'string' && !!fuso.trim() && partesNoFuso(0, fuso) !== null;
}

/** É um horário de parede sem fuso (o que o campo `datetime-local` manda)? */
export function ehRelogioSemFuso(v: unknown): v is string {
  return typeof v === 'string' && RELOGIO.test(v);
}

/**
 * O instante do horário de parede `local` (`AAAA-MM-DDTHH:mm[:ss]`) no fuso `fuso`. null se o texto não é um horário de parede
 * ou o fuso não existe. Duas passadas pelo deslocamento do fuso (a segunda acerta a virada de horário de verão).
 */
export function instanteDoRelogio(local: string, fuso: string): Date | null {
  const m = RELOGIO.exec(String(local ?? ''));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const comoUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const deslocamento = (t: number): number | null => {
    const p = partesNoFuso(t, fuso);
    return p ? Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - t : null;
  };
  const d1 = deslocamento(comoUtc);
  if (d1 === null) return null;
  const d2 = deslocamento(comoUtc - d1);
  if (d2 === null) return null;
  return new Date(comoUtc - d2);
}
