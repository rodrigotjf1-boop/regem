// O telefone do cliente nas telas (o dono, 02/12/2026: "o telefone de contato dos clientes não está aparecendo
// corretamente"). Confere:
//   1) a regra pura `src/lib/telefone-do-pedido.ts`: um "+" só (a 99 gravava "++55" desde agosto); o número virtual da 99
//      com o localizador; o 0800 do iFood com o localizador do pedido (ERR-2020); o celular da 99 e os outros canais sem ele;
//   2) o detalhe do pedido, o painel do Delivery, a Retirada e a agenda das Encomendas usam a regra (nenhuma mostra o
//      `clienteTelefone` cru).
// Uso: npm run check:telefone
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-telefone-'));
writeFileSync(
  join(tmp, 'telefone-do-pedido.mjs'),
  ts.transpileModule(readFileSync(join(src, 'lib', 'telefone-do-pedido.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const { telefoneDoPedido, textoDoTelefone, localizadorEmGrupos } = await import(pathToFileURL(join(tmp, 'telefone-do-pedido.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

// Números de mentira, no formato que a 99 manda.
const virtual = { calling_code: '+55', phone: '02133334444', virtual_phone_number: '02133334444', locator: '12345678' };
const celular = { calling_code: '+55', phone: '21987654321', virtual_phone_number: '02133334444', locator: '12345678' };
// O pedido antigo da 99 ("++55") e o novo (um "+" só).
assert.equal(textoDoTelefone({ canal: '99food', clienteTelefone: '++55 21987654321', raw: { receive_address: celular } }), '+55 21987654321');
assert.equal(textoDoTelefone({ canal: '99food', clienteTelefone: '+55 21987654321', raw: { receive_address: celular } }), '+55 21987654321');
// O número virtual: com o localizador (o antigo "++55 021…" também com um "+" só).
assert.equal(
  textoDoTelefone({ canal: '99food', clienteTelefone: '+55 2133334444', raw: { receive_address: virtual } }),
  '+55 2133334444 · localizador 1234 5678',
);
assert.deepEqual(telefoneDoPedido({ canal: '99food', clienteTelefone: '++55 02133334444', raw: { receive_address: virtual } }), {
  numero: '+55 02133334444',
  localizador: '12345678',
});
// Sem o localizador, só o número; outros canais, só o número; sem telefone, nada.
assert.equal(textoDoTelefone({ canal: '99food', clienteTelefone: '+55 2133334444', raw: { receive_address: { ...virtual, locator: '' } } }), '+55 2133334444');
assert.equal(textoDoTelefone({ canal: 'cardapio', clienteTelefone: '21987654321', raw: { receive_address: virtual } }), '21987654321');
assert.equal(textoDoTelefone({ canal: 'ifood', clienteTelefone: '08007050000' }), '08007050000');
// O 0800 da central do iFood: com o localizador do pedido, em dois grupos, como a central pede.
const doIfood = (localizer) => ({ canal: 'ifood', clienteTelefone: '0800 705 0000', raw: { customer: { phone: { number: '0800 705 0000', localizer } } } });
assert.equal(textoDoTelefone(doIfood('87654321')), '0800 705 0000 · localizador 8765 4321');
for (const vazio of [undefined, null, '', ' ']) assert.equal(textoDoTelefone(doIfood(vazio)), '0800 705 0000');
assert.equal(textoDoTelefone({ ...doIfood('87654321'), canal: 'cardapio' }), '0800 705 0000');
assert.equal(textoDoTelefone({ canal: '99food', clienteTelefone: null }), null);
assert.equal(localizadorEmGrupos('12345678'), '1234 5678');

// ── 2) as telas usam ────────────────────────────────────────────────────────────────────────────────────────────
const telas = [
  ['detalhe do pedido', ['components', 'delivery', 'pedido-detalhe.tsx']],
  ['painel do Delivery', ['app', 'delivery', 'page.tsx']],
  ['Retirada', ['app', 'pdv', 'retirada', 'page.tsx']],
  ['agenda das Encomendas', ['app', 'encomendas', 'page.tsx']],
];
for (const [nome, partes] of telas) {
  const t = readFileSync(join(src, ...partes), 'utf8');
  assert.match(t, /from '@\/lib\/telefone-do-pedido'/, `${nome}: não usa lib/telefone-do-pedido`);
  assert.doesNotMatch(t, /\{p\.clienteTelefone\}/, `${nome}: mostra o clienteTelefone cru`);
  assert.doesNotMatch(t, /`\s*·\s*\$\{p\.clienteTelefone\}`/, `${nome}: mostra o clienteTelefone cru`);
}

console.log('check:telefone OK — um "+" só, o número virtual da 99 e o 0800 do iFood com o localizador e as quatro telas');
