'use strict';
// A página do iFood e da 99 que não abre, abre em branco ou perde o chat (0.8.2 — ERR-2103): a regra inteira com a janela e o
// relógio de mentira, e o que se lê na página num Chrome de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PaginaDoPortal, PRAZOS, prazosNaEscala, motivoDoCodigo, fraseDoMotivo, TEM_ALGO_NA_TELA, roteiroDaExplicacao } = require('../src/pagina-do-portal');
const { abrirNavegador, acharChrome } = require('./apoio/navegador');

const SEG = 1000;
const MIN = 60 * SEG;
const PORTAL = 'https://portal.exemplo/';
const umInstante = () => new Promise((r) => setImmediate(r));
/** Deixa terminar o que já estava em curso (a página que responde, a medida que volta) antes de o relógio andar. */
const assentar = async () => {
  for (let i = 0; i < 5; i++) await umInstante();
};

/** Um relógio que só anda quando o teste manda, parando em cada coisa marcada no caminho. */
function relogioFalso() {
  let agora = 0;
  let n = 0;
  const marcados = new Map();
  return {
    agora: () => agora,
    agendar: (f, ms) => {
      marcados.set(++n, { em: agora + ms, f });
      return n;
    },
    cancelar: (id) => marcados.delete(id),
    marcados,
    async andar(ms) {
      const fim = agora + ms;
      for (;;) {
        await assentar();
        const [id, m] = [...marcados].filter(([, x]) => x.em <= fim).sort((a, b) => a[1].em - b[1].em || a[0] - b[0])[0] || [];
        if (!id) break;
        marcados.delete(id);
        agora = Math.max(agora, m.em);
        m.f();
      }
      agora = fim;
    },
  };
}

/**
 * A janela de mentira, com os avisos do Electron medidos no de verdade. `site` diz o que acontece em cada carga:
 * um código HTTP (responde), um código de rede negativo (não abre) ou 'mudo' (nenhuma resposta).
 * `tela` = o que a página mostra: true, false, 'presa' (a medida não volta) ou 'quebrada' (a medida falha).
 */
class JanelaFalsa extends EventEmitter {
  constructor(relogio) {
    super();
    Object.assign(this, { relogio, site: 200, tela: true, baixando: false, fechada: false, cargas: [], paradas: 0, escritos: [] });
    this.mainFrame = {
      executeJavaScript: (js) => {
        if (js !== TEM_ALGO_NA_TELA) {
          this.escritos.push(js);
          return Promise.resolve(true);
        }
        if (this.tela === 'presa') return new Promise(() => {});
        if (this.tela === 'quebrada') return Promise.reject(new Error('Script failed to execute'));
        return Promise.resolve(this.tela);
      },
    };
  }
  isDestroyed() {
    return this.fechada;
  }
  isLoading() {
    return this.baixando;
  }
  stop() {
    this.paradas += 1;
  }
  loadURL(url) {
    this.cargas.push({ em: this.relogio.agora(), url });
    return this._ir(url);
  }
  reloadIgnoringCache() {
    this.cargas.push({ em: this.relogio.agora(), semCache: true });
    this._ir(PORTAL).catch(() => {});
  }
  async _ir(url) {
    await umInstante();
    if (this.site === 'mudo') return new Promise(() => {});
    if (this.site >= 0) {
      this.emit('did-navigate', {}, url, this.site);
      return undefined;
    }
    this.emit('did-fail-load', {}, this.site, 'ERR', url, true);
    throw Object.assign(new Error('ERR'), { errno: this.site });
  }
}

function montar(o = {}) {
  const relogio = relogioFalso();
  const wc = new JanelaFalsa(relogio);
  const mudancas = [];
  const visto = { trocas: 0, preparos: [] };
  const { site, tela, ...resto } = o;
  if (site !== undefined) wc.site = site;
  if (tela !== undefined) wc.tela = tela;
  const p = new PaginaDoPortal(wc, {
    endereco: PORTAL,
    nome: 'o iFood',
    relogio,
    preparar: async (primeira) => visto.preparos.push(primeira),
    aoTrocarDePagina: () => (visto.trocas += 1),
    aoMudar: (agora, antes) => mudancas.push([antes.estado, agora.estado, agora.motivo]),
    ...resto,
  });
  return { p, wc, relogio, mudancas, visto, em: () => wc.cargas.map((c) => c.em / SEG) };
}
/** Como o programa faz: um sinal de vida a cada 30 s. */
async function sinais(m, vezes, visao) {
  for (let i = 0; i < vezes; i++) {
    m.p.conferir(typeof visao === 'function' ? visao(i) : visao);
    await m.relogio.andar(30 * SEG);
  }
}

test('o caso de 29/12: a ponte abre com a internet fora e tenta de novo sozinha até a página abrir, sem pedir login', async () => {
  const m = montar({ site: -106 });
  m.p.abrir();
  await m.relogio.andar(3 * MIN);
  assert.deepEqual(m.em(), [0, 5, 15, 35, 65, 125]); // 5, 10, 20 e 30 s; depois de minuto em minuto
  assert.deepEqual([m.p.situacao().estado, m.p.situacao().motivo], ['nao_abriu', 'sem_internet']);
  await m.relogio.andar(3 * 60 * MIN); // a noite toda fora do ar: não desiste
  const antes = m.wc.cargas.length;
  assert.ok(antes >= 180, `${antes} tentativas em 3 h`);
  m.wc.site = 200;
  await m.relogio.andar(2 * MIN);
  assert.equal(m.wc.cargas.length, antes + 1); // abriu: para de tentar
  assert.equal(m.p.situacao().estado, 'aberta');
  assert.deepEqual(m.mudancas, [['abrindo', 'nao_abriu', 'sem_internet'], ['nao_abriu', 'aberta', null]]);
  assert.deepEqual(m.visto.preparos.slice(0, 3), [true, false, false]); // a página em branco do começo, só antes da primeira
});

test('a mesma falha chega pelo aviso e pela recusa da chamada: conta uma vez só (a espera não pula)', async () => {
  const m = montar({ site: -102 });
  m.p.abrir();
  await m.relogio.andar(6 * SEG);
  assert.deepEqual(m.em(), [0, 5]);
  assert.deepEqual(m.mudancas, [['abrindo', 'nao_abriu', 'sem_resposta']]);
  assert.equal(m.p.situacao().codigo, -102);
});

test('não é falha: a carga que a própria página largou (-3) e o pedaço que falhou dentro dela', async () => {
  const m = montar({ site: 'mudo' });
  m.p.abrir();
  await m.relogio.andar(SEG);
  m.wc.emit('did-fail-load', {}, -3, 'ERR_ABORTED', PORTAL, true);
  m.wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://anuncio.exemplo/', false);
  await m.relogio.andar(10 * SEG);
  assert.deepEqual([m.em(), m.mudancas], [[0], []]);
});

test('sem resposta nenhuma em 90 s: larga esta carga e tenta de novo; a página de antes não foi trocada', async () => {
  const m = montar({ site: 'mudo' });
  m.p.abrir();
  await m.relogio.andar(89 * SEG);
  assert.equal(m.wc.paradas, 0);
  await m.relogio.andar(SEG);
  assert.deepEqual([m.wc.paradas, m.p.situacao().motivo, m.visto.trocas], [1, 'demorou', 0]);
  await m.relogio.andar(5 * SEG);
  assert.deepEqual(m.em(), [0, 95]);
});

test('o erro do servidor (503) é "não abriu", também quando vem com uma página de erro; o 403 é resposta: a página é que diz', async () => {
  const m = montar({ site: 503 });
  m.p.abrir();
  await m.relogio.andar(SEG);
  assert.deepEqual([m.p.situacao().estado, m.p.situacao().motivo, m.p.situacao().codigo], ['nao_abriu', 'site_com_erro', 503]);
  const n = montar({ site: 403 });
  n.p.abrir();
  await n.relogio.andar(5 * SEG);
  assert.equal(n.p.situacao().estado, 'aberta');
});

test('em branco por 1 min, já sem baixar nada: recarrega na hora, baixando tudo de novo; depois espera 1, 2 e 5 min', async () => {
  const m = montar({ tela: false });
  m.p.abrir();
  await m.relogio.andar(55 * SEG);
  assert.equal(m.p.situacao().estado, 'abrindo'); // ainda montando a tela
  await m.relogio.andar(30 * MIN);
  const esperado = [0, 60, 180, 360, 720, 1080, 1440, 1800]; // cada volta: 1 min em branco + a espera
  assert.deepEqual(m.em().slice(0, 8), esperado);
  assert.deepEqual(m.wc.cargas.map((c) => !!c.semCache).slice(0, 5), [false, true, true, false, false]);
  assert.deepEqual(m.mudancas, [['abrindo', 'nao_abriu', 'em_branco']]);
  m.wc.tela = true;
  await m.relogio.andar(5 * SEG);
  assert.equal(m.p.situacao().estado, 'aberta');
});

test('em branco e ainda baixando (o PC da loja é lento): espera 3 min; se aparecer algo no meio, não recarrega', async () => {
  const m = montar({ tela: false });
  m.wc.baixando = true;
  m.p.abrir();
  await m.relogio.andar(175 * SEG);
  assert.deepEqual([m.em(), m.p.situacao().estado], [[0], 'abrindo']);
  m.wc.tela = true;
  await m.relogio.andar(10 * MIN);
  assert.deepEqual([m.em(), m.p.situacao().estado], [[0], 'aberta']);
  const n = montar({ tela: false });
  n.wc.baixando = true;
  n.p.abrir();
  await n.relogio.andar(3 * MIN);
  assert.equal(n.p.situacao().motivo, 'em_branco');
});

test('a página lenta que aparece enquanto espera a hora de recarregar não é recarregada', async () => {
  const m = montar({ tela: false });
  m.p.abrir();
  await m.relogio.andar(130 * SEG); // a 1ª recarga aos 60 s; em branco outra vez aos 120 s: a próxima só aos 180 s
  assert.deepEqual(m.em(), [0, 60]);
  m.wc.tela = true;
  await m.relogio.andar(10 * MIN);
  assert.deepEqual([m.em(), m.p.situacao().estado], [[0, 60], 'aberta']);
});

test('sem conseguir medir a página (presa ou com erro) por 3 min, ela vale como aberta: nada recarrega no escuro', async () => {
  for (const tela of ['presa', 'quebrada']) {
    const m = montar({ tela });
    m.p.abrir();
    await m.relogio.andar(2 * MIN);
    assert.equal(m.p.situacao().estado, 'abrindo', tela);
    await m.relogio.andar(2 * MIN);
    assert.deepEqual([m.em(), m.p.situacao().estado], [[0], 'aberta'], tela);
  }
});

test('com o chat aberto nunca mexe: nem com a internet caindo, nem com a tela sem nada', async () => {
  const m = montar();
  m.p.abrir();
  await m.relogio.andar(10 * SEG);
  m.wc.tela = false;
  await sinais(m, 60, (i) => ({ logado: true, redeBoaHaMs: i % 3 ? 10 * MIN : 0 }));
  assert.deepEqual([m.em(), m.p.situacao().estado], [[0], 'aberta']);
});

test('a internet voltou: tenta na hora, sem esperar o minuto', async () => {
  const m = montar({ site: -106 });
  m.p.abrir();
  await m.relogio.andar(66 * SEG); // a próxima seria aos 125 s
  m.p.conferir({ redeBoaHaMs: 0 });
  await m.relogio.andar(10 * SEG);
  assert.equal(m.wc.cargas.length, 5);
  m.wc.site = 200;
  m.p.conferir({ redeBoaHaMs: 1 });
  await m.relogio.andar(6 * SEG);
  assert.deepEqual([m.em().at(-1), m.p.situacao().estado], [76, 'aberta']);
});

test('o chat caiu com a página aberta e não voltou em 1 min, com a internet boa e ninguém mexendo: recarrega UMA vez', async () => {
  const m = montar();
  m.p.abrir();
  await m.relogio.andar(5 * MIN);
  await sinais(m, 2, { logado: true });
  await sinais(m, 2, { logado: false });
  assert.deepEqual(m.em(), [0]); // o chat costuma voltar sozinho
  await sinais(m, 40, { logado: false }); // 20 min na tela de login: não fica recarregando
  assert.equal(m.wc.cargas.length, 2);
  assert.deepEqual(m.mudancas.slice(1), [['aberta', 'abrindo', 'chat_nao_voltou'], ['abrindo', 'aberta', null]]);
  // entrou de novo e caiu outra vez: vale outra recarga
  await sinais(m, 1, { logado: true });
  await sinais(m, 5, { logado: false });
  assert.equal(m.wc.cargas.length, 3);
});

test('o chat caiu, mas há alguém usando a janela, a internet falhou há pouco ou não dá para saber: não recarrega', async () => {
  const casos = [
    [{ emUso: async () => true }, { logado: false }],
    [{ emUso: () => new Promise(() => {}) }, { logado: false }],
    [{ emUso: () => Promise.reject(new Error('fechou')) }, { logado: false }],
    [{ emUso: async () => false }, { logado: false, redeBoaHaMs: 30 * SEG }],
    [{ emUso: async () => false }, { logado: false, redeBoaHaMs: 0 }],
  ];
  for (const [o, visao] of casos) {
    const m = montar(o);
    m.p.abrir();
    await m.relogio.andar(MIN);
    await sinais(m, 2, { logado: true });
    await sinais(m, 10, visao);
    assert.deepEqual([m.em(), m.p.situacao().estado], [[0], 'aberta']);
  }
});

test('a tela de login que ninguém preencheu, com a internet boa desde o começo: não recarrega', async () => {
  const m = montar();
  m.p.abrir();
  await sinais(m, 60, { logado: false });
  assert.deepEqual(m.em(), [0]);
});

test('a página aberta que ficou em branco no meio da noite (sem o chat) é percebida e recarregada', async () => {
  const m = montar();
  m.p.abrir();
  await m.relogio.andar(MIN);
  m.wc.tela = false;
  await sinais(m, 4, { logado: false });
  assert.equal(m.wc.cargas.length, 2);
  assert.deepEqual(m.mudancas.at(-1), ['aberta', 'nao_abriu', 'em_branco']);
});

test('a página que travou volta sozinha; o fim normal do processo dela não conta', async () => {
  const m = montar();
  m.p.abrir();
  await m.relogio.andar(MIN);
  m.wc.emit('render-process-gone', {}, { reason: 'clean-exit' });
  assert.equal(m.p.situacao().estado, 'aberta');
  m.wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
  assert.deepEqual([m.p.situacao().estado, m.p.situacao().motivo, m.p.situacao().codigo], ['nao_abriu', 'travou', 'crashed']);
  await m.relogio.andar(10 * SEG);
  assert.deepEqual([m.em(), m.p.situacao().estado], [[0, 65], 'aberta']);
});

test('cada página nova (também o erro e a que travou) manda o leitor esquecer o chat da anterior; a que só demorou, não', async () => {
  const m = montar();
  m.p.abrir();
  await m.relogio.andar(MIN);
  assert.equal(m.visto.trocas, 1);
  m.wc.emit('did-navigate', {}, 'https://portal.exemplo/login', 200); // a sessão venceu: o portal foi para o login
  assert.equal(m.visto.trocas, 2);
  m.wc.emit('did-navigate', {}, 'about:blank', 0);
  assert.equal(m.visto.trocas, 2);
  m.wc.emit('did-fail-load', {}, -106, 'ERR', PORTAL, true);
  assert.equal(m.visto.trocas, 3);
  await m.relogio.andar(MIN);
  m.wc.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(m.visto.trocas, 5); // a que abriu depois da falha + a que travou
});

test('a recarga que só demorou, com o chat da página de antes de volta: vale como aberta e para de tentar', async () => {
  const m = montar();
  m.p.abrir();
  await m.relogio.andar(MIN);
  await sinais(m, 1, { logado: true });
  m.wc.site = 'mudo';
  await sinais(m, 3, { logado: false }); // caiu e não voltou: começou a recarregar
  assert.equal(m.wc.cargas.length, 2);
  m.p.conferir({ logado: true }); // voltou com a recarga no meio: ela segue até responder ou desistir
  assert.equal(m.p.situacao().estado, 'abrindo');
  await m.relogio.andar(62 * SEG);
  assert.equal(m.p.situacao().motivo, 'demorou');
  m.p.conferir({ logado: true });
  assert.equal(m.p.situacao().estado, 'aberta');
  await sinais(m, 20, { logado: true });
  assert.equal(m.wc.cargas.length, 2);
  // e, se cair de novo, a regra segue valendo
  m.wc.site = 200;
  await sinais(m, 5, { logado: false });
  assert.equal(m.wc.cargas.length, 3);
});

test('"Abrir o Gestor do iFood": não espera a próxima tentativa, e a página em branco recarrega já; a página boa fica quieta', async () => {
  const m = montar({ site: -106 });
  m.p.abrir();
  await m.relogio.andar(70 * SEG);
  const antes = m.wc.cargas.length;
  await m.p.tentarAgora();
  await m.p.tentarAgora(); // dois cliques: uma tentativa só
  assert.equal(m.wc.cargas.length, antes + 1);
  // em branco há 20 s (antes do minuto da regra)
  const n = montar({ tela: false });
  n.p.abrir();
  await n.relogio.andar(4 * SEG);
  await n.p.tentarAgora();
  await n.relogio.andar(SEG);
  assert.equal(n.wc.cargas.length, 1); // acabou de responder: ainda está montando a tela
  await n.relogio.andar(15 * SEG);
  await n.p.tentarAgora();
  await n.relogio.andar(SEG);
  assert.deepEqual(n.wc.cargas.map((c) => !!c.semCache), [false, true]);
  const b = montar();
  b.p.abrir();
  await b.relogio.andar(MIN);
  await b.p.tentarAgora();
  await b.relogio.andar(MIN);
  assert.equal(b.wc.cargas.length, 1);
});

test('fecharam a janela de vez ("Parar de ler a 99"): nada mais tenta, avisa ou fica marcado no relógio', async () => {
  const m = montar({ site: -106 });
  m.p.abrir();
  await m.relogio.andar(SEG);
  m.p.parar();
  assert.equal(m.relogio.marcados.size, 0);
  assert.deepEqual([m.wc.listenerCount('did-fail-load'), m.wc.listenerCount('did-navigate'), m.wc.listenerCount('render-process-gone')], [0, 0, 0]);
  const antes = m.mudancas.length;
  m.p.conferir({ logado: false });
  await m.p.tentarAgora();
  await m.relogio.andar(10 * MIN);
  assert.deepEqual([m.em(), m.mudancas.length], [[0], antes]);
  // a janela que sumiu sem avisar também não derruba nada
  const n = montar({ site: -106 });
  n.p.abrir();
  await n.relogio.andar(SEG);
  n.wc.fechada = true;
  await n.relogio.andar(10 * MIN);
  assert.deepEqual(n.em(), [0]);
});

test('os motivos: o código do navegador vira a palavra que a loja entende', () => {
  const casos = { sem_internet: [-21, -105, -106, -109, -137, -803], sem_resposta: [-7, -100, -101, -102, -118, -130, -324], certificado: [-200, -201, -202], site_com_erro: [-379], outro: [-2, -20, 0, null, undefined] };
  for (const [motivo, codigos] of Object.entries(casos)) for (const c of codigos) assert.equal(motivoDoCodigo(c), motivo, String(c));
  assert.equal(fraseDoMotivo('sem_internet'), 'sem internet');
  assert.equal(fraseDoMotivo('certificado'), 'confira a data e a hora do Windows');
  assert.equal(fraseDoMotivo('qualquer coisa'), 'o site não abriu');
});

test('os prazos da prova: a escala encurta todos, inclusive as listas; sem escala (ou inválida), os de sempre', () => {
  const p = prazosNaEscala('0.1');
  assert.deepEqual([p.abrirMs, p.esperas[0], p.esperasEmBranco[1]], [9 * SEG, 500, 6 * SEG]);
  assert.deepEqual(Object.keys(p), Object.keys(PRAZOS));
  for (const e of [undefined, '', '0', '-1', '1', '3', 'x']) assert.equal(prazosNaEscala(e), PRAZOS);
});

test('a janela que não abriu diz o motivo, que tenta sozinha e que não é o login', async () => {
  const m = montar({ site: -106 });
  m.p.abrir();
  await m.relogio.andar(SEG);
  assert.equal(m.wc.escritos.length, 1);
  assert.match(m.wc.escritos[0], /O iFood não abriu neste computador/);
  assert.match(m.wc.escritos[0], /Motivo: sem internet\./);
  assert.match(m.wc.escritos[0], /tenta de novo sozinho/);
  assert.match(m.wc.escritos[0], /Não é o login/);
  // a página de erro ainda abrindo: espera ela terminar para escrever
  const n = montar({ site: 'mudo' });
  n.p.abrir();
  await n.relogio.andar(SEG);
  n.wc.baixando = true;
  n.wc.emit('did-fail-load', {}, -106, 'ERR', PORTAL, true);
  assert.equal(n.wc.escritos.length, 0);
  n.wc.baixando = false;
  n.wc.emit('did-stop-loading');
  assert.equal(n.wc.escritos.length, 1);
});

test('no programa: as duas janelas são acompanhadas, e nenhuma volta a abrir o portal uma vez só, sem conferir (ERR-2103)', () => {
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  // quem carrega o portal é só a peça nova; o programa abre à mão apenas a página em branco do começo
  assert.deepEqual([...main.matchAll(/\.loadURL\(([^)]*)\)/g)].map((m) => m[1]), ["'about:blank'"]);
  assert.match(main, /paginaIfood = acompanharPagina\(gestor, \{\s+canal: 'ifood',\s+endereco: GESTOR,/);
  assert.match(main, /const pagina = acompanharPagina\(janela, \{\s+canal: '99food',\s+endereco: NOVENTA,/);
  assert.ok(main.includes('paginaIfood.abrir();') && main.includes('pagina.abrir();'));
  // a página nova apaga o chat da anterior, e quem pede a janela não espera a próxima tentativa
  assert.match(main, /aoTrocarDePagina: \(\) => \{\s+const l = escuta\(\);\s+if \(l\) l\.esquecerConexoes\(\);/);
  assert.ok(main.includes('paginaIfood.tentarAgora()') && main.includes('pagina99.tentarAgora()'));
  // a conferência roda a cada sinal de vida — também sem pareamento —, depois de a nuvem dizer se há internet
  const sinal = main.slice(main.indexOf('async function sinalDeVida()'), main.indexOf('function abrirGestor()'));
  assert.match(sinal, /if \(SO_OBSERVAR \|\| !cred\) \{\s+conferirPaginas\(\);/);
  assert.match(sinal, /tratarClassificacao\(c\);\s+conferirPaginas\(\);[^\n]*\n\s+conferirLoginDoIfood\(\);/);
  assert.match(main, /if \(c === 'rede'\) redeBoaDesde = null;\s+else if \(redeBoaDesde === null\) redeBoaDesde = performance\.now\(\);/);
  // o sinal leva a página que não abriu, e o chamado para o login sabe dela
  assert.equal(sinal.split("{ pagina: 'nao_abriu' }").length - 1, 2);
  assert.ok(main.includes('podeLogarDesde: podeLogarDesde(),'));
  // fechou de vez: para de tentar
  assert.match(main, /function parar99\(\) \{[\s\S]{0,200}if \(pagina99\) pagina99\.parar\(\);/);
});

const pular = !acharChrome() && !process.env.CI ? 'sem Chrome neste PC (CHROME_PATH aponta o programa)' : false;

test('numa página de verdade: o que conta como "há algo na tela" e onde a explicação pode ser escrita', { skip: pular, timeout: 90000 }, async (t) => {
  const nav = await abrirNavegador();
  assert.ok(nav, 'o CI precisa do Google Chrome para os testes de página da ponte');
  t.after(() => nav.fechar());
  const pagina = await nav.abrir('portal.html');
  const mostrar = (html) => pagina.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(html)}; true`);
  const casos = [
    ['', false, 'nada'],
    ['<div id="root"></div>', false, 'o lugar da página, sem a página'],
    ['<div>   \n </div><script>var x = 1</script>', false, 'só espaço e código'],
    ['<img alt="" width="120" height="40" src="data:,"><svg width="40" height="40"><circle r="9"/></svg>', false, 'o logotipo e a rodinha de carregando'],
    ['<p style="display:none">escondido</p>', false, 'texto escondido'],
    ['<iframe width="1" height="1"></iframe>', false, 'o quadro invisível de contagem'],
    ['<p>Entre com o seu login</p>', true, 'texto'],
    ['<input style="width:200px">', true, 'um campo'],
    ['<button style="width:40px;height:40px"></button>', true, 'um botão só com desenho'],
    ['<input type="hidden"><a href="#" style="visibility:hidden;display:block;width:50px;height:50px"></a>', false, 'campo e link que ninguém vê'],
    ['<iframe style="width:600px;height:400px"></iframe>', true, 'a página dentro de um quadro'],
  ];
  for (const [html, esperado, nome] of casos) {
    await mostrar(html);
    assert.equal(await pagina.executeJavaScript(TEM_ALGO_NA_TELA), esperado, nome);
  }
  await mostrar('<x-painel style="display:block;width:300px;height:300px"></x-painel>');
  await pagina.executeJavaScript(`document.querySelector('x-painel').attachShadow({ mode: 'open' }).innerHTML = '<b>dentro</b>'; true`);
  assert.equal(await pagina.executeJavaScript(TEM_ALGO_NA_TELA), true, 'um componente com a árvore própria');
  // a explicação nunca se escreve por cima do portal
  await mostrar('<p>o portal</p>');
  const explicar = roteiroDaExplicacao('a 99', 'demorou');
  assert.equal(await pagina.executeJavaScript(explicar), false);
  assert.equal(await pagina.executeJavaScript('document.body.innerText.trim()'), 'o portal');
  await pagina.cdp('Page.navigate', { url: 'about:blank' });
  assert.equal(await pagina.executeJavaScript(explicar), true);
  const dito = await pagina.executeJavaScript('document.body.innerText');
  assert.match(dito, /^A 99 não abriu neste computador/);
  assert.match(dito, /Motivo: o site demorou demais\./);
  assert.match(dito, /não precisa entrar de novo nem fechar esta janela/);
});
