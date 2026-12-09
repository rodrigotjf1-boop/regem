// Confere a janela do servidor local na tela do Financeiro › Sincronização com a nuvem (EDGE-R2-21, auditoria do Edge R2,
// 09/12/2026 — V37): "não li" ≠ 60. A carga fazia `Number(emp.mirrorDias) || 60` e o estado nascia em 60; com a leitura que não
// trouxe o valor, a tela mostrava "60 dias (padrão)" e o Salvar gravava 60 por cima da janela configurada (90).
// Agora `janelaLida` devolve `null` sem o valor, o cartão diz que não leu (com "Tentar de novo") e o Salvar só vai com o valor lido.
// Transpila a lib com o TypeScript do projeto, roda asserts do Node e confere que a tela usa a lib (e não o `|| 60`).
// Uso: npm run check:janela-do-espelho
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-janela-'));
let n = 0;
const falhas = [];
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

try {
  const js = ts.transpileModule(readFileSync(join(src, 'lib', 'janela-do-espelho.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, 'janela.mjs'), js);
  const J = await import(pathToFileURL(join(tmp, 'janela.mjs')).href);
  // O fim de linha vira LF: no Windows (autocrlf) a cópia de trabalho vem com CRLF; no CI, com LF.
  const tela = readFileSync(join(src, 'app', 'financeiro', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');

  await caso('o cenário do auditor: a leitura veio sem o valor — a tela não mostra nem salva 60 (antes: 60 por cima dos 90)', () => {
    const resposta = { id: 'empresa', nome: 'Loja' }; // a resposta sem `mirrorDias` (ou a leitura que falhou: `undefined`)
    const antes = Number(resposta?.mirrorDias) || 60; // a carga antiga
    assert.equal(antes, 60, 'pré-condição: a carga antiga mostrava 60');
    for (const r of [resposta, undefined, null, { mirrorDias: null }, { mirrorDias: '' }, { mirrorDias: 'abc' }, { mirrorDias: 0 }]) {
      const lida = J.janelaLida(r);
      assert.equal(lida, null, `sem valor lido em ${JSON.stringify(r)}`);
      assert.equal(J.podeSalvarJanela(lida, false, false), false, 'o Salvar fica desligado sem o valor lido');
      assert.deepEqual(J.opcoesDaJanela(lida), [], 'nenhuma opção (nem o 60 "padrão") sem o valor lido');
    }
  });

  await caso('a janela lida aparece como está — 90 (e a que não é das fixas entra na lista, em ordem)', () => {
    assert.equal(J.janelaLida({ mirrorDias: 90 }), 90);
    assert.equal(J.janelaLida({ mirrorDias: '90' }), 90);
    assert.equal(J.janelaLida({ mirrorDias: 1.5 }), null);
    assert.deepEqual(J.opcoesDaJanela(90), [15, 30, 60, 90, 180, 365]);
    assert.deepEqual(J.opcoesDaJanela(45), [15, 30, 45, 60, 90, 180, 365]);
    assert.equal(J.podeSalvarJanela(90, false, false), true);
    assert.equal(J.podeSalvarJanela(90, true, false), false, 'salvando');
    assert.equal(J.podeSalvarJanela(90, false, true), false, 'no servidor da loja');
  });

  await caso('lendo × não lida × lida são situações diferentes', () => {
    assert.equal(J.situacaoDaJanela(null, false), 'lendo');
    assert.equal(J.situacaoDaJanela(null, true), 'nao-lida');
    assert.equal(J.situacaoDaJanela(90, true), 'lida', 'a janela já lida antes fica (falha de passagem guarda)');
  });

  await caso('a tela usa a lib: estado sem valor no começo, carga por janelaLida, Salvar por podeSalvarJanela, "Tentar de novo"', () => {
    assert.match(tela, /useState<number \| null>\(null\)/, 'o estado da janela nasce sem valor');
    assert.doesNotMatch(tela, /mirrorDias\)\s*\|\|\s*60/, 'nada de `Number(emp.mirrorDias) || 60` na carga');
    assert.doesNotMatch(tela, /useState<number>\(60\)/, 'o estado não nasce em 60');
    assert.match(tela, /janelaLida\(emp\)/, 'a carga passa pela janelaLida');
    assert.match(tela, /disabled=\{!podeSalvarJanela\(mirrorDias, savingMirror, NO_SERVIDOR_DA_LOJA\)\}/, 'o Salvar pela podeSalvarJanela');
    assert.match(tela, /situacaoDaJanela\(mirrorDias, mirrorSemValor\) === 'nao-lida'[\s\S]{0,400}Tentar de novo/, 'não lida → "Tentar de novo"');
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (falhas.length) {
  console.error(`\n✗ check:janela-do-espelho — ${falhas.length} caso(s) reprovado(s): ${falhas.join(' | ')}`);
  process.exit(1);
}
console.log(`\n✓ check:janela-do-espelho — ${n} caso(s) ok`);
