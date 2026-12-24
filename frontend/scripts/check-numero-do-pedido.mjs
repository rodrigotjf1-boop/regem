// O NÚMERO QUE O CLIENTE TRAZ na Retirada (pedido do dono, 24/12/2026: "cliente chega com numeração do pedido e está difícil
// encontrar pela numeração tanto nas comandas e no PDV"). Confere:
//   1) a regra pura `src/lib/numero-do-pedido.ts`: o número em destaque (o do app; no totem, a senha que ele leva), os números
//      de apoio (a senha da venda e o nº do Regem) e a busca por cada um deles, pelo código da 99 e pelo nome;
//   2) a tela PDV · Balcão › Retirada / Encomendas usa a regra: o cartão e os títulos das janelas pelo número do cliente (nunca
//      mais o nº do Regem cru em destaque) e o campo "Buscar pedido" com o rótulo ligado.
// Uso: npm run check:numero-do-pedido
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-numero-do-pedido-'));
writeFileSync(
  join(tmp, 'numero-do-pedido.mjs'),
  ts.transpileModule(readFileSync(join(src, 'lib', 'numero-do-pedido.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const { numeroDoCliente, numerosDoCartao, pedidoCasaNaBusca } = await import(pathToFileURL(join(tmp, 'numero-do-pedido.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// Pedidos de mentira, nos formatos da lista (`delivery.service.ts › listarRetirada`).
const anota = { numero: 44, displayId: '321', senha: 43, senhaPrefixo: 'D', clienteNome: 'Ana Exemplo', grupoCanal: 'integrado' };
const cardapio = { numero: 46, displayId: '#252', senha: 45, senhaPrefixo: 'D', clienteNome: 'Bruno Ávila', grupoCanal: 'regem' };
const semVenda = { numero: 40, displayId: '248', senha: null, senhaPrefixo: null, clienteNome: 'Carla', grupoCanal: 'regem' };
const daRede = { numero: 55, displayId: '#55', clienteNome: 'Cliente de teste', grupoCanal: 'regem' };
const noventaENove = { numero: 47, displayId: '5764608203', codigoRetirada: '8812', senha: 46, senhaPrefixo: 'D', clienteNome: 'Davi', grupoCanal: 'marketplace' };
const totem = { numero: 48, displayId: '12', senha: 12, senhaPrefixo: 'T', clienteNome: null, grupoCanal: 'totem' };
const totemAPagar = { numero: 49, displayId: '13', senha: null, senhaPrefixo: null, grupoCanal: 'totem' };
const antigo = { numero: 1042, clienteNome: 'Sem app', grupoCanal: 'regem' };

caso('o número em destaque é o que o cliente recebeu (o do app), sem o "#"; sem ele, o nº do Regem', () => {
  assert.equal(numeroDoCliente(anota), '321');
  assert.equal(numeroDoCliente(cardapio), '252');
  assert.equal(numeroDoCliente(daRede), '55');
  assert.equal(numeroDoCliente(antigo), '1042');
  assert.equal(numeroDoCliente({}), '');
});

caso('o cartão: o nº do app grande, a senha da venda e o nº do Regem embaixo (o nº só quando é outro)', () => {
  assert.deepEqual(numerosDoCartao(anota), { rotulo: '#', principal: '321', apoio: ['senha D-43', 'nº 44'] });
  assert.deepEqual(numerosDoCartao(cardapio), { rotulo: '#', principal: '252', apoio: ['senha D-45', 'nº 46'] });
  assert.deepEqual(numerosDoCartao(semVenda), { rotulo: '#', principal: '248', apoio: ['nº 40'] });
  assert.deepEqual(numerosDoCartao(daRede), { rotulo: '#', principal: '55', apoio: [] });
  assert.deepEqual(numerosDoCartao(antigo), { rotulo: '#', principal: '1042', apoio: [] });
  // A senha antiga, sem a série gravada, sai só com o número (como no `rotuloSenha`).
  assert.deepEqual(numerosDoCartao({ numero: 3, displayId: '9', senha: 7 }).apoio, ['senha 7', 'nº 3']);
});

// Pedido do dono, 24/12/2026: "no delivery o NUMERO DO PEDIDO … ja se torna a SENHA DO DELIVERY … nao tem logica ter dois
// numeros". Desde então a senha D é o nº do Regem: o cartão mostra o número uma vez só.
caso('a senha que é o nº do pedido não repete o número (o pedido feito depois de 24/12)', () => {
  const anotaNovo = { numero: 21, displayId: '306', senha: 21, senhaPrefixo: 'D', clienteNome: 'Ana Exemplo', grupoCanal: 'integrado' };
  assert.deepEqual(numerosDoCartao(anotaNovo), { rotulo: '#', principal: '306', apoio: ['senha D-21'] });
  const cardapioNovo = { numero: 22, displayId: '237', senha: 22, senhaPrefixo: 'D', grupoCanal: 'regem' };
  assert.deepEqual(numerosDoCartao(cardapioNovo), { rotulo: '#', principal: '237', apoio: ['senha D-22'] });
  // o número em destaque já é o do pedido (o canal sem número próprio): nada embaixo
  const daRedeNovo = { numero: 23, displayId: '#23', senha: 23, senhaPrefixo: 'D', grupoCanal: 'regem' };
  assert.deepEqual(numerosDoCartao(daRedeNovo), { rotulo: '#', principal: '23', apoio: [] });
  // outra série (o totem tem a T): não se confunde com o número do pedido
  assert.deepEqual(numerosDoCartao({ numero: 30, displayId: '9', senha: 30, senhaPrefixo: 'B' }).apoio, ['senha B-30', 'nº 30']);
  // e a busca acha pelo número de qualquer jeito
  assert.equal(pedidoCasaNaBusca(anotaNovo, '21'), true);
  assert.equal(pedidoCasaNaBusca(anotaNovo, 'D21'), true);
  assert.equal(pedidoCasaNaBusca(anotaNovo, '306'), true);
});

caso('no totem, o destaque é a senha que o cliente leva impressa (antes e depois de pagar), sem números de apoio', () => {
  assert.deepEqual(numerosDoCartao(totem), { rotulo: 'Senha', principal: '12', apoio: [] });
  assert.deepEqual(numerosDoCartao(totemAPagar), { rotulo: 'Senha', principal: '13', apoio: [] });
});

caso('a busca vazia mostra todos', () => {
  for (const p of [anota, cardapio, semVenda, totem, antigo]) {
    assert.equal(pedidoCasaNaBusca(p, ''), true);
    assert.equal(pedidoCasaNaBusca(p, '   '), true);
  }
});

caso('a busca pelo nº do app, com ou sem "#", e pelo começo enquanto se digita', () => {
  assert.equal(pedidoCasaNaBusca(cardapio, '252'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, '#252'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, '25'), true);
  assert.equal(pedidoCasaNaBusca(anota, '252'), false);
  assert.equal(pedidoCasaNaBusca(anota, ' 321 '), true);
});

caso('a busca pela senha da venda: só o número casa com qualquer série; com a letra, só aquela série', () => {
  assert.equal(pedidoCasaNaBusca(anota, '43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'D43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'd-43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'D 43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'B43'), false);
  assert.equal(pedidoCasaNaBusca(totem, 'T12'), true);
  assert.equal(pedidoCasaNaBusca(totem, 'B12'), false);
  assert.equal(pedidoCasaNaBusca(semVenda, 'D4'), false);
});

caso('a busca pelo nº do Regem e pelo código de retirada da 99', () => {
  assert.equal(pedidoCasaNaBusca(anota, '44'), true);
  assert.equal(pedidoCasaNaBusca(antigo, '1042'), true);
  assert.equal(pedidoCasaNaBusca(noventaENove, '8812'), true);
  assert.equal(pedidoCasaNaBusca(noventaENove, '881'), true);
  assert.equal(pedidoCasaNaBusca(noventaENove, '999'), false);
});

caso('a busca pelo nome, sem diferenciar maiúscula nem acento', () => {
  assert.equal(pedidoCasaNaBusca(cardapio, 'bruno'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, 'avila'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, 'ÁVILA'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'bruno'), false);
  assert.equal(pedidoCasaNaBusca(totem, 'ana'), false);
});

// ── 2) a tela usa a regra ───────────────────────────────────────────────────────────────────────────────────────
caso('PDV › Retirada: o cartão, as janelas e a busca pela regra', () => {
  const t = readFileSync(join(src, 'app', 'pdv', 'retirada', 'page.tsx'), 'utf8');
  assert.match(t, /from '@\/lib\/numero-do-pedido'/, 'a Retirada não usa lib/numero-do-pedido');
  assert.match(t, /numerosDoCartao\(p\)/, 'o cartão não monta os números pela regra');
  assert.match(t, /pedidoCasaNaBusca\(/, 'a lista não filtra pela busca');
  // O nº do Regem cru em destaque (o "#46" que o cliente não conhece) não volta, nem nos títulos das janelas.
  assert.doesNotMatch(t, /#\{p\.numero \?\? p\.displayId/, 'o cartão voltou a destacar o nº do Regem');
  assert.doesNotMatch(t, /#\$\{pedido\.numero \?\? ''\}/, 'uma janela voltou ao nº do Regem no título');
  // O campo de busca com o rótulo ligado (V101).
  assert.match(t, /htmlFor="busca-da-retirada"/, 'o rótulo "Buscar pedido" não está ligado ao campo');
  assert.match(t, /id="busca-da-retirada"/, 'o campo de busca sem o id do rótulo');
});

console.log(`check:numero-do-pedido — ${n} conferências ok`);
