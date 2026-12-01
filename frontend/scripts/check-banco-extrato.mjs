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

  // ── rodada 6 ──
  // FIN-R6-04: a conta que NÃO fecha mostra a equação com todos os lançamentos entre os dois saldos e o que o arquivo diz.
  assert.equal(typeof B.contaQueNaoFecha, 'function', 'contaQueNaoFecha existe');
  assert.equal(
    nbsp(B.contaQueNaoFecha({ anterior: 10000, entradas: 1500, saidas: 0, retificacao: 0, final: 11000 })),
    'O saldo do arquivo não fecha: R$ 100,00 +R$ 15,00 +R$ 0,00 = R$ 115,00, e o arquivo diz R$ 110,00. A conta usa todos os lançamentos entre os dois saldos, até os que já estavam aqui. Confira se o extrato está completo.',
  );
  assert.match(tela, /contaQueNaoFecha\(dados\.contaDoSaldo\)/, 'a prévia que não fecha mostra contaQueNaoFecha(dados.contaDoSaldo)');
  console.log('  ✓ a conta que não fecha mostra a equação e o saldo do arquivo');
  // FIN-R3-08 (rodada 6): a exclusão do banco sem o original na conta conta como correção, e a tela a mostra e importa.
  assert.equal(B.correcoesDoArquivo({ corrigidos: 0, chegamCorrigidos: 0, exclusoesARegistrar: 1 }), 1);
  assert.equal(B.correcoesDoArquivo({}), 0);
  assert.match(tela, /correcoesDoArquivo\(dados\)/, 'a prévia mostra as correções do banco');
  assert.equal(B.avisoDaImportacao({ novos: 0, corrigidos: 0, exclusoes: 1 }), 'Importado: a correção do banco ficou registrada.');
  assert.equal(B.avisoDaImportacao({ novos: 0 }), 'Nada novo: esses lançamentos já estavam aqui.');
  assert.equal(B.avisoDaImportacao({ novos: 2, corrigidos: 1 }), 'Importado: 2 lançamentos novos e a correção do banco.');
  assert.match(tela, /toast\.success\(avisoDaImportacao\(r\)\)/, 'o aviso depois de importar diz a correção registrada');
  console.log('  ✓ a exclusão sem o original aparece, importa e o aviso diz que ficou registrada');

  // ── rodada 7 ──
  // FIN-R7-01: só o saldo novo importa e o aviso diz; o conflito do saldo na mesma posição é explícito.
  assert.equal(B.avisoDaImportacao({ novos: 0, corrigidos: 0, exclusoes: 0, saldo: true }), 'Importado: o saldo do banco ficou registrado para a próxima conferência.');
  assert.equal(typeof B.textoDoConflitoDoSaldo, 'function', 'textoDoConflitoDoSaldo existe');
  assert.equal(
    nbsp(B.textoDoConflitoDoSaldo({ gravado: 10500, arquivo: 11000 })),
    'O banco já informou o saldo de R$ 105,00 para esse mesmo momento, e este arquivo diz R$ 110,00. O saldo deste arquivo não vai ser gravado: o primeiro continua valendo. Confira no banco qual é o certo.',
  );
  assert.match(tela, /textoDoConflitoDoSaldo\(dados\.saldoConflito\)/, 'a prévia mostra o conflito do saldo');
  assert.match(tela, /textoDoConflitoDoSaldo\(c\.saldoConflito\)/, 'o arquivo repetido também mostra o conflito do saldo');
  assert.match(tela, /o arquivo traz o saldo do banco/, 'a prévia diz quando só o saldo é novo');
  console.log('  ✓ o saldo novo importa e o conflito do saldo aparece');

  // ── rodada 9 ──
  // FIN-R9-01: a gravação leva a loja e o vínculo DA PRÉVIA (nunca só o seletor, que é um para todas as abas), a confirmação diz a
  // loja, e o 409 oferece conferir de novo.
  assert.match(tela, /api\.bancoImportarExtrato\(arquivo, previa\)/, 'a gravação manda a loja e o vínculo da prévia');
  assert.match(tela, /loja: conf\.loja\?\.id, vinculo: conf\.vinculo/, 'a loja e o vínculo saem da prévia que a tela mostrou');
  assert.match(tela, /\['Loja', lojaTxt\]/, 'a prévia e a confirmação mostram a loja');
  assert.match(tela, /Conferir de novo/, 'a gravação recusada oferece conferir de novo');
  const api = readFileSync(join(src, 'lib', 'api.ts'), 'utf8');
  assert.match(api, /bancoImportarExtrato: \(file: File, previa\?: \{ loja\?: string; vinculo\?: string \}\)/, 'a API do extrato recebe o vínculo');
  console.log('  ✓ a gravação vai para a loja da prévia (e a confirmação diz qual)');

  // ── rodada 10 ──
  // FIN-R9-01 (instalação mista): sem o vínculo, o servidor recusa com EXTRATO_TELA_ANTIGA — o envio de arquivo leva o `code`, e a
  // tela mostra a mensagem com "Recarregar a página" (no lugar de "Conferir de novo") e não deixa importar.
  assert.match(api, /throw new ApiError\(\{ status: res\.status, code: body\.code, message: body\.message \|\| `Erro \$\{res\.status\}` \}\)/, 'o envio de arquivo leva o code do servidor');
  assert.match(tela, /e instanceof ApiError && e\.code === 'EXTRATO_TELA_ANTIGA'/, 'a tela reconhece a recusa da tela antiga');
  assert.match(tela, /erro && telaAntiga && <Button[^>]*onClick=\{\(\) => window\.location\.reload\(\)\}>Recarregar a página</, 'a tela antiga oferece recarregar');
  assert.match(tela, /erro && !telaAntiga && <Button[^>]*>Conferir de novo</, '"Conferir de novo" só fora da tela antiga');
  assert.match(tela, /disabled=\{ocupado \|\| telaAntiga\}/, 'importar fica parado até recarregar');
  console.log('  ✓ a gravação sem o vínculo pede recarregar a página');
  console.log('check:banco-extrato ok (10)');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
