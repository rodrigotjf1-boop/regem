/**
 * A janela do WhatsApp abre no toque, antes de a resposta chegar: aberta depois dela, o navegador do celular bloqueia. Sem janela
 * (bloqueada assim mesmo), a conversa abre nesta página. Nada sai sozinho: o texto vai pronto, e quem envia é a pessoa.
 */
export async function abrirOWhatsapp<T extends { link: string | null }>(buscar: () => Promise<T>): Promise<T> {
  const aba = window.open('', '_blank');
  if (aba) aba.opener = null;
  try {
    const r = await buscar();
    if (!r.link) aba?.close();
    else if (aba) aba.location.href = r.link;
    else window.location.href = r.link;
    return r;
  } catch (e) {
    aba?.close();
    throw e;
  }
}
