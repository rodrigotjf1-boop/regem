// Confere as correções da auditoria de Desempenho, rodada 2, nas TELAS (frente E), sem navegador e sem relógio de verdade:
//  · DES-R1-31 — as leituras de apresentação do WhatsApp (conversas e mensagens), do Painel de produção, das Encomendas e da
//    Frota param com a aba oculta (`lib/leitura-com-aba-visivel.ts`). Roda os EFEITOS de verdade das telas, tirados do fonte
//    pela árvore do TypeScript, com relógio e aba falsos.
// Cada parte tem (a) a CONTAGEM que o código antigo faz a mais — e que reprova com o arquivo antigo no lugar — e (b) a
// EQUIVALÊNCIA (a mesma entrada, a mesma saída). Nenhum teste mede tempo. Transpila com o TypeScript do projeto e roda asserts
// do Node. Uso: npm run check:desempenho-telas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-desempenho-telas-'));
const OPCOES = { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } };
for (const nome of ['leitura-com-aba-visivel']) {
  const js = ts.transpileModule(readFileSync(join(src, 'lib', `${nome}.ts`), 'utf8'), OPCOES).outputText;
  writeFileSync(join(tmp, `${nome}.mjs`), js);
}
const lv = await import(pathToFileURL(join(tmp, 'leitura-com-aba-visivel.mjs')).href);
// O fim de linha vira LF: no Windows (autocrlf) a cópia de trabalho vem com CRLF; no CI, com LF.
const lerFonte = (arquivo) => readFileSync(join(src, ...arquivo.split('/')), 'utf8').replace(/\r\n/g, '\n');

/**
 * A função passada ao `useEffect`/`useMemo` (`gancho`) da tela que contém todos os `trechos` — achada pela árvore do TypeScript,
 * não por expressão regular —, transpilada e devolvida pronta para rodar num escopo simulado: `montar(escopo)` devolve a função.
 */
function funcaoDoGancho(arquivo, gancho, trechos) {
  const fonte = lerFonte(arquivo);
  const sf = ts.createSourceFile(arquivo, fonte, ts.ScriptTarget.Latest, true, arquivo.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const achados = [];
  const visitar = (no) => {
    if (ts.isCallExpression(no) && ts.isIdentifier(no.expression) && no.expression.text === gancho) {
      const fn = no.arguments[0];
      if (fn && ts.isArrowFunction(fn) && trechos.every((t) => fn.getText(sf).includes(t))) achados.push(fn.getText(sf));
    }
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  if (achados.length !== 1) throw new Error(`${arquivo}: ${achados.length} ${gancho} com ${trechos.join(' + ')} (esperado 1)`);
  const js = ts.transpileModule(`const __fn = ${achados[0]};`, OPCOES).outputText;
  return (escopo) => new Function(...Object.keys(escopo), `${js}\nreturn __fn;`)(...Object.values(escopo));
}

let n = 0;
const falhas = [];
// Cada caso roda mesmo se um anterior falhou (a lista diz todos os que reprovaram).
const caso = async (nome, fn) => {
  try {
    await fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n     ', String(e?.message ?? e).split('\n').slice(0, 12).join('\n      '));
  }
};

try {
  // ═══ DES-R1-31 — as quatro telas que liam em segundo plano ══════════════════════════════════════════════════════════════

  /** Relógio falso (só intervalos) e aba falsa; os `setInterval` da tela e os do `lerComAbaVisivel` correm no mesmo relógio. */
  function ambienteFalso() {
    let agora = 0;
    let prox = 1;
    let oculta = false;
    const timers = new Map();
    const ouvintes = new Set();
    const amb = {
      oculta: () => oculta,
      aoMudar: (fn) => (ouvintes.add(fn), () => ouvintes.delete(fn)),
      repetir: (fn, ms) => {
        const id = prox++;
        timers.set(id, { em: agora + ms, cada: ms, fn });
        return id;
      },
      parar: (id) => timers.delete(id),
    };
    return {
      amb,
      timers,
      ouvintes,
      agora: () => agora,
      oculta: () => oculta,
      mudar(o) {
        oculta = o;
        for (const f of [...ouvintes]) f();
      },
      ate(t) {
        for (;;) {
          let menor = null;
          for (const [id, x] of timers) if (x.em <= t && (!menor || x.em < menor[1].em)) menor = [id, x];
          if (!menor) break;
          agora = menor[1].em;
          menor[1].em += menor[1].cada;
          menor[1].fn();
        }
        agora = t;
      },
    };
  }
  /** O comportamento de ANTES: repetir sem olhar a aba (o `setInterval` cru). */
  const repetirSempre = (ler, ms, amb) => {
    const h = amb.repetir(() => ler(), ms);
    return () => amb.parar(h);
  };

  // Os cinco leitores de apresentação: o efeito que os relê, o intervalo e o que o auditor contou em 10 min de aba oculta.
  const LEITORES = [
    { nome: 'conversas', arquivo: 'app/whatsapp/page.tsx', trechos: ['carregarConversas', '8000'], leitor: 'carregarConversas', ms: 8000, auditor: 75 },
    { nome: 'mensagens', arquivo: 'app/whatsapp/page.tsx', trechos: ['carregarMsgs(selJids)', '4000'], leitor: 'carregarMsgs', ms: 4000, auditor: 150 },
    { nome: 'pedidos', arquivo: 'app/pedidos/page.tsx', trechos: ['reload', '15000'], leitor: 'reload', ms: 15000, auditor: 40 },
    { nome: 'encomendas', arquivo: 'app/encomendas/page.tsx', trechos: ['reload', '20000'], leitor: 'reload', ms: 20000, auditor: 30 },
    { nome: 'frota', arquivo: 'app/frota/page.tsx', trechos: ['carregar', '30000'], leitor: 'carregar', ms: 30000, auditor: 20 },
  ];

  /** O escopo da tela: os nomes que o efeito usa, com o relógio falso; cada leitura anota a hora e se a aba estava oculta. */
  function escopoDaTela(e, leituras, guarda) {
    const ler = (leitor) => () => {
      leituras.push({ leitor, t: e.agora(), oculta: e.oculta() });
      return Promise.resolve();
    };
    return {
      setInterval: (fn, ms) => e.amb.repetir(fn, ms),
      clearInterval: (id) => e.amb.parar(id),
      setTimeout: () => {
        throw new Error('o efeito usou setTimeout (o check não simula)');
      },
      clearTimeout: () => undefined,
      lerComAbaVisivel: (fn, ms) => guarda(fn, ms, e.amb),
      getToken: () => 'token-de-teste',
      getCategoria: () => 'presidente',
      router: {
        replace: () => {
          throw new Error('a tela mandou para o login');
        },
      },
      setCat: () => undefined,
      setAgora: () => undefined,
      setMsgs: () => undefined,
      setTexto: () => undefined,
      selJidsRef: { current: '' },
      selJids: '5521900000000@s.whatsapp.net', // uma conversa selecionada
      conectado: true,
      carregarConversas: ler('carregarConversas'),
      carregarMsgs: ler('carregarMsgs'),
      reload: ler('reload'),
      carregar: ler('carregar'),
    };
  }

  /**
   * O cenário do auditor: a tela abre em t=0, à vista por 2 min, oculta por 10 min (até 720 s), volta e fica mais 2 min à
   * vista; depois sai (a limpeza do efeito). `guarda` é o `lerComAbaVisivel` que a tela recebe (o de verdade, ou o de antes).
   */
  function cenario(l, guarda, { ocultaAoAbrir = false } = {}) {
    const e = ambienteFalso();
    if (ocultaAoAbrir) e.mudar(true);
    const leituras = [];
    const efeito = funcaoDoGancho(l.arquivo, 'useEffect', l.trechos)(escopoDaTela(e, leituras, guarda));
    const limpar = efeito();
    const volta = ocultaAoAbrir ? 300_000 : 720_000;
    if (!ocultaAoAbrir) {
      e.ate(120_000);
      e.mudar(true);
    }
    e.ate(volta);
    const antesDaVolta = leituras.length;
    e.mudar(false);
    const naVolta = leituras.length - antesDaVolta;
    e.ate(volta + 120_000);
    if (typeof limpar === 'function') limpar();
    const minhas = leituras.filter((x) => x.leitor === l.leitor);
    assert.equal(minhas.length, leituras.length, `${l.nome}: o efeito só chama o próprio leitor`);
    return {
      ocultas: minhas.filter((x) => x.oculta && x.t > 0).length, // a leitura inicial (t=0) é da tela, mesmo oculta
      naVolta,
      visiveis: minhas.filter((x) => !x.oculta).map((x) => x.t),
      inicial: minhas.filter((x) => x.t === 0).length,
      timers: e.timers.size,
      ouvintes: e.ouvintes.size,
    };
  }

  await caso('DES-R1-31: 10 min de aba oculta — 315 → 0 leituras (75 conversas, 150 mensagens, 40 pedidos, 30 encomendas, 20 frota)', () => {
    let agora = 0;
    let antes = 0;
    const porLeitor = [];
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      const velho = cenario(l, repetirSempre);
      porLeitor.push(`${l.nome} ${velho.ocultas} → ${novo.ocultas}`);
      assert.equal(velho.ocultas, l.auditor, `${l.nome}: sem a guarda, ${velho.ocultas} leituras com a aba oculta (o auditor contou ${l.auditor})`);
      agora += novo.ocultas;
      antes += velho.ocultas;
    }
    console.log(`     segundo plano: ${porLeitor.join(' · ')}`);
    assert.equal(antes, 315);
    assert.equal(agora, 0, `com a aba oculta a tela ainda leu ${agora} vezes (${porLeitor.join(', ')})`);
  });

  await caso('DES-R1-31: na volta, cada leitor atualiza UMA vez, na hora (o que mudou com a aba oculta aparece já)', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      assert.equal(novo.naVolta, 1, `${l.nome}: ${novo.naVolta} leituras na volta (esperado 1)`);
      assert.ok(novo.visiveis.includes(720_000), `${l.nome}: a leitura da volta (720 s) com a aba à vista`);
    }
  });

  await caso('DES-R1-31: equivalência — à vista, as mesmas leituras nas mesmas horas (a inicial, as de 2 min e o ritmo depois da volta)', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      const velho = cenario(l, repetirSempre);
      // a única leitura à vista que o antigo não tem é a da volta (720 s: no antigo, a de 720 s saiu com a aba ainda oculta)
      const semAVolta = (x) => x.visiveis.filter((t) => t !== 720_000);
      assert.deepEqual(semAVolta(novo), semAVolta(velho), `${l.nome}: o ritmo à vista`);
      const depois = novo.visiveis.filter((t) => t > 720_000);
      for (let i = 1; i < depois.length; i++) assert.equal(depois[i] - depois[i - 1], l.ms, `${l.nome}: o intervalo depois da volta`);
      assert.equal(novo.visiveis.filter((t) => t <= 120_000).length, 120_000 / l.ms + 1, `${l.nome}: a leitura inicial e as de 2 min à vista`);
    }
  });

  await caso('DES-R1-31: aberta já oculta — a leitura inicial fica (a tela precisa dos dados); nada mais até aparecer', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel, { ocultaAoAbrir: true });
      assert.equal(novo.inicial, 1, `${l.nome}: a leitura inicial`);
      assert.equal(novo.ocultas, 0, `${l.nome}: ${novo.ocultas} leituras com a aba oculta`);
      assert.equal(novo.naVolta, 1, `${l.nome}: uma leitura ao aparecer`);
    }
  });

  await caso('DES-R1-31: ao sair da tela (a limpeza do efeito), nenhum relógio nem ouvinte da aba fica para trás', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      assert.equal(novo.timers, 0, `${l.nome}: ${novo.timers} relógios depois da limpeza`);
      assert.equal(novo.ouvintes, 0, `${l.nome}: ${novo.ouvintes} ouvintes da aba depois da limpeza`);
    }
  });

  await caso('DES-R1-31: as quatro telas importam a guarda da aba de `lib/leitura-com-aba-visivel`', () => {
    for (const arq of new Set(LEITORES.map((l) => l.arquivo))) {
      assert.match(lerFonte(arq), /import \{ lerComAbaVisivel \} from '@\/lib\/leitura-com-aba-visivel';/, arq);
    }
  });

  if (falhas.length) {
    console.error(`check-desempenho-telas: ${falhas.length} caso(s) reprovado(s), ${n} ok`);
    process.exitCode = 1;
  } else console.log(`check-desempenho-telas: ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
