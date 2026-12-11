// A JANELA DE ATENDIMENTO DA META (24 h): pela API oficial, mensagem livre (texto, foto, documento — o cardápio) só chega
// ao cliente que escreveu para a loja nas últimas 24 h; fora dela, só modelo aprovado. A Meta aceita o envio e só depois
// devolve a recusa pelo webhook (131047, "Re-engagement message"), gravada em `whatsapp_mensagem.status`. A caixa de
// conversas (Delivery › WhatsApp e a conversa do caso no Atendimento) avisa ANTES de enviar pela situação que a lista de
// conversas traz (11/12/2026 — o dono mandou o cardápio ao próprio número fora da janela e nada chegou; ERR-1769).

/** 24 h, em segundos: a janela de atendimento da API oficial do WhatsApp. */
export const JANELA_DE_ATENDIMENTO_S = 24 * 60 * 60;

/** `null` = não dá para saber pela varredura (a tela não avisa). */
export type JanelaDeAtendimento = 'aberta' | 'fechada' | null;

/**
 * A situação da janela de uma conversa pelo que a varredura da lista viu. Todas as datas em segundos e do relógio do
 * BANCO (`criado_em` e o `now()` lido logo depois da varredura — V144): a hora da API nunca entra na conta.
 * - o cliente escreveu nas linhas vistas: aberta até 24 h depois da última mensagem dele;
 * - não escreveu nas linhas vistas: fechada só se a varredura cobre as últimas 24 h inteiras (pegou o histórico todo ou a
 *   linha mais antiga vista é de antes de 24 h atrás); senão, não se sabe.
 */
export function janelaDaConversa(p: {
  ultimaEntrada: number | null;
  agora: number;
  varreduraCompleta: boolean;
  maisAntigaVista: number | null;
}): { janela: JanelaDeAtendimento; janelaAte: number | null } {
  if (!Number.isFinite(p.agora)) return { janela: null, janelaAte: null }; // sem o relógio do banco, não se sabe
  if (p.ultimaEntrada) {
    const ate = p.ultimaEntrada + JANELA_DE_ATENDIMENTO_S;
    return { janela: p.agora < ate ? 'aberta' : 'fechada', janelaAte: ate };
  }
  const cobre24h =
    p.varreduraCompleta || (p.maisAntigaVista !== null && p.maisAntigaVista <= p.agora - JANELA_DE_ATENDIMENTO_S);
  return { janela: cobre24h ? 'fechada' : null, janelaAte: null };
}
