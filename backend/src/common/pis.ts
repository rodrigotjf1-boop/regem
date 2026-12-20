// O PIS (NIS/PIS/PASEP/NIT) — 11 dígitos, o último é o dígito verificador (módulo 11, pesos 3, 2, 9, 8, 7, 6, 5, 4, 3, 2
// sobre os 10 primeiros; resto 0 ou 1 → dígito 0). O link da admissão pede o PIS quando o relógio de ponto da loja é o REP-C
// da Portaria 1.510, que identifica a pessoa por ele (frente 3 da contratação). A sequência de um número só (00000000000,
// 11111111111…) é recusada, como no CPF.

const PESOS = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

/** Só os dígitos do texto (o que a pessoa digitou, com ou sem pontos e traço). */
export function digitosDoPis(s: string): string {
  return String(s ?? '').replace(/\D/g, '');
}

/** O PIS tem 11 dígitos, não é a sequência de um número só e o último confere com o dígito verificador. */
export function pisValido(s: string | null | undefined): boolean {
  if (typeof s !== 'string' || !/^\d{11}$/.test(s)) return false;
  if (/^(\d)\1{10}$/.test(s)) return false;
  let soma = 0;
  for (let i = 0; i < 10; i++) soma += Number(s[i]) * PESOS[i];
  const resto = 11 - (soma % 11);
  const dv = resto >= 10 ? 0 : resto;
  return dv === Number(s[10]);
}
