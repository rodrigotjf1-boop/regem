import { formatarReais, paraCentavos } from '../../util/dinheiro';

// O TROCO QUE O CARDÁPIO MANDA (pedido do dono, 02/01/2027 — ERR-2187). A tela passou a exigir, em dinheiro, a nota do troco ou "Não
// preciso de troco" (`frontend/src/components/loja/cardapio/troco-do-pedido.ts`); aqui o valor é conferido de novo antes de gravar
// (V109): ele vai para a via, o app do entregador e o acerto. Ausente nunca é recusado: a página aberta antes desta versão e a loja
// com servidor de versão anterior não mandam "não preciso", e o pedido delas continua entrando.

/** Maior nota que faz sentido: acima disto é engano de digitação ("10000" no lugar de "100,00"). */
export const TROCO_MAXIMO = 5000;

export type TrocoConferido = { ok: true; troco: number | undefined } | { ok: false; mensagem: string };

const semAcento = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** A forma pode ser paga em dinheiro? A "Dinheiro" da loja, a antiga "entrega" (dinheiro ou maquininha) ou a que ficou a combinar. */
export const pagaEmDinheiro = (forma: unknown): boolean => forma === 'entrega' || forma === 'a_combinar' || semAcento(forma).includes('dinheiro');

/** `aPagarNaPorta`: o que o cliente paga na entrega ou na retirada, em reais (o total menos o sinal). */
export function trocoDoCheckout(valor: unknown, aPagarNaPorta: number): TrocoConferido {
  if (valor == null || valor === '') return { ok: true, troco: undefined };
  const n = typeof valor === 'number' ? valor : typeof valor === 'string' && /^\d+(\.\d+)?$/.test(valor.trim()) ? Number(valor) : NaN;
  if (!Number.isFinite(n) || n < 0) return { ok: false, mensagem: 'Informe o troco em reais, por exemplo 100.' };
  const cent = paraCentavos(n);
  if (cent === 0) return { ok: true, troco: undefined };
  if (cent > TROCO_MAXIMO * 100) return { ok: false, mensagem: 'Confira o valor do troco.' };
  const devido = paraCentavos(aPagarNaPorta);
  if (cent < devido) return { ok: false, mensagem: `O pedido deu ${formatarReais(devido)}: informe para o troco uma nota maior ou igual.` };
  return { ok: true, troco: cent === devido ? undefined : cent / 100 };
}
