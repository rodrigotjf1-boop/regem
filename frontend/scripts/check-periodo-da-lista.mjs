// Confere o atalho "Últimos N dias" das listas (`src/lib/periodo-da-lista.ts`; EST-R1-97 da auditoria do Estoque, rodada 1 de
// 06/12/2026 — V46): "Últimos 7 dias" são SETE datas civis contando hoje, no dia da loja. A conta antiga (início = hoje − 7) trazia
// oito: em 01/01 as vistorias de 25/12 a 01/01 entravam todas; no relatório de Ordens, o atalho de 06/12 incluía 29/11. E trava a
// volta do padrão: as listas (`ui/lista.tsx`, `consultaDoPeriodo`) e o relatório de Ordens (`ordens/relatorio.tsx`) usam a MESMA
// função — nenhuma das duas volta a fazer a conta à mão.
// Uso: npm run check:periodo-da-lista
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-periodo-da-lista-'));
const transpilar = (rel) =>
  ts
    .transpileModule(readFileSync(join(src, rel), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
    .outputText.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'");
const ler = (rel) => readFileSync(join(src, rel), 'utf8');

let n = 0;
const falhas = [];
const caso = (nome, fn) => {
  try {
    fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✕', nome, '\n     ', String(e?.message ?? e).split('\n').slice(0, 6).join('\n      '));
  }
};
/** As datas de `de` a `ate` (inclusive), AAAA-MM-DD. */
const datas = (de, ate) => {
  const out = [];
  for (let t = Date.parse(`${de}T12:00:00Z`); t <= Date.parse(`${ate}T12:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const dentro = (p, d) => d >= p.inicio && d <= p.fim;

try {
  writeFileSync(join(tmp, 'hoje-na-loja.mjs'), transpilar('lib/hoje-na-loja.ts'));
  writeFileSync(join(tmp, 'periodo-da-lista.mjs'), transpilar('lib/periodo-da-lista.ts'));
  const P = await import(pathToFileURL(join(tmp, 'periodo-da-lista.mjs')).href);

  caso('EST-R1-97 (vistorias): em 01/01, "Últimos 7 dias" traz 26/12 a 01/01 — sete das oito datas de 25/12 a 01/01 (antes: as oito)', () => {
    const p = P.periodoDosUltimosDias(7, new Date('2027-01-01T15:00:00Z')); // meio-dia de 01/01 em São Paulo
    assert.deepEqual(p, { inicio: '2026-12-26', fim: '2027-01-01' });
    const vistorias = datas('2026-12-25', '2027-01-01'); // uma por dia
    assert.equal(vistorias.length, 8);
    assert.deepEqual(vistorias.filter((d) => dentro(p, d)), datas('2026-12-26', '2027-01-01'));
    // Os dois extremos: o 1º dia (26/12) e hoje (01/01) entram; o 8º dia para trás (25/12) não.
    assert.equal(dentro(p, '2026-12-26'), true);
    assert.equal(dentro(p, '2027-01-01'), true);
    assert.equal(dentro(p, '2026-12-25'), false);
  });

  caso('EST-R1-97 (ordens): em 06/12 o atalho começa em 30/11 — a ordem de 29/11 fica fora (2 ordens, não 3)', () => {
    const p = P.periodoDosUltimosDias(7, new Date('2026-12-06T15:00:00Z'));
    assert.deepEqual(p, { inicio: '2026-11-30', fim: '2026-12-06' });
    const ordens = ['2026-11-29', '2026-12-02', '2026-12-05'];
    assert.deepEqual(ordens.filter((d) => dentro(p, d)), ['2026-12-02', '2026-12-05']);
  });

  caso('o dia é o da loja: às 23h30 de 06/12 em São Paulo (02h30 UTC de 07/12) o período é 30/11 a 06/12', () => {
    assert.deepEqual(P.periodoDosUltimosDias(7, new Date('2026-12-07T02:30:00Z')), { inicio: '2026-11-30', fim: '2026-12-06' });
    // E logo depois da meia-noite já é 07/12.
    assert.deepEqual(P.periodoDosUltimosDias(7, new Date('2026-12-07T03:30:00Z')), { inicio: '2026-12-01', fim: '2026-12-07' });
  });

  caso('30 e 90 dias são 30 e 90 datas, contando hoje; menos de 1 dia vale como só hoje', () => {
    const agora = new Date('2026-12-06T15:00:00Z');
    for (const d of [1, 7, 30, 90]) {
      const p = P.periodoDosUltimosDias(d, agora);
      assert.equal(datas(p.inicio, p.fim).length, d, `${d} dias`);
      assert.equal(p.fim, '2026-12-06');
    }
    assert.deepEqual(P.periodoDosUltimosDias(0, agora), { inicio: '2026-12-06', fim: '2026-12-06' });
  });

  // A catraca: as duas telas usam a mesma função; a conta à mão não volta.
  caso('ui/lista.tsx (consultaDoPeriodo) e ordens/relatorio.tsx usam periodoDosUltimosDias, sem a conta à mão', () => {
    const lista = ler('components/ui/lista.tsx');
    const corpo = lista.slice(lista.indexOf('export function consultaDoPeriodo'), lista.indexOf('export function useTelaLarga'));
    assert.match(corpo, /periodoDosUltimosDias\(Number\(v\)\)/);
    assert.doesNotMatch(corpo, /86400000|86_400_000/);
    const relatorio = ler('components/ordens/relatorio.tsx');
    assert.match(relatorio, /periodoDosUltimosDias\(Number\(dias\)\)/);
    assert.doesNotMatch(relatorio, /diasAtras\(/);
  });

  // A lista de Ordens também: as ENCERRADAS do período (`app/ordens-producao/page.tsx`) liam `de = hoje − 7` (oito datas) pelo
  // `diasAtras` de `ordens/ordem.ts` — a mesma conta que o EST-R1-97 tirou do relatório, esquecida na lista (achado na integração).
  caso('app/ordens-producao/page.tsx: as encerradas do período começam em periodoDosUltimosDias(...).inicio; o diasAtras de ordem.ts não volta', () => {
    const pagina = ler('app/ordens-producao/page.tsx');
    assert.match(pagina, /situacao=encerradas[^\n]*periodoDosUltimosDias\(Number\(dias\)\)\.inicio/);
    assert.doesNotMatch(pagina, /diasAtras\(/);
    assert.doesNotMatch(ler('components/ordens/ordem.ts'), /export function diasAtras/);
  });

  if (falhas.length) {
    console.error(`check:periodo-da-lista — ${falhas.length} caso(s) falharam, ${n} ok`);
    process.exitCode = 1;
  } else console.log(`check:periodo-da-lista — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
