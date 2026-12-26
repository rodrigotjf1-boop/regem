/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O TELEFONE DO CLIENTE NAS TELAS (o dono, 02/12/2026: "o telefone de contato dos clientes não está aparecendo
 * corretamente"). Duas coisas: (1) o pedido da 99 gravava "++55 21…" desde agosto (a 99 manda o código do país já com o
 * "+") — a tela mostra um "+" só, também nos pedidos antigos; (2) desde 01/12 a 99 manda o número VIRTUAL dela no lugar
 * do celular — ele só funciona com o LOCALIZADOR, que a tela mostra junto (a mesma regra do servidor,
 * `backend/src/common/telefone-da-99.ts`: o `phone` igual ao `virtual_phone_number`, sem os zeros da frente); (3) o do
 * iFood é sempre o 0800 da central dele, que pede o LOCALIZADOR do pedido a quem liga (o dono, 26/12/2026; ERR-2020) — a
 * mesma leitura da via impressa e do app do entregador (`raw.customer.phone.localizer`).
 */
export type TelefoneDoPedido = { numero: string | null; localizador: string | null };

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const semZero = (d: string) => d.replace(/^0+/, '');

export function telefoneDoPedido(p: any): TelefoneDoPedido {
  const bruto = String(p?.clienteTelefone ?? '').trim();
  const numero = bruto ? bruto.replace(/^\+{2,}/, '+') : null;
  let localizador: string | null = null;
  if (String(p?.canal ?? '') === '99food') {
    const end = p?.raw?.receive_address ?? {};
    const fone = semZero(digitos(end?.phone));
    const virtual = semZero(digitos(end?.virtual_phone_number));
    const loc = digitos(end?.locator);
    if (fone && virtual && fone === virtual && loc) localizador = loc;
  }
  if (String(p?.canal ?? '') === 'ifood') localizador = digitos(p?.raw?.customer?.phone?.localizer) || null;
  return { numero, localizador };
}

/** "1234 5678" — o localizador em dois grupos, para ler e digitar. */
export const localizadorEmGrupos = (loc: string): string => (loc.length === 8 ? `${loc.slice(0, 4)} ${loc.slice(4)}` : loc);

/** O telefone numa linha: "+55 2123456789 · localizador 1234 5678" (o virtual da 99 e a central do iFood) ou só o número. */
export function textoDoTelefone(p: any): string | null {
  const t = telefoneDoPedido(p);
  if (!t.numero) return null;
  return t.localizador ? `${t.numero} · localizador ${localizadorEmGrupos(t.localizador)}` : t.numero;
}
