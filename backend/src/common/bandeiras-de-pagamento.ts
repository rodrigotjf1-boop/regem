import { BadRequestException } from '@nestjs/common';

// AS BANDEIRAS ACEITAS EM CADA FORMA DE PAGAMENTO (protótipo `mockups/regem-bandeiras-pagamento.html`, aprovado pelo dono em
// 03/12/2026 com as recomendadas — BP-1 a BP-7 —, mais o detalhe dele: "tem casos de cadastro de vale 'alimentação', porém entra
// também na categoria vale"). A loja marca as bandeiras em Financeiro › Formas de pagamento (a coluna `forma_pagamento.bandeiras`,
// que já existia só para o cartão); o atendente do WhatsApp responde por elas. Aqui fica a regra única: a lista que a tela
// oferece, a conferência do que a tela grava (BP-3) e a resposta "passa / não passa / não informado" (BP-4, BP-5).

/** As bandeiras de cartão que a tela oferece (crédito e débito) — as 5 de antes. */
export const BANDEIRAS_DE_CARTAO = ['Visa', 'Mastercard', 'Elo', 'Amex', 'Hipercard'] as const;
/** As bandeiras de vale que a tela oferece (refeição e alimentação: o tipo "Vale" vale para os dois) — BP-2. */
export const BANDEIRAS_DE_VALE = ['Alelo', 'Pluxee (antiga Sodexo)', 'Ticket', 'VR', 'Ben', 'Caju', 'Flash', 'iFood Benefícios', 'Swile', 'VeroCard'] as const;
/** "Outra bandeira": até 30 letras e até 30 bandeiras por forma (BP-3). */
export const BANDEIRA_MAX_LETRAS = 30;
export const BANDEIRAS_MAX_POR_FORMA = 30;

/** Os tipos de forma que têm bandeira (o tipo da forma de pagamento → o grupo). */
export function grupoDoTipo(tipo: unknown): 'cartao' | 'vale' | null {
  return tipo === 'credito' || tipo === 'debito' ? 'cartao' : tipo === 'vr' ? 'vale' : null;
}

const palavras = (v: unknown): string[] =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Os nomes de cada bandeira conhecida (a chave e o grupo): o nome antigo confere com o novo (Sodexo → Pluxee) e o nome
 * comprido com o curto ("Ben Visa Vale" → Ben, "Alelo Refeição" → Alelo). Os de vários nomes vêm antes dos de um.
 */
const CONHECIDAS: { chave: string; grupo: 'cartao' | 'vale'; nomes: string[] }[] = [
  { chave: 'pluxee', grupo: 'vale', nomes: ['pluxee', 'sodexo'] },
  { chave: 'alelo', grupo: 'vale', nomes: ['alelo'] },
  { chave: 'ticket', grupo: 'vale', nomes: ['ticket'] },
  { chave: 'vr', grupo: 'vale', nomes: ['vr beneficios', 'vr'] },
  { chave: 'ben', grupo: 'vale', nomes: ['ben visa vale', 'visa vale', 'ben'] },
  { chave: 'caju', grupo: 'vale', nomes: ['caju'] },
  { chave: 'flash', grupo: 'vale', nomes: ['flash'] },
  { chave: 'ifood beneficios', grupo: 'vale', nomes: ['ifood beneficios', 'ifood'] },
  { chave: 'swile', grupo: 'vale', nomes: ['swile'] },
  { chave: 'verocard', grupo: 'vale', nomes: ['verocard', 'vero card'] },
  { chave: 'up', grupo: 'vale', nomes: ['up brasil'] },
  { chave: 'visa', grupo: 'cartao', nomes: ['visa'] },
  { chave: 'mastercard', grupo: 'cartao', nomes: ['mastercard', 'master card', 'master'] },
  { chave: 'elo', grupo: 'cartao', nomes: ['elo'] },
  { chave: 'amex', grupo: 'cartao', nomes: ['american express', 'amex'] },
  { chave: 'hipercard', grupo: 'cartao', nomes: ['hipercard', 'hiper card', 'hiper'] },
  { chave: 'diners', grupo: 'cartao', nomes: ['diners club', 'diners'] },
  { chave: 'cabal', grupo: 'cartao', nomes: ['cabal'] },
];

/** As palavras que dizem a FORMA, não a bandeira ("vale", "cartão de crédito"): sobrando só elas, não há bandeira. */
const DA_FORMA = new Set(['vale', 'refeicao', 'alimentacao', 'cartao', 'credito', 'debito', 'de', 'do', 'da', 'no', 'na', 'o', 'a']);

const contem = (p: string[], nome: string[]): number => {
  for (let i = 0; i + nome.length <= p.length; i++) if (nome.every((w, j) => p[i + j] === w)) return i;
  return -1;
};

/**
 * A bandeira pelo nome: a chave para comparar e o grupo (cartão ou vale) quando é conhecida. "Pluxee (antiga Sodexo)" e
 * "sodexo" dão a mesma chave; "Alelo" e "alelo refeição" também. Nome desconhecido compara pelas palavras (sem acento, sem
 * maiúscula); só palavras da forma ("vale", "cartão") = não é bandeira (null).
 */
export function bandeiraPeloNome(nome: unknown): { chave: string; grupo: 'cartao' | 'vale' | null } | null {
  const p = palavras(nome);
  if (!p.length) return null;
  let melhor: { pos: number; tam: number; chave: string; grupo: 'cartao' | 'vale' } | null = null;
  for (const b of CONHECIDAS)
    for (const n of b.nomes) {
      const nw = n.split(' ');
      const pos = contem(p, nw);
      if (pos >= 0 && (!melhor || pos < melhor.pos || (pos === melhor.pos && nw.length > melhor.tam))) melhor = { pos, tam: nw.length, chave: b.chave, grupo: b.grupo };
    }
  if (melhor) return { chave: melhor.chave, grupo: melhor.grupo };
  const resto = p.filter((w) => !DA_FORMA.has(w));
  return resto.length ? { chave: resto.join(' '), grupo: null } : null;
}

/**
 * A lista que a tela grava (BP-3), conferida ANTES de gravar: lista de textos, cada um com 1 a 30 letras, até 30, sem repetir
 * (sem contar acento e maiúscula). Ausente → `undefined` (o salvar mantém); fora da regra → 400 com o motivo.
 */
export function bandeirasDoCadastro(v: unknown): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new BadRequestException('Bandeiras inválidas: mande a lista das bandeiras aceitas.');
  const saida: string[] = [];
  const vistas = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string' || !item.trim()) throw new BadRequestException('Bandeira em branco: escreva o nome ou tire da lista.');
    const nome = item.trim().replace(/\s+/g, ' ');
    if (nome.length > BANDEIRA_MAX_LETRAS) throw new BadRequestException(`A bandeira "${nome.slice(0, 40)}" passa de ${BANDEIRA_MAX_LETRAS} letras.`);
    const chave = palavras(nome).join(' ');
    if (vistas.has(chave)) throw new BadRequestException(`A bandeira "${nome}" está repetida na lista.`);
    vistas.add(chave);
    saida.push(nome);
  }
  if (saida.length > BANDEIRAS_MAX_POR_FORMA) throw new BadRequestException(`Até ${BANDEIRAS_MAX_POR_FORMA} bandeiras por forma de pagamento.`);
  return saida;
}

/** Uma forma de pagamento com bandeira, como o atendente lê: o nome da loja, o grupo e as aceitas ([] = a loja não informou). */
export type FormaComBandeiras = { forma: string; grupo: 'cartao' | 'vale'; aceitas: string[] };
export type ResultadoDaBandeira = 'passa' | 'naoPassa' | 'naoInformado';
export type BandeiraConferida = {
  perguntada: string;
  resultado: ResultadoDaBandeira;
  formas: { forma: string; resultado: ResultadoDaBandeira; aceitas?: string[] }[];
};

/**
 * "Passa o Alelo?" pelas formas da loja (BP-4, BP-5): a bandeira conhecida olha só as formas do grupo dela (o Alelo, os vales —
 * refeição E alimentação; o Amex, os cartões); a desconhecida olha todas. Por forma: lista vazia = `naoInformado`; na lista =
 * `passa`; fora da lista = `naoPassa` (com as aceitas, para o atendente dizer as que passam). No todo: alguma passa → `passa`;
 * senão alguma sem lista → `naoInformado`; senão `naoPassa` — também quando a loja não tem forma nenhuma do grupo dela.
 * Pergunta que não é bandeira ("vale", "cartão") → null.
 */
export function conferirBandeira(pergunta: unknown, formas: FormaComBandeiras[]): BandeiraConferida | null {
  const b = bandeiraPeloNome(pergunta);
  if (!b) return null;
  const perguntada = String(pergunta).trim().slice(0, 40);
  const doGrupo = formas.filter((f) => !b.grupo || f.grupo === b.grupo);
  const porForma = doGrupo.map((f) => {
    if (!f.aceitas.length) return { forma: f.forma, resultado: 'naoInformado' as const };
    const passa = f.aceitas.some((a) => bandeiraPeloNome(a)?.chave === b.chave);
    return passa ? { forma: f.forma, resultado: 'passa' as const } : { forma: f.forma, resultado: 'naoPassa' as const, aceitas: f.aceitas };
  });
  const resultado: ResultadoDaBandeira = porForma.some((f) => f.resultado === 'passa')
    ? 'passa'
    : porForma.some((f) => f.resultado === 'naoInformado')
      ? 'naoInformado'
      : 'naoPassa';
  return { perguntada, resultado, formas: porForma };
}
