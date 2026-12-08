// O AVISO DE ERRO DO SERVIDOR DA LOJA À NUVEM (`POST /edge/telemetria`) — EDGE-R1-101 (auditoria do Edge, PDF 345cb252, 07/12/2026).
//
// Os três remetentes do servidor da loja — o interceptor do 5xx da API (`telemetria.interceptor.ts`), o erro da tela encaminhado
// (`EdgeService.encaminharErroCliente`) e o `logger.error` (`common/telemetria-logger.ts`) — marcavam a janela de 5 minutos ANTES
// de enviar, por um `fetch` solto que engolia a falha: a primeira tentativa com EAI_AGAIN (o nome da nuvem não resolveu, o pedido
// nem saiu) não chegava, e o MESMO erro repetido dentro dos 5 minutos — com a rede já de volta — não ia (uma tentativa, zero
// recebimentos). Agora:
//   • a rede é o cliente compartilhado do servidor da loja (`chamarANuvem`: o agente único, a abertura que falha tenta de novo na
//     hora, prazo total — V121);
//   • o aviso em andamento fica RESERVADO (o mesmo erro no meio do envio não abre outro) e a janela de 5 minutos começa SÓ quando
//     a nuvem CONFIRMA o recebimento (HTTP 2xx com `{ ok: true }`, o que a rota devolve — V142, V20); sem a confirmação, o
//     próximo igual vai;
//   • duas falhas seguidas (a nuvem fora do ar) espaçam as tentativas — 5 s, 10 s, 15 s… até a janela (`EsperaPorFalha`) — para o
//     erro que se repete a cada requisição não virar uma rajada de chamadas à nuvem; a primeira confirmação zera a espera.
import { EsperaPorFalha } from '../../common/espera-por-falha';
import { chamarANuvem, RespostaDaNuvem, Transporte, transportePadrao } from './chamada-a-nuvem';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A janela em que o mesmo erro (a mesma chave) não é avisado de novo — contada da confirmação. */
export const JANELA_DA_TELEMETRIA_MS = 5 * 60 * 1000;
/** O prazo TOTAL de um aviso (as tentativas da abertura que falha incluídas). */
export const PRAZO_DO_AVISO_MS = 10_000;
/** A primeira espera depois de duas falhas seguidas (cresce um passo a cada falha, até a janela). */
export const ESPERA_INICIAL_MS = 5_000;
/** Acima de tantas chaves guardadas, as que já saíram da janela são esquecidas. */
const LIMPAR_ACIMA_DE = 200;
/** A espera vale para a nuvem inteira (o mesmo destino de todas as chaves). */
const NUVEM = 'nuvem';

/** 'enviado' (a nuvem confirmou), 'repetido' (o mesmo aviso em andamento ou confirmado na janela), 'esperando' (a nuvem falhou
 *  seguidamente: espera antes de tentar de novo) ou 'falhou' (sem a confirmação — o próximo igual vai). */
export type ResultadoDoAviso = 'enviado' | 'repetido' | 'esperando' | 'falhou';

/** A janela de deduplicação de um remetente. O relógio é monotônico (o do sistema pode andar para trás — V144). */
export class JanelaDaTelemetria {
  private readonly confirmadoEm = new Map<string, number>();
  private readonly emAndamento = new Set<string>();
  /** A primeira falha não espera (a passageira); a partir da 2ª seguida, 5 s, 10 s, 15 s… até a janela. */
  private readonly espera: EsperaPorFalha;

  constructor(
    private readonly janelaMs = JANELA_DA_TELEMETRIA_MS,
    private readonly relogio: () => number = () => performance.now(),
  ) {
    this.espera = new EsperaPorFalha(1, ESPERA_INICIAL_MS, janelaMs);
  }

  /** Reserva o envio da chave: `true` (vai), 'repetido' (em andamento ou confirmado na janela) ou 'esperando'. */
  reservar(chave: string): true | 'repetido' | 'esperando' {
    const agora = this.relogio();
    if (this.emAndamento.has(chave)) return 'repetido';
    const em = this.confirmadoEm.get(chave);
    if (em !== undefined && agora - em < this.janelaMs) return 'repetido';
    if (this.espera.emEspera(agora).length) return 'esperando';
    this.emAndamento.add(chave);
    return true;
  }

  /** Fecha a reserva: confirmado abre a janela da chave (e zera a espera); sem confirmação, a chave fica livre. */
  concluir(chave: string, confirmado: boolean): void {
    this.emAndamento.delete(chave);
    const agora = this.relogio();
    if (!confirmado) {
      this.espera.falhou(NUVEM, agora);
      return;
    }
    this.espera.deuCerto(NUVEM);
    this.confirmadoEm.set(chave, agora);
    if (this.confirmadoEm.size > LIMPAR_ACIMA_DE)
      for (const [k, t] of this.confirmadoEm) if (agora - t >= this.janelaMs) this.confirmadoEm.delete(k);
  }
}

/** A nuvem confirmou o recebimento? HTTP 2xx E o corpo `{ ok: true }` (o portal da rede ou o gateway com 200 não confirmam). */
export async function recebimentoConfirmado(resposta: RespostaDaNuvem): Promise<boolean> {
  let texto = '';
  try {
    texto = String(await resposta.text());
  } catch {
    return false;
  }
  if (!resposta.ok) return false;
  try {
    return JSON.parse(texto)?.ok === true;
  } catch {
    return false;
  }
}

export type DestinoDaTelemetria = { cloud: string; token: string; transporte?: Transporte; prazoTotalMs?: number };

/**
 * Avisa a nuvem de um erro (`POST <cloud>/edge/telemetria`, `x-sync-token`), com a reserva e a janela de `janela` pela `chave`.
 * NUNCA rejeita (V3: quem chama faz `void` — a telemetria nunca muda a resposta da API nem atrapalha a tela).
 */
export async function enviarTelemetria(
  janela: JanelaDaTelemetria,
  chave: string,
  destino: DestinoDaTelemetria,
  evento: Record<string, unknown>,
): Promise<ResultadoDoAviso> {
  let reserva: true | 'repetido' | 'esperando';
  try {
    reserva = janela.reservar(chave);
  } catch {
    return 'falhou';
  }
  if (reserva !== true) return reserva;
  let confirmado = false;
  try {
    const { resposta } = await chamarANuvem(`${destino.cloud}/edge/telemetria`, {
      metodo: 'POST',
      headers: { 'content-type': 'application/json', 'x-sync-token': destino.token },
      corpo: JSON.stringify(evento),
      prazoTotalMs: destino.prazoTotalMs ?? PRAZO_DO_AVISO_MS,
      transporte: destino.transporte ?? transportePadrao,
    });
    confirmado = await recebimentoConfirmado(resposta);
  } catch {
    confirmado = false; // sem resposta da nuvem (`ErroDaNuvem`): a chave fica livre para o próximo igual
  } finally {
    try {
      janela.concluir(chave, confirmado);
    } catch {
      /* a janela é só memória: nada a desfazer */
    }
  }
  return confirmado ? 'enviado' : 'falhou';
}
