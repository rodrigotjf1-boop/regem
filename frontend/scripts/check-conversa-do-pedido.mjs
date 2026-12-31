// A CONVERSA COM O CLIENTE A PARTIR DO PEDIDO (pedido do dono, 31/12/2026). Confere `src/lib/conversa-do-pedido.ts`: qual conversa cada
// pedido abre, o número como a tela do WhatsApp espera e quem vê o botão.
// Uso: npm run check:conversa-do-pedido
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-conversa-do-pedido-'));
writeFileSync(
  join(tmp, 'm.mjs'),
  ts.transpileModule(readFileSync(join(src, 'lib', 'conversa-do-pedido.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const TUDO = { whatsapp: true, atendimento: true };
const pedido = (mais = {}) => ({ id: 'p1', canal: 'cardapio', clienteNome: 'Ana', clienteTelefone: '(21) 98765-4321', ...mais });

caso('o pedido da loja com celular abre a conversa do WhatsApp, com o número no formato da tela', () => {
  for (const canal of ['cardapio', 'manual', 'whatsapp', 'n8n', 'CARDAPIO'])
    assert.deepEqual(M.conversaDoPedido(pedido({ canal }), TUDO), { onde: 'whatsapp', href: '/whatsapp?numero=5521987654321', rotulo: 'Conversar com Ana no WhatsApp' });
});
caso('o número: com ou sem o 55 e com o zero na frente dá no mesmo; vazio e curto não abrem conversa', () => {
  for (const t of ['21987654321', '5521987654321', '+55 21 98765-4321', '021987654321']) assert.equal(M.numeroDoWhatsapp(t), '5521987654321', t);
  for (const t of [null, undefined, '', '98765-4321', '0800 123 4567 8900 1']) assert.equal(M.numeroDoWhatsapp(t), null, String(t));
  assert.equal(M.conversaDoPedido(pedido({ clienteTelefone: null }), TUDO), null);
});
caso('o iFood e a 99 abrem o Atendimento pelo pedido, mesmo com telefone (é o da central, não o do cliente)', () => {
  assert.deepEqual(M.conversaDoPedido(pedido({ canal: 'ifood', clienteTelefone: '0800 705 1111' }), TUDO), {
    onde: 'ifood',
    href: '/atendimento?pedido=p1',
    rotulo: 'Conversar com Ana pelo chat do iFood',
  });
  assert.equal(M.conversaDoPedido(pedido({ canal: '99food', clienteNome: ' ' }), TUDO).rotulo, 'Conversar com o cliente pelo chat da 99');
});
caso('nos outros aplicativos e no totem, nada: quem fala com o cliente é o aplicativo', () => {
  for (const canal of ['anotaai', 'cardapioweb', 'cardapio_web', 'keeta', 'gogem', 'totem', '', null]) assert.equal(M.conversaDoPedido(pedido({ canal }), TUDO), null, String(canal));
});
caso('cada botão só para quem a API deixa entrar', () => {
  assert.equal(M.conversaDoPedido(pedido(), { whatsapp: false, atendimento: true }), null);
  assert.equal(M.conversaDoPedido(pedido({ canal: 'ifood' }), { whatsapp: true, atendimento: false }), null);
  assert.deepEqual(M.acessoAsConversas('presidente', null), TUDO);
  assert.deepEqual(M.acessoAsConversas('execucao', { delivery: true, pedidos: true }), TUDO);
  assert.deepEqual(M.acessoAsConversas('gerente', { bot: true }), { whatsapp: true, atendimento: false });
  assert.deepEqual(M.acessoAsConversas('execucao', { pedidos: true }), { whatsapp: false, atendimento: true });
  assert.deepEqual(M.acessoAsConversas(null, undefined), { whatsapp: false, atendimento: false });
});
caso('a mesma régua no servidor: a caixa do WhatsApp por "delivery" ou "bot", o Atendimento por "pedidos"', () => {
  const api = (...p) => readFileSync(join(src, '..', '..', 'backend', 'src', 'modules', ...p), 'utf8');
  assert.match(api('whatsapp', 'whatsapp-caixa.controller.ts'), /@RequirePermUmaDe\('delivery',\s*'bot'\)/);
  assert.match(api('atendimento', 'atendimento.controller.ts'), /@RequirePerm\('pedidos'\)/);
});
console.log(`check:conversa-do-pedido — ${n} conferências ok`);
