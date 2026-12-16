import { cnpjComLetras, cnpjLimpo, trocarCnpjComLetrasNoTexto } from './cnpj';
import { cnpjValido, cpfValido } from './validadores-br';

// O CPF E O CNPJ NUNCA SAEM ESCRITOS PELO ATENDENTE (C14/E4, P1c — CPF-2 do `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo
// dono em 01/12/2026: "volta ao cliente sempre escondido"). A instrução manda a IA usar só o `cpfNaNota` escondido; esta é a
// segunda barreira, no ENVIO (V133 — o que a IA não deve mandar se segura no envio): todo número no formato de CPF ou CNPJ que
// FECHA os dígitos verificadores sai escondido — também o CNPJ com letras (AG0, C4). Os links ficam como estão (um número
// dentro de um endereço não é documento).

/** O documento como volta ao cliente e vai para a auditoria: o CPF ***.456.789-**, o CNPJ **.345.678/****-** (também com letras). */
export function documentoEscondido(documento: string): string {
  if (cnpjComLetras(documento)) {
    const c = cnpjLimpo(documento);
    return `**.${c.slice(2, 5)}.${c.slice(5, 8)}/****-**`;
  }
  const d = String(documento ?? '').replace(/\D/g, '');
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  if (d.length === 14) return `**.${d.slice(2, 5)}.${d.slice(5, 8)}/****-**`;
  return '***';
}

const LINK = /https?:\/\/\S+/g;
// O CPF com ou sem pontuação (123.456.789-09, 12345678909, 123 456 789 09) e o CNPJ (12.345.678/0001-95, 12345678000195).
const CPF = /(?<!\d)\d{3}[.\s]?\d{3}[.\s]?\d{3}[-.\s]?\d{2}(?!\d)/g;
const CNPJ = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g;

function esconderNoTrecho(t: string): string {
  return trocarCnpjComLetrasNoTexto(t, (c) => documentoEscondido(c))
    .replace(CNPJ, (m) => (cnpjValido(m.replace(/\D/g, '')) ? documentoEscondido(m) : m))
    .replace(CPF, (m) => (cpfValido(m.replace(/\D/g, '')) ? documentoEscondido(m) : m));
}

/** O texto com todo CPF e CNPJ válido escondido — fora dos links. */
export function esconderDocumentosNoTexto(texto: string): string {
  const s = String(texto ?? '');
  let fim = 0;
  let saida = '';
  for (const m of s.matchAll(LINK)) {
    saida += esconderNoTrecho(s.slice(fim, m.index)) + m[0];
    fim = (m.index ?? 0) + m[0].length;
  }
  return saida + esconderNoTrecho(s.slice(fim));
}
