/* eslint-disable @typescript-eslint/no-explicit-any */

// "QUERO ACOMPANHAR MEU PEDIDO!" ANTES DE O PEDIDO CHEGAR (a noite de 26/12/2026 — ERR-2056): é a mensagem pronta do botão que o Anota AI
// mostra assim que o pedido é feito. O cliente toca nele na hora, e o pedido leva até uns 40 segundos para entrar no Regem: em 13 de
// cerca de 50 vezes o atendente respondeu "não achei o seu pedido" a quem tinha acabado de pedir. Com essa frase e sem nenhum pedido em
// andamento nem de agora há pouco, o Regem procura de novo por alguns segundos antes de responder (o "digitando" fica na tela).

export const ESPERA_DO_PEDIDO = {
  /** Até quando esperar, contado do começo da resposta (a resposta inteira tem 75 s — `TETOS.prazoMs`). */
  totalMs: 40_000,
  /** De quanto em quanto tempo procurar. */
  cadaMs: 5_000,
  /** O "digitando" do WhatsApp apaga sozinho em 25 s: volta a aparecer daqui em diante. */
  digitandoMs: 20_000,
  /** O pedido "de agora há pouco": o que já acabou (cancelado, concluído) também responde a quem quer acompanhar. */
  recenteMin: 15,
} as const;

const limpo = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A frase do botão, sozinha (com ou sem o cumprimento). Quem escreve mais alguma coisa junto não espera: a IA responde ao resto. */
export function querAcompanharOPedido(texto: unknown): boolean {
  return /^((oi|ola|bom dia|boa tarde|boa noite) )*(eu )?quero acompanhar (o )?meu pedido$/.test(limpo(texto));
}

/**
 * A lista do `pedidos_do_cliente` já responde? Um pedido em andamento (só ele traz o `acompanhar`) ou um de agora há pouco. `null` =
 * a consulta falhou: não dá para saber, e o atendente segue como sempre.
 */
export function temPedidoParaAcompanhar(feito: { ok: boolean; dados?: unknown } | null | undefined, agora: Date = new Date()): boolean | null {
  if (!feito?.ok || !Array.isArray(feito.dados)) return null;
  return feito.dados.some((p: any) => {
    if (p?.acompanhar) return true;
    const em = p?.criadoEm ? new Date(p.criadoEm).getTime() : NaN;
    return Number.isFinite(em) && agora.getTime() - em < ESPERA_DO_PEDIDO.recenteMin * 60_000;
  });
}

/** O que a IA fica sabendo quando o pedido não apareceu nem esperando. */
export const DICA_DO_PEDIDO_QUE_NAO_CHEGOU =
  '[aviso do sistema: o cliente tocou em "Quero acompanhar meu pedido" e, mesmo procurando de novo por meio minuto, nenhum pedido recente apareceu neste telefone. ' +
  'Não diga que o pedido não existe nem que ele não pediu: diga que o pedido ainda não apareceu aqui (o feito em outro aplicativo pode demorar um pouco para chegar) e peça o número do pedido e o nome para você procurar.]';
