/**
 * As formas de pagamento que o cardápio oferece — a regra ÚNICA do menu, do Pix obrigatório do agendado e do fechamento do
 * pedido (ERR-1468).
 *
 * De onde vêm: as formas de Financeiro › Formas de pagamento marcadas "Mostrar no cardápio digital" (`forma_pagamento.cardapio`);
 * sem nenhuma marcada, a lista antiga da configuração do cardápio (`cardapio_config.pagamentos`: as chaves `pix`, `entrega`,
 * `vr`, `cartao`).
 *
 * A chave `pix` é o Pix ONLINE: o QR na hora, pelo gateway da loja (o pedido nasce "aguardando" o pagamento). A forma cadastrada
 * do TIPO Pix vira essa chave quando a loja cobra online. Antes ela ia com o nome do cadastro ("Pix"): o cardápio a mostrava
 * como forma de pagar na entrega, o pedido nascia "na entrega" e o cliente não via o QR — na loja real, desde que as formas
 * foram marcadas para o cardápio em 03/12/2026. Sem gateway, a chave `pix` sai (ERR-581: o Pix online só na loja que cobra) e a
 * forma cadastrada fica com o nome, como era (pagar na entrega). O cartão online não aparece em loja nenhuma (CAR-B-06).
 */
export interface FormaMarcadaNoCardapio {
  nome: string;
  tipo: string | null;
}

const ehTipoPix = (tipo: string | null | undefined) => String(tipo ?? '').trim().toLowerCase() === 'pix';

/** A lista precisa saber se a loja cobra online? Só quando há um Pix nela — a leitura dos gateways fica de fora do resto. */
export function cardapioTemPix(marcadas: FormaMarcadaNoCardapio[], legado: unknown): boolean {
  if (marcadas.length) return marcadas.some((f) => ehTipoPix(f.tipo) || f.nome === 'pix');
  return Array.isArray(legado) && legado.includes('pix');
}

/** As formas que o cliente vê, na ordem do cadastro, sem repetir. */
export function formasDoCardapio(marcadas: FormaMarcadaNoCardapio[], legado: unknown, cobraOnline: boolean): string[] {
  const base: string[] = marcadas.length
    ? marcadas.map((f) => (cobraOnline && ehTipoPix(f.tipo) ? 'pix' : f.nome))
    : Array.isArray(legado)
      ? legado.filter((x): x is string => typeof x === 'string')
      : [];
  const lista: string[] = [];
  for (const f of base) {
    if (f === 'cartao') continue;
    if (f === 'pix' && !cobraOnline) continue;
    if (!lista.includes(f)) lista.push(f);
  }
  return lista;
}

/**
 * A forma que chegou no fechamento é o NOME de uma forma marcada do tipo Pix ("Pix")? É a página do cardápio aberta antes da
 * correção (ela mostrava o nome): na loja que cobra online, o fechamento a trata como o Pix online — a mesma regra do menu.
 */
export function ehNomeDoPixMarcado(forma: unknown, marcadas: FormaMarcadaNoCardapio[]): boolean {
  // A chave `pix` (o texto exato) já é o Pix online; o nome do cadastro casa sem olhar maiúscula ("Pix", "PIX").
  const dito = String(forma ?? '').trim();
  if (!dito || dito === 'pix') return false;
  const n = dito.toLowerCase();
  return marcadas.some((f) => ehTipoPix(f.tipo) && String(f.nome ?? '').trim().toLowerCase() === n);
}
