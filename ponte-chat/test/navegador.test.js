'use strict';
// O Chrome dos testes que fecha no meio: o que esperava resposta é recusado na hora, e nada fica esperando para sempre (ERR-2042).
const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirNavegador, acharChrome, esperar } = require('./apoio/navegador');

const pular = !acharChrome() && !process.env.CI ? 'sem Chrome neste PC (CHROME_PATH aponta o programa)' : false;

test('o Chrome de teste que fecha no meio: a espera, o pedido seguinte e a página nova são recusados na hora, e a limpeza termina', { skip: pular, timeout: 90000 }, async () => {
  const nav = await abrirNavegador();
  assert.ok(nav, 'o CI precisa do Google Chrome para os testes de página da ponte');
  const pagina = await nav.abrir('noventa.html');
  const parada = pagina.executeJavaScript('new Promise(() => {})').then(() => 'respondeu', (e) => e.message);
  const noPrazo = (p) => Promise.race([p, esperar(10000).then(() => 'ficou esperando')]);
  await pagina.cdp('Page.enable'); // a espera de cima já chegou à página
  await nav.derrubar();
  assert.match(await noPrazo(parada), /fechou no meio/);
  assert.match(await noPrazo(pagina.executeJavaScript('1').then(() => 'respondeu', (e) => e.message)), /fechou no meio/);
  assert.match(await noPrazo(nav.abrir('noventa.html').then(() => 'abriu', (e) => e.message)), /fechou no meio/);
  assert.equal(await noPrazo(pagina.fechar()), null);
  assert.equal(await noPrazo(nav.fechar().then(() => 'fechou')), 'fechou');
});
