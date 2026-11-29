// O total da venda vive em DOIS arquivos — `src/lib/total-da-venda.ts` (a tela mostra o total e o troco) e
// `backend/src/common/total-da-venda.ts` (o servidor grava a comanda, o caixa e o acerto) — e os dois têm de dar a MESMA
// resposta (FIN-R2-07). Este script transpila os dois, roda os mesmos casos em cada um e falha se algum diferir; depois
// confere as contas que a auditoria achou erradas.
// Uso: npm run check:total-venda
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-total-venda-'));
const carregar = async (origem, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts.transpileModule(readFileSync(origem, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2017 },
    }).outputText,
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// [linhas, taxa%]
const VENDAS = [
  [[['10.95', 1]], 10],
  [[[10.95, 1]], 10],
  [[['19.99', 0.5]], 0],
  [[['19.99', '0.500']], 10],
  [[['10.00', 1]], 10],
  [[['25', 2], ['4.5', 3]], 10],
  [[['9.855', 3]], 0],
  [[['0.01', 1]], 10],
  [[['0.05', 1]], 10],
  [[['33.33', 3], ['0.01', 1]], 12.5],
  [[['12.9', 0.333]], 0],
  [[['1234.56', 7.25]], 10],
  [[['0', 3]], 10],
  [[[null, 1]], 10],
  [[['abc', 1]], 10],
  [[], 10],
];

try {
  const tela = await carregar(join(aqui, '..', 'src', 'lib', 'total-da-venda.ts'), 'tela.mjs');
  const servidorTs = join(aqui, '..', '..', 'backend', 'src', 'common', 'total-da-venda.ts');
  let servidor = null;
  try {
    servidor = await carregar(servidorTs, 'servidor.mjs');
  } catch (e) {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui. A regra da tela é conferida do mesmo jeito.
    if (e?.code !== 'ENOENT') throw e;
    console.log('  · sem o arquivo do servidor (imagem só do frontend) — conferindo só a tela');
  }
  const conta = (m, [linhas, pct]) => m.totalDaVenda(linhas.map(([p, q]) => ({ precoUnitario: p, quantidade: q })), pct);

  if (servidor)
    caso('a tela e o servidor dão o MESMO total em todos os casos', () => {
      for (const v of VENDAS) assert.deepEqual(conta(tela, v), conta(servidor, v), JSON.stringify(v));
    });

  caso('R$ 10,95 + 10% = R$ 12,05 (12,045 meio-para-cima; antes a tela dava 12,04 e o troco de R$ 20 saía R$ 7,96)', () => {
    assert.deepEqual(conta(tela, VENDAS[0]), { subtotalCentavos: 1095, servicoCentavos: 110, totalCentavos: 1205 });
    assert.equal(2000 - conta(tela, VENDAS[0]).totalCentavos, 795);
  });
  caso('500 g a R$ 19,99/kg = R$ 10,00 (9,995 exato; antes R$ 9,99)', () => {
    assert.equal(tela.centavosDaLinha('19.99', 0.5), 1000);
    assert.equal(tela.centavosDaLinha(19.99, '0.500'), 1000);
  });
  caso('R$ 10,00 + 10% = R$ 11,00 (sem fração, nada muda)', () => {
    assert.equal(conta(tela, VENDAS[4]).totalCentavos, 1100);
  });
  caso('cada linha arredonda sozinha e o subtotal é a soma das linhas', () => {
    assert.equal(tela.centavosDaLinha('9.855', 3), 2957); // 29,565 → 29,57
    assert.equal(tela.centavosDaLinha('12.9', 0.333), 430); // 4,2957 → 4,30
    assert.deepEqual(conta(tela, VENDAS[5]), { subtotalCentavos: 6350, servicoCentavos: 635, totalCentavos: 6985 });
  });
  caso('a taxa de 12,5% e o centavo: R$ 100,00 × 12,5% = R$ 12,50', () => {
    assert.deepEqual(conta(tela, VENDAS[9]), { subtotalCentavos: 10000, servicoCentavos: 1250, totalCentavos: 11250 });
  });
  caso('valores pequenos: R$ 0,05 + 10% = R$ 0,06 (0,055 → 0,06); R$ 0,01 + 10% = R$ 0,01', () => {
    assert.equal(conta(tela, VENDAS[8]).totalCentavos, 6);
    assert.equal(conta(tela, VENDAS[7]).totalCentavos, 1);
  });
  caso('o que não é número vale zero e a venda vazia dá zero', () => {
    assert.equal(conta(tela, VENDAS[12]).totalCentavos, 0);
    assert.equal(conta(tela, VENDAS[13]).totalCentavos, 0);
    assert.equal(conta(tela, VENDAS[14]).totalCentavos, 0);
    assert.deepEqual(conta(tela, VENDAS[15]), { subtotalCentavos: 0, servicoCentavos: 0, totalCentavos: 0 });
  });
  caso('quantidade grande sem perder precisão: R$ 1.234,56 × 7,25 + 10% (BigInt)', () => {
    assert.deepEqual(conta(tela, VENDAS[11]), { subtotalCentavos: 895056, servicoCentavos: 89506, totalCentavos: 984562 });
  });

  console.log(`check-total-venda: ${n} conferências OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
