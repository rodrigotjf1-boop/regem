// O COMANDO "IMPRIMIR" DA NUVEM NO SERVIDOR DA LOJA (etiqueta, ordem de produção, via de etapa do KDS criadas pelo app da nuvem).
// Auditoria de Impressão, rodada 1 (28/11/2026):
//  • IMP-R1-05 — o trabalho era "o mesmo" se o TEXTO igual tinha entrado na mesma impressora nos últimos 10 min: duas ordens
//    diferentes de texto igual (12 un. da mesma ficha no mesmo dia) viravam uma, e o MESMO comando repetido depois de 11 min
//    entrava de novo. Agora o trabalho nasce com um id tirado do id do COMANDO e da impressora: o mesmo comando nunca duplica, e
//    cada comando (cada reimpressão pedida) tem o seu.
//  • IMP-R1-06 — a impressora que ainda não desceu para este servidor (o cadastro chega pelo sincronismo) não criava o trabalho e
//    o comando era confirmado como "ok": a nuvem dava por feito e nada saía. Agora o comando NÃO é confirmado enquanto a
//    impressora falta aqui, por até 20 min (contados por IMPRESSORA); passado o prazo, cada comando dela é confirmado como ERRO,
//    com o motivo, até ela chegar. Enquanto espera, a impressora vai na lista `impressorasQueEsperam` à nuvem, que deixa os
//    comandos dela de fora — pendentes, ocupariam a vez dos outros (a nuvem manda 10 por vez — V84).
import { createHash, randomUUID } from 'node:crypto';

/** Prazo para a impressora do comando chegar a este servidor antes de os comandos dela virarem erro. */
export const PRAZO_IMPRESSORA_DESCER_MS = 20 * 60 * 1000;
/** No máximo tantas impressoras na lista que vai à nuvem (a nuvem também corta em 50). */
export const MAX_IMPRESSORAS_ESPERANDO = 50;

/** O id do trabalho de um comando para uma impressora: sempre o mesmo para o mesmo par (sem o comando: um id novo). */
export function idDoJobDoComando(comandoId, equipamentoId) {
  if (!comandoId) return randomUUID();
  const h = createHash('sha256').update(`regem-impressao-comando|${comandoId}|${equipamentoId}`).digest('hex');
  const variante = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * A resposta ao comando depois de tentar gravar o trabalho:
 *  • gravou → { ok: true, resultado: 'enfileirado' };
 *  • não gravou e a impressora existe → já estava na fila (o mesmo comando, repetido): { ok: true, … };
 *  • a impressora não existe aqui → { esperar: true } (sem confirmar) até o prazo; depois { ok: false, resultado: motivo }.
 * `vistoSemImpressora` guarda, por IMPRESSORA, desde quando ela falta aqui (Map; o chamador mantém entre ciclos). Passado o
 * prazo a anotação fica — o próximo comando dela também vira erro na hora — até ela chegar.
 */
export function respostaDoComandoImprimir({ gravou, impressoraExiste, equipamentoId, agora, vistoSemImpressora, prazoMs = PRAZO_IMPRESSORA_DESCER_MS }) {
  if (gravou || impressoraExiste) {
    vistoSemImpressora?.delete(equipamentoId);
    return gravou ? { ok: true, resultado: 'enfileirado' } : { ok: true, resultado: 'já estava na fila (o mesmo comando)' };
  }
  if (!vistoSemImpressora?.has(equipamentoId)) vistoSemImpressora?.set(equipamentoId, agora);
  const desde = vistoSemImpressora?.get(equipamentoId) ?? agora;
  if (agora - desde < prazoMs) return { esperar: true };
  return { ok: false, resultado: `a impressora do comando não chegou a este servidor em ${Math.round(prazoMs / 60000)} min — confira o cadastro e mande de novo` };
}

/**
 * As impressoras cujos comandos a nuvem deve deixar de fora AGORA: as que faltam aqui e ainda estão no prazo. Antes confere no
 * banco (`existe(id)`) — a que chegou pelo sincronismo sai da anotação e os comandos dela voltam no mesmo ciclo. A que passou do
 * prazo não vai na lista: os comandos dela chegam e viram erro com o motivo.
 */
export async function impressorasQueEsperam({ vistoSemImpressora, agora, existe, prazoMs = PRAZO_IMPRESSORA_DESCER_MS }) {
  const lista = [];
  for (const [id, desde] of [...vistoSemImpressora]) {
    let chegou = false;
    try { chegou = await existe(id); } catch { chegou = false; } // sem banco agora: segue esperando
    if (chegou) { vistoSemImpressora.delete(id); continue; }
    if (agora - desde < prazoMs && lista.length < MAX_IMPRESSORAS_ESPERANDO) lista.push(id);
  }
  return lista;
}
