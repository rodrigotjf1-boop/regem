import { somarDias } from '../../common/data';
import { diaDaSemana, plural } from './contas-das-fotos';

// AS CONTAS DO CAIXA (fase OL2; protótipo `mockups/regem-camera-e-foto.html`). Funções puras, sem banco e sem relógio. A prova é o script do
// próprio desenho (`contas-do-caixa.spec.ts`).
//
//  • VIRA CASO o turno com 4 cancelamentos ou mais (o ajuste vai de 3 a 6) E mais que o triplo do comum daquele dia da semana naquele caixa. O comum
//    sai dos últimos 8 turnos iguais; com menos de 4, ainda não dá para dizer, e não há caso. A sangria sem o tipo dito é caso sozinha.
//  • O QUE O CAIXA EXPLICA aparece contado e separado. O que falta olhar é o resto, e não prova nada: o motivo inocente vem primeiro.
//  • NINGUÉM É DITO. Nem aqui, nem no que se grava, nem no que sai: a hora, o pedido e o valor bastam.

export const TIPOS_DO_CASO = ['cancela', 'sangria'] as const;
export type TipoDoCaso = (typeof TIPOS_DO_CASO)[number];

/** Muda quando a conta muda: o caso guarda a de quando nasceu. */
export const VERSAO_DA_REGRA = 1;
export const TURNOS_IGUAIS = 8;
export const TURNOS_NO_MINIMO = 4;
export const A_PARTIR_DE = [3, 4, 5, 6] as const;
export const A_PARTIR_DE_FABRICA = 4;
/** O pedido refeito e o item que passou para outra comanda: até aqui. */
export const MINUTOS_PARA_EXPLICAR = 10;
export const DIAS_ACOMPANHANDO = 30;
/** O caso fechado fica 90 dias; depois, só a contagem do mês. */
export const DIAS_DO_CASO = 90;
export const DIAS_NA_TELA = 30;

/** O cancelamento que não foi do caixa: o Regem fez sozinho, ou o cliente, pelo aplicativo ou pelo WhatsApp. */
export const DO_SISTEMA = {
  pix: 'O Pix venceu, e o Regem cancelou',
  nao_buscou: 'O cliente não veio buscar',
  dia_fechado: 'A loja estava fechada naquele dia',
  nao_aceito: 'Ninguém aceitou o pedido a tempo',
  cliente: 'O próprio cliente cancelou',
  canal: 'O aplicativo cancelou',
  totem: 'O totem desfez a venda',
} as const;
export type DoSistema = keyof typeof DO_SISTEMA;

export type Explicacao =
  | { por: 'refeito'; numero: number | null; minutos: number }
  | { por: 'outra'; mesa: string | null; numero: number | null }
  | { por: 'queixa'; hora: string }
  | { por: 'pediu'; hora: string }
  | { por: 'impressora'; de: string; ate: string }
  | { por: 'sistema'; motivo: DoSistema };

export const MOTIVOS_DITOS = { devolveu: 'O cliente devolveu', errado: 'Foi lançado errado', desistiu: 'O cliente desistiu', outro: 'Outro motivo' } as const;
export type MotivoDito = keyof typeof MOTIVOS_DITOS;
/** O que o presidente explicou de uma linha. */
export interface Dita {
  motivo: MotivoDito;
  texto: string | null;
  /** O instante, em ISO. */
  em: string;
}

export interface LinhaDoCaso {
  /** O id da venda, do item retirado ou da sangria. Nunca de uma pessoa. */
  id: string;
  oque: 'venda' | 'item' | 'sangria';
  em: string;
  hora: string;
  numero: number | null;
  /** O item retirado: o que era. */
  nome: string | null;
  /** Nulo: o registro antigo não dizia o valor. */
  centavos: number | null;
  explica: Explicacao | null;
  dita: Dita | null;
}

export interface Conversa {
  resultado: 'explicado' | 'acompanha';
  em: string;
  /** O dia, no relógio da loja. */
  dia: string;
  /** Só no "vou acompanhar": até quando. */
  ate: string | null;
  texto: string | null;
}

export interface Caso {
  tipo: TipoDoCaso;
  dia: string;
  /** Quantos teve em cada um dos turnos iguais de antes. */
  iguais: readonly number[];
  linhas: readonly LinhaDoCaso[];
  conversa: Conversa | null;
}

export const comum = (iguais: readonly number[]): number => (iguais.length ? iguais.reduce((t, n) => t + n, 0) / iguais.length : 0);

/** Nulo: ainda não dá para dizer, porque a loja tem pouca história naquele dia da semana. */
export function foge(tipo: TipoDoCaso, quantos: number, iguais: readonly number[], aPartirDe: number = A_PARTIR_DE_FABRICA): boolean | null {
  if (tipo === 'sangria') return quantos > 0;
  if (quantos < aPartirDe) return false;
  if (iguais.length < TURNOS_NO_MINIMO) return null;
  return quantos > 3 * comum(iguais);
}

export const semExplicar = (c: Pick<Caso, 'linhas'>): LinhaDoCaso[] => c.linhas.filter((l) => !l.explica && !l.dita);
export const doCaixa = (c: Pick<Caso, 'linhas'>): LinhaDoCaso[] => c.linhas.filter((l) => l.explica && !l.dita);
export const deVoce = (c: Pick<Caso, 'linhas'>): LinhaDoCaso[] => c.linhas.filter((l) => l.dita);
/** A soma do que tem valor. O registro sem valor não vira zero: quem lê sabe quantos são (`semValor`). */
export const valor = (L: readonly LinhaDoCaso[]): number => L.reduce((t, l) => t + (l.centavos ?? 0), 0);
export const semValor = (L: readonly LinhaDoCaso[]): number => L.filter((l) => l.centavos === null).length;

export type SituacaoDoCaso = 'olhar' | 'acompanha' | 'explicado';
export const ORDEM_DOS_CASOS: Record<SituacaoDoCaso, number> = { olhar: 0, acompanha: 1, explicado: 2 };
export function situacaoDoCaso(c: Pick<Caso, 'linhas' | 'conversa'>, hoje: string): SituacaoDoCaso {
  if (c.conversa?.resultado === 'acompanha') return c.conversa.ate && c.conversa.ate < hoje ? 'explicado' : 'acompanha';
  if (c.conversa) return 'explicado';
  return semExplicar(c).length ? 'olhar' : 'explicado';
}

export const oQue = (tipo: TipoDoCaso, n: number): string => (tipo === 'cancela' ? plural(n, 'cancelamento', 'cancelamentos') : plural(n, 'sangria sem o tipo', 'sangrias sem o tipo'));
export function doComum(c: Pick<Caso, 'tipo' | 'dia' | 'iguais'>): string {
  if (c.tipo === 'sangria') return 'Sempre com o tipo dito';
  const m = comum(c.iguais);
  return m < 1 ? `Menos de 1 por ${diaDaSemana(c.dia)}` : `${Math.round(m)} por ${diaDaSemana(c.dia)}`;
}

/** Por que a linha está explicada, numa frase. */
export function porque(l: Pick<LinhaDoCaso, 'explica' | 'dita'>): string {
  if (l.dita) return l.dita.motivo === 'outro' ? l.dita.texto || MOTIVOS_DITOS.outro : `${MOTIVOS_DITOS[l.dita.motivo]}${l.dita.texto ? `. ${l.dita.texto}` : ''}`;
  const e = l.explica;
  if (!e) return '';
  if (e.por === 'refeito') return `Refeito: ${e.numero === null ? 'outro pedido' : `o pedido ${e.numero}`} é igual, ${e.minutos < 1 ? 'no mesmo minuto' : `${plural(e.minutos, 'minuto', 'minutos')} depois`}`;
  if (e.por === 'outra') return e.mesa ? `Passou para a mesa ${e.mesa}` : e.numero === null ? 'Passou para outra comanda' : `Passou para o pedido ${e.numero}`;
  if (e.por === 'queixa') return `O cliente reclamou às ${e.hora}`;
  if (e.por === 'pediu') return `O cliente pediu para cancelar às ${e.hora}`;
  if (e.por === 'impressora') return `A impressora parou das ${e.de} às ${e.ate}, e foi lançado de novo`;
  return DO_SISTEMA[e.motivo];
}

/** O motivo inocente vem primeiro. Sem a imagem, são os de sempre; nenhum acusa. */
export function podeSer(tipo: TipoDoCaso, S: readonly LinhaDoCaso[]): string[] {
  if (!S.length) return [];
  if (tipo === 'sangria') return ['Um pagamento de sempre, em que ninguém marcou o tipo.', 'Um troco ou um depósito guardado sem dizer para quê.'];
  return [
    ...(S.some((l) => l.oque === 'venda') ? ['O cliente desistiu ou trocou o pedido.', 'Um pedido lançado por engano, sem cliente.'] : []),
    ...(S.some((l) => l.oque === 'item') ? ['Um item lançado por engano na comanda.', 'O cliente trocou o item.'] : []),
  ];
}

/** Até quando o caso fica: 90 dias depois de fechar. O que ninguém fechou sai 90 dias depois do turno. */
export const ficaAte = (fechadoEm: string | null): string | null => (fechadoEm ? somarDias(fechadoEm, DIAS_DO_CASO) : null);

/** O nome do caixa como a loja o chama. O que leva o nome de alguém da equipe ("Caixa da Ana") vira o nome do lugar. */
export function nomeDoCaixa(terminal: string | null, origem: 'pdv' | 'delivery', equipe: ReadonlySet<string>): string {
  const limpo = String(terminal ?? '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40).trimEnd();
  const lugar = origem === 'delivery' ? 'caixa do delivery' : 'caixa do balcão';
  return limpo && !palavras(limpo).some((p) => equipe.has(p)) ? limpo : lugar;
}
const palavras = (t: string): string[] => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** As palavras do nome de cada pessoa que, sozinhas, dizem quem ela é. "De" e "da" não dizem. */
export const nomesDaEquipe = (nomes: readonly (string | null)[]): Set<string> => new Set(nomes.flatMap((n) => palavras(n ?? '')).filter((p) => p.length > 2 && !/^\d+$/.test(p) && !['dos', 'das'].includes(p)));

export interface OsTrinta {
  turnos: number;
  registros: number;
  caixa: number;
  voce: number;
  acompanhando: number;
  olhar: number;
}
/** "Nos últimos 30 dias": o que falta de um caso com a conversa feita está em "Acompanhando", ou já explicado por ela. */
export function osTrinta(casos: readonly Caso[], hoje: string): OsTrinta {
  const t: OsTrinta = { turnos: casos.length, registros: 0, caixa: 0, voce: 0, acompanhando: 0, olhar: 0 };
  for (const c of casos) {
    const [s, falta] = [situacaoDoCaso(c, hoje), semExplicar(c).length];
    t.registros += c.linhas.length;
    t.caixa += doCaixa(c).length;
    t.voce += deVoce(c).length + (s === 'explicado' ? falta : 0);
    if (s === 'acompanha') t.acompanhando += falta;
    if (s === 'olhar') t.olhar += falta;
  }
  return t;
}
