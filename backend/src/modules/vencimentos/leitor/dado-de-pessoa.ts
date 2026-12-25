import { cpfValido } from '../../../common/validadores-br';

// LEITOR DE DOCUMENTOS (LD1) — O DADO DE PESSOA NÃO ENTRA NA FICHA. A ficha guarda a empresa, o órgão e o que o papel diz; CPF,
// RG, endereço, telefone, e-mail e nome de pessoa ficam só no papel guardado. A instrução já pede isso à IA; esta é a trava do
// código, passada em TODO texto que vai para a ficha — o que a IA copiou e o que a pessoa digitou. No lugar do dado fica a marca
// ("[documento]", "[endereço]", "[contato]", "[nome]"), e o resto do trecho continua conferível no arquivo.
//
// Conservadora para o lado certo: na dúvida esconde. O CNPJ é da empresa e fica.

export const MARCAS = ['[documento]', '[endereço]', '[contato]', '[nome]'] as const;

// O CPF pontuado, mesmo que não feche os dígitos: na foto, um número lido errado ainda é o CPF de alguém. Sem pontuação, só o
// que fecha (onze números seguidos podem ser o número da apólice).
const CPF = /(?<![\d.])\d{3}\.\d{3}\.\d{3}\s?[-–.]\s?\d{2}(?!\d)/g;
const CPF_COM_ROTULO = /\bC\.?\s?P\.?\s?F\.?(?:\/MF)?\s*(?:n[º°o.]*\s*)?:?\s*\d[\d.\-–\s]{8,16}\d/gi;
const ONZE_NUMEROS = /(?<!\d)\d{11}(?!\d)/g;
// RG, CNH, CTPS, PIS, título: só com o rótulo do lado (o número solto pode ser o da apólice ou o do auto).
const OUTRO_DOCUMENTO =
  /\b(?:R\.?\s?G\.?|identidade|C\.?\s?N\.?\s?H\.?|CTPS|carteira de trabalho|PIS|PASEP|NIS|NIT|t[íi]tulo de eleitor|passaporte)(?![\p{L}])\s*(?:n[º°o.]*\s*)?:?\s*\d[\d.\-–/\s]{2,18}[\dXx](?![\p{L}\d])/giu;

// O endereço: o nome da via até o número, e o CEP. "Praça", "largo" e as abreviações só com a letra maiúscula e um nome próprio
// depois ("praça de alimentação, 2 itens" e "a largo prazo, 15 dias" não são endereço).
const VIA = /\b(?:rua|avenida|av\.|alameda|travessa|rodovia)\s+[^\n;:]{2,70}?(?:,|\sn[º°.o]*)\s*\d{1,6}\b(?:\s*[-–]?\s*[A-Z]\b)?/gi;
const VIA_COM_NOME =
  /(?<![\p{L}])(?:R\.|Al\.|Tv\.|Rod\.|Qd\.|Pra[çc]a|Largo|Estrada|Viela|Quadra|PRA[ÇC]A|LARGO|ESTRADA)\s+(?:d[aeo]s?\s+)?[A-ZÀ-Ý][^\n;:]{1,60}?(?:,|\sn[º°.o]*)\s*\d{1,6}(?!\d)/gu;
const CEP = /(?:\bCEP\s*:?\s*)?(?<!\d)\d{2}\.?\d{3}-\d{3}(?!\d)/gi;

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const TELEFONE = /(?:\+?55\s?)?\(?(?<!\d)\d{2}\)?\s?9?\d{4}[-\s]\d{4}(?!\d)/g;

// O nome de pessoa: depois do tratamento ("Sr. João da Silva") ou do rótulo que pede um nome ("Recebido por: Ana Souza"). Sem um
// deles, um nome próprio não se distingue do nome da empresa — aí quem segura é a instrução e o formato (campo só de empresa).
const semCaixa = (s: string): string => s.replace(/\p{L}/gu, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const PALAVRA = String.raw`[A-ZÀ-Ý][\p{L}'’.-]+`;
const NOME = `${PALAVRA}(?:\\s+(?:(?:d[aeo]s?|e)\\s+)?${PALAVRA}){0,6}`;
const TRATAMENTO = new RegExp(`((?<![\\p{L}])(?:${['sr', 'sra', 'dr', 'dra'].map((t) => `${semCaixa(t)}\\.?`).join('|')}|${['senhor', 'senhora', 'doutor', 'doutora', 'dona'].map(semCaixa).join('|')})\\s+)${NOME}`, 'gu');
const ROTULOS = [
  'nome',
  'representado por',
  'representada por',
  'assinado por',
  'recebido por',
  'recebida por',
  'fiador',
  'fiadora',
  'fiadores',
  'responsável',
  'responsavel',
  'responsável técnico',
  'responsável técnica',
  'técnico',
  'técnica',
  'fiscal',
  'sócio',
  'sócia',
  'proprietário',
  'proprietária',
  'testemunha',
];
const ROTULO_DE_NOME = new RegExp(
  `((?<![\\p{L}])(?:${[...ROTULOS]
    .sort((a, b) => b.length - a.length)
    .map((r) => r.split(' ').map(semCaixa).join('\\s+'))
    .join('|')})\\s*:?\\s+)${NOME}`,
  'gu',
);
// O que começa com maiúscula depois do rótulo mas é cargo, órgão ou empresa, nunca pessoa.
const NAO_E_NOME = new RegExp(
  `^(?:${[
    'ltda', 'me', 'epp', 'eireli', 'técnico', 'técnica', 'tecnico', 'responsável', 'responsavel', 'legal', 'sanitário', 'sanitária', 'municipal', 'estadual', 'federal',
    'prefeitura', 'secretaria', 'vigilância', 'vigilancia', 'empresa', 'companhia', 'banco', 'crq', 'crea', 'crbio', 'crf', 'crmv', 'registro', 'loja', 'cnpj', 'da', 'do', 'de', 'data', 'fantasia', 'empresarial',
  ]
    .map(semCaixa)
    .join('|')})(?![\\p{L}])|(?<![\\p{L}])(?:${['ltda', 'eireli', 'imóveis', 'imoveis', 'seguradora', 'seguros', 'comércio', 'comercio', 'serviços', 'servicos', 'dedetizadora', 'restaurante'].map(semCaixa).join('|')})(?![\\p{L}])|S[./]\\s?A`,
  'u',
);

const semNomes = (t: string): string =>
  [TRATAMENTO, ROTULO_DE_NOME].reduce(
    (atual, re) => atual.replace(re, (tudo: string, antes: string) => (NAO_E_NOME.test(tudo.slice(antes.length)) ? tudo : `${antes}[nome]`)),
    t,
  );

const DUAS_OU_MAIS = new RegExp(`(?<![\\p{L}])${PALAVRA}(?:\\s+(?:(?:d[aeo]s?|e)\\s+)?${PALAVRA}){1,6}`, 'gu');
/**
 * O texto ainda pode trazer o nome de uma pessoa: duas palavras seguidas com inicial maiúscula que não são empresa, órgão nem
 * cargo. Só serve aos campos em que esse nome é comum (quem aluga, quem garante, o responsável técnico) — neles, na dúvida, o
 * trecho fica de fora da ficha e resta a página.
 */
export const possivelNome = (texto: string): boolean => [...texto.matchAll(DUAS_OU_MAIS)].some((m) => !NAO_E_NOME.test(m[0]));

/** O texto sem dado de pessoa: no lugar de cada um, a marca. */
export function semDadoDePessoa(texto: string): string {
  return semNomes(
    texto
      .replace(EMAIL, '[contato]')
      .replace(CPF_COM_ROTULO, 'CPF [documento]')
      .replace(CPF, '[documento]')
      .replace(ONZE_NUMEROS, (n) => (cpfValido(n) ? '[documento]' : n))
      .replace(OUTRO_DOCUMENTO, '[documento]')
      .replace(CEP, '[endereço]')
      .replace(VIA, '[endereço]')
      .replace(VIA_COM_NOME, '[endereço]')
      .replace(TELEFONE, '[contato]'),
  )
    .replace(/(\[(?:documento|endereço|contato|nome)\])(?:[\s,;–-]*\1)+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
