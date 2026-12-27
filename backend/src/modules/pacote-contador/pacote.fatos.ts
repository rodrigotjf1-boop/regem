// O QUE CADA LEITURA ENTREGA, antes de virar tela, arquivo ou e-mail. Só tipos. Quem lê o banco (`fontes/`) preenche, e a composição
// (`pacote.fiscal.ts`, `pacote.folha.ts`) escreve. Dinheiro em centavos inteiros; tempo em minutos; dia 'AAAA-MM-DD' da loja.
import type { Batida, LinhaGuardada } from './pacote.correcao';
import type { ItemDaContagem } from './pacote.contagem';
import type { ParteId } from './pacote.partes';
import type { DoCanal, Forma, SemNota, Valor } from './pacote.soma';
import type { OndeFica } from './pacote.textos';

export type Loja = { id: string; nome: string };

/** A parte que ainda não tem de onde sair: diz por quê e onde se liga. O resto do pacote vai do mesmo jeito. */
export type NaoLigada = { porque: string; onde: OndeFica | null };

// ─── Fiscal ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type NotasDaLoja = {
  loja: Loja;
  autorizadas: Valor;
  canceladas: number;
  inutilizadas: number;
  /** Notas do mês que ainda não têm a resposta da SEFAZ. */
  esperando: number;
};
export type FatosEmitidas = { vendas: number; porLoja: NotasDaLoja[]; semNota: SemNota[] };

export type ComprasDaLoja = {
  loja: Loja;
  notas: Valor;
  /** Chegou só o resumo: o arquivo inteiro ainda não. */
  soResumo: number;
  /** A busca dela não está trazendo notas: o porquê, em poucas palavras. Nulo: em dia. */
  parada: string | null;
};
export type FatosCompra = { porLoja: ComprasDaLoja[]; cupons: Valor };

export type VendasDaLoja = {
  loja: Loja;
  venda: Valor;
  formas: Forma[];
  cancelamentos: Valor;
  descontos: number;
  taxaDeServico: number;
  /** Contas do mês que ainda estão abertas. */
  abertas: number;
};
export type FatosVendas = { porLoja: VendasDaLoja[]; canais: DoCanal[] };

export type Bebida = { produtoId: string; nome: string; ncm: string; lojaId: string; loja: string; centavos: number; quantidade: number };
export type FatosBebida = { itens: Bebida[] };

export type ContagemDaLoja = {
  loja: Loja;
  itens: ItemDaContagem[];
  /** Itens com saldo no Regem que ninguém contou dentro da janela. */
  semContar: number;
};
export type FatosEstoque = { ultimoDia: string; contaAte: string; porLoja: ContagemDaLoja[] };

export type AReceber = { grupo: string; nome: string; lojaId: string; loja: string; centavos: number; porque: string };
export type FatosAReceber = { itens: AReceber[]; ultimoDia: string };

export type ContaDoBanco = {
  id: string;
  /** "Loja Centro" ou, com mais de uma conta na loja, "Loja Centro, conta final 1234". */
  nome: string;
  /** Os últimos números da conta, para o nome do arquivo quando a loja tem mais de uma. */
  final: string | null;
  lojaId: string | null;
  /** Até que dia o extrato do mês está inteiro. Nulo: nada do mês foi importado. */
  ate: string | null;
  faltam: string[];
  movimentos: number;
  /** Os marcados como "não é da loja": não vão. */
  foraDaLoja: number;
};
export type FatosExtrato = {
  contas: ContaDoBanco[];
  /** O mês da conciliação foi fechado? Nulo: a conciliação não está ligada. */
  conciliacao: { fechada: boolean } | null;
};

// ─── Folha ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type DiaIncompleto = { dia: string; falta: 'entrada' | 'saida' | 'intervalo'; detalhe: string | null };
export type DiaNoPonto = {
  dia: string;
  batidas: Batida[];
  /** O que o dia vale na conta: trabalhado, falta ou abonado (sem dizer por quê). */
  vale: 'trabalhado' | 'falta' | 'abonado';
  extraMin: number;
  noiteMin: number;
  atraso: boolean;
};
export type PessoaNoPonto = {
  id: string;
  nome: string;
  loja: Loja;
  extraMin: number;
  noiteMin: number;
  faltas: number;
  atrasos: number;
  incompletos: DiaIncompleto[];
  dias: DiaNoPonto[];
};
export type FatosPonto = {
  pessoas: PessoaNoPonto[];
  /** As lojas que batem o ponto na Secullum: as horas são do cálculo dela, e o arquivo oficial sai de lá. */
  naSecullum: Loja[];
};

export type FatosGorjeta = { taxaDeServico: number; fechada: boolean; pessoas: { id: string; nome: string; loja: Loja; centavos: number }[] };

export type MudancaDaEquipe = {
  chave: string;
  pessoaId: string;
  nome: string;
  loja: Loja;
  tipo: 'entrou' | 'saiu' | 'experiencia' | 'afastou' | 'ferias';
  dia: string;
  /** "Entrou em 07/12/2026". */
  texto: string;
  /** "Atendente, CLT, em experiência". Do afastamento, só as datas. */
  detalhe: string | null;
  /** O que ainda falta saber dela: "o dia da volta". */
  falta: string | null;
  onde: OndeFica | null;
};
export type FatosEquipe = { mudancas: MudancaDaEquipe[] };

export type JornadaDaPessoa = {
  id: string;
  nome: string;
  loja: Loja;
  funcao: string | null;
  horasPorSemana: number | null;
  horario: string | null;
  folgas: string | null;
};
export type FatosJornada = { pessoas: JornadaDaPessoa[] };

// ─── O que a composição devolve ──────────────────────────────────────────────────────────────────────────────────────────

export type Falta = {
  chave: string;
  texto: string;
  lojaId: string | null;
  onde: OndeFica | null;
};

export type Tom = 'ok' | 'ouro' | 'aviso' | 'erro' | 'neutro';
export type LinhaDaGaveta = {
  rotulo: string;
  /** Um texto do lado ou, no lugar dele, um valor em centavos. Nunca os dois. */
  valor: string | null;
  centavos: number | null;
  detalhe: string | null;
  marca: { tom: Tom; texto: string } | null;
};
export type Secao = { titulo: string; texto: string | null; linhas: LinhaDaGaveta[] };

/** O que cada arquivo é: quem gera os bytes escolhe por aqui, e o `alvo` diz de qual loja ou conta. */
export type TipoDeArquivo =
  | 'xml_emitidas' | 'relacao' | 'xml_compra' | 'cupons' | 'vendas' | 'bebida' | 'contagem' | 'areceber' | 'ofx'
  | 'ponto' | 'horas' | 'gorjeta' | 'equipe' | 'jornada';
export type ArquivoDoPacote = {
  tipo: TipoDeArquivo;
  alvo: string | null;
  nome: string;
  detalhe: string;
  /** A pasta dele no "Baixar tudo": o nome de uma loja ou, sem loja, a raiz. */
  lojaId: string | null;
};

export type Composta = {
  id: ParteId;
  ligada: boolean;
  /** As duas linhas de "O que vai". */
  vai: [string, string];
  faltas: Falta[];
  secoes: Secao[];
  arquivos: ArquivoDoPacote[];
  acao: { texto: string; onde: OndeFica } | null;
  linhas: LinhaGuardada[];
};

export type Contexto = {
  mes: string;
  hoje: string;
  /** As lojas que quem olha enxerga. */
  lojas: Loja[];
  /** O presidente vê os valores; o gerente, o que falta da loja dele, sem valor nenhum. */
  valores: boolean;
};
