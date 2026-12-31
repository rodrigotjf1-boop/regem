// "CANCELAMENTOS PARA CONTESTAR" (Atendimento; protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11; mig 661, só nuvem, desligado de
// fábrica). O servidor manda a lista e a gaveta prontas, com as frases e o texto: aqui ficam a forma do que ele manda, os corpos que a tela
// devolve e as contas da lista. O `npm run check:cancelamentos-para-contestar` compara as duas pontas.
import { semAcento } from './lojas-nos-aplicativos';

export type Canal = 'ifood' | '99food';
export type Situacao = 'da' | 'ver' | 'analise' | 'voltou' | 'nao';
export type Chip = { tom: 'ok' | 'warn' | 'info' | 'neu'; texto: string };

export type LinhaDoCancelamento = {
  id: string;
  numero: string;
  canal: Canal;
  app: string;
  loja: string;
  cancelado: string;
  motivo: string;
  /** Nulo: o valor é com o presidente (AP-15). Nem chega. */
  valor: string | null;
  prazo: { texto: string; nota: string | null };
  situacao: Situacao;
  chip: Chip;
  /** A pessoa deixou para lá: continua na lista, e não pede ninguém. */
  largado: boolean;
};
export type Pede = { id: string; titulo: string; texto: string; valor: string | null };
export type QuadroDosCancelamentos = {
  presidente: boolean;
  titulo: string;
  faixa: { id: string; titulo: string; texto: string } | null;
  pedem: Pede[];
  aoTodo: string | null;
  soma: { rotulo: string; valor: string }[];
  linhas: LinhaDoCancelamento[];
};

export type AcaoDaGaveta = 'copiar' | 'contestei' | 'largar' | 'motivo' | 'cinza' | 'respondeu' | 'voltou' | 'desfazer';
export type BotaoDaGaveta = { acao: AcaoDaGaveta; rotulo: string; principal?: true };
export type MotivoDito = 'logistica' | 'naorecebeu' | 'cliente' | 'automatico' | 'cinza';
export type GavetaDoCancelamento = {
  id: string;
  numero: string;
  canal: Canal;
  titulo: string;
  sub: string;
  situacao: Situacao;
  /** A que a ação devolve: mudou no meio, o servidor recusa. */
  versao: number;
  topo: { tom: Chip['tom']; titulo: string; texto: string };
  porque: { titulo: string; texto: string };
  /** A hora e o que aconteceu, só do que o Regem gravou. */
  prova: [hora: string, texto: string][];
  /** O texto pronto. Nulo: não há o que contestar. */
  texto: string | null;
  passos: { titulo: string; itens: string[]; dica: string | null } | null;
  andamento: [rotulo: string, valor: string][];
  botoes: BotaoDaGaveta[];
  motivos: { motivo: MotivoDito; nome: string }[];
  hoje: string;
  contestarDe: string;
  contestarAte: string;
  aoContestar: string;
  aoLargar: string;
  aoAceitar: string;
};
export type Feito = { frase: string; gaveta: GavetaDoCancelamento };
/** `ligado`: a parte existe para esta pessoa. `acordo`: o aviso antes de aceitar um acordo, para todos os que atendem. */
export type Disponivel = { ligado: boolean; acordo: boolean; pedem: number };

/** O que a pessoa viu já não é o que está gravado: o aviso diz, e a gaveta lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set(['MUDOU_NO_MEIO', 'JA_CONTESTADO', 'NAO_CONTESTADO', 'JA_VOLTOU', 'NAO_ACEITOU', 'NADA_A_LARGAR', 'NADA_A_DESFAZER', 'MOTIVO_JA_SABIDO', 'CANCELAMENTO_NAO_ENCONTRADO']);

export const SITUACOES: readonly { situacao: Situacao; rotulo: string }[] = [
  { situacao: 'da', rotulo: 'Dá para contestar' },
  { situacao: 'ver', rotulo: 'Olhe no aplicativo' },
  { situacao: 'analise', rotulo: 'Em análise' },
  { situacao: 'voltou', rotulo: 'O dinheiro voltou' },
  { situacao: 'nao', rotulo: 'Não dá' },
];

export type FiltroDaLista = { situacao: Situacao | null; canal: string; busca: string };
export const SEM_FILTRO: FiltroDaLista = { situacao: null, canal: '', busca: '' };

/** As linhas da busca e do aplicativo: é sobre elas que cada situação conta. */
export function filtrar(linhas: readonly LinhaDoCancelamento[], f: Pick<FiltroDaLista, 'canal' | 'busca'>): LinhaDoCancelamento[] {
  const procura = semAcento(f.busca.trim());
  return linhas.filter((l) => (!f.canal || l.canal === f.canal) && (!procura || semAcento(`${l.numero} ${l.motivo} ${l.loja}`).includes(procura)));
}
/** A situação sem nenhuma linha some, menos a escolhida: ela continua ali para a pessoa sair dela. */
export const situacoesComLinha = (base: readonly LinhaDoCancelamento[], escolhida: Situacao | null) => SITUACOES.filter((s) => s.situacao === escolhida || base.some((l) => l.situacao === s.situacao));

const DIA = /^\d{4}-\d{2}-\d{2}$/;
/** O dia que o servidor aceita: do cancelamento até hoje, e dentro do prazo. */
export const diaServe = (dia: string, de: string, ate: string): boolean => DIA.test(dia) && dia >= de && dia <= ate;
