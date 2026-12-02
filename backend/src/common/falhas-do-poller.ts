import { AppError } from './errors/app-error';
import { ErrorCodes } from './errors/error-codes';
import { causaDeRede } from './causa-de-rede';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quanto tempo o canal pode ficar sem responder antes de virar ERRO na telemetria. */
export const POLLER_ERRO_APOS_MS = 5 * 60 * 1000;
/** Enquanto continua sem responder, o erro se repete a cada tanto (o console vê que segue). */
export const POLLER_REPETE_ERRO_MS = 30 * 60 * 1000;

/**
 * A falha é de REDE (o canal não respondeu a tempo ou a conexão caiu)? É a que passa sozinha: a
 * próxima volta do poller (30 s) tenta de novo. Erro de código, de banco ou resposta recusada não é.
 */
export function ehFalhaDeRede(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 5; x = x.cause, i++) {
    if (x?.name === 'TimeoutError' || x?.name === 'AbortError') return true;
    if (x instanceof AppError && x.code === ErrorCodes.EXTERNAL_SERVICE_TIMEOUT) return true;
    // Pelo nome, não por `instanceof`: o TypeError do fetch nasce no contexto interno do Node (no
    // jest, outro "realm"), e o `instanceof TypeError` do nosso código dá falso.
    if (x?.name === 'TypeError' && x.message === 'fetch failed') return true;
  }
  return false;
}

/**
 * O canal RESPONDEU, mas não com o que se pediu (INT-R3-03, auditoria de Integrações, 01/12/2026): o limite de requisições
 * (429), um erro HTTP (401, 403, 5xx) ou um 200 sem a lista de eventos. Antes a consulta do iFood devolvia lista vazia nesses
 * casos e o poller contava "voltou a responder" — o 429 no meio de uma sequência de tempos esgotados zerava o contador e o
 * erro dos 5 min só voltava na 13ª volta. Agora quem consulta LANÇA este erro (com o código e, no 429, a espera pedida) e o
 * poller o conta na MESMA sequência das falhas de rede: o contador só zera com uma leitura válida (204 ou a lista).
 */
export class RespostaRecusadaDoCanal extends Error {
  constructor(
    mensagem: string,
    readonly status: number,
    /** No 429: quanto esperar antes de consultar esta loja de novo (`Retry-After`, ou o padrão). */
    readonly esperaMs: number | null = null,
  ) {
    super(mensagem);
    this.name = 'RespostaRecusadaDoCanal';
  }
}

/** A falha que a próxima volta pode resolver sozinha: a de REDE ou a resposta recusada do canal (conta na sequência). */
export function ehFalhaPassageira(e: unknown): boolean {
  if (ehFalhaDeRede(e)) return true;
  for (let x: any = e, i = 0; x && i < 5; x = x.cause, i++) if (x?.name === 'RespostaRecusadaDoCanal') return true;
  return false;
}

/** Sem o `Retry-After` (ou ilegível), a loja limitada espera uma volta a mais antes da próxima consulta. */
export const ESPERA_PADRAO_DO_LIMITE_MS = 60_000;

/**
 * A espera que o canal pediu no 429 (`Retry-After`: segundos ou data HTTP, RFC 9110 §10.2.3). Ausente ou ilegível = o
 * padrão; nunca mais que os 5 min do alerta (um cabeçalho exagerado não para a loja por uma hora).
 */
export function esperaPedidaPeloCanal(retryAfter: string | null | undefined, agora = Date.now()): number {
  const v = String(retryAfter ?? '').trim();
  let ms = NaN;
  if (/^\d+$/.test(v)) ms = Number(v) * 1000;
  else if (v) {
    const t = Date.parse(v);
    if (Number.isFinite(t)) ms = t - agora;
  }
  if (!Number.isFinite(ms)) return ESPERA_PADRAO_DO_LIMITE_MS;
  return Math.min(Math.max(ms, 0), POLLER_ERRO_APOS_MS);
}

type Registro = { error(m: string, stack?: string): void; warn(m: string): void; log(m: string): void };
type Seguidas = { inicio: number; vezes: number; erroEm: number | null };

/**
 * O que o poller de um canal (iFood, 99Food, Anota AI…) faz com a falha de uma loja.
 *
 * Antes, todo `catch` virava `logger.error` com o stack: o console da distribuição mostrava como
 * erro o iFood que demorou 10 s numa volta e respondeu 30 s depois, sem dizer o porquê ("Falha de
 * rede ao falar com o serviço externo.", 6 vezes). Agora (ERR-244):
 *  - falha de REDE → aviso com o motivo ("tempo esgotado", "ECONNRESET host"), que fica no log — e a resposta recusada
 *    do canal (`RespostaRecusadaDoCanal`: 429, erro HTTP, 200 sem a lista) entra na MESMA sequência (INT-R3-03);
 *  - a mesma loja sem resposta há 5 min → ERRO na telemetria, repetido a cada 30 min enquanto durar;
 *  - voltou a responder → uma linha dizendo depois de quantas falhas;
 *  - qualquer outra falha → o ERRO de sempre, com o stack, na hora.
 * O estado é deste processo e por loja: um poller por canal, uma volta por vez.
 */
export class FalhasDoPoller {
  private readonly seguidas = new Map<string, Seguidas>();

  constructor(private readonly registro: Registro) {}

  falhou(chave: string, prefixo: string, e: any, agora = Date.now()): void {
    const mensagem = e?.message ?? String(e);
    if (!ehFalhaPassageira(e)) {
      this.registro.error(`${prefixo}: ${mensagem}`, e?.stack);
      return;
    }
    const s = this.seguidas.get(chave) ?? { inicio: agora, vezes: 0, erroEm: null };
    s.vezes++;
    this.seguidas.set(chave, s);
    const causa = causaDeRede(e);
    const motivo = causa ? `${mensagem} (${causa})` : mensagem;
    const durando = agora - s.inicio;
    const repetir = s.erroEm === null ? durando >= POLLER_ERRO_APOS_MS : agora - s.erroEm >= POLLER_REPETE_ERRO_MS;
    if (repetir) {
      s.erroEm = agora;
      this.registro.error(`${prefixo}: sem resposta há ${Math.floor(durando / 60000)} min (${s.vezes} tentativas seguidas) — ${motivo}`);
      return;
    }
    this.registro.warn(`${prefixo}: falha passageira (${s.vezes}ª seguida; tenta de novo na próxima volta) — ${motivo}`);
  }

  funcionou(chave: string, prefixo: string, agora = Date.now()): void {
    const s = this.seguidas.get(chave);
    if (!s) return;
    this.seguidas.delete(chave);
    this.registro.log(`${prefixo}: voltou a responder depois de ${s.vezes} falha(s) seguida(s) em ${Math.round((agora - s.inicio) / 1000)} s`);
  }
}
