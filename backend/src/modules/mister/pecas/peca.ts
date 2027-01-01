import { perfilPadrao, podeAcessar, type Permissoes } from '../../../auth/permissoes';
import type { Area } from '../mister-areas';
import type { Destino, TipoDoAviso } from '../mister-avisos.regras';

// UMA PEÇA DO MISTER — só os tipos, e a régua de quem pode. Uma peça é uma área do Regem que a conversa alcança: a regra, uma consulta, o que ela
// faz e o que ela avisa. Cada uma fica num arquivo desta pasta, e `pecas.ts` é a lista de todas. Quem lê e faz é a área, pelo serviço "pelo
// Mister" dela (`common/pelo-mister.ts`); aqui só há o que a IA lê e o que a pessoa vê em volta disso.
//
// `mister-agente.regras.ts` lê estes arquivos ao carregar: daqui não se importa nada do Mister além de tipos.

export interface QuemPede {
  nivel: string | null | undefined;
  permissoes?: Permissoes | null;
}
/**
 * Para quem a conversa é montada. `tudo`: a avaliação vê a peça inteira, com qualquer chave; a conversa, só o que está ligado. O que é só do presidente
 * nem aparece para os outros: nem o nome da ação, nem o campo, nem a regra.
 */
export interface NaConversaDe {
  tudo: boolean;
  presidente: boolean;
}
/** O caminho do menu, e a tela. */
export interface Lugar {
  onde: string;
  rota: string;
}
type Nivel = 'presidente' | 'gerente';
/** O presidente, e o gerente com a tela no perfil. O gerente sem perfil próprio tem o de fábrica. */
export const daGestaoCom = (chave: string) => (q: QuemPede): boolean => q.nivel === 'presidente' || (q.nivel === 'gerente' && podeAcessar(q.permissoes ?? perfilPadrao('gerente').permissoes, chave as never));
export const soOPresidente = (q: QuemPede): boolean => q.nivel === 'presidente';

export interface AcaoDaPeca {
  nivel: 'botao' | 'pin';
  prazoMin: number;
  /** "abrir as ordens do dia": para a auditoria e o histórico. */
  nome: string;
  /** Até 20 letras: é o que cabe no botão do WhatsApp. */
  autorizar: string;
  naoAgora: string;
  pergunta: string;
  /** O que a IA diz depois de propor. */
  siga: string;
  comecou: string;
  recusada: string;
  area: Area;
  pode(q: QuemPede): boolean;
  quemPode: string;
  /** A recusa a quem não pode. Sem ela, a da peça. */
  semAcesso?: string;
  /** Para os outros, a recusa é a de uma ação que não existe. */
  soDoPresidente?: true;
  /** Sem ela, a da peça. */
  ligada?(): boolean;
  /** Sem ele, o da peça. */
  lugar?: Lugar;
}

export interface AvisoDaPeca {
  grupo: TipoDoAviso['grupo'];
  titulo: string;
  descricao: string;
  /** Para onde pode ir, e para onde vai de fábrica. */
  aceita: readonly (Destino & Nivel)[];
  deFabrica: readonly (Destino & Nivel)[];
  area: Area;
  pode(q: QuemPede): boolean;
  ligada?(): boolean;
  /** Sem ele, o da peça. */
  lugar?: Lugar;
  /** O número da regra do aviso ("a partir de quantas"), quando ele tem um. */
  parametro?: { valores: readonly number[]; deFabrica: number; erro: string };
}

export interface RegraDaPeca {
  /** Termina em quebra de linha. */
  texto: string;
  ligada(): boolean;
  soDoPresidente?: true;
}

export interface Peca extends Lugar {
  ligada(): boolean;
  /** Quando uma parte da peça fica em outra tela. */
  lugarDe?(pedido: Record<string, unknown>): Lugar;
  ve(q: QuemPede): boolean;
  quemVe: string;
  semAcesso: string;
  indisponivel: string;
  regras: readonly RegraDaPeca[];
  definicao(loja: unknown, c: NaConversaDe): { name: string; description: string; input_schema: Record<string, unknown> };
  campos(c: NaConversaDe): Record<string, unknown>;
  /** Sem ela, a peça ligada existe para todos. */
  existe?(c: NaConversaDe): boolean;
  /** O que a IA lê junto de toda foto que a pessoa manda. */
  naFoto?(): string | null;
  acoes: Readonly<Record<string, AcaoDaPeca>>;
  avisos: Readonly<Record<string, AvisoDaPeca>>;
}

export const texto = (description: string) => ({ type: 'string', description });
export const umDe = (lista: readonly string[], description: string) => ({ type: 'string', enum: [...lista], description });
