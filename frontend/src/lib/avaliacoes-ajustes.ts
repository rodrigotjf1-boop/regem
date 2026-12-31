// OS AJUSTES DE "AVALIAÇÕES E CLIENTES" (protótipo `mockups/regem-avaliacoes-e-clientes.html`, "Ajustes"; mig 662): só do presidente, em Mister ›
// Avisos e relatórios. Só o que mudou vai à porta (V16), cada campo com o valor exato (`ajustes.controller.ts`). O limite tem a janela dele, com o PIN.
import type { LimiteDoPresidente } from './problemas';

export interface ValoresDosAjustes {
  /** O mesmo ajuste de Delivery › Configurações › Atendimento. Nulo: a empresa não tem o iFood ligado. */
  lerIfood: boolean | null;
  lerGoogle: boolean;
  avisarAte: 2 | 3 | 5;
  tom: 'proximo' | 'formal';
  quemManda: 'gerente' | 'presidente';
  soConversaAberta: boolean;
  resumoSemanal: boolean;
}
export interface AjustesDasAvaliacoes {
  valores: ValoresDosAjustes;
  /** O Google já liberou a leitura para o Regem. */
  googleNoAr: boolean;
  limite: LimiteDoPresidente;
  /** A empresa tem mais de uma loja. */
  varias: boolean;
}

export const AVISAR_ATE = [
  { v: '2', rotulo: 'Nota 1 ou 2' },
  { v: '3', rotulo: 'Nota 1, 2 ou 3' },
  { v: '5', rotulo: 'Todas' },
];
export const TONS = [
  { v: 'proximo', rotulo: 'Próximo' },
  { v: 'formal', rotulo: 'Formal' },
];
export const QUEM_MANDA = [
  { v: 'gerente', rotulo: 'Você e o gerente da loja' },
  { v: 'presidente', rotulo: 'Só você' },
];

export const ajustesNaTela = (v: ValoresDosAjustes): Record<string, string | boolean> => ({ ...v, lerIfood: v.lerIfood === true, avisarAte: String(v.avisarAte) });
/** Só o que mudou, no formato da porta. */
export const corpoDosAjustes = (valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<ValoresDosAjustes> =>
  Object.fromEntries(mudaram.map((k) => [k, k === 'avisarAte' ? Number(valores[k]) : valores[k]]));
