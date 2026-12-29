// AS FORMAS DA SEGURANÇA DOS ALIMENTOS NAS TELAS (fases S3 e S4; protótipo `mockups/regem-seguranca-dos-alimentos.html`, abas "Equipe e
// papéis" e "Quando dá problema"): a equipe da cozinha, os procedimentos, a pasta do fiscal, os recolhidos da Anvisa, o caso "passei mal" e
// o prato tirado de venda. Quem conta, decide e escreve as frases é o servidor (`backend/src/modules/seguranca-alimentos`): aqui ficam só as
// formas do que ele manda, as cores e o que a tela junta. O `check:equipe-da-cozinha` confere estas formas contra as respostas gravadas.
import type { Tom } from './contas-a-pagar';

export interface Loja {
  id: string;
  nome: string;
}
export type TomDoServidor = 'crit' | 'warn' | 'info' | 'ok';
export interface FaixaDoServidor {
  tom: TomDoServidor;
  titulo: string;
  texto: string;
}
export const TOM: Record<TomDoServidor, Tom> = { crit: 'critico', warn: 'aviso', info: 'info', ok: 'ok' };

// ───────────────────────────────────────────── a equipe da cozinha ─────────────────────────────────────────────

export type SituacaoDaPessoa = 'falta' | 'vence' | 'ok';
export const SITUACOES_DA_PESSOA: readonly { id: SituacaoDaPessoa; nome: string; tom: 'critico' | 'aviso' | 'ok' }[] = [
  { id: 'falta', nome: 'Falta algo', tom: 'critico' },
  { id: 'vence', nome: 'Vence logo', tom: 'aviso' },
  { id: 'ok', nome: 'Em dia', tom: 'ok' },
];
export interface LinhaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  situacao: SituacaoDaPessoa;
  curso: string;
  exame: string;
  /** Hoje, longe da comida. */
  fora: boolean;
}
export interface FuncaoSemResposta {
  /** Nula: as pessoas estão sem função no cadastro. */
  id: string | null;
  nome: string;
  pessoas: string[];
}
export type ChaveDoQueFalta = 'procedimentos' | 'curso' | 'exame' | 'pratos' | 'etiquetas' | 'pacote' | 'cartaz';

export type Peca = 'manual' | 'higiene' | 'limpeza' | 'agua' | 'pragas' | 'treino' | 'chegada' | 'manutencao' | 'lixo' | 'transporte';
export type SituacaoDaPeca = 'ok' | 'rascunho' | 'pergunta';
export const TOM_DA_PECA = { ok: 'ok', rascunho: 'info', pergunta: 'aviso' } as const satisfies Record<SituacaoDaPeca, string>;
export interface LinhaDoProcedimento {
  peca: Peca;
  nome: string;
  texto: string;
  situacao: SituacaoDaPeca;
  chip: string;
}
export interface PiaNaTela {
  id: string;
  nome: string;
  foto: string | null;
  texto: string;
  versao: string;
}
export interface PiasNaTela {
  texto: string;
  situacao: 'ok' | 'falta';
  chip: string;
  lista: PiaNaTela[];
}
export interface AbaDaEquipe {
  loja: Loja;
  /** Com mais de uma, a tela mostra o seletor. */
  lojas: Loja[];
  podeGravar: boolean;
  /** Quem diz que função mexe com a comida é o presidente. */
  podeEscolher: boolean;
  faixa: FaixaDoServidor | null;
  falta: { titulo: string; linhas: { chave: ChaveDoQueFalta; titulo: string; detalhe: string }[] } | null;
  pessoas: LinhaDaPessoa[];
  semResposta: FuncaoSemResposta[];
  /** Falso: ninguém disse ainda que função mexe com a comida, e a tela começa por aí. */
  jaDisse: boolean;
  responde: string | null;
  /** "Anotar o curso" oferece ler a foto do certificado. */
  leCertificado: boolean;
  procedimentos: { manual: LinhaDoProcedimento; lista: LinhaDoProcedimento[] };
  pias: PiasNaTela;
  pasta: { parte: string; nome: string; texto: string; ok: boolean }[];
}
/** O que falta e se resolve em Cadastros › Cardápio › Avisos ao cliente: os pratos, o prazo da etiqueta e o pacote ficam lá, nesta ordem. */
export const NO_CARDAPIO: readonly ChaveDoQueFalta[] = ['pratos', 'etiquetas', 'pacote'];
export const AVISOS_AO_CLIENTE = '/produtos?aba=avisos';

export interface CursoNaTela {
  id: string;
  dia: string;
  horas: string;
  papel: string;
  quem: string | null;
}
export interface GavetaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  loja: Loja;
  topo: FaixaDoServidor;
  curso: { feitoEm: string; horas: string | null; papel: string | null; pede: string; fonte: string | null; todos: CursoNaTela[]; mandado: string | null };
  exame: { ultimo: string; ate: string | null; pede: string; fonte: string | null; aviso: string };
  hoje: { fora: { id: string; frase: string } | null; fonte: string | null };
  /** O botão principal: o que falta primeiro. Nulo: está em dia. */
  acao: 'curso' | 'exame' | null;
  pode: { anotar: boolean; porque: string | null; exameNao: string | null; mandar: boolean };
  versao: string;
  versaoNaSaude: string | null;
}
export interface AnotadoNaPessoa {
  feito: string;
  repetido: boolean;
  /** Nula: a pessoa saiu da lista desta loja. */
  gaveta: GavetaDaPessoa | null;
}
export type CertificadoLido =
  | { especie: 'certificado'; dia: string | null; horas: number | null; escola: string | null; aviso: string }
  | { especie: 'saude' | 'outro' | 'nao_li'; aviso: string };

export interface Secao {
  titulo: string;
  itens: string[];
}
export interface GavetaDoProcedimento {
  peca: Peca;
  nome: string;
  loja: Loja;
  situacao: SituacaoDaPeca;
  chip: string;
  topo: FaixaDoServidor;
  /** O que se lê e se assina agora. Nulo: falta resposta. */
  texto: Secao[] | null;
  /** A loja escreveu o texto dela no lugar do pronto. */
  mudado: boolean;
  perguntas: { chave: string; texto: string; ajuda: string | null; resposta: string }[];
  /** A versão que a equipe tem hoje, quando o texto de agora já é outro. */
  valendo: { versao: number; texto: Secao[] } | null;
  assinado: { versao: number; em: string; por: string | null } | null;
  leitura: { texto: string; faltam: string[] } | null;
  regra: { texto: string; fonte: string | null };
  assinar: { valeDesde: string; quemLe: string } | null;
  acao: 'responder' | 'assinar' | 'mandar' | null;
  podeGravar: boolean;
  versao: string;
}
export interface ProcedimentoGravado {
  feito: string;
  repetido: boolean;
  gaveta: GavetaDoProcedimento;
}
export interface FuncaoNaTela {
  id: string;
  nome: string;
  /** Nulo: ninguém disse. */
  mexe: boolean | null;
  pessoas: number;
}

/** Os tetos do texto do procedimento: o servidor confere os mesmos. */
export const TETO_DO_TEXTO = { resposta: 400, linha: 500, linhas: 30 } as const;
/** O texto do campo grande, uma linha por item, vira a lista do servidor. */
export const emItens = (campo: string): string[] =>
  campo
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
/** Por que o texto não cabe; vazio quando cabe. */
export function naoCabe(texto: readonly Secao[]): string {
  for (const s of texto) {
    if (s.itens.length === 0) return `"${s.titulo}" ficou em branco.`;
    if (s.itens.length > TETO_DO_TEXTO.linhas) return `"${s.titulo}" passou de ${TETO_DO_TEXTO.linhas} linhas.`;
    if (s.itens.some((i) => i.length > TETO_DO_TEXTO.linha)) return `Em "${s.titulo}", uma linha passou de ${TETO_DO_TEXTO.linha} letras. Divida em duas.`;
  }
  return '';
}

// ───────────────────────────────────────────── os ajustes ─────────────────────────────────────────────

export type MesesDoTreino = 6 | 12 | 24;
export type QuemChama = 'gerente' | 'presidente' | 'os_dois';
export interface AjustesDosAlimentos {
  loja: Loja;
  lojas: Loja[];
  podeMudar: boolean;
  /** Quem responde pela cozinha. Nulo também quando quem respondia saiu da equipe. */
  responsavelId: string | null;
  saiu: boolean;
  candidatos: { id: string; nome: string; funcao: string }[];
  repetir: MesesDoTreino;
  cursoOnde: string | null;
  lerAnvisa: boolean;
  quemChama: QuemChama;
  versao: string;
}

/** O endereço do curso: o que a pessoa abre no navegador, sem usuário nem senha dentro. O servidor confere o mesmo. */
export function enderecoCabe(v: string): boolean {
  try {
    const u = new URL(v.trim());
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && u.hostname.includes('.') && u.href.length <= 300;
  } catch {
    return false;
  }
}

// ───────────────────────────────────────────── em Tarefas ─────────────────────────────────────────────

export interface LeituraParaMim {
  documento: string;
  versao: number;
  nome: string;
  loja: string;
  /** O texto mudou desde a versão que a pessoa leu. */
  novo: boolean;
  texto: Secao[];
}
export interface ParaMim {
  curso: { onde: string; texto: string } | null;
  leituras: LeituraParaMim[];
}

// ───────────────────────────────────────────── os recolhidos ─────────────────────────────────────────────

export type SituacaoDoRecolhido = 'confira' | 'separado' | 'outro' | 'acabou';
export const SITUACOES_DO_RECOLHIDO: readonly { id: SituacaoDoRecolhido; nome: string; tom: 'critico' | 'aviso' | 'ok' | 'neutro' }[] = [
  { id: 'confira', nome: 'Confira o lote', tom: 'critico' },
  { id: 'separado', nome: 'Separado', tom: 'aviso' },
  { id: 'outro', nome: 'Não é o seu lote', tom: 'ok' },
  { id: 'acabou', nome: 'Já tinha acabado', tom: 'neutro' },
];
export type RespostaDoLote = 'recolhido' | 'outro' | 'ilegivel';
/** Os tetos que o servidor confere: as letras do lote e as etiquetas "NÃO USAR" de uma vez, do produto recolhido e do caso. */
export const TETO_DO_LOTE = 40;
export const ETIQUETAS_DO_RECOLHIDO = 30;
export const COPIAS_DO_CASO = 10;
export interface LinhaDoRecolhido {
  id: string;
  nome: string;
  marca: string;
  disse: string;
  publicado: string;
  naLoja: string;
  comprado: string;
  situacao: SituacaoDoRecolhido;
  situacaoNome: string;
}
export interface RecolhidosNaTela {
  loja: Loja;
  lojas: Loja[];
  podeGravar: boolean;
  /** `emDia`: a lista de hoje foi lida. Só assim a tela pode dizer que nada foi recolhido. */
  leitura: { emDia: boolean; tom: 'ok' | 'warn' | 'info'; titulo: string; texto: string; lendo: boolean; podeTentar: boolean };
  faixa: FaixaDoServidor | null;
  itens: LinhaDoRecolhido[];
}
export interface PratoQueLeva {
  id: string;
  nome: string;
  /** Tirado de venda nesta loja. */
  fora: boolean;
}
export interface GavetaDoRecolhido {
  id: string;
  nome: string;
  marca: string;
  loja: Loja;
  situacao: SituacaoDoRecolhido;
  situacaoNome: string;
  topo: FaixaDoServidor;
  anvisa: { quando: string; medida: string; empresa: string | null; produtos: string[]; processo: string; diario: string };
  compra: { de: string; em: string; sobra: string; lotes: string | null };
  onde: { pratos: PratoQueLeva[]; complementos: string[] };
  passos: { titulo: string; texto: string }[];
  respostas: { id: RespostaDoLote; nome: string; efeito: string }[];
  conferencias: { id: string; quando: string; quem: string; resposta: RespostaDoLote; respostaNome: string; lote: string | null; foto: string | null }[];
  pode: { conferir: boolean; etiquetas: number | null };
  versao: string;
}
export interface LoteLido {
  fotoRef: string;
  lote: string | null;
  texto: string;
}

// ───────────────────────────────────────────── o prato tirado de venda ─────────────────────────────────────────────

export type OrigemDaRetirada = 'caso' | 'recolhido' | 'a_mao';
/** De onde a pessoa está tirando o prato: o caso e o aviso da Anvisa já dizem a loja. */
export interface DeOnde {
  origem: OrigemDaRetirada;
  origemId?: string;
  lojaId?: string;
  todas?: 'sim';
}
export interface ForaNaLoja {
  desde: string | null;
  quem: string | null;
  porQue: string | null;
}
export type SituacaoDoCanal = 'sai' | 'caminho' | 'falta';
/** O que cada canal respondeu, depois de tirar. */
export const SITUACAO_DO_CANAL: Record<SituacaoDoCanal, { nome: string; tom: 'ok' | 'aviso' | 'critico' }> = {
  sai: { nome: 'Fora de venda', tom: 'ok' },
  caminho: { nome: 'A caminho', tom: 'aviso' },
  falta: { nome: 'Falta você', tom: 'critico' },
};
export interface RetratoDoPrato {
  produto: Loja;
  lojas: { id: string | null; nome: string | null; fora: ForaNaLoja | null }[];
  /** Fora de venda em todas as lojas acima. */
  fora: boolean;
  combos: string[];
  canais: { canal: string; nome: string; situacao: SituacaoDoCanal; frase: string }[];
  pedidos: { numero: string; loja: string | null; situacao: string; situacaoDita: string; quando: string; leva: string[] }[];
  aviso: string | null;
  podeTirar: boolean;
}
export type Retirada = RetratoDoPrato & { repetido: boolean; frase: string };
export interface ItemForaDeVenda {
  produto: Loja;
  lojas: ({ id: string | null; nome: string | null } & ForaNaLoja)[];
  combos: string[];
  /** O que a pessoa está vendo: volta no "Voltar a vender". */
  visto: string;
}

// ───────────────────────────────────────────── o caso "passei mal" ─────────────────────────────────────────────

/** O sinal da triagem que abre o painel do caso. */
export const SINAL_DO_PAINEL = 'passou_mal';
export type PassoDoCaso = 'responder' | 'tirar' | 'separar' | 'guardar' | 'vigilancia';
/** O que a pessoa marca com um toque. `mais_de_uma`: quem leu a conversa disse que mais de uma pessoa passou mal. */
export type MarcaDoCaso = 'responder' | 'separar' | 'vigilancia' | 'mais_de_uma';
export interface CasoPassouMal {
  id: string;
  loja: Loja | null;
  aberto: boolean;
  faixa: FaixaDoServidor;
  fazer: { passo: PassoDoCaso; titulo: string; texto: string; feito: string | null; primeiro: boolean; marca: string | null }[];
  voltar: string | null;
  juntei: { chave: string; rotulo: string; linhas: string[]; nota: string | null; sabe: boolean }[];
  naoEscreva: string[];
  resposta: string;
  pratos: PratoQueLeva[];
  vigilancia: { cidade: string | null; telefone: string | null; fonte: string | null };
  maisDeUma: { marca: string; dito: string } | null;
  pode: { marcar: boolean; avisar: boolean; tirar: boolean; etiquetas: boolean };
}

/** A peça está desligada nesta instalação: o bloco que se acrescenta a uma tela de todos some, sem aviso. */
export const DESLIGADA = 'ALIMENTOS_INDISPONIVEL';
