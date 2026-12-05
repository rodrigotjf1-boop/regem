// Confere as correções da auditoria de Desempenho R1 nas telas do Delivery e no tempo real (frente F):
//  • DES-R1-15 — a conexão do tempo real compartilhada na aba (`lib/transporte-compartilhado.ts` + `ouvirComoGestor` do
//    `lib/rt.ts`): três peças (alerta do Atendimento, avisos do Mister, painel do Delivery) = UM gerenciador, não três.
// O frontend não tem runner de testes: este script transpila os arquivos com o TypeScript do projeto e roda asserts do
// Node. Cada parte tem (a) a CONTAGEM que o código antigo faz a mais e (b) a EQUIVALÊNCIA (a mesma entrada, a mesma saída).
// Nenhum teste mede tempo. Uso: npm run check:desempenho-delivery
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { io as ioReal } from 'socket.io-client';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const lib = join(src, 'lib');
const tmp = mkdtempSync(join(tmpdir(), 'check-desempenho-delivery-'));
const transpilar = (arq, trocas = {}) => {
  let js = ts.transpileModule(readFileSync(arq, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of Object.entries(trocas)) js = js.split(de).join(para);
  return js;
};
const ler = (...partes) => readFileSync(join(src, ...partes), 'utf8');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  // ═══ DES-R1-15 — a conexão compartilhada ═══════════════════════════════════════════════════════════════════════
  // O socket.io falso reproduz a regra do `lookup` do socket.io-client 4.8.3 (`build/esm/index.js`): o mesmo endereço com
  // o namespace já aberto → `new Manager` (uma conexão nova). A regra é conferida contra a biblioteca de verdade abaixo.
  writeFileSync(
    join(tmp, 'socket-io-falso.mjs'),
    `export const registro = { managers: [], sockets: [] };
const cache = {};
class SocketFalso {
  constructor(manager, opts) { this.io = manager; this.opts = opts; this.ouvintes = new Map(); this.ligado = true; this.desligou = 0; }
  on(ev, fn) { if (!this.ouvintes.has(ev)) this.ouvintes.set(ev, []); this.ouvintes.get(ev).push(fn); return this; }
  // como o component-emitter do socket.io: tira a PRIMEIRA função igual
  off(ev, fn) { const l = this.ouvintes.get(ev); if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } return this; }
  disconnect() { this.ligado = false; this.desligou++; return this; }
  close() { return this.disconnect(); }
  quantos(ev) { return (this.ouvintes.get(ev) ?? []).length; }
  servidor(ev, ...a) { if (!this.ligado) return 0; const l = [...(this.ouvintes.get(ev) ?? [])]; for (const fn of l) fn(...a); return l.length; }
}
export function io(uri, opts = {}) {
  const nsp = '/';
  const mesmoNamespace = cache[uri] && nsp in cache[uri].nsps;
  let m;
  if (opts.forceNew || opts.multiplex === false || mesmoNamespace) { m = { nsps: {} }; registro.managers.push(m); }
  else { if (!cache[uri]) { cache[uri] = { nsps: {} }; registro.managers.push(cache[uri]); } m = cache[uri]; }
  const s = new SocketFalso(m, opts); m.nsps[nsp] = s; registro.sockets.push(s); return s;
}
export function zerar() { for (const k of Object.keys(cache)) delete cache[k]; registro.managers.length = 0; registro.sockets.length = 0; }
`,
  );
  writeFileSync(
    join(tmp, 'api-falsa.mjs'),
    `export const estado = { jwt: null, unidade: 'loja-1', colaborador: 'pessoa-1', base: 'https://api.exemplo.test/api/v1' };
export const apiBase = () => estado.base;
export const getJwt = () => estado.jwt;
export const getUnidadeAtual = () => estado.unidade;
export const getColaboradorDaSessao = () => estado.colaborador;
`,
  );
  for (const nome of ['origem-api', 'versao-da-tela', 'transporte-compartilhado'])
    writeFileSync(join(tmp, `${nome}.mjs`), transpilar(join(lib, `${nome}.ts`)));
  writeFileSync(
    join(tmp, 'rt.mjs'),
    transpilar(join(lib, 'rt.ts'), {
      "'socket.io-client'": "'./socket-io-falso.mjs'",
      "'./api'": "'./api-falsa.mjs'",
      "'./origem-api'": "'./origem-api.mjs'",
      "'./versao-da-tela'": "'./versao-da-tela.mjs'",
      "'./transporte-compartilhado'": "'./transporte-compartilhado.mjs'",
    }),
  );
  // A janela do navegador: o rt.ts vigia a troca de loja ('regem:unidade') e a sessão trocada noutra aba ('storage').
  globalThis.window = new EventTarget();
  const falso = await import(pathToFileURL(join(tmp, 'socket-io-falso.mjs')).href);
  const api = await import(pathToFileURL(join(tmp, 'api-falsa.mjs')).href);
  const rt = await import(pathToFileURL(join(tmp, 'rt.mjs')).href);
  const { TransporteCompartilhado } = await import(pathToFileURL(join(tmp, 'transporte-compartilhado.mjs')).href);
  const ultimo = () => falso.registro.sockets[falso.registro.sockets.length - 1];
  const ligados = () => falso.registro.sockets.filter((s) => s.ligado);

  // As três peças de uma aba do Delivery, com os mesmos ouvintes das telas.
  const contador = () => {
    const c = { alertaNovo: 0, alertaMudou: 0, avisos: 0, painel: 0 };
    return {
      c,
      alerta: { 'atendimento:novo': () => c.alertaNovo++, 'atendimento:mudou': () => c.alertaMudou++ },
      leitor: { 'mister:avisos': () => c.avisos++ },
      painel: { 'atendimento:novo': () => c.painel++ },
    };
  };

  await caso('15 · a regra do socket.io falso é a da biblioteca de verdade (4.8.3): o mesmo endereço aberto de novo = gerenciador novo', () => {
    const url = 'http://127.0.0.1:9';
    const reais = [ioReal(url, { autoConnect: false }), ioReal(url, { autoConnect: false }), ioReal(url, { autoConnect: false })];
    assert.equal(new Set(reais.map((s) => s.io)).size, 3, 'a biblioteca reaproveitou o gerenciador — a premissa do achado mudou');
    for (const s of reais) s.close();
    falso.zerar();
    for (let i = 0; i < 3; i++) falso.io(url, {});
    assert.equal(falso.registro.managers.length, 3);
    falso.zerar();
  });

  await caso('15 · contagem: alerta + avisos + painel na mesma identidade → antes 3 gerenciadores, agora 1', () => {
    // Antes: cada peça chamava o connectAsGestor (o que o código antigo das três fazia).
    falso.zerar();
    for (let i = 0; i < 3; i++) rt.connectAsGestor();
    const antes = falso.registro.managers.length;
    falso.zerar();
    const t = contador();
    const sairA = rt.ouvirComoGestor(t.alerta);
    const sairL = rt.ouvirComoGestor(t.leitor);
    const sairP = rt.ouvirComoGestor(t.painel);
    const depois = falso.registro.managers.length;
    console.log(`    gerenciadores na aba: antes ${antes} → agora ${depois}`);
    assert.equal(antes, 3);
    assert.equal(depois, 1);
    sairP();
    sairL();
    sairA();
    assert.equal(ligados().length, 0, 'a conexão ficou aberta depois da última peça sair');
  });

  await caso('15 · as três telas usam a conexão compartilhada (o código antigo das três reprova aqui)', () => {
    const telas = {
      'alerta do Atendimento': ler('components', 'atendimento', 'alerta-de-atendimento.tsx'),
      'avisos do Mister': ler('components', 'mister', 'faixa-de-avisos.tsx'),
      'painel do Delivery': ler('app', 'delivery', 'page.tsx'),
    };
    for (const [nome, codigo] of Object.entries(telas)) {
      assert.doesNotMatch(codigo, /connectAsGestor\s*\(/, `o ${nome} ainda abre o próprio gerenciador (connectAsGestor)`);
      assert.match(codigo, /ouvirComoGestor\s*\(\s*\{/, `o ${nome} não ouve pela conexão compartilhada`);
    }
    // A interface de quem precisa do socket próprio continua (KDS, mesas, totem, TV de senhas).
    const rtTs = readFileSync(join(lib, 'rt.ts'), 'utf8');
    for (const f of ['connectAsGestor(): Socket', 'connectAsDevice(token: string): Socket', 'connectAsTela(id: string, segredo: string): Socket'])
      assert.ok(rtTs.includes(`export function ${f}`), `a assinatura de ${f} mudou`);
  });

  await caso('15 · equivalência: o mesmo aperto de mão do connectAsGestor (nuvem e servidor da loja)', () => {
    for (const jwt of [null, 'jwt-da-loja']) {
      api.estado.jwt = jwt;
      falso.zerar();
      const proprio = rt.connectAsGestor();
      const sair = rt.ouvirComoGestor({ x: () => {} });
      const comp = ultimo();
      assert.notEqual(comp, proprio);
      assert.deepEqual(comp.opts, proprio.opts);
      assert.equal(comp.opts.auth.unidade, 'loja-1');
      assert.equal(comp.opts.auth.jwt, jwt ?? undefined);
      sair();
      proprio.disconnect();
    }
    api.estado.jwt = null;
  });

  await caso('15 · equivalência: cada aviso chega a quem ouve; o painel sai e os dois ouvintes do Shell seguem', () => {
    falso.zerar();
    const t = contador();
    const sairA = rt.ouvirComoGestor(t.alerta);
    const sairL = rt.ouvirComoGestor(t.leitor);
    const sairP = rt.ouvirComoGestor(t.painel);
    const s = ultimo();
    s.servidor('atendimento:novo');
    s.servidor('atendimento:mudou');
    s.servidor('mister:avisos');
    assert.deepEqual(t.c, { alertaNovo: 1, alertaMudou: 1, avisos: 1, painel: 1 });
    sairP();
    sairP(); // sair duas vezes não tira o ouvinte de outra peça
    s.servidor('atendimento:novo');
    s.servidor('mister:avisos');
    assert.deepEqual(t.c, { alertaNovo: 2, alertaMudou: 1, avisos: 2, painel: 1 });
    assert.equal(s.ligado, true, 'a conexão fechou com peças ainda ouvindo');
    sairL();
    sairA();
    assert.equal(s.desligou, 1, 'a conexão não fechou uma vez só, na última peça');
    assert.equal(s.quantos('atendimento:novo') + s.quantos('mister:avisos') + s.quantos('atendimento:mudou'), 0);
  });

  await caso('15 · equivalência: a mesma função em duas peças — sair de uma não cala a outra', () => {
    const tr = new TransporteCompartilhado({ vaga: () => 'v', chave: () => 'k', criar: () => falso.io('http://x', { forceNew: true }) });
    let vezes = 0;
    const fn = () => vezes++;
    const sair1 = tr.ouvir({}, { e: fn });
    const sair2 = tr.ouvir({}, { e: fn });
    const s = ultimo();
    s.servidor('e');
    assert.equal(vezes, 2);
    sair1();
    s.servidor('e');
    assert.equal(vezes, 3);
    sair2();
    assert.equal(s.ligado, false);
    assert.deepEqual(tr.retrato(), []);
  });

  await caso('15 · V97: a loja trocada fecha a conexão velha e as mesmas peças passam para a nova', () => {
    falso.zerar();
    const t = contador();
    const sairA = rt.ouvirComoGestor(t.alerta);
    const sairP = rt.ouvirComoGestor(t.painel);
    const velha = ultimo();
    api.estado.unidade = 'loja-2';
    window.dispatchEvent(new Event('regem:unidade'));
    const nova = ultimo();
    assert.notEqual(nova, velha);
    assert.equal(velha.ligado, false, 'a conexão da loja anterior continuou aberta');
    assert.equal(nova.opts.auth.unidade, 'loja-2');
    assert.equal(velha.servidor('atendimento:novo'), 0);
    nova.servidor('atendimento:novo');
    assert.deepEqual([t.c.alertaNovo, t.c.painel], [1, 1]);
    sairP();
    sairA();
    assert.equal(nova.ligado, false);
    assert.equal(ligados().length, 0);
    api.estado.unidade = 'loja-1';
  });

  await caso('15 · V97: a sessão trocada (outra pessoa, noutra aba; ou o JWT novo) nunca segue na credencial velha', () => {
    falso.zerar();
    const t = contador();
    const sairL = rt.ouvirComoGestor(t.leitor);
    const primeira = ultimo();
    api.estado.colaborador = 'pessoa-2'; // nuvem: o cookie é de outra pessoa agora
    window.dispatchEvent(new Event('storage'));
    const segunda = ultimo();
    assert.equal(primeira.ligado, false);
    assert.notEqual(segunda, primeira);
    // Servidor da loja: a peça nova que entra com outro JWT troca a conexão de todas.
    api.estado.jwt = 'jwt-novo';
    const t2 = contador();
    const sairP = rt.ouvirComoGestor(t2.painel);
    const terceira = ultimo();
    assert.equal(segunda.ligado, false, 'a peça nova entrou numa conexão com a credencial velha');
    assert.equal(terceira.opts.auth.jwt, 'jwt-novo');
    terceira.servidor('mister:avisos');
    terceira.servidor('atendimento:novo');
    assert.deepEqual([t.c.avisos, t2.c.painel], [1, 1]);
    // A mesma identidade de novo: nada muda.
    window.dispatchEvent(new Event('storage'));
    assert.equal(ultimo(), terceira);
    assert.equal(terceira.ligado, true);
    sairP();
    sairL();
    assert.equal(ligados().length, 0);
    api.estado.jwt = null;
    api.estado.colaborador = 'pessoa-1';
  });

  console.log(`check:desempenho-delivery OK — ${n} casos`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
