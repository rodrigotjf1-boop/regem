// OS ACIDENTES DE TRABALHO (protótipo `mockups/regem-saude-e-seguranca.html`, "Alguém se machucou"; mig 642): as formas do que o servidor
// devolve e os textos fixos da tela. O que fazer agora, os prazos, a ficha, as perguntas e os textos prontos chegam escritos.
//
// A ficha conta o que houve no lugar. Não há tipo, campo nem texto daqui para o que o médico disse, nem para dizer de quem foi a culpa: a
// palavra que não cabe volta do servidor ao lado do campo, e não é guardada em lugar nenhum.
import { ApiError } from './api';
import type { Fonte, OndeFica } from './prazos-pessoas';
import type { BotaoNaTela, DadoDaGaveta, Faixa, LinhaNaTela, Selo } from './saude-trabalho';

export type FazerNoCaso =
  | 'ficha' | 'equipamento' | 'foto' | 'ver_foto' | 'tirar_foto' | 'afastamento'
  | 'mandar' | 'ver_papel' | 'numero'
  | 'recado'
  | 'causa' | 'acao_nova'
  | 'abrir_ponto' | 'abrir_loja'
  | 'desfazer';
export type BotaoDoCaso = BotaoNaTela<FazerNoCaso>;
export type LinhaNoCaso = LinhaNaTela<FazerNoCaso>;
/** Os textos prontos: a pessoa copia e manda, por fora do Regem. */
export type Recado = 'papel' | 'copia' | 'sindicato' | 'programa';
export type Momento = 'ficha' | 'comunicar' | 'com_contador' | 'comunicado';
/** O caso aberto por engano só chega ao presidente. */
export type SituacaoDoCaso = 'comunicar' | 'com_contador' | 'comunicado' | 'desfeito';
export type ComOEquipamento = 'estava' | 'sem' | 'nao_sei';

// ─── A lista ────────────────────────────────────────────────────────────────

export interface CasoNaLista { id: string; nome: string; sub: string; quando: string; situacao: SituacaoDoCaso; selo: Selo; frase: string }
export interface ListaDosAcidentes {
  presidente: boolean;
  podeGravar: boolean;
  lojas: { id: string; nome: string }[];
  /** `desfeito`: só vem para o presidente. */
  contagem: { todos: number; comunicar: number; com_contador: number; comunicado: number; desfeito?: number };
  linhas: CasoNaLista[];
  /** Quantos há com o filtro. A lista traz os abertos e os últimos comunicados. */
  total: number;
}
/** Quem pode ter se machucado naquela loja, para abrir o caso. */
export interface QuemPodeSer {
  loja: { id: string; nome: string };
  lojas: { id: string; nome: string }[];
  hoje: string;
  de: string;
  dica: string;
  pessoas: { id: string; nome: string; sub: string }[];
}

// ─── O caso ─────────────────────────────────────────────────────────────────

export interface DialogosDoCaso {
  ficha: { de: string; ate: string; partes: { valor: string; texto: string }[] };
  equipamento: { titulo: string; opcoes: { valor: ComOEquipamento; titulo: string; sub: string }[]; dica: string };
  /** Nulo: o caso já tem o número. `impede`: por que não sai por aqui, e onde se resolve. O texto continua lá, para copiar. */
  mandar: { titulo: string; texto: string; pessoas: { id: string; nome: string }[]; impede: { frase: string; onde: OndeFica | null } | null } | null;
  numero: { de: string; ate: string };
  /** Os afastamentos que o ponto tem perto do dia do acidente. */
  afastamento: { id: string; texto: string }[];
  recados: Partial<Record<Recado, { titulo: string; texto: string }>>;
  causa: { de: string; ate: string; pessoas: { id: string; nome: string }[] } | null;
}
export interface RespostasDaFicha {
  dia: string;
  hora: string | null;
  onde: string | null;
  fazia: string | null;
  viu: string | null;
  parte: string | null;
  atendida: boolean | null;
  atendidaOnde: string | null;
  atendidaHora: string | null;
  equipamento: ComOEquipamento | null;
  /** O do ponto a que o caso aponta. */
  afastamento: string | null;
  numero: string | null;
  numeroEm: string | null;
  oQueFalhou: string | null;
}
export interface CasoNaTela {
  id: string;
  versao: string;
  hoje: string;
  presidente: boolean;
  podeGravar: boolean;
  momento: Momento;
  nome: string;
  sub: string;
  loja: { id: string; nome: string };
  faixa: Faixa;
  fazer: LinhaNoCaso[];
  prazos: { linhas: LinhaNoCaso[]; dica: string; fontes: Fonte[] };
  ficha: { dados: DadoDaGaveta[]; fotos: { id: string; sub: string }[]; botoes: BotaoDoCaso[] };
  papeis: LinhaNoCaso[];
  acoes: { conta: string; linhas: LinhaNoCaso[] };
  respostas: RespostasDaFicha;
  dialogos: DialogosDoCaso;
}
/** `pendente`: guardado, e ainda falta algo que o Regem faz sozinho (a mensagem está saindo). `caso` nulo: ele saiu da vista de quem pediu. */
export interface AnotadoNoCaso { feito: string; repetido: boolean; pendente: boolean; caso: CasoNaTela | null }
export interface PapelMandado { titulo: string; texto: string }
/** O que muda, com quem cuida e até quando. */
export interface AcaoDaCausa { oQue: string; quem: string; ate: string }

// ─── Os textos fixos ────────────────────────────────────────────────────────

/** Na ordem da lista: primeiro quem ainda falta comunicar. */
export const SITUACOES_DO_CASO: readonly { situacao: SituacaoDoCaso; nome: string; tom?: 'critico' | 'aviso' }[] = [
  { situacao: 'comunicar', nome: 'Falta comunicar', tom: 'critico' },
  { situacao: 'com_contador', nome: 'Com o contador', tom: 'aviso' },
  { situacao: 'comunicado', nome: 'Comunicado' },
  { situacao: 'desfeito', nome: 'Aberto por engano' },
];
/** O único lugar em que a tela diz o nome do que ela não guarda. */
export const O_QUE_NAO_FICA = ['O papel do médico. Ele vai da pessoa direto para o contador.', 'O diagnóstico, o remédio e o código da doença.', 'De quem foi a culpa.'] as const;
export const NAO_ESCREVA = 'Não escreva o que o médico disse, nem de quem foi a culpa.';

/** Os limites da porta (`dto/acidente.dto.ts`). */
export const LIMITES_DO_CASO = { onde: 120, fazia: 300, viu: 80, atendidaOnde: 80, oQueFalhou: 600, texto: 4000, acao: 160, acoes: 10, busca: 80 } as const;
/** Como o contador manda: letras, números, ponto, barra e traço, com 4 números ou mais. */
export const ehNumeroDaComunicacao = (v: string): boolean => /^[\p{L}\d][\p{L}\d./-]{3,39}$/u.test(v) && v.replace(/\D/g, '').length >= 4;

/** As palavras que o servidor não deixou entrar, por campo, como a pessoa escreveu. Ficam só na tela, enquanto ela corrige. */
export function oQueNaoCabe(e: unknown): Record<string, string[]> {
  if (!(e instanceof ApiError) || e.code !== 'NAO_CABE_NA_FICHA') return {};
  const { palavras } = (e.details ?? {}) as { palavras?: unknown };
  if (!palavras || typeof palavras !== 'object') return {};
  return Object.fromEntries(Object.entries(palavras).map(([campo, l]) => [campo, Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []]));
}
