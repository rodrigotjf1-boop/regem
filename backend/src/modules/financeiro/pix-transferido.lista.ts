// A LISTA DO DONO (protótipo `mockups/regem-caixa-que-bate.html`, aba "O dono confere"; mig 639): cada Pix transferido que a loja
// recebeu, para bater com o extrato da conta dele. As regras aqui são puras; quem lê e grava é o `pix-transferido.service.ts`.

/** `devolver`: a venda foi cancelada depois de recebida, e o dinheiro está na conta do dono — falta devolver ao cliente (PX-7). */
export type SituacaoDoPixTransferido = 'esperando' | 'devolver' | 'confirmado' | 'devolvido' | 'nao_caiu';

/** Os botões de filtro da tela. Quem espera uma ação do dono (responder ou devolver) fica junto em "Esperando você". */
export type GrupoDaLista = 'esperando' | 'confirmado' | 'nao_caiu';

export type RespostaDoDono = 'caiu' | 'nao_caiu' | 'devolvido';
export const RESPOSTAS_DO_DONO: readonly RespostaDoDono[] = ['caiu', 'nao_caiu', 'devolvido'];

export interface RespostaGravada {
  caiu: boolean;
  devolvido: boolean;
}

/**
 * A situação de um recebimento. Vale o que o dono respondeu; sem resposta, o que quem recebeu disse na hora ("o dono confirmou"). A
 * venda cancelada depois pede a devolução, menos quando o dono já disse que o Pix não caiu: não há o que devolver.
 */
export function situacaoDoPixTransferido(x: { donoConfirmou: boolean; estornado: boolean; resposta: RespostaGravada | null }): SituacaoDoPixTransferido {
  if (x.resposta && !x.resposta.caiu) return 'nao_caiu';
  if (x.resposta?.devolvido) return 'devolvido';
  if (x.estornado) return 'devolver';
  return x.resposta || x.donoConfirmou ? 'confirmado' : 'esperando';
}

export function grupoDaSituacao(s: SituacaoDoPixTransferido): GrupoDaLista {
  if (s === 'nao_caiu') return 'nao_caiu';
  return s === 'esperando' || s === 'devolver' ? 'esperando' : 'confirmado';
}

/** De onde veio, como a equipe fala: "Mesa 5", "Balcão, senha 214", "Retirada, pedido #41", "Delivery, pedido #98". */
export function ondeFoi(v: { pedidoNumero?: unknown; pedidoTipo?: unknown; mesa?: unknown; senha?: unknown }): string {
  const texto = (x: unknown) => String(x ?? '').trim();
  const pedido = texto(v.pedidoNumero);
  if (texto(v.pedidoTipo) || pedido) {
    const tipo = texto(v.pedidoTipo).toLowerCase();
    const onde = tipo === 'delivery' || tipo === 'entrega' ? 'Delivery' : 'Retirada';
    return pedido ? `${onde}, pedido #${pedido}` : onde;
  }
  if (texto(v.mesa)) return `Mesa ${texto(v.mesa)}`;
  return texto(v.senha) ? `Balcão, senha ${texto(v.senha)}` : 'Balcão';
}
