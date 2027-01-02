// Confere as leituras das telas da auditoria de Desempenho, rodada 1 (frente D), sem navegador e sem relógio de verdade:
//  · DES-R1-05 — a releitura da fila do KDS sob rajada de eventos de cartão (`src/lib/releitura-agrupada.ts`);
//  · DES-R1-16 e DES-R1-17 — a leitura de apresentação que para com a aba oculta (`src/lib/leitura-com-aba-visivel.ts`),
//    na Retirada do PDV e na página do link do Mister.
// Cada contagem é rodada também contra o comportamento ANTIGO (uma leitura por evento; repetir sem olhar a aba) e tem de
// reprovar nele. Por fim, confere que as telas usam as libs. Transpila com o TypeScript do projeto e roda asserts do Node.
// Uso: npm run check:leituras-da-tela
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-leituras-'));
for (const nome of ['releitura-agrupada', 'leitura-com-aba-visivel', 'kds-tela', 'senha', 'hoje-na-loja', 'pausa-do-pagamento', 'escolha-no-item', 'kds-fila']) {
  const js = ts.transpileModule(readFileSync(join(raiz, 'lib', `${nome}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  })
    .outputText.replace("'./senha'", "'./senha.mjs'")
    .replace("'./hoje-na-loja'", "'./hoje-na-loja.mjs'")
    .replace("'./escolha-no-item'", "'./escolha-no-item.mjs'")
    .replace("'./pausa-do-pagamento'", "'./pausa-do-pagamento.mjs'");
  writeFileSync(join(tmp, `${nome}.mjs`), js);
}
const ra = await import(pathToFileURL(join(tmp, 'releitura-agrupada.mjs')).href);
const lv = await import(pathToFileURL(join(tmp, 'leitura-com-aba-visivel.mjs')).href);
const kt = await import(pathToFileURL(join(tmp, 'kds-tela.mjs')).href);
const kf = await import(pathToFileURL(join(tmp, 'kds-fila.mjs')).href);
// O fim de linha vira LF: no Windows (autocrlf) a cópia de trabalho vem com CRLF; no CI, com LF.
const lerTela = (...partes) => readFileSync(join(raiz, ...partes), 'utf8').replace(/\r\n/g, '\n');
const telaKds = lerTela('app', 'kds', 'page.tsx');
const telaRetirada = lerTela('app', 'pdv', 'retirada', 'page.tsx');
const telaMister = lerTela('components', 'mister', 'publico', 'autorizar-pelo-link.tsx');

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
    console.log('  ✗', nome, '\n     ', String(e?.message ?? e).split('\n')[0]);
  }
};
const esvaziar = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

// ── DES-R1-05 ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Leituras falsas que só terminam quando o teste manda (`concluir`); conta as emitidas e o pico ao mesmo tempo. */
function leiturasFalsas() {
  const st = { emitidas: 0, emVoo: 0, pico: 0, abertas: [] };
  st.ler = (resultado) => {
    st.emitidas++;
    st.emVoo++;
    st.pico = Math.max(st.pico, st.emVoo);
    let fim;
    const p = new Promise((res, rej) => (fim = { res, rej }));
    st.abertas.push({ fim, resultado });
    return p.finally(() => st.emVoo--);
  };
  st.concluir = async (i = 0, falhar = false) => {
    const [a] = st.abertas.splice(i, 1);
    if (falhar) a.fim.rej(new Error('falhou'));
    else a.fim.res(typeof a.resultado === 'function' ? a.resultado() : a.resultado);
    await esvaziar();
  };
  st.concluirTodas = async () => {
    while (st.abertas.length) await st.concluir(0);
  };
  return st;
}

/** O comportamento de ANTES: cada evento relê na hora (`void carregarFila()`). */
const semAgrupar = () => ({ pedir: (_chave, ler) => void ler(), encerrar() {} });

/** A régua do auditor: 20 eventos de cartões distintos antes de a 1ª leitura terminar → 2 leituras, pico 1. */
async function rajadaDe20(controle) {
  const f = leiturasFalsas();
  for (let i = 0; i < 20; i++) controle.pedir('fila|CHAPA|-|todos#sessao', () => f.ler());
  await esvaziar();
  await f.concluirTodas();
  await f.concluirTodas();
  assert.equal(f.emitidas, 2, `leituras da fila: ${f.emitidas} (esperado 2)`);
  assert.equal(f.pico, 1, `pico de leituras ao mesmo tempo: ${f.pico} (esperado 1)`);
}

await (async () => {
  try {
    await caso('DES-R1-05: rajada de 20 cartões — 20 → 2 leituras da fila, pico 20 → 1 (e o antigo reprova)', async () => {
      await rajadaDe20(ra.criarReleituraAgrupada());
      await assert.rejects(() => rajadaDe20(semAgrupar()), /leituras da fila: 20/);
    });

    await caso('DES-R1-05: o 1º evento lê na hora; o evento depois que a leitura terminou lê na hora de novo', async () => {
      const c = ra.criarReleituraAgrupada();
      const f = leiturasFalsas();
      c.pedir('k', () => f.ler());
      assert.equal(f.emitidas, 1, 'sai síncrona, como o `void carregarFila()`');
      await f.concluir();
      assert.equal(f.emitidas, 1, 'sem evento no meio: nenhuma releitura extra');
      c.pedir('k', () => f.ler());
      assert.equal(f.emitidas, 2);
      await f.concluirTodas();
    });

    await caso('DES-R1-05: a releitura do fim usa a ÚLTIMA leitura passada (a de agora)', async () => {
      const c = ra.criarReleituraAgrupada();
      const quem = [];
      const f = leiturasFalsas();
      c.pedir('k', () => (quem.push('a'), f.ler()));
      c.pedir('k', () => (quem.push('b'), f.ler()));
      c.pedir('k', () => (quem.push('c'), f.ler()));
      await f.concluirTodas();
      await f.concluirTodas();
      assert.deepEqual(quem, ['a', 'c']);
    });

    await caso('DES-R1-05: outra estação/sessão (outra chave) lê na hora; a que esperava, da chave de antes, não sai', async () => {
      const c = ra.criarReleituraAgrupada();
      const f = leiturasFalsas();
      const lidas = [];
      c.pedir('CHAPA#sessao', () => (lidas.push('CHAPA'), f.ler()));
      c.pedir('CHAPA#sessao', () => (lidas.push('CHAPA-fim'), f.ler())); // espera a em curso
      c.pedir('FRITA#sessao', () => (lidas.push('FRITA'), f.ler())); // trocou a estação: sai já
      assert.deepEqual(lidas, ['CHAPA', 'FRITA']);
      c.pedir('FRITA#sessao', () => (lidas.push('FRITA-fim'), f.ler())); // espera a da FRITA
      await f.concluir(0); // a da CHAPA termina: não dispara nada (a FRITA assumiu)
      assert.deepEqual(lidas, ['CHAPA', 'FRITA']);
      await f.concluir(0); // a da FRITA termina: sai a do fim
      assert.deepEqual(lidas, ['CHAPA', 'FRITA', 'FRITA-fim']);
      await f.concluirTodas();
      // o token do aparelho × a pessoa logada também é outra chave
      const c2 = ra.criarReleituraAgrupada();
      const g = leiturasFalsas();
      c2.pedir('aparelho|todos#aparelho:tk1', () => g.ler());
      c2.pedir('aparelho|todos#sessao', () => g.ler());
      assert.equal(g.emitidas, 2);
      await g.concluirTodas();
    });

    await caso('DES-R1-05: a leitura que FALHA (ou lança) não prende a fila — a do fim sai do mesmo jeito', async () => {
      const c = ra.criarReleituraAgrupada();
      const f = leiturasFalsas();
      c.pedir('k', () => f.ler());
      c.pedir('k', () => f.ler());
      await f.concluir(0, true);
      assert.equal(f.emitidas, 2);
      await f.concluirTodas();
      let depois = 0;
      c.pedir('k', () => {
        throw new Error('quebrou');
      });
      await esvaziar();
      c.pedir('k', () => (depois++, f.ler()));
      assert.equal(depois, 1, 'a que lançou não deixou leitura "em curso" para sempre');
      await f.concluirTodas();
    });

    await caso('DES-R1-05: a tela saiu (`encerrar`) — a que esperava não sai, e nada mais sai', async () => {
      const c = ra.criarReleituraAgrupada();
      const f = leiturasFalsas();
      c.pedir('k', () => f.ler());
      c.pedir('k', () => f.ler());
      c.encerrar();
      await f.concluirTodas();
      c.pedir('k', () => f.ler());
      assert.equal(f.emitidas, 1);
    });

    // A equivalência do auditor: o servidor ganha os 20 cartões um a um (o aviso sai DEPOIS de gravar); a tela pinta pela
    // barreira de sempre (KDS-R1-41) e o som do pedido novo pelo `novosNaTela` (KDS-R1-24). Antes e agora: a mesma fila no
    // fim, os mesmos 20 cartões anunciados e nenhum esperado sobrando.
    async function simular(controle, ordemDasRespostas) {
      const servidor = [];
      const ctl = kt.novoControleDaFila();
      let naTela = [];
      let esperados = new Map();
      const anunciados = new Set();
      const f = leiturasFalsas();
      const carregarFila = () => {
        const seq = kt.pedirLeituraDaFila(ctl, 'fila|CHAPA|-|todos#sessao');
        const foto = servidor.map((x) => ({ ...x })); // o que o servidor tinha quando a leitura saiu
        return f.ler(() => foto).then((lista) => {
          if (!kt.respostaDaFilaVale(ctl, seq)) return null;
          naTela = lista;
          const { tocar, restam } = kf.novosNaTela(esperados, lista, (l, id) => l.find((x) => x.id === id), 0);
          esperados = restam;
          for (const id of tocar) anunciados.add(id);
          return lista;
        });
      };
      for (let i = 0; i < 20; i++) {
        const id = `c${i}`;
        servidor.push({ id, senha: 100 + i });
        esperados.set(id, 0); // o manipulador guarda o esperado POR EVENTO (fica igual)
        controle.pedir('fila|CHAPA|-|todos#sessao', carregarFila);
        if (i === 4) await f.concluir(0); // uma leitura termina no meio da rajada
      }
      await esvaziar();
      while (f.abertas.length) await f.concluir(ordemDasRespostas === 'invertida' ? f.abertas.length - 1 : 0);
      await esvaziar();
      return { ids: naTela.map((x) => x.id), anunciados: [...anunciados].sort(), sobram: esperados.size, emitidas: f.emitidas };
    }

    await caso('DES-R1-05: equivalência — a mesma fila (20 cartões), os 20 anunciados e nenhum esperado sobrando', async () => {
      const todos = Array.from({ length: 20 }, (_, i) => `c${i}`);
      for (const ordem of ['em ordem', 'invertida']) {
        const antes = await simular(semAgrupar(), ordem);
        const agora = await simular(ra.criarReleituraAgrupada(), ordem);
        assert.deepEqual(agora.ids, todos, `agora (${ordem})`);
        assert.deepEqual(antes.ids, todos, `antes (${ordem})`);
        assert.deepEqual(agora.anunciados, [...todos].sort());
        assert.deepEqual(antes.anunciados, agora.anunciados);
        assert.equal(agora.sobram, 0);
        assert.equal(antes.sobram, 0);
        assert.ok(agora.emitidas <= 3 && antes.emitidas === 20, `leituras: antes ${antes.emitidas}, agora ${agora.emitidas}`);
      }
    });

    await caso('DES-R1-05: a página agrupa SÓ a releitura do evento de cartão; aviso, som e esperado seguem por evento', async () => {
      const m = telaKds.match(/socket\.on\('producao:atualizado', \(p: any\) => \{([\s\S]*?)\n {4}\}\);/);
      assert.ok(m, 'o manipulador do evento de cartão foi achado');
      const corpo = m[1];
      assert.doesNotMatch(corpo, /void carregarFila\(\)/, 'o evento não relê direto');
      assert.match(corpo, /releituraDoEvento\.pedir\(chaveDaFilaAgora\(\), \(\) => carregarFila\(\)\);/);
      // o que é por evento vem ANTES da releitura, no mesmo manipulador
      const iPedir = corpo.indexOf('releituraDoEvento.pedir(');
      for (const porEvento of ["bip('urgente')", 'setAlertas((prev) =>', 'novosEsperadosRef.current.set(']) {
        const i = corpo.indexOf(porEvento);
        assert.ok(i >= 0 && i < iPedir, `${porEvento} segue por evento, antes da releitura`);
      }
      assert.match(telaKds, /const releituraDoEvento = criarReleituraAgrupada\(\);/);
      assert.match(telaKds, /return \(\) => \{\n {6}releituraDoEvento\.encerrar\(\);/);
      // a chave do agrupamento é a MESMA conta da barreira do `carregarFila` (escopo + credencial)
      const chave = "`${escopo}#${aparelho ? `aparelho:${aparelho}` : 'sessao'}`";
      assert.equal(telaKds.split(chave).length - 1, 2, 'a chave aparece no `carregarFila` e no `chaveDaFilaAgora`');
      const escopo =
        'const escopo = escopoDaFila({ aparelho: !!aparelho, despacho, kds: kdsRef.current, setor: setorRef.current, canal: canalRef.current });';
      assert.equal(telaKds.split(escopo).length - 1, 2, 'o escopo é a mesma conta nos dois');
      const aj = telaKds.match(/const chaveDaFilaAgora = useCallback\(\(\) => \{([\s\S]*?)\n {2}\}, \[\]\);/);
      assert.ok(aj, 'o ajudante da chave foi achado');
      assert.match(aj[1], /const aparelho = getToken\(\) \? null : tokenDoAparelho\(\);/);
      assert.match(aj[1], /const despacho = !aparelho && despachoRef\.current && !!kdsRef\.current;/);
    });

    // ── DES-R1-16 e DES-R1-17 ──────────────────────────────────────────────────────────────────────────────────────────────

    /** Relógio falso (só intervalos) e aba falsa. */
    function ambienteFalso() {
      let agora = 0;
      let prox = 1;
      const timers = new Map();
      let oculta = false;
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
        agora: () => agora,
        timers,
        ouvintes,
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
    /** O comportamento de ANTES: `setInterval` sem olhar a aba. */
    const repetirSempre = (ler, ms, amb) => {
      const h = amb.repetir(() => ler(), ms);
      return () => amb.parar(h);
    };

    /** A Retirada no cenário do auditor: abre em t=0, oculta em 1 s, volta em 600 s, fecha em 900 s; 3 consultas por leitura. */
    function retirada(repetir) {
      const e = ambienteFalso();
      const servidor = [];
      let naTela = [];
      const disparos = [];
      const reload = () => {
        disparos.push(e.agora());
        naTela = servidor.slice();
      };
      reload(); // a leitura inicial (a tela)
      const limpar = repetir(reload, 15000, e.amb);
      e.ate(1000);
      e.mudar(true);
      e.ate(450_000);
      servidor.push('pedido-450s'); // criado com a aba oculta
      e.ate(600_000);
      e.mudar(false);
      const naVolta = naTela.slice();
      e.ate(900_000);
      limpar();
      return { disparos, consultas: disparos.length * 3, naVolta, timers: e.timers.size, ouvintes: e.ouvintes.size };
    }

    await caso('DES-R1-16: Retirada oculta de 1 s a 600 s em 15 min — 183 → 66 consultas (61 → 22 disparos; o antigo reprova)', async () => {
      const agora = retirada(lv.lerComAbaVisivel);
      assert.equal(agora.disparos.length, 22);
      assert.equal(agora.consultas, 66);
      const antes = retirada(repetirSempre);
      assert.equal(antes.consultas, 183, 'o comportamento antigo dá os 183 do auditor');
      assert.throws(() => assert.equal(antes.consultas, 66));
      assert.equal(agora.timers, 0, 'a limpeza parou o relógio');
      assert.equal(agora.ouvintes, 0, 'a limpeza parou de ouvir a aba');
    });

    await caso('DES-R1-16: equivalência — o pedido criado em 450 s aparece na volta; visível, o intervalo segue 15 s', async () => {
      const agora = retirada(lv.lerComAbaVisivel);
      const antes = retirada(repetirSempre);
      assert.deepEqual(agora.naVolta, ['pedido-450s']);
      assert.deepEqual(antes.naVolta, ['pedido-450s']);
      assert.deepEqual(agora.disparos.slice(0, 2), [0, 600_000], 'nada com a aba oculta; uma leitura na volta');
      const visivel = agora.disparos.slice(1);
      for (let i = 1; i < visivel.length; i++) assert.equal(visivel[i] - visivel[i - 1], 15000);
      assert.equal(agora.disparos.at(-1), 900_000);
    });

    /** O link do Mister: abre em t=0 (o Regem executando), oculto até 1.200 s, o trabalho termina em 1.230 s. */
    function mister(repetir) {
      const e = ambienteFalso();
      let estado = 'executando';
      let naTela = null;
      let leituras = 0;
      let limpar = null;
      const ler = () => {
        leituras++;
        naTela = e.agora() >= 1_230_000 ? 'feito' : 'executando';
        // o efeito da página: fora de ESPERANDO, a repetição sai (a limpeza do useEffect)
        if (naTela !== estado) {
          estado = naTela;
          if (estado !== 'executando' && limpar) {
            limpar();
            limpar = null;
          }
        }
      };
      ler(); // a leitura inicial
      limpar = repetir(ler, 3000, e.amb);
      e.mudar(true);
      e.ate(1_200_000);
      e.mudar(false);
      e.ate(1_300_000);
      return { leituras, naTela, timers: e.timers.size };
    }

    await caso('DES-R1-17: link do Mister 20 min em segundo plano — 411 → 12 leituras (o antigo reprova)', async () => {
      const agora = mister(lv.lerComAbaVisivel);
      assert.equal(agora.leituras, 12);
      const antes = mister(repetirSempre);
      assert.equal(antes.leituras, 411, 'o comportamento antigo dá as 411 do auditor');
      assert.equal(agora.timers, 0);
    });

    await caso('DES-R1-17: equivalência — as duas mostram o "feito" em 1.230 s', async () => {
      assert.equal(mister(lv.lerComAbaVisivel).naTela, 'feito');
      assert.equal(mister(repetirSempre).naTela, 'feito');
    });

    await caso('aba aberta já oculta: não repete até aparecer; evento repetido de "visível" não dobra o relógio', async () => {
      const e = ambienteFalso();
      e.mudar(true);
      let leituras = 0;
      const limpar = lv.lerComAbaVisivel(() => leituras++, 1000, e.amb);
      e.ate(10_000);
      assert.equal(leituras, 0);
      e.mudar(false);
      assert.equal(leituras, 1, 'apareceu: lê uma vez');
      e.mudar(false); // o navegador manda de novo
      assert.equal(leituras, 1);
      assert.equal(e.timers.size, 1);
      e.ate(13_000);
      assert.equal(leituras, 4);
      limpar();
      e.mudar(true);
      e.mudar(false);
      e.ate(20_000);
      assert.equal(leituras, 4, 'depois da limpeza, nada');
    });

    await caso('DES-R1-16: a Retirada usa a leitura com a aba visível no lugar do `setInterval` (a leitura inicial fica)', async () => {
      assert.match(telaRetirada, /import \{ lerComAbaVisivel \} from '@\/lib\/leitura-com-aba-visivel';/);
      assert.match(telaRetirada, /reload\(\);\n[\s\S]{0,300}return lerComAbaVisivel\(\(\) => void reload\(\), 15000\);/);
      assert.doesNotMatch(telaRetirada, /setInterval\(reload/);
    });

    await caso('DES-R1-17: o link do Mister acompanha com a aba visível no lugar do `setInterval`', async () => {
      assert.match(telaMister, /import \{ lerComAbaVisivel \} from '@\/lib\/leitura-com-aba-visivel';/);
      assert.match(telaMister, /if \(!estado \|\| !ESPERANDO\.includes\(estado\)\) return;\n {4}return lerComAbaVisivel\(\(\) => void ler\(\), 3_000\);/);
      assert.doesNotMatch(telaMister, /setInterval\(\(\) => void ler\(\)/);
    });

    if (falhas.length) {
      console.error(`check-leituras-da-tela: ${falhas.length} caso(s) reprovado(s), ${n} ok`);
      process.exitCode = 1;
    } else console.log(`check-leituras-da-tela: ${n} casos ok`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
