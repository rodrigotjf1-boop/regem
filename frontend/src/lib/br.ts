// Máscaras e validação de documentos/contatos brasileiros (Fase 6).
// Espelha os validadores do backend (`common/validadores-br.ts`) — a regra vale
// nos dois lados: o front avisa cedo, o servidor é quem garante.

const dig = (v: string) => String(v ?? '').replace(/\D/g, '');

// CNPJ: as 12 primeiras posições com letras (A–Z) e números — o CNPJ alfanumérico (IN RFB 2.229/2024, desde julho de 2026)
// — e os 2 dígitos verificadores, sempre números; o CNPJ só de números continua valendo, pela mesma conta. Guardado sem a
// pontuação e em maiúscula. Espelha `backend/src/common/cnpj.ts` (o `npm run check:cnpj` compara os dois).
const FORMA_DO_CNPJ = /^[0-9A-Z]{12}\d{2}$/;

/** O CNPJ sem a pontuação e em maiúscula (o que se guarda e se compara). */
export const cnpjLimpo = (v: string) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** Máscara enquanto digita: 12.ABC.345/01DE-35. Letra só nas 12 primeiras posições; as 2 últimas, só número. */
export function mascaraCnpj(v: string): string {
  let c = '';
  for (const ch of cnpjLimpo(v)) {
    if (c.length >= 14) break;
    if (c.length < 12 || /\d/.test(ch)) c += ch;
  }
  let s = c.slice(0, 2);
  if (c.length > 2) s += `.${c.slice(2, 5)}`;
  if (c.length > 5) s += `.${c.slice(5, 8)}`;
  if (c.length > 8) s += `/${c.slice(8, 12)}`;
  if (c.length > 12) s += `-${c.slice(12, 14)}`;
  return s;
}

/** O CNPJ guardado com a máscara, para mostrar; o que não tem a forma de CNPJ volta como veio. */
export const cnpjComMascara = (v: string | null | undefined) => (FORMA_DO_CNPJ.test(cnpjLimpo(v ?? '')) ? mascaraCnpj(v ?? '') : String(v ?? ''));

export const mascaraCpf = (v: string) =>
  dig(v)
    .slice(0, 11)
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');

/** O PIS (PIS, PASEP ou NIS, 11 números) como na carteira de trabalho: 123.45678.90-0. */
export const mascaraPis = (v: string) =>
  dig(v)
    .slice(0, 11)
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{5})(\d)/, '$1.$2.$3')
    .replace(/^(\d{3})\.(\d{5})\.(\d{2})(\d)/, '$1.$2.$3-$4');

// 10 dígitos = fixo (0000-0000); 11 = celular (90000-0000).
export const mascaraTelefone = (v: string) => {
  const d = dig(v).slice(0, 11);
  if (d.length <= 10) return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
  return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
};

export const mascaraCep = (v: string) => dig(v).slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');

/**
 * Os dígitos verificadores pelo módulo 11 da Receita: cada posição vale o código ASCII menos 48 (0–9 = 0–9, A = 17 … Z = 42),
 * com os pesos 2 a 9 da direita para a esquerda; resto 0 ou 1 → 0, senão 11 − resto. Exemplo oficial: 12.ABC.345/01DE-35.
 */
export function cnpjValido(v: string): boolean {
  const c = cnpjLimpo(v);
  if (!FORMA_DO_CNPJ.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const dv = (base: string) => {
    let soma = 0;
    let peso = 2;
    for (let i = base.length - 1; i >= 0; i--) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(c.slice(0, 12));
  return c.slice(12) === `${d1}${dv(c.slice(0, 12) + String(d1))}`;
}

/** É um CNPJ COM LETRA (o alfanumérico) e válido — o `cnpjComLetras` do servidor (`backend/src/common/cnpj.ts`). */
export const cnpjComLetras = (v: string) => /[A-Z]/.test(cnpjLimpo(v)) && cnpjValido(v);

export function cpfValido(v: string): boolean {
  const c = dig(v);
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (qtd: number) => {
    let soma = 0;
    for (let i = 0; i < qtd; i++) soma += Number(c[i]) * (qtd + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return Number(c[9]) === dv(9) && Number(c[10]) === dv(10);
}

export function telefoneValido(v: string): boolean {
  const t = dig(v);
  if (!/^\d{10,11}$/.test(t)) return false;
  if (Number(t.slice(0, 2)) < 11) return false;
  return !(t.length === 11 && t[2] !== '9');
}

export const cepValido = (v: string) => /^\d{8}$/.test(dig(v));
export const emailValido = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v ?? '').trim());

// Máscara + validação + mensagem por tipo de campo. Usado pelo EntityForm.
export const CAMPOS_BR = {
  // `text`: o CNPJ novo tem letras — o teclado só de números do celular não deixaria digitá-lo.
  cnpj: { mascara: mascaraCnpj, valido: cnpjValido, erro: 'CNPJ inválido (confira os números e as letras).', modo: 'text' },
  cpf: { mascara: mascaraCpf, valido: cpfValido, erro: 'CPF inválido (confira os números).', modo: 'numeric' },
  telefone: { mascara: mascaraTelefone, valido: telefoneValido, erro: 'Telefone inválido. Use DDD + número.', modo: 'tel' },
  cep: { mascara: mascaraCep, valido: cepValido, erro: 'CEP inválido (8 dígitos).', modo: 'numeric' },
  email: { mascara: (v: string) => v.trim(), valido: emailValido, erro: 'E-mail inválido.', modo: 'email' },
} as const;

export type CampoBr = keyof typeof CAMPOS_BR;
