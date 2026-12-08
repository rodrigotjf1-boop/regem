/* eslint-disable @typescript-eslint/no-explicit-any */
// A lista da aba Recebimento (Estoque › Recebimento): uma linha por PEDIDO de compra (o que foi pedido na aba Pedidos e está para
// chegar, ou já chegou) ou por NOTA AVULSA (mercadoria que chegou sem pedido). Lógica pura, sem React, conferida pelo
// `npm run check:recebimento`.
//
// EST-R1-84 (auditoria do Estoque, rodada 1 de 06/12/2026): a tela tratava "recebido" como "conferido" — o pedido recebido SEM
// conferência (a opção do gestor "marcar recebido sem lançar", e a nota do Mister com "Não") aparecia com o selo "conferido" e a
// ação "Corrigir", embora o servidor devolvesse `conferida=false` (nenhuma quantidade aferida). Agora são dois estados: `recebido`
// (o documento chegou e está fechado) e `conferido` (a conferência que o SERVIDOR diz que houve). O selo e as ações saem dos dois.
//
// EST-R1-85: o filtro "Com divergência" contava só a FALTA (`itensComFalta`): 10 danificadas de 10 e 12 de 10 ficavam de fora
// (lista com 0). Agora conta TODAS as linhas com divergência (`itensComDivergencia` do servidor) e a falta fica à parte (`faltas`),
// para a ação de pedir de novo o que faltou.

export type LinhaDoRecebimento = {
  chave: string;
  tipo: 'pedido' | 'nota';
  id: string;
  titulo: string;
  fornecedorNome: string | null;
  conferenteNome: string | null;
  /** Pedido que aguarda: a data combinada; recebido: o dia em que chegou. Nota: a data do recebimento. */
  data: string | null;
  itens: number;
  /** O documento chegou e está fechado (pedido "recebida", nota "conferido"). */
  recebido: boolean;
  /** Houve conferência de verdade — a do servidor (pedido: `conferida`, toda linha com a quantidade aferida). */
  conferido: boolean;
  /** Todas as linhas com divergência: faltou, não veio, danificado, excedente (EST-R1-85). Nota: as divergências anotadas. */
  divergencias: number;
  /** Só as que vieram a menos (uma parte ou nada): é o que se pede de novo. */
  faltas: number;
  atrasado: boolean;
  bruto: any;
};

const numero = (v: unknown) => Number(v) || 0;
const dia = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/** O pedido de compra como linha. `diasAte(iso)`: quantos dias faltam até a data (negativo = passou), no "hoje" da loja. */
export function linhaDoPedido(l: any, diasAte: (iso: string) => number): LinhaDoRecebimento {
  const recebido = l?.status === 'recebida';
  // A conferência que o servidor calculou (EST-R1-68); o servidor antigo, sem o campo, segue como antes (recebido = conferido).
  const conferido = recebido && (typeof l?.conferida === 'boolean' ? l.conferida : true);
  // O dia em que chegou é o que o SERVIDOR calculou no fuso da loja do pedido (`diaRecebida`, EST-R1-43) — o mesmo que filtra o
  // período. Também para o recebido sem conferência: ele chegou naquele dia.
  const data = recebido && l?.diaRecebida ? dia(l.diaRecebida) : dia(l?.dataRecebimento);
  const faltas = recebido ? numero(l?.itensComFalta) : 0;
  // EST-R1-85: TODA linha com divergência (faltou, não veio, danificado, excedente) — o servidor antigo, sem o campo, só sabia a falta.
  const divergencias = recebido ? (l?.itensComDivergencia != null ? numero(l.itensComDivergencia) : faltas) : 0;
  return {
    chave: `pedido:${l.id}`, tipo: 'pedido', id: l.id, titulo: l.nome,
    fornecedorNome: l.fornecedorNome ?? null, conferenteNome: l.delegadoNome ?? null,
    data, itens: numero(l?.itens), recebido, conferido, divergencias, faltas,
    atrasado: !recebido && !!data && diasAte(data) < 0, bruto: l,
  };
}

/** A nota avulsa como linha: confirmar a nota é conferir cada linha (a quantidade recebida de cada uma). */
export function linhaDaNota(r: any): LinhaDoRecebimento {
  const recebido = r?.status === 'conferido';
  return {
    chave: `nota:${r.id}`, tipo: 'nota', id: r.id, titulo: r.notaRef ? `Nota ${r.notaRef}` : 'Nota sem número',
    fornecedorNome: r.fornecedorNome ?? null, conferenteNome: null,
    data: dia(r?.data), itens: numero(r?.itens), recebido, conferido: recebido,
    divergencias: numero(r?.divergencias), faltas: 0, atrasado: false, bruto: r,
  };
}

/** O que falta receber vem primeiro (o mais antigo no topo, sem data por último); depois o recebido, do mais novo ao mais antigo. */
export function ordenarRecebimentos(a: LinhaDoRecebimento, b: LinhaDoRecebimento): number {
  if (a.recebido !== b.recebido) return a.recebido ? 1 : -1;
  if (!a.recebido) return (a.data ?? '9999').localeCompare(b.data ?? '9999');
  return (b.data ?? '').localeCompare(a.data ?? '');
}

export type TomDoSelo = 'ok' | 'aviso' | 'critico';
/** O selo da coluna Situação. */
export function seloDoRecebimento(r: LinhaDoRecebimento): { texto: string; tom: TomDoSelo } {
  if (r.recebido) return r.conferido ? { texto: 'conferido', tom: 'ok' } : { texto: 'recebido sem conferência', tom: 'aviso' };
  return r.atrasado ? { texto: 'atrasado', tom: 'critico' } : { texto: 'a conferir', tom: 'aviso' };
}

/** A linha embaixo do selo: quantas divergências, e quantas delas são falta (o que se pede de novo). */
export function textoDaDivergencia(r: LinhaDoRecebimento): string {
  const d = r.divergencias;
  if (d <= 0) return '';
  if (r.tipo === 'nota') return `${d} divergência(s)`;
  const itens = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;
  if (r.faltas === d) return `${itens(d)} com falta`;
  return r.faltas > 0 ? `${itens(d)} com divergência · ${r.faltas} com falta` : `${itens(d)} com divergência`;
}

export type AcaoDoRecebimento = 'conferir' | 'confirmar' | 'ver' | 'corrigir';
/**
 * As ações da linha, pelo estado que o servidor devolveu. "Corrigir" abre a correção da conferência (item a item, com o estoque
 * que ela lançou): só existe com conferência — o pedido recebido sem conferência não lançou nada para corrigir.
 */
export function acoesDoRecebimento(
  r: LinhaDoRecebimento,
  pode: { conferirPedido: boolean; confirmarNota: boolean },
): AcaoDoRecebimento[] {
  if (r.tipo === 'pedido')
    return [
      ...(!r.recebido && pode.conferirPedido ? (['conferir'] as const) : []),
      'ver',
      ...(r.conferido && pode.conferirPedido ? (['corrigir'] as const) : []),
    ];
  return [
    ...(!r.recebido && pode.confirmarNota ? (['confirmar'] as const) : []),
    'ver',
    ...(r.conferido && pode.conferirPedido ? (['corrigir'] as const) : []),
  ];
}

export type SituacaoDoRecebimento = { rotulo: string; filtro: (r: LinhaDoRecebimento) => boolean; tom?: 'aviso' | 'critico' };
export const SITUACOES_DO_RECEBIMENTO: SituacaoDoRecebimento[] = [
  { rotulo: 'A conferir', filtro: (r) => !r.recebido, tom: 'aviso' },
  { rotulo: 'Conferidos', filtro: (r) => r.conferido },
  { rotulo: 'Recebidos sem conferência', filtro: (r) => r.recebido && !r.conferido, tom: 'aviso' },
  { rotulo: 'Com divergência', filtro: (r) => r.divergencias > 0, tom: 'critico' },
];
