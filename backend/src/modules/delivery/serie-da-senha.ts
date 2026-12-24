import { PREFIXO_TOTEM } from '../../common/senha-origem';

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
export type SerieDaSenha = {
  senhaPrefixo?: string;
  senhaReservada?: number | null;
};

export function serieDaSenha(
  canal: string | null | undefined,
  displayId: string | null | undefined,
): SerieDaSenha {
  if ((canal ?? '').toLowerCase() !== 'totem') return {};
  const n = Number(displayId);
  return {
    senhaPrefixo: PREFIXO_TOTEM,
    senhaReservada: Number.isFinite(n) && n > 0 ? n : null,
  };
}
