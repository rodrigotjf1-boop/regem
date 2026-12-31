import { lerTaxasCombinadas } from '../conciliacao/conciliacao.fontes';
import { abrirMes } from '../conciliacao/conciliacao.mes';
import { combinadaEm, mesAnterior, mesDe, type FormaCombinada } from '../conciliacao/conciliacao.regras';
import { NOME_DA_FORMA, taxasDoMes } from '../conciliacao/conciliacao.taxas';
import type { Executor, Loja } from './lucro.comum';

// AS DUAS TAXAS DA CONTA "VALE DAR DESCONTO NO PIX?" (LP5): a do crédito à vista e a do Pix de cada loja. A cobrada no último mês fechado, que é a que
// saiu do bolso; sem ela, ou com uma combinada que começou depois, a combinada em Formas de pagamento. Só leitura, e nenhuma taxa de tabela.

export interface TaxaDaForma {
  centesimos: number;
  /** "Pix do cardápio". */
  nome: string;
  deOnde: 'cobrada' | 'combinada';
  /** O mês da cobrada. */
  mes: string | null;
}
/** Nula: ninguém cobrou nem combinou uma taxa, e a conta não se faz. */
export interface TaxasDoDesconto {
  unidadeId: string;
  loja: string;
  credito: TaxaDaForma | null;
  pix: TaxaDaForma | null;
}

export async function lerTaxasDoDesconto(ex: Executor, tenantId: string, lojas: readonly Loja[], hoje: string): Promise<TaxasDoDesconto[]> {
  const mes = mesAnterior(mesDe(hoje));
  const m = await abrirMes(ex, tenantId, mes, hoje);
  const doMes = m.fechamento ? m.fechamento.taxas : taxasDoMes(m.calc, mes, hoje);
  const combinadas = await lerTaxasCombinadas(ex, tenantId);
  const da = (loja: string, forma: FormaCombinada): TaxaDaForma | null => {
    const cobrada = doMes.find((t) => t.unidadeId === loja && t.forma === forma)?.cobrado?.centesimos ?? null;
    const combinada = combinadaEm(combinadas, loja, forma, hoje);
    const nome = NOME_DA_FORMA[forma];
    if (cobrada !== null && !(combinada && mesDe(combinada.valeDesde) > mes)) return { centesimos: cobrada, nome, deOnde: 'cobrada', mes };
    return combinada && { centesimos: combinada.centesimos, nome, deOnde: 'combinada', mes: null };
  };
  // O Pix do cardápio vem primeiro: é nele que o desconto se anuncia.
  return lojas.map((l) => ({ unidadeId: l.id, loja: l.nome, credito: da(l.id, 'credito'), pix: da(l.id, 'pix_cardapio') ?? da(l.id, 'pix_maquininha') }));
}
