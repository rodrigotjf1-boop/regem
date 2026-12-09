// O PISO DA RESPOSTA — "nunca instantâneo" (Q7 do `docs/plano-atendente-qualidade.md`). O dono, 29/11/2026: "o tempo de
// resposta é importante, porém não pode parecer nada instantâneo: o ícone de gravando ou escrevendo faz o cliente aguardar e
// dá mais sensação de atendimento humanizado". E em 09/12/2026, com a VPS e a API no Brasil e os fluxos do n8n desligados:
// um tempo mínimo pelo tamanho da resposta, com o "digitando", contado da mensagem do cliente; áudio fora; menor com o
// cliente impaciente.
//
// Medido na produção em 09/12/2026 (3 dias, 217 respostas do atendente, só números): a resposta tem 173 letras na mediana
// (p90: 328), e o atendente leva 2,8 s (p10), 5,2 s (p50) e 8,7 s (p90) DEPOIS da junção das mensagens (3 s —
// `ROBO_JUNTAR_MS`). A conta: 2,5 s + 35 ms por letra, até 10 s (a meta do p50 da A2 em `docs/plano-atendente-no-regem.md`):
// 40 letras = 3,9 s; 100 = 6 s; 173 = 8,6 s; daí em diante, 10 s. O cliente impaciente (a régua da triagem, Q7b) recebe a
// resposta curta mais cedo: 1,5 s + 10 ms por letra, até 4 s.
//
// O relógio começa na ÚLTIMA mensagem do cliente (o `timestamp` da Meta e da Evolution, em segundos; na junção, vale o da
// mais nova): a junção e o tempo da IA já contam, e só se espera o que falta. A hora vem cortada no segundo — o piso pode
// sair até 1 s mais curto, nunca mais longo. Sem a hora, com ela velha (mais de 2 min: a resposta retomada depois de um
// reinício) ou no futuro (relógio de fora adiantado), não há piso: a resposta sai como antes.
//
// `ATENDENTE_PISO=0` desliga (sem deploy de código; vazia = ligado).

export interface ReguaDoPiso {
  baseMs: number;
  porLetraMs: number;
  tetoMs: number;
}

export const PISO: ReguaDoPiso = { baseMs: 2_500, porLetraMs: 35, tetoMs: 10_000 };
export const PISO_DO_IMPACIENTE: ReguaDoPiso = { baseMs: 1_500, porLetraMs: 10, tetoMs: 4_000 };

/** A hora da mensagem do cliente mais velha que isto não conta (a resposta retomada depois de um reinício). */
export const IDADE_MAXIMA_DA_HORA_MS = 120_000;
/** A hora da mensagem até 5 s no futuro ainda vale (o relógio da Meta ou do celular um pouco à frente). */
const FUTURO_ACEITO_MS = 5_000;

export function pisoDesligado(): boolean {
  return String(process.env.ATENDENTE_PISO ?? '').trim() === '0';
}

/** O tempo mínimo da resposta, em ms, contado da mensagem do cliente. Letra = caractere (o emoji conta como um). */
export function pisoDaResposta(texto: unknown, impaciente: boolean): number {
  const r = impaciente ? PISO_DO_IMPACIENTE : PISO;
  const letras = Array.from(String(texto ?? '').trim()).length;
  return Math.min(r.tetoMs, r.baseMs + r.porLetraMs * letras);
}

/** A hora da mensagem do cliente em ms, ou null: aceita segundos (Meta, Evolution) e ms; zero, vazio e lixo = null. */
export function horaDaMensagem(timestamp: unknown): number | null {
  const n = Number(typeof timestamp === 'string' ? timestamp.trim() : timestamp);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n >= 1e12 ? n : n * 1000;
}

/**
 * Quanto ainda falta esperar (ms) antes de mandar a resposta de TEXTO: o piso contado da mensagem do cliente menos o que já
 * passou. 0 = mandar já (o tempo já passou do piso, sem a hora, hora fora do plausível ou piso desligado). Nunca passa do teto.
 */
export function esperaDoPiso(p: { texto: unknown; impaciente: boolean; timestamp: unknown; agoraMs: number }): number {
  if (pisoDesligado()) return 0;
  const desde = horaDaMensagem(p.timestamp);
  if (desde === null) return 0;
  const idade = p.agoraMs - desde;
  if (idade > IDADE_MAXIMA_DA_HORA_MS || idade < -FUTURO_ACEITO_MS) return 0;
  const falta = desde + pisoDaResposta(p.texto, p.impaciente) - p.agoraMs;
  return Math.max(0, Math.min(Math.round(falta), PISO.tetoMs));
}

let dormir: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera o que falta do piso (nunca lança). Devolve quanto esperou. */
export async function esperarOPiso(p: { texto: unknown; impaciente: boolean; timestamp: unknown; agoraMs?: number }): Promise<number> {
  const ms = esperaDoPiso({ ...p, agoraMs: p.agoraMs ?? Date.now() });
  if (ms <= 0) return 0;
  try {
    await dormir(ms);
  } catch {
    /* o piso é enfeite: sem ele, a resposta sai igual */
  }
  return ms;
}

/** Só para teste: troca a espera (a de verdade é o `setTimeout`). */
export function trocarDormirDoPiso(f: ((ms: number) => Promise<void>) | null): void {
  dormir = f ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
}
