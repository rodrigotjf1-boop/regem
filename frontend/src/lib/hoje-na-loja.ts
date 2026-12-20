// O "HOJE" DA LOJA no navegador (V46, ERR-551). `new Date().toISOString().slice(0, 10)` dá a data em UTC: em Brasília,
// depois das 21h já é o dia SEGUINTE — e a loja funciona de noite. O dia é o do fuso da operação (São Paulo), como o
// `hojeISO()` do servidor; a conta de dias parte do meio-dia em UTC (nenhum fuso vira o dia).

const FUSO_DA_LOJA = 'America/Sao_Paulo';

/** O dia de hoje na loja (AAAA-MM-DD). */
export function hojeNaLoja(agora: Date = new Date()): string {
  // en-CA formata AAAA-MM-DD
  return agora.toLocaleDateString('en-CA', { timeZone: FUSO_DA_LOJA });
}

/**
 * O agora da loja como o campo `datetime-local` espera ("2027-01-20T10:30"), seja qual for o fuso do computador. `fuso`: o da loja,
 * quando o servidor o manda (a loja de Manaus está uma hora atrás de São Paulo); sem ele, o da operação.
 */
export function agoraNaLoja(agora: Date = new Date(), fuso: string = FUSO_DA_LOJA): string {
  // en-GB com h23: "00:05" à meia-noite (o `hour12: false` de alguns navegadores escreve "24:05").
  const hora = agora.toLocaleTimeString('en-GB', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${agora.toLocaleDateString('en-CA', { timeZone: fuso })}T${hora}`;
}

/** O dia `n` dias antes de hoje na loja (AAAA-MM-DD); `n` negativo = depois. */
export function diasAtrasNaLoja(n: number, agora: Date = new Date()): string {
  return new Date(Date.parse(`${hojeNaLoja(agora)}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Os atalhos de período pelo DIA DA LOJA (AAAA-MM-DD): "hoje", "semana" (de segunda-feira até hoje) e "mes" (do dia 1º até
 * hoje). REL-R1-17 da auditoria de Relatórios (07/12/2026): Relatórios de entrega montava o "Hoje" com o relógio do
 * computador — num navegador em UTC, às 22h30 de 02/12 em São Paulo (01h30 de 03/12 em UTC), pedia o dia 03/12.
 */
export function atalhoDePeriodoNaLoja(atalho: 'hoje' | 'semana' | 'mes', agora: Date = new Date()): { inicio: string; fim: string } {
  const hoje = hojeNaLoja(agora);
  if (atalho === 'semana') {
    const diasDesdeSegunda = (new Date(`${hoje}T12:00:00Z`).getUTCDay() + 6) % 7; // 0 = segunda
    return { inicio: diasAtrasNaLoja(diasDesdeSegunda, agora), fim: hoje };
  }
  if (atalho === 'mes') return { inicio: `${hoje.slice(0, 7)}-01`, fim: hoje };
  return { inicio: hoje, fim: hoje };
}

/**
 * Data e hora de um instante NO FUSO DA LOJA ("28/11, 22:30"), seja qual for o relógio do computador. FIN-R2-35 da
 * auditoria de 29/11/2026: Turnos (tela, detalhe e CSV) e o painel do TEF usavam o fuso do PC — num computador em UTC, o
 * turno fechado às 22h30 de 28/11 aparecia "29/11, 01:30". Sem instante, ou inválido: "—".
 */
export function dataHoraNaLoja(
  instante: unknown,
  opcoes: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' },
): string {
  if (instante == null || instante === '') return '—';
  const d = instante instanceof Date ? instante : new Date(String(instante));
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { ...opcoes, timeZone: FUSO_DA_LOJA });
}
