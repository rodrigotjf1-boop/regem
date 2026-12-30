'use strict';
// O ENVIO PELA 99 numa página de verdade (Chrome sem janela): a busca, o resumo, o balão do chat com clique de mouse e a
// gaveta (ver `paginas/noventa.html`), e o que a 99 põe na frente do botão. De 01 a 23/12/2026, 11 noites da loja-piloto não
// tiveram NENHUM aviso pela 99 porque uma caixa do portal ficou aberta na frente do botão do chat e ninguém a via.
const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirNavegador, acharChrome, esperar } = require('./apoio/navegador');
const { enviar, voltar } = require('../src/envio-99');

const pular = !acharChrome() && !process.env.CI ? 'sem Chrome neste PC (CHROME_PATH aponta o programa)' : false;
const opcoes = { skip: pular, timeout: 60000 };
const TEXTO = 'Seu pedido saiu para entrega!';
const RAPIDO = { buscaMs: 1500, gavetaMs: 1500, cliqueMs: 700, campoMs: 1500, balaoMs: 1500, tardeMs: 300, ecoMs: 15000 };

let nav = null;
test.before(async () => {
  if (pular) return;
  nav = await abrirNavegador();
  assert.ok(nav, 'o CI precisa do Google Chrome para os testes de página da ponte');
}, { timeout: 60000 });
test.after(async () => {
  if (nav) await nav.fechar();
});

async function noventa(t, endereco = '') {
  const pagina = await nav.abrir(`noventa.html?${endereco}`);
  t.after(() => pagina.fechar());
  const prova = () => pagina.executeJavaScript('window.__prova');
  const leitor = {
    esperarEco: async ({ texto, prazoMs }) => {
      for (const fim = Date.now() + prazoMs; Date.now() < fim; await esperar(40)) if ((await prova()).enviadas.some((m) => m.texto === texto)) return { id: '920000000000000034' };
      return null;
    },
  };
  const ctx = { pagina, cdp: pagina.cdp, leitor };
  return { ctx, prova, mandar: () => enviar(ctx, { numero: '900003', pedidoExterno: '1', texto: TEXTO }, RAPIDO) };
}

for (const [nome, endereco, apertou] of [
  ['sem nada na frente', '', []],
  ['com a notificação "verifique sua conexão" na frente: fecha no X dela', 'caixa=notificacao', ['notificacao']],
  ['com a pesquisa de opinião da versão nova na frente: fecha no X, sem responder', 'caixa=pesquisa', ['x']],
  ['com a pesquisa sem o X: sai pelo "Agora não"', 'caixa=semx', ['Agora não']],
  ['com um aviso de um botão só ("Entendi") na frente: aperta o "Entendi"', 'caixa=aviso', ['Entendi']],
]) {
  test(`99: envia ${nome}`, opcoes, async (t) => {
    const n = await noventa(t, endereco);
    const r = await n.mandar();
    assert.equal(r.ok, true, r.etapas.join(' | '));
    const p = await n.prova();
    assert.deepEqual(p.enviadas, [{ numero: '#900003', texto: TEXTO }]);
    assert.deepEqual(p.apertou, apertou);
    assert.equal(p.cheguei, 0, 'o "Cheguei" do resumo nunca é apertado');
    // o que ela fechou fica nas etapas (o programa anota no diário: é o que diz que caixa era)
    assert.equal(r.etapas.filter((e) => e.startsWith('• fechei uma')).length, apertou.length, r.etapas.join(' | '));
    const v = await voltar(n.ctx, { busca: '', aba: 'Preparando' }, { tardeMs: 300 });
    assert.equal(v.gaveta, true);
  });
}

for (const [nome, endereco, titulo, escolhas] of [
  ['um botão só que MUDA a loja ("Abrir a loja")', 'caixa=abrirloja', 'Loja fechada', ['Abrir a loja']],
  ['uma decisão ("Recusar" / "Aceitar"), nem no X', 'caixa=decisao', 'Pedido 000000', ['Recusar', 'Aceitar']],
  ['um campo que alguém está preenchendo (mesmo com um "OK" só)', 'caixa=formulario', 'Horário da loja', ['OK']],
]) {
  test(`99: a caixa com ${nome} fica como está; a falha diz qual é, para uma pessoa resolver`, opcoes, async (t) => {
    const n = await noventa(t, endereco);
    const r = await n.mandar();
    assert.equal(r.ok, false);
    assert.equal(r.codigo, 'balao');
    const p = await n.prova();
    assert.deepEqual([p.apertou, p.enviadas, p.cheguei], [[], [], 0], 'nada foi apertado');
    const motivo = r.etapas.at(-1);
    assert.match(motivo, /há uma caixa da 99 aberta na frente do botão do chat/);
    assert.ok(motivo.includes(`"${titulo}"`), motivo);
    for (const e of escolhas) assert.ok(motivo.includes(e), motivo);
    assert.doesNotMatch(motivo, /900003|Cliente Exemplo/, 'sem o número nem o texto da caixa');
    assert.ok(motivo.length <= 200, `${motivo.length} letras`);
    assert.equal(r.definitivo, undefined, 'a caixa pode ser fechada por uma pessoa: tenta de novo');
  });
}
