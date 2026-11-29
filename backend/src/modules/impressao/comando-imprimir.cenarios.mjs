// Cenários da regra do comando "imprimir" da nuvem no servidor da loja (edge/comando-imprimir.mjs — IMP-R1-05 e IMP-R1-06). Roda
// em Node puro (o módulo é ESM; o jest é CommonJS) e imprime o resultado em JSON na última linha.
import {
  comandoVelho,
  esperaDoTexto,
  esperaParaTexto,
  idDoJobDoComando,
  impressorasQueEsperam,
  pedirProximaPagina,
  PRAZO_IMPRESSORA_DESCER_MS,
  respostaDoComandoImprimir,
} from '../../../edge/comando-imprimir.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const r = {};
const a = idDoJobDoComando('cmd-1', 'imp-1');
r.ids = {
  formato: UUID.test(a),
  mesmoComando: a === idDoJobDoComando('cmd-1', 'imp-1'),
  outroComando: a !== idDoJobDoComando('cmd-2', 'imp-1'),
  outraImpressora: a !== idDoJobDoComando('cmd-1', 'imp-2'),
  semComandoSempreNovo: idDoJobDoComando(null, 'imp-1') !== idDoJobDoComando(null, 'imp-1'),
};

const visto = new Map();
const t0 = 1_000_000;
const resp = (gravou, impressoraExiste, equipamentoId, agora) =>
  respostaDoComandoImprimir({ gravou, impressoraExiste, equipamentoId, agora, vistoSemImpressora: visto });
r.gravou = resp(true, true, 'imp-ok', t0);
r.repetido = resp(false, true, 'imp-ok', t0);
r.semImpressoraAgora = resp(false, false, 'imp-x', t0);
// O prazo é da IMPRESSORA: outro comando dela, 19 min depois, ainda espera; no prazo, vira erro.
r.semImpressora19min = resp(false, false, 'imp-x', t0 + 19 * 60_000);
r.semImpressoraNoPrazo = resp(false, false, 'imp-x', t0 + PRAZO_IMPRESSORA_DESCER_MS);
// Passado o prazo, o próximo comando dela também é erro na hora (não recomeça a espera).
r.proximoDepoisDoPrazo = resp(false, false, 'imp-x', t0 + PRAZO_IMPRESSORA_DESCER_MS + 60_000);
// A impressora desceu dentro do prazo: grava e sai da anotação.
resp(false, false, 'imp-y', t0);
r.desceuNoPrazo = resp(true, true, 'imp-y', t0 + 60_000);
r.esqueceuDepoisDeGravar = !visto.has('imp-y');

// A lista que vai à nuvem: só as que faltam e estão no prazo; a que chegou pelo sincronismo sai da anotação na hora.
const visto2 = new Map([
  ['imp-espera', t0],
  ['imp-vencida', t0 - PRAZO_IMPRESSORA_DESCER_MS - 1],
  ['imp-chegou', t0],
  ['imp-sem-banco', t0],
]);
const existe = async (id) => {
  if (id === 'imp-sem-banco') throw new Error('sem banco');
  return id === 'imp-chegou';
};
r.lista = await impressorasQueEsperam({ vistoSemImpressora: visto2, agora: t0 + 60_000, existe });
r.chegouSaiu = !visto2.has('imp-chegou');
r.vencidaFica = visto2.has('imp-vencida');
// Teto de 50 na lista.
const muitas = new Map(Array.from({ length: 60 }, (_, i) => [`imp-${i}`, t0]));
r.teto = (await impressorasQueEsperam({ vistoSemImpressora: muitas, agora: t0, existe: async () => false })).length;

// Rodada 2 (29/11/2026).
// IMP-R1-06: a espera gravada e relida depois do reinício — o prazo continua de onde estava (19 min + 2 = erro), não recomeça.
const antesDoReinicio = new Map([['imp-x', t0 - 19 * 60_000]]);
const relida = esperaDoTexto(esperaParaTexto(antesDoReinicio));
r.reinicio = respostaDoComandoImprimir({ gravou: false, impressoraExiste: false, equipamentoId: 'imp-x', agora: t0 + 2 * 60_000, vistoSemImpressora: relida });
r.textoRuim = esperaDoTexto('lixo').size + esperaDoTexto(null).size;
// IMP-R1-05: o comando de mais de 48 h não imprime de novo; sem data, vale o de sempre.
r.velho = {
  de49h: comandoVelho(new Date(t0 - 49 * 3600_000).toISOString(), t0),
  de47h: comandoVelho(new Date(t0 - 47 * 3600_000).toISOString(), t0),
  semData: comandoVelho(null, t0),
};
// IMP-R2-13: a página seguinte só quando a página veio cheia e nenhum comando dela foi tratado.
r.pagina = { cheiaToda: pedirProximaPagina(10, 10), umTratado: pedirProximaPagina(10, 9), incompleta: pedirProximaPagina(5, 5) };
console.log(JSON.stringify(r));
