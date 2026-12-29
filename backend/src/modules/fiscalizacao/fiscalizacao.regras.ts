import { somarDias } from '../../common/data';
import { diasParados, utilAntes } from '../dados-da-loja/dados.regras';
import { diaDaSemana, diasEntre } from '../perfil-cliente/calendario-regra';
import { somarDiasUteis } from '../vencimentos/leitor/contas';

// QUANDO O FISCAL CHEGA (QF1) — AS CONTAS. Protótipo `mockups/regem-quando-o-fiscal-chega.html`, versão 1 (QF-1 a QF-14). Puro: a
// lista, a contagem, a gaveta, o papel em Vencimentos e o aviso do Mister leem daqui, para nunca dizerem datas diferentes (V74). A
// prova é o próprio script do protótipo (`fiscalizacao.regras.spec.ts`).
//
// Cada papel tem DUAS datas: o último dia, que é o prazo escrito NELE (QF-3), e o dia seguro, que é quando quem responde precisa do papel
// na mão (QF-4): 5 dias antes para o advogado, 3 para a contabilidade e 24 horas antes no pedido com hora marcada, sempre puxado para trás
// até um dia com expediente. "Hoje" e "agora" são os da LOJA (V46), e quem chama informa.

// ─────────────── o que é ───────────────

export type Orgao = 'vigilancia' | 'procon' | 'trabalho' | 'bombeiros' | 'prefeitura' | 'balanca' | 'outro';
export const ORGAOS: readonly Orgao[] = ['vigilancia', 'procon', 'trabalho', 'bombeiros', 'prefeitura', 'balanca', 'outro'];
export const NOME_DO_ORGAO: Record<Orgao, string> = {
  vigilancia: 'Vigilância Sanitária',
  procon: 'Procon',
  trabalho: 'Fiscal do trabalho',
  bombeiros: 'Bombeiros',
  prefeitura: 'Prefeitura',
  balanca: 'Fiscal da balança',
  outro: 'Outro órgão',
};

export type TipoDoCaso = 'auto' | 'informacao' | 'orientacao';
export const TIPOS_DO_CASO: readonly TipoDoCaso[] = ['auto', 'informacao', 'orientacao'];
export const NOME_DO_TIPO: Record<TipoDoCaso, string> = { auto: 'Auto de infração', informacao: 'Pedido de informação', orientacao: 'Orientação' };

/** Quem responde ao órgão. A própria loja precisa do mesmo tempo que a contabilidade. */
export type Responde = 'advogado' | 'contadora' | 'loja';
export const RESPONDEM: readonly Responde[] = ['advogado', 'contadora', 'loja'];

/** O prazo como está escrito no papel. `sem` = o papel não diz prazo (e alguém conferiu); `null` = ninguém disse ainda. */
export type UnidadeDoPrazo = 'dias' | 'dias_uteis' | 'horas';
export const UNIDADES_DO_PRAZO: readonly UnidadeDoPrazo[] = ['dias', 'dias_uteis', 'horas'];
export type PrazoEscrito = { quantos: number; unidade: UnidadeDoPrazo };
export type Prazo = PrazoEscrito | { ate: string } | 'sem';
/** O maior número que se aceita em cada unidade: acima disto é engano de digitação. */
export const PRAZO_MAX: Record<UnidadeDoPrazo, number> = { dias: 365, dias_uteis: 250, horas: 720 };

const ehEscrito = (p: Prazo | null): p is PrazoEscrito => !!p && typeof p === 'object' && 'quantos' in p;
export const emHoras = (p: Prazo | null): boolean => ehEscrito(p) && p.unidade === 'horas';

const PALAVRAS_DO_ORGAO: ReadonlyArray<[Orgao, RegExp]> = [
  ['procon', /\bprocon\b|defesa do consumidor/],
  ['vigilancia', /vigilancia|sanitari|\banvisa\b|\bcovisa\b|\bvisa\b|\bivisa\b/],
  ['trabalho', /\btrabalho\b|\bmte\b|\bdet\b/],
  ['bombeiros', /bombeiro/],
  ['balanca', /\binmetro\b|\bipem\b|balanca|pesos e medidas|metrologi/],
  ['prefeitura', /prefeitura|municipal|\bsubprefeitura\b|\bmunicipio\b/],
];
/** O órgão que o papel cita, quando dá para saber pelo nome. */
export function orgaoPeloNome(nome: string | null | undefined): Orgao | null {
  const t = String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return t.trim() ? (PALAVRAS_DO_ORGAO.find(([, r]) => r.test(t))?.[0] ?? 'outro') : null;
}

// ─────────────── os ajustes que entram na conta ───────────────

export interface DiasDeFolga {
  advogado: number;
  /** Também é o da própria loja. */
  contadora: number;
}
export const FOLGAS_DO_ADVOGADO: readonly number[] = [3, 5, 7];
export const FOLGAS_DA_CONTADORA: readonly number[] = [2, 3, 5];
export const FOLGA_DE_FABRICA: DiasDeFolga = { advogado: 5, contadora: 3 };
export const HORAS_DE_FOLGA = 24;
export const diasDeQuemResponde = (r: Responde, f: DiasDeFolga): number => (r === 'advogado' ? f.advogado : f.contadora);

/** De quanto em quanto tempo a decisão que não chegou vira pergunta (QF-14). */
export const DIAS_PARA_PERGUNTAR = 30;

// ─────────────── as duas datas ───────────────

/** Um dia da loja, com a hora quando o papel dá hora. */
export interface Momento {
  dia: string;
  hora: string | null;
}
export interface Agora {
  dia: string;
  hora: string;
}

const minutosDe = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const relogio = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** `n` horas depois (ou antes) de um dia e hora do relógio da loja. O Brasil não muda o relógio desde 2019. */
export function horasDepois(dia: string, hora: string, n: number): { dia: string; hora: string } {
  const total = minutosDe(hora) + n * 60;
  const dias = Math.floor(total / 1440);
  return { dia: somarDias(dia, dias), hora: relogio(total - dias * 1440) };
}

export interface PapelParaAConta {
  responde: Responde;
  recebidoDia: string | null;
  recebidoHora: string | null;
  prazo: Prazo | null;
  /** O dia em que o aviso entrou na caixa eletrônica do Ministério do Trabalho, quando veio por ela. */
  caixaDia?: string | null;
}

/** Quanto tempo o aviso fica na caixa do Ministério do Trabalho antes de valer como lido, mesmo fechado (Decreto 10.854/2021, art. 11). */
export const DIAS_DA_CAIXA_DO_TRABALHO = 15;
export const valeComoLido = (caixaDia: string): string => somarDias(caixaDia, DIAS_DA_CAIXA_DO_TRABALHO);
/** De que dia o prazo conta: o dia em que a loja soube; na caixa eletrônica aberta tarde, o dia em que o aviso valeu como lido. */
export function contaDesde(c: Pick<PapelParaAConta, 'recebidoDia' | 'caixaDia'>): string | null {
  if (!c.caixaDia) return c.recebidoDia;
  const lido = valeComoLido(c.caixaDia);
  return c.recebidoDia && c.recebidoDia < lido ? c.recebidoDia : lido;
}

/**
 * O último momento para responder, como o papel manda: dias corridos quando ele não diz "úteis", que acabam antes (LD-4). O que cai em
 * fim de semana não é empurrado para a frente. Sem o prazo, ou sem o dia em que chegou, não há data: nunca se inventa uma.
 */
export function ultimoMomento(c: PapelParaAConta, feriadosDaLoja: readonly string[] = []): Momento | null {
  const p = c.prazo;
  if (!p || p === 'sem') return null;
  if ('ate' in p) return { dia: p.ate, hora: null };
  const desde = contaDesde(c);
  if (!desde) return null;
  // Sem a hora em que chegou, conta do começo do dia: a data sai antes, nunca depois.
  if (p.unidade === 'horas') return horasDepois(desde, (desde === c.recebidoDia && c.recebidoHora) || '00:00', p.quantos);
  return { dia: p.unidade === 'dias_uteis' ? somarDiasUteis(desde, p.quantos, feriadosDaLoja) : somarDias(desde, p.quantos), hora: null };
}

const comExpediente = (dia: string, feriadosDaLoja: readonly string[]): string => utilAntes(dia, diasParados(somarDias(dia, -40), dia, feriadosDaLoja));

/** O dia seguro: quando o papel precisa estar na mão de quem responde. O papel que já chega em cima da hora é para agora, nunca para antes. */
export function momentoSeguro(c: PapelParaAConta, ultimo: Momento | null, folga: DiasDeFolga, feriadosDaLoja: readonly string[] = []): Momento | null {
  if (!ultimo) return null;
  const alvo: Momento = ultimo.hora ? horasDepois(ultimo.dia, ultimo.hora, -HORAS_DE_FOLGA) : { dia: somarDias(ultimo.dia, -diasDeQuemResponde(c.responde, folga)), hora: null };
  const seguro: Momento = { dia: comExpediente(alvo.dia, feriadosDaLoja), hora: alvo.hora };
  // O prazo escrito como data não diz quando o papel chegou: sem o dia, não há de onde cortar.
  return c.recebidoDia && chegouDepois(c, seguro) ? maisCedo({ dia: c.recebidoDia, hora: ultimo.hora ? (c.recebidoHora ?? ultimo.hora) : null }, ultimo) : seguro;
}
/** O papel chegou depois do momento? No mesmo dia, só a hora diz. */
const chegouDepois = (c: PapelParaAConta, m: Momento): boolean =>
  c.recebidoDia !== m.dia ? (c.recebidoDia as string) > m.dia : !!m.hora && !!c.recebidoHora && c.recebidoHora > m.hora;
const maisCedo = (a: Momento, b: Momento): Momento => (a.dia + (a.hora ?? '') < b.dia + (b.hora ?? '') ? a : b);

/** O último dia com expediente até o prazo: quando o prazo acaba num domingo, é com este que se conta. `null` = o próprio dia serve. */
export function ultimoComExpediente(ultimo: Momento | null, feriadosDaLoja: readonly string[] = []): string | null {
  if (!ultimo) return null;
  const dia = comExpediente(ultimo.dia, feriadosDaLoja);
  return dia === ultimo.dia ? null : dia;
}

/** "28h40": o que falta até uma hora marcada. `null` = já passou, ou a data não tem hora. */
export function restam(m: Momento | null, agora: Agora): string | null {
  if (!m?.hora) return null;
  const minutos = diasEntre(agora.dia, m.dia) * 1440 + minutosDe(m.hora) - minutosDe(agora.hora);
  return minutos < 0 ? null : `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, '0')}`;
}

/** O momento já passou? Sem hora, o dia inteiro ainda vale. */
export function passou(m: Momento, agora: Agora): boolean {
  return m.dia !== agora.dia ? m.dia < agora.dia : !!m.hora && m.hora < agora.hora;
}

/** "Hoje é o dia 2 de 10": quantos dias correram, no prazo em dias corridos. */
export const diaDoPrazo = (recebidoDia: string, hoje: string): number => diasEntre(recebidoDia, hoje);

// ─────────────── a situação ───────────────

export type Situacao = 'urgente' | 'corre' | 'espera' | 'fim';
export const SITUACOES: readonly Situacao[] = ['urgente', 'corre', 'espera', 'fim'];
export const NOME_DA_SITUACAO: Record<Situacao, string> = { urgente: 'Urgente', corre: 'Prazo correndo', espera: 'Esperando a decisão', fim: 'Encerrado' };

/** O que ele apontou ou pediu: a parte da loja (QF-13). `ate` é a data mais perto entre as que faltam. */
export interface OsPontos {
  total: number;
  feitos: number;
  ate: string | null;
  /** O dia em que o último foi feito, quando não falta nenhum. */
  arrumadoDia: string | null;
}
export const SEM_PONTOS: OsPontos = { total: 0, feitos: 0, ate: null, arrumadoDia: null };

export interface CasoParaAConta extends PapelParaAConta {
  id: string;
  tipo: TipoDoCaso;
  /** Há um papel, guardado ou esperando na caixa. Sem ele, foi a visita que só orientou (QF-12). */
  temPapel: boolean;
  /** O dia do protocolo: é o que para a conta (QF-14). */
  entregueDia: string | null;
  /** O dia em que acabou de vez: a defesa aceita, a multa que ficou ou a que foi paga. */
  encerradoDia: string | null;
  pontos: OsPontos;
}

/** Não há resposta a dar: a visita só pediu para arrumar, por palavra ou num papel sem prazo. Quem encerra é o que foi arrumado. */
export const soArruma = (c: Pick<CasoParaAConta, 'temPapel' | 'tipo' | 'prazo'>): boolean => !c.temPapel || (c.tipo === 'orientacao' && c.prazo === 'sem');
/** Tudo o que ele apontou já foi arrumado, e a resposta ainda não saiu. */
export const faltaSoResponder = (c: Pick<CasoParaAConta, 'pontos' | 'entregueDia' | 'encerradoDia'>): boolean =>
  !c.entregueDia && !c.encerradoDia && c.pontos.total > 0 && c.pontos.feitos === c.pontos.total;

export interface CasoContado extends CasoParaAConta {
  /** Quando o papel entrou no Regem: só desempata a ordem da lista. */
  entrouEm?: Date;
  ultimo: Momento | null;
  seguro: Momento | null;
  situacao: Situacao;
}

/**
 * As duas datas e a situação de um caso, agora. Entregue é entregue; o papel sem data conferida é urgente, porque o prazo dele já corre e
 * ninguém sabe até quando; o resto é urgente da véspera do dia seguro em diante.
 */
export function contarCaso<T extends CasoParaAConta>(c: T, folga: DiasDeFolga, agora: Agora, feriadosDaLoja: readonly string[] = []): T & CasoContado {
  const ultimo = soArruma(c) ? (c.pontos.ate ? { dia: c.pontos.ate, hora: null } : null) : ultimoMomento(c, feriadosDaLoja);
  const seguro = soArruma(c) ? null : momentoSeguro(c, ultimo, folga, feriadosDaLoja);
  const perto = (m: Momento | null): Situacao => (m && diasEntre(agora.dia, m.dia) > 1 ? 'corre' : 'urgente');
  let situacao: Situacao;
  if (c.encerradoDia) situacao = 'fim';
  else if (c.entregueDia) situacao = 'espera';
  else if (soArruma(c)) situacao = c.pontos.feitos >= c.pontos.total ? 'fim' : ultimo ? perto(ultimo) : 'corre';
  else situacao = perto(seguro);
  return { ...c, ultimo, seguro, situacao };
}

const PESO: Record<Situacao, number> = { urgente: 0, corre: 1, espera: 2, fim: 3 };
/** A data que manda na ordem: o dia seguro; na visita que só orientou, até quando arrumar; sem nenhuma, vem na frente. */
const chaveDoMomento = (m: Momento | null): string => (m ? m.dia + (m.hora ?? '') : '');

/** O que põe um caso na frente do outro, do que mais pesa ao que só desempata: a data dele, quando chegou e quando entrou no Regem. */
function naOrdem(c: CasoContado): string[] {
  const chegou = [(c.recebidoDia ?? '') + (c.recebidoHora ?? ''), c.entrouEm?.toISOString() ?? ''];
  if (c.situacao === 'fim') return [fimDe(c), ...chegou];
  if (c.situacao === 'espera') return [c.entregueDia ?? '', ...chegou];
  return [chaveDoMomento(c.seguro ?? c.ultimo), chaveDoMomento(c.ultimo), ...chegou];
}
/**
 * O que aperta primeiro em cima; quem espera a decisão há mais tempo antes; os encerrados, do mais novo ao mais antigo. Dois papéis com o mesmo dia seguro
 * ficam pelo último dia, e depois pelo que chegou antes. O id só decide quando tudo empata (V168): ele é sorteado, e muda no dia em que alguém mexe pela
 * primeira vez num papel que já estava em Vencimentos.
 */
export function compararCasos(a: CasoContado, b: CasoContado): number {
  const peso = PESO[a.situacao] - PESO[b.situacao];
  if (peso) return peso;
  const [x, y] = a.situacao === 'fim' ? [naOrdem(b), naOrdem(a)] : [naOrdem(a), naOrdem(b)];
  const i = x.findIndex((v, n) => v !== y[n]);
  if (i >= 0) return x[i] < y[i] ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
/** O dia em que o caso acabou: a decisão, ou o último ponto arrumado. */
export const fimDe = (c: Pick<CasoContado, 'encerradoDia' | 'pontos' | 'recebidoDia'>): string => c.encerradoDia ?? c.pontos.arrumadoDia ?? c.recebidoDia ?? '';

export function contarSituacoes(l: readonly { situacao: Situacao }[]): Record<Situacao | 'todos', number> {
  const n = { todos: l.length, urgente: 0, corre: 0, espera: 0, fim: 0 };
  for (const c of l) n[c.situacao]++;
  return n;
}

// ─────────────── o que cabe em cada caso ───────────────

/** `na_caixa`: a foto que a loja mandou ainda espera o presidente. `sem_papel`: a visita só orientou. */
export type EstadoDoPapel = 'na_caixa' | 'papel' | 'sem_papel';
/**
 * `conferir`: guardar o papel com as datas. `desfazer`: voltar o último passo, o protocolo ou a decisão. `descartar`: a foto errada que espera na caixa, ou a
 * visita que foi engano. O papel já guardado se apaga em Vencimentos.
 */
export type AcaoDoCaso = 'conferir' | 'editar' | 'ponto' | 'protocolo' | 'decisao' | 'desfazer' | 'descartar';

/**
 * O que o presidente pode fazer agora. A gaveta mostra e a escrita confere pela mesma conta (V74). `passos` é quantos dá para voltar: com o prazo aberto de
 * novo ("pediram mais papéis"), a decisão tocada por engano também volta.
 */
export function acoesDoCaso(c: { papel: EstadoDoPapel; entregueDia: string | null; encerradoDia: string | null; passos: number }): AcaoDoCaso[] {
  if (c.papel === 'na_caixa') return ['conferir', 'descartar'];
  if (c.papel === 'sem_papel') return ['ponto', 'editar', 'descartar'];
  if (c.encerradoDia) return ['desfazer'];
  if (c.entregueDia) return ['decisao', 'ponto', 'desfazer'];
  return c.passos > 0 ? ['protocolo', 'ponto', 'editar', 'desfazer'] : ['protocolo', 'ponto', 'editar'];
}

// ─────────────── os próximos dias ───────────────

export interface EventoDoCaso {
  id: string;
  quando: Momento;
  qual: 'seguro' | 'ultimo' | 'arrumar';
}

/** "Os próximos dias": as duas datas de cada papel que falta responder e o que a visita pediu para arrumar. O que já passou não entra. */
export function proximosDias(l: readonly CasoContado[], agora: Agora): EventoDoCaso[] {
  const e: EventoDoCaso[] = [];
  for (const c of [...l].filter((x) => x.situacao === 'urgente' || x.situacao === 'corre').sort(compararCasos)) {
    if (c.seguro) e.push({ id: c.id, quando: c.seguro, qual: 'seguro' });
    if (c.ultimo) e.push({ id: c.id, quando: c.ultimo, qual: soArruma(c) ? 'arrumar' : 'ultimo' });
  }
  const chave = (x: EventoDoCaso): string => x.quando.dia + (x.quando.hora ?? '99');
  // O `sort` é estável: no mesmo momento, segue a ordem da lista.
  return e.filter((x) => !passou(x.quando, agora)).sort((a, b) => (chave(a) < chave(b) ? -1 : chave(a) > chave(b) ? 1 : 0));
}

// ─────────────── a pergunta da decisão ───────────────

/** Quantas vezes já se devia ter perguntado se a decisão chegou: uma a cada 30 dias depois da entrega. Zero = ainda não. */
export const vezesDePerguntar = (entregueDia: string, hoje: string): number => Math.max(0, Math.floor(diasEntre(entregueDia, hoje) / DIAS_PARA_PERGUNTAR));

/** O dia cai num sábado, domingo ou feriado? (Para o texto do dia seguro.) */
export const semExpediente = (dia: string, feriadosDaLoja: readonly string[] = []): boolean => comExpediente(dia, feriadosDaLoja) !== dia;
export const ehFimDeSemana = (dia: string): boolean => [0, 6].includes(diaDaSemana(dia));
