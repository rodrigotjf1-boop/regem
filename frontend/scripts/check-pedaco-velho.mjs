// Confere a regra do pedaço velho da tela depois de uma atualização (`src/lib/pedaco-velho.ts`; achado do vigia de código,
// 10/12/2026 — "Cannot read properties of undefined (reading 'call')" 17 vezes na /entrar de uma loja em 1.30.18): quais
// falhas são de pedaço que não carregou, e a recarga UMA vez por janela de 5 min (sem laço; sem armazenamento, não recarrega).
// Confere também que a telemetria do navegador e as duas telas de erro usam a regra. Transpila com o TypeScript do projeto e
// roda asserts do Node.  Uso: npm run check:pedaco-velho
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-pedaco-velho-'));
let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const memoria = (inicial = {}) => {
  const m = new Map(Object.entries(inicial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
try {
  const js = ts.transpileModule(readFileSync(join(src, 'lib', 'pedaco-velho.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, 'pedaco.mjs'), js);
  const p = await import(pathToFileURL(join(tmp, 'pedaco.mjs')).href);

  caso('reconhece a falha de pedaço: a da telemetria da loja, o ChunkLoadError e os módulos dinâmicos', () => {
    assert.equal(p.ehPedacoVelho("Cannot read properties of undefined (reading 'call')"), true);
    assert.equal(p.ehPedacoVelho('unhandledrejection: Cannot read properties of undefined (reading call)'), true);
    assert.equal(p.ehPedacoVelho('x', 'ChunkLoadError'), true);
    assert.equal(p.ehPedacoVelho('Loading chunk 4521 failed.\n(error: https://app/_next/static/chunks/4521.js)'), true);
    assert.equal(p.ehPedacoVelho('Loading CSS chunk app/entrar/page failed'), true);
    assert.equal(p.ehPedacoVelho('Failed to fetch dynamically imported module: https://app/x.js'), true);
    assert.equal(p.ehPedacoVelho("undefined is not an object (evaluating 'e[t].call')"), true);
  });

  caso('não confunde com erro comum da tela', () => {
    assert.equal(p.ehPedacoVelho("Cannot read properties of undefined (reading 'id')"), false);
    assert.equal(p.ehPedacoVelho('Failed to fetch'), false);
    assert.equal(p.ehPedacoVelho(''), false);
    assert.equal(p.ehPedacoVelho(undefined, 'TypeError'), false);
  });

  caso('recarrega uma vez e grava a marca; a mesma falha em menos de 5 min não recarrega de novo (sem laço)', () => {
    const s = memoria();
    let recargas = 0;
    const t0 = Date.parse('2026-12-10T12:00:00Z');
    assert.equal(p.recarregarPorPedacoVelho(s, () => recargas++, t0), true);
    assert.equal(recargas, 1);
    assert.equal(s.getItem(p.CHAVE_RECARGA_PEDACO), String(t0));
    assert.equal(p.recarregarPorPedacoVelho(s, () => recargas++, t0 + 60_000), false);
    assert.equal(p.recarregarPorPedacoVelho(s, () => recargas++, t0 + p.JANELA_RECARGA_PEDACO_MS - 1), false);
    assert.equal(recargas, 1);
    // Passada a janela, uma atualização nova pode pedir outra recarga.
    assert.equal(p.recarregarPorPedacoVelho(s, () => recargas++, t0 + p.JANELA_RECARGA_PEDACO_MS), true);
    assert.equal(recargas, 2);
  });

  caso('marca ilegível ou do futuro (relógio mudou) não trava a recarga', () => {
    const t0 = Date.parse('2026-12-10T12:00:00Z');
    assert.equal(p.deveRecarregar('abc', t0), true);
    assert.equal(p.deveRecarregar(String(t0 + 3_600_000), t0), true);
    assert.equal(p.deveRecarregar(null, t0), true);
  });

  caso('sem armazenamento, ou com a gravação recusada, NÃO recarrega (sem a marca, poderia entrar em laço)', () => {
    let recargas = 0;
    assert.equal(p.recarregarPorPedacoVelho(null, () => recargas++), false);
    const cheio = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    assert.equal(p.recarregarPorPedacoVelho(cheio, () => recargas++), false);
    const mudo = { getItem: () => null, setItem: () => {} };
    assert.equal(p.recarregarPorPedacoVelho(mudo, () => recargas++), false);
    assert.equal(recargas, 0);
  });

  caso('a telemetria do navegador e as duas telas de erro usam a regra', () => {
    const tele = readFileSync(join(src, 'components', 'telemetria-cliente.tsx'), 'utf8');
    assert.match(tele, /recarregarPorPedacoVelho\(sessaoDaAba\(\)/);
    assert.match(tele, /if \(recarregouPorPedaco\(r\?\.message \?\? r, r\?\.name\)\) return;/);
    assert.match(tele, /if \(recarregouPorPedaco\(e\?\.message, \(e as any\)\?\.error\?\.name\)\) return;/);
    const erro = readFileSync(join(src, 'app', 'error.tsx'), 'utf8');
    assert.match(erro, /ehPedacoVelho\(error\?\.message, error\?\.name\)/);
    assert.match(erro, /Recarregar a página/);
    const global = readFileSync(join(src, 'app', 'global-error.tsx'), 'utf8');
    assert.match(global, /ehPedacoVelho\(error\?\.message, error\?\.name\) \? \(\) => window\.location\.reload\(\) : reset/);
  });

  console.log(`check:pedaco-velho — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
