/* eslint-disable @typescript-eslint/no-explicit-any */
// A HORA QUE O CANAL MANDA (ERR-1939, 24/12/2026).
//
// O iFood guarda a pausa no relógio da LOJA e descarta o fuso que vem no texto: a pausa pedida às 18:00 foi em UTC ("21:00…Z"),
// ficou gravada lá como 21:00 da loja, e três pedidos entraram no dia fechado. Quem lê de volta o que ficou no canal precisa saber
// em que relógio o texto está. `Date.parse` de um texto sem fuso usa o fuso do PROCESSO: na nuvem (UTC) erra 3 horas, e no
// computador de quem programa (São Paulo) "dá certo". Por isso aqui o texto é lido parte a parte, nunca por `Date.parse` cru:
//
//  • com `Z` ou deslocamento ("-03:00") é um instante;
//  • sem nada é a hora da loja — São Paulo, −03:00 fixo (sem horário de verão desde 2019, como em `pedido-agendado.ts`);
//  • o que não dá para ler é null: "não li", nunca a hora de agora (V37).

const MINUTO_MS = 60_000;
/** São Paulo, em minutos a partir de UTC. */
const DESLOCAMENTO_DA_LOJA_MIN = -180;

const DATA_E_HORA = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** O deslocamento do texto em minutos: `Z` = 0, "±HH:MM" ou "±HHMM"; sem nada, o da loja. Um que não existe (+99:00): null. */
function deslocamentoMin(texto: string | undefined): number | null {
  if (!texto) return DESLOCAMENTO_DA_LOJA_MIN;
  if (texto === 'Z') return 0;
  const horas = Number(texto.slice(1, 3));
  const minutos = Number(texto.slice(-2));
  if (horas > 14 || minutos > 59) return null;
  return (texto[0] === '-' ? -1 : 1) * (horas * 60 + minutos);
}

/**
 * "AAAA-MM-DDTHH:MM[:SS[.fração]]" + (`Z` | "±HH:MM" | "±HHMM" | nada) → o instante. Sem fuso, a hora é da loja (São Paulo).
 * Vazio, outro formato, hora que não existe ou data que não existe (30/02) = null.
 */
export function instanteDoCanal(texto: unknown): Date | null {
  if (typeof texto !== 'string') return null;
  const m = DATA_E_HORA.exec(texto.trim());
  if (!m) return null;
  const [ano, mes, dia, hora, minuto, segundo] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  const deslocamento = deslocamentoMin(m[8]);
  if (deslocamento === null || hora > 23 || minuto > 59 || segundo > 59) return null;
  const ms = Number((m[7] ?? '').slice(0, 3).padEnd(3, '0'));
  // O relógio do texto contado como se fosse UTC (o `Date.UTC` não olha o fuso do processo); o deslocamento sai depois.
  const relogio = new Date(Date.UTC(ano, mes - 1, dia, hora, minuto, segundo, ms));
  // A data que não existe rola para outro dia em silêncio (30/02 vira 02/03): a volta tem de dar a mesma data.
  if (relogio.getUTCFullYear() !== ano || relogio.getUTCMonth() !== mes - 1 || relogio.getUTCDate() !== dia) return null;
  return new Date(relogio.getTime() - deslocamento * MINUTO_MS);
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Segundos desde 1970 (10 dígitos) ou milissegundos (13), em número ou texto; 0 (o canal não disse) ou outro tamanho = null. */
function deUnix(v: unknown): Date | null {
  const t = typeof v === 'number' || typeof v === 'string' ? String(v).trim() : '';
  if (!/^[1-9]\d{9}(?:\d{3})?$/.test(t)) return null;
  return new Date(t.length === 13 ? Number(t) : Number(t) * 1000);
}

/**
 * A hora em que o pedido NASCEU no canal, pelo próprio pedido (`pedido_externo.raw`): é por ela que se decide se a loja já
 * estava fechada (`dia-fechado.ts`). O pedido feito às 00:10, com a loja aberta, pode chegar ao Regem bem depois — a rede que
 * caiu, o servidor da loja desligado.
 *  • iFood e Anota AI: `createdAt` (a Anota AI também dentro do envelope `info`, como lê o `adaptarAnotaAi`);
 *  • 99: `create_time`, em segundos desde 1970 (o detalhe do pedido vem com ou sem o `order_info` em volta).
 * Outro canal, ou o pedido sem o campo: null — nunca a hora de chegada no lugar dela.
 */
export function horaDoPedidoNoCanal(canal: string, raw: unknown): Date | null {
  const pedido = objeto(raw);
  if (!pedido) return null;
  if (canal === 'ifood') return instanteDoCanal(pedido.createdAt);
  if (canal === 'anotaai') return instanteDoCanal((objeto(pedido.info) ?? pedido).createdAt);
  if (canal === '99food') return deUnix(objeto(pedido.order_info)?.create_time) ?? deUnix(pedido.create_time);
  return null;
}

/** O texto diz em que relógio está: o `Z` ou o deslocamento no fim. */
const COM_FUSO = /(Z|[+-]\d{2}:?\d{2})$/;

/**
 * O horário MARCADO do pedido agendado, pelo relógio do canal. Uma regra só (V74) para quem guarda o agendamento do iFood
 * (`agendamentoIfood`), quem recusa o pedido do dia fechado (`delivery.service.ts`) e quem avisa a loja (`mister-canal-pausado.ts`).
 * `agendado` sem `para`: o canal diz que é agendado e a hora não deu para ler — quem decide é a equipe.
 *  • iFood: a janela vem em `schedule` ou `scheduling`, e só com `orderTiming` "SCHEDULED";
 *  • Anota AI: ela diz que manda a hora em UTC; sem o `Z` no texto não dá para saber em que relógio está — não li;
 *  • 99: o Regem não lê o agendamento dela: conta como para agora.
 * `gravado` é a hora que já está no pedido (`pedido_externo.agendamento`, a que o painel mostra): vale quando o texto não vem ou
 * não dá para ler.
 */
export function horarioMarcado(canal: string, raw: any, gravado: Date | null = null): { agendado: boolean; para: Date | null } {
  let agendado = !!gravado;
  let lido: Date | null = null;
  if (canal === 'ifood' && String(raw?.orderTiming ?? raw?.timing ?? '').toUpperCase() === 'SCHEDULED') {
    const s = raw?.schedule ?? raw?.scheduling ?? raw?.scheduled ?? {};
    agendado = true;
    lido = instanteDoCanal(s?.deliveryDateTimeStart ?? s?.deliveryDateTimeStartLocal ?? s?.from ?? s?.deliveryDateTime ?? raw?.delivery?.deliveryDateTime);
  } else if (canal === 'anotaai') {
    const o = raw?.info ?? raw;
    const marcado = o?.schedule_order;
    if (Number(o?.check) === -2 || (!!marcado && Object.values(Object(marcado)).some((v) => !!v))) agendado = true;
    if (COM_FUSO.test(String(marcado?.date ?? '').trim())) lido = instanteDoCanal(marcado.date);
  }
  return { agendado, para: agendado ? (lido ?? gravado) : null };
}
