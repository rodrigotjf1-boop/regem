import { somarDias } from '../../common/data';
import type { FalaDelicada } from '../atendimento/fala-delicada';
import type { Motivo } from './motivo-da-nota';

// AS CONTAS DAS AVALIAÇÕES (RC1; protótipo `mockups/regem-avaliacoes-e-clientes.html`): o prazo de cada lugar, a ordem da lista, a
// situação de cada avaliação e o que pede a pessoa. Tudo aqui é puro. A lista, as contagens dos botões, a faixa e, depois, o Mister
// perguntam a ESTAS funções: a mesma avaliação nunca é "responder" num lugar e "respondida" noutro.

export const LUGARES = ['regem', 'ifood', 'google'] as const;
export type Lugar = (typeof LUGARES)[number];
export const NOME_DO_LUGAR: Readonly<Record<Lugar, string>> = { regem: 'Regem', ifood: 'iFood', google: 'Google' };

/** No iFood, a loja responde até 5 dias depois da avaliação. O Google não tem prazo, e a do Regem é particular. */
export const DIAS_PARA_RESPONDER_NO_IFOOD = 5;
/** O Google deixa guardar o que se leu por 30 dias, e não deixa somar com as notas de outros lugares (regras do Perfil da Empresa). */
export const DIAS_DE_GUARDA_DO_GOOGLE = 30;
/** A tela olha 90 dias para trás. */
export const DIAS_DA_TELA = 90;

/** `conferindo`: a resposta foi mandada e o lugar ainda não confirmou. Nunca se mostra como respondida. */
export const SITUACOES = ['responder', 'conferindo', 'equipe', 'respondida', 'nao'] as const;
export type Situacao = (typeof SITUACOES)[number];
const VEZ: Readonly<Record<Situacao, number>> = { responder: 0, conferindo: 1, equipe: 2, respondida: 3, nao: 4 };

/** O que se sabe de uma avaliação, já com o dia e a hora no fuso da loja. */
export interface Avaliacao {
  id: string;
  lugar: Lugar;
  lojaId: string | null;
  loja: string | null;
  nota: number | null;
  texto: string | null;
  dia: string;
  hora: string;
  pedidoId: string | null;
  pedido: string | null;
  motivo: Motivo;
  /** Minutos que o pedido ficou pronto, esperando sair. Nulo quando falta a hora de um dos passos. */
  espera: number | null;
  /** O lugar ainda aceita a resposta. */
  aberta: boolean;
  /** O lugar confirmou a resposta (ou, no Regem, o agradecimento da hora). */
  respondida: boolean;
  /** Mandada, sem a confirmação do lugar. */
  conferindo: boolean;
  /** A loja escolheu não responder. */
  dispensada: boolean;
  /** Do Regem: o caso dela na Central, ainda aberto. */
  casoAberto: boolean;
  /** A avaliação fala de saúde, de menor com bebida ou de dados pessoais: não ganha resposta pronta. */
  delicada: FalaDelicada | null;
}

type ParaASituacao = Pick<Avaliacao, 'lugar' | 'nota' | 'texto' | 'dia' | 'aberta' | 'respondida' | 'conferindo' | 'dispensada' | 'casoAberto'>;

/** O último dia para responder. Vazio: não tem prazo. */
export const prazoDe = (a: Pick<Avaliacao, 'lugar' | 'dia'>): string => (a.lugar === 'ifood' ? somarDias(a.dia, DIAS_PARA_RESPONDER_NO_IFOOD) : '');

/** A situação e, quando não dá para responder, o porquê. */
export function situacaoDe(a: ParaASituacao, hoje: string): { sit: Situacao; por: string | null } {
  const nao = (por: string) => ({ sit: 'nao' as const, por });
  // A nota do cardápio é particular: ou a equipe está cuidando, ou o agradecimento da hora já foi a resposta.
  if (a.lugar === 'regem') return { sit: a.casoAberto ? 'equipe' : 'respondida', por: null };
  if (a.respondida) return { sit: 'respondida', por: null };
  if (a.conferindo) return { sit: 'conferindo', por: null };
  if (a.lugar === 'ifood') {
    if (!a.texto?.trim()) return nao('Sem comentário, o iFood não abre a resposta.');
    if ((a.nota ?? 0) >= 5) return nao('Para a nota 5, o iFood não abre a resposta.');
    if (hoje > prazoDe(a)) return nao(`O prazo do iFood acabou em ${diaCurto(prazoDe(a))}.`);
  }
  if (!a.aberta) return nao(`O ${NOME_DO_LUGAR[a.lugar]} fechou esta avaliação.`);
  if (a.dispensada) return nao('A loja escolheu não responder.');
  return { sit: 'responder', por: null };
}

const SEM_PRAZO = '9';
type NaLista = { sit: Situacao; prazo: string; dia: string; hora: string; id: string };
const maisNova = (a: NaLista, b: NaLista): number => {
  const [x, y] = [`${a.dia}${a.hora}${a.id}`, `${b.dia}${b.hora}${b.id}`];
  return x === y ? 0 : x < y ? 1 : -1;
};
/** O prazo que acaba antes vem antes; quem não tem prazo, no fim; no empate, a mais nova. O id desempata o mesmo minuto (V168). */
export function porPrazo(a: NaLista, b: NaLista): number {
  const [p, q] = [a.prazo || SEM_PRAZO, b.prazo || SEM_PRAZO];
  return p === q ? maisNova(a, b) : p < q ? -1 : 1;
}
/** A ordem da lista: o que pede resposta, o que está com a equipe, o que já foi respondido e o que não dá. */
export const ordemDaLista = (a: NaLista, b: NaLista): number => VEZ[a.sit] - VEZ[b.sit] || porPrazo(a, b);

const emDias = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
/** "hoje", "amanhã", "em 3 dias", "há 2 dias". */
export function falta(dia: string, hoje: string): string {
  const n = emDias(dia) - emDias(hoje);
  if (n < 0) return `há ${-n} ${n === -1 ? 'dia' : 'dias'}`;
  return n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
}
const diaCurto = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** A média com uma casa, como a tela mostra ("4,6"). Vazio: ninguém avaliou, e zero não é nota (V117). */
export function mediaDasNotas(partes: readonly { soma: number; n: number }[]): string {
  const n = partes.reduce((t, p) => t + p.n, 0);
  return n ? (partes.reduce((t, p) => t + p.soma, 0) / n).toFixed(1).replace('.', ',') : '';
}

/** O mesmo motivo, na mesma loja, em uma semana: várias notas viram um aviso só. */
export const NOTAS_PARA_AVISAR = 3;
const DIAS_DO_MOTIVO = 7;
export interface MotivoRepetido {
  motivo: Motivo;
  lojaId: string | null;
  loja: string | null;
  notas: number;
  /** A menor espera entre elas, só quando se sabe a de todas. */
  menorEspera: number | null;
  ids: string[];
}
export function motivosRepetidos(avaliacoes: readonly Pick<Avaliacao, 'id' | 'motivo' | 'lojaId' | 'loja' | 'dia' | 'espera'>[], hoje: string): MotivoRepetido[] {
  const desde = somarDias(hoje, -(DIAS_DO_MOTIVO - 1));
  const grupos = new Map<string, MotivoRepetido & { esperas: (number | null)[] }>();
  for (const a of avaliacoes) {
    if (a.dia < desde || a.dia > hoje || a.motivo === 'elogio' || a.motivo === 'outro') continue;
    const chave = `${a.lojaId ?? ''}:${a.motivo}`;
    const g = grupos.get(chave) ?? { motivo: a.motivo, lojaId: a.lojaId, loja: a.loja, notas: 0, menorEspera: null, ids: [], esperas: [] };
    g.notas += 1;
    g.ids.push(a.id);
    g.esperas.push(a.espera);
    grupos.set(chave, g);
  }
  return [...grupos.values()]
    .filter((g) => g.notas >= NOTAS_PARA_AVISAR)
    .sort((a, b) => b.notas - a.notas || (a.loja ?? '').localeCompare(b.loja ?? '', 'pt-BR') || (a.motivo < b.motivo ? -1 : 1))
    .map(({ esperas, ...g }) => ({ ...g, menorEspera: esperas.every((e): e is number => e !== null) ? Math.min(...esperas) : null }));
}
