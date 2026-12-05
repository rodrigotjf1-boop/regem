/* eslint-disable @typescript-eslint/no-explicit-any */
import { horaNoFuso } from '../../common/data';
import type { PrazoDoPedido } from '../../common/prazo-do-pedido';
import { modoEntrega } from '../entregador/modo-entrega';
import type { AvisoDeChegada } from '../../common/aviso-de-chegada';

// "CADÊ MEU PEDIDO?" COM A PREVISÃO REAL (item 1 do plano das leituras do Mister para o atendente — aprovado pelo dono em
// 26/11/2026). A rota dos pedidos do robô dava só o texto da situação ("saiu para entrega"), e a descrição da ferramenta no
// n8n prometia "a estimativa", que não vinha (a IA era convidada a inventar). Agora cada pedido em andamento leva o
// `acompanhar`: quem entrega, as horas (recebido, aceito, pronto, saiu), a previsão de chegada pela posição AO VIVO do
// entregador (a mesma conta da página de rastreio e do aviso "saiu"), a parada dele ("a sua é a 2ª de 3"), o horário do
// agendado e o link da página de acompanhar. Só o que o cliente vê na página de rastreio — nunca a posição nem a fila da
// cozinha. O TELEFONE do entregador (Q6, 30/11/2026 — o dono: "se tiver contato liberado, já encaminhar ao cliente se ele
// quiser") só no pedido que saiu com o entregador da loja e só se ELE liberou no app (a permissão do aviso "chegando").

export type LinhaParaAcompanhar = {
  status?: unknown;
  tipo?: unknown;
  canal?: unknown;
  raw?: unknown;
  criadoEm?: unknown;
  confirmadoEm?: unknown;
  prontoEm?: unknown;
  despachadoEm?: unknown;
  agendamento?: unknown;
  retiradaTipo?: unknown;
  rastreioToken?: unknown;
  ordemParada?: unknown;
};

export type Acompanhar = {
  /** loja = o entregador da loja; plataforma = o do iFood ou da 99 (acompanha pelo app deles); retirada = o cliente busca. */
  quemEntrega: 'loja' | 'plataforma' | 'retirada';
  recebidoAs: string | null;
  aceitoAs: string | null;
  prontoAs: string | null;
  saiuAs: string | null;
  /** "20h35" — só a entrega da loja que já saiu, com o GPS do entregador ao vivo; sem isso, null (não inventar). */
  chegaPorVoltaDe: string | null;
  /** A entrega do cliente na saída do entregador ("a sua é a 2ª de 3") — só com mais de uma parada. */
  parada: { suaEntrega: number; de: number } | null;
  /** O pedido agendado: "28/11 às 20h00". */
  agendadoPara: string | null;
  /** A página de acompanhar do pedido (`/r/…`), quando a entrega é da loja ou é retirada. */
  linkAcompanhar: string | null;
  /** Na entrega da plataforma: onde o cliente acompanha ("pelo app do iFood"). */
  acompanhaPeloApp: string | null;
  /**
   * O entregador da LOJA que levou o pedido, para o cliente que pedir o contato — só se ele ligou "compartilhar contato" no
   * app (sem a permissão, null: o atendente não tem o número e não inventa). Só no pedido que já saiu.
   */
  contatoDoEntregador: { nome: string | null; telefone: string } | null;
  /**
   * O entregador da loja já recebeu no app o aviso de que o cliente perguntou pelo pedido ou quer falar com ele (aberto,
   * ainda sem resposta — mig 391). É o que deixa o atendente dizer "já avisei o entregador" sem inventar.
   */
  entregadorAvisado: boolean;
  /**
   * Até quando a loja prometeu ("20h10"): a entrada do pedido + o tempo de entrega ou de retirada da loja (a mesma conta do
   * aviso automático de atraso, `common/prazo-do-pedido.ts`). Só o pedido do cardápio próprio, sem agendamento, que ainda
   * não está pronto para retirar; sem o tempo da loja, null (não inventar).
   */
  previstoAte: string | null;
  /** Quantos minutos já passou do `previstoAte` (null = não passou, ou não há prazo). */
  atrasadoMin: number | null;
  /**
   * Passou do prometido MAIS a tolerância da loja e o entregador não está com a previsão ao vivo (`chegaPorVoltaDe`): o
   * atendente chama a equipe direto, urgente, sem perguntar (C3 do catálogo).
   */
  chamarAEquipe: boolean;
  /** O aviso automático de atraso (mig 347) já foi ao cliente — o atendente não repete a mesma notícia como novidade. */
  lojaAvisouOAtraso: boolean;
  /**
   * Se o pedido passar do prometido + a tolerância, o Regem avisa o cliente SOZINHO (o aviso automático da mig 347 ligado, na
   * API oficial, e ainda não saiu). Sem isso, o atendente nunca promete "eu aviso se atrasar" (C2 da 4ª rodada, 02/12/2026).
   */
  avisaSozinhoSeAtrasar: boolean;
  /**
   * O aviso "chegando" no WhatsApp (F6 da 10ª rodada, `common/aviso-de-chegada.ts`): só na entrega da LOJA. `jaAvisado`, já
   * saiu; `vaiAvisar`, o entregador saiu com o app ligado e o aviso sai sozinho quando ele estiver chegando (`minutosAntes`:
   * no prédio, N minutos antes); `quandoSair`, ainda não saiu e a loja usa o app; `semAviso`, nada garante — não prometer.
   * null = não se sabe (não prometer).
   */
  avisoDeChegada: AvisoDeChegada | null;
};

const ENCERRADOS = new Set(['entregue', 'concluido', 'cancelado']);

function data(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "20h05" no fuso da operação, ou null. */
export function horaDoPedido(v: unknown): string | null {
  const d = data(v);
  return d ? horaNoFuso(d).replace(':', 'h') : null;
}

function diaEHora(v: unknown): string | null {
  const d = data(v);
  if (!d) return null;
  const dia = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  return `${dia} às ${horaNoFuso(d).replace(':', 'h')}`;
}

/**
 * O acompanhamento de um pedido EM ANDAMENTO (encerrado ou cancelado → null: o texto da situação basta). `chegaPorVoltaDe`
 * vem de fora (a previsão pelo GPS mora no Delivery); `totalDeParadas` = os pedidos da mesma saída do entregador;
 * `contatoDoEntregador` e `entregadorAvisado` vêm já conferidos (a permissão e o aviso aberto moram no banco da nuvem) e só
 * valem no pedido que saiu com o entregador da loja — fora disso, nada, mesmo que alguém mande.
 */
export function acompanharPedido(
  p: LinhaParaAcompanhar,
  extra: {
    basePublica: string;
    chegaPorVoltaDe?: string | null;
    totalDeParadas?: number | null;
    contatoDoEntregador?: { nome: string | null; telefone: string } | null;
    entregadorAvisado?: boolean;
    /** O aviso "chegando" (`avisoDeChegadaDosPedidos`) — só vale na entrega da loja. */
    avisoDeChegada?: AvisoDeChegada | null;
    /** O prazo da loja para este pedido (`prazoParaOAcompanhar`); sem ele, sem previsão nem atraso. */
    prazo?: PrazoDoPedido | null;
    /** O relógio da conta (os testes fixam; o padrão é agora). */
    agora?: Date;
  },
): Acompanhar | null {
  const status = String(p.status ?? '');
  if (!status || ENCERRADOS.has(status)) return null;
  const modo = modoEntrega({ tipo: p.tipo, canal: p.canal, raw: p.raw });
  const quemEntrega: Acompanhar['quemEntrega'] = modo === 'retirada' ? 'retirada' : modo === 'logistica_canal' ? 'plataforma' : 'loja';
  const saiu = status === 'despachado' && quemEntrega !== 'retirada';
  const ordem = Number(p.ordemParada);
  const total = Number(extra.totalDeParadas);
  const token = String(p.rastreioToken ?? '').trim();
  const base = String(extra.basePublica ?? '').replace(/\/+$/, '');
  const canal = String(p.canal ?? '');
  const chegaPorVoltaDe = saiu && quemEntrega === 'loja' ? (extra.chegaPorVoltaDe ?? null) : null;
  const prazo = prazoDoAcompanhar(p, status, quemEntrega, extra.prazo ?? null, extra.agora ?? new Date());
  return {
    quemEntrega,
    recebidoAs: horaDoPedido(p.criadoEm),
    aceitoAs: horaDoPedido(p.confirmadoEm),
    prontoAs: horaDoPedido(p.prontoEm),
    saiuAs: saiu ? horaDoPedido(p.despachadoEm) : null,
    chegaPorVoltaDe,
    parada:
      saiu && quemEntrega === 'loja' && Number.isInteger(ordem) && ordem >= 1 && Number.isInteger(total) && total > 1 && ordem <= total
        ? { suaEntrega: ordem, de: total }
        : null,
    agendadoPara: String(p.retiradaTipo ?? '') === 'agendado' ? diaEHora(p.agendamento) : null,
    linkAcompanhar: quemEntrega !== 'plataforma' && token && /^https:\/\//i.test(base) ? `${base}/r/${encodeURIComponent(token)}` : null,
    acompanhaPeloApp: quemEntrega === 'plataforma' ? (canal === 'ifood' ? 'pelo app do iFood' : canal === '99food' ? 'pelo app da 99' : 'pelo app da plataforma') : null,
    contatoDoEntregador: saiu && quemEntrega === 'loja' && extra.contatoDoEntregador?.telefone ? extra.contatoDoEntregador : null,
    entregadorAvisado: saiu && quemEntrega === 'loja' && extra.entregadorAvisado === true,
    previstoAte: prazo.previstoAte,
    atrasadoMin: prazo.atrasadoMin,
    // Com a previsão ao vivo do entregador, a notícia é a chegada — a equipe não tem o que fazer além dele (o cliente que
    // pedir uma pessoa ou estiver chateado segue as regras de sempre).
    chamarAEquipe: prazo.passouDaTolerancia && !chegaPorVoltaDe,
    lojaAvisouOAtraso: prazo.lojaAvisouOAtraso,
    avisaSozinhoSeAtrasar: prazo.avisaSozinhoSeAtrasar,
    // O "chegando" é do entregador da loja: a plataforma avisa pelo app dela; na retirada não há entregador. Um aviso que diz
    // "já saiu"/"vai avisar" num pedido que ainda não saiu (ou o contrário) não vale — confere com a situação de agora.
    avisoDeChegada: avisoDoAcompanhar(extra.avisoDeChegada ?? null, quemEntrega, saiu),
  };
}

function avisoDoAcompanhar(a: AvisoDeChegada | null, quemEntrega: Acompanhar['quemEntrega'], saiu: boolean): AvisoDeChegada | null {
  if (!a || quemEntrega !== 'loja') return null;
  const deQuemSaiu = a.situacao === 'jaAvisado' || a.situacao === 'vaiAvisar';
  if (a.situacao === 'semAviso') return { situacao: 'semAviso', minutosAntes: null };
  return deQuemSaiu === saiu ? a : null;
}

/**
 * O prazo e o atraso de um pedido em andamento (C3). Pronto para retirar não está atrasado (falta o cliente buscar — como o
 * aviso automático, que só conta a retirada `confirmado`); a entrega da plataforma tem o prazo do app dela.
 */
function prazoDoAcompanhar(
  p: LinhaParaAcompanhar,
  status: string,
  quemEntrega: Acompanhar['quemEntrega'],
  prazo: PrazoDoPedido | null,
  agora: Date,
): { previstoAte: string | null; atrasadoMin: number | null; passouDaTolerancia: boolean; lojaAvisouOAtraso: boolean; avisaSozinhoSeAtrasar: boolean } {
  const nada = { previstoAte: null, atrasadoMin: null, passouDaTolerancia: false, lojaAvisouOAtraso: false, avisaSozinhoSeAtrasar: false };
  const entrou = data(p.criadoEm);
  if (!prazo || !entrou || !(prazo.prometidoMin > 0) || quemEntrega === 'plataforma') return nada;
  if (String(p.retiradaTipo ?? '') === 'agendado' || data(p.agendamento)) return nada;
  if (quemEntrega === 'retirada' && status === 'pronto') return nada;
  const previsto = new Date(entrou.getTime() + prazo.prometidoMin * 60_000);
  const passouMs = agora.getTime() - previsto.getTime();
  const atrasadoMin = passouMs >= 60_000 ? Math.floor(passouMs / 60_000) : null;
  return {
    previstoAte: horaDoPedido(previsto),
    atrasadoMin,
    // A mesma régua do aviso automático: entrada + prometido + tolerância < agora.
    passouDaTolerancia: passouMs > Math.max(0, prazo.toleranciaMin) * 60_000,
    lojaAvisouOAtraso: prazo.lojaAvisouOAtraso,
    // Já avisou: não sai outro (o aviso é uma vez só por pedido).
    avisaSozinhoSeAtrasar: prazo.avisaSozinhoSeAtrasar && !prazo.lojaAvisouOAtraso,
  };
}

/** A base pública do app (a página `/r/…`) — a mesma do Delivery e do rastreio. */
export function basePublicaDoApp(): string {
  return (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
}
