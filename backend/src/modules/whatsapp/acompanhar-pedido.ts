/* eslint-disable @typescript-eslint/no-explicit-any */
import { horaNoFuso } from '../../common/data';
import type { PrazoDoPedido } from '../../common/prazo-do-pedido';
import { modoEntrega, type ModoEntrega } from '../entregador/modo-entrega';
import type { AvisoDeChegada } from '../../common/aviso-de-chegada';
import { canalAvisaPeloWhatsapp } from '../../common/grupo-do-canal';
import type { VoltaDoPedido } from '../entregador-de-fora/corrida-do-pedido.leitura';

// "CADÊ MEU PEDIDO?" COM A PREVISÃO REAL (item 1 do plano das leituras do Mister para o atendente — aprovado pelo dono em
// 26/11/2026). A rota dos pedidos do robô dava só o texto da situação ("saiu para entrega"), e a descrição da ferramenta no
// n8n prometia "a estimativa", que não vinha (a IA era convidada a inventar). Agora cada pedido em andamento leva o
// `acompanhar`: quem entrega, as horas (recebido, aceito, pronto, saiu), a previsão de chegada pela posição AO VIVO do
// entregador (a mesma conta da página de rastreio e do aviso "saiu"), o horário do agendado e o link da página de acompanhar.
// Só o que o cliente vê na página de rastreio — nunca a posição nem a fila da cozinha. O TELEFONE do entregador (Q6,
// 30/11/2026 — o dono: "se tiver contato liberado, já encaminhar ao cliente se ele quiser") só no pedido que saiu com o
// entregador da loja e só se ELE liberou no app (a permissão do aviso "chegando").
// A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `delivery/vez-do-cliente.ts`): o pedido que saiu junto com outros e ainda não
// é o próximo leva `esperaAVez` — sem a previsão e sem o contato do entregador, e NUNCA as paradas ("a sua é a 2ª de 3" saiu:
// o cliente não fica sabendo de outras entregas antes da dele). Quando o entregador vier até ele, o aviso chega no WhatsApp — se o
// app do entregador estiver ligado (`avisaNaVez`, ERR-1950): é ele, no app, quem faz o aviso sair.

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
  /** O código que o entregador da loja pede na porta: só diz SE o pedido tem um; o valor nunca sai daqui. */
  codigoEntrega?: unknown;
};

export type Acompanhar = {
  /** loja = o entregador da loja; plataforma = o do iFood ou da 99 (acompanha pelo app deles); retirada = o cliente busca. */
  quemEntrega: 'loja' | 'plataforma' | 'retirada';
  recebidoAs: string | null;
  aceitoAs: string | null;
  prontoAs: string | null;
  saiuAs: string | null;
  /**
   * "20h35" — só a entrega da loja que já saiu, com o GPS do entregador ao vivo e já na vez do cliente; sem isso, null (não
   * inventar).
   */
  chegaPorVoltaDe: string | null;
  /**
   * O pedido saiu com o entregador da loja, mas ele tem outra entrega antes desta (`vez-do-cliente.ts`): ainda não está vindo até
   * este cliente. Sem previsão e sem o contato. Nunca dizer quantas entregas há antes nem que há outras.
   */
  esperaAVez: boolean;
  /**
   * Esperando a vez com o app do entregador ligado agora: o aviso "o entregador está indo até você" chega sozinho no WhatsApp quando
   * for a vez, e a página de acompanhar passa a mostrá-lo. false = nada garante o aviso nem o mapa (o entregador sem o app, ou não se
   * sabe) — não prometer (ERR-1950).
   */
  avisaNaVez: boolean;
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
   * Até quando o pedido foi prometido ("20h10" — `common/prazo-do-pedido.ts`): no cardápio próprio, a entrada + o tempo de
   * entrega ou de retirada da loja (a mesma conta do aviso automático de atraso); no iFood, na 99 e no Anota Aí, a hora que o
   * app prometeu ao cliente (F2 do tempo estimado, 06/12/2026). Sem agendamento, não pronto para retirar e não na entrega
   * pelo entregador da plataforma (o app dela mostra a previsão ao vivo); sem a promessa, null (não inventar).
   */
  previstoAte: string | null;
  /** Quantos minutos já passou do `previstoAte` (null = não passou, ou não há prazo). */
  atrasadoMin: number | null;
  /**
   * Só no pedido atrasado: o que dizer da hora do `previstoAte`, que já venceu (ERR-2145). O campo sozinho lê como hora que ainda vale, e
   * só a instrução não segurou: na C17 de 31/12, 5 minutos depois das 16h27, o atendente disse "com previsão até as 16h27".
   */
  aHoraJaPassou: string | null;
  /**
   * O motivo provável do atraso, decidido pelo SERVIDOR (nunca pela IA) e só no pedido atrasado (`atrasadoMin`):
   * `cozinhaCheia` = a cozinha está com muitos pedidos agora ou estava quando o pedido entrou (a rotina do tempo estimado,
   * mig 560, contra o ponto de virada aprendido da loja); `chuva` = está chovendo AGORA, confirmado com a fonte e a hora (o
   * botão "Está chovendo" do painel ou a estação — F2b, mig 561). Pedido que já saiu com chuva: `chuva` (a pista molhada é o que
   * segura a entrega); na cozinha: `cozinhaCheia` quando há, senão `chuva`. null = sem motivo conhecido — o atendente só pede
   * desculpas (a chuva "não sei" nunca vira motivo). Uma palavra só, sem sublinhado, como os outros valores (`quemEntrega`):
   * nas instruções, palavra com sublinhado é nome de ferramenta.
   */
  motivoDoAtraso: 'cozinhaCheia' | 'chuva' | null;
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
  /**
   * O Regem avisa o cliente SOZINHO, nesta conversa, na próxima mudança do pedido — pronto para retirar, ou saiu para a entrega? Só o
   * do canal do Regem (`canalAvisaPeloWhatsapp`): o de outro aplicativo não recebe nada por aqui, e o do Anota AI, só a retirada da
   * loja que ligou o aviso de "pronto" (`prontoAvisado`, mig 652). ERR-2055 (a noite
   * de 26/12/2026): sem o campo, o atendente prometeu "quando estiver pronto, você recebe o aviso aqui" a quem pediu pelo Anota AI,
   * e disse "não consigo te mandar um aviso" a quem ia receber. null = esse aviso já passou, ou a entrega é da plataforma.
   */
  avisaAqui: boolean | null;
  /**
   * O entregador pede um código na porta? (ERR-2111 — a rodada da .f103, 30/12/2026: sem o campo, o atendente disse "não existe código
   * de entrega" num pedido que tinha um.) `naPagina`, o do Regem: o cliente o vê na página do pedido (`linkAcompanhar`);
   * `noAppDoPedido`, a entrega da loja num pedido do iFood ou da 99: ele aparece no app deles; `semCodigo`, este pedido não tem.
   * null = não se sabe (não afirmar nem negar). Nunca o número: quem o mostra é a página e o aviso do pedido.
   */
  codigoNaEntrega: 'naPagina' | 'noAppDoPedido' | 'semCodigo' | null;
  /**
   * Só no pedido que o entregador de fora não conseguiu entregar (mig 656): o que aconteceu e o que dizer. Aí nada do caminho vale (a
   * hora, o aviso "chegando", o código), e é a equipe quem combina a nova entrega. Ausente em todos os outros.
   */
  naoFoiEntregue?: string;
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
 * vem de fora (a previsão pelo GPS mora no Delivery); `esperaAVez` = há outra entrega do mesmo entregador antes desta, ainda na
 * rua (`pedidosForaDaVez`); `contatoDoEntregador` e `entregadorAvisado` vêm já conferidos (a permissão e o aviso aberto moram no
 * banco da nuvem) e só valem no pedido que saiu com o entregador da loja — fora disso, nada, mesmo que alguém mande.
 */
export function acompanharPedido(
  p: LinhaParaAcompanhar,
  extra: {
    basePublica: string;
    chegaPorVoltaDe?: string | null;
    esperaAVez?: boolean;
    contatoDoEntregador?: { nome: string | null; telefone: string } | null;
    entregadorAvisado?: boolean;
    /** O app do entregador da loja está ligado agora (`entregadorParaOAcompanhar`) — só vale para quem espera a vez. */
    appLigado?: boolean;
    /** O aviso "chegando" (`avisoDeChegadaDosPedidos`) — só vale na entrega da loja. */
    avisoDeChegada?: AvisoDeChegada | null;
    /** O prazo da loja para este pedido (`prazoParaOAcompanhar`); sem ele, sem previsão nem atraso. */
    prazo?: PrazoDoPedido | null;
    /** A retirada de outro canal que o Regem avisa quando fica pronta (`prontoAvisadoPeloRegem`, mig 652). */
    prontoAvisado?: boolean;
    /** O entregador de fora não conseguiu entregar (`pedidosQueVoltaram`) — só vale na entrega da loja que já saiu. */
    volta?: VoltaDoPedido | null;
    /** O relógio da conta (os testes fixam; o padrão é agora). */
    agora?: Date;
  },
): Acompanhar | null {
  const status = String(p.status ?? '');
  if (!status || ENCERRADOS.has(status)) return null;
  const modo = modoEntrega({ tipo: p.tipo, canal: p.canal, raw: p.raw });
  const quemEntrega: Acompanhar['quemEntrega'] = modo === 'retirada' ? 'retirada' : modo === 'logistica_canal' ? 'plataforma' : 'loja';
  const saiu = status === 'despachado' && quemEntrega !== 'retirada';
  const token = String(p.rastreioToken ?? '').trim();
  const base = String(extra.basePublica ?? '').replace(/\/+$/, '');
  const canal = String(p.canal ?? '');
  // A vez do cliente: só a entrega da loja que saiu; com outra entrega antes, nada do entregador (previsão, contato) — mesmo que
  // alguém mande.
  const volta = saiu && quemEntrega === 'loja' ? (extra.volta ?? null) : null;
  const esperaAVez = saiu && quemEntrega === 'loja' && !volta && extra.esperaAVez === true;
  const chegaPorVoltaDe = saiu && quemEntrega === 'loja' && !esperaAVez && !volta ? (extra.chegaPorVoltaDe ?? null) : null;
  const prazo = prazoDoAcompanhar(p, status, quemEntrega, extra.prazo ?? null, extra.agora ?? new Date());
  const linkAcompanhar = quemEntrega !== 'plataforma' && token && /^https:\/\//i.test(base) ? `${base}/r/${encodeURIComponent(token)}` : null;
  return {
    quemEntrega,
    recebidoAs: horaDoPedido(p.criadoEm),
    aceitoAs: horaDoPedido(p.confirmadoEm),
    prontoAs: horaDoPedido(p.prontoEm),
    saiuAs: saiu ? horaDoPedido(p.despachadoEm) : null,
    chegaPorVoltaDe,
    esperaAVez,
    avisaNaVez: esperaAVez && extra.appLigado === true,
    agendadoPara: String(p.retiradaTipo ?? '') === 'agendado' ? diaEHora(p.agendamento) : null,
    linkAcompanhar,
    acompanhaPeloApp: quemEntrega === 'plataforma' ? (canal === 'ifood' ? 'pelo app do iFood' : canal === '99food' ? 'pelo app da 99' : 'pelo app da plataforma') : null,
    contatoDoEntregador:
      saiu && quemEntrega === 'loja' && !esperaAVez && extra.contatoDoEntregador?.telefone ? extra.contatoDoEntregador : null,
    entregadorAvisado: saiu && quemEntrega === 'loja' && extra.entregadorAvisado === true,
    previstoAte: prazo.previstoAte,
    atrasadoMin: prazo.atrasadoMin,
    aHoraJaPassou:
      prazo.atrasadoMin == null || !prazo.previstoAte
        ? null
        : `${prazo.previstoAte} JÁ PASSOU: diga "a previsão era até ${prazo.previstoAte}", nunca "a previsão é até" nem "com previsão até". ${
            chegaPorVoltaDe ? `A hora que vale agora é a do chegaPorVoltaDe (${chegaPorVoltaDe}).` : 'Não há uma hora nova.'
          }`,
    motivoDoAtraso: prazo.motivoDoAtraso,
    // Com a previsão ao vivo do entregador, a notícia é a chegada — a equipe não tem o que fazer além dele (o cliente que
    // pedir uma pessoa ou estiver chateado segue as regras de sempre).
    chamarAEquipe: !!volta || (prazo.passouDaTolerancia && !chegaPorVoltaDe),
    lojaAvisouOAtraso: prazo.lojaAvisouOAtraso,
    avisaSozinhoSeAtrasar: prazo.avisaSozinhoSeAtrasar,
    // O "chegando" é do entregador da loja: a plataforma avisa pelo app dela; na retirada não há entregador. Um aviso que diz
    // "já saiu"/"vai avisar" num pedido que ainda não saiu (ou o contrário) não vale — confere com a situação de agora.
    avisoDeChegada: volta ? null : avisoDoAcompanhar(extra.avisoDeChegada ?? null, quemEntrega, saiu),
    avisaAqui:
      !canal || quemEntrega === 'plataforma' || status === 'despachado' || (status === 'pronto' && quemEntrega === 'retirada')
        ? null
        : canalAvisaPeloWhatsapp(canal) || (quemEntrega === 'retirada' && extra.prontoAvisado === true),
    codigoNaEntrega: volta ? null : codigoDoAcompanhar(p, modo, !!linkAcompanhar),
    ...(volta ? { naoFoiEntregue: oQueDizerDaVolta(volta) } : {}),
  };
}

/** O que a IA recebe do pedido que voltou: o que aconteceu, o que dizer e o que não vale mais. */
function oQueDizerDaVolta(v: VoltaDoPedido): string {
  const onde = v.naLoja ? `e o pedido voltou para a loja às ${horaDoPedido(v.em)}` : 'e está trazendo o pedido de volta para a loja';
  return `O entregador não conseguiu entregar ${onde}. Peça desculpas, conte isso e chame a equipe da loja, que combina a nova entrega. O pedido não está a caminho e não há hora de chegada.`;
}

/** A situação em poucas palavras: o pedido que voltou não está "a caminho" nem "saiu para entrega". */
export const situacaoComAVolta = (a: Pick<Acompanhar, 'naoFoiEntregue'> | null | undefined, situacao: string): string =>
  a?.naoFoiEntregue ? 'não foi entregue: a equipe combina a nova entrega' : situacao;

/** A mesma régua do `pedeCodigoNaEntrega` (`delivery/codigo-na-conclusao.ts`), com "não li a coluna" separado de "não tem" (V37). */
function codigoDoAcompanhar(p: LinhaParaAcompanhar, modo: ModoEntrega, temPagina: boolean): Acompanhar['codigoNaEntrega'] {
  if (modo === 'propria_canal') return 'noAppDoPedido';
  if (modo !== 'propria_loja' || p.codigoEntrega === undefined) return null;
  if (!String(p.codigoEntrega ?? '').trim()) return 'semCodigo';
  return temPagina ? 'naPagina' : null;
}

function avisoDoAcompanhar(a: AvisoDeChegada | null, quemEntrega: Acompanhar['quemEntrega'], saiu: boolean): AvisoDeChegada | null {
  if (!a || quemEntrega !== 'loja') return null;
  const deQuemSaiu = a.situacao === 'jaAvisado' || a.situacao === 'vaiAvisar';
  if (a.situacao === 'semAviso') return { situacao: 'semAviso', minutosAntes: null };
  return deQuemSaiu === saiu ? a : null;
}

/**
 * O motivo do pedido atrasado (F2a e F2b): saiu com chuva → `chuva` (a pista molhada segura a entrega, a cozinha já fez a parte
 * dela); na cozinha → `cozinhaCheia` quando há, senão `chuva`; saiu sem chuva → `cozinhaCheia` se a cozinha estava cheia (o
 * pedido saiu tarde por isso). Sem nenhum dos dois, null.
 */
export function motivoDoAtraso(prazo: Pick<PrazoDoPedido, 'cozinhaCheia' | 'chovendo'>, saiu: boolean): Acompanhar['motivoDoAtraso'] {
  if (saiu && prazo.chovendo === true) return 'chuva';
  if (prazo.cozinhaCheia === true) return 'cozinhaCheia';
  if (prazo.chovendo === true) return 'chuva';
  return null;
}

type PrazoNoAcompanhar = Pick<
  Acompanhar,
  'previstoAte' | 'atrasadoMin' | 'motivoDoAtraso' | 'lojaAvisouOAtraso' | 'avisaSozinhoSeAtrasar'
> & { passouDaTolerancia: boolean };

/**
 * O prazo e o atraso de um pedido em andamento (C3). Pronto para retirar não está atrasado (falta o cliente buscar — como o
 * aviso automático, que só conta a retirada `confirmado`); a entrega pelo entregador da plataforma tem a previsão ao vivo
 * no app dela (a promessa da entrada, ali, só confundiria).
 */
function prazoDoAcompanhar(
  p: LinhaParaAcompanhar,
  status: string,
  quemEntrega: Acompanhar['quemEntrega'],
  prazo: PrazoDoPedido | null,
  agora: Date,
): PrazoNoAcompanhar {
  const nada: PrazoNoAcompanhar = {
    previstoAte: null,
    atrasadoMin: null,
    motivoDoAtraso: null,
    passouDaTolerancia: false,
    lojaAvisouOAtraso: false,
    avisaSozinhoSeAtrasar: false,
  };
  const entrou = data(p.criadoEm);
  if (!prazo || !entrou || !(prazo.prometidoMin > 0) || quemEntrega === 'plataforma') return nada;
  if (String(p.retiradaTipo ?? '') === 'agendado' || data(p.agendamento)) return nada;
  if (quemEntrega === 'retirada' && status === 'pronto') return nada;
  // A hora prometida (a do app, no iFood, na 99 e no Anota Aí); sem ela, a entrada + o tempo da loja.
  const previsto = data(prazo.prometidoAte) ?? new Date(entrou.getTime() + prazo.prometidoMin * 60_000);
  const passouMs = agora.getTime() - previsto.getTime();
  const atrasadoMin = passouMs >= 60_000 ? Math.floor(passouMs / 60_000) : null;
  return {
    previstoAte: horaDoPedido(previsto),
    atrasadoMin,
    // Só no pedido atrasado: no prazo, não há o que explicar (e "a cozinha está cheia" viraria desculpa antes da hora).
    motivoDoAtraso: atrasadoMin != null ? motivoDoAtraso(prazo, status === 'despachado' && quemEntrega !== 'retirada') : null,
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
