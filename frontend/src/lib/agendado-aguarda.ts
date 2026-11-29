/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Pedido AGENDADO (mig 455, G3/G4) que ainda não entrou em preparo: o servidor manda `agendadoComeca` (o horário menos o
 * tempo de entrega ou de retirada da loja). Até lá ele é "Agendado · começa HH:MM", neutro, sem contar atraso; na hora,
 * volta à situação de sempre. A MESMA regra no painel do Delivery, no PDV › Retirada / Encomendas e na agenda das
 * Encomendas — na Retirada ele aparecia "Em preparo", com o "Avisar pronto", desde o aceite (teste do dono, 29/11/2026).
 */
export const aguardaAgendado = (p: any, agoraMs = Date.now()): boolean =>
  !!p?.agendadoComeca && ['novo', 'confirmado'].includes(p?.status) && agoraMs < new Date(p.agendadoComeca).getTime();

/** "19:40" — a hora de um instante no fuso da operação. */
export const horaDe = (iso: string): string =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

/** O rótulo da situação do agendado que aguarda: "Agendado · começa 19:40". */
export const rotuloDoAgendado = (p: any): string => `Agendado · começa ${horaDe(p.agendadoComeca)}`;

/**
 * O pedido espera o pagamento online (o Pix do agendado, o sinal da encomenda): ele vai para a cozinha sozinho quando o
 * pagamento entra — o servidor recusa o "Aceitar" (`aguardandoPagamentoOnline` do serviço do delivery).
 */
export const esperaPagamentoOnline = (p: any): boolean =>
  p?.status === 'novo' && (p?.statusPagamento === 'aguardando' || p?.sinalStatus === 'pendente');
