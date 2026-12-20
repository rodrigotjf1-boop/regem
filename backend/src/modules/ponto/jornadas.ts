// O DIA DA JORNADA de cada marcação do ponto do Regem (ERR-1827). O turno que passa da meia-noite é UMA jornada: a volta do
// intervalo e a saída da madrugada pertencem ao dia em que a pessoa entrou. Antes, o espelho agrupava pelo dia do calendário e
// pareava dentro de cada dia: no turno das 19h às 3h com intervalo das 21h às 22h, o dia 16 contava só 2 h, a saída das 3h
// ficava sozinha no dia 17 e os dois dias viravam "batida incompleta" — no fechamento, no PDF e no envio ao contador.
//
// A regra, na ordem:
//   1. a ENTRADA é do turno da escala cuja janela a contém (de 3 h antes do início até o fim; duas janelas = o início mais
//      perto) — quem entra às 23h50 no turno da meia-noite é do dia seguinte, quem volta à 0h30 no turno das 19h às 3h é do dia
//      anterior;
//   2. sem turno que a contenha, a entrada até 2 h depois da saída (a pausa batida como saída e entrada; 2 h é o intervalo
//      máximo da CLT, art. 71) continua a mesma jornada;
//   3. senão, a entrada é do dia do calendário dela;
//   4. o intervalo e a SAÍDA são da jornada aberta, até 16 h depois da última entrada (ou a duração do turno + 3 h, se maior):
//      a saída esquecida não puxa a batida do dia seguinte;
//   5. sem jornada aberta (a entrada esquecida), a marcação é do turno que a contém (até 3 h depois do fim) e, sem turno, do dia
//      do calendário.
// A marcação desconsiderada aparece junto da jornada em que caiu, mas não abre nem fecha nada.

const HORA = 3_600_000;
export const FOLGA_DO_TURNO_MS = 3 * HORA;
export const PAUSA_MAXIMA_MS = 2 * HORA;
export const LIMITE_DA_JORNADA_MS = 16 * HORA;

/** Quantos dias antes e depois do período a leitura precisa levar para achar a jornada das marcações da borda. */
export const MARGEM_DE_DIAS = 2;

const ENTRA = new Set(['entrada', 'intervalo_fim']);

export interface MarcacaoDaJornada {
  id: string;
  tipo: string;
  marcadoEm: Date | string;
  /** O dia do calendário da marcação no fuso da operação (AAAA-MM-DD). */
  dataLocal: string;
  desconsiderada?: boolean;
}
export interface TurnoPrevisto {
  /** O dia da escala (AAAA-MM-DD). */
  data: string;
  /** O começo e o fim como instantes (o fim do turno da noite já no dia seguinte). */
  inicioEm: Date | string;
  fimEm: Date | string;
}
export interface JornadaAberta {
  dia: string;
  /** A última entrada (ou volta) da jornada, em ms. */
  desde: number;
  limite: number;
}

const ms = (v: Date | string) => new Date(v).getTime();

/** O dia da jornada de cada marcação (pelo id) e a jornada que ficou aberta no fim (sem a saída), de UMA pessoa. */
export function jornadasDaPessoa(
  marcacoes: MarcacaoDaJornada[],
  turnos: TurnoPrevisto[],
): { diaDe: Map<string, string>; aberta: JornadaAberta | null } {
  const ordem = [...marcacoes].sort((a, b) => ms(a.marcadoEm) - ms(b.marcadoEm));
  const previstos = turnos
    .map((t) => ({ data: t.data, ini: ms(t.inicioEm), fim: ms(t.fimEm) }))
    .sort((a, b) => a.ini - b.ini || a.fim - b.fim);
  const doTurno = (t: number, entrada: boolean): string | null => {
    let melhor: { data: string; dist: number } | null = null;
    for (const p of previstos) {
      if (t < p.ini - FOLGA_DO_TURNO_MS || t > p.fim + (entrada ? 0 : FOLGA_DO_TURNO_MS)) continue;
      const dist = entrada ? Math.abs(t - p.ini) : t < p.ini ? p.ini - t : t > p.fim ? t - p.fim : 0;
      if (!melhor || dist < melhor.dist) melhor = { data: p.data, dist };
    }
    return melhor?.data ?? null;
  };
  const limiteDo = (dia: string) =>
    previstos.filter((p) => p.data === dia).reduce((m, p) => Math.max(m, p.fim - p.ini + FOLGA_DO_TURNO_MS), LIMITE_DA_JORNADA_MS);

  const diaDe = new Map<string, string>();
  let aberta: JornadaAberta | null = null;
  let fechada: { dia: string; em: number } | null = null;
  for (const m of ordem) {
    const t = ms(m.marcadoEm);
    const naAberta: string | null = aberta && t - aberta.desde <= aberta.limite ? aberta.dia : null;
    if (m.desconsiderada) {
      diaDe.set(m.id, naAberta ?? doTurno(t, m.tipo === 'entrada') ?? m.dataLocal);
      continue;
    }
    let dia: string;
    if (m.tipo === 'entrada') {
      const daPausa = fechada && t - fechada.em <= PAUSA_MAXIMA_MS ? fechada.dia : null;
      dia = doTurno(t, true) ?? daPausa ?? m.dataLocal;
    } else dia = naAberta ?? doTurno(t, false) ?? m.dataLocal;
    diaDe.set(m.id, dia);
    if (ENTRA.has(m.tipo)) {
      aberta = { dia, desde: t, limite: limiteDo(dia) };
      fechada = null;
    } else if (m.tipo === 'saida') {
      aberta = null;
      fechada = { dia, em: t };
    }
  }
  return { diaDe, aberta };
}
