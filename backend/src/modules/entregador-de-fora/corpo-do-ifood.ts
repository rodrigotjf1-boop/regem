import { primeiroNome } from './eventos-do-ifood';

// O QUE SAI E O QUE VOLTA DA PORTA DO iFOOD SOB DEMANDA (V20). Campos copiados da documentação oficial, lida em 31/12/2026:
//   developer.ifood.com.br/pt-BR/docs/guides/modules/shipping/outside.md (pedido que nasceu fora do iFood) e …/endpoints.md.
//
// Vai só o que a porta exige para entregar (EF-8): o primeiro nome, o telefone e o endereço. A porta obriga a mandar ao menos um item: vai
// "1 volume", com o valor zero, e o código da corrida, que é como o Regem a reconhece num evento. O pedido, o preço dele e o sobrenome nunca
// vão. Sem `payments`: o pedido já está pago, e o de fora não recebe na porta (EF-5).
//
// [confirmar na homologação] Se o iFood aceita o item com valor zero. A documentação aceita `unitPrice` a partir de zero.

export type Destino = {
  nome: string | null;
  telefone: string | null;
  cep: string | null;
  rua: string | null;
  numero: string | null;
  complemento: string | null;
  referencia: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  lat: number | null;
  lng: number | null;
};

/** O dado que falta no pedido para o de fora levar, como a pessoa lê. */
export type DadoQueFalta = 'o nome' | 'o telefone' | 'o CEP' | 'a rua' | 'o número' | 'o bairro' | 'a cidade' | 'o ponto no mapa';

const limpo = (v: unknown, n: number): string | null => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, n) : null;
};
const digitos = (v: unknown): string => String(v ?? '').replace(/\D/g, '');

/** O telefone do Brasil nas partes que a porta pede. Nulo: não é um telefone do Brasil com DDD. */
export function telefoneEmPartes(v: unknown): { countryCode: string; areaCode: string; number: string } | null {
  let d = digitos(v);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  // Nenhum DDD tem zero: o 0800 tem 11 números e não é de ninguém que abra a porta.
  if ((d.length !== 10 && d.length !== 11) || !/^[1-9]{2}/.test(d)) return null;
  return { countryCode: '55', areaCode: d.slice(0, 2), number: d.slice(2) };
}

/** Os 4 últimos números do telefone: é o código que o entregador do iFood pede ao cliente na porta. */
export const codigoNaPorta = (telefone: unknown): string | null => telefoneEmPartes(telefone)?.number.slice(-4) ?? null;

export function oQueFalta(d: Destino): DadoQueFalta[] {
  const f: DadoQueFalta[] = [];
  if (!primeiroNome(d.nome)) f.push('o nome');
  if (!telefoneEmPartes(d.telefone)) f.push('o telefone');
  if (digitos(d.cep).length !== 8) f.push('o CEP');
  if (!limpo(d.rua, 50)) f.push('a rua');
  if (!limpo(d.numero, 20)) f.push('o número');
  if (!limpo(d.bairro, 50)) f.push('o bairro');
  if ((limpo(d.cidade, 50)?.length ?? 0) < 2 || !/^[A-Za-z]{2}$/.test(String(d.uf ?? '').trim())) f.push('a cidade');
  if (!Number.isFinite(d.lat ?? NaN) || !Number.isFinite(d.lng ?? NaN)) f.push('o ponto no mapa');
  return f;
}

/** O corpo de `POST /shipping/v1.0/merchants/{merchantId}/orders`. Só com o destino inteiro (`oQueFalta` vazio). */
export function corpoDoPedido(d: Destino, x: { cotacaoId: string; corridaId: string }): Record<string, unknown> {
  const complemento = limpo(d.complemento, 50);
  const referencia = limpo(d.referencia, 70);
  return {
    customer: { name: primeiroNome(d.nome), phone: { ...telefoneEmPartes(d.telefone), type: 'CUSTOMER' } },
    delivery: {
      merchantFee: 0,
      quoteId: x.cotacaoId,
      deliveryAddress: {
        postalCode: digitos(d.cep),
        streetNumber: limpo(d.numero, 20),
        streetName: limpo(d.rua, 50),
        ...(complemento ? { complement: complemento } : {}),
        ...(referencia ? { reference: referencia } : {}),
        neighborhood: limpo(d.bairro, 50),
        city: limpo(d.cidade, 50),
        state: String(d.uf).trim().toUpperCase(),
        country: 'BR',
        coordinates: { latitude: d.lat, longitude: d.lng },
      },
    },
    items: [{ id: x.corridaId, name: '1 volume', externalCode: x.corridaId, quantity: 1, unitPrice: 0, price: 0, optionsPrice: 0, totalPrice: 0 }],
  };
}

export const caminhoDaCotacao = (merchantId: string, lat: number, lng: number): string =>
  `/shipping/v1.0/merchants/${encodeURIComponent(merchantId)}/deliveryAvailabilities?latitude=${lat}&longitude=${lng}`;
export const caminhoDoPedido = (merchantId: string): string => `/shipping/v1.0/merchants/${encodeURIComponent(merchantId)}/orders`;
export const caminhoDosMotivos = (pedido: string): string => `/shipping/v1.0/orders/${encodeURIComponent(pedido)}/cancellationReasons`;
export const caminhoDoCancelar = (pedido: string): string => `/shipping/v1.0/orders/${encodeURIComponent(pedido)}/cancel`;

/** A cotação lida: o preço em centavos e as horas. */
export type Cotacao = { cotacaoId: string; centavos: number; valeAte: Date; metros: number | null; entregaMinS: number; entregaMaxS: number };

/**
 * A resposta da cotação. O preço é o `netValue` ("valor bruto, menos o desconto, mais o acréscimo"). Nulo: veio sem o que decide (o número da
 * cotação, o preço, a validade ou o tempo), e o Regem não completa com palpite.
 *
 * `deliveryTime` é "o tempo estimado de entrega", em segundos. A documentação não diz se conta do chamado [confirmar]: o Regem usa o máximo,
 * contado de agora, para nunca prometer a hora melhor.
 */
export function lerCotacao(r: unknown): Cotacao | null {
  const x = (r ?? {}) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const centavos = Math.round(Number(x.quote?.netValue) * 100);
  const valeAte = new Date(String(x.expirationAt ?? ''));
  const min = Number(x.deliveryTime?.min);
  const max = Number(x.deliveryTime?.max);
  const cotacaoId = limpo(x.id, 80);
  if (x.quote?.netValue == null || !cotacaoId || !Number.isFinite(centavos) || centavos < 0 || !Number.isFinite(valeAte.getTime())) return null;
  if (!Number.isFinite(max) || max <= 0) return null;
  const metros = Number(x.distance);
  return {
    cotacaoId, centavos, valeAte,
    metros: Number.isFinite(metros) && metros >= 0 ? Math.round(metros) : null,
    entregaMinS: Number.isFinite(min) && min > 0 && min <= max ? Math.round(min) : Math.round(max),
    entregaMaxS: Math.round(max),
  };
}

// ── as recusas ──────────────────────────────────────────────────────────────────────────

/** `loja`: nenhum pedido desta loja sai por aqui enquanto isso não mudar. `pedido`: só este. */
export type Recusa = { codigo: string; frase: string; da: 'loja' | 'pedido' };

const RECUSAS: Readonly<Record<string, readonly ['loja' | 'pedido', string]>> = {
  BadRequest: ['pedido', 'O iFood não aceitou os dados deste pedido.'],
  BadRequestCustomer: ['pedido', 'O iFood não aceitou o nome ou o telefone do cliente.'],
  BadRequestMerchant: ['loja', 'O iFood não achou a loja para a entrega Sob Demanda.'],
  DeliveryDistanceTooHigh: ['pedido', 'É longe demais para o iFood: ele leva até 10 km.'],
  OffOpeningHours: ['loja', 'O iFood não faz entrega Sob Demanda neste horário.'],
  OriginNotFound: ['loja', 'O iFood não achou o endereço da loja. Confira no Portal do Parceiro.'],
  ServiceAreaMismatch: ['pedido', 'O iFood não entrega neste endereço.'],
  HighDemand: ['loja', 'O iFood está com muitos pedidos agora. Tente daqui a pouco.'],
  MerchantStatusAvailability: ['loja', 'A loja está fechada no iFood.'],
  MerchantEasyDeliveryDisabled: ['loja', 'O Sob Demanda não está ligado para esta loja no Portal do Parceiro.'],
  InvalidPaymentMethods: ['pedido', 'O iFood não aceitou a forma de pagamento.'],
  PaymentMethodNotFound: ['pedido', 'O iFood não aceitou a forma de pagamento.'],
  PaymentTotalInvalid: ['pedido', 'O iFood não aceitou o valor do pedido.'],
  NRELimitExceeded: ['loja', 'A loja passou do limite de entregas do iFood. Confira no Portal do Parceiro.'],
  UnavailableFleet: ['loja', 'O iFood não tem entregador por perto agora.'],
};
export const CODIGOS_DE_RECUSA = Object.keys(RECUSAS);

/** O código de erro na resposta: a documentação mostra `{"error":{"code":"…"}}`, e as portas vizinhas respondem `{"code":"…"}`. */
function codigoDoErro(corpo: unknown): string | null {
  const x = corpo as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const v of [x?.error?.code, x?.code, x?.errors?.[0]?.code, x?.details?.[0]?.code]) if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60);
  return null;
}

/** A recusa de uma resposta 4xx, numa frase que a loja entende. */
export function recusaDe(status: number, corpo: unknown): Recusa {
  const codigo = codigoDoErro(corpo);
  const conhecida = codigo ? RECUSAS[codigo] : undefined;
  if (conhecida) return { codigo: codigo!, da: conhecida[0], frase: conhecida[1] };
  if (status === 401 || status === 403) return { codigo: `HTTP_${status}`, da: 'loja', frase: 'O iFood ainda não liberou a entrega Sob Demanda para esta loja no Regem.' };
  if (status === 429) return { codigo: 'HTTP_429', da: 'loja', frase: 'O iFood pediu para esperar um pouco. Tente daqui a um minuto.' };
  return { codigo: codigo ?? `HTTP_${status}`, da: 'pedido', frase: 'O iFood recusou o pedido de entrega.' };
}
/** Estas recusas dizem que a loja não tem o serviço: a tela manda contratar ou esperar a liberação, e não pede mais preço sozinha. */
export const semOServico = (r: Recusa): boolean => ['MerchantEasyDeliveryDisabled', 'BadRequestMerchant', 'HTTP_401', 'HTTP_403'].includes(r.codigo);

/** Os motivos de cancelamento que o iFood aceita agora. Nunca escritos no código: a homologação pede que venham da porta. */
export function lerMotivos(r: unknown): { id: number; descricao: string }[] {
  return (Array.isArray(r) ? r : [])
    .map((m: any) => ({ id: Number(m?.cancelCodeId ?? NaN), descricao: limpo(m?.description, 160) ?? '' })) // eslint-disable-line @typescript-eslint/no-explicit-any
    .filter((m) => Number.isInteger(m.id) && m.descricao);
}
/** O motivo do cancelamento que o Regem pede sozinho (ninguém aceitou): o que fala da entrega; sem ele, o primeiro da lista [confirmar]. */
export const motivoPorFalta = (m: readonly { id: number; descricao: string }[]): { id: number; descricao: string } | null =>
  m.find((x) => /entrega|motoboy/i.test(x.descricao)) ?? m[0] ?? null;
