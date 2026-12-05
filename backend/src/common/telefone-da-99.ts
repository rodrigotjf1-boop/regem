import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O CONTATO DO CLIENTE DA 99 (o dono, 02/12/2026: "o telefone de contato dos clientes não está aparecendo corretamente").
 * A 99 manda em `receive_address`: `phone`, `calling_code` ("+55", já com o "+"), `virtual_phone_number` e `locator`.
 * Até 30/11/2026 o `phone` era o CELULAR do cliente (DDD + 9…, diferente do virtual — 1.026 pedidos conferidos na nuvem).
 * Desde o 1º pedido da noite de 01/12 o `phone` vem IGUAL ao `virtual_phone_number` ("021…", o número da 99 que funciona
 * com o localizador): a 99 deixou de passar o celular. Nada mudou no nosso código antes disso.
 *
 * Regra única: `celular` só quando o `phone` é um celular de verdade (não é o virtual, não começa com 0, não é mascarado);
 * senão, o contato é o `virtual` + o `localizador` — como a central do iFood. Quem precisa do CELULAR do cliente (o
 * cadastro por telefone, o WhatsApp da loja, o código de entrega sem internet) usa só o `celular`; quem só precisa de um
 * número para falar com o cliente (a tela, a via, o "Ligar") usa o virtual com o localizador.
 */
export type ContatoDa99 = {
  /** O celular do cliente, "+55 21987654321" (o formato que o pedido sempre gravou, sem o "+" dobrado), ou null. */
  celular: string | null;
  /** O número virtual da 99 sem o 0 da frente, "+55 2123456789", ou null. */
  virtual: string | null;
  /** O localizador que acompanha o número virtual (8 dígitos), ou null. */
  localizador: string | null;
};

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

const objeto = (raw: unknown): any => {
  if (raw && typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw ?? null;
};

export function contatoDa99(raw: unknown): ContatoDa99 {
  const end = objeto(raw)?.receive_address ?? {};
  const ddi = digitos(end?.calling_code) || '55';
  const fone = String(end?.phone ?? '').trim();
  const foneD = digitos(fone);
  const virtualD = digitos(end?.virtual_phone_number);
  const semZero = (d: string) => d.replace(/^0+/, '');
  const ehVirtual = !!foneD && !!virtualD && semZero(foneD) === semZero(virtualD);
  const celularOk = !!foneD && !fone.includes('*') && !ehVirtual && !foneD.startsWith('0') && foneD.length >= 10 && foneD.length <= 11;
  const v = semZero(virtualD);
  const localizador = digitos(end?.locator);
  return {
    celular: celularOk ? `+${ddi} ${foneD}` : null,
    // Com o DDD (10–11 dígitos), com o código do país; o de 8 dígitos (4004/4020…, o exemplo da retirada na doc "Get Order
    // Details") é nacional e se disca sem DDD nem código do país.
    virtual: v.length >= 10 && v.length <= 11 ? `+${ddi} ${v}` : v.length === 8 ? v : null,
    localizador: localizador || null,
  };
}

/**
 * A 99 mandou um número, mas ele NÃO é o celular do cliente (o virtual no `phone`, mascarado, começando com 0). É o que
 * barra o WhatsApp, o cadastro por telefone e o código sem internet. O pedido sem número nenhum da 99 (o `raw` sem `phone`
 * nem virtual) fica de fora: ali vale o telefone gravado, como antes.
 */
export function semCelularDa99(raw: unknown): boolean {
  const end = objeto(raw)?.receive_address ?? {};
  const temNumero = !!String(end?.phone ?? '').trim() || !!String(end?.virtual_phone_number ?? '').trim();
  return temNumero && !contatoDa99(raw).celular;
}

/**
 * `semCelularDa99` em SQL, para a fila que escolhe a quem mandar WhatsApp (V84: a condição no `where`). A coluna é a do
 * pedido (`raw` de `pedido_externo`), com o apelido que a consulta usa. A mesma régua do `contatoDa99`: celular = só
 * números, sem "*", sem 0 na frente, 10 ou 11 dígitos e diferente do virtual (sem os zeros da frente).
 */
export const sqlSemCelularDa99 = (raw: ReturnType<typeof sql>) => sql`(
  (coalesce(${raw}->'receive_address'->>'phone', '') <> '' or coalesce(${raw}->'receive_address'->>'virtual_phone_number', '') <> '')
  and not (
    position('*' in coalesce(${raw}->'receive_address'->>'phone', '')) = 0
    and regexp_replace(coalesce(${raw}->'receive_address'->>'phone', ''), '\\D', '', 'g') ~ '^[1-9][0-9]{9,10}$'
    and ltrim(regexp_replace(coalesce(${raw}->'receive_address'->>'phone', ''), '\\D', '', 'g'), '0')
        <> ltrim(regexp_replace(coalesce(${raw}->'receive_address'->>'virtual_phone_number', ''), '\\D', '', 'g'), '0')))`;
