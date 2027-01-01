import { MINUTOS_PARA_EXPLICAR, type DoSistema, type Explicacao } from './contas-do-caixa';

// O QUE O PRÓPRIO CAIXA EXPLICA (fase OL2, OL-4): por regra fixa, na ordem do mais certo ao menos certo, com o motivo escrito. Funções puras: quem
// lê o banco é `caixa.leitura.ts`.
//
//  1. o cancelamento que não foi do caixa (o Pix que venceu, a retirada que ninguém buscou, o cliente que cancelou sozinho);
//  2. a impressora parada naquela hora, com a venda lançada de novo;
//  3. a mesma venda refeita em até 10 minutos: os mesmos produtos, nas mesmas quantidades. Um item a mais, e falta olhar;
//  4. o item lançado em outra comanda em até 10 minutos;
//  5. a reclamação daquele pedido na Central, ou o cliente que pediu para cancelar. Só a de antes: a que vem depois não explica o cancelamento.
//
// Cada venda nova explica uma só: duas canceladas iguais com uma refeita deixam uma para olhar.

const MIN = 60_000;

export interface ItemLido {
  /** O produto e a variação. Nulo no item sem cadastro e no registro antigo: vale o nome como foi vendido. */
  produto: string | null;
  nome?: string;
  /** Nula: o registro antigo não dizia. */
  quantidade: number | null;
}
const chave = (i: ItemLido): string => i.produto ?? `nome:${i.nome ?? ''}`;
/** O item tirado de uma comanda e lançado em outra. */
const mesmoItem = (tirado: ItemLido, x: ItemLido): boolean =>
  (tirado.produto ? x.produto === tirado.produto : !!tirado.nome && x.nome === tirado.nome) && (tirado.quantidade === null || x.quantidade === tirado.quantidade);
export interface CanceladoLido {
  id: string;
  oque: 'venda' | 'item';
  em: number;
  /** A comanda de onde saiu: a própria, na venda. */
  comandaId: string;
  itens: readonly ItemLido[];
  sistema: DoSistema | null;
  /** O pedido do cliente, quando há um: é por ele que a reclamação chega. */
  pedidoId: string | null;
}
export interface VendaLida {
  id: string;
  em: number;
  numero: number | null;
  mesa: string | null;
  itens: readonly (ItemLido & { em: number })[];
}
export interface OQueHouve {
  /** As vendas da loja, sem as canceladas. */
  vendas: readonly VendaLida[];
  /** De cada pedido, quando o cliente falou com a loja: reclamou, ou pediu para cancelar. */
  queixas: ReadonlyMap<string, { em: number; pediu: boolean }>;
  /** As vezes em que uma impressora da loja parou. `ate` nulo: ainda não voltou. */
  paradas: readonly { de: number; ate: number | null }[];
  /** O instante no relógio da loja. */
  hora(ms: number): string;
}

/** Os mesmos produtos nas mesmas quantidades, em qualquer ordem e em quantas linhas for. */
export function mesmosItens(a: readonly ItemLido[], b: readonly ItemLido[]): boolean {
  const soma = (L: readonly ItemLido[]) => {
    const m = new Map<string, number>();
    for (const i of L) m.set(chave(i), Math.round(((m.get(chave(i)) ?? 0) + (i.quantidade ?? 0)) * 1000) / 1000);
    return m;
  };
  const [x, y] = [soma(a), soma(b)];
  return x.size > 0 && x.size === y.size && [...x].every(([k, n]) => y.get(k) === n);
}

export function explicar(cancelados: readonly CanceladoLido[], h: OQueHouve): Map<string, Explicacao> {
  const saida = new Map<string, Explicacao>();
  const usadas = new Set<string>();
  const itensUsados = new Set<string>();
  const vendas = [...h.vendas].sort((a, b) => a.em - b.em || (a.id < b.id ? -1 : 1));
  const refeita = (c: CanceladoLido, ate: number): VendaLida | undefined =>
    vendas.find((v) => v.id !== c.comandaId && !usadas.has(v.id) && v.em >= c.em && v.em <= ate && mesmosItens(c.itens, v.itens));

  for (const c of [...cancelados].sort((a, b) => a.em - b.em || (a.id < b.id ? -1 : 1))) {
    if (c.sistema) {
      saida.set(c.id, { por: 'sistema', motivo: c.sistema });
      continue;
    }
    if (c.oque === 'venda') {
      const parada = h.paradas.find((p) => c.em >= p.de && (p.ate === null || c.em <= p.ate));
      const daParada = parada ? refeita(c, (parada.ate ?? c.em) + MINUTOS_PARA_EXPLICAR * MIN) : undefined;
      if (parada && parada.ate !== null && daParada) {
        usadas.add(daParada.id);
        saida.set(c.id, { por: 'impressora', de: h.hora(parada.de), ate: h.hora(parada.ate) });
        continue;
      }
      const v = refeita(c, c.em + MINUTOS_PARA_EXPLICAR * MIN);
      if (v) {
        usadas.add(v.id);
        saida.set(c.id, { por: 'refeito', numero: v.numero, minutos: Math.floor((v.em - c.em) / MIN) });
        continue;
      }
    } else {
      const [item] = c.itens;
      let achou = false;
      for (const v of vendas) {
        if (!item || v.id === c.comandaId) continue;
        const i = v.itens.findIndex((x, n) => !itensUsados.has(`${v.id}:${n}`) && mesmoItem(item, x) && x.em >= c.em && x.em <= c.em + MINUTOS_PARA_EXPLICAR * MIN);
        if (i < 0) continue;
        itensUsados.add(`${v.id}:${i}`);
        saida.set(c.id, { por: 'outra', mesa: v.mesa, numero: v.numero });
        achou = true;
        break;
      }
      if (achou) continue;
    }
    const queixa = c.pedidoId ? h.queixas.get(c.pedidoId) : undefined;
    if (queixa && queixa.em <= c.em) saida.set(c.id, { por: queixa.pediu ? 'pediu' : 'queixa', hora: h.hora(queixa.em) });
  }
  return saida;
}
