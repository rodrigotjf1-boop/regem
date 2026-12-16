// O CNPJ NUMÉRICO E O CNPJ COM LETRAS (AG0, C4).
//
// Desde julho de 2026 a Receita Federal atribui CNPJ alfanumérico (IN RFB 2.119/2022, alterada pela IN RFB 2.229/2024).
// Ele tem as mesmas 14 posições: as 12 primeiras (raiz de 8 + ordem de 4) são letras MAIÚSCULAS ou números, e as 2 últimas
// (os dígitos verificadores) são sempre números. Os CNPJs numéricos de antes continuam valendo, com a MESMA conta.
//
// Dígito verificador: módulo 11. Cada posição vale o código ASCII dela menos 48 ('0'..'9' = 0..9, 'A' = 17 … 'Z' = 42),
// os pesos vão de 2 a 9 da direita para a esquerda (e recomeçam em 2), resto menor que 2 → 0, senão 11 − resto. O exemplo
// oficial: 12.ABC.345/01DE-35. Fonte: Receita Federal, "Perguntas & Respostas — Novo CNPJ Alfanumérico" (perguntas 2, 14,
// 21 e 23), https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/perguntas-e-respostas/cnpj/cnpj-alfanumerico.pdf
//
// Guardado sempre SEM pontuação e com as letras em MAIÚSCULA ("12ABC34501DE35"); mostrado com a máscara de sempre
// (12.ABC.345/01DE-35). O CPF continua só de números (`validadores-br.ts`).
//
// Sem import de propósito: a tela confere com a MESMA conta (`frontend/src/lib/br.ts`), e o `npm run check:cnpj` do front
// transpila este arquivo e o da tela e compara os dois (V40).

/** A forma do CNPJ guardado: 12 letras maiúsculas ou números + 2 números. */
export const FORMA_DO_CNPJ = /^[0-9A-Z]{12}\d{2}$/;

/** O CNPJ como se guarda e se compara: sem pontuação nem espaço, letras em maiúscula. Não confere os dígitos. */
export function cnpjLimpo(bruto: unknown): string {
  return String(bruto ?? '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');
}

function dvDoCnpj(base: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

/** CNPJ válido, numérico ou com letras: a forma, não todas as posições iguais e os 2 dígitos verificadores certos. */
export function cnpjValido(bruto: unknown): boolean {
  const c = cnpjLimpo(bruto);
  if (!FORMA_DO_CNPJ.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const d1 = dvDoCnpj(c.slice(0, 12));
  const d2 = dvDoCnpj(c.slice(0, 12) + String(d1));
  return c.slice(12) === `${d1}${d2}`;
}

/** É um CNPJ COM LETRA (o alfanumérico) e válido — os dígitos verificadores fecham. */
export function cnpjComLetras(bruto: unknown): boolean {
  const c = cnpjLimpo(bruto);
  return /[A-Z]/.test(c) && cnpjValido(c);
}

/** O CNPJ com a máscara de sempre (12.ABC.345/01DE-35); fora da forma, volta como veio. */
export function cnpjComMascara(bruto: unknown): string {
  const c = cnpjLimpo(bruto);
  if (!FORMA_DO_CNPJ.test(c)) return String(bruto ?? '');
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

/** A raiz (as 8 primeiras posições, a empresa); fora da forma, vazio. */
export function raizDoCnpj(bruto: unknown): string {
  const c = cnpjLimpo(bruto);
  return FORMA_DO_CNPJ.test(c) ? c.slice(0, 8) : '';
}

/**
 * O CNPJ de um campo lido por máquina (a IA que lê a foto, o certificado): pode vir com o rótulo ("CNPJ: …") ou com a
 * pontuação. Volta a forma guardada, ou vazio. Não confere os dígitos (quem decide confere `cnpjValido`).
 */
export function cnpjDoCampo(bruto: unknown): string {
  const semRotulo = String(bruto ?? '').replace(/^\s*CNPJ\b\s*(?:n[ºo°]?\.?)?\s*[:\-–]?\s*/i, '');
  const c = cnpjLimpo(semRotulo);
  if (FORMA_DO_CNPJ.test(c)) return c;
  const numeros = semRotulo.replace(/\D/g, '');
  return numeros.length === 14 ? numeros : '';
}

// O CNPJ com letras escrito num texto, com ou sem a pontuação (12.ABC.345/01DE-35, 12ABC34501DE35, também em minúsculas).
const CNPJ_NO_TEXTO = /(?<![0-9A-Za-z])[0-9A-Za-z]{2}\.?[0-9A-Za-z]{3}\.?[0-9A-Za-z]{3}\/?[0-9A-Za-z]{4}-?\d{2}(?![0-9A-Za-z])/g;

/**
 * Os trechos do texto com a forma do CNPJ COM LETRA (com ou sem a pontuação, também em minúsculas), cada um com o CNPJ
 * guardado e se fecha os dígitos, e o texto sem eles (o numérico fica: quem lê CPF e CNPJ de números segue lendo o resto).
 */
export function cnpjsComLetrasNoTexto(texto: string): { achados: { cnpj: string; valido: boolean }[]; resto: string } {
  const achados: { cnpj: string; valido: boolean }[] = [];
  const resto = String(texto ?? '').replace(CNPJ_NO_TEXTO, (escrito) => {
    const c = cnpjLimpo(escrito);
    if (!/[A-Z]/.test(c)) return escrito;
    achados.push({ cnpj: c, valido: cnpjValido(c) });
    return ' ';
  });
  return { achados, resto };
}

/**
 * Troca, no texto, cada CNPJ COM LETRA que fecha os dígitos verificadores (o numérico fica com quem já o trata: as
 * expressões de dígitos de cada limpador). `troca` recebe o CNPJ guardado e o trecho como estava escrito.
 */
export function trocarCnpjComLetrasNoTexto(texto: string, troca: (cnpj: string, escrito: string) => string): string {
  return String(texto ?? '').replace(CNPJ_NO_TEXTO, (escrito) => {
    const c = cnpjLimpo(escrito);
    return /[A-Z]/.test(c) && cnpjValido(c) ? troca(c, escrito) : escrito;
  });
}

/** O texto tem um CNPJ com letra que fecha os dígitos (para quem só RECUSA o texto: a memória, o pedido de imagem). */
export function temCnpjComLetrasNoTexto(texto: string): boolean {
  return cnpjsComLetrasNoTexto(texto).achados.some((a) => a.valido);
}
