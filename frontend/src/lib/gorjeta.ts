// OS TIPOS DA GORJETA DO MÊS (protótipo `mockups/regem-prazos-das-pessoas.html`, aba "Gorjeta"; mig 636): o que o servidor manda à parte
// "Gorjeta" de Prazos e sindicato e à "Minha gorjeta" de Meu ponto. As contas, as situações e os textos chegam prontos. O
// `scripts/check-gorjeta.mjs` compara cada tipo daqui com as respostas gravadas do serviço.
import type { Fonte, ItemNaTela, OndeFica, RecadoNaTela, Tom, Topo } from './prazos-pessoas';

export type FormaDeDividir = 'horas' | 'igual';
export type OrigemDaRegra = 'convencao' | 'acordo' | 'contrato';

// ─── O mês ───────────────────────────────────────────────────────────────

export type SituacaoDaLoja = 'em_curso' | 'sem_regra' | 'sem_taxa' | 'aberta' | 'reaberta' | 'fechada';
export interface LojaNaLista { id: string; nome: string; situacao: SituacaoDaLoja; rotulo: string; tom: Tom }

export interface LinhaDoQueEntrou { nome: string; detalhe: string; centavos: number }
/** `dividir` nulo: sem a regra, o Regem só soma. */
export interface OQueEntrou { formas: LinhaDoQueEntrou[]; total: LinhaDoQueEntrou; fica: LinhaDoQueEntrou | null; dividir: LinhaDoQueEntrou | null }
/** `horas` nulas: ainda faltam. `centavos` nulos: quem olha não vê valores, ou falta algo para a conta sair. */
export interface LinhaDaDivisao { id: string; nome: string; funcao: string; pontos: number | null; horas: string | null; nota: string | null; pendente: boolean; centavos: number | null }
export interface ForaDaDivisao { id: string; nome: string; funcao: string; porque: string; porEscolha: boolean; soPresidente: boolean }
export interface ParaConferir {
  chave: 'reter' | 'pontos' | 'funcao' | 'ponto' | 'sem_ponto' | 'ninguem' | 'folha' | 'imposto';
  titulo: string;
  texto: string;
  onde: OndeFica | null;
  pessoaId: string | null;
  podeFicarFora: boolean;
  fonte: Fonte | null;
  /** Impede de fechar. */
  falta: boolean;
}
export interface EnvioNaTela {
  como: 'pacote' | 'whatsapp' | 'ninguem';
  situacao: 'nao_mandada' | 'mandando' | 'foi' | 'nao_foi' | 'incerto';
  texto: string;
  onde: OndeFica | null;
  para: string | null;
  podeMandar: boolean;
  versao: string | null;
}
export interface PassoDaGorjeta { id: string; texto: string; quem: string; quando: string; em: string }
export interface LojaNaTela {
  id: string;
  nome: string;
  situacao: 'em_curso' | 'sem_regra' | 'sem_taxa' | 'fechada' | 'falta' | 'pronta';
  topo: Topo;
  /** O que o presidente viu: ele a devolve ao fechar. */
  versao: string | null;
  regra: { texto: string; detalhe: string; forma: FormaDeDividir } | null;
  entrou: OQueEntrou | null;
  divisao: { porHoras: boolean; linhas: LinhaDaDivisao[]; fora: ForaDaDivisao[]; pe: string } | null;
  conferir: ParaConferir[];
  conferencia: { versao: string; pode: boolean; feita: { texto: string; mudou: boolean } | null } | null;
  fechar: { titulo: string; linhas: { nome: string; valor: string }[]; texto: string } | null;
  fechamento: { id: string; podeReabrir: boolean; mudou: string[]; folha: { foi: boolean; texto: string } | null } | null;
  envio: EnvioNaTela | null;
  historico: PassoDaGorjeta[];
}
export interface GorjetaNaTela {
  hoje: string;
  mes: string;
  nomeDoMes: string;
  meses: { mes: string; nome: string }[];
  ehPresidente: boolean;
  comValores: boolean;
  comRecado: boolean;
  lojas: LojaNaLista[];
  semLoja: string | null;
  loja: LojaNaTela | null;
}
/** O dinheiro escrito nos textos do servidor não se parte em duas linhas: sem isto, na tela estreita o "R$" ficava em cima e o número embaixo. */
export const semPartirValor = <T>(x: T): T => JSON.parse(JSON.stringify(x).replace(/R\$ (?=[\d-])/g, 'R$\u00a0')) as T;
export interface GorjetaGravada { feito: true; repetido: boolean; mensagem: string; pagina: GorjetaNaTela }
/** `feito` falso: a planilha não foi, ou o WhatsApp não respondeu. A `mensagem` diz qual. */
export interface PlanilhaMandada { feito: boolean; repetido: boolean; mensagem: string }

// ─── A regra da loja ─────────────────────────────────────────────────────────

export interface FuncaoNaRegra { id: string; nome: string; pessoas: number; gerencia: boolean; entra: boolean; pontos: number | null }
export interface RegraNaTela {
  loja: string;
  nome: string;
  versao: string;
  forma: FormaDeDividir | null;
  origem: OrigemDaRegra | null;
  retem: number;
  confirmada: string | null;
  /** Até quanto a loja pode guardar, em %. Zero vem com o porquê e onde se resolve. */
  reter: { ate: number; porque: string | null; onde: OndeFica | null; opcoes: number[] };
  clausula: ItemNaTela | null;
  funcoes: FuncaoNaRegra[];
  lei: { texto: string; fonte: Fonte };
  /** A conta do imposto de 2027 ao lado da escolha, com o último mês que acabou. Nulo: não é o caso desta loja. */
  imposto: { texto: string; onde: OndeFica | null; fonte: Fonte } | null;
}
export interface RegraGravada { feito: true; repetido: boolean; mensagem: string; regra: RegraNaTela }
export interface CorpoDaRegra { forma: FormaDeDividir | 'nenhuma'; origem: OrigemDaRegra | null; retem: number; funcoes: { id: string; entra: boolean; pontos: number | null }[] }

// ─── O recado, e a parte de cada um ─────────────────────────────────────────────────

/** Qual é a regra da loja, ou se a gorjeta de um mês fechado entrou na folha. */
export type QualPergunta = { assunto: 'regra'; loja: string } | { assunto: 'folha'; loja: string; mes: string };
export type RecadoDaGorjeta = Omit<RecadoNaTela, 'assunto'> & { assunto: QualPergunta['assunto'] };
export interface PerguntaMandada { feito: true; repetido: boolean; whatsapp: string }

/** `total` e `equipe` nulos: com menos de três na divisão, eles diriam a parte da outra pessoa. */
export interface MinhaParte { mes: string; nome: string; loja: string; centavos: number; total: number | null; equipe: number | null; horas: string | null; pontos: string }
export interface MinhaGorjeta { aberto: { mes: string; nome: string; texto: string } | null; meses: MinhaParte[] }

// ─── O formulário da regra ──────────────────────────────────────────────────────

export const FORMAS: { v: CorpoDaRegra['forma']; nome: string; nota: string }[] = [
  { v: 'nenhuma', nome: 'Ainda não definida', nota: 'O Regem só soma o que entrou, e não divide.' },
  { v: 'horas', nome: 'Horas × pontos da função', nota: 'Quem trabalhou mais horas, numa função com mais pontos, recebe mais.' },
  { v: 'igual', nome: 'Por igual', nota: 'Quem trabalhou no mês recebe a mesma parte.' },
];
export const ORIGENS: { v: OrigemDaRegra; nome: string }[] = [
  { v: 'convencao', nome: 'Da convenção' },
  { v: 'acordo', nome: 'De um acordo da loja' },
  { v: 'contrato', nome: 'Do contrato' },
];
export const PONTOS = { min: 1, max: 100 } as const;

export interface FuncaoNoFormulario { id: string; entra: boolean; pontos: string }
export const funcoesDoFormulario = (funcoes: readonly FuncaoNaRegra[]): FuncaoNoFormulario[] =>
  funcoes.map(({ id, entra, pontos }) => ({ id, entra, pontos: pontos === null ? '' : String(pontos) }));

/** Um número inteiro de 1 a 100, ou em branco. `undefined`: o que está escrito não serve. */
export function pontosEscritos(texto: string): number | null | undefined {
  const limpo = texto.trim();
  if (!limpo) return null;
  const n = /^\d{1,3}$/.test(limpo) ? Number(limpo) : NaN;
  return n >= PONTOS.min && n <= PONTOS.max ? n : undefined;
}
