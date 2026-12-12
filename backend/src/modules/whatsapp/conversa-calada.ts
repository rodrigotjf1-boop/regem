/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA CALADA (o papo fora do assunto, 12/12/2026 — `atendente/fora-do-assunto.ts`): depois da despedida, a mensagem nova
// do cliente que segue fora do assunto fica sem resposta. Aqui só o ENFEITE da chegada: a conversa calada não mostra
// "digitando…" (o cliente veria o indicador e nenhuma mensagem) — a mensagem fica só como lida. Quem decide calar é o atendente,
// pela memória da conversa no banco; esta marca é uma dica em memória deste processo (como o "digitando" renovado), com validade:
// perdida num reinício, a conversa mostra o "digitando" e o atendente para o indicador ao se calar (`encerrarSemTexto`).

/** A mesma janela da memória do atendente (`TETOS.memoriaHoras`): depois dela, a conversa recomeça do zero. */
const VALE_MS = 6 * 60 * 60 * 1000;
/** Teto de conversas guardadas (o processo nunca cresce sem limite): a mais velha sai. */
const TETO = 5_000;

const caladas = new Map<string, number>();
let relogio: () => number = () => Date.now();

const chave = (tenantId: unknown, telefone: unknown) => `${String(tenantId ?? '')}:${String(telefone ?? '').replace(/\D/g, '')}`;
const valida = (tenantId: unknown, telefone: unknown) => !!String(tenantId ?? '').trim() && /\d/.test(String(telefone ?? ''));

function limparVencidas(): void {
  const agora = relogio();
  for (const [k, ate] of caladas) if (ate <= agora) caladas.delete(k);
}

/** Marca (ou renova) a conversa como calada. Nunca lança. */
export function marcarCalada(tenantId: unknown, telefone: unknown): void {
  if (!valida(tenantId, telefone)) return;
  limparVencidas();
  const k = chave(tenantId, telefone);
  caladas.delete(k);
  while (caladas.size >= TETO) {
    const maisVelha = caladas.keys().next().value;
    if (maisVelha === undefined) break;
    caladas.delete(maisVelha);
  }
  caladas.set(k, relogio() + VALE_MS);
}

/** Tira a marca (o atendente voltou a responder). Diz se a conversa estava calada. Nunca lança. */
export function desmarcarCalada(tenantId: unknown, telefone: unknown): boolean {
  if (!valida(tenantId, telefone)) return false;
  const k = chave(tenantId, telefone);
  const ate = caladas.get(k);
  caladas.delete(k);
  return ate != null && ate > relogio();
}

/** A conversa está calada agora? (a chegada da mensagem não mostra o "digitando"). */
export function estaCalada(tenantId: unknown, telefone: unknown): boolean {
  if (!valida(tenantId, telefone)) return false;
  const k = chave(tenantId, telefone);
  const ate = caladas.get(k);
  if (ate == null) return false;
  if (ate <= relogio()) {
    caladas.delete(k);
    return false;
  }
  return true;
}

/** Só para os testes: o relógio e a limpeza. */
export const __testeDaConversaCalada = {
  usarRelogio(f: () => number): void {
    relogio = f;
  },
  limpar(): void {
    caladas.clear();
    relogio = () => Date.now();
  },
  tamanho: (): number => caladas.size,
};
