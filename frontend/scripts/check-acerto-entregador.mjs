// O ACERTO DO ENTREGADOR, O "QUEM LEVA?" E OS PEDIDOS DO DIA E DO TURNO (frente 2 — `mockups/regem-acerto-entregador.html`,
// aprovado pelo dono em 07/12/2026, AE-1 a AE-15). Confere:
//   1) as frases de `src/lib/acerto-entregador.ts` com os casos do protótipo, sempre no fuso da loja (V46): o "Quem leva?" (AE-8),
//      o que a comanda pede ao entregador — a venda e o troco que a loja deu (AE-1, AE-2) —, o código e a senha de um gerente na
//      conferência (AE-7), o rodapé da gaveta, o resultado e o "Agora:", o pago online que finaliza sozinho 30 minutos depois de
//      entregue (AE-14), o aviso do "Fechar turno" com a contagem cega (AE-11) e a linha do relatório (AE-15);
//   2) a MESMA conta nos dois lados (V74): o `somarComandas` da tela e o do servidor
//      (`backend/src/modules/delivery/acerto-entregador.ts`) com os mesmos casos, e o "entregador da plataforma" da tela com o
//      `modoEntrega` do servidor;
//   3) a consulta do relatório contra a porta do servidor (V158): os campos que a tela manda, as formas, as situações, a página,
//      o máximo e a busca de até 80 letras;
//   4) as telas: o caminho de menu que os textos citam existe (V65), o relatório com as duas partes, a leitura mais nova (V64),
//      o "Tentar de novo" (V37) e o aviso do "Fechar turno" no caixa de entregas.
// Uso: npm run check:acerto-entregador
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const backend = join(aqui, '..', '..', 'backend', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-acerto-entregador-'));

const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;

async function carregar(nome, js) {
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}

/**
 * Só as declarações pedidas de um arquivo do servidor (o arquivo inteiro importa o banco e outros módulos): cada constante ou
 * função, na ordem do arquivo, sem o `export` de lá, e um `export { … }` no fim. A que sumiu ou mudou de nome reprova.
 */
async function doServidor(arquivo, nomes, nome) {
  const caminho = join(backend, ...arquivo);
  const texto = readFileSync(caminho, 'utf8');
  const sf = ts.createSourceFile(caminho, texto, ts.ScriptTarget.ES2020, true);
  const partes = [];
  const achados = new Set();
  for (const st of sf.statements) {
    let daqui = [];
    if (ts.isVariableStatement(st)) daqui = st.declarationList.declarations.map((d) => (ts.isIdentifier(d.name) ? d.name.text : ''));
    else if (ts.isFunctionDeclaration(st) && st.name) daqui = [st.name.text];
    if (!daqui.some((n) => nomes.includes(n))) continue;
    daqui.filter(Boolean).forEach((n) => achados.add(n));
    partes.push(st.getText(sf).replace(/^export\s+/, ''));
  }
  for (const n of nomes) assert.ok(achados.has(n), `${arquivo.join('/')}: não achei a declaração de ${n}`);
  return carregar(nome, transpilar(`${partes.join('\n')}\nexport { ${[...achados].join(', ')} };\n`));
}

try {
  // ── a regra da tela ───────────────────────────────────────────────────────────────────────────────────────────────────
  writeFileSync(join(tmp, 'hoje-na-loja.mjs'), transpilar(ler('lib', 'hoje-na-loja.ts')));
  const libTs = ler('lib', 'acerto-entregador.ts');
  assert.match(libTs, /from '\.\/hoje-na-loja'/, 'lib: a hora do acerto não sai pelo fuso da loja (hoje-na-loja, V46)');
  const libJs = transpilar(libTs).replace(/from (['"])\.\/hoje-na-loja\1/g, "from './hoje-na-loja.mjs'");
  assert.match(libJs, /\.\/hoje-na-loja\.mjs/);
  const A = await carregar('acerto.mjs', libJs);

  // ── 1) as frases ──────────────────────────────────────────────────────────────────────────────────────────────────────
  // O dinheiro: o espaço do "R$" é o comum (o mesmo da impressão).
  assert.equal(A.brl(55), 'R$ 55,00');
  assert.equal(A.brl(1234.5), 'R$ 1.234,50');
  assert.equal(A.brl(null), 'R$ 0,00');

  // O "Quem leva?" (AE-8).
  assert.equal(A.fraseDoEntregador({ emRota: 0, saiuEm: null }), 'na loja');
  assert.equal(A.fraseDoEntregador({ emRota: 1, saiuEm: null }), 'em rota com 1 pedido');
  assert.equal(A.fraseDoEntregador({ emRota: 2, saiuEm: '2026-12-07T21:30:00Z' }), 'em rota com 2 pedidos (saiu 18:30)');

  const din = (valor, troco = 0, trocoPara = null) => ({ grupo: 'dinheiro', rotulo: 'Dinheiro', valor, troco, trocoPara });
  const parte = (grupo, rotulo, valor) => ({ grupo, rotulo, valor, troco: 0, trocoPara: null });
  assert.equal(A.fraseDasPartes([din(55, 45, 100)]), 'R$ 55,00 em dinheiro · troco para R$ 100,00');
  assert.equal(A.fraseDasPartes([din(55)]), 'R$ 55,00 em dinheiro');
  assert.equal(A.fraseDasPartes([parte('credito', 'Crédito', 58.5)]), 'R$ 58,50 no crédito (maquininha)');
  assert.equal(A.fraseDasPartes([parte('pix', 'Pix na maquininha', 36)]), 'R$ 36,00 no Pix da maquininha');
  assert.equal(A.fraseDasPartes([parte('outro', 'A combinar', 20)]), 'R$ 20,00 a combinar');
  assert.equal(
    A.fraseDasPartes([din(30, 20, 50), parte('credito', 'Crédito', 58.5)]),
    'R$ 30,00 em dinheiro (troco para R$ 50,00) + R$ 58,50 no crédito',
  );

  const aReceber = (partes, extra = {}) => ({
    pedidoId: 'p',
    numero: 1,
    displayId: null,
    status: 'pronto',
    pago: false,
    pedeQuemLeva: true,
    aReceber: partes.reduce((s, x) => s + x.valor, 0),
    troco: partes.reduce((s, x) => s + x.troco, 0),
    partes,
    ...extra,
  });
  const r55 = aReceber([din(55, 45, 100)]);
  assert.equal(A.fraseDoAReceber(r55), 'A receber na porta: R$ 55,00 em dinheiro · troco para R$ 100,00 · levar troco: R$ 45,00');
  assert.equal(A.fraseCurtaDoAReceber(r55), 'a receber R$ 55,00 em dinheiro · troco para R$ 100,00 · levar troco R$ 45,00');
  const pagoAntes = aReceber([parte('credito', 'Crédito', 40)], { pago: true, aReceber: 0, pedeQuemLeva: false });
  assert.equal(A.fraseDoAReceber(pagoAntes), 'Pago online: nada a receber na porta.');
  assert.equal(A.fraseCurtaDoAReceber(pagoAntes), 'pago online');
  // O que saiu de graça (o prêmio do plano cobriu tudo — o dono, 25/12/2026) não foi pago online: não tem forma nenhuma.
  const deGraca = aReceber([], { aReceber: 0, pedeQuemLeva: false, semCusto: true });
  assert.equal(A.fraseDoAReceber(deGraca), 'Sem custo: nada a receber na porta.');
  assert.equal(A.fraseCurtaDoAReceber(deGraca), 'sem custo');
  assert.equal(A.oQueLevar([deGraca], 'Carlos'), null, 'o que saiu sem custo não leva a maquininha');
  assert.equal(A.nadaAReceber({ pago: false, aReceber: 0 }), true);
  assert.equal(A.nadaAReceber({ pago: false, aReceber: 10 }), false);
  assert.equal(A.nadaAReceber({ pago: true, aReceber: 10 }), true);
  assert.equal(
    A.oQueLevar([r55, aReceber([parte('credito', 'Crédito', 58.5)])], 'Carlos'),
    'Carlos leva: R$ 45,00 de troco e a maquininha.',
  );
  assert.equal(A.oQueLevar([pagoAntes], 'Carlos'), null, 'o pago online não leva a maquininha');
  assert.equal(A.oQueLevar([aReceber([din(32.9)])], 'Carlos'), null, 'dinheiro sem troco: nada a separar');
  assert.equal(A.oQueLevar([aReceber([din(9.9, 0.1, 10)]), aReceber([din(9.8, 0.2, 10)])], 'Jonas'), 'Jonas leva: R$ 0,30 de troco.');

  // O cartão do KDS de despacho (AE-8).
  assert.equal(A.aReceberNoCartao({ aReceber: 55, troco: 45, formas: ['Dinheiro'] }), 'A receber: R$ 55,00 · dinheiro · levar troco R$ 45,00');
  assert.equal(
    A.aReceberNoCartao({ aReceber: 88.5, troco: 20, formas: ['Dinheiro', 'Crédito'] }),
    'A receber: R$ 88,50 · dinheiro + crédito · levar troco R$ 20,00',
  );
  assert.equal(A.aReceberNoCartao({ aReceber: 0, troco: 0, formas: [] }), 'Pago online: nada a receber na porta.');
  assert.equal(A.aReceberNoCartao({ aReceber: 0, troco: 0, formas: [], semCusto: true }), 'Sem custo: nada a receber na porta.');
  const entrega = (status) => ({ entrega: { status, pedeQuemLeva: true, aReceber: 55, troco: 45, formas: [] } });
  assert.equal(A.kdsPerguntaQuemLeva(entrega('pronto')), true);
  assert.equal(A.kdsPerguntaQuemLeva(entrega('despachado')), false, 'o QR já levou: não pergunta de novo');
  assert.equal(A.kdsPerguntaQuemLeva({ entrega: null }), false, 'retirada e entrega da plataforma: não pergunta');
  assert.equal(A.kdsPerguntaQuemLeva(null), false);
  // "Se o entregador ler o QR antes do despacho, ele leva sem o diálogo" (AE-8): a reserva da fila, no KDS e no Painel.
  assert.equal(
    A.kdsPerguntaQuemLeva({ entrega: { ...entrega('pronto').entrega, jaTemQuemLeva: true } }),
    false,
    'KDS: o QR lido na fila (a reserva) leva sem o diálogo',
  );
  assert.equal(A.kdsPerguntaQuemLeva({ entrega: { ...entrega('pronto').entrega, jaTemQuemLeva: false } }), true);
  assert.equal(A.jaTemQuemLeva({ entregadorId: 'e1' }), true, 'Painel: o pedido reservado pelo QR sai sem o diálogo');
  assert.equal(A.jaTemQuemLeva({ entregadorId: null }), false);
  assert.equal(A.jaTemQuemLeva({}), false);
  assert.equal(A.jaTemQuemLeva(null), false);
  assert.equal(A.entregadorNoKds({ emRota: 0 }), 'na loja');
  assert.equal(A.entregadorNoKds({ emRota: 2 }), 'em rota com 2');

  // O número do pedido e a lista curta.
  assert.equal(A.numeroDoPedido({ numero: 284 }), '#284');
  assert.equal(A.numeroDoPedido({ numero: null, displayId: 'A1B2' }), '#A1B2');
  assert.equal(A.numeroDoPedido({ numero: null, displayId: '#77' }), '#77');
  assert.equal(A.numeroDoPedido({}), '#—');
  const n = (numero) => ({ numero });
  assert.equal(A.listaDePedidos([]), '');
  assert.equal(A.listaDePedidos([n(309)]), '#309');
  assert.equal(A.listaDePedidos([n(309), n(311)]), '#309 e #311');
  assert.equal(A.listaDePedidos([n(284), n(301), n(309)]), '#284, #301 e #309');

  // A comanda: o que ele apresenta é a venda mais o troco que a loja deu (R$ 55,00 com troco para R$ 100,00 = R$ 100,00 em notas).
  const pc = (grupo, rotulo, valor, extra = {}) => ({ grupo, rotulo, valor, troco: 0, trocoPara: null, apresentar: valor, bandeira: null, ...extra });
  const dinC = (valor, troco = 0, trocoPara = null) => pc('dinheiro', 'Dinheiro', valor, { troco, trocoPara, apresentar: valor + troco });
  const dividida = { partes: [dinC(30, 20, 50), pc('credito', 'Crédito', 58.5, { bandeira: 'Visa' })] };
  assert.equal(A.fraseDaComanda(dividida), 'Dinheiro R$ 30,00 + troco R$ 20,00 · Crédito Visa R$ 58,50');
  assert.equal(A.pagamentoDaComanda({ partes: [dinC(55, 45, 100)] }), '💵 Dinheiro · R$ 55,00 · troco para R$ 100,00');
  assert.equal(A.pagamentoDaComanda({ partes: [dinC(32.9)] }), '💵 Dinheiro · R$ 32,90 · sem troco');
  assert.equal(A.pagamentoDaComanda({ partes: [pc('credito', 'Crédito', 74, { bandeira: 'Visa' })] }), '💳 Crédito · Visa');
  assert.equal(A.pagamentoDaComanda(dividida), 'Dividido: 💵 R$ 30,00 em dinheiro (troco para R$ 50,00) + 💳 R$ 58,50 no crédito · Visa');
  assert.equal(A.pagamentoDaComanda({ partes: [] }), '—');
  assert.equal(A.apresentarDaComanda({ partes: [dinC(55, 45, 100)] }), 'Apresentar R$ 100,00 em notas (a loja deu R$ 45,00 de troco)');
  assert.equal(
    A.apresentarDaComanda(dividida),
    'Apresentar R$ 50,00 em notas (a loja deu R$ 20,00 de troco) e o comprovante de R$ 58,50',
  );
  assert.equal(
    A.apresentarDaComanda({ partes: [dinC(32.9), pc('credito', 'Crédito', 10), pc('pix', 'Pix na maquininha', 5)] }),
    'Apresentar R$ 32,90 em notas, o comprovante de R$ 10,00 e o comprovante de R$ 5,00',
  );
  assert.equal(A.apresentarDaComanda({ partes: [pc('outro', 'A combinar', 20)] }), 'Apresentar R$ 20,00 (a combinar)');
  assert.equal(A.apresentarDaComanda({ partes: [] }), 'Nada a apresentar');
  // A desmarcada com outras marcadas (o dinheiro dela não veio): fica no débito, sem o troco que a loja deu (P:651).
  assert.equal(A.fraseDaDesmarcada({ partes: [dinC(56.5, 3.5, 60)] }, 'Carlos'), 'Desmarcada: fica no débito de Carlos (R$ 60,00 em notas)');
  assert.equal(
    A.fraseDaDesmarcada(dividida, 'Ana'),
    'Desmarcada: fica no débito de Ana (R$ 50,00 em notas e o comprovante de R$ 58,50)',
  );
  assert.equal(A.fraseDaDesmarcada({ partes: [pc('outro', 'A combinar', 20)] }, 'Ana'), 'Desmarcada: fica no débito de Ana (R$ 20,00 a combinar)');
  assert.equal(A.fraseDaDesmarcada({ partes: [] }, 'Ana'), 'Desmarcada: fica no débito de Ana');

  const andamento = (extra) => ({ status: 'despachado', despachadoEm: null, entregueEm: null, pedeCodigo: false, codigoDoCanal: null, ...extra });
  assert.deepEqual(
    A.andamentoDaComanda(andamento({ status: 'entregue', despachadoEm: '2026-12-07T22:20:00Z', entregueEm: '2026-12-07T22:41:00Z' })),
    { texto: 'saiu 19:20 · entregue 19:41', pedeCodigo: null },
  );
  assert.deepEqual(A.andamentoDaComanda(andamento({ despachadoEm: '2026-12-07T21:42:00Z', pedeCodigo: true })), {
    texto: 'saiu 18:42 · em rota',
    pedeCodigo: 'pede o código do cliente',
  });
  assert.equal(A.andamentoDaComanda(andamento({ pedeCodigo: true, codigoDoCanal: '99' })).pedeCodigo, 'pede o código da 99');
  assert.equal(A.andamentoDaComanda(andamento({ pedeCodigo: true, codigoDoCanal: 'iFood' })).pedeCodigo, 'pede o código do iFood');
  assert.deepEqual(A.andamentoDaComanda(andamento({})), { texto: 'saiu · em rota', pedeCodigo: null });
  assert.equal(A.clienteDaComanda({ cliente: 'Bianca', bairro: 'Centro', canal: null }), 'Bianca · Centro');
  assert.equal(A.clienteDaComanda({ cliente: 'Igor', bairro: 'Vila Nova', canal: 'ifood' }), 'Igor · Vila Nova · iFood (entrega da loja)');
  assert.equal(A.clienteDaComanda({ cliente: null, bairro: null, canal: null }), 'Cliente');

  // A soma da gaveta e o que o caixa de entregas recebe (só a venda; o troco volta para a gaveta).
  const forma = (grupo, rotulo, comandas, vendas, troco = 0, bandeiras = []) => ({
    grupo,
    rotulo,
    comandas,
    vendas,
    troco,
    apresentar: vendas + troco,
    bandeiras,
  });
  const soma = {
    formas: [
      forma('dinheiro', 'Dinheiro', 4, 180, 68.5),
      forma('credito', 'Crédito', 2, 120, 0, [
        { bandeira: 'Visa', apresentar: 74 },
        { bandeira: 'Mastercard', apresentar: 46 },
      ]),
      forma('debito', 'Débito', 1, 30.5),
      forma('cartao', 'Cartão', 1, 40),
      forma('vr', 'Vale-refeição', 1, 30),
      forma('va', 'Vale-alimentação', 1, 11.9),
      forma('pix', 'Pix na maquininha', 1, 36),
    ],
    total: { comandas: 10, vendas: 448.4, troco: 68.5, apresentar: 516.9 },
  };
  assert.equal(A.fraseDoCaixa(soma), 'R$ 448,40 em vendas. Dinheiro R$ 180,00 · cartão R$ 190,50 · vale R$ 41,90 · Pix R$ 36,00.');
  assert.equal(A.fraseDaGaveta(soma), 'R$ 248,50 em notas. São R$ 180,00 das vendas e R$ 68,50 do troco que a loja deu.');
  assert.equal(A.fraseDaGaveta({ ...soma, formas: [forma('dinheiro', 'Dinheiro', 4, 180)] }), 'R$ 180,00 em notas, das vendas.');
  assert.equal(A.fraseDaGaveta({ ...soma, formas: soma.formas.slice(1) }), null, 'sem dinheiro: nada em notas');
  assert.equal(A.detalheDaForma(soma.formas[0]), 'R$ 180,00 das vendas + R$ 68,50 do troco que a loja deu para levar');
  assert.equal(A.detalheDaForma(soma.formas[1]), 'Visa R$ 74,00 · Mastercard R$ 46,00');
  assert.equal(A.detalheDaForma(soma.formas[6]), null);
  assert.equal(A.conferenciaDaForma(soma.formas[0]), 'em notas · 4 comandas · inclui R$ 68,50 do troco');
  assert.equal(A.conferenciaDaForma(soma.formas[1]), '2 comprovantes');
  assert.equal(A.quantidadeDaForma({ grupo: 'dinheiro', comandas: 1 }), '1 comanda');
  assert.equal(A.quantidadeDaForma({ grupo: 'pix', comandas: 1 }), '1 comprovante');
  assert.equal(A.fraseDoEmAberto(soma.formas), 'dinheiro R$ 248,50 · cartão R$ 190,50 · vale R$ 41,90 · Pix na maquininha R$ 36,00');

  // O pago online com o entregador: não entra no acerto e finaliza sozinho 30 minutos depois de entregue (AE-14).
  const pago312 = { pedidoId: 'p312', numero: 312, status: 'entregue', entregueEm: '2026-12-08T00:44:00Z', finalizaSozinhoEm: '2026-12-08T01:14:00Z' };
  const emRota = (numero) => ({ pedidoId: `p${numero}`, numero, status: 'despachado', entregueEm: null, finalizaSozinhoEm: null });
  assert.equal(A.fraseDosPagos([], 'Carlos'), null);
  assert.equal(
    A.fraseDosPagos([pago312], 'Carlos'),
    '🧾 Pago online com Carlos: 1 (#312, entregue às 21:44). Não entra no acerto: finaliza sozinho às 22:14, 30 minutos depois de entregue.',
  );
  assert.equal(
    A.fraseDosPagos([emRota(313)], 'Carlos'),
    '🧾 Pago online com Carlos: 1 (#313, em rota). Não entra no acerto: finaliza sozinho 30 minutos depois de entregue.',
  );
  assert.equal(
    A.fraseDosPagos([301, 302, 303, 304, 305, 306].map(emRota), 'Carlos'),
    '🧾 Pago online com Carlos: 6 (#301, em rota; #302, em rota; #303, em rota; #304, em rota; #305, em rota; e mais 1). ' +
      'Não entram no acerto: finalizam sozinhos 30 minutos depois de entregues.',
  );

  // O que saiu de graça também fica fora do acerto e finaliza sozinho, mas ninguém pagou online (25/12/2026).
  const gratis312 = { ...pago312, semCusto: true };
  assert.equal(
    A.fraseDosPagos([gratis312], 'Carlos'),
    '🧾 Sem custo com Carlos: 1 (#312, entregue às 21:44). Não entra no acerto: finaliza sozinho às 22:14, 30 minutos depois de entregue.',
  );
  assert.equal(
    A.fraseDosPagos([gratis312, emRota(313)], 'Carlos'),
    '🧾 Pago online ou sem custo com Carlos: 2 (#312, entregue às 21:44; #313, em rota). ' +
      'Não entram no acerto: finalizam sozinhos 30 minutos depois de entregues.',
  );

  // O "Agora:" do resultado. Sem nenhuma recebida (todas ficaram de fora), só o em aberto e os pagos online.
  const nada = { comandas: 0, apresentar: 0 };
  assert.equal(A.fraseDoAgora(nada, [], 'Carlos', 0), 'nada em aberto com Carlos.');
  assert.equal(A.fraseDoAgora({ comandas: 1, apresentar: 55 }, [], 'Carlos', 0), 'ainda 1 comanda em aberto com Carlos (R$ 55,00).');
  assert.equal(A.fraseDoAgora({ comandas: 2, apresentar: 98.5 }, [], 'Carlos', 0), 'ainda 2 comandas em aberto com Carlos (R$ 98,50).');
  assert.equal(
    A.fraseDoAgora(nada, [pago312], 'Carlos', 0),
    'nada em aberto com Carlos. O #312 (pago online) entra no pagamento quando finalizar sozinho, às 22:14.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [emRota(313)], 'Carlos', 0),
    'nada em aberto com Carlos. O #313 (pago online) entra no pagamento quando finalizar sozinho, 30 minutos depois de entregue.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [pago312, emRota(313)], 'Carlos', 0),
    'nada em aberto com Carlos. Os 2 pagos online entram no pagamento quando finalizarem sozinhos, 30 minutos depois de entregues.',
  );
  // Com as recebidas: o que o pagamento passa a contar (o protótipo, "recebido": "O pagamento dele conta as 11 entregas recebidas,
  // e o #312 (pago online) entra quando finalizar sozinho, às 22:14." — as recebidas, e não o total, que é só da nuvem).
  assert.equal(
    A.fraseDoAgora(nada, [pago312], 'Carlos', 8),
    'nada em aberto com Carlos. As 8 entregas recebidas agora entram no pagamento, e o #312 (pago online) entra quando finalizar sozinho, às 22:14.',
  );
  assert.equal(A.fraseDoAgora(nada, [], 'Carlos', 1), 'nada em aberto com Carlos. A entrega recebida agora entra no pagamento.');
  assert.equal(
    A.fraseDoAgora({ comandas: 2, apresentar: 98.5 }, [], 'Carlos', 6),
    'ainda 2 comandas em aberto com Carlos (R$ 98,50). As 6 entregas recebidas agora entram no pagamento.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [emRota(313)], 'Carlos', 2),
    'nada em aberto com Carlos. As 2 entregas recebidas agora entram no pagamento, e o #313 (pago online) entra quando finalizar sozinho, 30 minutos depois de entregue.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [pago312, emRota(313)], 'Carlos', 3),
    'nada em aberto com Carlos. As 3 entregas recebidas agora entram no pagamento, e os 2 pagos online entram quando finalizarem sozinhos, 30 minutos depois de entregues.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [gratis312], 'Carlos', 0),
    'nada em aberto com Carlos. O #312 (sem custo) entra no pagamento quando finalizar sozinho, às 22:14.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [gratis312], 'Carlos', 8),
    'nada em aberto com Carlos. As 8 entregas recebidas agora entram no pagamento, e o #312 (sem custo) entra quando finalizar sozinho, às 22:14.',
  );
  assert.equal(
    A.fraseDoAgora(nada, [gratis312, emRota(313)], 'Carlos', 0),
    'nada em aberto com Carlos. Os 2 pedidos sem nada a receber entram no pagamento quando finalizarem sozinhos, 30 minutos depois de entregues.',
  );
  // Valor que não é uma contagem (o servidor sempre manda um inteiro; nada de "As NaN entregas"): conta como nenhuma.
  assert.equal(A.fraseDoAgora(nada, [], 'Carlos', Number.NaN), 'nada em aberto com Carlos.');
  assert.equal(A.fraseDoAgora(nada, [], 'Carlos', -1), 'nada em aberto com Carlos.');
  assert.equal(A.tituloDoResultado('Carlos', '2026-12-08T01:04:00Z'), 'Acerto de Carlos · 22:04');

  // O resultado de cada comanda que ficou de fora (as frases do servidor no `motivo`).
  const res = (numero, situacao, motivo = null, quando = null) => ({ pedidoId: `p${numero}`, numero, situacao, motivo, quando });
  assert.deepEqual(A.linhaDoResultado(res(295, 'ja_recebida', null, '2026-12-08T00:56:00Z'), 'Carlos'), {
    texto: '#295 já tinha sido recebida às 21:56. Nada a fazer.',
    tom: 'info',
    conferir: false,
  });
  assert.deepEqual(A.linhaDoResultado(res(301, 'ja_paga'), 'Carlos'), { texto: '#301: o pedido ficou pago. Nada a receber.', tom: 'info', conferir: false });
  assert.deepEqual(A.linhaDoResultado(res(302, 'cancelado'), 'Carlos'), {
    texto: '#302: o pedido foi cancelado. Nada a receber.',
    tom: 'info',
    conferir: false,
  });
  assert.deepEqual(A.linhaDoResultado(res(309, 'mudou', 'o pedido passou para outro entregador'), 'Carlos'), {
    texto: '#309 não foi recebida: o pedido passou para outro entregador. Ela continua no débito de Carlos.',
    tom: 'critico',
    conferir: true,
  });
  assert.deepEqual(A.linhaDoResultado(res(310, 'nao_achado', 'o pedido não foi encontrado nesta loja'), 'Carlos'), {
    texto: '#310 não foi recebida: o pedido não foi encontrado nesta loja. Ela continua no débito de Carlos.',
    tom: 'critico',
    conferir: false,
  });
  // O motivo que já vem com ponto final (o do código do cliente, `delivery.service` › "Código inválido — confira com o cliente.";
  // a mensagem de uma exceção, situação "erro") não sai com ".." — achado pelo roteiro de tela, 08/12.
  assert.equal(
    A.linhaDoResultado(res(311, 'codigo_invalido', 'Código inválido — confira com o cliente.'), 'Carlos').texto,
    '#311 não foi recebida: Código inválido — confira com o cliente. Ela continua no débito de Carlos.',
  );
  assert.equal(A.linhaDoResultado(res(312, 'ja_paga', 'o pedido ficou pago. '), 'Carlos').texto, '#312: o pedido ficou pago. Nada a receber.');

  // O código na conferência (AE-7): com o código digitado, sai; sem ele, a senha de um GERENTE; o presidente, direto.
  assert.equal(A.fraseDoCodigo([], [], [], false), null, 'nenhuma em rota: sem o bloco do código');
  assert.deepEqual(A.fraseDoCodigo([n(309)], [n(309)], [], false), {
    titulo: 'A #309 está em rota e pede o código.',
    comCodigo: 'A #309 já tem o código digitado.',
    semCodigo: null,
  });
  assert.deepEqual(A.fraseDoCodigo([n(309)], [], [n(309)], false), {
    titulo: 'A #309 está em rota e pede o código.',
    comCodigo: null,
    semCodigo: 'Digite na comanda o código anotado na via ou use a senha de um gerente.',
  });
  assert.equal(A.fraseDoCodigo([n(309)], [], [n(309)], true).semCodigo, 'Você é o presidente: ela sai sem o código, e a auditoria registra.');
  assert.deepEqual(A.fraseDoCodigo([n(301), n(309)], [n(301)], [n(309)], false), {
    titulo: 'Em rota e pedem o código: 2.',
    comCodigo: 'A #301 já tem o código digitado.',
    semCodigo: 'A outra (#309) sai sem o código com a senha de um gerente, e a auditoria registra.',
  });
  assert.equal(
    A.fraseDoCodigo([n(301), n(309)], [n(301)], [n(309)], true).semCodigo,
    'Você é o presidente: a outra (#309) sai sem o código, e a auditoria registra como "concluiu sem o código".',
  );
  assert.deepEqual(A.fraseDoCodigo([n(301), n(305), n(309), n(311)], [n(301), n(305)], [n(309), n(311)], false), {
    titulo: 'Em rota e pedem o código: 4.',
    comCodigo: 'As #301 e #305 já têm o código digitado.',
    semCodigo: 'As outras (#309 e #311) saem sem o código com a senha de um gerente, e a auditoria registra cada uma.',
  });
  assert.equal(
    A.fraseDoCodigo([n(309), n(311)], [], [n(309), n(311)], false).semCodigo,
    'Saem sem o código com a senha de um gerente, e a auditoria registra cada uma. Se tiver o código anotado na via, volte e digite na comanda.',
  );
  assert.equal(
    A.fraseDoCodigo([n(309), n(311)], [], [n(309), n(311)], true).semCodigo,
    'Você é o presidente: elas saem sem o código, e a auditoria registra cada uma como "concluiu sem o código".',
  );
  for (const presidente of [false, true])
    for (const [emRotaC, comC, semC] of [
      [[n(309)], [], [n(309)]],
      [[n(301), n(309)], [n(301)], [n(309)]],
      [[n(309), n(311)], [], [n(309), n(311)]],
    ])
      assert.doesNotMatch(A.fraseDoCodigo(emRotaC, comC, semC, presidente).semCodigo, /supervis/i, 'AE-7: a senha da supervisão não vale');

  // O rodapé da gaveta.
  const oito = [301, 302, 303, 304, 305, 306, 307, 308].map(n);
  assert.equal(A.rodapeDoAcerto(0, oito, 'Carlos'), '0 de 8 marcadas · marque cada comanda ao conferir a via com Carlos');
  assert.equal(A.rodapeDoAcerto(8, [], 'Carlos'), '8 de 8 marcadas · o que tiver diferença, desmarque ou "Conferir esta"');
  assert.equal(A.rodapeDoAcerto(7, [n(309)], 'Carlos'), '7 de 8 marcadas · a #309 fica no débito');
  assert.equal(A.rodapeDoAcerto(6, [n(309), n(311)], 'Carlos'), '6 de 8 marcadas · #309 e #311 ficam no débito');
  assert.equal(A.rodapeDoAcerto(4, oito.slice(0, 4), 'Carlos'), '4 de 8 marcadas · 4 ficam no débito');
  assert.equal(A.rodapeDoAcerto(1, [], 'Carlos'), '1 de 1 marcada · o que tiver diferença, desmarque ou "Conferir esta"');

  // O aviso do "Fechar turno" (AE-11): o que ainda está na rua, por entregador — a contagem continua cega.
  const resumo = (entregadores, semEntregador, total, incompleto = false) => ({ entregadores, semEntregador, total, incompleto });
  const aviso = A.avisoDoFecharTurno(
    resumo(
      [
        { id: 'e1', nome: 'Carlos', comandas: 8, apresentar: 516.9, vendas: 445.4, troco: 71.5, aConferir: 0 },
        { id: 'e2', nome: 'Jonas', comandas: 2, apresentar: 87, vendas: 87, troco: 0, aConferir: 0 },
      ],
      { comandas: 0, apresentar: 0 },
      { comandas: 10, apresentar: 603.9, vendas: 532.4, troco: 71.5 },
    ),
  );
  assert.deepEqual(aviso, {
    titulo: 'Ainda estão com os entregadores 10 comandas.',
    texto:
      'Carlos: 8 · R$ 516,90. Jonas: 2 · R$ 87,00. Inclui R$ 71,50 de troco que a loja deu para levar. ' +
      'Receba antes de fechar; senão, o dinheiro entra no próximo turno.',
  });
  assert.doesNotMatch(`${aviso.titulo} ${aviso.texto}`, /gaveta|esperad|deve haver/i, 'AE-11: o aviso não diz o esperado na gaveta');
  assert.deepEqual(
    A.avisoDoFecharTurno(resumo([], { comandas: 1, apresentar: 40 }, { comandas: 1, apresentar: 40, vendas: 40, troco: 0 }, true)),
    {
      titulo: 'Ainda está com os entregadores 1 comanda.',
      texto:
        'Sem entregador marcado: 1 · R$ 40,00. Receba antes de fechar; senão, o dinheiro entra no próximo turno. ' +
        'Pode haver mais: a lista passou do que a tela lê de uma vez.',
    },
  );
  assert.equal(A.avisoDoFecharTurno(resumo([], { comandas: 0, apresentar: 0 }, { comandas: 0, apresentar: 0, vendas: 0, troco: 0 })), null);
  assert.equal(A.saidaSemNinguem({ despachadoEm: '2026-12-07T22:31:00Z' }), 'saiu 19:31 sem ninguém marcado');
  assert.equal(A.saidaSemNinguem({ despachadoEm: null }), 'saiu sem ninguém marcado');

  // A linha do relatório (AE-15).
  const pp = (grupo, rotulo, valor, extra = {}) => ({ grupo, rotulo, valor, trocoPara: null, bandeira: null, ...extra });
  const pagamento = (partes, detalheOnline = null) => A.pagamentoNaLinha({ partes, detalheOnline });
  assert.equal(pagamento([pp('dinheiro', 'Dinheiro', 52.9, { trocoPara: 60 })]), '💵 Dinheiro · troco para R$ 60,00');
  assert.equal(pagamento([pp('dinheiro', 'Dinheiro', 52.9)]), '💵 Dinheiro');
  assert.equal(pagamento([pp('online', 'Pago online', 40)], 'Pix no cardápio'), '🧾 Pago online · Pix no cardápio');
  assert.equal(pagamento([pp('credito', 'Crédito', 74, { bandeira: 'Visa' })]), '💳 Crédito · Visa');
  assert.equal(pagamento([pp('outro', 'A combinar', 20)]), 'A combinar');
  assert.equal(
    pagamento([pp('dinheiro', 'Dinheiro', 30, { trocoPara: 50 }), pp('credito', 'Crédito', 58.5)]),
    'Dividido: 💵 R$ 30,00 em dinheiro (troco para R$ 50,00) + 💳 R$ 58,50 no crédito',
  );
  assert.equal(
    pagamento([pp('online', 'Pago online', 20), pp('pix', 'Pix na maquininha', 15), pp('vale', 'Vale', 10), pp('outro', 'A combinar', 5)]),
    'Dividido: 🧾 R$ 20,00 pago online + ⚡ R$ 15,00 no Pix na maquininha + 🎫 R$ 10,00 no vale + R$ 5,00 a combinar',
  );
  assert.equal(pagamento([]), '—');
  // O que saiu de graça não tem forma nenhuma, com e sem os valores (25/12/2026).
  for (const comValores of [true, false])
    assert.equal(A.pagamentoNaLinha({ partes: [], detalheOnline: null, semCusto: true }, comValores), 'Sem custo');
  // Sem "Ver valores em R$" (V48 c — a régua do relatório de entregas, ERR-1616): as formas, nenhum valor; e o valor que vem NULO
  // do servidor nunca vira "R$ 0,00" (o `brl` de nulo dá zero).
  const semValores = (partes, detalheOnline = null) => A.pagamentoNaLinha({ partes, detalheOnline }, false);
  assert.equal(semValores([pp('dinheiro', 'Dinheiro', 52.9, { trocoPara: 60 })]), '💵 Dinheiro');
  assert.equal(semValores([pp('credito', 'Crédito', 74, { bandeira: 'Visa' })]), '💳 Crédito · Visa');
  assert.equal(semValores([pp('online', 'Pago online', 40)], 'Pix no cardápio'), '🧾 Pago online · Pix no cardápio');
  assert.equal(
    semValores([pp('dinheiro', 'Dinheiro', 30, { trocoPara: 50 }), pp('credito', 'Crédito', 58.5)]),
    'Dividido: 💵 em dinheiro + 💳 no crédito',
  );
  assert.equal(pagamento([pp('dinheiro', 'Dinheiro', null), pp('credito', 'Crédito', null)]), 'Dividido: 💵 em dinheiro + 💳 no crédito');
  assert.equal(pagamento([pp('dinheiro', 'Dinheiro', null)]), '💵 Dinheiro');
  assert.equal(pagamento([pp('outro', 'A combinar', null), pp('pix', 'Pix na maquininha', null)]), 'Dividido: a combinar + ⚡ no Pix na maquininha');

  const ent = (extra) => ({ entregaDoCanal: null, semEntregador: false, entregadorNome: null, entregadorId: null, ...extra });
  assert.deepEqual(A.entregadorNaLinha(ent({ entregaDoCanal: 'iFood' })), { texto: 'Entregador do iFood', alerta: false });
  assert.deepEqual(A.entregadorNaLinha(ent({ entregaDoCanal: '99' })), { texto: 'Entregador da 99', alerta: false });
  assert.deepEqual(A.entregadorNaLinha(ent({ semEntregador: true })), { texto: 'sem entregador', alerta: true });
  assert.deepEqual(A.entregadorNaLinha(ent({ entregadorId: 'e1', entregadorNome: 'Carlos' })), { texto: 'Carlos', alerta: false });
  assert.deepEqual(A.entregadorNaLinha(ent({ entregadorId: 'e1' })), { texto: 'Entregador', alerta: false });
  assert.deepEqual(A.entregadorNaLinha(ent({})), { texto: '—', alerta: false });
  assert.equal(A.origemNaLinha({ bairro: 'Vila Nova', canal: 'ifood', entregaDoCanal: null }), 'Vila Nova · iFood (entrega da loja)');
  assert.equal(A.origemNaLinha({ bairro: 'Centro', canal: 'ifood', entregaDoCanal: 'iFood' }), 'Centro · iFood');
  assert.equal(A.origemNaLinha({ bairro: 'Centro', canal: '99food', entregaDoCanal: null }), 'Centro · 99 (entrega da loja)');
  assert.equal(A.origemNaLinha({ bairro: null, canal: 'cardapio', entregaDoCanal: null }), '');

  const sit = (extra) => ({
    situacao: 'na_loja',
    status: 'confirmado',
    pago: false,
    recebidoEm: null,
    finalizaSozinhoEm: null,
    finalizouSozinho: false,
    ...extra,
  });
  const SITUACOES_DE_TESTE = [
    [sit({ status: 'pronto' }), { texto: 'Na loja · pronto', tom: 'neutro' }],
    [sit({ status: 'novo' }), { texto: 'Na loja · em análise', tom: 'neutro' }],
    [sit({ status: 'agendado' }), { texto: 'Na loja', tom: 'neutro' }],
    [sit({ situacao: 'em_rota', status: 'despachado' }), { texto: 'Em rota', tom: 'aviso' }],
    [
      sit({ situacao: 'entregue', status: 'entregue', pago: true, finalizaSozinhoEm: '2026-12-08T01:14:00Z' }),
      { texto: 'Entregue · finaliza sozinho às 22:14', tom: 'info' },
    ],
    // O que saiu de graça também finaliza sozinho, sem ser "pago": quem diz é a hora que o servidor manda.
    [
      sit({ situacao: 'entregue', status: 'entregue', finalizaSozinhoEm: '2026-12-08T01:14:00Z' }),
      { texto: 'Entregue · finaliza sozinho às 22:14', tom: 'info' },
    ],
    [sit({ situacao: 'entregue', status: 'entregue' }), { texto: 'Entregue · a conferir', tom: 'aviso' }],
    [sit({ situacao: 'finalizado', status: 'concluido', recebidoEm: '2026-12-08T00:10:00Z' }), { texto: 'Finalizado · recebido 21:10', tom: 'ok' }],
    [
      sit({ situacao: 'finalizado', status: 'concluido', finalizouSozinho: true }),
      { texto: 'Finalizado sozinho · 30 min depois de entregue', tom: 'ok' },
    ],
    [sit({ situacao: 'finalizado', status: 'concluido' }), { texto: 'Finalizado', tom: 'ok' }],
    [sit({ situacao: 'cancelado', status: 'cancelado' }), { texto: 'Cancelado', tom: 'critico' }],
  ];
  // O tom é um dos tons do `Selo` das listas (o nome errado pinta o selo de neutro, calado).
  const lista = ler('components', 'ui', 'lista.tsx');
  const blocoTom = /const TOM = \{([\s\S]*?)\n\} as const;/.exec(lista);
  assert.ok(blocoTom, 'lista.tsx: não achei os tons do Selo (const TOM)');
  const tonsDoSelo = [...blocoTom[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
  for (const [p, esperado] of SITUACOES_DE_TESTE) {
    assert.deepEqual(A.situacaoNaLinha(p), esperado);
    assert.ok(tonsDoSelo.includes(esperado.tom), `o tom "${esperado.tom}" não é um tom do Selo (${tonsDoSelo.join(', ')})`);
  }
  assert.equal(A.podeReimprimir({ status: 'novo', situacao: 'na_loja' }), false, 'o pedido ainda não aceito não tem via');
  assert.equal(A.podeReimprimir({ status: 'confirmado', situacao: 'na_loja' }), true);
  assert.equal(A.podeReimprimir({ status: 'concluido', situacao: 'finalizado' }), true);
  assert.equal(A.podeReimprimir({ status: 'cancelado', situacao: 'cancelado' }), false);
  assert.equal(A.horaDoPedido({ criadoEm: '2026-12-08T00:52:00Z' }), '21:52');
  assert.equal(A.formaComIcone('dinheiro', 'Dinheiro'), '💵 Dinheiro');
  assert.equal(A.formaComIcone('outro', 'A combinar'), 'A combinar');

  // O período: o dia é o da loja, não o de UTC (V46) — 23:30 de 06/12 na loja é 02:30 de 07/12 em UTC.
  const HOJE = '2026-12-07';
  const turno3 = { id: 't3', numero: 3, abertaEm: '2026-12-07T21:02:00Z', fechadaEm: null, abertaPor: 'Ana' };
  const turno2 = { id: 't2', numero: 2, abertaEm: '2026-12-07T14:04:00Z', fechadaEm: '2026-12-07T20:56:00Z', abertaPor: null };
  const deOntem = { id: 't1', numero: 3, abertaEm: '2026-12-06T21:00:00Z', fechadaEm: '2026-12-07T02:48:00Z', abertaPor: null };
  const deMadrugada = { id: 't4', numero: 4, abertaEm: '2026-12-07T02:30:00Z', fechadaEm: null, abertaPor: null };
  assert.equal(A.opcaoDoTurno(turno3, HOJE), 'Turno 03 · hoje, aberto às 18:02 (agora)');
  assert.equal(A.opcaoDoTurno(turno2, HOJE), 'Turno 02 · hoje, 11:04 às 17:56');
  assert.equal(A.opcaoDoTurno(deOntem, HOJE), 'Turno 03 · 06/12, 18:00 às 23:48');
  assert.equal(A.opcaoDoTurno(deMadrugada, HOJE), 'Turno 04 · 06/12, aberto às 23:30 (agora)');
  assert.equal(A.opcaoDoTurno({ ...turno3, numero: null }, HOJE), 'Turno · hoje, aberto às 18:02 (agora)');
  const per = (extra) => ({ tipo: 'hoje', dia: HOJE, inicio: null, fim: null, turno: null, ...extra });
  assert.equal(A.linhaDoPeriodo(per({}), HOJE), 'Hoje, segunda-feira 07/12 · os pedidos de entrega feitos desde 00:00');
  assert.equal(A.linhaDoPeriodo(per({ tipo: 'dia', dia: '2026-12-06' }), HOJE), 'Domingo, 06/12 · os pedidos de entrega do dia inteiro');
  assert.equal(A.linhaDoPeriodo(per({ tipo: 'dia' }), HOJE), 'Hoje, 07/12 · os pedidos de entrega do dia inteiro');
  assert.equal(
    A.linhaDoPeriodo(per({ tipo: 'turno', turno: turno3 }), HOJE),
    'Turno 03 do caixa de entregas · aberto às 18:02 por Ana · os pedidos feitos de 18:02 até agora',
  );
  assert.equal(
    A.linhaDoPeriodo(per({ tipo: 'turno', turno: turno2 }), HOJE),
    'Turno 02 do caixa de entregas · aberto às 11:04 · os pedidos feitos de 11:04 às 17:56',
  );
  assert.equal(A.linhaDoPeriodo(per({ tipo: 'turno' }), HOJE), 'Turno do caixa de entregas');

  // A consulta como a porta aceita: só os campos com valor; o dia só com "outro dia" e o turno só com "turno".
  assert.deepEqual(A.camposDaConsulta({ periodo: 'hoje' }), { periodo: 'hoje' });
  assert.deepEqual(A.camposDaConsulta({ periodo: 'hoje', dia: '2026-12-06', turnoId: 't3' }), { periodo: 'hoje' }, 'a porta recusa o dia e o turno fora do período deles');
  assert.deepEqual(A.camposDaConsulta({ periodo: 'dia', dia: '2026-12-06', turnoId: 't3' }), { periodo: 'dia', dia: '2026-12-06' });
  assert.deepEqual(A.camposDaConsulta({ periodo: 'turno', dia: '2026-12-06', turnoId: 't3' }), { periodo: 'turno', turnoId: 't3' });
  assert.deepEqual(A.camposDaConsulta({ periodo: 'turno' }), { periodo: 'turno' }, 'turno sem escolher = o aberto (ou o último), pelo servidor');
  assert.deepEqual(
    A.camposDaConsulta({ periodo: 'hoje', forma: 'dinheiro', entregador: 'sem', busca: '  Centro  ', situacao: 'em_rota' }),
    { periodo: 'hoje', forma: 'dinheiro', entregador: 'sem', busca: 'Centro', situacao: 'em_rota' },
  );
  assert.deepEqual(
    A.camposDaConsulta({ periodo: 'hoje', forma: null, entregador: '', busca: '   ', situacao: null }),
    { periodo: 'hoje' },
    'o vazio não vai (a porta recusa o que não espera)',
  );
  assert.equal(A.camposDaConsulta({ periodo: 'hoje', busca: 'x'.repeat(100) }).busca.length, 80);

  // ── 2) a mesma conta nos dois lados (V74) ─────────────────────────────────────────────────────────────────────────────
  let servidor = null;
  try {
    servidor = {
      acerto: await doServidor(
        ['modules', 'delivery', 'acerto-entregador.ts'],
        ['ORDEM_DOS_GRUPOS', 'ROTULO_DO_GRUPO', 'cent', 'reais', 'somarComandas'],
        'acerto-servidor.mjs',
      ),
      modo: await doServidor(['modules', 'entregador', 'modo-entrega.ts'], ['CANAIS_COM_CODIGO', 'ehCanalComCodigo', 'rawObj', 'modoEntrega'], 'modo.mjs'),
      relatorio: await doServidor(
        ['modules', 'delivery', 'relatorio-pedidos.ts'],
        ['ORDEM_DO_RELATORIO', 'ROTULO_DO_RELATORIO', 'SITUACOES_DO_RELATORIO'],
        'relatorio.mjs',
      ),
      porta: await doServidor(
        ['modules', 'delivery', 'acerto-entregador.porta.ts'],
        ['LIMITE_PADRAO_DA_LISTA', 'LIMITE_MAXIMO_DA_LISTA', 'CAMPOS_DA_CONSULTA'],
        'porta.mjs',
      ),
      portaTexto: readFileSync(join(backend, 'modules', 'delivery', 'acerto-entregador.porta.ts'), 'utf8'),
    };
  } catch (e) {
    // Imagem só do frontend (Docker): o servidor não está aqui. A regra da tela é conferida do mesmo jeito. No CI o repositório
    // vem inteiro: ali a falta do arquivo é erro (a comparação não pode sumir calada).
    if (e?.code !== 'ENOENT' || process.env.CI) throw e;
    console.log('  · servidor fora desta pasta: confere só a regra da tela');
  }

  // Os casos da soma (todos os grupos, as bandeiras, o empate, os centavos que o float erra).
  const cmd = (pedidoId, partes) => ({
    pedidoId,
    partes,
    aReceber: partes.reduce((s, x) => s + Math.round(x.valor * 100), 0) / 100,
    troco: partes.reduce((s, x) => s + Math.round(x.troco * 100), 0) / 100,
  });
  const CASOS = {
    'dinheiro com troco': [cmd('a', [dinC(55, 45, 100)])],
    'dinheiro sem troco': [cmd('b', [dinC(32.9)])],
    dividido: [cmd('c', [dinC(30, 20, 50), pc('credito', 'Crédito', 58.5, { bandeira: 'Visa' })])],
    'bandeiras somadas e em ordem': [
      cmd('d', [pc('credito', 'Crédito', 74, { bandeira: 'Visa' })]),
      cmd('e', [pc('credito', 'Crédito', 40.1, { bandeira: 'Mastercard' })]),
      cmd('f', [pc('credito', 'Crédito', 33.9, { bandeira: 'Visa' })]),
      cmd('g', [pc('credito', 'Crédito', 25, { bandeira: 'Elo' }), pc('credito', 'Crédito', 25, { bandeira: 'Amex' })]),
    ],
    'os vales': [
      cmd('h', [pc('vr', 'Vale-refeição', 41.9, { bandeira: 'Alelo' })]),
      cmd('i', [pc('va', 'Vale-alimentação', 18.4, { bandeira: 'Ticket' })]),
    ],
    'Pix, cartão, débito e a combinar': [
      cmd('j', [pc('pix', 'Pix na maquininha', 36)]),
      cmd('k', [pc('cartao', 'Cartão', 15.15)]),
      cmd('l', [pc('outro', 'A combinar', 20)]),
      cmd('m', [pc('debito', 'Débito', 22.35, { bandeira: 'Elo' })]),
    ],
    'centavos que o float erra': [
      [0.1, 0],
      [0.2, 0],
      [0.7, 0.3],
      [19.99, 0.01],
      [19.99, 0.01],
      [19.99, 0.01],
      [0.07, 0],
    ].map(([v, t], i) => cmd(`n${i}`, [dinC(v, t, t ? v + t : null)])),
    nada: [],
  };
  CASOS['todas juntas'] = Object.values(CASOS).flat();
  assert.deepEqual(A.somarComandas([...CASOS['dinheiro com troco'], ...CASOS.dividido]), {
    formas: [
      { grupo: 'dinheiro', rotulo: 'Dinheiro', comandas: 2, vendas: 85, troco: 65, apresentar: 150, bandeiras: [] },
      { grupo: 'credito', rotulo: 'Crédito', comandas: 1, vendas: 58.5, troco: 0, apresentar: 58.5, bandeiras: [{ bandeira: 'Visa', apresentar: 58.5 }] },
    ],
    total: { comandas: 2, vendas: 143.5, troco: 65, apresentar: 208.5 },
  });
  assert.deepEqual(A.somarComandas(CASOS['bandeiras somadas e em ordem']).formas[0].bandeiras, [
    { bandeira: 'Visa', apresentar: 107.9 },
    { bandeira: 'Mastercard', apresentar: 40.1 },
    { bandeira: 'Amex', apresentar: 25 },
    { bandeira: 'Elo', apresentar: 25 },
  ]);
  assert.equal(A.somarComandas(CASOS['bandeiras somadas e em ordem']).formas[0].comandas, 4, 'a comanda conta uma vez na forma');
  assert.deepEqual(A.somarComandas(CASOS['centavos que o float erra']).total, { comandas: 7, vendas: 61.04, troco: 0.33, apresentar: 61.37 });
  assert.deepEqual(A.somarComandas([]), { formas: [], total: { comandas: 0, vendas: 0, troco: 0, apresentar: 0 } });

  const PEDIDOS = [
    { canal: 'cardapio', tipo: 'delivery' },
    { canal: 'ifood', tipo: 'delivery', raw: { delivery: { deliveredBy: 'IFOOD' } } },
    { canal: 'ifood', tipo: 'delivery', raw: { delivery: { deliveredBy: 'MERCHANT' } } },
    { canal: 'ifood', tipo: 'delivery', raw: JSON.stringify({ delivery: { deliveredBy: 'ifood' } }) },
    { canal: 'ifood', tipo: 'delivery', raw: '{quebrado' },
    { canal: 'ifood', tipo: 'retirada', raw: { delivery: { deliveredBy: 'IFOOD' } } },
    { canal: '99food', tipo: 'delivery', raw: { delivery_type: 1 } },
    { canal: '99food', tipo: 'delivery', raw: { delivery_type: '1' } },
    { canal: '99food', tipo: 'delivery', raw: { delivery_type: 2 } },
    { canal: '99food', tipo: 'delivery', raw: { delivery_type: 0 } },
    { canal: '99food', tipo: 'delivery', raw: { delivery_type: 1, fulfillment_mode: 1 } },
    { canal: '99food', tipo: 'delivery', raw: {} },
    { canal: '99food', tipo: 'delivery', raw: null },
  ];
  assert.equal(A.entregaDaPlataforma({ logistica: { modo: 'logistica_canal' } }), true, 'o modo que o servidor manda vence');

  if (servidor) {
    for (const [nome, comandas] of Object.entries(CASOS))
      assert.deepEqual(A.somarComandas(comandas), servidor.acerto.somarComandas(comandas), `somarComandas — ${nome}: a tela e o servidor somam diferente`);
    for (const p of PEDIDOS)
      assert.equal(
        A.entregaDaPlataforma(p),
        servidor.modo.modoEntrega(p) === 'logistica_canal',
        `entregaDaPlataforma × modoEntrega do servidor: ${JSON.stringify(p)}`,
      );

    // ── 3) a consulta do relatório contra a porta (V158) ────────────────────────────────────────────────────────────────
    const { relatorio, porta, portaTexto } = servidor;
    assert.deepEqual(
      A.FORMAS_DO_FILTRO.map((f) => f.grupo),
      relatorio.ORDEM_DO_RELATORIO,
      'as formas do filtro: as do servidor, na ordem da soma',
    );
    for (const f of A.FORMAS_DO_FILTRO) assert.equal(f.rotulo, relatorio.ROTULO_DO_RELATORIO[f.grupo], `o rótulo da forma ${f.grupo}`);
    assert.deepEqual(
      A.SITUACOES.filter((s) => s.valor !== 'todos').map((s) => s.valor),
      relatorio.SITUACOES_DO_RELATORIO,
      'as situações da tela: as do servidor',
    );
    const enviados = new Set([
      ...Object.keys(A.camposDaConsulta({ periodo: 'dia', dia: '2026-12-06', forma: 'pix', entregador: 'canal', busca: 'a', situacao: 'cancelado' })),
      ...Object.keys(A.camposDaConsulta({ periodo: 'turno', turnoId: 't3' })),
    ]);
    for (const k of enviados) assert.ok(porta.CAMPOS_DA_CONSULTA.includes(k), `a porta não aceita o campo "${k}" que a tela manda`);
    const tetoDaBusca = /busca\.length > (\d+)/.exec(portaTexto);
    assert.ok(tetoDaBusca, 'porta: não achei o teto da busca');
    assert.equal(A.camposDaConsulta({ periodo: 'hoje', busca: 'y'.repeat(200) }).busca.length, Number(tetoDaBusca[1]), 'a busca: o teto da porta');

    const pedidosTsx = ler('components', 'delivery', 'relatorio-pedidos.tsx');
    assert.equal(Number(/const PAGINA = (\d+);/.exec(pedidosTsx)?.[1]), porta.LIMITE_PADRAO_DA_LISTA, 'a página da lista: a da porta');
    assert.equal(Number(/const LIMITE_MAXIMO = (\d+);/.exec(pedidosTsx)?.[1]), porta.LIMITE_MAXIMO_DA_LISTA, 'o máximo da lista: o da porta');
  }

  // A tela manda a consulta pela mesma função (a lista com a página; a impressão sem ela) e a mesma loja nas duas: a em uso, ou
  // o total das lojas com "Somar todas as lojas" (`daRede`, V48).
  const api = ler('lib', 'api.ts');
  assert.match(
    api,
    /relatorioPedidosDelivery: \(q: ConsultaDoRelatorio, limite: number, todas\?: boolean\) =>\s*req\(\s*`\/delivery\/relatorio\/pedidos\?\$\{new URLSearchParams\(\{ \.\.\.camposDaConsulta\(q\), limite: String\(limite\) \}\)\.toString\(\)\}`,\s*daRede\(todas\),\s*\)/,
    'api: a lista não monta a consulta por camposDaConsulta (ou não leva a loja)',
  );
  assert.match(
    api,
    /relatorioPedidosImprimir: \(q: ConsultaDoRelatorio, todas\?: boolean\) =>\s*req\('\/delivery\/relatorio\/pedidos\/imprimir', \{ method: 'POST', body: JSON\.stringify\(camposDaConsulta\(q\)\), \.\.\.daRede\(todas\) \}\)/,
    'api: a impressão da lista não manda os mesmos campos (sem o limite) e a mesma loja',
  );

  // ── 4) as telas ───────────────────────────────────────────────────────────────────────────────────────────────────────
  // O caminho de menu que cada texto da frente cita existe no menu (V65, ERR-269).
  const shell = ler('components', 'app-shell', 'shell.tsx');
  const grupoDoMenu = (rotulo) => {
    const m = new RegExp(`label: '${rotulo}', icon: \\w+,\\s*children: \\[`).exec(shell);
    assert.ok(m, `menu: falta o grupo "${rotulo}"`);
    const fim = shell.indexOf('\n    ],', m.index);
    assert.ok(fim > m.index, `menu: não achei o fim do grupo "${rotulo}"`);
    return shell.slice(m.index, fim);
  };
  const CAMINHOS = {
    'Delivery › Relatórios de entrega': () =>
      assert.match(grupoDoMenu('Delivery'), /\{ href: '\/delivery\/relatorios', label: 'Relatórios de entrega'/),
    'Configurações › Impressoras e cupons': () => assert.match(grupoDoMenu('Configurações'), /\{ href: '\/impressao', label: 'Impressoras e cupons'/),
    'Cadastros › Colaboradores': () => {
      assert.match(shell, /\{ href: '\/cadastros', label: 'Cadastros'/);
      assert.match(ler('components', 'cadastros', 'build-secoes.ts'), /titulo: 'Colaboradores'/);
    },
  };
  for (const [caminho, conferir] of Object.entries(CAMINHOS)) {
    try {
      conferir();
    } catch (e) {
      e.message = `menu: o caminho "${caminho}" não existe — ${e.message}`;
      throw e;
    }
  }
  const DA_FRENTE = [
    ['lib', 'acerto-entregador.ts'],
    ['components', 'delivery', 'acerto-gaveta.tsx'],
    ['components', 'delivery', 'acerto-passar-dialogo.tsx'],
    ['components', 'delivery', 'acerto-receber-dialogo.tsx'],
    ['components', 'delivery', 'acerto-resultado-dialogo.tsx'],
    ['components', 'delivery', 'quem-leva-dialogo.tsx'],
    ['components', 'delivery', 'relatorio-pedido-gaveta.tsx'],
    ['components', 'delivery', 'relatorio-pedidos.tsx'],
    ['components', 'delivery', 'relatorio-por-entregador.tsx'],
    ['app', 'delivery', 'relatorios', 'page.tsx'],
  ];
  for (const arq of DA_FRENTE)
    ler(...arq)
      .split('\n')
      .forEach((linha, i) => {
        const t = linha.trim();
        if (!t.includes('›') || /^(\/\/|\*|\/\*|\{\/\*)/.test(t)) return;
        let resto = t;
        for (const c of Object.keys(CAMINHOS)) resto = resto.split(c).join('');
        assert.ok(!resto.includes('›'), `${arq.join('/')}:${i + 1}: caminho de menu sem conferência (V65) — ${t}`);
      });
  const painel = ler('app', 'delivery', 'page.tsx');
  assert.match(painel, /Confira em Delivery › Relatórios de entrega\./, 'painel: o pedido fora do Painel não aponta os Relatórios de entrega');
  // O "Despachar": o pedido que o entregador já pegou pelo QR sai sem o diálogo, e só o fim do diálogo o fecha (AE-8).
  assert.match(painel, /const reservados = daLoja\.filter\(\(p\) => jaTemQuemLeva\(p\)\);/, 'painel: o pedido reservado pelo QR abre o "Quem leva?"');
  assert.match(painel, /setQuemLeva\(semQuemLeva\);/, 'painel: o "Quem leva?" não leva só os pedidos sem quem leva');
  const corpoDoDepois = painel.slice(painel.indexOf('function depoisDoDespacho('), painel.indexOf('function retornar('));
  assert.ok(
    corpoDoDepois.length > 0 && !corpoDoDepois.includes('setQuemLeva('),
    'painel: a resposta de um despacho "sem perguntar" fecha o "Quem leva?" aberto para outro grupo',
  );

  // A gaveta do acerto: a comanda desmarcada com outras marcadas diz que fica no débito (P:651); a que nunca foi marcada segue
  // com o "Apresentar …" (as comandas abrem sem marca, AE-5), e o "Desmarcar todas" recomeça.
  const gaveta = ler('components', 'delivery', 'acerto-gaveta.tsx');
  assert.match(
    gaveta,
    /const desmarcada = !c\.aConferir && !marcada && parcial && jaMarcadas\.has\(c\.pedidoId\);/,
    'gaveta: a linha desmarcada não segue a regra (marcada antes, com outras marcadas)',
  );
  assert.match(gaveta, /\?\s*fraseDaDesmarcada\(c, nome\)\s*:\s*apresentarDaComanda\(c\)/, 'gaveta: a desmarcada não diz que fica no débito');
  const corpoDoDesmarcar = gaveta.slice(gaveta.indexOf('const desmarcarTodas = () => {'), gaveta.indexOf('async function eDeste('));
  assert.ok(
    corpoDoDesmarcar.includes('setMarcadas(new Map());') && corpoDoDesmarcar.includes('setJaMarcadas(new Set());'),
    'gaveta: o "Desmarcar todas" não recomeça a conferência',
  );

  // O relatório: as duas partes — os pedidos do dia e do turno (AE-15) e as entregas por entregador.
  const pagina = ler('app', 'delivery', 'relatorios', 'page.tsx');
  assert.match(pagina, /\{ key: 'pedidos', label: 'Pedidos' \}/, 'relatório: falta a parte Pedidos');
  assert.match(pagina, /\{ key: 'entregador', label: 'Por entregador' \}/, 'relatório: falta a parte Por entregador');
  assert.match(pagina, /rotulo="Partes do relatório"/);
  assert.match(pagina, /parte === 'pedidos' \? <RelatorioPedidos \/> : <RelatorioPorEntregador \/>/);

  const pedidos = ler('components', 'delivery', 'relatorio-pedidos.tsx');
  assert.match(pedidos, /useRef\(soAMaisNova\(\)\)\.current/, 'relatório: a lista não fica com a leitura mais nova (V64)');
  assert.match(pedidos, /setHoje\(hojeNaLoja\(\)\)/, 'relatório: o "hoje" não é o da loja (V46)');
  assert.match(pedidos, /api\.relatorioPedidosDelivery\(/);
  assert.match(pedidos, /api\.relatorioPedidosImprimir\(/, 'relatório: falta o "Imprimir a lista"');
  assert.match(pedidos, /api\.reimprimirDelivery\(p\.pedidoId\)/, 'relatório: o "Reimprimir" não é o do Painel');
  assert.match(pedidos, /Tentar de novo/, 'relatório: a leitura que falha não oferece "Tentar de novo" (V37)');
  assert.match(pedidos, /n: dados\.contagem\.todos/, 'relatório: a contagem das situações não é a do servidor');
  assert.match(pedidos, /aria-pressed=\{periodo === p\.valor\}/, 'relatório: o período sem aria-pressed');
  assert.match(pedidos, /<ListaDados<PedidoDoRelatorio>/, 'relatório: a lista não decide tabela × cartões pelo espaço (V45)');
  // A régua dos relatórios (V48): a loja em uso escrita junto do período, "Somar todas as lojas" (só o presidente com mais de uma)
  // e a mesma loja na lista e na impressão; os valores em R$ só com "Ver valores em R$" — a permissão E o servidor dizendo que
  // mandou (V48 c, ERR-1616): sem ela, a contagem por forma, sem a coluna Total, sem o valor do "em aberto" e da gaveta.
  assert.match(pedidos, /const loja = useEscopoDeLoja\(\);/, 'relatório: sem o escopo de loja dos relatórios');
  assert.match(pedidos, /api\.relatorioPedidosDelivery\(q, lim, loja\.total\)/, 'relatório: a lista não leva a loja ("Somar todas as lojas")');
  assert.match(pedidos, /api\.relatorioPedidosImprimir\(consulta, loja\.total\)/, 'relatório: a impressão não leva a mesma loja da tela');
  assert.match(pedidos, /const chave = JSON\.stringify\(\{ \.\.\.consulta, todas: loja\.total \}\);/, 'relatório: trocar a loja não relê');
  assert.match(pedidos, /\{linhaDoPeriodo\(dados\.periodo, hoje\)\} · \{loja\.texto\}/, 'relatório: a tela não escreve de qual loja são os números (V48)');
  assert.match(pedidos, /\{loja\.opcao && \(/, 'relatório: falta o "Somar todas as lojas"');
  assert.match(pedidos, /setVerFin\(podeVerFinanceiro\(\)\);/, 'relatório: a permissão "Ver valores em R$" não é lida');
  assert.match(pedidos, /const veValores = verFin && dados\?\.verFinanceiro !== false;/, 'relatório: os valores sem a régua da permissão E do servidor');
  assert.match(pedidos, /\.\.\.\(veValores\s*\?\s*\[\s*\{\s*titulo: 'Total',/, 'relatório: a coluna Total aparece sem "Ver valores em R$"');
  assert.match(pedidos, /pagamentoNaLinha\(p, veValores\)/, 'relatório: o pagamento na linha mostra valores sem a permissão');
  assert.match(pedidos, /comValores=\{veValores\}/, 'relatório: a gaveta do pedido sem a régua dos valores');
  assert.match(pedidos, /\{veValores && f\.valor != null \? brl\(f\.valor\) : nPedidos\(f\.pedidos\)\}/, 'relatório: a soma por forma sem a régua');
  assert.match(pedidos, /\{veValores && dados\.soma\.total\.valor != null \? \(/, 'relatório: o total da soma sem a régua');
  assert.match(pedidos, /\{veValores && dados\.emAberto\.apresentar != null && ` · \$\{brl\(dados\.emAberto\.apresentar\)\}`\}/, 'relatório: o "em aberto" sem a régua');
  // Cada `brl(` da aba fica dentro da régua: contados os que existem, todos conferidos acima (um novo pede a conferência dele).
  assert.equal((pedidos.match(/brl\(/g) ?? []).length, 4, 'relatório: um valor em R$ novo na aba — ponha-o na régua do "Ver valores em R$" e confira aqui');
  const gavetaDoPedido = ler('components', 'delivery', 'relatorio-pedido-gaveta.tsx');
  assert.match(gavetaDoPedido, /pagamentoNaLinha\(p, comValores\)/, 'gaveta do pedido: o pagamento com valores sem a permissão');
  assert.match(gavetaDoPedido, /\{comValores && p\.total != null && \(/, 'gaveta do pedido: o Total sem a permissão');
  assert.match(gavetaDoPedido, /comValores && it\.precoUnitario != null \?/, 'gaveta do pedido: o preço dos itens sem a permissão');
  assert.equal((gavetaDoPedido.match(/brl\(/g) ?? []).length, 1, 'gaveta do pedido: um valor em R$ novo — ponha-o na régua e confira aqui');

  // A parte "Por entregador" é a da auditoria de Relatórios R1 (#1689), levada para o componente: a leitura pelo `useLeitura`
  // (só a mais nova vale, V64; carregando × erro × vazio, V37), o período pelo dia da loja (V46) e a loja do recorte (V48).
  // O comportamento é provado na tela de verdade por `check:relatorios-acesso` e `check:relatorios-leitura` (`tela-falsa.mjs`).
  const porEntregador = ler('components', 'delivery', 'relatorio-por-entregador.tsx');
  assert.match(
    porEntregador,
    /useLeitura<any>\(\(\) => api\.relatorioEntregas\(periodo\.inicio, periodo\.fim, loja\.total\), chave, acesso\.pode, versao\)/,
    'por entregador: a leitura do recorte pelo useLeitura (V64, V37)',
  );
  assert.match(porEntregador, /atalhoDePeriodoNaLoja\(preset, agora\)/, 'por entregador: o "hoje" da loja (V46)');
  assert.match(porEntregador, /<ErroDeLeitura /, 'por entregador: o erro com "Tentar de novo" (V37)');
  const paginaDasPartes = ler('app', 'delivery', 'relatorios', 'page.tsx');
  assert.match(paginaDasPartes, /PERFIS_DE_ENTREGA\.includes\(getCategoria\(\) \?\? ''\)/, 'a página e a parte conferem os mesmos perfis');

  // O KDS de despacho: o "Entregue ao entregador" do pedido de entrega da loja pergunta quem leva e manda a escolha (AE-8).
  const kds = ler('app', 'kds', 'page.tsx');
  assert.match(
    kds,
    /api\.kdsDespachoAcao\(kdsSel, \{\s*comandaId: p\.comandaId,\s*acao,\s*\.\.\.revisao,\s*\.\.\.\(senha \? \{ forcar: true, senha \} : \{\}\),\s*\.\.\.\(quem \?\? \{\}\),/,
    'KDS de despacho: o "Entregue ao entregador" não manda quem leva (AE-8)',
  );
  assert.match(api, /kdsDespachoAcao: \([\s\S]*?entregadorId\?: string;\s*semEntregador\?: true;/, 'api: o despacho do KDS sem o quem leva');
  // A recusa "fulano leu o QR" (a reserva da fila no meio) fecha o "Quem leva?": a fila relida não pergunta mais.
  const kdsDespacho = ler('components', 'kds', 'kds-despacho.tsx');
  assert.match(kdsDespacho, /if \(r\.code === 'JA_TEM_QUEM_LEVA'\) setQuemLeva\(null\);/, 'KDS: a recusa "leu o QR" deixa o "Quem leva?" aberto');
  assert.match(kds, /code: typeof e\?\.code === 'string' \? e\.code : null/, 'KDS: o código da recusa não chega ao despacho');

  // O "Fechar turno" do caixa de entregas (AE-11): avisa o que está na rua, sem travar o fechamento nem mostrar o esperado.
  const caixa = ler('components', 'pdv', 'caixa-panel.tsx');
  assert.match(caixa, /import \{ avisoDoFecharTurno \} from '@\/lib\/acerto-entregador';/);
  assert.match(caixa, /api\.acertoResumo\(\)/, 'caixa: o aviso não lê o que está com os entregadores');
  assert.match(caixa, /origem === 'delivery' && naRua/, 'caixa: o aviso só no caixa de entregas');
  assert.match(caixa, /Não deu para conferir agora o que ainda está com os entregadores\./, 'caixa: a leitura que falha não avisa (V37)');
  assert.doesNotMatch(caixa, /disabled=\{[^}]*naRua/, 'caixa: o aviso não trava o "Fechar turno" (fechar assim mesmo continua)');

  console.log(
    'check:acerto-entregador OK — as frases do acerto, do "Quem leva?" e do relatório; a soma igual à do servidor; a consulta que a porta aceita; o menu e as telas.',
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
