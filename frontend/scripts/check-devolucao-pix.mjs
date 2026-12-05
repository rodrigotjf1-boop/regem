// A DEVOLUÇÃO PARCIAL DO PIX nas telas (mig 557 — `mockups/regem-estorno-parcial-pix.html`, vista "Painel, cozinha e
// Atendimento", aprovado pelo dono em 05/12/2026). Confere:
//   1) a regra pura `faixaDaDevolucao` (`src/lib/pedido-alterado.ts`): cada situação da fila com o texto e o tom; o servidor
//      da loja (a fila mora na nuvem) diz "não li", nunca "nada a devolver" (V37); só o "feito" diz "devolvidos"; e o resumo
//      do histórico leva "devolver R$ X no Pix";
//   2) a gaveta da alteração (`alteracao-do-pedido.tsx`) mostra a linha "Devolver" e a faixa da situação;
//   3) o detalhe do pedido (`pedido-detalhe.tsx`): a prévia do servidor ANTES de salvar, o diálogo "Tirar e devolver" com a
//      senha que o navegador não guarda (V54) e o rótulo ligado (V101), e o valor que o diálogo mostrou indo à gravação.
// Uso: npm run check:devolucao-pix
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const libTexto = readFileSync(join(src, 'lib', 'pedido-alterado.ts'), 'utf8');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
// As duas importações do arquivo são trocadas por stubs (a hora fixa e a forma ausente): o que se confere é a faixa.
const IMPORT_HORA = "import { hora } from '@/lib/atendimento';";
const IMPORT_FORMA = "import { type FormaNaMudanca, resumoDaForma } from '@/lib/forma-na-alteracao';";
assert.ok(libTexto.includes(IMPORT_HORA), 'o lib importa a hora do atendimento (o stub do teste depende disso)');
assert.ok(libTexto.includes(IMPORT_FORMA), 'o lib importa a forma na alteração (o stub do teste depende disso)');
const comStubs = libTexto
  .replace(IMPORT_HORA, "const hora = (iso: string | null | undefined) => (iso ? '20:15' : '');")
  .replace(IMPORT_FORMA, 'type FormaNaMudanca = any; const resumoDaForma = (_f: unknown): string | null => null;');
const tmp = mkdtempSync(join(tmpdir(), 'check-devolucao-pix-'));
try {
  writeFileSync(
    join(tmp, 'pedido-alterado.mjs'),
    ts.transpileModule(comStubs, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText,
  );
  const { faixaDaDevolucao, resumoDaMudanca } = await import(pathToFileURL(join(tmp, 'pedido-alterado.mjs')).href);
  const so = (s) => String(s).replace(/\s/g, ' ');

  // feito: a hora, o valor que o banco devolveu e "não devolva à mão"
  const feito = faixaDaDevolucao({ situacao: 'feito', devolvido: 28.8, feitoEm: '2026-12-05T23:15:00Z' }, 28.8, true);
  assert.equal(feito.tom, 'ok');
  assert.equal(feito.titulo, '✅ Devolução feita às 20:15');
  assert.equal(so(feito.detalhe), 'R$ 28,80 devolvidos para a conta que pagou o Pix. Não devolva à mão.');
  // processando, na fila (pendente e na_fila caem no padrão), falhou e no cancelamento
  assert.equal(faixaDaDevolucao({ situacao: 'processando', devolvido: null, feitoEm: null }, 28.8, true).tom, 'info');
  for (const situacao of ['pendente', 'na_fila', 'qualquer']) {
    const f = faixaDaDevolucao({ situacao, devolvido: null, feitoEm: null }, 28.8, true);
    assert.equal(f.titulo, '⏳ Devolução na fila', `"${situacao}" é a fila`);
  }
  // sem a linha ainda (a alteração aplicada pelo servidor da loja que a nuvem não enfileirou): a fila, nunca "feito"
  assert.equal(faixaDaDevolucao(undefined, 28.8, true).titulo, '⏳ Devolução na fila');
  const falhou = faixaDaDevolucao({ situacao: 'falhou', devolvido: null, feitoEm: null }, 57.6, true);
  assert.equal(falhou.tom, 'crit');
  assert.equal(so(falhou.titulo), '❌ A devolução de R$ 57,60 não saiu');
  assert.match(falhou.detalhe, /Atendimento/);
  assert.equal(faixaDaDevolucao({ situacao: 'no_cancelamento', devolvido: null, feitoEm: null }, 57.6, true).titulo, 'Entrou no cancelamento do pedido');
  // o servidor da loja não lê a fila: "não li", sem dizer que foi feito
  const naoLi = faixaDaDevolucao({ situacao: 'feito', devolvido: 28.8, feitoEm: null }, 28.8, false);
  assert.equal(naoLi.titulo, 'Não li a situação da devolução daqui');
  // só o "feito" diz que o dinheiro voltou
  for (const situacao of ['processando', 'pendente', 'falhou', 'no_cancelamento']) {
    const f = faixaDaDevolucao({ situacao, devolvido: null, feitoEm: null }, 28.8, true);
    assert.doesNotMatch(`${f.titulo} ${f.detalhe}`, /devolvidos|Devolução feita/, `"${situacao}" não diz que voltou`);
  }
  assert.doesNotMatch(`${naoLi.titulo} ${naoLi.detalhe}`, /devolvidos|Devolução feita/);

  // o resumo do histórico
  const tirar = { itens: [{ acao: 'tirar', descricao: 'X-Bacon', quantidade: 1, valor: 32 }], endereco: null, troco: null };
  assert.equal(so(resumoDaMudanca({ ...tirar, devolucaoPix: { valor: 28.8, desconto: 3.2 } })), 'tirar 1 X-Bacon · devolver R$ 28,80 no Pix');
  assert.equal(resumoDaMudanca({ ...tirar, devolucaoPix: null }), 'tirar 1 X-Bacon');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// ── 2) a gaveta da alteração ────────────────────────────────────────────────────────────────────────────────────
const quadro = readFileSync(join(src, 'components', 'delivery', 'alteracao-do-pedido.tsx'), 'utf8');
assert.match(quadro, /faixaDaDevolucao\(/, 'a gaveta monta a faixa pela regra única');
assert.match(quadro, /data-alteracao-devolucao/, 'a gaveta mostra a linha "Devolver"');
assert.match(quadro, /data-devolucao-situacao/, 'a gaveta mostra a situação da devolução');
assert.match(quadro, /dados\.devolucoes !== null/, 'a gaveta separa "não li" (null) de "sem linha"');

// ── 3) o detalhe do pedido ──────────────────────────────────────────────────────────────────────────────────────
const detalhe = readFileSync(join(src, 'components', 'delivery', 'pedido-detalhe.tsx'), 'utf8');
const iPrevia = detalhe.indexOf('api.previaDevolucaoPixDelivery(');
const iSalvar = detalhe.indexOf('api.alterarDelivery(p.id, {', iPrevia);
assert.ok(iPrevia > 0 && iSalvar > iPrevia, 'a prévia da devolução vem antes do salvar comum');
assert.match(detalhe, /<Input \{\.\.\.campoSenha\} id="pedido-devolver-senha"/, 'a senha do gerente não fica guardada no navegador (V54)');
assert.match(detalhe, /<Label htmlFor="pedido-devolver-senha"/, 'o rótulo da senha está ligado ao campo (V101)');
assert.match(detalhe, /devolverNoPix: devolucao\.valor/, 'a gravação leva o valor que o diálogo mostrou (o servidor confere ao centavo)');
// ERR-1473: quando a devolução não vale, a tela mostra o motivo e o caminho que o SERVIDOR aceita (cancelar e refazer) —
// nunca "salvar sem devolver", que o servidor recusa (PAGO_ONLINE: pedido pago que mudaria de valor).
assert.doesNotMatch(detalhe, /Salvar sem devolver|semDevolver/, 'nenhum caminho de salvar sem devolver (o servidor recusa — ERR-1473)');
assert.match(detalhe, /data-devolucao-sem=\{semDevolucao\.motivo\}/, 'quando a devolução não vale, o aviso com o motivo');
assert.match(detalhe, /onClick=\{\(\) => setModo\('cancelar'\)\}[^>]*>\s*Cancelar o pedido/, 'o aviso leva ao cancelamento (o Pix volta inteiro)');
assert.match(detalhe, /if \(soTiraDoPagoNoPix\(\)\) \{/, 'todo "Salvar" que só tira de pedido pago no Pix passa pela prévia');
const api = readFileSync(join(src, 'lib', 'api.ts'), 'utf8');
assert.match(api, /\/delivery\/pedidos\/\$\{id\}\/devolucao-pix\/previa/, 'a rota da prévia');

console.log('check:devolucao-pix ok — a faixa de cada situação, o "não li" do servidor da loja, o histórico e o diálogo da equipe');
