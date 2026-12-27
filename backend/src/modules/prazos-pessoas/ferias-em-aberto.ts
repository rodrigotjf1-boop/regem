import { diasEntre, somarDias } from './contas-dos-prazos';
import { periodoDeFerias, periodosJaTirados, ultimosDias, type Folgas, type Impedimentos, type PeriodoDeFerias, type UltimosDias } from './ferias';
import { FERIAS } from './regras-dos-prazos';

// AS FÉRIAS QUE A PESSOA AINDA TEM: o período mais antigo em aberto, o que já tem data e o que falta marcar. Uma conta só para a lista, a
// gaveta, a tela de férias e a conta da saída (V74). Sem banco e sem relógio.
//
// As datas vêm sempre da Escala (o `dia_especial` do tipo férias), nunca da cópia do que foi combinado: se alguém muda ou tira as férias
// por lá, é o que vale aqui também.

/** Férias que estão na Escala: as combinadas por aqui trazem o número do período; as marcadas direto lá, não. */
export interface FeriasNaEscala {
  /** O `dia_especial`. */
  id: string;
  comeca: string;
  termina: string;
  /** Do registro do combinado. Nulo: marcada direto na Escala. */
  combinada: { id: string; periodo: number } | null;
}
export const diasDas = (f: Pick<FeriasNaEscala, 'comeca' | 'termina'>): number => diasEntre(f.comeca, f.termina) + 1;

export interface FeriasEmAberto extends PeriodoDeFerias {
  /** O primeiro período é o zero. */
  numero: number;
  /** Os 12 meses já se completaram: a loja já pode (e tem de) dar as férias. */
  completo: boolean;
  /** Dos 30 dias, quantos ainda não têm data. */
  semData: number;
  /** As partes deste período que já têm data. */
  partes: FeriasNaEscala[];
}

export interface HistoricoDeFerias {
  admissao: string;
  /** O primeiro dia das últimas férias que a loja informou. */
  ultimasFerias: string | null;
  naEscala: readonly FeriasNaEscala[];
}

/** Uma pessoa não passa de tantos períodos de férias na vida: o laço nunca anda sem fim. */
const LIMITE_DE_PERIODOS = 80;

/**
 * O período mais antigo que ainda não tem os 30 dias marcados. Os períodos de antes das últimas férias informadas estão fechados. As
 * marcadas na Escala sem combinar por aqui valem para o período que já estava completo quando elas começaram.
 */
export function feriasEmAberto(h: HistoricoDeFerias, hoje: string): FeriasEmAberto {
  const soltas = h.naEscala
    .filter((f) => !f.combinada && f.comeca > (h.ultimasFerias ?? ''))
    .sort((a, b) => a.comeca.localeCompare(b.comeca) || a.id.localeCompare(b.id));
  const usadas = new Set<string>();
  for (let numero = periodosJaTirados(h.admissao, h.ultimasFerias); ; numero++) {
    const periodo = periodoDeFerias(h.admissao, numero);
    const partes = h.naEscala.filter((f) => f.combinada?.periodo === numero);
    let dias = partes.reduce((s, f) => s + diasDas(f), 0);
    for (const f of soltas) {
      if (dias >= FERIAS.dias || usadas.has(f.id) || f.comeca <= periodo.fim) continue;
      usadas.add(f.id);
      partes.push(f);
      dias += diasDas(f);
    }
    if (dias < FERIAS.dias || numero >= LIMITE_DE_PERIODOS)
      return {
        ...periodo, numero, completo: periodo.fim < hoje, semData: Math.max(0, FERIAS.dias - dias),
        partes: partes.sort((a, b) => a.comeca.localeCompare(b.comeca)),
      };
  }
}

const SEM_FOLGA: Folgas = { ehFolga: () => false, diasDaSemana: [], soNoDia: false };

export interface PrazoDoPapel {
  /** O último dia para entregar o papel e o último para começar. Nulos sem a folga na escala: a data não é inventada. */
  ultimos: UltimosDias | null;
  /** Sem a folga, o melhor caso: o papel sai, no máximo, até aqui. A folga só puxa para antes. */
  papelNoMaximo: string;
}

/** Até quando entregar o papel dos dias que ainda não têm data. */
export function prazoDoPapel(f: FeriasEmAberto, i: Omit<Impedimentos, 'folgas'> & { folgas: Folgas | null }): PrazoDoPapel {
  const dias = f.semData || FERIAS.dias;
  const noMaximo = ultimosDias(f.limite, dias, { ...i, folgas: SEM_FOLGA });
  return {
    ultimos: i.folgas ? ultimosDias(f.limite, dias, { ...i, folgas: i.folgas }) : null,
    papelNoMaximo: noMaximo?.papel ?? somarDias(f.limite, -(dias - 1) - FERIAS.papelAntes),
  };
}
