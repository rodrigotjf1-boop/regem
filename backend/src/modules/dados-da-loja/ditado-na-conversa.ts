import { ehDia } from '../../common/regras-escala';
import { telefoneCadastro } from '../../common/telefone-chave';
import { telefoneValido } from '../../common/validadores-br';
import { daPessoa } from '../governo/governo.textos';
import { POR_ONDE, PorOnde, QUEM, Quem, Quer } from './dados.regras';
import type { Aparelho, OQueHouve } from './vazamento.regras';

// O QUE CHEGA DA CONVERSA COM O MISTER (fase CD4): a pergunta, o pedido e o caso que o presidente ou o gerente ditam, como a IA repassa. Funções
// puras: aqui se confere o formato e de onde veio cada coisa. O nome, o telefone e o que houve são os que a PESSOA disse nesta conversa (V132): o que
// a IA completar sozinha não passa. O vazio é sempre "não disse" (V134), e a recusa diz o que perguntar.

// ── a pergunta ────────────────────────────────────────────────────────────────
export const ASSUNTOS_DOS_DADOS = ['pedidos', 'cameras', 'vazou', 'guarda', 'copia'] as const;
export type AssuntoDosDados = (typeof ASSUNTOS_DOS_DADOS)[number];
/** O que houve, com as palavras de quem conta. O caso guarda o mesmo em dois campos. */
export const O_QUE_HOUVE_DITO = ['celular', 'tablet', 'computador', 'whatsapp_clonado', 'pessoa_errada', 'outro'] as const;
export type OQueHouveDito = (typeof O_QUE_HOUVE_DITO)[number];
export const NO_CASO: Record<OQueHouveDito, { oQue: OQueHouve; aparelho: Aparelho | null }> = {
  celular: { oQue: 'aparelho', aparelho: 'celular' },
  tablet: { oQue: 'aparelho', aparelho: 'tablet' },
  computador: { oQue: 'aparelho', aparelho: 'computador' },
  whatsapp_clonado: { oQue: 'whatsapp', aparelho: null },
  pessoa_errada: { oQue: 'pessoa_errada', aparelho: null },
  outro: { oQue: 'outro', aparelho: null },
};

export interface PerguntaDosDados {
  /** Nulo: um pouco de cada. */
  assunto: AssuntoDosDados | null;
  /** O pedido ou o caso de que a pessoa falou: pelo número, ou pelo nome que ELA disse. */
  numero: number | null;
  nome: string;
  /** Onde ela quer pôr uma câmera. */
  lugar: string;
  oQueHouve: OQueHouveDito | null;
}

const texto = (v: unknown, max = 200): string => (typeof v === 'string' || typeof v === 'number' ? daPessoa(v, max) : '');
const daLista = <T extends string>(lista: readonly T[], v: unknown): T | null => lista.find((x) => x === texto(v).toLowerCase()) ?? null;

export function lerPerguntaDosDados(en: Readonly<Record<string, unknown>>): PerguntaDosDados {
  const qual = texto(en.qualPedidoOuCaso, 120);
  const numero = /\d{1,7}/.exec(qual);
  const [oQueHouve, lugar] = [daLista(O_QUE_HOUVE_DITO, en.oQueHouve), texto(en.lugarDaCamera, 80)];
  return {
    // Sem o assunto, o campo que veio diz qual é.
    assunto: daLista(ASSUNTOS_DOS_DADOS, en.assuntoDosDados) ?? (oQueHouve ? 'vazou' : lugar ? 'cameras' : qual ? 'pedidos' : null),
    numero: numero ? Number(numero[0]) : null, nome: numero ? '' : qual, lugar, oQueHouve,
  };
}

// ── o que a pessoa disse ──────────────────────────────────────────────────────
const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const palavras = (t: string): string[] => semAcento(t).split(/[^a-z0-9]+/).filter(Boolean);
/** As que dizem alguma coisa: "de", "da" e "e" a IA põe e tira à vontade. Num nome curto ("Jô"), contam todas. */
const queContam = (t: string): string[] => {
  const l = palavras(t);
  const longas = l.filter((p) => p.length >= 3);
  return longas.length ? longas : l;
};
/** O nome está nas falas desta conversa? Toda palavra dele. */
export function nomeDito(nome: string, falas: readonly string[]): boolean {
  const ditas = new Set(falas.flatMap(palavras));
  const l = queContam(nome);
  return l.length > 0 && l.every((p) => ditas.has(p));
}
/** O que houve foi contado aqui? A IA resume: basta a metade das palavras. */
export function foiContado(t: string, falas: readonly string[]): boolean {
  const ditas = new Set(falas.flatMap(palavras));
  const l = queContam(t);
  return l.length > 0 && l.filter((p) => ditas.has(p)).length >= Math.ceil(l.length / 2);
}
/** O nome dito é o desta pessoa? "Caio" acha "Caio Brandão". */
export const mesmoNome = (dito: string, nome: string | null): boolean => {
  const l = queContam(dito);
  const dela = new Set(palavras(nome ?? ''));
  return l.length > 0 && l.every((p) => dela.has(p));
};
/** "22:05", "22h05", "22h", "9". Vazio: não disse. */
export function horaDita(v: unknown): string | null | 'invalida' {
  const t = texto(v, 20).toLowerCase();
  if (!t) return null;
  const m = /^(\d{1,2})(?:\s*(?:h|:|hs|horas?)\s*(\d{2})?\s*(?:min)?)?$/.exec(t);
  const [h, min] = m ? [Number(m[1]), Number(m[2] ?? 0)] : [99, 0];
  return h > 23 || min > 59 ? 'invalida' : `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export const TEXTOS_DO_DITADO = {
  quem: 'Falta saber quem pediu. Pergunte se é cliente, candidato a vaga, alguém que trabalha ou trabalhou na loja, ou outra pessoa, e mande em quem.',
  quer: 'Falta saber o que a pessoa quer: uma cópia dos dados, apagar, corrigir ou a gravação da câmera. Pergunte e mande em quer.',
  nome: 'Falta o nome de quem pediu. Pergunte e mande em nome.',
  nomeDeFora: 'O nome tem de ser o que foi dito nesta conversa. Pergunte de novo e use as mesmas palavras.',
  porOnde: 'Falta saber por onde o pedido chegou: pelo WhatsApp da loja, na loja, por telefone ou por e-mail. Pergunte e mande em porOnde.',
  dia: 'Esse dia não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  hora: 'Não entendi a hora. Confirme com a pessoa e mande no formato HH:MM.',
  telefoneDeFora: 'O telefone tem de ser o que foi dito nesta conversa. Se ninguém disse, deixe vazio.',
  telefone: 'O telefone precisa do DDD. Confirme com a pessoa, ou deixe vazio.',
  diaDaGravacao: 'Falta o dia da gravação. Pergunte e mande em gravadoNoDia.',
  oQueHouve: 'Falta saber o que houve: sumiu um celular, um tablet ou um computador da loja, clonaram o WhatsApp, um dado foi parar com a pessoa errada, ou outra coisa. Pergunte e mande em oQueHouve.',
  como: 'Falta saber se o aparelho foi furtado (vale para roubo também) ou perdido. Pergunte e mande em comoSumiu.',
  quemUsava: 'Falta saber quem usava o Regem nesse aparelho. Pergunte e mande o nome em quemUsava: "eu", se for quem está falando; "ninguem", se ninguém usava; "nao_sei", se a pessoa não sabe.',
  naoAcheiQuem: 'Não achei essa pessoa na equipe desta loja. Confirme o nome. Se quem usava não é da equipe, ou se a pessoa não sabe, mande nao_sei.',
  maisDeUma: 'Há mais de uma pessoa da equipe com esse nome. Pergunte o sobrenome.',
  contou: 'Falta contar o que houve, em uma frase. Pergunte e mande em contou, com as palavras da pessoa.',
  contouDeFora: 'O que houve tem de ser o que a pessoa contou nesta conversa. Use as palavras dela.',
  horaQueSoube: 'Falta a hora em que a loja soube, porque o prazo conta dela. Pergunte e mande em soubeAsHoras.',
  horaQueNaoChegou: 'Essa hora ainda não chegou hoje. Pergunte em que dia foi e mande o dia também.',
  horaDoQueHouve: 'Falta a hora em que aconteceu. Pergunte; se a pessoa não sabe, deixe vazios o dia e a hora em que aconteceu.',
} as const;
const T = TEXTOS_DO_DITADO;

const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

// ── o pedido ──────────────────────────────────────────────────────────────────
export const QUER_DITO = ['copia', 'apagar', 'corrigir', 'gravacao'] as const satisfies readonly Quer[];
export interface PedidoConferido {
  quem: Quem;
  quer: (typeof QUER_DITO)[number];
  nome: string;
  porOnde: PorOnde;
  dia: string;
  telefone?: string;
  gravadoDia?: string;
  gravadoDe?: string;
  gravadoAte?: string;
  gravadoOnde?: string;
}

/** O que veio em `pedidoDeDados`, conferido. `hoje`: o da loja. As datas entre si, quem confere é a régua da tela (`conferirOsDias`). */
export function pedidoDitado(v: unknown, falas: readonly string[], hoje: string): { pedido: PedidoConferido } | { erro: string } {
  const o = objeto(v);
  const [quem, quer, porOnde] = [daLista(QUEM, o.quem), daLista(QUER_DITO, o.quer), daLista(POR_ONDE, o.porOnde)];
  if (!quem) return { erro: T.quem };
  if (!quer) return { erro: T.quer };
  const nome = texto(o.nome, 120);
  if (nome.length < 2 || !/\p{L}/u.test(nome)) return { erro: T.nome };
  if (!nomeDito(nome, falas)) return { erro: T.nomeDeFora };
  if (!porOnde) return { erro: T.porOnde };
  const dia = texto(o.dia) || hoje;
  if (!ehDia(dia)) return { erro: T.dia };
  const fone = telefoneCadastro(texto(o.telefone, 40));
  if (fone && !telefoneValido(fone)) return { erro: T.telefone };
  if (fone && !falas.some((f) => f.replace(/\D/g, '').includes(fone.slice(-8)))) return { erro: T.telefoneDeFora };
  const pedido: PedidoConferido = { quem, quer, nome, porOnde, dia, ...(fone ? { telefone: fone } : {}) };
  if (quer !== 'gravacao') return { pedido };
  const gravadoDia = texto(o.gravadoNoDia);
  if (!gravadoDia) return { erro: T.diaDaGravacao };
  if (!ehDia(gravadoDia)) return { erro: T.dia };
  const [de, ate] = [horaDita(o.das), horaDita(o.ate)];
  if (de === 'invalida' || ate === 'invalida') return { erro: T.hora };
  const onde = texto(o.camera, 60);
  return { pedido: { ...pedido, gravadoDia, ...(de ? { gravadoDe: de } : {}), ...(ate ? { gravadoAte: ate } : {}), ...(onde.length >= 2 ? { gravadoOnde: onde } : {}) } };
}

// ── o caso ────────────────────────────────────────────────────────────────────
/** Quem usava o Regem no aparelho: alguém da equipe, ninguém, ou ninguém sabe. Nulo: não foi um aparelho. */
export type QuemUsava = { id: string; nome: string } | 'ninguem' | 'nao_sei' | null;
export interface CasoConferido {
  oQue: OQueHouve;
  aparelho: Aparelho | null;
  como: 'furtado' | 'perdido' | null;
  soubeDia: string;
  soubeHora: string;
  /** Ninguém disse quando a loja soube: vale agora, e a mensagem mostra. */
  soubeAgora: boolean;
  foiDia: string | null;
  foiHora: string | null;
  usava: QuemUsava;
  whatsappNele: boolean | null;
  contou: string | null;
}
export interface DaEquipe { id: string; nome: string; voce: boolean }

const EU = /^eu( mesm[oa])?$/;
function quemEraODono(dito: string, equipe: readonly DaEquipe[], falas: readonly string[]): { usava: Exclude<QuemUsava, null> } | { erro: string } {
  const t = semAcento(dito).replace(/_/g, ' ');
  if (t === 'ninguem') return { usava: 'ninguem' };
  if (t === 'nao sei') return { usava: 'nao_sei' };
  const dela = ({ id, nome }: DaEquipe): { usava: { id: string; nome: string } } => ({ usava: { id, nome } });
  if (EU.test(t)) {
    const eu = equipe.find((p) => p.voce);
    return eu ? dela(eu) : { erro: T.naoAcheiQuem };
  }
  const achadas = equipe.filter((p) => mesmoNome(dito, p.nome));
  const iguais = achadas.filter((p) => semAcento(p.nome) === t);
  const [uma, outra] = iguais.length === 1 ? iguais : achadas;
  if (!uma) return { erro: T.naoAcheiQuem };
  if (outra) return { erro: T.maisDeUma };
  // O nome de quem fala, a IA conhece; o de outra pessoa tem de ter sido dito.
  return uma.voce || nomeDito(dito, falas) ? dela(uma) : { erro: T.nomeDeFora };
}

/** O que veio em `casoDeVazamento`, conferido. `agora`: no relógio da loja. Se a hora faz sentido com as outras, quem confere é a régua da tela. */
export function casoDitado(v: unknown, falas: readonly string[], agora: { hoje: string; hora: string }, equipe: readonly DaEquipe[]): { caso: CasoConferido } | { erro: string } {
  const o = objeto(v);
  const dito = daLista(O_QUE_HOUVE_DITO, o.oQueHouve);
  if (!dito) return { erro: T.oQueHouve };
  const { oQue, aparelho } = NO_CASO[dito];
  const como = daLista(['furtado', 'perdido'] as const, o.comoSumiu);
  if (aparelho && !como) return { erro: T.como };
  // Num aparelho e no WhatsApp clonado o caso não mostra texto nenhum: o que viesse ficaria guardado sem ninguém ver.
  const contou = oQue === 'outro' || oQue === 'pessoa_errada' ? texto(o.contou, 400) : '';
  if (oQue === 'outro' && contou.length < 3) return { erro: T.contou };
  if (contou && !foiContado(contou, falas)) return { erro: T.contouDeFora };

  // Um dia que não é hoje precisa da hora; hoje sem hora é agora, e a mensagem mostra.
  const [soubeNoDia, soubeAs] = [texto(o.soubeNoDia), horaDita(o.soubeAsHoras)];
  const [foiNoDia, foiAs] = [texto(o.aconteceuNoDia), horaDita(o.aconteceuAsHoras)];
  if (soubeAs === 'invalida' || foiAs === 'invalida') return { erro: T.hora };
  if ([soubeNoDia, foiNoDia].some((d) => d && !ehDia(d))) return { erro: T.dia };
  if (soubeNoDia && soubeNoDia !== agora.hoje && !soubeAs) return { erro: T.horaQueSoube };
  if (foiNoDia && !foiAs) return { erro: T.horaDoQueHouve };
  if ((soubeAs && !soubeNoDia && soubeAs > agora.hora) || (foiAs && !foiNoDia && foiAs > agora.hora)) return { erro: T.horaQueNaoChegou };

  let usava: QuemUsava = null;
  if (aparelho) {
    const quem = texto(o.quemUsava, 120);
    if (!quem) return { erro: T.quemUsava };
    const r = quemEraODono(quem, equipe, falas);
    if ('erro' in r) return r;
    usava = r.usava;
  }
  const whatsapp = aparelho ? daLista(['sim', 'nao'] as const, semAcento(texto(o.whatsappNele))) : null;
  return {
    caso: {
      oQue, aparelho, como: aparelho ? como : null, soubeDia: soubeNoDia || agora.hoje, soubeHora: soubeAs ?? agora.hora, soubeAgora: !soubeAs,
      foiDia: foiAs ? foiNoDia || agora.hoje : null, foiHora: foiAs, usava, whatsappNele: whatsapp === null ? null : whatsapp === 'sim', contou: contou || null,
    },
  };
}
