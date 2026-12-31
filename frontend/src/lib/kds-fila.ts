// KDS — regras PURAS da fila (sem React, sem navegador): cor do tempo, etapas, soma por item e a
// decisão do teclado. A tela (`app/kds/page.tsx`) e os cartões (`components/kds/*`) só desenham o
// que sai daqui. Conferido por `scripts/check-kds.mjs` (npm run check:kds).

import { dataHoraNaLoja, hojeNaLoja } from './hoje-na-loja';
import { ehPausaDoPagamento } from './pausa-do-pagamento';
import { rotuloSenha, senhaCasa } from './senha';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ── Cor: a ÚNICA cor da tela é o status do tempo (decisão do dono, 02/10/2026) ──────────────
// Verde, amarelo e vermelho; cancelado é cinza (o vermelho fica só para atraso). Cada cor já
// vem com o texto que se lê em cima dela (contraste AA medido no protótipo). Nas cores do Regem (dono, 21/10/2026):
// verde do Regem 5,13:1 (era #08853A, 4,74), amarelo com tinta navy 10,2:1 (era #FFD60A com #111111, 13,4), vermelho
// 4,83:1 (era #E60000, 4,81) — o check:kds confere ≥ 4,5 em todas.
export type FaixaTempo = 'ok' | 'atencao' | 'atrasado';
export type CorStatus = { fundo: string; texto: string };
export const COR_STATUS: Record<FaixaTempo | 'cancelado', CorStatus> = {
  ok: { fundo: '#0E7C66', texto: '#FFFFFF' },
  atencao: { fundo: '#F5C842', texto: '#0F2230' },
  atrasado: { fundo: '#D92D20', texto: '#FFFFFF' },
  cancelado: { fundo: '#5F6B76', texto: '#FFFFFF' },
};

export type LimitesTempo = { verdeAteMin: number; amareloAteMin: number };

export function minutosDesde(criadoEm: string | number | Date, agoraMs: number): number {
  return Math.max(0, Math.floor((agoraMs - new Date(criadoEm).getTime()) / 60000));
}

// Limiares do gerente (Configurações do KDS): até X verde, até Y amarelo, depois vermelho.
export function faixaTempo(min: number, limites: LimitesTempo): FaixaTempo {
  if (min <= limites.verdeAteMin) return 'ok';
  if (min <= limites.amareloAteMin) return 'atencao';
  return 'atrasado';
}

export function corDoPedido(p: any, min: number, limites: LimitesTempo): CorStatus {
  return p?.status === 'cancelado' ? COR_STATUS.cancelado : COR_STATUS[faixaTempo(min, limites)];
}

// Atrasado = passou do tempo de preparo do próprio pedido OU já entrou no vermelho. Cancelado nunca.
export function estaAtrasado(p: any, min: number, limites: LimitesTempo): boolean {
  if (p?.status === 'cancelado') return false;
  const preparo = Number(p?.tempoPreparoMin);
  if (preparo > 0 && min > preparo) return true;
  return faixaTempo(min, limites) === 'atrasado';
}

// ── Encomenda (auditoria do KDS, 11/11/2026, O10; decisão do dono: visível desde o aceite) ────────────────────────────
// O pedido marcado para depois (encomenda, agendado do canal: `encomendaPara`, que o servidor manda) entra na tela no
// aceite, mas o tempo dele só começa PREPARO_DA_ENCOMENDA_MIN antes do horário. Antes disso o cartão é neutro, diz
// "começa 21:00" e não entra em "Atrasados" — antes ele chegava dias antes já "atrasado", sem o horário.
export const PREPARO_DA_ENCOMENDA_MIN = 30;

/** Quando o tempo do cartão começa a contar (ms): o começo do preparo da encomenda, ou a entrada do cartão. */
export function inicioDoTempo(p: any): number {
  const criado = new Date(p?.criadoEm).getTime();
  const para = p?.encomendaPara ? new Date(p.encomendaPara).getTime() : NaN;
  if (!Number.isFinite(para)) return criado;
  // Pedido AGENDADO (mig 455, G3): o servidor manda o começo do preparo — o tempo de entrega (ou de retirada) da loja
  // antes do horário. A encomenda segue com os 30 min fixos.
  const comeca = p?.encomendaComeca ? new Date(p.encomendaComeca).getTime() : NaN;
  // O pedido feito em cima da hora (às 20:10 para as 20:30) conta da entrada, não de antes dela.
  return Math.max(criado, Number.isFinite(comeca) ? comeca : para - PREPARO_DA_ENCOMENDA_MIN * 60000);
}

/** A encomenda ainda não chegou na hora de começar: cartão neutro, fora de "Atrasados" e do que falta produzir. */
export function encomendaAguarda(p: any, agoraMs: number): boolean {
  if (!p?.encomendaPara || p?.status === 'cancelado') return false;
  return agoraMs < inicioDoTempo(p);
}

/** Os minutos que o cartão mostra (e que decidem a cor): desde a entrada, ou desde o começo do preparo da encomenda. */
export function minutosDoCartao(p: any, agoraMs: number): number {
  return Math.max(0, Math.floor((agoraMs - inicioDoTempo(p)) / 60000));
}

/** Atrasado agora, pelo tempo do cartão: a encomenda que ainda aguarda tem 0 min e nunca está. */
export function atrasadoAgora(p: any, agoraMs: number, limites: LimitesTempo): boolean {
  return estaAtrasado(p, minutosDoCartao(p, agoraMs), limites);
}

// ── Rodapé de avisos ─────────────────────────────────────────────────────────────────────────
// O de maior prioridade aparece; empate = o mais recente. Prioridade desconhecida vale como ALTA: antes o rank ficava
// indefinido, a conta dava NaN e a "Compra recebida" ('baixa') passava na frente do "❌ CANCELADO" (auditoria do KDS,
// 11/11/2026). O servidor também normaliza (`prioridadeDoKds`).
const RANK_ALERTA: Record<string, number> = { danger: 3, alta: 2, info: 1, ok: 0 };
export const rankDoAlerta = (p: unknown): number => RANK_ALERTA[String(p)] ?? RANK_ALERTA.alta;
/** O texto do aviso: título e, quando há, o detalhe. */
export const textoDoAlerta = (a: { titulo?: string | null; detalhe?: string | null }): string =>
  `${a.titulo ?? ''}${a.detalhe ? ` — ${a.detalhe}` : ''}`;

// A versão 2 (aprovada pelo dono em 11/11/2026): o aviso fica PARADO; a prioridade se lê pelo ícone e pela palavra, na cor
// da prioridade sobre o claro — nunca por um fundo pintado. Desconhecida = atenção (a mesma regra do rank).
export type PrioridadeKds = 'danger' | 'alta' | 'info' | 'ok';
export const prioridadeDoRodape = (p: unknown): PrioridadeKds =>
  p === 'danger' || p === 'alta' || p === 'info' || p === 'ok' ? p : 'alta';
const ROTULO_PRIORIDADE: Record<PrioridadeKds, string> = { danger: '⚠ Urgente', alta: '▲ Atenção', info: '● Aviso', ok: '✓ Positivo' };
export const rotuloDaPrioridade = (p: unknown): string => ROTULO_PRIORIDADE[prioridadeDoRodape(p)];

/**
 * O pedido de medir um equipamento da cozinha (mig 622) espera atrás de todos: ele fica no rodapé até alguém anotar, e na
 * frente prenderia por horas os que saem sozinhos.
 */
const esperaAtras = (a: { ref?: unknown }): boolean => typeof a.ref === 'string' && a.ref.startsWith('medir:aparelho:');

/** Os avisos na ordem do rodapé e da lista "N avisos": o mais urgente primeiro; empate, o mais recente. */
export function ordenarAlertas<T extends { prioridade: unknown; em: string; ref?: unknown }>(as: T[]): T[] {
  return [...as].sort(
    (a, b) =>
      Number(esperaAtras(a)) - Number(esperaAtras(b)) ||
      rankDoAlerta(b.prioridade) - rankDoAlerta(a.prioridade) ||
      new Date(b.em).getTime() - new Date(a.em).getTime(),
  );
}

export function escolherAlertaDoRodape<T extends { prioridade: unknown; em: string; ref?: unknown }>(as: T[]): T | null {
  return as.length ? ordenarAlertas(as)[0] : null;
}

/**
 * Um segundo do rodapé. Só o aviso MOSTRADO conta o tempo (o urgente que entra por cima "congela" o outro, que volta a
 * contar de onde parou); o que FICA até o "Ciente" (cancelado, alterado, urgente do Farol) não conta e não sai sozinho —
 * enquanto ele está na faixa, nenhum outro anda. Antes, sem "Ciente", um urgente de 1 h ocupava o rodapé por 1 h (A7).
 * `naTela`: o aviso que a tela esconde (o pedido de medida já respondido nela, esperando a conexão) não está na faixa.
 */
export function passarUmSegundo<T extends { prioridade: unknown; em: string; restanteSeg: number; fica?: boolean; ref?: unknown }>(
  as: T[],
  naTela: (a: T) => boolean = () => true,
): T[] {
  const mostrado = escolherAlertaDoRodape(as.filter(naTela));
  if (!mostrado || mostrado.fica) return as;
  return as
    .map((a) => (a === mostrado ? { ...a, restanteSeg: a.restanteSeg - 1 } : a))
    .filter((a) => a.fica || a.restanteSeg > 0);
}

/**
 * O aviso curto depois de cada toque (L13): "Senha B-12 → Em preparo", "Senha B-12 → Montagem" (passou para outro KDS),
 * "Senha B-12 entregue". Pela RESPOSTA do servidor (o que ele fez), não pelo que a tela supunha.
 */
export function textoDoToque(
  ident: string,
  resposta: { status?: string | null; passouPara?: string | null } | null | undefined,
  nomeDoKds: (id: string) => string | null | undefined,
): string {
  if (resposta?.passouPara) return `${ident} → ${nomeDoKds(resposta.passouPara) ?? 'próximo KDS'}`;
  if (resposta?.status === 'entregue') return `${ident} entregue`;
  if (resposta?.status) return `${ident} → ${rotuloEtapa(resposta.status)}`;
  return `${ident} avançou`;
}

// ── Os avisos que cada KDS recebe (onda 2, A13; mig 408) ─────────────────────────────────────────
// A MESMA regra do servidor (`backend/src/common/avisos-do-kds.ts` — o check:kds compara as duas): cada tela liga e desliga
// os tipos; cancelado e alterado não desligam. Decisão do dono (a recomendada): os de gestão nascem desligados nas telas
// de preparo e ligados no despacho; o "cliente chegou" é do despacho e do balcão. Loja com um KDS só: só sem os de gestão.
export const TIPOS_DE_AVISO = ['loja', 'farol', 'pausa', 'estoque', 'chegou', 'gestao', 'medida'] as const;
export type TipoDeAviso = (typeof TIPOS_DE_AVISO)[number];
export type AvisosDoKds = Record<TipoDeAviso, boolean>;

export function avisosPadrao(escopo: string | null | undefined): AvisosDoKds {
  const tudo: AvisosDoKds = { loja: true, farol: true, pausa: true, estoque: true, chegou: true, gestao: true, medida: true };
  if (escopo == null || escopo === '') return { ...tudo, gestao: false };
  if (escopo === 'producao') return { ...tudo, gestao: false, chegou: false };
  return tudo;
}

export function avisosDoKds(escopo: string | null | undefined, salvo: unknown): AvisosDoKds {
  const r = avisosPadrao(escopo);
  if (salvo && typeof salvo === 'object' && !Array.isArray(salvo)) {
    for (const t of TIPOS_DE_AVISO) {
      const v = (salvo as Record<string, unknown>)[t];
      if (v === true || v === false) r[t] = v;
    }
  }
  return r;
}

/** Esta tela recebe o aviso? Cancelado e alterado sempre; tipo desconhecido (servidor mais novo) vale como alerta da loja. */
export function recebeAviso(avisos: AvisosDoKds, tipo: unknown): boolean {
  if (tipo === 'cancelado' || tipo === 'alterado') return true;
  const t = (TIPOS_DE_AVISO as readonly string[]).includes(tipo as string) ? (tipo as TipoDeAviso) : 'loja';
  return avisos[t] !== false;
}

/** Os tipos guardados que esta tela recebe (o pedido dos pendentes filtra por eles antes do limite — KDS-R2-07). */
export function tiposQueRecebe(avisos: AvisosDoKds): TipoDeAviso[] {
  return TIPOS_DE_AVISO.filter((t) => recebeAviso(avisos, t));
}

/**
 * O KDS desta tela: o escolhido em "Este KDS" (pessoa logada) ou, no KDS físico pelo token do aparelho, o do cadastro
 * do aparelho (KDS-R1-11 — antes o aparelho não sabia qual KDS era e todo alerta valia "para esta tela").
 */
export function kdsDestaTela(escolhido: string | null | undefined, doAparelho: string | null | undefined): string | null {
  return escolhido || doAparelho || null;
}

/**
 * O alerta cadastrado é para ESTA tela? (mig 409, A9: "a Fritadeira recebe só o da troca do óleo".) Sem lista de KDS =
 * todos da loja; o aparelho que não escolheu qual KDS é (loja de um KDS só) recebe todos.
 */
export function alertaParaEstaTela(a: { kds?: unknown }, kdsSel: string | null | undefined): boolean {
  if (!Array.isArray(a?.kds) || !a.kds.length || !kdsSel) return true;
  return a.kds.includes(kdsSel);
}

/**
 * O alerta que chega AO VIVO: mostrar, ignorar (é de outro KDS) ou ESPERAR (auditoria do KDS, rodada 3, KDS-R1-11). O KDS
 * físico (só o token do aparelho) só sabe qual KDS é quando a 1ª leitura da fila volta; o alerta só da Fritadeira que chegava
 * ANTES disso tocava na Chapa (sem saber qual KDS é, "vale para esta tela"). Agora o alerta DIRECIONADO (com lista de KDS)
 * espera a identificação; o geral (sem lista) aparece na hora. Depois da 1ª leitura, a regra de sempre (`alertaParaEstaTela`).
 */
export function destinoDoAlertaAoVivo(
  a: { kds?: unknown },
  kdsSel: string | null | undefined,
  aguardandoIdentificacao: boolean,
): 'mostrar' | 'ignorar' | 'esperar' {
  const direcionado = Array.isArray(a?.kds) && a.kds.length > 0;
  if (direcionado && !kdsSel && aguardandoIdentificacao) return 'esperar';
  return alertaParaEstaTela(a, kdsSel) ? 'mostrar' : 'ignorar';
}

/**
 * Os tipos de aviso que o KDS FÍSICO (token do aparelho) recebe — vêm na fila dele (`aparelho.avisos`; auditoria do KDS,
 * rodada 1 de 03/12/2026, KDS-R1-49). O aparelho não lê a lista das telas: antes ficava com o padrão da loja de um KDS só e,
 * numa estação de preparo com "Gestão" ligado e "Farol" desligado, mostrava e tocava o do Farol e descartava o de Gestão.
 * Só vale o mapa inteiro, com verdadeiro/falso em cada tipo; servidor antigo (sem o campo, ou fora do formato) → null (a tela
 * fica com o padrão, como antes). A exceção é o tipo que nasceu depois (as medidas da cozinha, mig 622): o servidor de antes não o
 * manda, e a falta dele não pode apagar os outros. Vale o padrão dele.
 */
export function avisosDaFilaDoAparelho(x: unknown): AvisosDoKds | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const r = {} as AvisosDoKds;
  for (const t of TIPOS_DE_AVISO) {
    const v = (x as Record<string, unknown>)[t] ?? (t === 'medida' ? true : undefined);
    if (v !== true && v !== false) return null;
    r[t] = v;
  }
  return r;
}

/**
 * O aviso que chega AO VIVO, com os tipos desta tela (KDS-R1-49): o KDS físico só sabe os TIPOS que recebe (e qual KDS é)
 * quando a 1ª leitura da fila volta — até lá, todo aviso ESPERA (o "não sei" nunca vale "recebo": V133, ERR-956). Depois, o
 * tipo que a tela não recebe é ignorado e o resto segue a regra de qual KDS (`destinoDoAlertaAoVivo`).
 */
export function decidirAvisoAoVivo(
  a: { tipo?: unknown; kds?: unknown },
  o: { avisos: AvisosDoKds; kdsSel: string | null | undefined; aguardandoIdentificacao: boolean },
): 'mostrar' | 'ignorar' | 'esperar' {
  if (o.aguardandoIdentificacao) return 'esperar';
  if (!recebeAviso(o.avisos, a?.tipo ?? 'loja')) return 'ignorar';
  return destinoDoAlertaAoVivo(a, o.kdsSel, false);
}

/**
 * Os tipos que a tela recebe mudaram (a estação foi reconfigurada, o aparelho soube os dele): os avisos GUARDADOS de um tipo
 * que ela não recebe mais saem do rodapé (os da própria tela — cancelado, alterado, chegou — não têm `tipo` e ficam).
 */
export function semOsTiposDesligados<T extends { servidor?: boolean; tipo?: string }>(alertas: T[], avisos: AvisosDoKds): T[] {
  const fica = alertas.filter((x) => !x.servidor || !x.tipo || recebeAviso(avisos, x.tipo));
  return fica.length === alertas.length ? alertas : fica;
}

/** A aba "Avisos" da gaveta ⚙: o que cada tipo traz e como aparece (protótipo, aba 3). */
export const AVISOS_DA_TELA: { k: TipoDeAviso | 'cancelado' | 'alterado'; ic: string; nome: string; det: string; pri: string; trava?: boolean }[] = [
  { k: 'cancelado', ic: '❌', nome: 'Pedido cancelado', det: 'Não preparar o pedido (o que já saiu pode ir para outro pedido). Diz quando foi o cliente que cancelou. Bipe forte.', pri: 'Urgente · fica até o Ciente', trava: true },
  { k: 'alterado', ic: '!', nome: 'Pedido alterado', det: 'O cartão mostra o que mudou até alguém tocar em "Visto".', pri: 'Urgente · fica até o Visto', trava: true },
  { k: 'loja', ic: '🔔', nome: 'Alertas da loja', det: 'Os cadastrados em Configurações › Alertas do KDS.', pri: 'Pela prioridade de cada um' },
  { k: 'farol', ic: '📹', nome: 'Alertas do Farol (câmeras)', det: 'Emergência e urgente ficam até o Ciente; os outros saem no tempo deles.', pri: 'Pela severidade do Farol' },
  { k: 'pausa', ic: '⏸', nome: 'Pausa dos canais', det: 'Faixa fixa enquanto o iFood, a 99 ou o cardápio digital estão pausados; aviso antes e ao reabrir.', pri: 'Faixa · informativo' },
  { k: 'estoque', ic: '🧊', nome: 'Estoque da cozinha', det: 'Produto esgotado, validade vencendo, ponto de pedido.', pri: 'Atenção' },
  { k: 'chegou', ic: '🙋', nome: 'Cliente chegou (retirada)', det: 'O "Cheguei" do cardápio e do WhatsApp. Útil no despacho e no balcão.', pri: 'Atenção' },
  { k: 'gestao', ic: '📦', nome: 'Avisos de gestão', det: 'Compra recebida, contagem, fechamento do ponto.', pri: 'Informativo' },
  { k: 'medida', ic: '🌡', nome: 'Medidas da cozinha', det: 'A hora de medir geladeira, freezer e estufa, e a comida que está esfriando. Só na loja que ligou as medidas.', pri: 'Fica até alguém anotar' },
];

/** A hora de um aviso no histórico: só a hora se for de hoje; senão o dia e a hora. */
export function horaDoAviso(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  // O "hoje" e a hora no fuso da LOJA (KDS-R1-20), não no do aparelho.
  return hojeNaLoja(agora) === hojeNaLoja(d) ? horaNaLoja(d) : dataHoraNaLoja(d);
}

/** Quanto tempo depois: "12 s depois", "3 min depois", "2 h depois". */
export function tempoDepois(de: string, ate: string): string {
  const s = Math.max(0, Math.round((Date.parse(ate) - Date.parse(de)) / 1000));
  return s < 60 ? `${s} s depois` : s < 3600 ? `${Math.round(s / 60)} min depois` : `${Math.round(s / 3600)} h depois`;
}

/**
 * O que aconteceu com um aviso GUARDADO nesta tela (histórico da gaveta — onda 3 da auditoria do KDS, mig 412; protótipo,
 * aba 1): não mostrado (o tipo que a tela não recebe, o alerta de outro KDS) — para ninguém achar que o aviso sumiu —,
 * o "Ciente" (quem, quando e quanto depois), o que ainda espera o "Ciente" ou o que saiu sozinho no tempo dele. O pedido de
 * medida da cozinha sai com a medida, e não com o "Ciente"; sem resposta, sai quando deixa de valer.
 */
export function situacaoDoAviso(
  a: { tipo?: unknown; ref?: unknown; kds?: unknown; fica?: boolean; duracaoSeg?: number; em: string; ciente?: { em: string; por?: string | null } | null },
  avisos: AvisosDoKds,
  kdsSel: string | null | undefined,
  hora: (iso: string) => string = horaDoAviso,
): { texto: string; mostrado: boolean; semCiente: boolean } {
  if (!recebeAviso(avisos, a.tipo ?? 'loja')) {
    const nome = AVISOS_DA_TELA.find((t) => t.k === a.tipo)?.nome ?? 'este tipo de aviso';
    return { texto: `Não mostrado: esta tela não recebe "${nome}"`, mostrado: false, semCiente: false };
  }
  if (!alertaParaEstaTela(a, kdsSel)) return { texto: 'Não mostrado: o aviso é para outro KDS', mostrado: false, semCiente: false };
  if (a.tipo === 'medida') return situacaoDoPedidoDeMedida(a, hora);
  if (a.ciente) return { texto: `Ciente: ${a.ciente.por || 'alguém'} às ${hora(a.ciente.em)} (${tempoDepois(a.em, a.ciente.em)})`, mostrado: true, semCiente: false };
  if (a.fica) return { texto: 'Ainda sem ciente: fica no rodapé até alguém tocar', mostrado: true, semCiente: true };
  return { texto: `Saiu sozinho depois de ${Number(a.duracaoSeg) || 60} s`, mostrado: true, semCiente: false };
}

function situacaoDoPedidoDeMedida(
  a: { ref?: unknown; fica?: boolean; em: string; ciente?: { em: string; por?: string | null } | null },
  hora: (iso: string) => string,
): { texto: string; mostrado: boolean; semCiente: boolean } {
  const mede = typeof a.ref === 'string' && a.ref.startsWith('medir:');
  if (a.ciente) {
    // Quem mediu um pouco antes de o aviso aparecer já tinha respondido a ele: não há "depois" a dizer.
    const depois = Date.parse(a.ciente.em) > Date.parse(a.em) ? ` (${tempoDepois(a.em, a.ciente.em)})` : '';
    return { texto: `${mede ? 'Anotado' : 'Respondido'}: ${a.ciente.por || 'alguém'} às ${hora(a.ciente.em)}${depois}`, mostrado: true, semCiente: false };
  }
  if (a.fica) return { texto: `Esperando: fica no rodapé até alguém ${mede ? 'anotar a medida' : 'dizer o que foi feito'}`, mostrado: true, semCiente: true };
  return { texto: 'Saiu sem resposta', mostrado: true, semCiente: false };
}

// ── A faixa da pausa dos canais (onda 2; "incluir o status das lojas de delivery pausadas nos alertas") ──────────────────
export type CanalPausadoNoKds = { canal: string; nome: string; ate: string; fimDoDia?: boolean; motivo?: string | null };
const PAUSADA: Record<string, string> = { food99: 'pausada' }; // "a 99"; "o iFood", "o cardápio digital"

/**
 * O texto de um canal na faixa: "iFood pausado até 20:30" com o contador "faltam 12:34"; nos minutos do aviso da loja,
 * "iFood reabre em 5 min · às 20:30" e o contador fica em âmbar (`logo`); a 99 "até o fim do dia" não conta. `null` =
 * já passou da hora (o canal reabriu).
 */
export function faixaDaPausa(
  c: CanalPausadoNoKds,
  agoraMs: number,
  avisoMinutos: number,
): { texto: string; detalhe: string; contador: string | null; logo: boolean } | null {
  const ate = new Date(c.ate).getTime();
  const resta = Math.ceil((ate - agoraMs) / 1000);
  if (!Number.isFinite(ate) || resta <= 0) return null;
  const hora = horaNaLoja(ate); // no fuso da loja, não no do aparelho (KDS-R1-20)
  const motivo = c.motivo ? ` · ${c.motivo}` : '';
  if (c.fimDoDia) return { texto: `${c.nome} ${PAUSADA[c.canal] ?? 'pausado'} até o fim do dia`, detalhe: motivo, contador: null, logo: false };
  const logo = avisoMinutos > 0 && resta <= avisoMinutos * 60;
  const h = Math.floor(resta / 3600);
  const m = Math.floor((resta % 3600) / 60);
  const s = resta % 60;
  const dois = (n: number) => String(n).padStart(2, '0');
  const contador = h > 0 ? `${h}:${dois(m)}:${dois(s)}` : `${dois(m)}:${dois(s)}`;
  return logo
    ? { texto: `${c.nome} reabre em ${Math.ceil(resta / 60)} min`, detalhe: ` · às ${hora}${motivo}`, contador, logo }
    : { texto: `${c.nome} ${PAUSADA[c.canal] ?? 'pausado'} até ${hora}`, detalhe: motivo, contador, logo };
}

// ── Etapas ────────────────────────────────────────────────────────────────────────────────
const ETAPA: Record<string, string> = { recebido: 'A iniciar', preparo: 'Em preparo', pronto: 'Pronto', cancelado: 'Cancelado' };
export const rotuloEtapa = (status: string) => ETAPA[status] ?? status;
export const proximaAcao = (status: string) => (status === 'recebido' ? 'Iniciar' : status === 'preparo' ? 'Pronto' : 'Entregar');

/** As etapas que a loja usa (Configurações › Produção: "em preparo" e "entregue" podem estar desligadas). */
export type EtapasDaLoja = { usaPreparo?: boolean; usaEntregue?: boolean };

export type FiltroEtapa = 'todos' | 'recebido' | 'preparo' | 'pronto' | 'atrasados';
export const FILTROS_ETAPA: { key: FiltroEtapa; label: string }[] = [
  { key: 'todos', label: 'Todos' },
  { key: 'recebido', label: 'A iniciar' },
  { key: 'preparo', label: 'Em preparo' },
  { key: 'pronto', label: 'Pronto' },
  { key: 'atrasados', label: 'Atrasados' },
];

function naEtapa(p: any, etapa: FiltroEtapa, agoraMs: number, limites: LimitesTempo): boolean {
  if (etapa === 'todos') return true;
  if (etapa === 'atrasados') return atrasadoAgora(p, agoraMs, limites);
  return p.status === etapa; // cancelado não entra em nenhuma etapa
}

export function filtrarEtapa(pedidos: any[], etapa: FiltroEtapa, agoraMs: number, limites: LimitesTempo): any[] {
  return etapa === 'todos' ? pedidos : pedidos.filter((p) => naEtapa(p, etapa, agoraMs, limites));
}

export function contarEtapas(pedidos: any[], agoraMs: number, limites: LimitesTempo): Record<FiltroEtapa, number> {
  const n: Record<FiltroEtapa, number> = { todos: pedidos.length, recebido: 0, preparo: 0, pronto: 0, atrasados: 0 };
  for (const p of pedidos) {
    if (p.status === 'recebido' || p.status === 'preparo' || p.status === 'pronto') n[p.status as 'recebido' | 'preparo' | 'pronto'] += 1;
    if (atrasadoAgora(p, agoraMs, limites)) n.atrasados += 1;
  }
  return n;
}

// ── Identificação do pedido (a mesma regra de sempre) ────────────────────────────────────────
export function identPedido(p: any): string {
  if (p?.senha) return `Senha ${rotuloSenha(p.senha, p.senhaPrefixo)}`;
  if (p?.mesa) return `Mesa ${p.mesa}`;
  if (p?.numero) return `#${p.numero}`;
  return 'Balcão';
}

// ── O cartão no padrão da foto do dono (12/11/2026): a senha grande à DIREITA do cabeçalho, as etiquetas do lugar à
// esquerda, o tempo e o prazo do preparo no rodapé ao lado do botão. ──────────────────────────────────────────────────

/** A senha grande do cabeçalho: só o rótulo — "B-109"; sem senha, "Mesa 7", "#123" ou "Balcão". */
export function senhaDoCartao(p: any): string {
  if (p?.senha) return rotuloSenha(p.senha, p.senhaPrefixo);
  if (p?.mesa) return `Mesa ${p.mesa}`;
  if (p?.numero) return `#${p.numero}`;
  return 'Balcão';
}

/**
 * As etiquetas de ONDE o pedido vai, à esquerda da senha: VIAGEM (cheia), MESA N (quando a senha já é o número grande),
 * BALCÃO (balcão sem mesa e sem canal), DELIVERY (pedido do dono, 20/12/2026: "só o número da senha em destaque, com a
 * palavra delivery") e o canal com o número dele ("iFood #4821", "Totem").
 */
export function etiquetasDoLugar(p: any): { texto: string; cheia?: boolean }[] {
  const t: { texto: string; cheia?: boolean }[] = [];
  if (p?.consumo === 'viagem') t.push({ texto: 'Viagem', cheia: true });
  else if (p?.mesa && p?.senha) t.push({ texto: `Mesa ${p.mesa}` });
  // "Comer aqui" sem número de mesa (o botão Mesa do Balcão sem o módulo de mesas, o "Comer aqui" do totem — pedido do dono
  // de 22/12/2026): a palavra MESA no lugar de "Balcão", como no alto da via. Com o número, ele já diz a mesa.
  else if (p?.consumo === 'local' && !p?.mesa) t.push({ texto: 'Mesa' });
  // "Balcão" só quando o número grande já é a senha ou o número — sem eles o próprio número grande diz "Balcão".
  else if (p?.origem === 'balcao' && !p?.mesa && !p?.plataforma && (p?.senha || p?.numero)) t.push({ texto: 'Balcão' });
  if (p?.origem === 'delivery') t.push({ texto: 'Delivery' });
  if (p?.plataforma) t.push({ texto: `${p.plataforma}${p.senhaPlataforma ? ` #${p.senhaPlataforma}` : ''}` });
  return t;
}

// ── A tela dividida em pares e ímpares (pedido do dono, 20/12/2026) ──────────────────────────────────────────────────────

/**
 * De que lado da tela dividida o cartão fica: pelo número GRANDE que ele mostra (`senhaDoCartao`: a senha; sem ela, a mesa;
 * sem ela, o número do pedido). Sem número nenhum ("Balcão", "Mesa Varanda") fica à esquerda, com os pares — nenhum pedido
 * some da tela.
 */
export function ladoDaSenha(p: any): 'par' | 'impar' {
  const digitos = String(p?.senha || p?.mesa || p?.numero || '').replace(/\D/g, '');
  return digitos && Number(digitos.slice(-1)) % 2 === 1 ? 'impar' : 'par';
}

/** A fila em duas, na mesma ordem: [pares, ímpares]. */
export function dividirEmLados<T>(lista: T[]): [T[], T[]] {
  const pares: T[] = [];
  const impares: T[] = [];
  for (const p of lista ?? []) (ladoDaSenha(p) === 'par' ? pares : impares).push(p);
  return [pares, impares];
}

/**
 * O prazo no rodapé: "Preparo 15 min" e "faltam 6 min" / "no limite" / "passou 3 min". Nulo sem o tempo de preparo e
 * depois do pronto (o "faltam" de um pedido já pronto enganaria quem despacha) — aí o rodapé mostra a etapa.
 */
export function prazoDoPreparo(p: any, min: number): { preparo: string; resta: string } | null {
  if (p?.status !== 'recebido' && p?.status !== 'preparo') return null;
  const preparo = Math.round(Number(p?.tempoPreparoMin));
  if (!(preparo > 0)) return null;
  const resta = preparo - Math.max(0, Math.floor(Number(min) || 0));
  return { preparo: `Preparo ${preparo} min`, resta: resta > 0 ? `faltam ${resta} min` : resta === 0 ? 'no limite' : `passou ${-resta} min` };
}

// ── Sub-filtro de origem e "o cartão é desta tela?" ───────────────────────────────────────────
// Delivery agrupa a plataforma (marketplace × cardápio digital); Balcão/Salão agrupa origem + plataforma (Totem).
export function grupoPedido(p: any, canal: 'delivery' | 'balcao'): string {
  const plat = String(p.plataforma ?? '').toLowerCase();
  if (canal === 'delivery') {
    if (/ifood|99\s*food|keeta|rappi|uber/.test(plat)) return 'marketplace';
    return 'digital'; // anota aí, cardápio web, cardápio (regem), outros
  }
  if (/totem|kiosk|quiosque/.test(plat)) return 'totem';
  const o = String(p.origem ?? 'balcao');
  if (o === 'mesa' || o === 'comanda') return 'mesa';
  if (o === 'garcom') return 'garcom';
  return 'pdv';
}

// O cartão é desta tela? Está na fila que o servidor devolveu para ESTE KDS (loja, canal, setor ou KDS da cadeia) e
// passa no sub-filtro de origem escolhido aqui. Só ele apita e alerta: antes, todo KDS da empresa apitava por todo pedido
// novo e mostrava "CANCELADO" de pedido que não era dele (auditoria do KDS, 20/10/2026). Devolve o cartão (ou nada).
export function cartaoNaTela(lista: any[], pedidoId: string, canal: string, sub: string): any | undefined {
  const p = (lista ?? []).find((x) => x.id === pedidoId);
  if (!p) return undefined;
  if (canal === 'todos' || sub === 'todos') return p;
  return grupoPedido(p, canal as 'delivery' | 'balcao') === sub ? p : undefined;
}

// ── Cozinha em estações, entrega 2: o "vai para" e o KDS de despacho ─────────────────────────────
// O botão de avanço numa estação que manda o pedido para outro KDS diz para onde: "Pronto → Montagem".
// O botão segue as ETAPAS DA LOJA, como o servidor (auditoria do KDS, 11/11/2026): com "em preparo" desligado, o toque em
// "A iniciar" já marca pronto — o botão diz "Pronto" (antes dizia "Iniciar" e o cartão sumia para o KDS seguinte); com
// "entregue" desligado, o pronto é a última etapa e não há botão (antes "Entregar" dava erro calado). null = sem botão.
/**
 * A TRAVA DO PEDIDO ENQUANTO O CLIENTE ALTERA (mig 517; protótipo `mockups/regem-pedido-em-alteracao.html`): o cartão
 * está segurado AGORA? O servidor manda `travadoAte` (a hora em que a trava acaba sem resposta); passou dela, segue.
 */
export function travadoAgora(p: { travadoAte?: string | null; status?: string } | null | undefined, agoraMs: number): boolean {
  if (!p?.travadoAte || p.status === 'cancelado') return false;
  const ate = new Date(p.travadoAte).getTime();
  return Number.isFinite(ate) && ate > agoraMs;
}

/**
 * O toque do cartão segurado: só o "Pronto" FINAL espera ("Aguarde o cliente") — a mesma regra do servidor
 * (`ProducaoPedidoService.avancar`): o "Iniciar" e a passagem para a próxima estação ("Pronto → Montagem") seguem. Com o
 * cliente PAGANDO no Pix (TR-9), nenhum "Pronto" espera: a comida é a mesma, e quem segura é a saída.
 */
export function prontoEsperaOCliente(
  p: { travadoAte?: string | null; travaQuer?: string | null; status?: string },
  agoraMs: number,
  proximoNome?: string | null,
  etapas: EtapasDaLoja = {},
): boolean {
  if (!travadoAgora(p, agoraMs) || proximoNome || ehPausaDoPagamento(p.travaQuer)) return false;
  return p.status === 'preparo' || (p.status === 'recebido' && etapas.usaPreparo === false);
}

export function proximaAcaoNaEstacao(status: string, proximoNome?: string | null, etapas: EtapasDaLoja = {}): string | null {
  const viraPronto = status === 'preparo' || (status === 'recebido' && etapas.usaPreparo === false);
  if (viraPronto) return proximoNome ? `Pronto → ${proximoNome}` : 'Pronto';
  if (status === 'pronto' && etapas.usaEntregue === false) return null;
  return proximaAcao(status);
}

/**
 * O cartão que o ENTER DA SENHA atende (KDS por teclado — pedido do dono, 16/11/2026: "o item cancelado aparece no KDS
 * riscado e como cancelado, porém não conseguimos avançar pelo número da senha, fica preso no KDS"):
 *  • entre os cartões vivos da senha, o primeiro que ainda tem etapa para andar NESTA tela (`podeAndar`) — o pedido
 *    alterado deixa o cartão velho "pronto" com a mesma senha (mig 362), e o Enter caía nele e era recusado;
 *  • sem nenhum que ande, o primeiro vivo (o servidor diz por que não anda, como antes);
 *  • sem vivo, o CANCELADO da senha: o Enter dá "Ciente" e ele sai da tela (antes ficava 30 min, sem botão e sem senha).
 * null = a senha não está na fila.
 */
export function cartaoDaSenha<T extends { senha?: any; senhaPrefixo?: any; status?: string }>(
  lista: T[],
  digitado: string,
  podeAndar: (p: T) => boolean,
): { cartao: T; acao: 'avancar' | 'ciente' } | null {
  const daSenha = (lista ?? []).filter((p) => senhaCasa(digitado, p.senha, p.senhaPrefixo));
  const vivos = daSenha.filter((p) => p.status !== 'cancelado');
  const anda = vivos.find((p) => podeAndar(p));
  if (anda) return { cartao: anda, acao: 'avancar' };
  if (vivos.length) return { cartao: vivos[0], acao: 'avancar' };
  const cancelado = daSenha.find((p) => p.status === 'cancelado');
  return cancelado ? { cartao: cancelado, acao: 'ciente' } : null;
}

// O pedido do despacho que tem este cartão (o evento do tempo real vem por cartão; o despacho mostra o pedido inteiro) e
// que passa no sub-filtro de origem escolhido aqui — só ele apita e alerta nesta tela.
export function pedidoDoDespachoNaTela(lista: any[], cartaoId: string, canal: string, sub: string): any | undefined {
  const p = (lista ?? []).find((x) => (x.cartoes ?? []).some((c: any) => c.id === cartaoId));
  if (!p) return undefined;
  if (canal === 'todos' || sub === 'todos') return p;
  return grupoPedido(p, canal as 'delivery' | 'balcao') === sub ? p : undefined;
}

// O delivery "despacha" (sai com o entregador); o balcão, a mesa e o totem chamam a senha.
const ehDelivery = (p: any) => p?.origem === 'delivery';
export type AcaoDoDespacho = { acao: 'pronto' | 'entregue'; rotulo: string; liberada: boolean };

// O que o cartão do despacho oferece agora, pela situação que o servidor calculou: "Despachar" / "Pronto: chamar a
// senha" só com todas as estações prontas (antes disso aparece travado, com o "Despachar assim mesmo" do gestor);
// depois do pronto, "Entregue".
export function acoesDoDespacho(p: any): { principal: AcaoDoDespacho | null; forcar: boolean } {
  const pronto = ehDelivery(p) ? 'Despachar' : 'Pronto: chamar a senha';
  switch (p?.situacao) {
    case 'preparando':
      return { principal: { acao: 'pronto', rotulo: pronto, liberada: false }, forcar: true };
    case 'pronto_para_despachar':
      return { principal: { acao: 'pronto', rotulo: pronto, liberada: true }, forcar: false };
    case 'pronto':
      return {
        principal: { acao: 'entregue', rotulo: ehDelivery(p) ? 'Entregue ao entregador' : 'Entregue (o cliente buscou)', liberada: true },
        forcar: false,
      };
    default:
      return { principal: null, forcar: false };
  }
}

/**
 * O botão do despacho espera o cliente? A MESMA regra do servidor (`ProducaoPedidoService.acaoDespacho`): a mudança do pedido
 * segura tudo; quem está pagando no Pix (TR-9) segura só a SAÍDA — "Despachar" e "Entregue" —, e a retirada ainda chama a senha.
 */
export function despachoEsperaOCliente(p: any, acao: 'pronto' | 'entregue' | undefined, agoraMs: number): boolean {
  if (!acao || !travadoAgora(p, agoraMs)) return false;
  return !(ehPausaDoPagamento(p?.travaQuer) && acao === 'pronto' && !ehDelivery(p));
}

// Uma estação no andamento do pedido: "Chapa ✓", "Montagem · 2 min" (fazendo) ou "Chapa · na fila".
export function rotuloDaEstacao(e: { nome: string; estado: string; desde?: string | null; forcado?: boolean }, agoraMs: number): string {
  if (e.estado === 'feito') return `${e.nome} ✓${e.forcado ? ' (liberado pelo gestor)' : ''}`;
  if (e.estado === 'na_fila') return `${e.nome} · na fila`;
  return `${e.nome} · ${e.desde ? minutosDesde(e.desde, agoraMs) : 0} min`;
}

// ── Itens ─────────────────────────────────────────────────────────────────────────────────
/**
 * Os complementos do item UM POR LINHA no cartão (L3: "sem cebola" e "+ bacon" cada um na sua linha, na cor da tinta). A
 * MESMA regra da via impressa (`linhasDasEscolhas`, em backend/src/common/adicionais.ts — o check:kds confere os mesmos
 * exemplos): o texto vem separado por " · "; o que chega sem sinal (canal) ganha o "+".
 */
export const SEPARADOR_ESCOLHAS = ' · ';
export function linhasDasEscolhas(texto: string | null | undefined): string[] {
  return String(texto ?? '')
    .split(SEPARADOR_ESCOLHAS)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (/^(\+|-|sem\b)/i.test(s) ? s : `+ ${s}`));
}

// Pedido ALTERADO (mig 362): o item tirado (riscado, "Tirar", até o "Visto") não se produz; o novo leva "Novo".
export const itemTirado = (it: any) => it?.status === 'removido';
const marcaDoItem = (it: any) => (it?.status === 'removido' ? 'tirar' : it?.status === 'novo' ? 'novo' : '');

/**
 * As CÓPIAS da mesma linha da venda viram uma (auditoria do KDS, rodada 4 — KDS-R4-01): no despacho, o hambúrguer que vai a duas
 * estações está nos dois cartões com o MESMO `comandaItemId` e a soma dava "2× Burger" para 1 vendido. Duas linhas de verdade
 * (ids diferentes) continuam duas; o item sem a linha da venda (cartão antigo) fica como está. Entre as cópias, o "Tirar" vence
 * o "Novo", que vence o normal. A MESMA regra do servidor (`itens-do-despacho.ts`) — a tela se protege de um servidor antigo.
 */
export function consolidarCopias(itens: any[]): any[] {
  const peso = (s: unknown) => (s === 'removido' ? 3 : s === 'novo' ? 2 : 0);
  const porLinha = new Map<string, number>();
  const saida: any[] = [];
  for (const it of itens ?? []) {
    const linha = it?.comandaItemId ? String(it.comandaItemId) : null;
    const pos = linha ? porLinha.get(linha) : undefined;
    if (!linha || pos === undefined) {
      if (linha) porLinha.set(linha, saida.length);
      saida.push(it);
      continue;
    }
    const ja = saida[pos];
    saida[pos] = { ...(peso(it?.status) > peso(ja?.status) ? it : ja), quantidade: Math.max(Number(ja?.quantidade) || 0, Number(it?.quantidade) || 0) };
  }
  return saida;
}

// Dentro de UM pedido: agrega itens iguais (mesma descrição + complementos + obs) somando — depois de juntar as cópias da mesma
// linha da venda (`consolidarCopias`). O tirado e o novo ficam à parte (a Coca que saiu não soma com a que fica).
export function agregarItens(itens: any[]): any[] {
  const mapa = new Map<string, any>();
  for (const it of consolidarCopias(itens ?? [])) {
    const chave = `${it.descricao}|${it.complementosTexto ?? ''}|${it.observacao ?? ''}|${marcaDoItem(it)}`;
    const ex = mapa.get(chave);
    if (ex) ex.quantidade = Number(ex.quantidade) + Number(it.quantidade);
    else mapa.set(chave, { ...it, quantidade: Number(it.quantidade) });
  }
  return [...mapa.values()];
}

// O que ainda se PRODUZ: pedido cancelado ou já pronto não entra na soma; nem a encomenda que ainda aguarda a hora de
// começar (com a hora: sem ela — `agoraMs` 0 — conta tudo, como antes).
const aProduzir = (p: any, agoraMs = 0) =>
  (p.status === 'recebido' || p.status === 'preparo') && !(agoraMs > 0 && encomendaAguarda(p, agoraMs));

export type LinhaDoItem = { pedido: any; item: any; min: number };
export type GrupoDeItem = { descricao: string; quantidade: number; minMaisAntigo: number; linhas: LinhaDoItem[] };

// O grupo do item entre pedidos (a visão por item e o resumo): a descrição sem os espaços das pontas.
const descricaoDoGrupo = (it: any): string => String(it.descricao ?? '').trim() || 'Item sem nome';

// ENTRE pedidos: um grupo por item (pela descrição), com a soma e os pedidos que o levam.
// Ordem: o item cujo pedido espera há mais tempo vem primeiro; depois a maior quantidade.
export function agruparPorItem(pedidos: any[], agoraMs: number): GrupoDeItem[] {
  const mapa = new Map<string, GrupoDeItem>();
  for (const p of pedidos ?? []) {
    if (!aProduzir(p, agoraMs)) continue;
    const min = minutosDoCartao(p, agoraMs);
    for (const it of agregarItens(p.itens ?? [])) {
      const descricao = descricaoDoGrupo(it);
      const g = mapa.get(descricao) ?? { descricao, quantidade: 0, minMaisAntigo: 0, linhas: [] };
      // O tirado aparece (riscado) na visão por item, mas não soma o que se produz.
      if (!itemTirado(it)) g.quantidade += Number(it.quantidade) || 0;
      g.minMaisAntigo = Math.max(g.minMaisAntigo, min);
      g.linhas.push({ pedido: p, item: it, min });
      mapa.set(descricao, g);
    }
  }
  const grupos = [...mapa.values()];
  for (const g of grupos) g.linhas.sort((a, b) => b.min - a.min);
  return grupos.sort((a, b) => b.minMaisAntigo - a.minMaisAntigo || b.quantidade - a.quantidade || a.descricao.localeCompare(b.descricao, 'pt-BR'));
}

export type ItemDoResumo = { descricao: string; quantidade: number; pedidos: number };

/**
 * Resumo lateral: a mesma soma da visão por item, da maior quantidade para a menor. Com a hora, a encomenda que ainda aguarda
 * fica de fora.
 * DES-R1-32 (auditoria de Desempenho, rodada 2): o resumo se recalcula a cada segundo (o relógio da tela) e passava pela visão
 * por item, que ordena as linhas de cada grupo e os grupos — com 100 pedidos e 25 descrições, 27 ordenações por cálculo, todas
 * descartadas. Agora as MESMAS regras (`aProduzir`, `agregarItens` com as cópias juntas, `descricaoDoGrupo`, o tirado não soma
 * nem conta o pedido) numa passagem, os pedidos distintos contados por descrição e UMA ordenação, a das linhas que o resumo
 * mostra. Empate na quantidade e no nome (nomes que o português ordena juntos, como "Açaí" escrito de dois jeitos): o do pedido
 * mais antigo primeiro, a ordem que saía da visão por item.
 */
export function somarItens(pedidos: any[], agoraMs = 0): ItemDoResumo[] {
  const mapa = new Map<string, { descricao: string; quantidade: number; minMaisAntigo: number; pedidos: Set<unknown> }>();
  for (const p of pedidos ?? []) {
    if (!aProduzir(p, agoraMs)) continue;
    const min = minutosDoCartao(p, agoraMs);
    for (const it of agregarItens(p.itens ?? [])) {
      const descricao = descricaoDoGrupo(it);
      let g = mapa.get(descricao);
      if (!g) mapa.set(descricao, (g = { descricao, quantidade: 0, minMaisAntigo: 0, pedidos: new Set() }));
      g.minMaisAntigo = Math.max(g.minMaisAntigo, min);
      if (itemTirado(it)) continue;
      g.quantidade += Number(it.quantidade) || 0;
      g.pedidos.add(p.id);
    }
  }
  return [...mapa.values()]
    .filter((g) => g.quantidade > 0) // só o tirado: nada a produzir
    .sort((a, b) => b.quantidade - a.quantidade || a.descricao.localeCompare(b.descricao, 'pt-BR') || b.minMaisAntigo - a.minMaisAntigo)
    .map((g) => ({ descricao: g.descricao, quantidade: g.quantidade, pedidos: g.pedidos.size }));
}

/**
 * O que mudou no cartão, para o rodapé do KDS (mig 362): "+ 1 Batata frita média", "troca de 1 Coca-Cola lata por 1
 * Guaraná Antarctica lata", "tirar 1 Coca-Cola lata". Só os itens da última alteração (`mudouEm` = `alteradoEm`).
 */
export function textoDaAlteracao(p: any): string {
  const ultima = p?.alteradoEm ? new Date(p.alteradoEm).getTime() : null;
  const daUltima = (it: any) => ultima == null || (it?.mudouEm != null && new Date(it.mudouEm).getTime() === ultima);
  const q = (it: any) => String(Number(it?.quantidade) || 1);
  const postos = (p?.itens ?? []).filter((it: any) => it?.status === 'novo' && daUltima(it));
  const tirados = (p?.itens ?? []).filter((it: any) => itemTirado(it) && daUltima(it));
  if (postos.length === 1 && tirados.length === 1) return `troca de ${q(tirados[0])} ${tirados[0].descricao} por ${q(postos[0])} ${postos[0].descricao}`;
  const partes = [...postos.map((it: any) => `+ ${q(it)} ${it.descricao}`), ...tirados.map((it: any) => `tirar ${q(it)} ${it.descricao}`)];
  return partes.join(' · ') || 'o pedido mudou';
}

/**
 * A revisão do CONTEÚDO do cartão que a tela mostra (auditoria do KDS, rodada 6 — KDS-R6-01): o `alteradoEm` dele, ou null
 * (nunca alterado). Vai no toque: a alteração que pôs a batata no MESMO cartão depois da leitura não sai pronta junto com o
 * hambúrguer — o servidor recusa (409), a tela relê e a cozinha confirma de novo. Data inválida conta como sem revisão.
 */
export function revisaoDoCartao(p: any): string | null {
  const v = p?.alteradoEm;
  if (v == null || v === '') return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * C9 (RE-6, protótipo `mockups/regem-retirada-entrega.html`): o pedido trocou de tipo (retirada ↔ entrega) e a cozinha ainda
 * não tocou em "Visto" — o aviso do pedido alterado diz "AGORA É ENTREGA" ou "AGORA É RETIRADA" (a embalagem e o destino
 * mudam). Vale a troca que o Visto gravado NÃO cobre; `tipoMudou` vem da fila (`filaKds`, a última troca aplicada, com `em` =
 * a revisão dela no cartão). KDS-R5-03: a decisão é pelo recibo do Visto (o evento e a revisão confirmada, mig 533), nunca pela
 * hora do toque — a loja carimbava 19h19 no Visto da alteração das 19h14 e a troca das 19h17 da nuvem perdia o rótulo.
 */
export function trocaDeTipoNaoVista(p: any): 'entrega' | 'retirada' | null {
  const t = p?.tipoMudou;
  if (!p?.alteracaoNaoVista || !t || (t.para !== 'entrega' && t.para !== 'retirada')) return null;
  if (msDoVisto(t.em) == null) return null;
  return vistoCobreAlteracao(p, t.em) ? null : t.para;
}

const msDoVisto = (d: unknown): number | null => {
  if (d == null || d === '') return null;
  const t = new Date(d as any).getTime();
  return Number.isNaN(t) ? null : t;
};

/**
 * O Visto gravado no cartão cobre a alteração de `em`? A CÓPIA da regra do servidor (`backend/src/common/visto-do-kds.ts` ›
 * `vistoCobreAlteracao`, mig 533 — o `check:kds` compara as duas nos mesmos casos): o recibo de uma alteração cobre a de
 * revisão igual ou mais velha (até o milissegundo); o do cancelamento cobre; evento desconhecido não cobre (o lado seguro); o
 * Visto sem evento (servidor da loja no pacote de antes da 533) vale pela hora, como antes.
 */
export function vistoCobreAlteracao(p: any, em: unknown): boolean {
  const e = msDoVisto(em);
  if (e == null) return true;
  if (p?.vistoEvento === 'cancelado') return true;
  if (p?.vistoEvento === 'alteracao') {
    const r = msDoVisto(p?.vistoRevisao);
    return r != null && r >= e;
  }
  if (p?.vistoEvento != null && p.vistoEvento !== '') return false;
  const v = msDoVisto(p?.vistoEm);
  return v != null && v >= e;
}

// O pedido leva o item destacado no resumo? (só conta o que ainda se produz)
export function pedidoTemItem(p: any, descricao: string): boolean {
  return aProduzir(p) && (p.itens ?? []).some((it: any) => !itemTirado(it) && String(it.descricao ?? '').trim() === descricao);
}

// ── Forma de uso: toque × teclado ──────────────────────────────────────────────────────────
// TECLADO: o campo da senha é o dono do foco. Número digitado em qualquer lugar vai para ele;
// Enter fora do campo NUNCA aciona o botão que estava em foco — com número avança o pedido, sem
// número só leva o foco para o campo. TOQUE: nada depende do foco (Enter num botão é do botão) — menos com um número já
// digitado (`temSenha`): aí o Enter é da senha. Antes, quem tocava num botão e depois digitava a senha apertava o BOTÃO com o
// Enter: trocava o canal ou avançava outro pedido (visto em 20/12/2026, com os códigos do teclado).
export type FormaUso = 'toque' | 'teclado';
// 'serie': a letra da origem (B, D…) ou o hífen — KDS-R2-01: sem ela, "D-17" no teclado físico virava "17" e o Enter
// avançava o B-17 do balcão. A tela junta a tecla ao que já foi digitado por `senhaDoCampo` (lib/senha).
export type TeclaDoKds = { acao: 'ignorar' | 'digito' | 'serie' | 'enter' | 'apagar'; tomar: boolean };

export function decidirTecla(uso: FormaUso, tecla: string, alvo: { tag: string; ehCampoSenha: boolean }, temSenha = false): TeclaDoKds {
  const nada: TeclaDoKds = { acao: 'ignorar', tomar: false };
  if (alvo.ehCampoSenha) return nada; // o próprio campo trata
  const acao = /^[0-9]$/.test(tecla)
    ? 'digito'
    : /^[A-Za-z-]$/.test(tecla)
      ? 'serie'
      : tecla === 'Enter'
        ? 'enter'
        : tecla === 'Backspace'
          ? 'apagar'
          : 'ignorar';
  if (acao === 'ignorar') return nada;
  const tag = alvo.tag.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA') return nada; // outro campo de texto: é dele
  if (uso === 'teclado') return { acao, tomar: true }; // toma a tecla (preventDefault) e foca o campo
  if (tag === 'SELECT') return nada;
  if (tag === 'BUTTON' && acao === 'enter') return temSenha ? { acao, tomar: true } : nada;
  return { acao, tomar: false };
}

export function formaDeUso(escolhida: string | null | undefined, telaDeToque: boolean): FormaUso {
  if (escolhida === 'toque' || escolhida === 'teclado') return escolhida;
  return telaDeToque ? 'toque' : 'teclado'; // primeiro uso: adivinha pelo aparelho
}

// ── Auditoria do KDS, rodada 2 (29/11/2026): a tela que acredita no que o servidor confirmou ─────────────────────────────

/** A hora (HH:MM) de um instante NO FUSO DA LOJA — nunca no do aparelho (KDS-R1-20: a TV em UTC mostrava 23h no lugar de 20h). */
export function horaNaLoja(instante: number | string | Date): string {
  // número = milissegundos (o `dataHoraNaLoja` lê texto ou Date)
  return dataHoraNaLoja(typeof instante === 'number' ? new Date(instante) : instante, { hour: '2-digit', minute: '2-digit' });
}

// O RELÓGIO DO SERVIDOR (KDS-R1-20): a TV com o relógio 30 min adiantado marcava o agendado como atrasado. A fila devolve a
// hora do servidor (`agora`); a tela mede a ida e a volta e corrige o próprio relógio pelo meio delas.
export type AmostraDoRelogio = { desvio: number; incerteza: number; em: number };
/** Uma amostra: o desvio (servidor − aparelho) pelo meio da ida e volta; a incerteza é metade dela. null = sem hora válida. */
export function amostraDoRelogio(agoraDoServidor: unknown, enviadoEm: number, recebidoEm: number): AmostraDoRelogio | null {
  const s = typeof agoraDoServidor === 'string' ? Date.parse(agoraDoServidor) : NaN;
  if (!Number.isFinite(s) || !Number.isFinite(enviadoEm) || !Number.isFinite(recebidoEm) || recebidoEm < enviadoEm) return null;
  const meio = (enviadoEm + recebidoEm) / 2;
  return { desvio: Math.round(s - meio), incerteza: Math.round((recebidoEm - enviadoEm) / 2), em: recebidoEm };
}
/** Folga entre duas amostras do mesmo relógio (o aparelho anda um pouco diferente do servidor em 10 min). */
export const FOLGA_DO_RELOGIO_MS = 250;
/**
 * Fica a amostra mais precisa dos últimos 10 min (a de ida e volta menor); passados 10 min, a nova vale (o relógio anda).
 * Rodada 4 (KDS-R1-20 parcial): com o relógio do APARELHO acertado entre duas leituras (+6 min), a amostra antiga e precisa
 * (8 ms) vencia a atual (80 ms) — e às 22h01 do servidor o KDS liberava o preparo previsto para 22h03. As duas faixas
 * [desvio ± incerteza] de um mesmo relógio se cruzam; se NÃO se cruzam (com a folga), o relógio do aparelho mudou: a antiga
 * não vale mais. Vale nos dois sentidos (adiantar ou atrasar o aparelho).
 */
export function melhorAmostra(atual: AmostraDoRelogio | null, nova: AmostraDoRelogio | null, validadeMs = 600_000): AmostraDoRelogio | null {
  if (!nova) return atual;
  if (!atual || nova.em - atual.em > validadeMs || nova.incerteza <= atual.incerteza) return nova;
  if (Math.abs(nova.desvio - atual.desvio) > nova.incerteza + atual.incerteza + FOLGA_DO_RELOGIO_MS) return nova;
  return atual;
}

// O SOM DO PEDIDO NOVO (KDS-R1-24): o aviso "novo" relia a fila e só apitava se ESSA leitura achasse o cartão — quando
// outra leitura (a de 30 s) chegava na frente, a do aviso era descartada e o cartão aparecia mudo. Agora o aviso guarda o
// cartão esperado e QUALQUER leitura boa que o traga apita (uma vez); o esperado vence em 2 min.
export function cartaoOuPedidoNaTela(lista: any[], cartaoId: string, despacho: boolean, canal: string, sub: string): any | undefined {
  return despacho ? pedidoDoDespachoNaTela(lista, cartaoId, canal, sub) : cartaoNaTela(lista, cartaoId, canal, sub);
}
export function novosNaTela(
  esperados: Map<string, number>,
  lista: any[],
  naTela: (lista: any[], id: string) => unknown,
  agoraMs: number,
  validadeMs = 120_000,
): { tocar: string[]; restam: Map<string, number> } {
  const tocar: string[] = [];
  const restam = new Map<string, number>();
  for (const [id, desde] of esperados) {
    if (naTela(lista, id)) tocar.push(id);
    else if (agoraMs - desde < validadeMs) restam.set(id, desde);
  }
  return { tocar, restam };
}

// OS AVISOS GUARDADOS NA RECONEXÃO (KDS-R1-23, mig 412): a leitura dos pendentes só ACRESCENTAVA — o aviso que levou
// "Ciente" noutra tela ficava aqui, e a leitura antiga que voltava depois do evento do Ciente o trazia de volta. Agora:
//  · o que esta tela já soube que foi confirmado (o evento ou o próprio Ciente) nunca volta;
//  · o aviso do servidor que não está mais pendente sai — só se chegou ANTES desta leitura começar (o que chegou ao vivo
//    no meio dela fica) e só se a lista veio inteira (com o limite de 50, a falta não prova o Ciente).
export function conciliarPendentes<T extends { id: string; servidor?: boolean; fica?: boolean }>(
  prev: T[],
  doServidor: T[],
  o: { inicioMs: number; chegouEm: Map<string, number>; confirmados: Set<string>; completa: boolean },
): T[] {
  const pendentes = new Set(doServidor.map((a) => a.id));
  const fica = prev.filter((x) => {
    if (o.confirmados.has(x.id)) return false;
    // Só o aviso guardado que FICA até o "Ciente" está na lista dos pendentes (o servidor lista `and a.fica`, a mesma
    // regra daqui): o informativo e o URGENTE que não fica (tem o botão "Ciente", mas some no fim do tempo) nunca vêm
    // nela — a falta deles não prova o Ciente (DP-01: o urgente sumia na 1ª reconexão, sem ninguém tocar).
    if (!x.servidor || !x.fica || !o.completa || pendentes.has(x.id)) return true;
    return (o.chegouEm.get(x.id) ?? 0) >= o.inicioMs;
  });
  const novos = doServidor.filter((a) => !o.confirmados.has(a.id) && !fica.some((x) => x.id === a.id));
  return novos.length || fica.length !== prev.length ? [...fica, ...novos] : prev;
}

// "REABRIU" SÓ COM O SERVIDOR (KDS-R1-22): quando a hora da pausa chegava NESTA tela, o KDS anunciava "iFood reabriu" e
// apitava antes de a leitura do servidor voltar — e a pausa tinha sido prorrogada noutra tela. Agora o canal que sai da
// faixa só porque o relógio daqui passou espera a leitura nova; o que o servidor já tirou da lista é anunciado na hora.
export function classificarReabertos(
  sairam: CanalPausadoNoKds[],
  doServidor: CanalPausadoNoKds[],
): { anunciar: CanalPausadoNoKds[]; conferir: CanalPausadoNoKds[] } {
  const anunciar: CanalPausadoNoKds[] = [];
  const conferir: CanalPausadoNoKds[] = [];
  for (const c of sairam) (doServidor.some((x) => x.canal === c.canal) ? conferir : anunciar).push(c);
  return { anunciar, conferir };
}
/** Depois da leitura do servidor: dos que esperavam, os que reabriram de verdade (o servidor não tem pausa ativa deles). */
export function reabertosConferidos(
  aConferir: CanalPausadoNoKds[],
  doServidor: CanalPausadoNoKds[],
  agoraMs: number,
  avisoMinutos: number,
): CanalPausadoNoKds[] {
  return aConferir.filter((c) => !doServidor.some((x) => x.canal === c.canal && faixaDaPausa(x, agoraMs, avisoMinutos)));
}

// O "CIENTE" DO CANCELADO PELO TECLADO (KDS-R1-35): a tela dizia "D-17: cancelado — saiu da tela" mesmo com o Visto
// recusado, e o cartão continuava. O texto segue o resultado de CADA Visto do pedido.
/**
 * O que a resposta do "Ciente" (aviso guardado) ou do "Visto" (cartão alterado/cancelado) faz na tela (KDS-R1-10): o aviso
 * só sai quando o servidor confirmou (`falha` vazia) ou disse que ele já não existe (404 — outra tela confirmou e ele foi
 * embora). Sem rede (status 0/ausente), 409 (mudou depois do que esta tela viu) e 5xx: o aviso FICA, com o motivo — antes
 * a tela o tirava, a chamada falhava calada e a reconexão o devolvia.
 */
export function efeitoDoCiente(falha?: { status?: unknown; message?: unknown } | null): { tirar: boolean; motivo?: string } {
  if (!falha || falha.status === 404) return { tirar: true };
  return { tirar: false, motivo: typeof falha.message === 'string' && falha.message ? falha.message : 'sem resposta do servidor' };
}

/**
 * O "Ciente" de um aviso GUARDADO (o do rodapé que veio do servidor — mig 412) — auditoria do KDS, rodada 1 de 03/12/2026,
 * KDS-R1-47. Diferente do Visto do cartão (`efeitoDoCiente`): o servidor responde 200 também quando OUTRA tela já deu o
 * Ciente (`jaEstava`), então o 404 não quer dizer "confirmado noutra tela" — quer dizer que o servidor NÃO TEM o aviso (a
 * gravação dele falhou quando foi às telas e não deu para gravar de novo). Antes a tela dizia "Ciente" e tirava o aviso, as
 * outras telas seguiam com ele e nenhuma confirmação ficava gravada.
 *  · `registrado`: o servidor gravou (ou já tinha) a confirmação — o aviso sai daqui e das outras telas: "Ciente".
 *  · `soNestaTela`: 404 — o aviso existe só nas telas. Sai DESTA tela (o toque não fica preso num aviso que ninguém pode
 *    confirmar), mas a tela diz que o Ciente NÃO foi registrado nem vale para as outras.
 *  · `fica`: sem rede, 503 (o servidor ainda não conseguiu guardar o aviso), 5xx, 409 — nada foi registrado: o aviso fica,
 *    com o motivo, para tocar de novo.
 */
export type EfeitoDoCienteDoAviso =
  | { resultado: 'registrado' }
  | { resultado: 'soNestaTela' }
  | { resultado: 'fica'; motivo: string };
export function efeitoDoCienteDoAviso(falha?: { status?: unknown; message?: unknown } | null): EfeitoDoCienteDoAviso {
  if (!falha) return { resultado: 'registrado' };
  if (falha.status === 404) return { resultado: 'soNestaTela' };
  return { resultado: 'fica', motivo: typeof falha.message === 'string' && falha.message ? falha.message : 'sem resposta do servidor' };
}

/** O aviso curto depois do "Ciente" de um aviso guardado (o que a tela diz em cada resultado — KDS-R1-47). */
export function textoDoCienteDoAviso(nome: string, ef: EfeitoDoCienteDoAviso): { texto: string; erro: boolean } {
  if (ef.resultado === 'registrado') return { texto: `Ciente: ${nome}`, erro: false };
  if (ef.resultado === 'soNestaTela')
    return { texto: `Tirado só desta tela: o servidor não tem este aviso guardado, o Ciente não foi registrado — ${nome}`, erro: true };
  return { texto: `Não confirmei o Ciente: ${ef.motivo.replace(/\.+$/, '')}. Tente de novo.`, erro: true };
}

/**
 * A troca dos destinos de produção do produto FALHOU (KDS-R2-06): o servidor desfaz tudo (transação) e o destino que
 * funcionava continua — mas a tela seguia mostrando a seleção NÃO salva ("Montagem" marcada, o servidor com "Chapa"). Agora
 * a seleção volta à que o servidor tem: a relida (`relidos`, a lista de `destinosProduto`) ou, se nem a releitura veio, a
 * última que esta tela sabe salva (`salvos`).
 */
export function destinosDepoisDaFalha(relidos: unknown, salvos: string[], motivo: string): { selecao: string[]; mensagem: string } {
  const lista = Array.isArray(relidos)
    ? relidos.map((d: any) => (typeof d?.equipamentoId === 'string' ? d.equipamentoId : null)).filter((x): x is string => !!x)
    : null;
  return {
    selecao: lista ?? [...salvos],
    mensagem: `Nada mudou: o destino de produção continua o de antes. ${motivo}`.trim(),
  };
}

export function resultadoDoCiente(ident: string, oks: boolean[]): { texto: string; erro: boolean } {
  return oks.length && oks.every(Boolean)
    ? { texto: `${ident}: cancelado — saiu da tela`, erro: false }
    : { texto: `${ident}: não confirmei o cancelamento. Tente de novo.`, erro: true };
}

/**
 * A leitura dos pendentes veio CHEIA (o limite do servidor, 50)? Então pode haver mais guardados esperando o "Ciente" — a tela
 * relê depois de cada Ciente confirmado (auditoria do KDS, rodada 3, KDS-R3-05: 51 urgentes da Chapa, a 1ª leitura trouxe 50,
 * os 50 levaram Ciente e o rodapé ficou vazio com o 51º sem Ciente, até a próxima reconexão).
 */
export function leituraNoLimite(lidos: number, limite: number): boolean {
  return Number.isFinite(lidos) && Number.isFinite(limite) && limite > 0 && lidos >= limite;
}

/**
 * O aviso do "Finalizar todos" (auditoria do KDS, rodada 3, KDS-R3-04): a tela dizia "N pedidos finalizados" com o número de
 * ETAPAS que o servidor andou — um cartão que passou por 3 etapas virava "3 pedidos finalizados", e o cartão que a trava do
 * cliente segurou em preparo virava "1 pedido finalizado". Agora conta CARTÕES, pelo resultado de cada um que o servidor
 * devolve: finalizados (concluídos ou cancelados), os que seguiram para a próxima estação e os que FICARAM na tela, com o
 * motivo. `erro` = nenhum saiu e algum ficou. Resposta sem as contagens (servidor antigo): o texto não inventa número.
 */
export function avisoDoFinalizar(r: any): { texto: string; erro: boolean } {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const concluidos = num(r?.concluidos);
  const encaminhados = num(r?.encaminhados);
  const parados = num(r?.parados);
  if (concluidos === null || encaminhados === null || parados === null) return { texto: 'Pedidos enviados para finalizar.', erro: false };
  // Rodada 4 (KDS-R3-04): o cartão CANCELADO no meio do lote (o canal cancelou antes do 1º avanço) não é "finalizado" — tem o
  // rótulo próprio. "Finalizados" são só os concluídos.
  const cancelados = num(r?.cancelados) ?? 0;
  const finalizados = concluidos;
  const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
  const partes: string[] = [];
  if (finalizados) partes.push(plural(finalizados, 'pedido finalizado', 'pedidos finalizados'));
  if (cancelados) partes.push(plural(cancelados, 'pedido estava cancelado (saiu da tela)', 'pedidos estavam cancelados (saíram da tela)'));
  if (encaminhados) partes.push(plural(encaminhados, 'seguiu para a próxima estação', 'seguiram para a próxima estação'));
  if (parados) {
    const motivos = [
      ...new Set(
        (Array.isArray(r?.resultados) ? r.resultados : [])
          .filter((x: any) => x?.situacao === 'parado' && typeof x?.motivo === 'string' && x.motivo)
          .map((x: any) => String(x.motivo).replace(/\.$/, '')),
      ),
    ].slice(0, 2);
    partes.push(`${plural(parados, 'ficou na tela', 'ficaram na tela')}${motivos.length ? `: ${motivos.join('; ')}` : ''}`);
  }
  if (!partes.length) return { texto: 'Nenhum pedido para finalizar.', erro: false };
  return { texto: partes.join(' · '), erro: parados > 0 && finalizados + cancelados + encaminhados === 0 };
}

/**
 * Quantos cartões o "Finalizar todos" manda por pedido ao servidor (auditoria do KDS, prompt único, KDS-R1-51): o servidor
 * cortava a lista em 500 sem dizer e o 501º ficava em preparo, fora da resposta. Agora ele recusa acima do limite e a tela
 * manda em partes. O MESMO número de `backend/src/modules/producao-pedido/finalizar-todos.ts` (o `check:kds` compara).
 */
export const LIMITE_DO_FINALIZAR = 500;

/**
 * O cartão como esta tela o mostra, para o "Finalizar todos" (KDS-R1-43): a etapa (`de`), a estação (`destino`) e a revisão do
 * conteúdo. O servidor confere as três no 1º avanço — o cartão que outra tela iniciou (ou passou adiante, ou alterou) depois
 * da leitura fica onde está e volta como "parado", em vez de ir a "entregue" sem ninguém ver.
 */
export function cartaoVistoNoFinalizar(p: any): { id: string; de: string; destino: string | null; revisao: string | null } {
  return {
    id: String(p?.id ?? ''),
    de: String(p?.status ?? ''),
    destino: typeof p?.destinoEquipamentoId === 'string' && p.destinoEquipamentoId ? p.destinoEquipamentoId : null,
    revisao: revisaoDoCartao(p),
  };
}

/** A lista em partes de até `tamanho` (a última com o resto); nunca uma parte vazia. */
export function emPartes<T>(lista: T[], tamanho: number): T[][] {
  const n = Math.max(1, Math.floor(tamanho) || 1);
  const partes: T[][] = [];
  for (let i = 0; i < lista.length; i += n) partes.push(lista.slice(i, i + n));
  return partes;
}

/**
 * Junta as respostas das partes do "Finalizar todos" numa só, no formato que `avisoDoFinalizar` lê: as contagens somadas e os
 * resultados de todos os cartões. Resposta sem as contagens (servidor antigo) deixa a soma sem elas — o aviso não inventa número.
 */
export function somarFinalizar(a: any, b: any): any {
  if (!a) return b;
  if (!b) return a;
  const soma = (k: string) =>
    typeof a?.[k] === 'number' && typeof b?.[k] === 'number' ? a[k] + b[k] : undefined;
  return {
    ok: !!a?.ok && !!b?.ok,
    avancados: soma('avancados'),
    cartoes: soma('cartoes'),
    concluidos: soma('concluidos'),
    cancelados: soma('cancelados'),
    encaminhados: soma('encaminhados'),
    parados: soma('parados'),
    resultados: [...(Array.isArray(a?.resultados) ? a.resultados : []), ...(Array.isArray(b?.resultados) ? b.resultados : [])],
  };
}
