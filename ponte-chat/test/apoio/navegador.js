'use strict';

// UM CHROME DE VERDADE PARA OS TESTES (0.8.1). Até a 0.8.0 os roteiros que a ponte roda DENTRO do Gestor só eram comparados
// como texto: a página de mentira respondia "ok" ao texto do roteiro, sem nenhuma página. Em 09/12/2026 o iFood trocou a
// tela do pedido, nenhum roteiro achava mais nada e os testes seguiram verdes por 15 dias. Aqui o roteiro roda numa página
// aberta num Chrome sem janela, pelo protocolo do depurador (o mesmo que a ponte usa), sem nenhuma dependência nova: o Chrome
// já existe nos servidores do GitHub e em qualquer PC de desenvolvimento.
//   • CHROME_PATH escolhe o programa; sem ele, procura nos lugares de sempre.
//   • Sem Chrome no PC, os testes de página são PULADOS com o aviso; no CI (variável CI), FALHAM — pular ali esconderia a
//     quebra que eles existem para mostrar.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera a promessa, no máximo `ms`. O relógio é desligado no fim: sobrando, ele segurava o processo do teste aberto. */
const noMaximo = (promessa, ms) => {
  let relogio;
  const prazo = new Promise((r) => (relogio = setTimeout(r, ms)));
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio));
};

/** Quanto o Chrome tem para abrir. Nas máquinas do GitHub ele leva de 3 a 13 s, e com 15 a bateria caía à toa (ERR-1995). */
const PRAZO_PARA_ABRIR = 60_000;

function acharChrome() {
  const lugares = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);
  return lugares.find((p) => fs.existsSync(p)) || null;
}

const PASTA_DE_TESTE = 'regem-ponte-teste-';

/** As pastas de rodadas que já acabaram (mais de 1 h) e que o Windows não deixou apagar na hora, com o PC cheio. */
function varrerPastasAntigas() {
  for (const nome of fs.readdirSync(os.tmpdir())) {
    if (!nome.startsWith(PASTA_DE_TESTE)) continue;
    const pasta = path.join(os.tmpdir(), nome);
    try {
      if (Date.now() - fs.statSync(pasta).mtimeMs > 3_600_000) fs.rmSync(pasta, { recursive: true, force: true });
    } catch {
      // ainda presa: fica para a próxima rodada
    }
  }
}

/** Serve a pasta `test/paginas` em 127.0.0.1 (porta livre). */
function servirPaginas() {
  const raiz = path.join(__dirname, '..', 'paginas');
  const servidor = http.createServer((req, res) => {
    const nome = path.basename(new URL(req.url, 'http://x').pathname);
    const arquivo = path.join(raiz, nome);
    if (!nome.endsWith('.html') || !fs.existsSync(arquivo)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(arquivo));
  });
  return new Promise((r) => servidor.listen(0, '127.0.0.1', () => r({ servidor, base: `http://127.0.0.1:${servidor.address().port}` })));
}

/**
 * Uma ligação do depurador (WebSocket do próprio Node): `mandar(método, parâmetros, sessão)`. O Chrome que fecha no meio
 * REJEITA na hora o que esperava resposta e o que for pedido depois: sem isso, a limpeza do teste ("feche a página", que não
 * tem prazo) esperava para sempre, e o corte do instalador ficou uma hora parado (ERR-2042).
 */
async function ligar(endereco) {
  const ws = new WebSocket(endereco);
  await new Promise((ok, erro) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', () => erro(new Error('o Chrome não aceitou a ligação do depurador')), { once: true });
  });
  let n = 0;
  let caiu = null;
  const esperando = new Map();
  const ouvintes = new Set();
  let avisarQueda;
  const queda = new Promise((_, erro) => (avisarQueda = erro));
  queda.catch(() => null); // só quem espera por ela trata
  ws.addEventListener('close', () => {
    caiu = new Error('o Chrome de teste fechou no meio (a ligação do depurador caiu)');
    for (const { erro } of esperando.values()) erro(caiu);
    esperando.clear();
    avisarQueda(caiu);
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && esperando.has(m.id)) {
      const { ok, erro } = esperando.get(m.id);
      esperando.delete(m.id);
      if (m.error) erro(new Error(`${m.error.message}`));
      else ok(m.result);
      return;
    }
    for (const f of [...ouvintes]) f(m);
  });
  const mandar = (method, params = {}, sessionId) =>
    new Promise((ok, erro) => {
      if (caiu) return erro(caiu);
      const id = ++n;
      esperando.set(id, { ok, erro });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return { mandar, ouvintes, queda, fechar: () => ws.close() };
}

/**
 * Abre o Chrome sem janela. Devolve { abrir(endereco), fechar() }; `abrir` devolve a página com `executeJavaScript` (o mesmo
 * contrato do Electron: a expressão roda no quadro principal e o valor volta por cópia) e `cdp` (o depurador da página).
 */
async function abrirNavegador() {
  const programa = acharChrome();
  if (!programa) return null;
  const { servidor, base } = await servirPaginas();
  varrerPastasAntigas();
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), PASTA_DE_TESTE));
  const processo = spawn(
    programa,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${dados}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-gpu',
      '--window-size=1366,900',
      ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  // PEDE para o Chrome sair e só derruba o que não sair em 5 s: derrubado, os processos filhos dele seguravam a pasta de
  // dados, as tentativas de apagar falhavam todas e cada rodada deixava uma pasta para trás na Temp (ERR-2042).
  const fecharTudo = async (pedirParaSair = null) => {
    const saiu = () => processo.exitCode !== null || processo.signalCode !== null;
    const fim = new Promise((r) => (saiu() ? r() : processo.once('exit', r)));
    if (pedirParaSair && !saiu()) {
      pedirParaSair();
      await noMaximo(fim, 5000);
    }
    if (!saiu()) {
      processo.kill();
      await noMaximo(fim, 5000);
    }
    // sem esperar as conexões que os processos filhos do Chrome derrubado ainda seguram (com o PC cheio, passavam de 10 s)
    await new Promise((r) => {
      servidor.close(r);
      servidor.closeAllConnections();
    });
    // o Windows ainda segura a pasta por um instante depois de o processo sair
    for (let i = 0; i < 10; i++) {
      try {
        fs.rmSync(dados, { recursive: true, force: true });
        break;
      } catch {
        await esperar(200);
      }
    }
  };
  try {
    const marca = path.join(dados, 'DevToolsActivePort');
    let porta = null;
    let caminho = null;
    const limite = performance.now() + PRAZO_PARA_ABRIR;
    while (!porta) {
      if (processo.exitCode !== null || processo.signalCode !== null) throw new Error(`o Chrome fechou ao abrir (código ${processo.exitCode ?? processo.signalCode})`);
      const linhas = fs.existsSync(marca) ? fs.readFileSync(marca, 'utf8').trim().split('\n') : [];
      if (linhas.length >= 2) [porta, caminho] = linhas;
      else if (performance.now() > limite) throw new Error(`o Chrome não abriu o depurador em ${PRAZO_PARA_ABRIR / 1000} s`);
      else await esperar(100);
    }
    const nav = await ligar(`ws://127.0.0.1:${porta}${caminho}`);

    /** Uma página nova neste endereço de `test/paginas` (cada teste a sua). */
    const abrir = async (endereco) => {
      const { targetId } = await nav.mandar('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await nav.mandar('Target.attachToTarget', { targetId, flatten: true });
      const cdp = (metodo, p) => nav.mandar(metodo, p, sessionId);
      await cdp('Page.enable');
      await cdp('Runtime.enable');
      const carregou = new Promise((ok) => {
        const f = (m) => {
          if (m.sessionId !== sessionId || m.method !== 'Page.loadEventFired') return;
          nav.ouvintes.delete(f);
          ok();
        };
        nav.ouvintes.add(f);
      });
      await cdp('Page.navigate', { url: `${base}/${endereco}` });
      await Promise.race([carregou, nav.queda]);
      const executeJavaScript = async (s) => {
        const r = await cdp('Runtime.evaluate', { expression: s, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(`na página: ${(r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text}`);
        return r.result ? r.result.value : undefined;
      };
      return { executeJavaScript, cdp, fechar: () => nav.mandar('Target.closeTarget', { targetId }).catch(() => null) };
    };
    return {
      abrir,
      /** Só para o teste do próprio apoio: mata o Chrome sem avisar a ligação. */
      derrubar: async () => {
        const fim = new Promise((r) => processo.once('exit', r));
        processo.kill('SIGKILL');
        await fim;
      },
      fechar: async () => {
        await fecharTudo(() => nav.mandar('Browser.close').catch(() => null));
        nav.fechar();
      },
    };
  } catch (e) {
    await fecharTudo();
    throw e;
  }
}

module.exports = { abrirNavegador, acharChrome, esperar };
