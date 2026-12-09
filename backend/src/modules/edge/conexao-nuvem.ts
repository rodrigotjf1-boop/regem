// O SERVIDOR DA LOJA SEM FALAR COM A NUVEM (F1.4 do docs/plano-mister.md — o alerta local; protótipo
// mockups/regem-dependencias-e-qualidade.html, vista "Loja sem internet").
//
// UMA regra para os dois lugares que mostram isso (V74): o ícone do servidor na bandeja (`bandeja.service.ts`) e a faixa
// "sem conexão com a nuvem" nas telas do servidor (a presença do PC, `EdgeService.conexaoComANuvem`). A fonte é a anotação
// que o sync-daemon faz a CADA BATIDA com a nuvem (`sync_state.nuvem_contato`, montada por `edge/contato-nuvem.mjs`): é o
// contato com a nuvem — o que decide se os pedidos do iFood, da 99 e do cardápio chegam —, não o ciclo de sincronismo.
// A venda local continua; o que para é o que vem pela nuvem e os avisos do Mister.
//
// EDGE-R1-34: a anotação nova traz as DURAÇÕES medidas pelo relógio monotônico do daemon (`falhandoHaMs`, `semContatoHaMs`) e o
// instante da gravação (`anotadoEm`). Aqui só se soma o tempo desde a gravação, nunca negativo — o acerto da hora do Windows não
// esconde mais uma queda real (o "ok" de antes ficava no futuro e valia por mais de uma hora). A anotação ANTIGA (daemon de antes,
// só `okEm` e `falhandoDesde`) segue pela regra de antes, com uma guarda: instante no FUTURO é de antes de o relógio voltar —
// o "ok" no futuro não vale, e a falha no futuro é falha de duração desconhecida (aparece já).
import { ehServidorLocal } from '../../common/modo';

/** Falhando há este tempo = sem conexão (uma batida ruim é um piscar da rede). */
export const SEM_NUVEM_APOS_MS = 2 * 60_000;
/** Nenhum contato certo há este tempo = sem conexão, mesmo sem a falha anotada (o daemon caiu ou travou). */
export const ENVIO_PARADO_APOS_MS = 5 * 60_000;
/** Diferença de relógio que ainda não é "no futuro" (a gravação e a leitura no mesmo PC, em processos diferentes). */
const FOLGA_DO_RELOGIO_MS = 5_000;

// ===== A IDADE DE UM INSTANTE GRAVADO POR OUTRO PROCESSO (EDGE-R1-102, auditoria do Edge, PDF 345cb252 — V144) =====
// A batida certa às 16h00 e o sync parado: aos 11 min sem batida, "conexão falhando" e "medição desatualizada". O relógio do Windows
// recuado 60 min depois da batida: aos mesmos 11 min reais, a anotação ficava no FUTURO, o "tempo desde a gravação" virava zero
// (`Math.max(0, …)`) e a regra dizia "ok" e "atual". Agora:
//  • instante gravado além da folga no futuro = idade DESCONHECIDA — nunca "agora mesmo": a conexão fica "sem informação" (espera a
//    batida nova) e a medição, desatualizada;
//  • o instante que ESTE processo já viu antes de o relógio voltar tem a idade pelo relógio MONOTÔNICO (a de quando foi visto + o que
//    o monotônico andou); o que ele só viu no futuro conta, no mínimo, o tempo desde essa 1ª vista — sem batida nova em 5 min, "sem
//    notícia" mesmo com o relógio errado.
// A memória guarda só instantes (sem dado de loja nenhum), as últimas `LIMITE_DE_VISTOS`. A idade de um instante já visto nunca
// DIMINUI: é a maior entre a da parede e a do monotônico — também quando o relógio volta e ainda fica à frente do instante (EDGE-R1-102,
// reincidência parcial da auditoria R2, PDF cdf7a7e3). Com o relógio coerente as duas andam juntas e vale o relógio de parede.

type Vista = { mono: number; idadeMs: number | null };
/** O relógio deste processo: o monotônico e os instantes já vistos (a 1ª vista de cada um). */
export type RelogioDoProcesso = { mono: () => number; vistos: Map<string, Vista> };
const LIMITE_DE_VISTOS = 64;

export function criarRelogioDoProcesso(mono: () => number = () => performance.now()): RelogioDoProcesso {
  return { mono, vistos: new Map() };
}
/** O relógio do processo da API (o servidor da loja: o ícone, a faixa e a medição leem por ele). */
export const RELOGIO_DO_PROCESSO = criarRelogioDoProcesso();

/**
 * O relógio da leitura quando quem chama não diz: o do processo SÓ no servidor da loja (um processo, uma loja; os instantes são do
 * daemon dele). Na NUVEM, nenhum — só o relógio de parede: os instantes que ela lê (`fimDeCicloEm`, `recebido_em`) são carimbados
 * por ela mesma, e a memória do processo seria estado compartilhado entre as empresas (CLAUDE.md, escala). Lido a cada chamada.
 */
export function relogioPadrao(): RelogioDoProcesso | null {
  return ehServidorLocal() ? RELOGIO_DO_PROCESSO : null;
}

export type IdadeDoInstante = {
  /** O que se sabe com certeza: a idade (conhecida) ou o mínimo dela (desconhecida). */
  minimaMs: number;
  /** false = o instante está no futuro e este processo não o viu antes: a idade de verdade é no MÍNIMO `minimaMs`. */
  conhecida: boolean;
};

/** A idade de `instanteMs` (gravado por outro processo no mesmo PC) lida em `agoraMs` — ver o bloco acima. */
export function idadeDoInstante(instanteMs: number, agoraMs: number, relogio: RelogioDoProcesso | null = relogioPadrao()): IdadeDoInstante {
  const parede = agoraMs - instanteMs;
  const pelaParede = parede >= -FOLGA_DO_RELOGIO_MS ? Math.max(0, parede) : null;
  if (!relogio) return pelaParede === null ? { minimaMs: 0, conhecida: false } : { minimaMs: pelaParede, conhecida: true };
  const chave = String(instanteMs);
  const mono = relogio.mono();
  const visto = relogio.vistos.get(chave);
  if (!visto) {
    if (relogio.vistos.size >= LIMITE_DE_VISTOS) relogio.vistos.delete(relogio.vistos.keys().next().value as string);
    relogio.vistos.set(chave, { mono, idadeMs: pelaParede });
    return pelaParede === null ? { minimaMs: 0, conhecida: false } : { minimaMs: pelaParede, conhecida: true };
  }
  const andou = Math.max(0, mono - visto.mono);
  const pelaMemoria = (visto.idadeMs ?? 0) + andou;
  if (pelaParede === null) return { minimaMs: pelaMemoria, conhecida: visto.idadeMs !== null };
  // EDGE-R1-102, reincidência parcial (auditoria do Edge R2, PDF cdf7a7e3): a memória não deixa a idade DIMINUIR também quando o
  // relógio volta e ainda fica À FRENTE do instante. Antes, só depois de o instante ter aparecido no futuro (a marca `voltou`, que
  // saiu): 11 min sem
  // batida, o relógio recuado 8 min — a parede dizia 3 min e a conexão e a medição pareciam atuais de novo. Agora a idade de um
  // instante já visto é sempre a maior entre a da parede e a do monotônico (o relógio adiantado só envelhece, nunca rejuvenesce).
  return { minimaMs: Math.max(pelaParede, pelaMemoria), conhecida: true };
}

export type SituacaoDaNuvem = {
  situacao: 'ok' | 'falhando' | 'sem_informacao';
  /** falhando: 'falha' (a batida falha) ou 'sem_noticia' (nenhum contato certo há 5 min). */
  motivo: 'falha' | 'sem_noticia' | null;
  /** ok: o último contato certo; falhando: desde quando (ms desde 1970, no relógio de agora). */
  desde: number | null;
  /** O que a faixa da tela usa: desde quando está sem conexão (ISO), ou null. */
  semConexaoDesde: string | null;
};

const instante = (v: unknown): number | null => {
  if (!v) return null;
  const t = new Date(String(v)).getTime();
  return Number.isNaN(t) ? null : t;
};
const duracao = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Lê a anotação (o texto do `sync_state` ou o objeto já lido). Ilegível = sem informação. */
function contatoDe(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === 'object') return v as Record<string, unknown>;
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const o = JSON.parse(v);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

const falhando = (motivo: 'falha' | 'sem_noticia', desde: number): SituacaoDaNuvem => ({
  situacao: 'falhando',
  motivo,
  desde,
  semConexaoDesde: new Date(desde).toISOString(),
});
const certo = (desde: number): SituacaoDaNuvem => ({ situacao: 'ok', motivo: null, desde, semConexaoDesde: null });
const SEM_INFORMACAO: SituacaoDaNuvem = { situacao: 'sem_informacao', motivo: null, desde: null, semConexaoDesde: null };

/**
 * A situação do contato com a nuvem — a MESMA para o ícone e para a faixa. `relogio` = o relógio deste processo (EDGE-R1-102: a
 * idade da anotação que ficou no futuro); `null` = só o relógio de parede.
 */
export function situacaoDaNuvem(nuvemContato: unknown, agora = Date.now(), relogio: RelogioDoProcesso | null = relogioPadrao()): SituacaoDaNuvem {
  const c = contatoDe(nuvemContato);
  if (!c) return SEM_INFORMACAO;

  // A anotação nova: as durações do relógio monotônico + o tempo desde a gravação (nunca negativo; no futuro, desconhecido).
  const anotado = instante(c.anotadoEm);
  const falhaMs = duracao(c.falhandoHaMs);
  const semContatoMs = duracao(c.semContatoHaMs);
  if (anotado !== null && (falhaMs !== null || semContatoMs !== null)) {
    const idade = idadeDoInstante(anotado, agora, relogio);
    const desdeAGravacao = idade.minimaMs;
    if (falhaMs !== null && falhaMs + desdeAGravacao >= SEM_NUVEM_APOS_MS) return falhando('falha', agora - (falhaMs + desdeAGravacao));
    if (semContatoMs !== null) {
      const ms = semContatoMs + desdeAGravacao;
      if (ms >= ENVIO_PARADO_APOS_MS) return falhando('sem_noticia', agora - ms);
      // EDGE-R1-102: gravada no futuro (o relógio voltou) e nunca vista antes: não dá para afirmar "ok" — espera a batida nova.
      return idade.conhecida ? certo(agora - ms) : SEM_INFORMACAO;
    }
    return SEM_INFORMACAO; // falhando há pouco e nenhum contato certo desde que o processo começou
  }

  // A anotação antiga (o daemon de antes): a regra de antes, sem confiar em instante no futuro.
  let ok = instante(c.okEm);
  const falha = instante(c.falhandoDesde);
  if (ok !== null && ok > agora + FOLGA_DO_RELOGIO_MS) ok = null; // gravado antes de o relógio voltar
  if (falha !== null && falha > agora + FOLGA_DO_RELOGIO_MS) return falhando('falha', agora); // falha de duração desconhecida
  const falhaAtual = falha !== null && (ok === null || falha > ok);
  if (falhaAtual && agora - falha! >= SEM_NUVEM_APOS_MS) return falhando('falha', falha!);
  if (ok !== null && agora - ok >= ENVIO_PARADO_APOS_MS) return falhando('sem_noticia', ok);
  if (ok !== null) return certo(ok);
  return SEM_INFORMACAO;
}
