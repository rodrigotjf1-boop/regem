/* eslint-disable @typescript-eslint/no-explicit-any */

// O "DIGITANDO…" RENOVADO (26/11/2026, análise do atendente que demorou mais de 2 min): a Meta tira o indicador em 25 s
// (doc "Typing indicators"), e a resposta do robô leva 34 s na mediana medida na loja piloto (até ~90 s com áudio) — o
// cliente via o "digitando" sumir e ficava no silêncio, achando que ninguém respondia. Agora, enquanto a resposta não sai,
// o indicador é mandado de novo a cada 20 s, até o `responder` parar (`pararDigitando`) ou o teto de 2,5 min (o robô que
// não responde não deixa o cliente vendo "digitando" para sempre). Em memória deste processo, por conversa (empresa +
// telefone), como a junção das mensagens e a resposta em andamento.

const RENOVAR_MS = 20_000;
const TETO_MS = 150_000;

// NA EVOLUTION (a loja por QR — Q7 do `docs/plano-atendente-qualidade.md`, 30/11/2026). Antes, um "digitando" de 10 s e
// nada mais até a resposta (que leva de 12 a 25 s). A presença da Evolution (`POST /chat/sendPresence`, a que o Regem já usa)
// mostra o indicador, espera o `delay` e manda "pausado" no fim (código da Evolution v2: `sendPresence` no serviço do
// Baileys); os valores vêm do Baileys (`WAPresence`: composing, recording, paused…). Por isso: a presença dura DURA_MS e se
// renova a cada CADA_MS — um pouco DEPOIS do "pausado" da anterior (antes, o "pausado" atrasado apagaria a nova). E trocar de
// presença ("digitando" → "gravando", enquanto a voz é gerada) espera o "pausado" da que está no ar chegar.
export const EVOLUTION_DURA_MS = 9_000;
export const EVOLUTION_CADA_MS = 10_000;
const MARGEM_MS = 500;

type Renovacao = {
  /** A renovação (`setInterval`). */
  timer?: ReturnType<typeof setInterval>;
  /** Na Evolution, a espera pelo "pausado" da presença anterior antes de começar (`setTimeout`). */
  espera?: ReturnType<typeof setTimeout>;
  ate: number;
};
const renovando = new Map<string, Renovacao>();
/**
 * Na Evolution, quando chega o "pausado" da última presença mandada a cada conversa — fica depois da resposta (a mensagem
 * seguinte do cliente pode chegar antes dele). Os vencidos saem a cada uso.
 */
const livres = new Map<string, number>();
let relogio: () => number = () => Date.now();

const chave = (tenantId: unknown, telefone: unknown) => `${String(tenantId ?? '')}:${String(telefone ?? '').replace(/\D/g, '')}`;

/**
 * Começa (ou recomeça) a renovar o "digitando…" desta conversa. `mostrar` manda o indicador (já foi mandado uma vez por
 * quem chama). Nunca lança: o indicador é enfeite — sem ele, o robô responde igual.
 */
export function renovarDigitando(tenantId: unknown, telefone: unknown, mostrar: () => void): void {
  const k = chave(tenantId, telefone);
  if (!String(tenantId ?? '') || k.endsWith(':')) return;
  pararDigitando(tenantId, telefone);
  const ate = relogio() + TETO_MS;
  const timer = setInterval(() => {
    if (relogio() >= ate) return pararDigitando(tenantId, telefone);
    try {
      mostrar();
    } catch {
      /* o indicador nunca derruba nada */
    }
  }, RENOVAR_MS);
  // Não segura o processo vivo (desligar o servidor não espera o indicador).
  (timer as any)?.unref?.();
  renovando.set(k, { timer, ate });
}

/**
 * A presença na EVOLUTION ("digitando" ou "gravando"), renovada até a resposta sair (`pararDigitando`) ou o teto: `mostrar`
 * recebe a duração (`EVOLUTION_DURA_MS`) e manda o pedido. Chamar de novo na mesma conversa TROCA a presença: a nova começa
 * depois do "pausado" da que está no ar (`livreEm`) — na hora, se nada está no ar. Nunca lança.
 */
export function renovarNaEvolution(tenantId: unknown, telefone: unknown, mostrar: (ms: number) => void): void {
  const k = chave(tenantId, telefone);
  if (!String(tenantId ?? '') || k.endsWith(':')) return;
  for (const [c, ate] of livres) if (ate <= relogio()) livres.delete(c);
  const livre = livres.get(k) ?? 0;
  pararDigitando(tenantId, telefone);
  const ate = relogio() + TETO_MS;
  const entrada: Renovacao = { ate };
  const uma = () => {
    if (relogio() >= ate) return pararDigitando(tenantId, telefone);
    try {
      mostrar(EVOLUTION_DURA_MS);
      livres.set(k, relogio() + EVOLUTION_DURA_MS);
    } catch {
      /* o indicador nunca derruba nada */
    }
  };
  const comecar = () => {
    entrada.espera = undefined;
    uma();
    entrada.timer = setInterval(uma, EVOLUTION_CADA_MS);
    (entrada.timer as any)?.unref?.();
  };
  const espera = livre > relogio() ? livre - relogio() + MARGEM_MS : 0;
  renovando.set(k, entrada);
  if (espera > 0) {
    entrada.espera = setTimeout(comecar, espera);
    (entrada.espera as any)?.unref?.();
  } else comecar();
}

/** A resposta saiu (ou não vai sair): para de renovar. Sem renovação aberta, não faz nada. */
export function pararDigitando(tenantId: unknown, telefone: unknown): void {
  const k = chave(tenantId, telefone);
  const r = renovando.get(k);
  if (r?.timer) clearInterval(r.timer);
  if (r?.espera) clearTimeout(r.espera);
  renovando.delete(k);
}

/** Só para teste. */
export function renovandoAgora(tenantId: unknown, telefone: unknown): boolean {
  return renovando.has(chave(tenantId, telefone));
}
export function trocarRelogioDoDigitando(r: (() => number) | null): void {
  relogio = r ?? (() => Date.now());
}
export function esquecerDigitando(): void {
  for (const r of renovando.values()) {
    if (r.timer) clearInterval(r.timer);
    if (r.espera) clearTimeout(r.espera);
  }
  renovando.clear();
  livres.clear();
}
