import type { LotePrimeiro, MudancaLida } from './lixo.leitura';
import { tetoDeHoje, type TetoDeHoje } from './o-que-se-repete';

// O QUE O LIXO MUDA NA LISTA DO PREPARO — só conta, sem banco. Três coisas, e as três são de uma pessoa, nunca da conta sozinha:
//
//  • o LOTE que a cozinha usa primeiro, marcado com "não preparar mais enquanto ele não acabar": o item fica sem nada a fazer;
//  • a MUDANÇA em teste (ou a que ficou): um teto do dia, no passo da receita;
//  • o que foi GUARDADO ontem com etiqueta: conta como o que já tem, no item que não tem saldo no estoque.

export type FreioDoLote = { tipo: 'lote'; codigo: string | null; validade: string | null; resta: number };
export type FreioDaMudanca = TetoDeHoje & { tipo: 'teste' };
/** O que fez a quantidade ficar abaixo da conta, com o que a tela precisa para dizer o porquê. */
export type Freio = FreioDoLote | FreioDaMudanca;
export type DoLixo = { lotes: ReadonlyMap<string, FreioDoLote>; tetos: ReadonlyMap<string, FreioDaMudanca>; guardados: ReadonlyMap<string, number> };
type Lido = { mudancas: readonly MudancaLida[]; primeiros: readonly LotePrimeiro[]; guardados: ReadonlyMap<string, number> };

/** `validadeDias`: por quantos dias o item vale depois de feito; nulo quando a ficha não diz. O guardado que já venceu não conta. */
export function doLixoNaLista(lido: Lido, itens: readonly { id: string; validadeDias: number | null }[], hoje: string): DoLixo {
  const [lotes, tetos, guardados] = [new Map<string, FreioDoLote>(), new Map<string, FreioDaMudanca>(), new Map<string, number>()];
  for (const p of lido.primeiros) if (p.naoPreparar && !lotes.has(p.item)) lotes.set(p.item, { tipo: 'lote', codigo: p.codigo, validade: p.validade, resta: p.resta });
  for (const { id, validadeDias } of itens) {
    const teto = tetoDeHoje(lido.mudancas, id, hoje);
    if (teto) tetos.set(id, { tipo: 'teste', ...teto });
    const guardado = lido.guardados.get(id);
    if (guardado !== undefined && (validadeDias === null || validadeDias >= 1)) guardados.set(id, guardado);
  }
  return { lotes, tetos, guardados };
}

/**
 * A quantidade depois do freio. `jaFeito`: o que as ordens de hoje entregaram ou ainda vão entregar. O teto desce para a receita inteira; sem
 * nada feito ainda, fica ao menos uma: a mudança diz quanto fazer a menos, e nunca que o item sai do cardápio.
 */
export function frear(quantidade: number, passo: number, jaFeito: number, id: string, d: DoLixo | undefined): { quantidade: number; freio: Freio | null } {
  const lote = d?.lotes.get(id);
  if (lote && quantidade > 0) return { quantidade: 0, freio: lote };
  const teto = d?.tetos.get(id);
  if (!teto || passo <= 0 || quantidade <= 0) return { quantidade, freio: null };
  const receitas = Math.max(jaFeito > 0 ? 0 : 1, Math.floor((teto.teto - jaFeito) / passo + 1e-9));
  const cabe = Number((receitas * passo).toPrecision(12));
  return cabe < quantidade ? { quantidade: cabe, freio: teto } : { quantidade, freio: null };
}
