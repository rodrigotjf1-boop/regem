// A mensagem depois do "Enviar cardápio" da caixa de conversas (PC-3, 11/12/2026): o servidor diz como foi — em imagens
// (2 folhas, 3 no máximo; num cardápio enorme, o que não coube fica só no link) ou no PDF de reserva.

export interface CardapioEnviado {
  itens?: number;
  forma?: 'imagem' | 'pdf';
  imagens?: number;
  fora?: number;
}

export function textoDoCardapioEnviado(r: CardapioEnviado | null | undefined): string {
  const itens = r?.itens ?? 0;
  const deItens = `${itens} ${itens === 1 ? 'item' : 'itens'}`;
  if (r?.forma !== 'imagem') return `Cardápio enviado em PDF (${deItens}).`;
  const n = r.imagens ?? 0;
  const fora = r.fora ?? 0;
  const base = `Cardápio enviado em ${n} ${n === 1 ? 'imagem' : 'imagens'} (${deItens}).`;
  return fora > 0 ? `${base} ${fora} ${fora === 1 ? 'ficou' : 'ficaram'} só no link do cardápio.` : base;
}
