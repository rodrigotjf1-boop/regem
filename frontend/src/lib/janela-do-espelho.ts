// A janela do servidor local (empresa.mirror_dias) na tela do Financeiro › Sincronização com a nuvem.
// EDGE-R2-21 (auditoria do Edge R2, 09/12/2026 — V37): a carga fazia `Number(emp.mirrorDias) || 60` e o estado nascia em 60. Com a
// leitura que não trouxe o valor (falhou, ou veio sem o campo), a tela mostrava "60 dias (padrão)" e o Salvar gravava 60 por cima
// da janela configurada (90, por exemplo) — a loja passava a guardar menos dias sem ninguém ter escolhido. "Não li" não é 60: a
// tela mostra que não leu, oferece "Tentar de novo", e o seletor e o Salvar só voltam com o valor lido.

export const JANELAS_DO_ESPELHO: readonly number[] = [15, 30, 60, 90, 180, 365];
export const JANELA_PADRAO = 60;

/** A janela que a leitura da empresa trouxe; `null` = não li (nunca o padrão). Inteiro positivo, como o servidor confere. */
export function janelaLida(empresa: unknown): number | null {
  const v = (empresa as { mirrorDias?: unknown } | null | undefined)?.mirrorDias;
  if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
    const n = Number(v.trim());
    return n > 0 ? n : null;
  }
  return null;
}

export type SituacaoDaJanela = 'lendo' | 'nao-lida' | 'lida';

/** O que o cartão mostra: lendo (ainda sem resposta), não lida (a leitura terminou sem o valor) ou lida. */
export function situacaoDaJanela(valor: number | null, leituraTerminouSemValor: boolean): SituacaoDaJanela {
  if (valor != null) return 'lida';
  return leituraTerminouSemValor ? 'nao-lida' : 'lendo';
}

/** As opções do seletor: as fixas e, se a lida não é uma delas, ela também (em ordem). Sem valor lido, nenhuma. */
export function opcoesDaJanela(valor: number | null): number[] {
  if (valor == null) return [];
  return JANELAS_DO_ESPELHO.includes(valor) ? [...JANELAS_DO_ESPELHO] : [...JANELAS_DO_ESPELHO, valor].sort((a, b) => a - b);
}

/** O Salvar só com um valor lido (ou escolhido depois de lido): sem ele, gravaria um número por cima do configurado. */
export function podeSalvarJanela(valor: number | null, salvando: boolean, noServidorDaLoja: boolean): boolean {
  return valor != null && !salvando && !noServidorDaLoja;
}
