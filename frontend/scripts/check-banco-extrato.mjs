// Confere a frase "a conta fecha" da prévia do extrato (Financeiro › Banco e repasses), rodada 5 da auditoria do Financeiro:
// - FIN-R5-07: a equação traz o efeito da correção do banco (a troca de um crédito e a de um débito) — antes a tela mostrava
//   "A conta fecha: R$ 100,00 +R$ 80,00 +R$ 0,00 = R$ 80,00", sem os R$ 100 que a retificação tirou da conta;
// - sem correção, a equação continua a de sempre.
// Uso: npm run check:banco-extrato
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-banco-extrato-'));
const nbsp = (s) => s.replace(/ /g, ' ');

try {
  const js = ts.transpileModule(readFileSync(join(src, 'lib', 'banco-repasses.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, 'banco.mjs'), js);
  const B = await import(pathToFileURL(join(tmp, 'banco.mjs')).href);
  assert.equal(typeof B.contaQueFecha, 'function', 'contaQueFecha existe em lib/banco-repasses.ts');

  // A troca de um CRÉDITO: R$ 100 importados, a correção do banco os troca por R$ 80.
  assert.equal(
    nbsp(B.contaQueFecha({ anterior: 10000, entradas: 8000, saidas: 0, retificacao: -10000, final: 8000 })),
    'A conta fecha: R$ 100,00 +R$ 80,00 +R$ 0,00 −R$ 100,00 (correção do banco) = R$ 80,00.',
  );
  console.log('  ✓ a troca de um crédito mostra o que a correção tirou');
  // A troca de um DÉBITO: a tarifa de R$ 100 trocada por R$ 80.
  assert.equal(
    nbsp(B.contaQueFecha({ anterior: 50000, entradas: 0, saidas: 8000, retificacao: 10000, final: 52000 })),
    'A conta fecha: R$ 500,00 +R$ 0,00 −R$ 80,00 +R$ 100,00 (correção do banco) = R$ 520,00.',
  );
  console.log('  ✓ a troca de um débito mostra o que a correção devolveu');
  // Sem correção: a de sempre.
  assert.equal(nbsp(B.contaQueFecha({ anterior: 10000, entradas: 500, saidas: 0, retificacao: 0, final: 10500 })), 'A conta fecha: R$ 100,00 +R$ 5,00 +R$ 0,00 = R$ 105,00.');
  console.log('  ✓ sem correção, a equação de sempre');
  // A tela usa a conta do servidor (não mais entradasNovas/saidasNovas soltas).
  const tela = readFileSync(join(src, 'components', 'banco', 'importar-extrato.tsx'), 'utf8');
  assert.match(tela, /contaQueFecha\(dados\.contaDoSaldo\)/, 'a prévia mostra contaQueFecha(dados.contaDoSaldo)');
  console.log('  ✓ a prévia mostra a conta que o servidor usou');
  console.log('check:banco-extrato ok (4)');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
