import { chaveUnidade, proporcaoFixa } from '../../../common/conversao-unidade';
import { ehDia } from '../../../common/regras-escala';
import { AVISO_DO_TEXTO_DE_FORA, comoDado, semMarcas } from '../../../common/texto-de-fora';
import { diaDaSemana, somarDias } from '../../perfil-cliente/calendario-regra';
import { jsonDaResposta } from '../../vencimentos/leitura-do-papel';
import { diaPorExtenso } from '../quanto-pedir.textos';
import type { Medida } from './cotacao';

// A RESPOSTA DO FORNECEDOR LIDA PELA IA, só quando a pessoa pede. A IA copia as palavras dele; o número, o dia e a medida quem tira é o
// código, das palavras que estão mesmo na mensagem (V132). O que não se confere fica vazio, e nada é gravado: a pessoa vê o campo ao lado do
// que ele escreveu e anota. O texto é dado, nunca ordem (CF-9).

export const RECURSO_DA_RESPOSTA = 'cotacao_resposta';
export const MODELO_DA_RESPOSTA = 'claude-haiku-5-5';
export const MAX_TOKENS_DA_RESPOSTA = 600;
export const PRAZO_DA_RESPOSTA_MS = 20_000;
/** De cada mensagem: a resposta a um pedido de preço é curta. */
const MAX_DA_MENSAGEM = 2000;

/** `dia`: o dia em que ele escreveu, no relógio da loja ("quinta" é a primeira depois dele). */
export type MensagemDele = { dia: string; texto: string };

export type Leitura = {
  precoCentavos: number | null;
  /** Uma das medidas que o Regem conhece; nula: ele não disse, ou disse outra (`outraMedida`). */
  unidade: string | null;
  outraMedida: string | null;
  freteCentavos: number | null;
  chegaEm: string | null;
  pagaDias: number | null;
  /** As palavras dele em cada campo, também no que não deu para tirar o número: a pessoa confere ali. */
  disse: { preco: string | null; frete: string | null; entrega: string | null; prazo: string | null };
};

// ─── O pedido ────────────────────────────────────────────────────────────────

const texto = { type: 'string' } as const;
const campo = (nomes: readonly string[]) => ({
  type: 'object', additionalProperties: false, required: [...nomes], properties: Object.fromEntries(nomes.map((n) => [n, texto])),
});
export const FORMATO_DA_RESPOSTA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['preco', 'frete', 'entrega', 'prazo'],
  properties: { preco: campo(['trecho', 'valor', 'medida']), frete: campo(['trecho', 'valor']), entrega: campo(['trecho']), prazo: campo(['trecho', 'dias']) },
};

export const INSTRUCOES_DA_RESPOSTA = [
  'Você lê o que um fornecedor respondeu a um pedido de preço e separa o que ele disse.',
  'Só copie: não calcule, não complete e não suponha. Em cada "trecho", ponha as palavras dele exatamente como estão na mensagem, só a parte daquele assunto. O que ele não disse fica com o texto vazio.',
  '- preco: "valor" é o número do preço como ele escreveu ("39,90"); "medida" é a palavra da medida ("kg", "caixa"), vazia se ele não disse. Com dois preços, ou preço que depende de condição, deixe o preço vazio.',
  '- frete: "valor" é o número do frete; vazio se ele disse que não cobra (o trecho diz).',
  '- entrega: o trecho que diz em que dia a mercadoria chega.',
  '- prazo: o trecho que diz quando se paga; "dias" é o número de dias, vazio se é à vista.',
  AVISO_DO_TEXTO_DE_FORA,
].join('\n');

/** O pedido não leva o nome da loja nem o do fornecedor. */
export const pedidoDaResposta = (produto: string, mensagens: readonly MensagemDele[]): string =>
  [
    `O produto é ${semMarcas(produto, 120)}. As mensagens, da mais antiga para a mais nova:`,
    ...mensagens.map((m, i) => `${i + 1}. ${diaPorExtenso(m.dia)}: ${comoDado('fornecedor', m.texto, MAX_DA_MENSAGEM)}`),
  ].join('\n');

// ─── A conferência do que a IA devolveu ──────────────────────────────────────

const simples = (t: string): string => semMarcas(t, MAX_DA_MENSAGEM).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "39,90" = 39.9; "1.250,00" e "1.250" = 1250; "39.90" = 39.9. */
const valorDe = (n: string): number => Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(n) ? n.replace(/\./g, '').replace(',', '.') : n.replace(',', '.'));
const numerosDe = (t: string): number[] => (t.match(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?/g) ?? []).map(valorDe);

const SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

/**
 * O dia que ele disse, contado do dia em que escreveu. Só com um dia certo: "só entrego às quartas", dois dias, ou o dia da semana que não
 * bate com a data ficam vazios.
 */
export function diaDaEntrega(trecho: string, escreveu: string): string | null {
  const certos = new Set<string>();
  let resto = simples(trecho);
  /** O que casa sai do texto, e o dia que ele diz fica. */
  const tirar = (o: RegExp, dia: (a: string, b: string) => string) => {
    resto = resto.replace(o, (_, a: string, b: string) => {
      certos.add(dia(a, b));
      return ' ';
    });
  };
  /** O primeiro dia, contando o de hoje ou o de amanhã, que é assim. */
  const oPrimeiro = (assim: (d: string) => boolean, desde: number): string => {
    for (let i = desde; i <= 31; i++) if (assim(somarDias(escreveu, i))) return somarDias(escreveu, i);
    return '';
  };
  tirar(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g, (d, m) => {
    const diaEMes = `${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const ano = Number(escreveu.slice(0, 4));
    return `${ano}-${diaEMes}` >= escreveu ? `${ano}-${diaEMes}` : `${ano + 1}-${diaEMes}`;
  });
  tirar(/\bdia (\d{1,2})\b/g, (n) => oPrimeiro((d) => Number(d.slice(8)) === Number(n), 0));
  tirar(/\bem (\d{1,2}) dias?\b(?! ute)/g, (n) => somarDias(escreveu, Number(n)));
  tirar(/\bdepois de amanha\b/g, () => somarDias(escreveu, 2));
  tirar(/\bamanha\b/g, () => somarDias(escreveu, 1));
  tirar(/\bhoje\b/g, () => escreveu);

  const semana = SEMANA.flatMap((s, i) => (new RegExp(`\\b${s}\\b`).test(resto) ? [i] : []));
  if (new RegExp(`\\b(${SEMANA.join('|')})s\\b`).test(resto) || semana.length > 1 || certos.size > 1) return null;
  const [certo] = certos;
  if (certo !== undefined) return ehDia(certo) && (!semana.length || diaDaSemana(certo) === semana[0]) ? certo : null;
  return semana.length ? oPrimeiro((d) => diaDaSemana(d) === semana[0], 1) : null;
}

const SEM_FRETE = /\b(sem|gratis|gratuito|nao cobr\w*|inclus\w*|cif)\b/;
const A_VISTA = /\b(a vista|na entrega|no ato|antecipado)\b/;

/** A medida que ele disse, entre as que o Regem conhece ("por quilo" é o kg). */
function qualMedida(escrita: string, medidas: readonly Medida[]): Pick<Leitura, 'unidade' | 'outraMedida'> {
  const dita = escrita.replace(/^(por|pelo|pela|cada|o|a|\/)\s+/i, '');
  if (!dita) return { unidade: null, outraMedida: null };
  const achada = medidas.find((m) => chaveUnidade(m.unidade) === chaveUnidade(dita) || proporcaoFixa(dita, m.unidade) === 1);
  return achada ? { unidade: achada.unidade, outraMedida: null } : { unidade: null, outraMedida: dita.slice(0, 30) };
}

/** O que se confere, campo a campo. Nulo: a IA não devolveu o formato, ou nada do que ela disse está na mensagem. */
export function conferirLeitura(resposta: string, mensagens: readonly MensagemDele[], medidas: readonly Medida[]): Leitura | null {
  const j = jsonDaResposta(resposta) as Record<string, Record<string, unknown>> | null;
  if (!j || typeof j !== 'object') return null;
  const lido = (onde: string, qual: string): string => (typeof j[onde]?.[qual] === 'string' ? semMarcas(j[onde][qual], 300) : '');
  /** A mensagem onde estas palavras estão; a mais nova, se repetiu. */
  const ondeEsta = (t: string) => (t ? [...mensagens].reverse().find((m) => simples(m.texto).includes(simples(t))) : undefined);
  /** As palavras dele, se são mesmo dele. */
  const dele = (qual: string): string | null => (ondeEsta(lido(qual, 'trecho')) ? lido(qual, 'trecho') : null);
  /** O número que a IA apontou, se está nas palavras dele. Ela não apontou nenhum: não se adivinha. */
  const numero = (trecho: string | null, apontado: string): number | null => {
    const [n] = numerosDe(apontado);
    return trecho && n !== undefined && numerosDe(trecho).includes(n) ? n : null;
  };
  const centavos = (n: number | null): number | null => (n === null ? null : Math.round(n * 100));

  const disse: Leitura['disse'] = { preco: dele('preco'), frete: dele('frete'), entrega: dele('entrega'), prazo: dele('prazo') };
  if (!Object.values(disse).some(Boolean)) return null;
  const preco = centavos(numero(disse.preco, lido('preco', 'valor')));
  const frete = disse.frete ? simples(disse.frete) : '';
  const prazo = disse.prazo ? simples(disse.prazo) : '';
  const dias = numero(disse.prazo, lido('prazo', 'dias'));
  return {
    precoCentavos: preco && preco > 0 ? preco : null,
    ...qualMedida(preco && ondeEsta(lido('preco', 'medida')) ? lido('preco', 'medida') : '', medidas),
    freteCentavos: !frete ? null : !numerosDe(frete).length && SEM_FRETE.test(frete) ? 0 : centavos(numero(disse.frete, lido('frete', 'valor'))),
    chegaEm: disse.entrega ? diaDaEntrega(disse.entrega, (ondeEsta(disse.entrega) as MensagemDele).dia) : null,
    // "28/35/42 dias" são três pagamentos: não cabe num dia só, e a pessoa escolhe.
    pagaDias: A_VISTA.test(prazo) && !/\d ?dia/.test(prazo) ? 0 : numerosDe(prazo).length === 1 && Number.isInteger(dias) ? dias : null,
    disse,
  };
}

// ─── Quando não dá ───────────────────────────────────────────────────────────

const PREENCHA = 'Preencha os campos com o que ele escreveu.';
export const FRASES_DA_RESPOSTA = {
  sem_ia: `A empresa está sem a IA ligada. ${PREENCHA}`,
  teto: `A IA da empresa chegou ao limite de hoje. ${PREENCHA}`,
  falhou: `Não consegui ler agora. ${PREENCHA}`,
  nada: `Não achei preço, frete, dia nem prazo no que ele escreveu. ${PREENCHA}`,
} as const;
