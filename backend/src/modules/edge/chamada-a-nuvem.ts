// A CHAMADA DO PAINEL DO SERVIDOR DA LOJA À NUVEM (EDGE-R1-70, auditoria do Edge, rodada 1 do prompt único — 04/12/2026).
//
// O botão "Verificar atualização" (Configurações › Servidor local) fazia UM `fetch` solto, sem prazo e sem nova tentativa: a
// primeira falha passageira de resolução do nome (EAI_AGAIN) virava "falha, sem atualização" — e o sync-daemon, na mesma rede,
// tentava de novo e achava a versão. Agora as chamadas do painel à nuvem seguem a MESMA política de rede do daemon
// (`backend/edge/rede-regras.mjs`, 1.30.16 — ERR-621, V121):
//   • um agente só, com a conexão aberta 60 s sem uso e 3 s para abrir, em HTTP/1.1 (`opcoesDoAgente`);
//   • a falha na ABERTURA (o pedido nem saiu: prazo de abertura, recusa, rede, nome que não resolve) tenta de novo NA HORA —
//     vale até para o envio (POST);
//   • a leitura (GET) também tenta de novo na falha passageira e no 502/503/504 do gateway, com 0,6 s × n de pausa; o envio
//     (POST) que saiu e não teve resposta NÃO se repete (o daemon também não — ERR-278);
//   • o PRAZO É TOTAL (V106): cada tentativa recebe só o que sobrou dele; a pausa que não cabe no que sobrou não acontece.
// As três regras (`opcoesDoAgente`, `ehFalhaDeAbertura`, `pausaAntesDeTentarDeNovo`) são CÓPIA das do `rede-regras.mjs` (o daemon
// é ESM e roda fora da API); o `painel-r1.spec.ts` confere as duas na MESMA tabela de casos e o texto das expressões (V74).
import { Agent, fetch as fetchDoUndici, type FormData } from 'undici';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const KEEPALIVE_PADRAO_MS = 60000;
export const ABERTURA_PADRAO_MS = 3000;
/** Tentativas por chamada (o mesmo padrão do daemon, `SYNC_FETCH_RETRIES`). */
export const TENTATIVAS_PADRAO = 3;

function numeroEntre(valor: unknown, padrao: number, minimo: number, maximo: number): number {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return padrao;
  return Math.min(maximo, Math.max(minimo, Math.round(n)));
}

/** As opções do `Agent` do undici — cópia de `rede-regras.mjs › opcoesDoAgente`. */
export function opcoesDoAgente(env: Record<string, string | undefined> = {}) {
  const keepAlive = numeroEntre(env.SYNC_KEEPALIVE_MS, KEEPALIVE_PADRAO_MS, 1000, 90000);
  const abertura = numeroEntre(env.SYNC_CONEXAO_MS, ABERTURA_PADRAO_MS, 1000, 30000);
  // allowH2: false nos dois níveis = HTTP/1.1, como no daemon (o undici 8 oferece o HTTP/2 por padrão; ver rede-regras.mjs).
  return { allowH2: false, keepAliveTimeout: keepAlive, keepAliveMaxTimeout: keepAlive, connect: { timeout: abertura, allowH2: false } };
}

/** A falha foi na ABERTURA da conexão (o pedido nem saiu)? — cópia de `rede-regras.mjs › ehFalhaDeAbertura`. */
export function ehFalhaDeAbertura(causa: unknown): boolean {
  return /UND_ERR_CONNECT_TIMEOUT|Connect Timeout Error|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ENOTFOUND/i.test(String(causa ?? ''));
}

/** Quanto esperar antes da próxima tentativa — cópia de `rede-regras.mjs › pausaAntesDeTentarDeNovo`. */
export function pausaAntesDeTentarDeNovo(causa: unknown, tentativa: number): number {
  return ehFalhaDeAbertura(causa) ? 0 : 600 * Math.max(1, Number(tentativa) || 1);
}

/** A causa real de uma falha do fetch (o undici aninha em `cause`) — como o `causaErro` do sync-daemon a escreve. */
export function causaDoErro(e: unknown): string {
  const partes: string[] = [];
  let atual: any = e;
  for (let i = 0; i < 5 && atual; i++) {
    const cod = atual.code || atual.errno || (atual.name && atual.name !== 'Error' ? atual.name : '');
    const msg = atual.message ? String(atual.message).slice(0, 140) : '';
    const t = [cod, msg].filter(Boolean).join(' ');
    if (t && !partes.includes(t)) partes.push(t);
    atual = atual.cause;
  }
  return partes.join(' <- ') || String(e);
}

/** Erro de rede passageiro (vale tentar de novo uma LEITURA) — a mesma lista do `ehTransitorio` do sync-daemon. */
export function ehTransitorio(causa: string): boolean {
  return /fetch failed|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR|socket hang up|other side closed|aborted due to timeout|operation was aborted|TimeoutError/i.test(causa);
}

const GATEWAY_5XX = new Set([502, 503, 504]);

export type RespostaDaNuvem = { ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> };
/**
 * O que vai no corpo: texto (o JSON já escrito) ou um formulário com arquivo. O formulário é o `FormData` do PACOTE `undici`: o `fetch`
 * dele não reconhece o global do Node e mandaria o texto "[object FormData]". Ele se lê de novo a cada tentativa: a que falhou na
 * abertura não gasta o arquivo. Com ele, o `content-type` fica por conta do `fetch` (é lá que vai a divisão das partes).
 */
export type CorpoDaChamada = string | FormData;
export type PedidoDaNuvem = { method: 'GET' | 'POST'; headers: Record<string, string>; body?: CorpoDaChamada; signal: AbortSignal };
/** Quem leva o pedido (o spec troca por um falso; na API, o fetch do undici com o agente único). */
export type Transporte = (url: string, pedido: PedidoDaNuvem) => Promise<RespostaDaNuvem>;

let agente: Agent | null = null;
/** O agente ÚNICO das chamadas do painel à nuvem (criado na primeira chamada; nada roda ao importar). */
function agenteDaNuvem(): Agent {
  if (!agente) agente = new Agent(opcoesDoAgente(process.env));
  return agente;
}
export const transportePadrao: Transporte = (url, pedido) =>
  fetchDoUndici(url, { ...pedido, dispatcher: agenteDaNuvem() }) as unknown as Promise<RespostaDaNuvem>;

/** Nenhuma tentativa teve resposta: a causa da última e quantas foram. */
export class ErroDaNuvem extends Error {
  constructor(
    readonly causa: string,
    readonly tentativas: number,
  ) {
    super(`${causa} (${tentativas} tentativa${tentativas === 1 ? '' : 's'})`);
    this.name = 'ErroDaNuvem';
  }
}

export type OpcoesDaChamada = {
  metodo?: 'GET' | 'POST';
  headers?: Record<string, string>;
  corpo?: CorpoDaChamada;
  /** O prazo TOTAL, somadas as tentativas e as pausas (V106). */
  prazoTotalMs: number;
  tentativas?: number;
  transporte?: Transporte;
  /** Relógio monotônico (o spec controla). */
  relogio?: () => number;
  esperar?: (ms: number) => Promise<void>;
};

/**
 * Chama a nuvem com a política de rede do servidor da loja. Devolve a resposta HTTP (inclusive 4xx/5xx — quem chama confere
 * `ok`); lança `ErroDaNuvem` quando nenhuma tentativa teve resposta dentro do prazo total.
 */
export async function chamarANuvem(url: string, o: OpcoesDaChamada): Promise<{ resposta: RespostaDaNuvem; tentativas: number }> {
  const metodo = o.metodo ?? 'GET';
  const leitura = metodo === 'GET';
  const maximo = Math.max(1, Math.floor(o.tentativas ?? TENTATIVAS_PADRAO));
  const agora = o.relogio ?? (() => performance.now());
  const esperar = o.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const transporte = o.transporte ?? transportePadrao;
  const fim = agora() + Math.max(0, o.prazoTotalMs);
  let causa = '';
  let tentativa = 0;
  while (tentativa < maximo) {
    const restante = Math.floor(fim - agora());
    if (restante <= 0) {
      causa = causa ? `${causa} <- prazo total esgotado` : 'prazo total esgotado';
      break;
    }
    tentativa++;
    const sinal = AbortSignal.timeout(restante);
    try {
      const resposta = await transporte(url, { method: metodo, headers: o.headers ?? {}, body: o.corpo, signal: sinal });
      if (leitura && GATEWAY_5XX.has(resposta.status) && tentativa < maximo) {
        const pausa = 600 * tentativa;
        // Sem tempo para a pausa e outra tentativa: fica esta resposta (quem chama vê o 5xx).
        if (fim - agora() <= pausa) return { resposta, tentativas: tentativa };
        causa = `HTTP ${resposta.status} (gateway)`;
        await esperar(pausa);
        continue;
      }
      return { resposta, tentativas: tentativa };
    } catch (e) {
      // Quem cortou foi o NOSSO prazo (a tentativa recebeu tudo o que sobrava): a causa diz isso, não o código do DOMException.
      if (sinal.aborted) {
        causa = `prazo total esgotado (a nuvem não respondeu em ${Math.round(o.prazoTotalMs / 100) / 10} s)`;
        break;
      }
      causa = causaDoErro(e);
      // A abertura falhou (o pedido nem saiu): nova tentativa na hora, inclusive o envio. Leitura: também na falha passageira.
      if (!ehFalhaDeAbertura(causa) && !(leitura && ehTransitorio(causa))) break;
      if (tentativa >= maximo) break;
      const pausa = pausaAntesDeTentarDeNovo(causa, tentativa);
      if (pausa) {
        if (fim - agora() <= pausa) {
          causa = `${causa} <- prazo total esgotado`;
          break;
        }
        await esperar(pausa);
      }
    }
  }
  throw new ErroDaNuvem(causa || 'sem resposta', tentativa);
}
