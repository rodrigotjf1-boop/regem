import { formaDoCaixa } from '../../common/forma-do-caixa';
import { passaNaMaquininha } from '../../common/maquininha-no-fechamento';
import type { FormaCombinada } from '../conciliacao/conciliacao.regras';
import { grupoDaForma, type GrupoDaForma } from '../delivery/acerto-entregador';

// QUANTO A FORMA DE PAGAMENTO LEVA NO SALÃO E NO CARDÁPIO DIGITAL. Lá não há comissão de aplicativo: a taxa do lugar é a média do que cada
// forma custa, pesada pelo que entrou em cada uma. A taxa de cada forma é a combinada em "Taxas do mês"; a que a loja não disse vai pela da
// maquininha de "Taxas e margem", a mesma que a calculadora usa no que é pago na entrega. Só contas.

/** A taxa combinada desta loja para uma forma, em %; nula, a loja não disse. */
export type Combinada = (forma: FormaCombinada) => number | null;
/** O que entrou numa forma. `noPixDoCardapio`: pago na página do pedido, pelo provedor do Pix. */
export type Recebido = { forma: string; centavos: number; noPixDoCardapio?: boolean };

export type Pagamento = {
  /** A média, em % do preço. */
  pct: number;
  /** De onde saiu: das vendas do período ou, sem venda nenhuma, da taxa do Pix do cardápio ou da maquininha. */
  de: 'vendas' | 'pix_cardapio' | 'maquininha';
  /** As formas que foram pela taxa da maquininha, porque a loja não disse a delas. */
  semTaxa: FormaCombinada[];
};

/** A taxa que vale para cada grupo de forma. O cartão que a venda não separou fica com a maior das duas. */
const NA_TAXA: Partial<Record<GrupoDaForma, readonly FormaCombinada[]>> = {
  credito: ['credito'], debito: ['debito'], cartao: ['credito', 'debito'], vr: ['vr'], va: ['va'], pix: ['pix_maquininha'],
};

/** O que uma forma custa. `null`: a venda não diz a forma, e não entra na média. */
function custoDaForma(r: Recebido, combinada: Combinada, maquininha: number): { pct: number; faltou: FormaCombinada[] } | null {
  const chave = formaDoCaixa(r.forma);
  const formas: readonly FormaCombinada[] = r.noPixDoCardapio ? ['pix_cardapio'] : chave === 'online' ? ['anota'] : (NA_TAXA[grupoDaForma(r.forma)] ?? []);
  if (!formas.length) {
    if (!r.forma.trim() || r.forma === '—') return null;
    // Dinheiro, Pix transferido e fiado não pagam taxa; o vale com nome próprio da loja passa na maquininha.
    return { pct: passaNaMaquininha(chave) ? maquininha : 0, faltou: [] };
  }
  const ditas = formas.map((f) => combinada(f)).filter((v): v is number => v !== null);
  return ditas.length ? { pct: Math.max(...ditas), faltou: [] } : { pct: maquininha, faltou: [...formas] };
}

const duasCasas = (n: number): number => Math.round(n * 100) / 100;

/** Quanto a forma de pagamento leva neste lugar. Sem venda no período, a taxa do Pix (no cardápio) ou a da maquininha. */
export function custoDoPagamento(lugar: 'balcao' | 'cardapio', recebidos: readonly Recebido[], combinada: Combinada, maquininha: number): Pagamento {
  let soma = 0;
  let peso = 0;
  const semTaxa = new Set<FormaCombinada>();
  for (const r of recebidos) {
    const c = r.centavos > 0 ? custoDaForma(r, combinada, maquininha) : null;
    if (!c) continue;
    soma += c.pct * r.centavos;
    peso += r.centavos;
    for (const f of c.faltou) semTaxa.add(f);
  }
  if (peso > 0) return { pct: duasCasas(soma / peso), de: 'vendas', semTaxa: [...semTaxa].sort() };
  const pix = lugar === 'cardapio' ? combinada('pix_cardapio') : null;
  return pix === null ? { pct: maquininha, de: 'maquininha', semTaxa: [] } : { pct: pix, de: 'pix_cardapio', semTaxa: [] };
}
