// Confere as telas do Estoque da rodada 2 da auditoria (29/11/2026):
// - EST-R2-18: sem impressora, a geração de etiquetas não diz "enviada à impressão" (`src/lib/etiqueta-gerada.ts`);
// - EST-R2-21: "Criar" fornecedor na ficha do produto trava enquanto cria e manda a chave da intenção.
// Uso: npm run check:estoque-telas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-estoque-telas-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const ler = (rel) => readFileSync(join(src, rel), 'utf8');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};
try {
  const E = await carregar(join(src, 'lib', 'etiqueta-gerada.ts'), 'etiqueta.mjs');

  await caso('EST-R2-18: sem impressora, o aviso diz que NÃO foram impressas (nunca "enviada à impressão")', async () => {
    const a = E.avisoDaGeracao({ criadas: 2, vias: 0, semImpressora: true });
    assert.equal(a.tipo, 'atencao');
    assert.match(a.texto, /não foram impressas/);
    assert.doesNotMatch(a.texto, /enviada/);
  });

  await caso('EST-R2-18/11: com impressora, "enviada(s)"; repetida, "já tinham sido geradas"; fila parcial, atenção', async () => {
    assert.deepEqual(E.avisoDaGeracao({ criadas: 2, vias: 2, semImpressora: false }).tipo, 'sucesso');
    assert.match(E.avisoDaGeracao({ criadas: 2, vias: 2, semImpressora: false }).texto, /enviada/);
    assert.match(E.avisoDaGeracao({ criadas: 3, vias: 0, repetida: true }).texto, /já tinham sido geradas/);
    assert.equal(E.avisoDaGeracao({ criadas: 3, vias: 1, semImpressora: false }).tipo, 'atencao');
  });

  await caso('EST-R2-21: "Criar" fornecedor trava enquanto cria, manda a chave e não repete o id na seleção', async () => {
    const form = ler(join('components', 'estoque', 'produto-form.tsx'));
    const corpo = form.slice(form.indexOf('async function criarFornecedor'), form.indexOf('async function criarFornecedor') + 1200);
    assert.match(corpo, /criandoForn\.current\) return/);
    assert.match(corpo, /chave: intencaoForn\.current\.chave/);
    assert.match(corpo, /l\.includes\(f\.id\) \? l/);
    assert.match(corpo, /finally \{\s*criandoForn\.current = false/);
  });

  console.log(`\ncheck:estoque-telas — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
