import { PREFIXO_DELIVERY, PREFIXO_TOTEM } from '../../common/senha-origem';

// R6 — de que SÉRIE sai a senha quando um pedido externo vira comanda.
//
// O totem tem a SUA série (T); o PDV e a mesa avulsa, a do balcão (B); delivery, a dele (D). Antes o totem bebia do
// mesmo contador B do PDV, com a ideia de que um contador só nunca repete — mas o totem vende pela NUVEM e o PDV pelo
// servidor da loja, cada um com o seu contador (que não sincroniza): no pico os dois chegavam ao mesmo B-163 (turno de
// 23/12/2026). Com a letra própria, a repetição fica impossível por construção (ver `common/senha-origem.ts`).
//
// `senhaReservada` existe porque a senha do totem é tirada na CRIAÇÃO do pedido — o
// cliente já saiu com ela impressa. Tirar outra no aceite faria a cozinha chamar um
// número diferente do que está na mão dele.
//
// A SENHA DO DELIVERY É O NÚMERO DO PEDIDO (pedido do dono, 24/12/2026: "no delivery o NUMERO DO PEDIDO … ja se torna a
// SENHA DO DELIVERY; como pedidos nao tem numeros iguais nao tem logica ter dois numeros"). O pedido de canal já nasce
// com o número do dia (`pedido_externo.numero`, o "Pedido #21" do painel), reservado na transação que o grava e sem
// repetir na empresa. Antes a venda tirava OUTRO número da série D, no aceite: um contador da nuvem e outro do servidor da
// loja (quem aceita quando ele está ligado), e no turno de 24/12 saíram duas "D-2" e a "D-147" no pedido nº 151. Agora a
// senha D é o próprio número do pedido: o KDS, a TV, o papel no saco e o painel dizem o mesmo número. O número do app
// (`displayId`) continua ao lado, para achar o pedido no sistema de onde ele veio. Sem número utilizável (o pedido
// antigo), a série D de sempre.
export type SerieDaSenha = {
  senhaPrefixo?: string;
  senhaReservada?: number | null;
};

const inteiroPositivo = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export function serieDaSenha(
  canal: string | null | undefined,
  displayId: string | null | undefined,
  numero?: number | string | null,
): SerieDaSenha {
  if ((canal ?? '').toLowerCase() === 'totem') {
    return { senhaPrefixo: PREFIXO_TOTEM, senhaReservada: inteiroPositivo(displayId) };
  }
  const n = inteiroPositivo(numero);
  return n ? { senhaPrefixo: PREFIXO_DELIVERY, senhaReservada: n } : {};
}
