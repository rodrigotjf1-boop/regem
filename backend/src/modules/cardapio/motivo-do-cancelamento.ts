import { causaDoCancelamento, type CausaDoCancelamento } from '../mister/mister-analises';

// POR QUE O PEDIDO FOI CANCELADO, DITO AO CLIENTE (a noite de 26/12/2026 — ERR-2054): o cliente perguntou por que o pedido dele tinha
// sido cancelado e o atendente respondeu "não tenho o motivo" (ou pediu para falar com a equipe), com o motivo gravado no pedido ("fora
// da área de entrega"). O motivo é TEXTO LIVRE da equipe: traz nome de funcionário e comentário que não é para o cliente ("cliente em
// débito", "problema com cliente"). Por isso ele nunca sai como foi escrito: vira uma frase desta lista, e o que não casa com nada
// fica com a equipe.

/** A frase que continua "Seu pedido foi cancelado…" ('' = nada a dizer a mais; null = há um motivo, mas quem explica é a equipe). */
export function motivoDoCancelamentoParaOCliente(motivo: unknown): string | null {
  const t = semAutorizacao(motivo);
  if (!t) return '';
  for (const [re, frase] of ANTES_DA_CAUSA) if (re.test(t)) return frase;
  const causa = causaDoCancelamento(t);
  if (NADA_A_DIZER.has(causa)) return '';
  // "Falta de troco", "faltou funcionário": falta, mas não é item — a equipe explica.
  if (causa === 'item_em_falta' && NAO_E_ITEM.test(t)) return null;
  // "Produto não encontrado" não é o cliente que não atendeu.
  if (causa === 'nao_atendeu' && /item|produto/.test(t)) return null;
  // Só diz "a seu pedido" quando o texto diz que foi o cliente — "cancelou" sozinho não diz quem.
  if (causa === 'desistiu' && !DO_CLIENTE.test(t)) return null;
  return FRASE_DA_CAUSA[causa] ?? null;
}

/** Sem acento, sem caixa e sem o "(autorizado por Fulano)" — o nome de quem liberou nunca entra na conta. */
function semAutorizacao(motivo: unknown): string {
  return String(motivo ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(?\s*autorizad[oa] por.*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** O que a causa do Mister não separa (e classificaria errado: "falta de energia" não é item em falta). A ordem vale. */
const ANTES_DA_CAUSA: ReadonlyArray<[RegExp, string]> = [
  [/nao (veio |foi |pode |quis )?(retirou|retirar|retirado|buscou|buscar|buscado)\b/, ' porque não foi retirado na loja'],
  [/endereco (sem|incompleto|errado|insuficiente)/, ' porque o endereço de entrega estava incompleto'],
  [/nao (achou|achamos|encontrou|encontramos|localizou|localizamos) (o )?endereco|endereco nao (foi )?(encontrad|localizad|achad)/, ' porque o endereço de entrega não foi encontrado'],
  [/energia|(sem|falta de|faltou|queda de|acabou a) luz/, ' por causa de uma falta de energia na loja'],
  [/pedidos? igua(l|is)/, ' porque estava repetido (havia outro pedido igual)'],
  [/\b(estamos|estava|estavamos|ficamos) sem (?!(o )?(entregador|motoboy|moto\b|troco|sistema|internet|funcionari|equipe|gas\b|agua\b))/, ' porque um item do pedido estava em falta'],
];

const FRASE_DA_CAUSA: Partial<Record<CausaDoCancelamento, string>> = {
  fora_da_area: ' porque o endereço fica fora da nossa área de entrega',
  repetido: ' porque estava repetido (havia outro pedido igual)',
  nao_atendeu: ' porque não conseguimos falar com você',
  item_em_falta: ' porque um item do pedido estava em falta',
  sem_entregador: ' porque não havia entregador disponível',
  loja_fechada: ' porque a loja já estava fechada',
  desistiu: ' a seu pedido',
  atraso: ' por causa da demora',
};
const NADA_A_DIZER: ReadonlySet<CausaDoCancelamento> = new Set(['sem_motivo', 'sem_motivo_do_canal', 'teste']);
const NAO_E_ITEM = /troco|funcionari|equipe|\bgas\b|\bagua\b|sistema|internet|respeito|educacao/;
const DO_CLIENTE = /client|desist|(pediu|solicitou)( o| para| pra)? cancel|nao quer mais/;
