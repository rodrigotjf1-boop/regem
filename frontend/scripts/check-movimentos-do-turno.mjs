// SANGRIAS E SUPRIMENTOS DO TURNO (pedido do dono, 31/12/2026). Confere `src/lib/movimentos-do-turno.ts`: o motivo de cada um, quem deu a
// permissão e a soma; e que as duas telas de turno usam a mesma lista.
// Uso: npm run check:movimentos-do-turno
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-movimentos-do-turno-'));
writeFileSync(
  join(tmp, 'm.mjs'),
  ts.transpileModule(ler('lib', 'movimentos-do-turno.ts'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText,
);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const mov = (mais = {}) => ({ id: 'a', categoria: 'sangria', valor: 50, em: '2026-12-31T01:00:00.000Z', tipoDaSangria: null, descricao: null, ...mais });

caso('o motivo junta o tipo e o que a pessoa escreveu', () => {
  assert.equal(M.motivoDoMovimento(mov({ tipoDaSangria: 'Feira', descricao: 'tomate' })), 'Feira · tomate');
  assert.equal(M.motivoDoMovimento(mov({ descricao: ' troco ' })), 'troco');
  assert.equal(M.motivoDoMovimento(mov({ tipoDaSangria: 'Pagar entregador' })), 'Pagar entregador');
  assert.equal(M.motivoDoMovimento(mov({ descricao: '  ' })), 'sem motivo escrito');
});

caso('quem deu a permissão: com a senha, sem precisar dela e sem registro', () => {
  assert.equal(M.permissaoDoMovimento(mov({ permissao: 'senha', autorizadoPor: 'Ana' })), 'autorizada por Ana, com a senha');
  assert.equal(M.permissaoDoMovimento(mov({ categoria: 'suprimento', permissao: 'senha', autorizadoPor: 'Ana' })), 'autorizado por Ana, com a senha');
  assert.equal(M.permissaoDoMovimento(mov({ permissao: 'sem_senha' })), 'não pediu senha');
  assert.equal(M.permissaoDoMovimento(mov({ permissao: 'sem_registro' })), 'sem registro de quem autorizou');
  assert.equal(M.permissaoDoMovimento(mov()), '', 'a API de antes não diz: a tela não inventa');
});

caso('a soma separa sangria de suprimento, em centavos', () => {
  const lista = [mov({ valor: 0.1 }), mov({ valor: 0.2 }), mov({ categoria: 'suprimento', valor: 100 })];
  assert.deepEqual(M.somaDosMovimentos(lista), [{ rotulo: '2 sangrias', valor: 0.3 }, { rotulo: '1 suprimento', valor: 100 }]);
  assert.deepEqual(M.somaDosMovimentos([]), []);
});

caso('as duas telas de turno usam a mesma lista', () => {
  assert.match(ler('app', 'caixa', 'fechamentos', 'page.tsx'), /<MovimentosDoTurno key=\{vendo\.id\} turnoId=\{vendo\.id\} \/>/);
  assert.match(ler('components', 'relatorios', 'abas', 'aba-turnos.tsx'), /<ListaDeMovimentos movimentos=\{movimentos\} mostrar=\{rs\} \/>/);
});

console.log(`check:movimentos-do-turno — ${n} casos ok`);
