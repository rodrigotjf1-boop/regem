import { proporcaoFixa } from '../../common/conversao-unidade';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { arred, type Embalagem } from './quanto-pedir';

// O PREÇO DE CADA INSUMO (CF-6 e CF-7): a última nota contra a anterior, as altas seguidas e o mercado. Só contas, sem banco: quem lê
// as notas é `precos-do-insumo.leitura.ts`; o mercado vem do arquivo público da Conab (`conab.ts`).
//
// Uma situação de cada insumo sai SÓ daqui: a lista, a contagem de cada filtro e a gaveta usam a mesma função.

export type Nota = {
  dia: string;
  /** Reais por unidade do ESTOQUE, sempre: a compra em caixa e a compra em quilo se comparam na mesma medida. */
  preco: number;
  quantidade: number;
  fornecedorId: string | null;
  fornecedor: string | null;
  /** `sefaz`: a nota chegou pela SEFAZ, e a mercadoria ainda não entrou no estoque. */
  origem: 'entrada' | 'sefaz';
};

export type Mudanca = {
  /** A última contra a anterior: 0,12 = subiu 12%. */
  muda: number;
  /** Quantas notas seguidas subiram, até a última, e quanto somam. */
  seguidas: number;
  total: number;
};

/** A conta da embalagem para a unidade deixa resto: abaixo disto o preço é o mesmo. */
const MESMO_PRECO = 0.002;
export const porCento = (v: number): number => Math.round(v * 100);

/**
 * `notas` da mais antiga para a mais nova. Nulo com uma nota só: não há o que comparar. A bonificação e o brinde (preço zero) não são
 * preço: a leitura já os tira, e aqui eles também não contam.
 */
export function mudancaDoPreco(notas: readonly Pick<Nota, 'preco'>[]): Mudanca | null {
  const p = notas.map((n) => n.preco).filter((v) => v > 0);
  const u = p.length - 1;
  if (u < 1) return null;
  const contra = (antes: number) => arred(p[u] / p[antes] - 1);
  let seguidas = 0;
  while (seguidas < u && p[u - seguidas] / p[u - seguidas - 1] - 1 > MESMO_PRECO) seguidas++;
  const muda = contra(u - 1);
  return { muda: Math.abs(muda) > MESMO_PRECO ? muda : 0, seguidas, total: seguidas ? contra(u - seguidas) : 0 };
}

/** Contra qual nota o que mudou é contado: a anterior; na alta aos poucos, a de antes de ela começar. Nulo com uma nota só. */
export const notaDeAntes = (m: Mudanca | null, situacao: Situacao, quantas: number): number | null =>
  m ? quantas - 1 - (situacao === 'aos_poucos' ? m.seguidas : 1) : null;

// ─── A medida em que o preço aparece ────────────────────────────────────────

/** `unidade`: como a pessoa a lê. `fator`: quantas unidades do estoque ela tem; o preço dela é o da unidade vezes ele. */
export type Medida = { unidade: string; fator: number; embalagem: boolean };

/**
 * O preço por quilo, no que se guarda por peso: é nele que se compara um fornecedor com o outro. No resto, o preço da embalagem em que
 * se compra. A segunda medida é a que falta das duas. O preço de uma grama ou de um ml não diz nada a ninguém.
 */
export function medidasDoPreco(unidadeDoEstoque: string, e: Embalagem): [Medida, Medida?] {
  const quilo = proporcaoFixa('kg', unidadeDoEstoque);
  const litro = proporcaoFixa('litro', unidadeDoEstoque);
  const solta: Medida = { unidade: quilo ? 'kg' : litro ? 'litro' : unidadeDoEstoque, fator: quilo ?? litro ?? 1, embalagem: false };
  if (e.origem !== 'cadastro') return [solta];
  const inteira: Medida = { unidade: e.unidade, fator: e.fator, embalagem: true };
  return quilo ? [solta, inteira] : [inteira, solta];
}

// ─── O mercado ──────────────────────────────────────────────────────────────

/** Um preço publicado; `data` é o último dia que ele cobre. */
export type Publicado = { data: string; preco: number };
export type Mercado = {
  antes: Publicado;
  agora: Publicado;
  muda: number;
};

/** Publicação mais velha que isto, contada do dia em que se olha, não diz como o mercado estava: vira "sem dado novo". */
export const VALIDADE_DO_MERCADO = 28;

/** O último publicado; nulo sem nenhum. `velho`: passou da validade. */
export function ultimoPublicado(serie: readonly Publicado[], hoje: string): (Publicado & { velho: boolean }) | null {
  const u = serie[serie.length - 1];
  return u ? { ...u, velho: u.data < somarDias(hoje, -VALIDADE_DO_MERCADO) } : null;
}

/**
 * Quanto o mercado mudou no MESMO período das duas notas: do preço que valia no dia da nota anterior ao da semana da última. O período
 * termina na nota, e não hoje: o que o mercado faz depois da compra não muda a situação de um insumo que ninguém comprou de novo.
 * O arquivo é semanal, e quem compra três vezes por semana tem as duas notas na mesma semana: aí vale a publicação anterior.
 * `serie` da mais antiga para a mais nova. Nulo se falta publicação num dos dois lados, ou se ela é velha para a nota dela.
 */
export function mercadoDoPeriodo(serie: readonly Publicado[], notaAnterior: string, ultimaNota: string): Mercado | null {
  const ate = (dia: string) => serie.filter((p) => p.data <= dia).length - 1;
  const fim = ate(somarDias(ultimaNota, 6));
  const inicio = Math.min(ate(notaAnterior), fim - 1);
  if (inicio < 0) return null;
  const [antes, agora] = [serie[inicio], serie[fim]];
  const vale = (p: Publicado, nota: string) => p.data >= somarDias(nota, -VALIDADE_DO_MERCADO);
  if (!vale(antes, notaAnterior) || !vale(agora, ultimaNota)) return null;
  return { antes, agora, muda: arred(agora.preco / antes.preco - 1) };
}

// ─── As situações ───────────────────────────────────────────────────────────

export type Situacao = 'subiu' | 'aos_poucos' | 'barato' | 'um_so' | 'sem_novidade';
/** Na ordem dos filtros da tela. */
export const SITUACOES: readonly Situacao[] = ['subiu', 'aos_poucos', 'barato', 'um_so', 'sem_novidade'];

/** O que o presidente escolheu em Configurações › Compras. */
export type Regua = {
  /** A alta da nota menos a do mercado, em pontos. */
  pontosAcima: number;
  /** A partir de quantas altas seguidas; 0 = não avisar. */
  altasSeguidas: number;
};

/** Sem preço de mercado, é a alta da própria nota que conta. */
export const ALTA_SEM_MERCADO = 10;
/** Metade ou quase: nota errada, produto trocado ou coisa pior. */
export const QUEDA_DEMAIS = -30;
/** O insumo que pesa: a partir de quanto do gasto do mês um fornecedor só é um risco. */
export const PESO_QUE_IMPORTA = 10;

export type ParaJulgar = {
  mudanca: Mudanca | null;
  mercado: Pick<Mercado, 'muda'> | null;
  /** De quantos fornecedores se compra, ou se pode comprar pelo cadastro. */
  fornecedores: number;
  /** A parte dele no gasto com insumos: 0,18 = 18%. */
  peso: number;
  /** A pessoa já disse que é de propósito. */
  umSoDeProposito: boolean;
};

/** Quantos pontos acima do mercado, pelos dois números como a tela os mostra: "subiu 12%, o mercado 3%" são 9. */
export const pontosAcima = (muda: number, mercado: number): number => porCento(muda) - porCento(mercado);

export function situacoesDoPreco(p: ParaJulgar, r: Regua): Situacao[] {
  const out: Situacao[] = [];
  const m = p.mudanca;
  if (m) {
    if (p.mercado ? pontosAcima(m.muda, p.mercado.muda) >= r.pontosAcima && m.muda > 0 : porCento(m.muda) >= ALTA_SEM_MERCADO) out.push('subiu');
    if (r.altasSeguidas > 0 && m.seguidas >= r.altasSeguidas) out.push('aos_poucos');
    if (porCento(m.muda) <= QUEDA_DEMAIS) out.push('barato');
    // Com uma nota só, um fornecedor só não diz nada.
    if (p.fornecedores === 1 && porCento(p.peso) >= PESO_QUE_IMPORTA && !p.umSoDeProposito) out.push('um_so');
  }
  return out.length ? out : ['sem_novidade'];
}

/** O que a alta custa por mês, em centavos, pelo que a loja usa por dia. Negativo quando o preço caiu. */
export const aMaisPorMes = (usoPorDia: number, antes: number, agora: number): number => Math.round(arred(usoPorDia * 30 * (agora - antes)) * 100);
