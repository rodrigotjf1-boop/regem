// MOVIMENTAÇÕES DO PRODUTO (frente "Movimentações do estoque", M2; protótipo `mockups/regem-estoque-movimentacoes.html`): os tipos
// do que `GET /estoque/movimentacoes` devolve e as contas da tela (a espécie da linha, as unidades da correção, os números).
// A régua de quem pode corrigir é do servidor (`acoes` de cada linha); a tela só mostra.

import { unidadesDoProduto, type Conversao } from './conversao-unidade';

export type FiltroDoTipo = 'todas' | 'entradas' | 'saidas' | 'ajustes' | 'corrigidas';

export type AcoesDaLinha = { corrigir: boolean; desfazer: boolean; soCusto: boolean; bloqueio?: string };

export type CorrecaoDaLinha = {
  estado: 'corrigida' | 'desfeita';
  vezes: number;
  antes: { quantidade: number; custoUnitario?: number | null };
  motivo: string | null;
  liberadoPor: string | null;
  em: string | null;
};

export type LinhaDoMovimento = {
  id: string;
  tipo: 'entrada' | 'saida' | 'ajuste' | 'vendas';
  origem: string;
  data: string;
  criadoEm: string;
  quantidade: number;
  documento?: string | null;
  motivo?: string | null;
  linhaViva?: string | null;
  saldoDepois: number;
  contado?: number;
  correcao?: CorrecaoDaLinha | null;
  acoes: AcoesDaLinha;
  custoUnitario?: number | null;
  custoMedioDepois?: number | null;
  custoForaDaFaixa?: boolean;
  vendas?: number;
  estornos?: number;
};

/**
 * A linha que os diálogos de corrigir e desfazer recebem: a da gaveta Movimentações ou a da gaveta do documento (M3), que não
 * tem o saldo depois. `semLancamento`: o item da contagem que BATEU — corrige pela rota da contagem, não tem o que desfazer.
 */
export type LinhaParaCorrigir = Pick<
  LinhaDoMovimento,
  'id' | 'tipo' | 'origem' | 'data' | 'criadoEm' | 'quantidade' | 'documento' | 'motivo' | 'linhaViva' | 'contado' | 'correcao' | 'acoes' | 'custoUnitario' | 'custoForaDaFaixa'
> & { semLancamento?: boolean };

/** Os documentos que abrem item a item (M3): o pedido recebido, a nota avulsa e a contagem. */
export type TipoDoDocumento = 'pedido' | 'nota' | 'contagem';

/** Um item do documento: o produto, o esperado/recebido (ou o contado) e a linha do lançamento — null quando nada entrou. */
export type ItemDoDocumento = {
  id: string;
  produto: { id: string; nome: string; unidade: string; conversoes: Conversao[] };
  esperado: number | null;
  recebido?: number | null;
  divergencia?: string | null;
  contado?: number | null;
  linha: LinhaParaCorrigir | null;
};

/** O que `GET /estoque/movimentacoes/documento` devolve. */
export type LancamentosDoDocumento = {
  documento: {
    tipo: TipoDoDocumento;
    id: string;
    nome: string;
    texto: string;
    situacao: 'recebido' | 'aberto' | 'concluida' | 'aberta';
    data: string | null;
    fornecedor: string | null;
  };
  loja: string | null;
  itens: ItemDoDocumento[];
  /** Pedido e nota: se o recebimento inteiro ainda se desfaz (MV-9) e, se não, por quê. */
  desfazerTudo?: AcoesDaLinha;
};

/** O que `POST /estoque/recebimento/{pedidos|notas}/:id/desfazer` devolve (prévia ou feito). */
export type ResultadoDoDesfazerRecebimento = {
  ok: boolean;
  previa: boolean;
  repetido?: boolean;
  documento?: { tipo: 'pedido' | 'nota'; id: string; nome: string };
  itens?: { id: string; nome: string; unidade: string | null; quantidade: number; saldo: { antes: number; depois: number }; custoMedio?: { antes: number | null; depois: number | null } }[];
  avisos?: string[];
  liberadoPor?: string;
  estornos?: number;
};

export type Movimentacoes = {
  item: { id: string; nome: string; unidade: string };
  loja: string | null;
  saldoAtual: number;
  custoMedioAtual?: number | null;
  dias: number;
  tipo: FiltroDoTipo;
  contagens: Record<FiltroDoTipo, number>;
  linhas: LinhaDoMovimento[];
  proximo: string | null;
};

/** O que `POST …/corrigir|desfazer` devolve (prévia ou feito). */
export type ResultadoDaCorrecao = {
  ok: boolean;
  previa: boolean;
  repetido?: boolean;
  antes?: { quantidade: number; custoUnitario?: number | null; contado?: number };
  agora?: { quantidade: number; custoUnitario?: number | null; contado?: number } | null;
  saldo?: { antes: number; depois: number };
  custoMedio?: { antes: number | null; depois: number | null };
  lote?: { id: string; validade: string | null; diferenca: number } | null;
  avisos?: string[];
  liberadoPor?: string;
};

export const FILTROS: { v: FiltroDoTipo; rotulo: string }[] = [
  { v: 'todas', rotulo: 'Todas' },
  { v: 'entradas', rotulo: 'Entradas' },
  { v: 'saidas', rotulo: 'Saídas' },
  { v: 'ajustes', rotulo: 'Ajustes e contagens' },
  { v: 'corrigidas', rotulo: 'Corrigidas' },
];

/** A mesma régua do servidor (`especieDaRaiz`): de onde veio decide o que se corrige e como. */
export type Especie = 'nota' | 'manual' | 'contagem' | 'contado';
export function especieDaLinha(l: Pick<LinhaDoMovimento, 'tipo' | 'origem'>): Especie | null {
  if ((l.origem === 'compra_item' || l.origem === 'recebimento_item') && l.tipo === 'entrada') return 'nota';
  if (l.origem === 'saldo_contado' && l.tipo === 'ajuste') return 'contado';
  if (l.origem === 'contagem_item' && l.tipo === 'ajuste') return 'contagem';
  if (l.origem === 'manual') return 'manual';
  return null;
}

export function tituloDaLinha(l: Pick<LinhaDoMovimento, 'tipo' | 'origem'>): string {
  if (l.tipo === 'vendas') return 'Vendas do dia';
  const e = especieDaLinha(l);
  if (e === 'nota') return l.origem === 'recebimento_item' ? 'Entrada pela nota' : 'Entrada pelo pedido';
  if (e === 'contagem') return 'Ajuste da contagem';
  if (e === 'contado') return 'Acerto pelo saldo contado';
  if (l.origem === 'producao') return l.tipo === 'entrada' ? 'Entrada pela produção' : 'Saída pela produção';
  if (l.origem === 'desperdicio') return 'Perda (desperdício)';
  if (l.tipo === 'entrada') return 'Entrada lançada à mão';
  if (l.tipo === 'saida') return 'Saída lançada à mão';
  return 'Ajuste lançado à mão';
}

/** A unidade em que a pessoa digita a correção: a do estoque ou uma das conversões do cadastro (o atalho da embalagem). */
export type UnidadeDaCorrecao = {
  /** O que vai no `<option value>`. */
  id: string;
  rotulo: string;
  curta: string;
  /** Quanto da unidade do ESTOQUE vale 1 desta (a do estoque = 1). */
  fator: number;
};

/**
 * A unidade do estoque primeiro; depois as do cadastro pela conversão de sempre (`unidadesDoProduto`, a mesma do servidor — V40):
 * "1 caixa = 6 kg" com o estoque em caixa, digitar 24 kg é 4 caixas; "1 fardo = 12 un" com o estoque em un, 2 fardos são 24 un.
 */
export function unidadesDaCorrecao(unidade: string, conversoes: Conversao[]): UnidadeDaCorrecao[] {
  return unidadesDoProduto(unidade, conversoes)
    .filter((u) => Number.isFinite(u.fator) && u.fator > 0)
    .map((u, i) => {
      if (i === 0) return { id: u.unidade, rotulo: u.unidade, curta: u.unidade, fator: 1 };
      const conta = u.fator >= 1 ? `1 ${u.unidade} = ${numero(u.fator)} ${unidade}` : `1 ${unidade} = ${numero(1 / u.fator)} ${u.unidade}`;
      return { id: u.unidade, rotulo: `${u.unidade} (${conta})`, curta: u.unidade, fator: u.fator };
    });
}

/** A quantidade e o custo digitados, levados à unidade do estoque (V157: a soma em float gravada com 12 algarismos). */
export function naUnidadeDoEstoque(q: number, custo: number | null, u: UnidadeDaCorrecao): { quantidade: number; custo: number | null } {
  const quantidade = Number((q * u.fator).toPrecision(12));
  const c = custo == null ? null : Number((custo / u.fator).toPrecision(12));
  return { quantidade, custo: c };
}

/** Lê o número como a pessoa digita no Brasil ("1.234,5", "2,75", "3"); vazio ou inválido = NaN. */
export function lerNumero(texto: string): number {
  const t = String(texto ?? '').trim().replace(/\s/g, '');
  if (!t) return Number.NaN;
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : Number.NaN;
}

export const numero = (n: unknown) => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export const comSinal = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${numero(Math.abs(n))}`;
export const reais = (n: number | null | undefined) =>
  n == null ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: n !== 0 && Math.abs(n) < 1 ? 4 : 2 });

/** "04/12/2026" de "2026-12-04". */
export function diaBR(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** "04/12 21:05" do instante gravado, no relógio de quem olha. */
export function quandoBR(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** O que a busca da gaveta procura numa linha: o documento, o motivo e quem liberou a correção. */
export function textoDaLinha(l: LinhaDoMovimento): string {
  return [tituloDaLinha(l), l.documento, l.motivo, l.correcao?.motivo, l.correcao?.liberadoPor]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}
