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

/**
 * A consulta RODOU e não trouxe a lista — rede, erro HTTP ou corpo sem a lista — e quem consultou já anotou a causa no log e
 * devolveu `null` em vez de lançar (o `listarDesde` do Cardápio Web). Achado do vigia de 10/12/2026: o `sincronizar` lançava
 * um `Error` comum e o poller o registrava como ERRO na hora, com o stack, mesmo com o cursor mantido e a próxima volta (30 s)
 * relendo a janela. Conta na MESMA sequência das passageiras: aviso, e erro só com a loja 5 min sem leitura.
 */
export class CanalSemLeituraValida extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'CanalSemLeituraValida';
  }
}

/** A falha que a próxima volta pode resolver sozinha: a de REDE, a resposta recusada do canal ou a leitura sem a lista. */
export function ehFalhaPassageira(e: unknown): boolean {
  if (ehFalhaDeRede(e)) return true;
  for (let x: any = e, i = 0; x && i < 5; x = x.cause, i++)
    if (x?.name === 'RespostaRecusadaDoCanal' || x?.name === 'CanalSemLeituraValida') return true;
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
type Seguidas = { inicio: number; vezes: number; erroEm: number | null; motivo: string };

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
    const causa = causaDeRede(e);
    this.contar(chave, prefixo, causa ? `${mensagem} (${causa})` : mensagem, agora);
  }

  /**
   * A volta que RODOU e não trouxe leitura válida, sem exceção a classificar (INT-R4-10, auditoria de Integrações, rodada 4):
   * a lista do Anota Aí que veio pela metade, a conferência da 99 em que nenhum detalhe respondeu. Conta na MESMA sequência
   * das falhas passageiras (o erro dos 5 min e a recuperação valem iguais).
   */
  semLeituraValida(chave: string, prefixo: string, motivo: string, agora = Date.now()): void {
    this.contar(chave, prefixo, motivo, agora);
  }

  /**
   * A volta em que a loja NÃO foi consultada porque o canal pediu para esperar (INT-R4-09, o `Retry-After` do 429): não é
   * tentativa (não soma) nem resposta (não zera), mas o relógio da sequência segue. Antes só a consulta conferia a idade:
   * com 300 s de espera pedidos aos 4 min de falhas, a próxima consulta era no 9º minuto e o erro dos 5 min não saía.
   */
  semConsultar(chave: string, prefixo: string, agora = Date.now()): void {
    const s = this.seguidas.get(chave);
    if (s) this.avisarSeDurou(s, prefixo, `esperando o tempo que o canal pediu; a última falha: ${s.motivo}`, agora);
  }

  private contar(chave: string, prefixo: string, motivo: string, agora: number): void {
    const s = this.seguidas.get(chave) ?? { inicio: agora, vezes: 0, erroEm: null, motivo };
    s.vezes++;
    s.motivo = motivo;
    this.seguidas.set(chave, s);
    if (this.avisarSeDurou(s, prefixo, motivo, agora)) return;
    this.registro.warn(`${prefixo}: falha passageira (${s.vezes}ª seguida; tenta de novo na próxima volta) — ${motivo}`);
  }

  /** O ERRO da sequência: aos 5 min da primeira falha, repetido a cada 30 min enquanto durar. Devolve se registrou. */
  private avisarSeDurou(s: Seguidas, prefixo: string, motivo: string, agora: number): boolean {
    const durando = agora - s.inicio;
    const repetir = s.erroEm === null ? durando >= POLLER_ERRO_APOS_MS : agora - s.erroEm >= POLLER_REPETE_ERRO_MS;
    if (!repetir) return false;
    s.erroEm = agora;
    this.registro.error(`${prefixo}: sem resposta há ${Math.floor(durando / 60000)} min (${s.vezes} tentativas seguidas) — ${motivo}`);
    return true;
  }

  funcionou(chave: string, prefixo: string, agora = Date.now()): void {
    const s = this.seguidas.get(chave);
    if (!s) return;
    this.seguidas.delete(chave);
    this.registro.log(`${prefixo}: voltou a responder depois de ${s.vezes} falha(s) seguida(s) em ${Math.round((agora - s.inicio) / 1000)} s`);
  }
}
