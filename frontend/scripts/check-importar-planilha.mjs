// Confere o aviso das células de número que o servidor não leu na importação de produtos (EST-R1-89 da auditoria do Estoque,
// 06/12/2026): "R$ 1.234,50" numa célula de TEXTO do Excel voltava vazio e o formulário mandava o produto sem o custo — custo 0,
// calado. Agora a prévia diz qual célula não virou número (`naoLidos`) e a tela avisa ANTES do "Importar", só das linhas marcadas e
// das colunas que a pessoa vai trazer (`src/lib/importar-planilha.ts`).
// Uso: npm run check:importar-planilha
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-importar-planilha-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const I = await carregar(join(src, 'lib', 'importar-planilha.ts'), 'importar.mjs');
  assert.equal(typeof I.numerosNaoLidos, 'function', 'falta numerosNaoLidos em lib/importar-planilha.ts');
  assert.equal(typeof I.avisoDosNumerosNaoLidos, 'function', 'falta avisoDosNumerosNaoLidos em lib/importar-planilha.ts');

  const farinha = { linha: 3, naoLidos: [{ campo: 'custo', coluna: 'Custo médio', valor: 'dez reais' }] };
  const acucar = {
    linha: 4,
    naoLidos: [
      { campo: 'quantidade', coluna: 'Saldo', valor: '—' },
      { campo: 'minimo', coluna: 'Estoque mínimo', valor: 'n/d' },
    ],
  };
  const sal = { linha: 5 }; // tudo lido (o servidor não manda o campo)
  const tudo = { minimo: true, custo: true, quantidade: true };

  await caso('EST-R1-89: a célula de custo "dez reais" da linha 3 é avisada com a linha, a coluna e o texto', async () => {
    const lista = I.numerosNaoLidos([farinha, sal], tudo);
    assert.deepEqual(lista, [{ campo: 'custo', coluna: 'Custo médio', valor: 'dez reais', linha: 3 }]);
    const aviso = I.avisoDosNumerosNaoLidos(lista);
    assert.match(aviso, /1 célula/);
    assert.match(aviso, /linha 3, coluna "Custo médio": "dez reais"/);
    assert.match(aviso, /entra\(m\) vazia\(s\): custo e mínimo 0, sem saldo inicial/);
  });

  await caso('só as colunas que a pessoa vai trazer: sem o saldo marcado, a célula do saldo não é avisada', async () => {
    const lista = I.numerosNaoLidos([farinha, acucar], { minimo: true, custo: true, quantidade: false });
    assert.deepEqual(lista.map((c) => `${c.linha}:${c.campo}`), ['3:custo', '4:minimo']);
    assert.deepEqual(I.numerosNaoLidos([farinha, acucar], { minimo: false, custo: false, quantidade: false }), []);
  });

  await caso('só as linhas que vão entrar (a lista é a das ESCOLHIDAS) e sem nada a avisar o texto é vazio', async () => {
    assert.deepEqual(I.numerosNaoLidos([sal], tudo), []);
    assert.equal(I.avisoDosNumerosNaoLidos([]), '');
  });

  await caso('mais de 5 células: as 5 primeiras e "e mais N"', async () => {
    const muitas = Array.from({ length: 7 }, (_, i) => ({ linha: 10 + i, naoLidos: [{ campo: 'custo', coluna: 'Custo', valor: `x${i}` }] }));
    const aviso = I.avisoDosNumerosNaoLidos(I.numerosNaoLidos(muitas, tudo));
    assert.match(aviso, /7 células/);
    assert.match(aviso, /linha 14, coluna "Custo": "x4" e mais 2\)/);
    assert.doesNotMatch(aviso, /linha 15/);
  });

  // A tela usa as duas funções (o aviso antes do "Importar" e a nota na linha), não uma cópia da regra.
  await caso('a tela de importação chama numerosNaoLidos e avisoDosNumerosNaoLidos', async () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'importar-produtos.tsx'), 'utf8');
    assert.match(tela, /numerosNaoLidos\(escolhidos,/);
    assert.match(tela, /avisoDosNumerosNaoLidos\(naoLidos\)/);
  });

  console.log(`check-importar-planilha: ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
