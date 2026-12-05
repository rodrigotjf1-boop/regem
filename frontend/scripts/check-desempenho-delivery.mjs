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

  // ═══ DES-R1-10 e DES-R1-12 — as leituras do painel do Delivery ═════════════════════════════════════════════════
  for (const nome of ['leituras-do-painel', 'leitura-mais-nova']) writeFileSync(join(tmp, `${nome}.mjs`), transpilar(join(lib, `${nome}.ts`)));
  const P = await import(pathToFileURL(join(tmp, 'leituras-do-painel.mjs')).href);
  const { soAMaisNova } = await import(pathToFileURL(join(tmp, 'leitura-mais-nova.mjs')).href);
  const pagina = ler('app', 'delivery', 'page.tsx');

  // A API falsa: conta cada chamada; o ajuste do entregador recusa como o servidor (`@Roles('presidente', 'gerente')`; o
  // RolesGuard trata o suporte como gerente). A fila de atendimento sobe de versão a cada leitura.
  const apiFalsa = (categoria, falhar = new Set()) => {
    const chamadas = {};
    let recusas = 0;
    let versaoFila = 0;
    const conta = (k, fn) => async (...a) => {
      chamadas[k] = (chamadas[k] ?? 0) + 1;
      if (falhar.has(k)) throw new Error(`${k} fora do ar`);
      return fn(...a);
    };
    const api = {
      deliveryPedidos: conta('deliveryPedidos', () => [{ id: 'p1', status: 'novo' }]),
      deliveryConfig: conta('deliveryConfig', () => ({ ativo: true, autoAceitar: false })),
      caixaAberta: conta('caixaAberta', (tipo) => ({ id: 'cx', tipo })),
      entregadoresDelivery: conta('entregadoresDelivery', () => [{ id: 'e1' }]),
      atendimentos: conta('atendimentos', () => [{ id: `caso-v${++versaoFila}`, prioridade: 'normal' }]),
      cardapioConfig: conta('cardapioConfig', () => ({ ativo: true, roboAtivo: false })),
      entregadorPagamentoConfig: conta('entregadorPagamentoConfig', () => {
        if (!['presidente', 'gerente', 'suporte'].includes(categoria)) {
          recusas++;
          throw Object.assign(new Error('Sem permissão'), { status: 403 });
        }
        return { maxPedidosEntregador: 3 };
      }),
      filaEntregadores: conta('filaEntregadores', () => ({ entregadores: [{ id: 'e1' }] })),
    };
    return { api, chamadas, total: () => Object.values(chamadas).reduce((a, b) => a + b, 0), recusas: () => recusas };
  };
  const CFG_DA_TELA = { ativo: false, autoAceitar: false, finalizadoHoras: 5 };
  // O `reload` ANTIGO do painel — cópia literal da origin/main e2c1464b (`app/delivery/page.tsx`): a referência do "antes".
  const lerPainelAntigo = async (api, cfgAnterior) => {
    const [ps, c, cx, ent, at, lc, ec, fl] = await Promise.all([
      api.deliveryPedidos(),
      api.deliveryConfig().catch(() => cfgAnterior),
      api.caixaAberta('delivery').catch(() => null),
      api.entregadoresDelivery().catch(() => []),
      api.atendimentos().catch(() => []),
      api.cardapioConfig().catch(() => null),
      api.entregadorPagamentoConfig().catch(() => null),
      api.filaEntregadores().catch(() => null),
    ]);
    return { pedidos: ps, config: c, caixa: cx, entregadores: ent, atendimentos: at, cardapio: lc, configEntregador: ec, fila: fl };
  };

  await caso('10 · contagem: 20 casos novos pelo tempo real → antes 160 chamadas, agora 20 (só a fila de atendimento)', async () => {
    const antes = apiFalsa('gerente');
    let filaAntes = null;
    for (let i = 0; i < 20; i++) filaAntes = (await lerPainelAntigo(antes.api, CFG_DA_TELA)).atendimentos; // evento → reload inteiro
    const depois = apiFalsa('gerente');
    const ler = soAMaisNova();
    let filaDepois = null;
    for (let i = 0; i < 20; i++)
      await ler(
        () => P.lerPainel(depois.api, P.LEITURAS_DO_EVENTO['atendimento:novo'], CFG_DA_TELA).then((r) => r.atendimentos),
        (at) => (filaDepois = at),
      );
    console.log(`    chamadas em 20 eventos: antes ${antes.total()} → agora ${depois.total()}`);
    assert.equal(antes.total(), 160);
    assert.equal(depois.total(), 20);
    assert.deepEqual(depois.chamadas, { atendimentos: 20 });
    // As duas mostram a versão 20 da fila.
    assert.deepEqual(filaDepois, filaAntes);
    assert.equal(filaDepois[0].id, 'caso-v20');
  });

  await caso('10 · o painel no evento relê só a fila; a reconciliação completa fica no abrir, nos 15 s e no botão (o antigo reprova)', () => {
    const doEvento = pagina.split('\n').filter((l) => l.includes("'atendimento:novo'"));
    assert.ok(doEvento.length >= 1, 'o painel não ouve mais o atendimento:novo');
    for (const l of doEvento) assert.doesNotMatch(l, /\breload\s*\(/, `o evento ainda relê o painel inteiro: ${l.trim()}`);
    assert.match(pagina, /ouvirComoGestor\(\{\s*'atendimento:novo':\s*\(\)\s*=>\s*relerAtendimentos\(\)\s*\}\)/);
    assert.match(pagina, /LEITURAS_DO_EVENTO\['atendimento:novo'\]/);
    assert.match(pagina, /lerPainel\(api,\s*(TODAS_AS_LEITURAS|leiturasDoPainel\(getCategoria\(\)\)),\s*cfgRef\.current\)/, 'o reload não faz a reconciliação completa');
    assert.match(pagina, /setInterval\(reload,\s*15000\)/, 'a leitura periódica completa sumiu');
  });

  await caso('10 · equivalência: a reconciliação completa devolve o mesmo que a antiga, com cada leitura falhando sozinha', async () => {
    const nomes = { deliveryConfig: 'config', caixaAberta: 'caixa', entregadoresDelivery: 'entregadores', atendimentos: 'atendimentos', cardapioConfig: 'cardapio', entregadorPagamentoConfig: 'configEntregador', filaEntregadores: 'fila' };
    for (const falha of [null, ...Object.keys(nomes)]) {
      const conj = new Set(falha ? [falha] : []);
      const a = await lerPainelAntigo(apiFalsa('gerente', conj).api, CFG_DA_TELA);
      const b = await P.lerPainel(apiFalsa('gerente', conj).api, P.TODAS_AS_LEITURAS, CFG_DA_TELA);
      assert.deepEqual(b, a, `diferente com ${falha ?? 'nada'} falhando`);
    }
    // Os pedidos fora do ar derrubam a leitura inteira nas duas (o painel mostra o erro).
    const sem = new Set(['deliveryPedidos']);
    await assert.rejects(lerPainelAntigo(apiFalsa('gerente', sem).api, CFG_DA_TELA));
    await assert.rejects(P.lerPainel(apiFalsa('gerente', sem).api, P.TODAS_AS_LEITURAS, CFG_DA_TELA));
    // A fila no evento com a leitura fora do ar: vazia, como o reload antigo fazia.
    const r = await P.lerPainel(apiFalsa('gerente', new Set(['atendimentos'])).api, P.LEITURAS_DO_EVENTO['atendimento:novo'], CFG_DA_TELA);
    assert.deepEqual(r, { atendimentos: [] });
  });

  await caso('10 · V64: a fila do reload que volta DEPOIS da fila do evento não pinta por cima', async () => {
    const ler = soAMaisNova();
    let tela = null;
    let soltar;
    const lenta = new Promise((ok) => (soltar = ok));
    const doReload = ler(() => lenta, (at) => (tela = at)); // a reconciliação saiu antes
    await ler(async () => [{ id: 'caso-novo' }], (at) => (tela = at)); // o evento saiu depois e voltou primeiro
    soltar([{ id: 'caso-velho' }]);
    await doReload;
    assert.deepEqual(tela, [{ id: 'caso-novo' }]);
  });

  await caso('12 · contagem: 1 hora no caixa (240 ciclos de 15 s) → antes 1.920 chamadas e 240 recusas, agora 1.680 e 0', async () => {
    const antes = apiFalsa('execucao');
    for (let i = 0; i < 240; i++) await lerPainelAntigo(antes.api, CFG_DA_TELA);
    const depois = apiFalsa('execucao');
    for (let i = 0; i < 240; i++) await P.lerPainel(depois.api, P.leiturasDoPainel('execucao'), CFG_DA_TELA);
    console.log(`    caixa em 1 h: antes ${antes.total()} chamadas / ${antes.recusas()} recusas → agora ${depois.total()} / ${depois.recusas()}`);
    assert.deepEqual([antes.total(), antes.recusas()], [1920, 240]);
    assert.deepEqual([depois.total(), depois.recusas()], [1680, 0]);
    assert.equal(depois.chamadas.entregadorPagamentoConfig, undefined);
    // O gerente segue lendo tudo: 1.920 nas duas.
    const g = apiFalsa('gerente');
    for (let i = 0; i < 240; i++) await P.lerPainel(g.api, P.leiturasDoPainel('gerente'), CFG_DA_TELA);
    assert.deepEqual([g.total(), g.recusas()], [1920, 0]);
  });

  await caso('12 · a leitura e o "Lote/entregador" usam a mesma regra (o antigo reprova)', () => {
    assert.match(pagina, /lerPainel\(api,\s*leiturasDoPainel\(getCategoria\(\)\),\s*cfgRef\.current\)/, 'o reload lê o ajuste do entregador para todos');
    assert.match(pagina, /\{veLoteDoEntregador\(cat\) && entCfg && \(/, 'o "Lote/entregador" não usa a regra da leitura');
    assert.doesNotMatch(pagina, /isGestor && entCfg/);
  });

  await caso('12 · equivalência: o que cada perfil vê no "Lote/entregador" é o mesmo de antes (presidente, gerente, supervisão, caixa, suporte)', async () => {
    const eraGestor = (cat) => ['presidente', 'gerente', 'supervisao'].includes(cat ?? ''); // a condição antiga da tela
    for (const cat of ['presidente', 'gerente', 'supervisao', 'execucao', 'suporte', null]) {
      const a = await lerPainelAntigo(apiFalsa(cat).api, CFG_DA_TELA);
      const b = await P.lerPainel(apiFalsa(cat).api, P.leiturasDoPainel(cat), CFG_DA_TELA);
      const viaAntes = eraGestor(cat) && a.configEntregador ? Number(a.configEntregador.maxPedidosEntregador) : null;
      const veAgora = P.veLoteDoEntregador(cat) && b.configEntregador ? Number(b.configEntregador.maxPedidosEntregador) : null;
      assert.equal(veAgora, viaAntes, `perfil ${cat}: antes ${viaAntes}, agora ${veAgora}`);
      // O resto do painel não muda.
      const { configEntregador: _a, ...restoA } = a;
      const { configEntregador: _b, ...restoB } = b;
      assert.deepEqual(restoB, restoA);
    }
    assert.equal(P.veLoteDoEntregador('gerente'), true);
  });

  // ═══ DES-R1-11 — Delivery › Configurações: cada lista quando a seção abre ══════════════════════════════════════
  writeFileSync(join(tmp, 'leituras-por-secao.mjs'), transpilar(join(lib, 'leituras-por-secao.ts')));
  const S = await import(pathToFileURL(join(tmp, 'leituras-por-secao.mjs')).href);
  const painel = ler('components', 'delivery', 'config-panel.tsx');
  const LER_DA_LISTA = { bairros: 'cardapioBairros', banners: 'cardapioBanners', cupons: 'cardapioCupons', regrasSinal: 'regrasSinalEncomenda', integracoes: 'integracoesDelivery' };
  // A abertura ANTIGA: o efeito de montagem com `[isGestor]` da origin/main e2c1464b (`config-panel.tsx`), na mesma ordem —
  // rodava com o perfil ainda vazio e de novo quando a tela reconhecia o gestor.
  const montagemAntiga = (isGestor) => ['cardapioConfig', 'cardapioBairros', 'cardapioBanners', 'cardapioCupons', 'regrasSinalEncomenda', ...(isGestor ? ['integracoesDelivery'] : [])];
  // A abertura NOVA, como o painel faz: a configuração uma vez + as listas da seção aberta (ListasPorSecao).
  const abrirTela = (api) => {
    const listas = new S.ListasPorSecao();
    const chamadas = ['cardapioConfig'];
    const estado = {};
    return {
      chamadas,
      estado,
      listas,
      async ir(sec, isGestor) {
        for (const l of listas.abrir(sec, isGestor)) {
          chamadas.push(LER_DA_LISTA[l]);
          try {
            estado[l] = { situacao: 'ok', valor: await api[LER_DA_LISTA[l]]() };
          } catch (e) {
            listas.falhou(l);
            estado[l] = { situacao: 'falhou', erro: e.message };
          }
        }
      },
    };
  };
  const SECOES = ['cardapio', 'eventos', 'horarios', 'encomenda', 'area', 'entrega', 'cupons', 'fidelidade', 'cashback', 'regras', 'banners', 'integracoes', 'robo', 'atendimento'];

  await caso('11 · contagem: o gestor que abre e fica na primeira aba → antes 11 chamadas, agora 1; Cupons depois = 2', async () => {
    const antes = [...montagemAntiga(false), ...montagemAntiga(true)];
    const api = { cardapioCupons: async () => [{ id: 'c1', codigo: 'BEMVINDO10' }] };
    const t = abrirTela(api);
    await t.ir('cardapio', false); // o perfil ainda vazio
    await t.ir('cardapio', true); // a tela reconhece o gestor
    const primeiraAba = t.chamadas.length;
    await t.ir('cupons', true);
    console.log(`    abrir na primeira aba: antes ${antes.length} chamadas → agora ${primeiraAba}; abrindo Cupons: ${t.chamadas.length}`);
    assert.equal(antes.length, 11);
    assert.equal(primeiraAba, 1);
    assert.deepEqual(t.chamadas, ['cardapioConfig', 'cardapioCupons']);
    assert.deepEqual(t.estado.cupons.valor, [{ id: 'c1', codigo: 'BEMVINDO10' }], 'Cupons não trouxe o cupom esperado');
    // Voltar à seção reaproveita a leitura.
    await t.ir('cardapio', true);
    await t.ir('cupons', true);
    assert.equal(t.chamadas.length, 2);
  });

  await caso('11 · o painel lê por seção, não tudo na montagem (o antigo reprova)', () => {
    assert.doesNotMatch(painel, /lerLoja\(\);\s*api\.cardapioBairros\(\)/, 'a montagem ainda lê as listas das seções fechadas');
    assert.match(painel, /useEffect\(\(\) => \{\s*lerLoja\(\);\s*\/\/[^\n]*\n\s*\}, \[\]\);/, 'a configuração da loja não é lida uma vez só');
    assert.match(painel, /for \(const l of listasPedidas\.abrir\(sec, isGestor\)\) lerLista\(l\);[^\n]*\n[^\n]*\n\s*\}, \[sec, isGestor\]\);/);
    // Cada lista pela leitura de sempre.
    for (const [l, fn] of [['Bairros', 'cardapioBairros'], ['Cupons', 'cardapioCupons'], ['RegrasSinal', 'regrasSinalEncomenda']])
      assert.match(painel, new RegExp(`function ler${l}\\(\\) \\{[\\s\\S]*?api\\.${fn}\\(\\)`), `ler${l} não usa api.${fn}`);
    assert.match(painel, /async function lerBanners\(\) \{[\s\S]*?api\.cardapioBanners\(\)/);
    assert.match(painel, /async function lerIntegracoes\(\) \{[\s\S]*?api\.integracoesDelivery\(\)/);
    for (const [l, chamada] of [['bairros', 'lerBairros()'], ['cupons', 'lerCupons()'], ['regrasSinal', 'lerRegrasSinal()'], ['banners', 'void lerBanners()']])
      assert.ok(painel.includes(`if (l === '${l}') ${chamada}`), `lerLista não lê ${l}`);
    assert.ok(painel.includes('else void lerIntegracoes();'));
  });

  await caso('11 · equivalência: cada lista é a da seção que a mostra, e nenhuma outra seção fica sem ela', () => {
    const blocoDaSecao = (sec) => {
      const i = painel.indexOf(`{sec === '${sec}' && `);
      assert.ok(i >= 0, `seção ${sec} não achada`);
      const proxima = painel.indexOf("{sec === '", i + 10);
      const fimDoPainel = painel.indexOf('\nfunction ', i); // a última seção vai até o fim do ConfigPanel
      return painel.slice(i, proxima >= 0 && proxima < fimDoPainel ? proxima : fimDoPainel);
    };
    const MARCADOR = { bairros: 'bairros={bairros}', banners: 'banners={banners}', cupons: 'cupons.map(', regrasSinal: 'regrasSinal.map(', integracoes: 'lista={integracoes}' };
    for (const sec of SECOES) {
      const bloco = blocoDaSecao(sec);
      const lidas = S.listasDaSecao(sec, true);
      for (const [l, marca] of Object.entries(MARCADOR))
        assert.equal(bloco.includes(marca), lidas.includes(l), `seção ${sec}: mostra ${l}? ${bloco.includes(marca)}; lê? ${lidas.includes(l)}`);
    }
    // No todo, as mesmas listas que a montagem antiga lia (as integrações só para o gestor).
    const todas = (g) => [...new Set(SECOES.flatMap((s) => S.listasDaSecao(s, g)).map((l) => LER_DA_LISTA[l]))].sort();
    assert.deepEqual(todas(true), montagemAntiga(true).slice(1).sort());
    assert.deepEqual(todas(false), montagemAntiga(false).slice(1).sort());
  });

  await caso('11 · V16: a lista não lida (lendo, falhou) nunca se grava vazia por cima; a que falhou é lida de novo ao reabrir', async () => {
    for (const e of [undefined, { situacao: 'lendo' }, { situacao: 'falhou', erro: 'x' }]) assert.equal(S.podeGravarLista(e), false);
    assert.equal(S.podeGravarLista({ situacao: 'ok' }), true);
    assert.match(painel, /async function salvarBairros\(lista: any\[\]\) \{\s*\/\/[^\n]*\n\s*if \(!podeGravarLista\(estadoLista\.bairros\)\)/, 'salvarBairros grava sem a leitura feita');
    assert.match(painel, /async function salvarRegrasSinal\(\) \{\s*\/\/[^\n]*\n\s*if \(!podeGravarLista\(estadoLista\.regrasSinal\)\)/, 'salvarRegrasSinal grava sem a leitura feita');
    assert.match(painel, /bairrosLidos\?\.situacao !== 'ok' \? \(\s*<ListaAindaNaoLida/, 'a lista de bairros aparece (e grava) sem a leitura');
    assert.match(painel, /estadoLista\.regrasSinal\?\.situacao !== 'ok' \? \(\s*<ListaAindaNaoLida/, 'as regras do sinal aparecem (e gravam) sem a leitura');
    assert.match(painel, /estadoLista\.cupons\?\.situacao !== 'ok' \? \(\s*<ListaAindaNaoLida/, '"Nenhum cupom" aparece sem a leitura');
    // A falha: a seção aberta de novo lê de novo; a lida não.
    let falhar = true;
    const t = abrirTela({ cardapioBairros: async () => { if (falhar) throw new Error('rede'); return [{ nome: 'Centro', taxa: 5 }]; } });
    await t.ir('area', true);
    assert.equal(t.estado.bairros.situacao, 'falhou');
    falhar = false;
    await t.ir('cardapio', true);
    await t.ir('area', true);
    assert.deepEqual(t.estado.bairros, { situacao: 'ok', valor: [{ nome: 'Centro', taxa: 5 }] });
    await t.ir('area', true);
    assert.deepEqual(t.chamadas, ['cardapioConfig', 'cardapioBairros', 'cardapioBairros']);
    // Quem não é gestor não lê as integrações (como antes); a tela que reconhece o gestor depois lê uma vez.
    const g = abrirTela({ integracoesDelivery: async () => [] });
    await g.ir('integracoes', false);
    assert.deepEqual(g.chamadas, ['cardapioConfig']);
    await g.ir('integracoes', true);
    await g.ir('integracoes', true);
    assert.deepEqual(g.chamadas, ['cardapioConfig', 'integracoesDelivery']);
  });

  console.log(`check:desempenho-delivery OK — ${n} casos`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
