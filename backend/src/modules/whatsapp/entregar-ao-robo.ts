import { Logger } from '@nestjs/common';
import { CABECALHO_ASSINATURA_REGEM, CABECALHO_SEGREDO_ROBO, assinarParaORobo } from '../../common/segredo-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

const log = new Logger('RoboEntrega');

/**
 * O MOTOR DO ATENDENTE NO REGEM (A1 do `docs/plano-atendente-no-regem.md`), registrado UMA vez quando o servidor sobe
 * (`AtendenteService`, só na nuvem) — o mesmo padrão dos porteiros de `juntar-mensagens.ts`. `aceita` decide pela empresa
 * (`ATENDENTE_NO_REGEM`) e pelo canal (só o WhatsApp de telefone); `atender` começa a resposta em segundo plano e volta na
 * hora (o webhook da Meta não espera a IA). Sem ele (testes, servidor da loja, variável vazia), tudo vai ao n8n como antes.
 */
export interface MotorDoAtendente {
  aceita(msg: any): boolean;
  atender(msg: any): void;
}
let motorDoAtendente: MotorDoAtendente | null = null;
export function definirMotorDoAtendente(m: MotorDoAtendente | null): void {
  motorDoAtendente = m;
}

/**
 * O motor do Regem aceitaria esta mensagem agora? Sem motor (servidor da loja, testes) ou com ele recusando = não. Nunca lança:
 * a pergunta vem de quem decide o caminho antes de entregar (o chat da ponte — `atendenteDisponivel`).
 */
export function motorAceita(msg: any): boolean {
  try {
    return !!motorDoAtendente?.aceita(msg);
  } catch {
    return false;
  }
}

/**
 * Para onde vai a mensagem do cliente, já com as travas aplicadas. Um fluxo só no n8n para as duas vias
 * (`N8N_ROBO_WEBHOOK_URL`, Fase 3 do robô); a API oficial cai no endereço antigo (`N8N_BOT_CLOUD_WEBHOOK_URL`) enquanto
 * o fluxo novo não existir. A Evolution só passa pelo Regem com `EVOLUTION_PELO_REGEM` — aí exige o endereço novo.
 */
export function enderecoDoRobo(provedor: 'cloud' | 'evolution'): string {
  const novo = (process.env.N8N_ROBO_WEBHOOK_URL ?? '').trim();
  if (novo) return novo;
  return provedor === 'cloud' ? (process.env.N8N_BOT_CLOUD_WEBHOOK_URL ?? '').trim() : '';
}

/**
 * Entrega a mensagem normalizada ao robô (n8n), com 10 s de limite. Vai com a senha do robô no cabeçalho
 * `x-regem-robo-segredo` — o nó de entrada do fluxo exige esse cabeçalho (credencial "Regem robô", autenticação por
 * cabeçalho) e recusa o resto: sem isso, quem descobrisse o endereço faria o robô escrever, pelo número da loja, a
 * qualquer telefone (30/10/2026). Vai também ASSINADA (`x-regem-assinatura: sha256=<hmac do corpo>`), para quem quiser
 * conferir o conteúdo. Nunca lança: o webhook da Meta/Evolution tem de receber 200. Devolve se entregou.
 */
export async function entregarAoRobo(msg: any, buscar: typeof fetch = fetch): Promise<boolean> {
  // O atendente DENTRO do Regem (A1 do `docs/plano-atendente-no-regem.md`): a empresa ligada em `ATENDENTE_NO_REGEM` é
  // atendida aqui mesmo, sem o n8n — a mensagem já passou pela junção, pelos porteiros e pela "resposta em andamento", e a
  // resposta sai pela mesma porta (`RoboRespostaService.responder`). Falha do motor ao aceitar: segue para o n8n.
  if (motorDoAtendente) {
    try {
      if (motorDoAtendente.aceita(msg)) {
        motorDoAtendente.atender(msg);
        return true;
      }
    } catch (e: any) {
      log.warn(`o atendente do Regem não aceitou a mensagem (segue para o n8n): ${e?.message ?? e}`);
    }
  }
  const url = enderecoDoRobo(msg?.provedor === 'evolution' ? 'evolution' : 'cloud');
  if (!url) {
    log.debug(`sem endereço do robô (${msg?.provedor}) — mensagem não entregue.`);
    return false;
  }
  const corpo = JSON.stringify(msg);
  const senha = (process.env.BOT_RESOLVER_SECRET ?? '').trim();
  try {
    const res = await buscar(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [CABECALHO_ASSINATURA_REGEM]: assinarParaORobo(corpo),
        ...(senha ? { [CABECALHO_SEGREDO_ROBO]: senha } : {}),
      },
      body: corpo,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      log.warn(`o robô (n8n) respondeu ${res.status} ao receber a mensagem (${msg?.provedor}).`);
      return false;
    }
    return true;
  } catch (e: any) {
    log.warn(`falha ao entregar ao robô (n8n): ${e?.cause?.code ?? e?.name ?? e?.message ?? e}`);
    return false;
  }
}
