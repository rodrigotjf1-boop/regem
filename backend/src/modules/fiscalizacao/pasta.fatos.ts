import type { Caso, Nomes } from './caso';
import type { OutrasVezes } from './fiscalizacao.frases';

// O QUE CADA PEÇA DO REGEM DISSE PARA A PASTA (QF3): só o tipo. Quem lê é `pasta.leitura.ts`, cada fonte pela leitura da tela dela (V74); as contas e as
// frases (`pasta.itens.ts`, `pasta.estoque.ts`, `pasta.texto.ts`) só olham para cá. Nenhum número é digitado aqui, e nenhum nome de cliente passa.

/** Os papéis que o Regem sabe juntar. `recibos` e `registro` moram com a contabilidade: aparecem, mas o arquivo é dela. */
export type Chave =
  | 'papel' | 'temperaturas' | 'procedimentos' | 'curso' | 'etiquetas' | 'arrumado' | 'consertos' | 'notas' | 'vendas' | 'fornecedores' | 'ponto' | 'escala' | 'equipamento' | 'exames'
  | 'recibos' | 'registro' | 'licencas' | 'fotos' | 'clientes';
export const CHAVES: readonly Chave[] = [
  'papel', 'temperaturas', 'procedimentos', 'arrumado', 'consertos', 'etiquetas', 'vendas', 'notas', 'fornecedores', 'curso', 'ponto', 'escala', 'equipamento', 'exames', 'recibos', 'registro',
  'licencas', 'fotos', 'clientes',
];

/** O que a fonte respondeu: o dado, ou por que ele não veio. `nada` = ela respondeu, e não há registro no período. */
export type Porque = 'desligado' | 'nao_li' | 'nada';
export type Lido<T> = { v: T } | { nao: Porque };
export const veio = <T>(l: Lido<T> | undefined): l is { v: T } => !!l && 'v' in l;

/** Os dias que a pasta cobre, os dois inteiros. */
export interface Periodo { de: string; ate: string }

export interface FatoPapel { paginas: number | null; como: 'foto' | 'arquivo'; porQuem: string | null }

/** `equipamentoId`: dois aparelhos podem ter o mesmo nome, e a chave da linha é ele (V102). */
export interface MedidaFora { equipamentoId: string; nome: string; dia: string; hora: string; valor: number; depois: { dia: string; hora: string; valor: number } | null; nota: string | null }
export interface FatoTemperaturas extends Periodo {
  equipamentos: string[];
  pedidas: number;
  feitas: number;
  brancos: { equipamentoId: string; nome: string; dia: string; hora: string }[];
  foras: MedidaFora[];
  /** Quem mediu: o nome vai na planilha, porque quem mede assina. */
  mediram: string[];
}
/** `manual`: o manual está assinado, e vai junto. Ele não entra na conta dos procedimentos, como na tela da cozinha. */
export interface FatoProcedimentos { total: number; prontos: string[]; faltam: string[]; manual?: boolean }
export interface FatoCurso { total: number; emDia: number; faltam: string[] }
export interface FatoEtiquetas { itens: { nome: string; dia: string; hora: string }[] }
export interface FatoArrumado { id: string; texto: string; dia: string; comFoto: boolean; comNota: boolean }
/** O que ainda está na lista da loja. */
export interface FatoAberto { id: string; texto: string; ate: string | null; com: string | null }
export interface FatoConsertos { itens: { id: string; nome: string; dia: string; quem: string | null; comFoto: boolean }[] }

/** Uma entrada de mercadoria: a nota, ou a compra que alguém lançou sem nota. */
export interface NotaDaPasta {
  id: string;
  dia: string;
  /** O número escrito, ou a chave de 44 da nota. Sem os dois, é compra sem nota. */
  numero: string | null;
  chave: string | null;
  fornecedor: string | null;
  cnpj: string | null;
  lancou: string | null;
  temFoto: boolean;
  itens: { itemId: string; nome: string; unidade: string; quantidade: number }[];
}
export const temNota = (n: Pick<NotaDaPasta, 'numero' | 'chave'>): boolean => !!(n.numero || n.chave);
export interface FatoNotas extends Periodo { notas: NotaDaPasta[] }
export interface FatoFornecedores { lista: { nome: string; cnpj: string | null }[] }

/** Uma bebida na conta que o fiscal faz, toda na unidade em que a loja a controla. */
export interface BebidaDaConta {
  itemId: string;
  nome: string;
  unidade: string;
  /** Quanto leva cada venda, quando é sempre igual: é o que deixa a conta sair em doses. */
  dose: number | null;
  tinha: number;
  comNota: number;
  semNota: number;
  vendeu: number;
  /** O que a loja anotou como perda, quebra ou ajuste: fica à vista, e fora do "deveria ter". */
  perdas: number;
  /** O que saiu para fazer outro produto da casa: também fica à vista, e fora. */
  producao?: number;
  contou: { dia: string; quantidade: number } | null;
  /** A loja contou antes do último dia do período: a conta vai até o dia em que ela contou, e não compara com venda de depois. */
  ateAContagem?: Pick<BebidaDaConta, 'comNota' | 'semNota' | 'vendeu' | 'perdas' | 'producao'> | null;
}
export interface FatoVendas extends Periodo {
  bebidas: (BebidaDaConta & { meses: { mes: string; vendeu: number }[] })[];
  /** `quantidade` nula: a venda antiga, em que só se sabe o que saiu do estoque. */
  porDia: { dia: string; produto: string; quantidade: number | null; itens: { itemId: string; consumo: number }[] }[];
  /** Vendas sem o consumo guardado em cada produto: a bebida foi contada pelo que saiu do estoque na hora. */
  semOProduto: number;
}

/** Pelo id: duas pessoas podem ter o mesmo nome (V102). */
export interface FatoPonto extends Periodo {
  pessoas: number;
  incompletos: { id: string; nome: string; dias: string[] }[];
  /** A loja bate o ponto num relógio da Secullum: o espelho que vale sai por lá, e não daqui. */
  pelaSecullum?: boolean;
}
export interface FatoEscala extends Periodo { pessoas: number; turnos: number }
export interface FatoEquipamento { pessoas: number; confirmaram: number }
export interface FatoExames { pessoas: number; semData: string[] }
/** `faltam`: o que este papel pede e que não está em Vencimentos. */
export interface FatoLicencas { itens: { id: string; nome: string; venceEm: string | null; temArquivo: boolean }[]; faltam: { tipo: string; nome: string }[] }
export interface FatoFotos { itens: { id: string; dia: string; hora: string }[] }
/** Só existe depois de o presidente liberar, e só para este papel. */
export interface FatoClientes { pedidos: number; campos: string[] }

export interface Fatos {
  papel?: Lido<FatoPapel>;
  temperaturas?: Lido<FatoTemperaturas>;
  procedimentos?: Lido<FatoProcedimentos>;
  curso?: Lido<FatoCurso>;
  etiquetas?: Lido<FatoEtiquetas>;
  arrumado?: Lido<{ itens: FatoArrumado[] }>;
  consertos?: Lido<FatoConsertos>;
  notas?: Lido<FatoNotas>;
  vendas?: Lido<FatoVendas>;
  fornecedores?: Lido<FatoFornecedores>;
  ponto?: Lido<FatoPonto>;
  escala?: Lido<FatoEscala>;
  equipamento?: Lido<FatoEquipamento>;
  exames?: Lido<FatoExames>;
  licencas?: Lido<FatoLicencas>;
  fotos?: Lido<FatoFotos>;
  clientes?: Lido<FatoClientes>;
}

/** A pasta inteira, antes de virar tela, arquivo ou texto. */
export interface MaterialDaPasta {
  caso: Caso;
  nomes: Nomes;
  periodo: Periodo;
  /** O que o papel pede, mais o que a pessoa pôs. */
  chaves: readonly Chave[];
  /** O que a pessoa tirou da parte do fiscal: continua à vista do lado de cá. */
  tirados: readonly string[];
  /** As compras que alguém pediu para tirar da conta: viram pergunta, e a linha fica. */
  pediuTirar: readonly string[];
  fatos: Fatos;
  abertos: readonly FatoAberto[];
  outras: OutrasVezes | null;
  liberado: { campos: readonly string[] } | null;
}
