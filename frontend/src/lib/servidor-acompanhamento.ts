// REGRAS PURAS DOS COMANDOS DO PAINEL DO SERVIDOR (Configurações › Servidor local) — auditoria do Edge, PDF 345cb252 (07/12/2026),
// frente J. Sem React nem API, para o `check:servidor-tela` provar cada uma:
//   EDGE-R1-128 — a resposta do pedido de instalar/reverter que se PERDE (rede, corpo cortado, 502/503/504 de quem está no meio)
//                 é resultado INCERTO: a tela acompanha a tentativa e reconcilia (versão e progresso) antes de oferecer de novo —
//                 antes, virava "Erro ao iniciar", a tela fazia uma leitura só, ficava na versão de antes e oferecia "Instalar agora";
//   EDGE-R1-129 — a confirmação da restauração usa o estado de liberação ATUAL e reconfere antes de enviar;
//   EDGE-R1-105 / 126 — o aviso de leitura do status e da verificação que falhou, com a última leitura conhecida.
import { mensagemSemSinal, situacaoDaTentativa, horaNaLoja, nomeDoFuso, type Acompanhamento } from './servidor-local';
import { situacaoDaRestauracao, type ResultadoDaLeitura } from './servidor-painel';

/**
 * O pedido (instalar, reverter, agendar…) voltou com erro SEM a resposta do serviço? Então não se sabe se ele foi feito (V142:
 * entrega depois da escrita = INCERTA). Sem resposta: a falha de rede (`status` 0), o corpo que não chegou inteiro (erro sem
 * `status`, o JSON cortado) e a resposta de quem está no MEIO (408, 502, 503, 504 — o serviço pode ter feito antes de cair). A
 * resposta do serviço (4xx, 500 com o motivo dele) decidiu.
 */
export function pedidoSemResposta(erro: unknown): boolean {
  const e = erro as { status?: unknown } | null;
  const s = Number(e?.status);
  if (!Number.isFinite(s) || s === 0) return true;
  return s === 408 || s === 502 || s === 503 || s === 504;
}

/** Nenhum sinal conclusivo neste tempo (contado do pedido, ou da volta da conexão) encerra o acompanhamento (ERR-322). */
export const ESPERA_SEM_SINAL_MS = 90_000;

/**
 * A espera de uma tentativa acompanhada pela tela.
 *  • `desdeMs` — de quando conta a espera sem sinal: o pedido, ou a VOLTA da conexão (EDGE-R1-128: a reconsulta depois da
 *    reconexão ganha a janela inteira — o servidor que reiniciou ainda vai gravar o progresso);
 *  • `caiu` — a conexão caiu em algum momento da espera (o desfecho pode ter passado sem a tela ver);
 *  • `caidaAgora` — a última leitura falhou;
 *  • `semResposta` — a resposta do PRÓPRIO pedido se perdeu (não se sabe se ele foi aceito).
 */
export type EsperaDaTentativa = { desdeMs: number; caiu: boolean; caidaAgora: boolean; semResposta: boolean };

export function novaEspera(agoraMs: number, semResposta = false): EsperaDaTentativa {
  return { desdeMs: agoraMs, caiu: semResposta, caidaAgora: semResposta, semResposta };
}

export type PassoDaEspera =
  | { tipo: 'segue'; espera: EsperaDaTentativa; viuEmCurso: boolean }
  | { tipo: 'fim'; situacao: 'ok' | 'erro'; mensagem: string }
  | { tipo: 'sem_sinal'; mensagem: string };

/**
 * A mensagem dos 90 s sem sinal — a de sempre (`mensagemSemSinal`) ou, com a resposta do pedido perdida, a incerteza dita (nunca
 * "não começou": sem a resposta, o pedido pode ter sido aceito e o desfecho ter passado sem a tela ver — V153).
 */
export function mensagemDaEsperaSemSinal(a: Acompanhamento, e: EsperaDaTentativa): string {
  if (!e.semResposta) return mensagemSemSinal(a, e.caiu);
  const oQue = a.tipo === 'reverter' ? 'a reversão' : 'a atualização';
  return `A resposta do pedido não chegou e não deu para confirmar se ${oQue} começou (nenhum sinal em 90 segundos depois de reconectar). Confira a versão instalada e o estado abaixo; se nada mudou, tente de novo.`;
}

/**
 * Um passo do acompanhamento (o relógio de 2,5 s da tela): a leitura do status que voltou → segue, terminou ou ficou sem sinal.
 * A leitura que falhou não decide nada (só anota a queda); a primeira que volta depois de uma queda reabre a janela.
 */
export function passoDaEspera(
  leitura: ResultadoDaLeitura<any>,
  a: Acompanhamento,
  e: EsperaDaTentativa,
  agoraMs: number,
): PassoDaEspera {
  if (leitura.tipo === 'descartada') return { tipo: 'segue', espera: e, viuEmCurso: a.viuEmCurso };
  if (leitura.tipo === 'falhou') return { tipo: 'segue', espera: { ...e, caiu: true, caidaAgora: true }, viuEmCurso: a.viuEmCurso };
  const espera = e.caidaAgora ? { ...e, caidaAgora: false, desdeMs: agoraMs } : e;
  const s: any = leitura.valor;
  // A versão instalada entra na conta (EDGE-R2-10, rodada 4): mudou = a troca aconteceu.
  const sit = situacaoDaTentativa(s?.progresso, a, s?.atual);
  const viuEmCurso = a.viuEmCurso || sit === 'em_curso';
  if (sit === 'ok' || sit === 'erro')
    return {
      tipo: 'fim',
      situacao: sit,
      mensagem: s?.progresso?.acaoFinal || (sit === 'ok' ? 'Concluído.' : `Falhou: ${s?.progresso?.erro || 'erro desconhecido'}.`),
    };
  if ((sit === 'aguardando' || sit === 'interrompida') && agoraMs - espera.desdeMs > ESPERA_SEM_SINAL_MS)
    return { tipo: 'sem_sinal', mensagem: mensagemDaEsperaSemSinal(a, espera) };
  return { tipo: 'segue', espera, viuEmCurso };
}

/** A frase enquanto a tela confere uma tentativa cuja resposta se perdeu (EDGE-R1-128). */
export function textoDoPedidoSemResposta(tipo: 'instalar' | 'reverter'): string {
  const oQue = tipo === 'reverter' ? 'a reversão' : 'a instalação';
  return `A resposta do servidor não chegou: não dá para saber ainda se ${oQue} começou. Conferindo a versão e o progresso — não peça de novo até terminar.`;
}

/** EDGE-R1-105: o aviso do cartão da atualização quando a leitura do estado falha — "não li" ≠ "nada agendado" (V37). */
export function textoDaLeituraDaAtualizacaoFalha(erro: string, ultimaLidaEm: number | null, fuso: string): string {
  const motivo = erro ? ` ${erro.replace(/\.?\s*$/, '.')}` : '';
  if (ultimaLidaEm === null) return `Não deu para ler o estado da atualização agora.${motivo} Sem ele, não dá para saber se há versão nova, agendamento ou aviso da distribuição.`;
  return `Não deu para ler o estado da atualização agora.${motivo} O que aparece é a última leitura, de ${horaNaLoja(new Date(ultimaLidaEm).toISOString(), fuso)} (${nomeDoFuso(fuso)}).`;
}

/** EDGE-R1-126: a verificação manual que falhou diz que vale a última verificação completa — e de quando ela é, se o servidor sabe. */
export function textoDaVerificacaoFalha(erro: string, verificadoEm: unknown, fuso: string): string {
  const base = (erro || 'Não consegui verificar agora. Tente de novo.').replace(/\s*Continua valendo a última verificação completa\.?\s*$/, '');
  const t = typeof verificadoEm === 'string' ? Date.parse(verificadoEm) : NaN;
  if (!Number.isFinite(t)) return `${base} Continua valendo a última verificação completa.`;
  return `${base} Continua valendo a última verificação completa, de ${horaNaLoja(verificadoEm as string, fuso)} (${nomeDoFuso(fuso)}).`;
}

// ===== EDGE-R1-129: a confirmação da restauração =====
// O diálogo aberto mantinha "Restaurar agora" ATIVO depois que a consulta de 10 s falhou (o botão de fora travava) — e enviava; e
// também com a leitura nova dizendo que já havia uma na fila. Agora o botão do diálogo segue a liberação ATUAL, o diálogo diz o
// motivo do bloqueio, e o clique RELÊ o estado antes de enviar.

/** Por que o diálogo não deixa confirmar agora (null = pode). */
export function motivoDaRestauracaoBloqueada(st: any, naoLido: boolean, enviando = false): string | null {
  const sit = situacaoDaRestauracao(st, naoLido, enviando);
  if (sit.liberada) return null;
  if (naoLido)
    return 'Não deu para ler o estado da restauração agora: sem ele, não dá para saber se uma já está rodando. Feche e tente de novo quando o servidor responder.';
  if (enviando) return 'Conferindo o estado da restauração antes de pedir…';
  if (st?.restaurando === true) return 'Uma restauração está rodando agora — acompanhe o andamento no cartão.';
  if (st?.solicitado === true) return 'Já há uma restauração na fila: ela começa no próximo ciclo de sync. Não precisa pedir de novo.';
  return 'Ainda conferindo o estado da restauração. Aguarde um instante.';
}

/** O clique de confirmar só envia com a leitura FEITA AGORA dizendo "livre" (a falha ou a fila param o envio). */
export function podeEnviarRestauracao(releitura: ResultadoDaLeitura<any>): boolean {
  return releitura.tipo === 'lida' && situacaoDaRestauracao(releitura.valor, false).liberada;
}

/**
 * A frase depois do pedido, pelo que o SERVIDOR fez (frente E da mesma auditoria): o `POST /edge/restaurar` responde
 * `{ ok: true, jaNaFila: true }` quando já havia um pedido na fila e `{ ok: true, jaEmAndamento: true }` com uma restauração
 * rodando — nos dois casos, sem gravar nada. Antes a tela dizia "Restauração iniciada" para os três. O corpo antigo
 * (`{ ok: true }`, servidor sem os campos) continua valendo como "iniciada".
 */
export function textoDaRestauracaoPedida(r: unknown): string {
  const x = (r ?? {}) as { jaNaFila?: unknown; jaEmAndamento?: unknown };
  if (x.jaEmAndamento === true) return 'Já há uma restauração em andamento — nada novo foi pedido. Acompanhe o andamento abaixo.';
  if (x.jaNaFila === true) return 'A restauração já estava pedida e espera a vez: começa no próximo ciclo de sync. Nada novo foi pedido.';
  return 'Restauração iniciada. Ela roda no próximo ciclo de sync — acompanhe o status abaixo.';
}
