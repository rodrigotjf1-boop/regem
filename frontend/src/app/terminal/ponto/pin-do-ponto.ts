// O PIN do terminal de ponto conferido no servidor, e o que a tela diz quando não deu — sem React (o
// `check:servidor-local` roda estas funções em Node com um fetch falso).
//
// Defeito do Ponto (auditoria do edge, rodada 5, 01/12/2026): com o navegador com rede e a API fora (sem resposta, 5xx, o
// proxy do servidor da loja reiniciando), a tela dizia "PIN inválido." e mantinha "Servidor online" — o catch tratava
// QUALQUER falha como PIN errado e o indicador só lia `navigator.onLine`. V37: "não li" ≠ "recusado". E o PIN errado (401)
// passava pelo `req` do api.ts, que trata todo 401 como sessão expirada e levava o terminal para /entrar.

export type SessaoDoPin = {
  access_token: string;
  nome?: string;
  matricula?: string | null;
  user?: { colaboradorId?: string };
};
/** `recusado`: o servidor conferiu e disse não. `servidor`: não houve conferência (sem resposta, 5xx, resposta estranha). */
export type FalhaDoPin = { tipo: 'recusado' | 'limite' | 'servidor'; mensagem: string };
export type ResultadoDoPin = { ok: true; sessao: SessaoDoPin } | { ok: false; falha: FalhaDoPin };

export const MSG_PIN_INVALIDO = 'PIN inválido.';
export const MSG_SEM_SERVIDOR = 'Não consegui falar com o servidor — o PIN não foi conferido. Tente de novo em instantes.';
const MSG_LIMITE = 'Muitas tentativas ao mesmo tempo. Tente de novo em instantes.';

function textoDoServidor(m: unknown): string {
  if (typeof m === 'string') return m.trim().slice(0, 200);
  if (Array.isArray(m)) return m.filter((x) => typeof x === 'string').join(' ').trim().slice(0, 200);
  return '';
}

/** O que a tela diz pela resposta de ERRO do servidor (status ≥ 400). */
export function falhaPelaResposta(status: number, mensagem: unknown): FalhaDoPin {
  const texto = textoDoServidor(mensagem);
  if (status === 401) return { tipo: 'recusado', mensagem: MSG_PIN_INVALIDO };
  // 403: o bloqueio por tentativas ("Tente novamente em N minutos") e o acesso bloqueado — o texto do servidor diz qual.
  if (status === 403 || status === 400) return { tipo: 'recusado', mensagem: texto || MSG_PIN_INVALIDO };
  if (status === 429) return { tipo: 'limite', mensagem: texto && !/ThrottlerException/i.test(texto) ? texto : MSG_LIMITE };
  // 5xx (o Next/a API reiniciando, o proxy da loja), 404/408 e o resto: o PIN NÃO foi conferido.
  return { tipo: 'servidor', mensagem: MSG_SEM_SERVIDOR };
}

/** Confere o PIN em `${base}/auth/pin`. Nunca lança: sem resposta no prazo, sem rede ou resposta sem a sessão = `servidor`. */
export async function conferirPin(
  base: string,
  unidadeId: string,
  pin: string,
  buscar: typeof fetch = fetch,
  prazoMs = 15_000,
): Promise<ResultadoDoPin> {
  let res: Response;
  try {
    res = await buscar(`${base}/auth/pin`, {
      method: 'POST',
      // O PIN é do aparelho: a sessão volta no corpo (Bearer), sem cookie.
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unidadeId, pin }),
      signal: AbortSignal.timeout(prazoMs),
    });
  } catch {
    return { ok: false, falha: { tipo: 'servidor', mensagem: MSG_SEM_SERVIDOR } };
  }
  const corpo = (await res.json().catch(() => null)) as (SessaoDoPin & { message?: unknown }) | null;
  if (!res.ok) return { ok: false, falha: falhaPelaResposta(res.status, corpo?.message) };
  // 200 sem a sessão (página de erro de um proxy, portal da rede): não houve conferência.
  if (!corpo || typeof corpo.access_token !== 'string' || !corpo.access_token) {
    return { ok: false, falha: { tipo: 'servidor', mensagem: MSG_SEM_SERVIDOR } };
  }
  return { ok: true, sessao: corpo };
}

/** Falha de chamada da API (marcar o ponto, enviar a foto) que é do SERVIDOR (sem resposta ou 5xx), não uma recusa. */
export function falhaDoServidor(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return status === 0 || status >= 500;
  // O envio da foto lança um Error simples na falha de rede (`uploadFile`).
  return /Sem conexão com o servidor/i.test(String((e as { message?: unknown } | null)?.message ?? ''));
}

/**
 * O indicador do topo e o aviso do rodapé. `servidor`: a última medição da API (true respondeu, false não respondeu, null
 * ainda não medido). "Servidor online" só com a API respondendo — `navigator.onLine` diz só que há rede.
 */
export function estadoDoServidor(navegadorOnline: boolean, servidor: boolean | null) {
  if (!navegadorOnline || servidor === false) return { texto: 'Servidor offline', ok: false, semConexao: true };
  if (servidor === null) return { texto: 'Conferindo o servidor…', ok: false, semConexao: false };
  return { texto: 'Servidor online', ok: true, semConexao: false };
}
