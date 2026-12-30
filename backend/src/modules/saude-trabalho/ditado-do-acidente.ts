import { ehDia } from '../../common/regras-escala';
import { foiContado, horaDita, mesmoNome, nomeDito, palavras } from '../dados-da-loja/ditado-na-conversa';
import { daPessoa } from '../governo/governo.textos';
import type { FichaDto } from './dto/acidente.dto';
import { nomes } from './frases-da-saude';
import { COM_O_EQUIPAMENTO, ehParteDoCorpo, type ComOEquipamento, type ParteDoCorpo } from './regras-da-saude';
import { naoCabeNaFicha } from './so-datas';

// O QUE CHEGA DA CONVERSA COM O MISTER (fase SS4): a pergunta, o acidente que alguém conta e as respostas da ficha, como a IA repassa. Funções puras: aqui
// se confere o formato e de onde veio cada coisa. O nome e o que aconteceu são os que a PESSOA disse nesta conversa (V132), o vazio é sempre "não disse"
// (V134) e o que não cabe na ficha é recusado antes de a pessoa ver o botão, sem repetir a palavra.

/** Até onde a ficha escreve cada resposta. São as mesmas medidas da tela (`TAMANHOS`, em `dto/acidente.dto.ts`). */
export const MAIOR_NO_DITADO = { onde: 120, fazia: 300, viu: 80, atendidaOnde: 80 } as const;
type Escrita = keyof typeof MAIOR_NO_DITADO;

const texto = (v: unknown, max = 200): string => (typeof v === 'string' || typeof v === 'number' ? daPessoa(v, max) : '');
const daLista = <T extends string>(lista: readonly T[], v: unknown): T | null => lista.find((x) => x === texto(v).toLowerCase()) ?? null;
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ─── A pergunta ──────────────────────────────────────────────────────────────

export const ASSUNTOS_DA_SAUDE = ['equipe', 'loja', 'acidentes', 'maquina', 'canal'] as const;
export type AssuntoDaSaude = (typeof ASSUNTOS_DA_SAUDE)[number];
/** Os itens da parte Loja, com a chave da tela. */
export const ITENS_DA_LOJA = ['programa', 'maquina', 'nomeacao', 'moto', 'saida', 'mural', 'banheiro', 'frio'] as const;
export type ItemPerguntado = (typeof ITENS_DA_LOJA)[number];
export interface PerguntaDaSaude {
  assunto: AssuntoDaSaude;
  /** De quem se fala: alguém da equipe, ou quem se machucou. */
  quem: string;
  item: ItemPerguntado | null;
}
export function lerPerguntaDaSaude(en: Readonly<Record<string, unknown>>): PerguntaDaSaude {
  const [quem, item] = [texto(en.quemDaEquipe, 120), daLista(ITENS_DA_LOJA, en.itemDaLoja)];
  // Sem o assunto, o campo que veio diz qual é.
  return { assunto: daLista(ASSUNTOS_DA_SAUDE, en.assuntoDaSaude) ?? (item ? 'loja' : 'equipe'), quem, item };
}

// ─── As pessoas ──────────────────────────────────────────────────────────────

export interface Alguem {
  id: string;
  nome: string;
}
export type Achada<P extends Alguem> = { pessoa: P } | { nenhuma: true } | { varias: P[] } | { deFora: true };
const EU = /^eu( mesm[oa])?$/;
/** Os pedaços do nome que foram ditos nesta conversa. "Dos" e "das" não são nome de ninguém. */
const oQueDisseram = (nome: string, falas: readonly string[]): string[] => {
  const ditas = new Set(falas.flatMap(palavras));
  return palavras(nome).filter((p) => p.length >= 3 && p !== 'dos' && p !== 'das' && ditas.has(p));
};
/**
 * De quem se fala, entre as pessoas que a tela mostraria. `falas`: o que foi dito nesta conversa, de onde o nome tem de vir. Nulo: a consulta só lê, e
 * aceita o nome como a IA o mandou.
 *
 * A IA costuma completar o nome que leu numa consulta ("bia" vira "Bia Rocha"). Vale quando o pedaço dito só serve para uma pessoa: com duas Bias, pergunta.
 */
export function acharPessoa<P extends Alguem>(dito: string, pessoas: readonly P[], falas: readonly string[] | null, euId: string | null): Achada<P> {
  if (EU.test(semAcento(dito))) {
    const eu = pessoas.find((p) => p.id === euId);
    return eu ? { pessoa: eu } : { nenhuma: true };
  }
  const achadas = pessoas.filter((p) => mesmoNome(dito, p.nome));
  const iguais = achadas.filter((p) => semAcento(p.nome) === semAcento(dito));
  const [uma, outra] = iguais.length === 1 ? iguais : achadas;
  if (!uma) return { nenhuma: true };
  if (outra) return { varias: achadas };
  if (falas === null || uma.id === euId || nomeDito(dito, falas)) return { pessoa: uma };
  const ditos = oQueDisseram(uma.nome, falas);
  if (!ditos.length) return { deFora: true };
  const servem = pessoas.filter((p) => ditos.every((d) => palavras(p.nome).includes(d)));
  return servem.length === 1 ? { pessoa: uma } : { varias: servem };
}
/** "Bia Souza e Bia Lima", para a pessoa escolher. */
export const osNomes = (l: readonly Alguem[]): string => nomes(l.slice(0, 8).map((p) => p.nome));

// ─── O acidente ──────────────────────────────────────────────────────────────

export const TEXTOS_DO_ACIDENTE_DITADO = {
  quem: 'Falta saber quem se machucou. Pergunte e mande o nome em quem.',
  quemDeFora: 'O nome tem de ser o que foi dito nesta conversa. Pergunte de novo e use as mesmas palavras.',
  naoAchei: 'Não achei essa pessoa entre os empregados desta loja. Confirme o nome. De cliente não se abre ficha de acidente. Quem trabalha sem ser empregado (PJ, MEI, diarista) também não tem: se for o caso, diga para falar com o contador hoje.',
  varias: (quais: string): string => `Há mais de uma pessoa com esse nome: ${quais}. Pergunte qual.`,
  dia: 'Esse dia não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  diaQueNaoChegou: 'Esse dia ainda não chegou. Confirme com a pessoa em que dia foi.',
  hora: 'Não entendi a hora. Confirme com a pessoa e mande no formato HH:MM.',
  horaQueNaoChegou: 'Essa hora ainda não chegou hoje. Pergunte em que dia foi e mande o dia também.',
  deFora: (campo: Escrita): string => `O que vai na ficha tem de ser o que a pessoa contou nesta conversa. No campo ${campo}, use as palavras dela, ou deixe vazio.`,
  saude: (campo: Escrita): string => `A ficha não guarda o que o médico disse, nem o que a pessoa tem ou tomou. Tire isso do campo ${campo} e mande de novo, sem repetir a palavra.`,
  culpa: (campo: Escrita): string => `A ficha diz o que falhou, e não de quem foi a culpa. Tire isso do campo ${campo} e mande de novo.`,
  nada: 'Não veio nenhuma resposta para guardar. Pergunte o que falta e mande só o que a pessoa disser.',
} as const;
const T = TEXTOS_DO_ACIDENTE_DITADO;

/** As respostas que a ficha aceita, só as que vieram. */
export type RespostasDitadas = Omit<FichaDto, 'versao'>;
/** O dia e a hora de agora, no relógio da loja. */
export interface NoRelogioDaLoja {
  hoje: string;
  hora: string;
}
type OuErro<X> = X | { erro: string };

/** Uma linha do que aconteceu, com as palavras de quem contou. Nula: não disse. */
function escrita(campo: Escrita, v: unknown, falas: readonly string[]): OuErro<{ t: string | null }> {
  const t = texto(v, MAIOR_NO_DITADO[campo]);
  if (t.length < 2) return { t: null };
  const nao = naoCabeNaFicha(t);
  if (nao) return { erro: nao.porque.includes('saude') ? T.saude(campo) : T.culpa(campo) };
  return foiContado(t, falas) ? { t } : { erro: T.deFora(campo) };
}

/** O lado do corpo a IA não adivinha: sem "direita" ou "esquerda" na conversa, a pergunta continua por responder. */
function aParte(v: unknown, falas: readonly string[]): ParteDoCorpo | null {
  const t = texto(v, 40).toLowerCase();
  if (!ehParteDoCorpo(t)) return null;
  const lado = /_(direit|esquerd)[oa]$/.exec(t)?.[1];
  return !lado || falas.some((f) => semAcento(f).includes(lado)) ? t : null;
}

/** O que veio em `acidente`, sem quem nem quando. */
function asRespostas(o: Record<string, unknown>, falas: readonly string[]): OuErro<{ r: RespostasDitadas }> {
  const r: RespostasDitadas = {};
  for (const campo of ['onde', 'fazia', 'viu', 'atendidaOnde'] as const) {
    const e = escrita(campo, o[campo], falas);
    if ('erro' in e) return e;
    if (e.t) r[campo] = e.t;
  }
  const as = horaDita(o.atendidaHora);
  if (as === 'invalida') return { erro: T.hora };
  if (as) r.atendidaHora = as;
  const dita = daLista(['sim', 'nao'] as const, semAcento(texto(o.atendida)));
  // "Levei ela na UPA" já é um sim. Um "não" não leva o lugar nem a hora.
  if (dita === 'nao') {
    delete r.atendidaOnde;
    delete r.atendidaHora;
    r.atendida = false;
  } else if (dita === 'sim' || r.atendidaOnde || r.atendidaHora) r.atendida = true;
  const parte = aParte(o.parte, falas);
  if (parte) r.parte = parte;
  const equipamento = daLista(Object.keys(COM_O_EQUIPAMENTO) as ComOEquipamento[], o.equipamento);
  if (equipamento) r.equipamento = equipamento;
  return { r };
}

/** O dia e a hora que a pessoa disse. `semDia`: de que dia é a hora, quando ela não disse o dia. */
function quando(o: Record<string, unknown>, agora: NoRelogioDaLoja, semDia: string): OuErro<{ dia: string | null; hora: string | null }> {
  const [dia, hora] = [texto(o.dia, 20), horaDita(o.hora)];
  if (hora === 'invalida') return { erro: T.hora };
  if (dia && !ehDia(dia)) return { erro: T.dia };
  if (dia > agora.hoje) return { erro: T.diaQueNaoChegou };
  if (hora && (dia || semDia) === agora.hoje && hora > agora.hora) return { erro: T.horaQueNaoChegou };
  return { dia: dia || null, hora };
}

export interface AcidenteDitado {
  pessoa: Alguem;
  dia: string;
  hora: string | null;
  respostas: RespostasDitadas;
}
/** O acidente que alguém contou, conferido. `pessoas`: as que o diálogo da tela oferece. Sem o dia, é o de hoje, e a mensagem mostra. */
export function acidenteDitado(v: unknown, falas: readonly string[], agora: NoRelogioDaLoja, pessoas: readonly Alguem[], euId: string | null): OuErro<{ acidente: AcidenteDitado }> {
  const o = objeto(v);
  const quem = texto(o.quem, 120);
  if (!quem) return { erro: T.quem };
  const p = acharPessoa(quem, pessoas, falas, euId);
  if ('nenhuma' in p) return { erro: T.naoAchei };
  if ('varias' in p) return { erro: T.varias(osNomes(p.varias)) };
  if ('deFora' in p) return { erro: T.quemDeFora };
  const q = quando(o, agora, agora.hoje);
  if ('erro' in q) return q;
  const r = asRespostas(o, falas);
  if ('erro' in r) return r;
  return { acidente: { pessoa: { id: p.pessoa.id, nome: p.pessoa.nome }, dia: q.dia ?? agora.hoje, hora: q.hora, respostas: r.r } };
}

/** As respostas de um caso que já existe, o do dia `doCaso`. O dia e a hora só mudam se a pessoa os disse. */
export function respostasDitadas(v: unknown, falas: readonly string[], agora: NoRelogioDaLoja, doCaso: string): OuErro<{ respostas: RespostasDitadas }> {
  const o = objeto(v);
  const q = quando(o, agora, doCaso);
  if ('erro' in q) return q;
  const r = asRespostas(o, falas);
  if ('erro' in r) return r;
  const respostas = { ...(q.dia ? { dia: q.dia } : {}), ...(q.hora ? { hora: q.hora } : {}), ...r.r };
  return Object.keys(respostas).length ? { respostas } : { erro: T.nada };
}

/** De quem é o caso que a pessoa completa: vazio, é o único que espera resposta. */
export const quemNoAcidente = (v: unknown): string => texto(objeto(v).quem, 120);

// ─── A tarefa da máquina ─────────────────────────────────────────────────────

/** De que tarefa se fala e para quem ela vai, como a IA mandou. */
export function tarefaDitada(v: unknown): { tarefa: string; paraQuem: string } {
  const o = objeto(v);
  return { tarefa: texto(o.tarefa, 160), paraQuem: texto(o.paraQuem, 120) };
}
