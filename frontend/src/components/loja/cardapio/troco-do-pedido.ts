import { lerValorDigitado } from '@/lib/valor-digitado';

// O TROCO NO FECHAMENTO DO CARDÁPIO (pedido do dono, 02/01/2027): "ao escolher dinheiro, obrigar a informar o troco quando precisar, ou
// botão de não preciso". Na noite de 01/01, 34 de 41 pedidos em dinheiro saíram sem o troco e o cliente pedia a mudança depois de o pedido
// estar na cozinha. O campo existia, mas só para a forma antiga "entrega" ("Pagar na entrega"): a loja que cadastra as próprias formas
// (Financeiro › Formas de pagamento) oferece "Dinheiro", e a pergunta nunca aparecia (ERR-2187). Regra pura, sem React: a etapa
// (`etapas.ts`), o campo (`checkout.tsx`) e o envio (`use-cardapio.ts`) usam a mesma.

const semAcento = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Esta forma pode ser paga em dinheiro? A "Dinheiro" que a loja cadastrou ou a antiga "entrega" (dinheiro ou maquininha). */
export const pagaEmDinheiro = (forma: unknown): boolean => forma === 'entrega' || semAcento(forma).includes('dinheiro');

export type TrocoDoPedido = {
  forma: unknown;
  /** O que o cliente escreveu no campo. */
  troco: unknown;
  /** Tocou em "Não preciso de troco". */
  semTroco: unknown;
  /** O que ele paga na porta; `null` = ainda não dá para dizer (o frete a calcular, a encomenda com sinal). */
  aPagar?: number | null;
};

const centavos = (v: number) => Math.round(v * 100);
const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O que falta dizer sobre o troco, ou `null`. */
export function faltaNoTroco(p: TrocoDoPedido): string | null {
  if (!pagaEmDinheiro(p.forma) || p.semTroco === true) return null;
  const valor = lerValorDigitado(String(p.troco ?? ''));
  if (valor === null) return 'Informe o troco ou toque em "Não preciso de troco"';
  if (!Number.isFinite(valor) || valor <= 0) return 'Informe o troco em reais, por exemplo 100';
  if (p.aPagar != null && centavos(valor) < centavos(p.aPagar)) return `O pedido deu ${reais(p.aPagar)}: informe uma nota maior ou igual`;
  return null;
}

/** O troco que vai no pedido: a nota que o cliente disse. Sem troco, ou a nota igual ao total: nada. */
export function trocoParaEnviar(p: TrocoDoPedido): number | undefined {
  if (!pagaEmDinheiro(p.forma) || p.semTroco === true || faltaNoTroco(p)) return undefined;
  const valor = lerValorDigitado(String(p.troco ?? '')) as number;
  return p.aPagar != null && centavos(valor) === centavos(p.aPagar) ? undefined : valor;
}
