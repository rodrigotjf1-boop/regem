// Cenários da regra do comando "imprimir" da nuvem no servidor da loja (edge/comando-imprimir.mjs — IMP-R1-05 e IMP-R1-06). Roda
// em Node puro (o módulo é ESM; o jest é CommonJS) e imprime o resultado em JSON na última linha.
import {
  antesDeGravarOComando,
  comandoVelho,
  ehFalhaPassageira,
  esperaDoTexto,
  esperaParaTexto,
  gravarSeMudou,
  repetirSePassageira,
  idDoJobDoComando,
  impressorasQueEsperam,
  MAX_PAGINAS_DE_COMANDOS,
  pedirProximaPagina,
  percorrerPaginasDeComandos,
  PRAZO_IMPRESSORA_DESCER_MS,
  PRAZO_RECIBO_MS,
  recibosDoTexto,
  recibosParaTexto,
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

// Conferência da rodada 2 (30/11/2026).
// IMP-R1-05: o RECIBO do comando. O que chega pela 1ª vez com mais de 48 h NÃO é "executado" sem imprimir (vira erro com o
// motivo); o repetido (com recibo) não imprime de novo, com qualquer idade; o novo segue para gravar.
{
  const agora = 10_000_000_000;
  const h = 3600_000;
  const recibos = recibosDoTexto(recibosParaTexto(new Map([['cmd-feito', agora - 72 * h]]), agora)); // gravado e relido (reinício)
  const decide = (comandoId, horas) => antesDeGravarOComando({ comandoId, criadoEm: new Date(agora - horas * h).toISOString(), agora, recibos });
  r.recibo = {
    primeiraVezCom49h: decide('cmd-novo', 49),
    repetidoCom72h: decide('cmd-feito', 72),
    repetidoCom1h: decide('cmd-feito', 1),
    novoCom1h: decide('cmd-outro', 1),
    semData: antesDeGravarOComando({ comandoId: 'cmd-x', criadoEm: null, agora, recibos }),
    // O texto: ruim → vazio; o recibo que passou do prazo (35 dias sem a nuvem aceitar a confirmação) sai ao gravar.
    textoRuim: recibosDoTexto('lixo').size + recibosDoTexto(null).size + recibosDoTexto('[1,2]').size,
    prazo: (() => {
      const m = new Map([['velho', agora - PRAZO_RECIBO_MS - 1], ['novo', agora - 1000]]);
      return { texto: recibosParaTexto(m, agora), ficou: [...m.keys()] };
    })(),
  };
}

// IMP-R2-13: o LAÇO das páginas (`percorrerPaginasDeComandos`, que o sync-daemon usa). A nuvem tira os comandos das 50 impressoras
// da lista de espera; os de impressoras ausentes FORA da lista chegam e ficam esperando no servidor. N ausentes fora da lista + 1
// comando de uma impressora disponível no fim: em quantas páginas ele chega?
{
  const simular = async (ausentes, max = MAX_PAGINAS_DE_COMANDOS) => {
    const todos = [...Array.from({ length: ausentes }, (_, i) => ({ id: `c${String(i).padStart(3, '0')}`, espera: true })), { id: 'disponivel', espera: false }];
    const pedidos = [];
    const tratados = [];
    const buscar = async (depois) => {
      pedidos.push(depois);
      const i = depois ? todos.findIndex((c) => c.id === depois) + 1 : 0;
      return todos.slice(i, i + 10);
    };
    const paginas = await percorrerPaginasDeComandos({
      buscar,
      max,
      tratar: async (pagina) => {
        tratados.push(...pagina.filter((c) => !c.espera).map((c) => c.id));
        return pagina.filter((c) => c.espera).length;
      },
    });
    return { paginas, chegou: tratados.includes('disponivel'), depois: pedidos.slice(1) };
  };
  r.laco = {
    com9: await simular(9), // a 1ª página já traz o disponível
    com10: await simular(10), // a 1ª página inteira esperando → a 2ª, depois do último
    com11: await simular(11),
    com60: await simular(60), // 6 páginas: além do teto de 5 por vez — chega na vez seguinte
    jaRecebida: await percorrerPaginasDeComandos({ primeira: [{ id: 'a' }], buscar: async () => { throw new Error('não busca'); }, tratar: async () => 0 }),
  };
}

// Rodada 3 (30/11/2026).
// IMP-R2-13: a POSIÇÃO da varredura fica entre os ciclos. 100 impressoras ausentes (50 na lista da nuvem; os comandos das OUTRAS
// 50 chegam e esperam) + 1 disponível no fim: a cada ciclo a batida traz a 1ª página (do começo) e o laço segue de onde parou.
{
  const ciclos = async (ausentesForaDaLista, nCiclos) => {
    let todos = [...Array.from({ length: ausentesForaDaLista }, (_, i) => ({ id: `c${String(i).padStart(3, '0')}`, espera: true })), { id: 'disponivel', espera: false }];
    const buscar = async (depois) => {
      const i = depois ? todos.findIndex((c) => c.id === depois) + 1 : 0;
      return i > 0 || !depois ? todos.slice(i, i + 10) : [];
    };
    const cursor = { depois: null };
    const porCiclo = [];
    for (let n = 0; n < nCiclos; n++) {
      const tratados = [];
      const primeira = await buscar(null); // a página que vem com a batida (sempre do começo)
      const paginas = await percorrerPaginasDeComandos({
        primeira, buscar, cursor,
        tratar: async (pagina) => {
          for (const c of pagina.filter((x) => !x.espera)) tratados.push(c.id);
          todos = todos.filter((c) => c.espera || !tratados.includes(c.id)); // o confirmado sai da fila da nuvem
          return pagina.filter((c) => c.espera).length;
        },
      });
      porCiclo.push({ paginas, tratados, posicao: cursor.depois });
    }
    return porCiclo;
  };
  r.posicao = {
    com50: await ciclos(50, 3), // a fronteira do auditor: 100 ausentes (50 fora da lista) + 1 — o disponível na 6ª página
    com60: await ciclos(60, 3),
  };
}

// IMP-R1-06: a espera só fica "gravada" quando o banco confirma — a falha da 1ª escrita é repetida na volta seguinte.
{
  const escritas = [];
  let falhar = 1;
  const gravar = async (t) => {
    escritas.push(t);
    if (falhar-- > 0) throw new Error('o banco recusou');
  };
  const falhas = [];
  let gravado = '{}';
  gravado = await gravarSeMudou({ texto: '{"imp":1}', gravado, gravar, aoFalhar: (e) => falhas.push(e.message) });
  const depoisDaFalha = gravado;
  gravado = await gravarSeMudou({ texto: '{"imp":1}', gravado, gravar, aoFalhar: (e) => falhas.push(e.message) });
  const depoisDaVolta = gravado;
  await gravarSeMudou({ texto: '{"imp":1}', gravado, gravar });
  r.gravarEspera = { depoisDaFalha, depoisDaVolta, escritas: escritas.length, falhas };
}

// IMP-R3-05: a falha passageira (40001) na gravação se repete; a outra sobe na hora; esgotadas as vezes, sobe a passageira.
{
  const vezes = (codigos) => {
    let n = 0;
    return async () => {
      const c = codigos[n++];
      if (c) { const e = new Error(`falhou ${c}`); e.code = c; throw e; }
      return 'gravado';
    };
  };
  const dormir = async () => undefined;
  const resultado = async (fn) => repetirSePassageira(fn, { dormir }).then((x) => x, (e) => `subiu ${e.code}`);
  r.passageira = {
    umConflito: await resultado(vezes(['40001'])),
    impasseEConexao: await resultado(vezes(['40P01', 'ECONNRESET'])),
    tresConflitos: await resultado(vezes(['40001', '40001', '40001'])),
    definitiva: await resultado(vezes(['23503'])),
    eh: ['40001', '40P01', '08006', '57P01', 'ECONNRESET', '23505', '22P02'].map((code) => ehFalhaPassageira({ code })),
    porMensagem: ehFalhaPassageira({ message: 'Connection terminated unexpectedly' }),
  };
}
console.log(JSON.stringify(r));
