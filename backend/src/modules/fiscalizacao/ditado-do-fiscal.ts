import { ehDia } from '../../common/regras-escala';
import { foiContado, nomeDito, palavras } from '../dados-da-loja/ditado-na-conversa';
import { daPessoa } from '../governo/governo.textos';
import { DIAS_PARA_ARRUMAR } from './o-que-fazer';
import { ORGAOS, orgaoPeloNome, type Orgao } from './fiscalizacao.regras';
import { somarDias } from '../../common/data';

// O QUE CHEGA DA CONVERSA COM O MISTER (fase QF4): a pergunta e o que a pessoa contou da visita ou do papel, como a IA repassa. Funções puras: aqui se confere o formato e de
// onde veio cada coisa. O nome do fiscal, o que ele perguntou e o que ele pediu são os que a PESSOA disse nesta conversa (V132), e o vazio é sempre "não disse" (V134).
//
// O que alguém acha do fiscal ("ele é amigo do dono") não é da visita: não entra na anotação, na tarefa nem na pasta.

const texto = (v: unknown, max = 200): string => (typeof v === 'string' || typeof v === 'number' ? daPessoa(v, max) : '');
const daLista = <T extends string>(lista: readonly T[], v: unknown): T | null => lista.find((x) => x === texto(v).toLowerCase()) ?? null;
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ── a pergunta ──────────────────────────────────────────────────────────────

export const ASSUNTOS_DO_FISCAL = ['agora', 'papeis', 'pagar', 'pasta', 'minha_parte'] as const;
export type AssuntoDoFiscal = (typeof ASSUNTOS_DO_FISCAL)[number];
export interface PerguntaDoFiscal {
  assunto: AssuntoDoFiscal;
  orgao: Orgao | null;
  /** De qual papel se fala, com as palavras da pessoa. Vazio: o que mais pede. */
  papel: string;
}
/** O órgão pela lista ou, quando a IA manda o nome escrito ("a vigilância"), pelo nome. */
export const orgaoDito = (v: unknown): Orgao | null => {
  const t = texto(v, 80);
  const pelo = daLista(ORGAOS, t) ?? orgaoPeloNome(t);
  return pelo === 'outro' && semAcento(t) !== 'outro' ? null : pelo;
};
export function lerPerguntaDoFiscal(en: Readonly<Record<string, unknown>>): PerguntaDoFiscal {
  const papel = texto(en.qualPapelDoFiscal, 120);
  return { assunto: daLista(ASSUNTOS_DO_FISCAL, en.assuntoDoFiscal) ?? 'papeis', orgao: orgaoDito(en.orgaoDoFiscal), papel };
}

// ── de qual se fala ─────────────────────────────────────────────────────────

/** Não ajudam a achar nenhum: todo papel daqui é "o papel do fiscal". */
const VAZIAS = new Set(['papel', 'papeis', 'fiscal', 'fiscalizacao', 'para', 'pra', 'que', 'com', 'dos', 'das', 'uma', 'loja', 'esse', 'essa', 'aquele', 'aquela', 'pasta', 'prazo']);
const queDizem = (t: string): string[] => palavras(t).filter((p) => (p.length >= 3 || /\d/.test(p)) && !VAZIAS.has(p));
/** "etiqueta" acha "etiquetar", e "bombeiro" acha "bombeiros": a IA e a pessoa mudam o fim da palavra. */
const parecidas = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b.slice(0, -1)) || b.startsWith(a.slice(0, -1))));

export type Achado<X> = { x: X } | { nenhum: true } | { varios: X[] };
/**
 * O item de que a pessoa falou, entre os que ela vê. Vale o que tem TODAS as palavras ditas; se nenhum tem, o que tem mais delas, desde que seja um só. Sem palavra nenhuma,
 * o único da lista.
 */
export function acharPelasPalavras<X>(dito: string, itens: readonly X[], comoSeChama: (x: X) => string): Achado<X> {
  const l = queDizem(dito);
  if (!l.length) return itens.length === 1 ? { x: itens[0] } : itens.length ? { varios: [...itens] } : { nenhum: true };
  const conta = itens.map((x) => {
    const dele = queDizem(comoSeChama(x));
    return { x, n: l.filter((p) => dele.some((d) => parecidas(p, d))).length };
  });
  const maior = Math.max(0, ...conta.map((c) => c.n));
  if (!maior) return { nenhum: true };
  const melhores = conta.filter((c) => c.n === maior).map((c) => c.x);
  return melhores.length === 1 ? { x: melhores[0] } : { varios: melhores };
}

// ── o que a pessoa contou ───────────────────────────────────────────────────

export const TEXTOS_DO_FISCAL_DITADO = {
  orgao: 'Falta saber de onde é o fiscal. Pergunte se é da Vigilância Sanitária, do Procon, do Ministério do Trabalho, dos bombeiros, da prefeitura, da balança (Inmetro ou Ipem) ou de outro lugar, e mande em orgao.',
  nomeDeFora: 'O nome do fiscal tem de ser o que foi dito nesta conversa. Pergunte de novo e use as mesmas palavras.',
  matriculaDeFora: 'A matrícula tem de ser a que foi dita nesta conversa. Peça de novo, número por número.',
  perguntouDeFora: 'O que ele perguntou tem de ser o que a pessoa contou nesta conversa. Use as palavras dela.',
  pediuDeFora: 'O que ele pediu para arrumar tem de ser o que a pessoa contou nesta conversa. Uma coisa por linha, com as palavras dela.',
  pessoal: 'Isto não entra na visita: o que alguém acha do fiscal, ou a relação dele com alguém, não se anota. Mande só o que ele perguntou ou pediu, e não comente o resto.',
  comprido: 'Cada coisa tem até 200 letras. Escreva mais curto, ou separe em duas linhas.',
  muitas: 'São até 10 coisas por vez, uma por linha.',
  dia: 'Esse dia não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  diaQuePassou: 'A data para arrumar é de hoje em diante. Confirme com a pessoa.',
  nada: 'Não veio nada para anotar. Pergunte o nome e a matrícula do fiscal, o que ele perguntou, ou se ele já foi embora, e mande só o que a pessoa disser.',
  semPedido: 'Falta dizer o que é para arrumar. Pergunte e mande em pediu, uma coisa por linha.',
} as const;
const T = TEXTOS_DO_FISCAL_DITADO;
type OuErro<X> = X | { erro: string };

// O que ele manda arrumar usa as mesmas palavras de outro jeito: "matéria-prima", "sal grosso", "limpar por fora", "a garrafa do cafezinho". Por isso as que servem para as
// duas coisas só contam com o que as liga a uma pessoa.
const RELACAO: readonly RegExp[] = [
  /\b(?:amig[oa]s?|parentes?|cunhad[oa]s?|compadres?|propinas?|suborn\w*|corrupt\w*|grosserias?|mal[ -]educad\w*)\b/,
  /\bconhecid[oa]s? (?:do|da|de|dele|dela)\b|\bconhece (?:o|a) (?:dono|dona|chefe|patrao|patroa)\b/,
  // "é primo do gerente", "meu primo". A matéria-prima não é parente de ninguém.
  /(?<!materias?[ -])\bprim[oa]s? (?:d[aeo]s?|dele|dela)\b|\b(?:meu|minha|nosso|nossa|seu|sua) prim[oa]\b/,
  /^\W*(?:(?:me|ele|ela|pediu|quer|queria|quis|aceita|aceitou|um|uns|o)\s+)*cafezinhos?\W*$|\b(?:pedi\w*|quer|queria|quis|aceit\w*|oferec\w*|ganh\w*) (?:um |uns |o )?cafezinho/,
  /\b(?:pedi\w*|quer|queria|quis|pag\w*|acert\w*|cobr\w*|receb\w*|dar|deu|dinheiro|valor|algo|um) por fora\b|\bmolhar a mao d\w+/,
  // O jeito dele: a palavra sozinha ("é muito grosso"), ou dita de alguém ("o fiscal foi grosseiro").
  /^\W*(?:(?:ele|ela|que)\s+)?(?:(?:muito|bem|meio|tao|super|um|uma|e|foi)\s+)*(?:gross[oa]s?|grosseir[oa]s?|chat[oa]s?)\b/,
  /\b(?:ele|ela|fiscal|homem|mulher|cara|moco|moca|sujeito)(?: \w+){0,2} (?:e|era|foi|esta|estava|parece|parecia) (?:(?:muito|bem|meio|tao|super|um|uma)\s+)*(?:gross[oa]s?|grosseir[oa]s?|chat[oa]s?)\b/,
];
/** O que alguém acha do fiscal, ou da relação dele com a loja. */
export const falaDaRelacao = (t: string): boolean => {
  const s = semAcento(t).replace(/\s+/g, ' ').trim();
  return RELACAO.some((r) => r.test(s));
};

const LETRAS = 200;
const COISAS = 10;
/** Uma coisa por linha, como na lista da loja. */
export const asCoisas = (v: unknown): string[] =>
  (typeof v === 'string' ? v : '')
    .split(/\r?\n|;/)
    .map((x) => daPessoa(x.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, ''), LETRAS * 2))
    .filter(Boolean);

function oQuePediu(v: unknown, falas: readonly string[]): OuErro<{ l: string[] }> {
  const l = asCoisas(v);
  if (l.length > COISAS) return { erro: T.muitas };
  if (l.some((x) => x.length > LETRAS)) return { erro: T.comprido };
  if (l.some(falaDaRelacao)) return { erro: T.pessoal };
  return l.every((x) => foiContado(x, falas)) ? { l } : { erro: T.pediuDeFora };
}
/** Até quando arrumar: o dia dito ou, sem ele, o de sempre da tela. `hoje`: o da loja. */
function ateQuando(v: unknown, hoje: string): OuErro<{ ate: string }> {
  const dia = texto(v, 20);
  if (!dia) return { ate: somarDias(hoje, DIAS_PARA_ARRUMAR) };
  return !ehDia(dia) ? { erro: T.dia } : dia < hoje ? { erro: T.diaQuePassou } : { ate: dia };
}

/** Quem é o fiscal, como a pessoa disse. */
export interface FiscalDito { nome: string | null; matricula: string | null }
function quemE(o: Record<string, unknown>, falas: readonly string[]): OuErro<FiscalDito> {
  const [nome, matricula] = [texto(o.nomeDoFiscal, 120), texto(o.matricula, 40)];
  if (nome && falaDaRelacao(nome)) return { erro: T.pessoal };
  if (nome && !nomeDito(nome, falas)) return { erro: T.nomeDeFora };
  const so = (t: string): string => semAcento(t).replace(/[^a-z0-9]/g, '');
  if (matricula && (!so(matricula) || !falas.some((f) => so(f).includes(so(matricula))))) return { erro: T.matriculaDeFora };
  return { nome: nome || null, matricula: matricula || null };
}

export interface VisitaDitada extends FiscalDito { orgao: Orgao }
/** "O fiscal da vigilância está aqui". */
export function visitaDitada(v: unknown, falas: readonly string[]): OuErro<{ visita: VisitaDitada }> {
  const o = objeto(v);
  const orgao = orgaoDito(o.orgao);
  if (!orgao) return { erro: T.orgao };
  const q = quemE(o, falas);
  return 'erro' in q ? q : { visita: { orgao, ...q } };
}

export interface AnotacaoDitada extends FiscalDito { perguntou: string | null; saiu: boolean }
/** O que se anota de uma visita que já está aberta. */
export function anotacaoDitada(v: unknown, falas: readonly string[]): OuErro<{ anotacao: AnotacaoDitada }> {
  const o = objeto(v);
  const q = quemE(o, falas);
  if ('erro' in q) return q;
  const perguntou = texto(o.perguntou, 300);
  if (perguntou && falaDaRelacao(perguntou)) return { erro: T.pessoal };
  if (perguntou && !foiContado(perguntou, falas)) return { erro: T.perguntouDeFora };
  const saiu = daLista(['sim', 'nao'] as const, semAcento(texto(o.foiEmbora))) === 'sim';
  return q.nome || q.matricula || perguntou || saiu ? { anotacao: { ...q, perguntou: perguntou || null, saiu } } : { erro: T.nada };
}

/** `ate` nulo: ele não pediu nada. */
export interface OrientacaoDitada { orgao: Orgao | null; pediu: string[]; ate: string | null }
/** "Só olhou e foi embora". O órgão vazio é o da visita aberta. */
export function orientacaoDitada(v: unknown, falas: readonly string[], hoje: string): OuErro<{ orientacao: OrientacaoDitada }> {
  const o = objeto(v);
  const p = oQuePediu(o.pediu, falas);
  if ('erro' in p) return p;
  const a = ateQuando(o.ate, hoje);
  if ('erro' in a) return a;
  return { orientacao: { orgao: orgaoDito(o.orgao), pediu: p.l, ate: p.l.length ? a.ate : null } };
}

/** O que o presidente passa à loja. */
export function tarefasDitadas(v: unknown, falas: readonly string[], hoje: string): OuErro<{ pediu: string[]; ate: string }> {
  const o = objeto(v);
  const p = oQuePediu(o.pediu, falas);
  if ('erro' in p) return p;
  if (!p.l.length) return { erro: T.semPedido };
  const a = ateQuando(o.ate, hoje);
  return 'erro' in a ? a : { pediu: p.l, ate: a.ate };
}

/** De qual papel, de qual ponto e de qual compra se fala, e a foto pelo número. */
export const qualPapelDito = (v: unknown): string => texto(objeto(v).papel, 120);
export const qualPontoDito = (v: unknown): string => texto(objeto(v).oQueFicouPronto, 200);
export const qualCompraDita = (v: unknown): string => texto(objeto(v).compra, 160);
export const orgaoDoDitado = (v: unknown): Orgao | null => orgaoDito(objeto(v).orgao);
export function fotoDita(v: unknown): number | null {
  const n = /\d{1,4}/.exec(texto(objeto(v).foto, 20));
  return n ? Number(n[0]) : null;
}

// ── o que não fica com o Mister ─────────────────────────────────────────────

const O_FISCAL = /\b(?:o|a|os|as|um|uma|do|da|dos|das|ao|pro|pra|esse|essa|este|esta|aquele|aquela|tal)\s+(?:(?:fiscal|fiscais)(?! de (?:caixa|loja|salao|patio|frente)\b)|bombeiros?|inspetor[ae]?s?|agente da vigilancia)\b/;
const O_AUTO = /\bautos? de infracao\b|\bauto d[aoe]s? (?:vigilancia|procon|prefeitura|fiscal|ministerio|bombeiros?)\b|\bmultas? (?:d[aoe]s? )?(?:vigilancia|procon|prefeitura|fiscal|ministerio do trabalho|bombeiros?|inmetro|ipem)\b|\bdefesa (?:d[ao] )?(?:auto|multa|vigilancia|procon)\b/;
/** Fala do fiscal, ou do papel que ele deixou? A nota, o cupom e o documento fiscal não são isso. */
export const falaDoFiscal = (t: string | null | undefined): boolean => {
  const s = semAcento(String(t ?? '')).replace(/\s+/g, ' ');
  return O_FISCAL.test(s) || O_AUTO.test(s);
};
const AMIGO_DE_ALGUEM = /\b(?:ele|ela)\b[^.!?]{0,30}\b(?:amig|parente|prim|cunhad|compadre|conhecid)\w* d[aeo] (?:dono|dona|chefe|patrao|patroa|presidente|gerente)\b/;
/** Na memória, que vai a toda conversa da empresa, não fica isso nem "ele é amigo do dono", que é como se fala dele. */
export const naoSeAnotaDoFiscal = (t: string): boolean => falaDoFiscal(t) || AMIGO_DE_ALGUEM.test(semAcento(t).replace(/\s+/g, ' '));
