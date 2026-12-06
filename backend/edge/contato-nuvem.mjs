// O CONTATO DO SERVIDOR DA LOJA COM A NUVEM — a anotação que o sync-daemon grava a cada batida em `sync_state.nuvem_contato`
// e que a API lê pela MESMA regra no ícone da bandeja e na faixa "sem conexão com a nuvem" (`src/modules/edge/conexao-nuvem.ts`).
// ESM puro, sem import: o teste (src/modules/edge/conexao-nuvem.spec.ts) avalia este arquivo como texto, e o sync-daemon.mjs o usa.
//
// EDGE-R1-34 (auditoria do Edge, 02/12/2026):
//  • O CONTATO é a batida respondida (HTTP 2xx), não o ciclo de sincronismo: uma falha isolada de ENVIO, com a batida em 200 e o
//    recebimento andando, marcava "falhando" e a faixa dizia que a loja estava sem a nuvem enquanto os pedidos chegavam.
//  • A DURAÇÃO vem do relógio MONOTÔNICO do processo (`performance.now()`), que não anda para trás quando o Windows acerta a
//    hora. Só com a hora do relógio de parede, o "ok" gravado antes de o relógio voltar 1 h ficava no futuro, a falha nova ficava
//    "mais velha" que ele e a faixa dizia "ok" por mais de uma hora de queda real.
//  • A anotação leva as durações medidas (`falhandoHaMs`, `semContatoHaMs`) e o instante em que foi gravada (`anotadoEm`); quem lê
//    soma só o tempo desde a gravação (nunca negativo). Os campos antigos (`okEm`, `falhandoDesde`) continuam para a API de antes.

/** O estado do processo: os instantes monotônicos do último contato certo e do começo da falha atual. */
export function criarMemoriaDoContato() {
  return { okMono: null, falhaMono: null };
}

const instante = (v) => {
  if (!v) return null;
  const t = new Date(String(v)).getTime();
  return Number.isNaN(t) ? null : t;
};
const duracao = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// EDGE-R1-66 (auditoria do Edge, 04/12/2026): o processo que recomeça (o serviço reiniciou, o PC voltou) parte da DURAÇÃO que a
// anotação gravada já confirmou (`falhandoHaMs`, `semContatoHaMs`, medidas pelo monotônico do processo de antes) + o tempo desde
// a gravação (`anotadoEm`). Só esse intervalo, se negativo (o relógio voltou depois da gravação), vira zero — a duração confirmada
// fica. Antes partia dos instantes de parede (`falhandoDesde`, `okEm`): com o relógio acertado −1 h no meio da falha, os dois
// ficavam no futuro, a falha recomeçava do zero e o "sem conexão" sumia por 2 min sem contato novo nenhum.
// null = a anotação de antes não traz a duração (daemon anterior, ou ilegível): segue a regra pelos instantes.
function duracaoConfirmada(ms, antes, agora) {
  const d = duracao(ms);
  const anotado = instante(antes.anotadoEm);
  if (d === null || anotado === null) return null;
  return d + Math.max(0, agora - anotado);
}

/**
 * A anotação desta batida. `ok` = a nuvem respondeu a batida (2xx). `atual` = a anotação gravada antes (pode ser de antes de o
 * processo começar); `agora` = o relógio de parede (ms); `mono` = o relógio monotônico (ms); `memoria` = `criarMemoriaDoContato()`
 * do processo (é atualizada aqui). Sem exceção: entrada ilegível vira "sem dado".
 */
export function proximaAnotacao({ ok, atual, agora, mono, memoria }) {
  const agoraIso = new Date(agora).toISOString();
  const antes = atual && typeof atual === 'object' ? atual : {};
  if (ok) {
    memoria.okMono = mono;
    memoria.falhaMono = null;
    return { okEm: agoraIso, falhandoDesde: null, anotadoEm: agoraIso, semContatoHaMs: 0, falhandoHaMs: null };
  }
  // O processo começou no meio de uma falha (ou depois de um contato certo): a duração parte do que a anotação de antes diz — a
  // duração já confirmada (EDGE-R1-66) ou, na anotação antiga, o instante de parede, só se coerente com agora (nunca no futuro).
  // Depois disso, só o monotônico conta.
  if (memoria.falhaMono === null) {
    const jaFalhava = duracaoConfirmada(antes.falhandoHaMs, antes, agora);
    if (jaFalhava !== null) memoria.falhaMono = mono - jaFalhava;
    else {
      const desde = instante(antes.falhandoDesde);
      memoria.falhaMono = desde !== null && desde <= agora ? mono - (agora - desde) : mono;
    }
  }
  if (memoria.okMono === null) {
    const semContato = duracaoConfirmada(antes.semContatoHaMs, antes, agora);
    if (semContato !== null) memoria.okMono = mono - semContato;
    else {
      const okEm = instante(antes.okEm);
      if (okEm !== null && okEm <= agora) memoria.okMono = mono - (agora - okEm);
    }
  }
  return {
    okEm: antes.okEm ?? null,
    falhandoDesde: antes.falhandoDesde ?? agoraIso,
    anotadoEm: agoraIso,
    semContatoHaMs: memoria.okMono === null ? null : Math.max(0, Math.round(mono - memoria.okMono)),
    falhandoHaMs: Math.max(0, Math.round(mono - memoria.falhaMono)),
  };
}
