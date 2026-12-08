import { BadRequestException } from '@nestjs/common';

// Período de uma listagem que vem na consulta: `?inicio=2026-09-07&fim=2026-10-07`.
//
// Por que existe: as listas de histórico do estoque (desperdício, vistoria, recebimento, compra)
// devolviam TUDO, desde sempre — só cresciam. A tela passa a pedir uma janela (padrão: 30 dias) e
// o corte é feito no banco. Quem não manda nada continua recebendo tudo, como antes.

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export type Periodo = { inicio: string | null; fim: string | null };

function lerData(valor: unknown, campo: string): string | null {
  if (valor === undefined || valor === null || valor === '') return null;
  // A data tem de existir de verdade: "2026-02-31" casa com o formato e não é dia nenhum.
  const ok =
    typeof valor === 'string' &&
    ISO.test(valor) &&
    new Date(`${valor}T00:00:00Z`).toISOString().slice(0, 10) === valor;
  if (!ok) throw new BadRequestException(`${campo}: use uma data no formato AAAA-MM-DD.`);
  return valor as string;
}

/** Valida e devolve o período. Ausente = sem aquele limite. Formato errado ou invertido = 400. */
export function periodoDaConsulta(inicio?: unknown, fim?: unknown): Periodo {
  let i: string | null;
  let f: string | null;
  try {
    i = lerData(inicio, 'inicio');
    f = lerData(fim, 'fim');
  } catch (e) {
    // `toISOString()` lança em data impossível ("2026-13-01"): é o mesmo erro de formato.
    if (e instanceof BadRequestException) throw e;
    throw new BadRequestException('Período: use datas no formato AAAA-MM-DD.');
  }
  if (i && f && i > f) throw new BadRequestException('O início do período é depois do fim.');
  return { inicio: i, fim: f };
}

// ─── O PERÍODO DAS TELAS DE RELATÓRIOS (REL-R1-06 e a decisão D2 da auditoria de Relatórios, 07/12/2026) ──────────────────
// A tela manda as PONTAS do período no relógio da operação: a data pura (`2026-12-05`) ou a data com a hora da faixa
// (`2026-12-05 18:00:00` e `2026-12-06 02:00:59` — a faixa vale nas pontas: começa no 1º dia na hora inicial e acaba no último
// dia na hora final, o que deixa pedir uma noite que passa da meia-noite). O FIM É EXCLUSIVO: a data pura vai até a meia-noite
// do dia SEGUINTE; a faixa é em MINUTOS, então o minuto do fim entra inteiro e o fim é o início do minuto seguinte (os segundos
// que vierem no fim — o `:59` da tela — não mudam nada). Antes o fim era o carimbo cru com `between`: o `23:59:59` que a tela
// gerava deixava de fora a venda das 23:59:59,5 (R$ 30 viravam R$ 0), e as listas de cada tela cortavam o dia de um jeito.

/** Data, ou data com hora (`HH:MM`, `HH:MM:SS` ou com fração de segundo), separadas por espaço ou `T`, sem fuso. */
const DATA_E_HORA = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?)?$/;
const p2 = (n: number) => String(n).padStart(2, '0');

function diaExiste(dia: string): boolean {
  const d = new Date(`${dia}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}` === dia;
}

/** O dia seguinte de uma data AAAA-MM-DD, pela conta em UTC (não depende do fuso do servidor). */
function diaSeguinte(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

type Ponta = { dia: string; hora: number | null; minuto: number; segundo: string };

function lerPonta(valor: unknown, campo: 'inicio' | 'fim'): Ponta | null {
  if (valor === undefined || valor === null || valor === '') return null;
  const m = typeof valor === 'string' ? DATA_E_HORA.exec(valor.trim()) : null;
  const ok =
    !!m &&
    diaExiste(m[1]) &&
    (m[2] === undefined || (Number(m[2]) <= 23 && Number(m[3]) <= 59 && (m[4] === undefined || Number(m[4]) <= 59)));
  if (!ok || !m) throw new BadRequestException(`${campo}: use AAAA-MM-DD ou AAAA-MM-DD HH:MM.`);
  return {
    dia: m[1],
    hora: m[2] === undefined ? null : Number(m[2]),
    minuto: m[3] === undefined ? 0 : Number(m[3]),
    segundo: `${m[4] ?? '00'}${m[5] ?? ''}`,
  };
}

export type PeriodoDaTela = {
  /** O instante inicial, INCLUSIVO, no relógio da operação (`AAAA-MM-DD HH:MM:SS`); null = sem limite. */
  inicio: string | null;
  /** O fim EXCLUSIVO, no relógio da operação (`AAAA-MM-DD HH:MM:00`); null = sem limite. */
  fimExclusivo: string | null;
  /** As datas civis das pontas como vieram (o que é contado por dia — a cobertura do estoque). */
  diaInicial: string | null;
  diaFinal: string | null;
};

/**
 * As pontas do período que uma tela de Relatórios pede (a regra ÚNICA do servidor — `common/fuso-sql.ts` `noPeriodoAte` corta
 * com ela): a data pura vai da meia-noite à meia-noite do dia seguinte (fim exclusivo); com hora, o início é o instante pedido e
 * o fim é o início do minuto seguinte ao da hora final. Ausente = sem aquele limite. Formato errado, data ou hora que não existe,
 * ou o início que não fica antes do fim = 400 com o motivo.
 */
export function periodoDaTela(inicio?: unknown, fim?: unknown): PeriodoDaTela {
  const i = lerPonta(inicio, 'inicio');
  const f = lerPonta(fim, 'fim');
  const ini = !i ? null : i.hora === null ? `${i.dia} 00:00:00` : `${i.dia} ${p2(i.hora)}:${p2(i.minuto)}:${i.segundo}`;
  let fimExclusivo: string | null = null;
  if (f) {
    const minutos = f.hora === null ? 24 * 60 : f.hora * 60 + f.minuto + 1;
    fimExclusivo =
      minutos >= 24 * 60 ? `${diaSeguinte(f.dia)} 00:00:00` : `${f.dia} ${p2(Math.floor(minutos / 60))}:${p2(minutos % 60)}:00`;
  }
  // As duas no mesmo formato (`AAAA-MM-DD HH:MM:SS…`): a ordem do texto é a ordem do tempo.
  if (ini && fimExclusivo && ini >= fimExclusivo) throw new BadRequestException('O início do período é depois do fim.');
  return { inicio: ini, fimExclusivo, diaInicial: i?.dia ?? null, diaFinal: f?.dia ?? null };
}

/** Quantas DATAS CIVIS o período cobre, contando as duas pontas (05/12 a 05/12 = 1; 05/12 18h a 06/12 02h = 2). */
export function diasCivisDoPeriodo(diaInicial: string, diaFinal: string): number {
  const ms = Date.parse(`${diaFinal}T12:00:00Z`) - Date.parse(`${diaInicial}T12:00:00Z`);
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}
