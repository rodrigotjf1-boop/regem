import type { Divergencia } from '../../../common/divergencia';
import { centavosDaLinha } from '../../../common/total-da-venda';

// O QUE CHEGOU DIFERENTE (CF-10 e CF-11): só as regras, sem banco e sem rede. A mesma função responde a lista, a contagem, a gaveta, a cobrança e
// o aviso, e as cinco nunca dizem coisas diferentes (V74).

/** Tira o resto do ponto flutuante: 40 − 38,2 é 1,8, e não 1,7999999999999972. */
export const exato = (n: number): number => Number(n.toPrecision(12));

// ─── Quanto cobrar ───────────────────────────────────────────────────────────

/** Tudo na unidade do estoque: é nela que o pedido, a nota e o recebimento são gravados. */
export type LinhaConferida = {
  motivo: Divergencia;
  /** Quanto a nota cobrou. Nulo: ninguém disse. O pedido não serve no lugar: o fornecedor pode ter cobrado só o que mandou. */
  nota: number | null;
  /** Quanto entrou no estoque. */
  chegou: number;
  /** Quanto entrou e não serve. Nulo: ninguém disse. */
  naoServe: number | null;
  /** O preço da nota, por unidade do estoque. */
  custo: string | number | null;
};

/** O que falta uma pessoa dizer antes de cobrar. */
export type FaltaDizer = 'nota' | 'quantas' | 'preco';
export type OQueCobrar = { quantidade: number | null; valorCentavos: number | null; falta: FaltaDizer | null };

/** Os motivos em que veio tudo e parte não serve: a quantidade não mostra quantas. */
export const SO_QUEM_VIU_SABE: readonly Divergencia[] = ['danificado', 'validade_curta'];

/** `quantidade` zero, sem faltar nada: a nota cobrou só o que chegou, e não há o que pedir. */
export function oQueCobrar(l: LinhaConferida): OQueCobrar {
  // O que chegou estragado ou para vencer chegou com nota: ela cobrou pelo menos aquilo, e o que se pede é só o que não serve.
  const nota = l.nota ?? (SO_QUEM_VIU_SABE.includes(l.motivo) ? l.chegou : null);
  if (nota === null) return { quantidade: null, valorCentavos: null, falta: 'nota' };
  // O item trocado que entrou é a linha inteira; nos outros, quem confere diz quantas.
  const naoServe = Math.min(l.chegou, l.naoServe ?? (l.motivo === 'item_trocado' ? l.chegou : 0));
  // A nota menos o que presta: o que veio a mais do que ela cobrou não vira crédito.
  const quantidade = Math.max(0, exato(nota - exato(l.chegou - naoServe)));
  if (quantidade === 0 && l.naoServe === null && SO_QUEM_VIU_SABE.includes(l.motivo)) return { quantidade: null, valorCentavos: null, falta: 'quantas' };
  if (quantidade > 0 && (l.custo === null || !(Number(l.custo) > 0))) return { quantidade, valorCentavos: null, falta: 'preco' };
  return { quantidade, valorCentavos: centavosDaLinha(l.custo, quantidade), falta: null };
}

/**
 * Do crédito, a parte que é mercadoria que entrou e não serve. A conta a pagar nasce do que CHEGOU: o que faltou nunca esteve nela, e só o que
 * chegou e não serve sai dela.
 */
export function parteQueChegou(d: { nota: number | null; chegou: number; quantidade: number | null; custo: string | number | null }): number {
  const faltou = Math.max(0, exato((d.nota ?? d.chegou) - d.chegou));
  return centavosDaLinha(d.custo, Math.max(0, exato((d.quantidade ?? 0) - faltou)));
}

/**
 * O que a loja não consegue usar até vencer: a embalagem aberta conta inteira. `fator`: quanto vem em cada embalagem. É uma proposta: quem
 * confere muda o número.
 */
export function sobraAteVencer(o: { chegou: number; usaPorDia: number; dias: number; fator: number }): { usa: number; embalagens: number; sobra: number } {
  const usa = Math.min(o.chegou, exato(o.usaPorDia * Math.max(0, o.dias)));
  const embalagens = Math.ceil(exato((o.chegou - usa) / o.fator));
  return { usa, embalagens, sobra: Math.min(o.chegou, exato(embalagens * o.fator)) };
}

// ─── A situação ──────────────────────────────────────────────────────────────

export type Situacao = 'cobrar' | 'nao_veio' | 'abater' | 'cobrada' | 'acertada';
/** Como uma pessoa leu o que o fornecedor escreveu: ele autoriza o desconto na conta, ou promete para a próxima entrega. */
export type RespostaLida = 'desconto' | 'proxima';

/** Os instantes em ISO; `entregouDepois` é um dia. */
export type Fatos = {
  acertadaEm: string | null;
  /** A última cobrança que saiu pelo Regem. */
  cobradaEm: string | null;
  /** "Eu falo com ele": a pessoa cobra por fora. */
  falouEm: string | null;
  resposta: { diz: RespostaLida; lidaEm: string } | null;
  /** O dia da primeira entrega dele depois da promessa (ou da conversa). */
  entregouDepois: string | null;
};

/** Desde quando se espera o crédito: a promessa que ainda vale, ou a conversa que a pessoa ficou de ter. */
export function esperaDesde(f: Pick<Fatos, 'cobradaEm' | 'falouEm' | 'resposta'>): string | null {
  if (respostaQueVale(f)?.diz === 'proxima') return (f.resposta as { lidaEm: string }).lidaEm;
  return f.falouEm && (!f.cobradaEm || f.falouEm >= f.cobradaEm) && !respostaQueVale(f) ? f.falouEm : null;
}

/** A resposta de antes da última cobrança já não vale: foi por ela não se cumprir que a loja cobrou de novo. */
export function respostaQueVale(f: Pick<Fatos, 'cobradaEm' | 'falouEm' | 'resposta'>): Fatos['resposta'] {
  if (!f.resposta) return null;
  return [f.cobradaEm, f.falouEm].every((quando) => !quando || (f.resposta as { lidaEm: string }).lidaEm >= quando) ? f.resposta : null;
}

export function situacaoDaDiferenca(f: Fatos): Situacao {
  if (f.acertadaEm) return 'acertada';
  if (respostaQueVale(f)?.diz === 'desconto') return 'abater';
  if (esperaDesde(f) && f.entregouDepois) return 'nao_veio';
  return f.cobradaEm || f.falouEm || f.resposta ? 'cobrada' : 'cobrar';
}

/** As que ainda pedem alguém: tudo, menos a acertada. */
export const aberta = (s: Situacao): boolean => s !== 'acertada';
/** As que a cobrança leva: a que nunca foi, e a que ele prometeu e não veio. */
export const PARA_COBRAR: readonly Situacao[] = ['cobrar', 'nao_veio'];

/** A ordem da lista: o que pede alguém agora primeiro, e em cada situação a mais antiga em cima. */
const ORDEM: readonly Situacao[] = ['nao_veio', 'cobrar', 'abater', 'cobrada', 'acertada'];
export const porOrdem = (a: { situacao: Situacao; dia: string; id: string }, b: { situacao: Situacao; dia: string; id: string }): number =>
  ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) ||
  // A acertada é histórico: a mais nova em cima.
  (a.situacao === 'acertada' ? b.dia.localeCompare(a.dia) : a.dia.localeCompare(b.dia)) ||
  a.id.localeCompare(b.id);

// ─── Quais vão na mesma cobrança ─────────────────────────────────────────────

/** "Cobrar diferença a partir de", em centavos. Zero: qualquer valor. */
export const MINIMOS = [0, 2_000, 5_000] as const;
export type Minimo = (typeof MINIMOS)[number];

export type ParaJuntar = { id: string; situacao: Situacao; valorCentavos: number | null };
/**
 * As diferenças de UM fornecedor, numa loja, que vão na próxima mensagem. A de valor pequeno não abre cobrança sozinha: fica anotada e vai
 * junto com a próxima. Sem o valor não se pede crédito, então ela espera alguém dizer o que falta.
 */
export function vaoNaCobranca<T extends ParaJuntar>(delas: readonly T[], minimoCentavos: number): T[] {
  const prontas = delas.filter((d) => PARA_COBRAR.includes(d.situacao) && (d.valorCentavos ?? 0) > 0);
  return prontas.some((d) => (d.valorCentavos as number) >= minimoCentavos) ? prontas : [];
}
