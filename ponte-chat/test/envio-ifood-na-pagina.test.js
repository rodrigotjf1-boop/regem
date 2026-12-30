'use strict';
// O ENVIO PELO GESTOR numa página de verdade (Chrome sem janela): os roteiros da ponte rodam contra as duas telas do pedido,
// a de antes e a que o iFood pôs no ar em 09/12/2026 (ver `paginas/gestor.html`). Os testes de `envio-ifood.test.js` cobrem as
// decisões; estes cobrem o que só a página mostra: achar a peça certa.
const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirNavegador, acharChrome, esperar } = require('./apoio/navegador');
const { enviar, abrirConversa, voltarAoQuadro, ROTEIROS: R } = require('../src/envio-ifood');

const pular = !acharChrome() && !process.env.CI ? 'sem Chrome neste PC (CHROME_PATH aponta o programa)' : false;
const opcoes = { skip: pular, timeout: 60000 };
const ID = (numero) => `${String(numero).padStart(8, '0')}-1111-4222-8333-444444444444`;
const TEXTO = 'Seu pedido saiu para entrega!';
// `ecoMs` folgado: a espera termina quando a mensagem volta, e com o PC cheio 1,5 s não bastava (30/12)
const RAPIDO = { prazoMs: 2500, assentarMs: 150, cliqueMs: 700, ecoMs: 15000 };

let nav = null;
test.before(async () => {
  if (pular) return;
  nav = await abrirNavegador();
  assert.ok(nav, 'o CI precisa do Google Chrome para os testes de página da ponte');
}, { timeout: 60000 });
test.after(async () => {
  if (nav) await nav.fechar();
});

/** A página aberta com o que o programa usa em volta dela: o "setter" no lugar do teclado e um leitor que lê a própria página. */
async function gestor(t, endereco) {
  const pagina = await nav.abrir(`gestor.html?${endereco}`);
  const prova = () => pagina.executeJavaScript('window.__prova');
  let canal = null;
  const relogio = setInterval(() => {
    prova()
      .then((p) => (canal = p.canal ? { canal: p.canal, em: p.canalEm } : null))
      .catch(() => {});
  }, 40);
  t.after(async () => {
    clearInterval(relogio);
    await pagina.fechar();
  });
  const leitor = {
    ultimoCanal: () => canal,
    esperarEco: async ({ texto, prazoMs }) => {
      for (const fim = Date.now() + prazoMs; Date.now() < fim; await esperar(40)) {
        const i = (await prova()).enviadas.findIndex((m) => m.texto === texto);
        if (i >= 0) return { id: `eco-${i}` };
      }
      return null;
    },
  };
  const ctx = { pagina, leitor, digitar: (x) => pagina.executeJavaScript(R.ESCREVER_NO_CAMPO(x)) };
  const mandar = (numero, o = {}) => enviar(ctx, { numero: String(numero), pedidoExterno: ID(numero), texto: TEXTO }, { ...RAPIDO, ...o });
  return { ctx, pagina, prova, mandar };
}

for (const [nome, endereco] of [
  ['a tela nova (desde 09/12/2026)', 'tela=nova'],
  ['a tela nova com mensagens não lidas (o botão muda de nome, e o do topo da página fica igual)', 'tela=nova&naolidas=2'],
  ['a tela nova com 1 mensagem não lida', 'tela=nova&naolidas=1'],
  ['a tela nova com o fim das classes trocado (muda a cada versão do Gestor)', 'tela=nova&sufixo=Zz9_kQ'],
  ['a tela nova com as classes do cabeçalho trocadas por inteiro (vale o rótulo e o número)', 'tela=nova&classesnovas=1'],
  ['a tela nova com o aviso de outro pedido por cima', 'tela=nova&outro=1'],
  ['a tela de antes', 'tela=antiga'],
  ['a tela de antes com mensagens não lidas no topo da página', 'tela=antiga&naolidas=3'],
]) {
  test(`envia e devolve a tela: ${nome}`, opcoes, async (t) => {
    const g = await gestor(t, endereco);
    const r = await g.mandar(3118);
    assert.equal(r.ok, true, r.etapas.join(' | '));
    assert.deepEqual((await g.prova()).enviadas, [{ numero: '3118', texto: TEXTO }]);
    const v = await voltarAoQuadro(g.pagina, '3118');
    assert.equal(v.conversa.ok, true);
    assert.equal(v.resumo.ok, true);
    const p = await g.prova();
    assert.equal(p.cliquesNoChat, 1, 'um clique só no chat do pedido');
    assert.equal(p.cliquesNoTopo, 0, 'o "Conversas com clientes" do topo nunca é clicado');
    assert.equal(p.fechouConversa, 1);
    assert.equal(p.fechouResumo, 1, 'o resumo que o programa abriu não fica na tela da loja');
    assert.deepEqual(p.outros, [], 'nenhum outro botão da tela foi apertado');
  });
}

for (const tela of ['nova', 'antiga']) {
  test(`${tela}: com a conversa de OUTRO pedido aberta, a mensagem vai para o pedido certo`, opcoes, async (t) => {
    const g = await gestor(t, `tela=${tela}`);
    assert.equal((await g.mandar(4052)).ok, true);
    const r = await g.mandar(3118);
    assert.equal(r.ok, true, r.etapas.join(' | '));
    assert.deepEqual((await g.prova()).enviadas.map((m) => m.numero), ['4052', '3118']);
  });

  test(`${tela}: o clique cedo demais se perde e o programa clica de novo`, opcoes, async (t) => {
    const g = await gestor(t, `tela=${tela}&cedo=700`);
    const r = await g.mandar(3118);
    assert.equal(r.ok, true, r.etapas.join(' | '));
    assert.equal((await g.prova()).cliquesNoChat, 2);
  });

  test(`${tela}: o rascunho de alguém no campo fica intacto e nada sai`, opcoes, async (t) => {
    const g = await gestor(t, `tela=${tela}&rascunho=${encodeURIComponent('Oi, já estou')}`);
    const r = await g.mandar(3118);
    assert.equal(r.ok, false);
    assert.equal(r.adiar, true);
    assert.equal(await g.pagina.executeJavaScript('document.querySelector(\'textarea[aria-label="Campo de mensagem"]\').value'), 'Oi, já estou');
    assert.deepEqual((await g.prova()).enviadas, []);
  });

  test(`${tela}: o pedido sem o botão do chat → diz isso, com a forma do que havia no cabeçalho, e não aperta nada`, opcoes, async (t) => {
    const g = await gestor(t, `tela=${tela}&semchat=1`);
    const r = await g.mandar(3118, { prazoMs: 700 });
    assert.equal(r.ok, false);
    assert.equal(r.codigo, 'botao_chat', r.etapas.join(' | '));
    assert.ok(Array.isArray(r.detalhes) && r.detalhes.length > 0, 'leva a forma do cabeçalho para o diagnóstico');
    const v = await voltarAoQuadro(g.pagina, '3118');
    assert.equal(v.resumo.ok, true);
    const p = await g.prova();
    assert.equal(p.fechouResumo, 1, 'o resumo é fechado também quando o envio falha');
    assert.deepEqual([p.enviadas, p.outros, p.cliquesNoTopo], [[], [], 0]);
  });

  test(`${tela}: a conversa sem o X → não fecha outra coisa no lugar`, opcoes, async (t) => {
    const g = await gestor(t, `tela=${tela}&semx=1`);
    assert.equal((await g.mandar(3118)).ok, true);
    const v = await voltarAoQuadro(g.pagina, '3118');
    assert.equal(v.conversa.ok, false);
    assert.deepEqual((await g.prova()).outros, []);
  });
}

test('uma terceira tela, que o programa não conhece → falha no resumo e leva a forma do que apareceu com o número', opcoes, async (t) => {
  const g = await gestor(t, 'tela=nova');
  // some com os rótulos e com as classes: o que sobra é o número num cabeçalho sem nada conhecido
  await g.pagina.executeJavaScript(`(() => {
    new MutationObserver(() => {
      const r = document.querySelector('.resumo');
      if (!r || r.dataset.mudada) return;
      r.dataset.mudada = '1';
      for (const x of r.querySelectorAll('*')) { x.removeAttribute('aria-label'); x.removeAttribute('title'); x.className = 'qq1'; }
    }).observe(document.body, { childList: true, subtree: true });
  })()`);
  const r = await abrirConversa(g.pagina, g.ctx.leitor, { numero: '3118', pedidoExterno: ID(3118) }, { prazoMs: 700, assentarMs: 0, cliqueMs: 200 });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'resumo');
  assert.ok(Array.isArray(r.detalhes) && r.detalhes.length > 0, 'a próxima mudança do iFood se descobre pelo diagnóstico, sem adivinhar');
  assert.doesNotMatch(JSON.stringify(r.detalhes), /Cliente Exemplo|3118/, 'sem o nome do cliente e sem o número');
  assert.deepEqual((await g.prova()).enviadas, []);
});
