// Confere as regras das telas do caixa que bate e do Pix transferido (protótipo `mockups/regem-caixa-que-bate.html`; ERR-2061,
// 27/12/2026): com que forma a janela de receber abre, a contagem da maquininha num total só, a conferência do Pix transferido e a
// lista do dono — e que as telas usam essas peças, e não uma cópia. Uso: npm run check:caixa-que-bate
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-caixa-'));
async function carregar(nome) {
  const js = ts.transpileModule(readFileSync(join(src, 'lib', `${nome}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, `${nome}.mjs`), js.replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"));
  return import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
}
const tela = (caminho) => readFileSync(join(src, caminho), 'utf8');
const limpo = (t) => t.replace(/\u00a0/g, ' ');

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const P = await carregar('pix-transferido');
  const F = await carregar('forma-recebida');
  const M = await carregar('contagem-da-maquininha');
  const G = await carregar('sangrias');
  const D = await carregar('itens-para-dividir');
  const B = await carregar('balcao');

  // ── A forma com que a janela abre (FT-1) ──
  const CADASTRO = [
    { nome: 'Dinheiro', tipo: 'dinheiro', ativo: true },
    { nome: 'Pix', tipo: 'pix', ativo: true },
    { nome: 'Pix transferido', tipo: 'pix_transferido', ativo: true, obs: ' (21) 90000-0000 ' },
    { nome: 'Cartão de crédito', tipo: 'credito', ativo: true },
    { nome: 'Cartão de débito', tipo: 'debito', ativo: true },
    { nome: 'Voucher', tipo: 'vr', ativo: true },
    { nome: 'Fiado', tipo: 'outro', ativo: false },
  ];
  const formas = F.formasParaReceber(CADASTRO);
  const abre = (naPorta) => F.comecoDoRecebimento(naPorta, formas, 40);
  caso('a janela abre com a forma do pedido; sem saber qual, nada marcado', () => {
    assert.equal(abre([{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 40 }]).forma, 'Dinheiro');
    assert.equal(abre([{ grupo: 'pix', rotulo: 'Pix', valor: 40 }]).forma, 'Pix');
    assert.equal(abre([{ grupo: 'debito', rotulo: 'Cartão', valor: 40 }]).forma, 'Cartão de débito');
    assert.equal(abre([{ grupo: 'vr', rotulo: 'Vale', valor: 40 }]).forma, 'Voucher');
    assert.equal(abre([{ grupo: 'cartao', rotulo: 'Cartão', valor: 40 }]).forma, '', 'cartão sem crédito ou débito: a pessoa escolhe');
    assert.equal(abre([{ grupo: 'outro', rotulo: 'A combinar', valor: 40 }]).forma, '');
    assert.equal(abre(null).forma, '', 'sem a forma do pedido, nunca o Dinheiro de antes');
  });
  caso('o pedido em duas formas abre dividido, com o valor de cada uma', () => {
    const d = abre([{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 15 }, { grupo: 'credito', rotulo: 'Cartão', valor: 25 }]);
    assert.equal(d.dividir, true);
    assert.deepEqual(d.linhas, [{ forma: 'Dinheiro', valor: '15.00' }, { forma: 'Cartão de crédito', valor: '25.00' }]);
  });
  caso('só as formas ligadas, uma por nome; sem o cadastro lido, as de sempre', () => {
    assert.equal(formas.some((f) => f.nome === 'Fiado'), false);
    assert.equal(F.formasParaReceber([...CADASTRO, { nome: 'pix', tipo: 'pix' }]).length, formas.length);
    assert.deepEqual(F.formasParaReceber([]).map((f) => f.nome), ['Dinheiro', 'Pix', 'Cartão de crédito', 'Cartão de débito']);
  });
  caso('o cadastro "Cartão" sem tipo casa com crédito e débito; dois vales pedem a escolha certa', () => {
    const velho = [{ nome: 'Cartão', tipo: 'outro' }, { nome: 'Vale refeição', tipo: 'vr' }, { nome: 'Vale alimentação', tipo: 'vr' }];
    assert.equal(F.formaDoPedido('credito', velho), 'Cartão');
    assert.equal(F.formaDoPedido('va', velho), 'Vale alimentação');
    assert.equal(F.formaDoPedido('vr', velho), 'Vale refeição');
  });
  caso('"Diferente do pedido" só com o que comparar, e o dinheiro vai como "dinheiro"', () => {
    assert.equal(F.diferenteDoPedido('credito', 'Dinheiro', formas), true);
    assert.equal(F.diferenteDoPedido('cartao', 'Cartão de débito', formas), false);
    assert.equal(F.diferenteDoPedido('outro', 'Pix', formas), false);
    assert.equal(F.formaParaEnviar('Dinheiro', formas), 'dinheiro');
    assert.equal(F.formaParaEnviar('Voucher', formas), 'Voucher');
    assert.equal(F.chaveDoDono(formas), '(21) 90000-0000');
  });

  // ── A maquininha na contagem (FT-2 a FT-5) ──
  const CONTAR = [
    { chave: 'dinheiro', rotulo: 'Dinheiro na gaveta', naMaquininha: false },
    { chave: 'cartao', rotulo: 'Cartão (terminal)', naMaquininha: true },
    { chave: 'pix', rotulo: 'Pix', naMaquininha: true },
    { chave: 'voucher', rotulo: 'voucher', naMaquininha: true },
    { chave: 'fiado', rotulo: 'fiado', naMaquininha: false },
  ];
  const chaves = (l) => l.map((f) => f.chave);
  caso('um total só: a maquininha entra no lugar das formas dela; separado: cada uma', () => {
    assert.deepEqual(chaves(M.camposDaContagem(CONTAR, 'junto')), ['dinheiro', 'maquininha', 'fiado']);
    assert.deepEqual(chaves(M.camposDaContagem(CONTAR, 'separado')), chaves(CONTAR));
    assert.equal(M.listaDeRotulos(M.formasDaMaquininha(CONTAR)), 'Cartão, Pix e Voucher');
  });
  caso('servidor antigo ou uma forma só na maquininha: a contagem de sempre', () => {
    const antigo = CONTAR.map(({ chave, rotulo }) => ({ chave, rotulo }));
    assert.deepEqual(M.formasDaMaquininha(antigo), []);
    assert.deepEqual(chaves(M.camposDaContagem(antigo, 'junto')), chaves(CONTAR));
    assert.deepEqual(chaves(M.camposDaContagem(CONTAR.slice(0, 2), 'junto')), ['dinheiro', 'cartao']);
  });
  caso('só o Cartão preenchido pergunta se já é o total; o zero digitado é resposta', () => {
    const v = { dinheiro: 100, cartao: 750, pix: null, voucher: null, fiado: 0 };
    assert.deepEqual(chaves(M.cartaoPareceOTotal(CONTAR, v)), ['pix', 'voucher']);
    assert.deepEqual(M.cartaoPareceOTotal(CONTAR, { ...v, pix: 0 }), []);
    assert.deepEqual(M.cartaoPareceOTotal(CONTAR, { ...v, cartao: null }), []);
    assert.deepEqual(M.cartaoComoTotal(CONTAR, { dinheiro: '100', cartao: '750', pix: '', fiado: '0' }), { maquininha: '750', dinheiro: '100', fiado: '0' });
  });
  caso('as frases: a troca entre formas e a leitura do turno fechado', () => {
    assert.equal(limpo(M.textoDaTroca({ registradoEm: 'Dinheiro', pagoEm: 'Maquininha', valor: 50 })), 'R$ 50,00 parecem ter sido registrados em Dinheiro e pagos na maquininha.');
    const l = { juntas: ['Cartão', 'Pix', 'voucher'], contado: 750, esperadoSoCartao: 200, esperadoJunto: 700, diferenca: 0, diferencaDaMaquininha: 50, diferencaDasOutras: -50 };
    assert.equal(
      limpo(M.textoDaLeitura(l, { dinheiro: -50, cartao: 550, pix: null })),
      'R$ 750,00 está mais perto de Cartão, Pix e Voucher juntos (R$ 700,00) do que só do Cartão (R$ 200,00). Lendo assim, o turno bate: faltam R$ 50,00 no dinheiro e sobram R$ 50,00 na maquininha.',
    );
    assert.match(limpo(M.textoDaLeitura({ ...l, contado: 690, diferenca: -10, diferencaDaMaquininha: -10, diferencaDasOutras: 0 })), /Lendo assim, a diferença do turno é falta de R\$ 10,00: faltam R\$ 10,00 na maquininha\.$/);
  });

  // ── O Pix transferido (PX-1 a PX-7) ──
  caso('o nome, com hífen ou sublinhado; o Pix da maquininha não é', () => {
    for (const f of ['Pix transferido', 'pix_transferido', ' PIX  TRANSFERIDO ']) assert.equal(P.ehPixTransferido(f), true, f);
    for (const f of ['Pix', 'pix', 'Pix transferido da loja', '', null]) assert.equal(P.ehPixTransferido(f), false, String(f));
  });
  caso('sem ver o comprovante e sem dizer se o dono confirmou, não recebe', () => {
    assert.match(P.faltaNaConferencia(P.CONFERENCIA_VAZIA), /comprovante/);
    assert.match(P.faltaNaConferencia({ viuComprovante: true, donoConfirmou: null, pagador: '' }), /dono confirmou/);
    assert.equal(P.faltaNaConferencia({ viuComprovante: true, donoConfirmou: false, pagador: '' }), '');
  });
  caso('a conferência vai só na parte em Pix transferido, e o nome só onde a tela o pede', () => {
    const c = { viuComprovante: true, donoConfirmou: false, pagador: '  Marina   de Teste ' };
    assert.deepEqual(P.comAConferencia([{ forma: 'dinheiro', valor: 10 }, { forma: 'Pix transferido', valor: 30 }], c, true), [
      { forma: 'dinheiro', valor: 10 },
      { forma: 'Pix transferido', valor: 30, conferencia: { viuComprovante: true, donoConfirmou: false, pagador: 'Marina de Teste' } },
    ]);
    assert.deepEqual(P.conferenciaParaEnviar(c, false), { viuComprovante: true, donoConfirmou: false });
  });
  caso('a lista do dono: o selo e os botões de cada situação', () => {
    const botoes = (situacao, mudando = false, respondidoEm = null) => P.acoesDoPix({ situacao, respondidoEm }, mudando).map((a) => a.texto);
    assert.deepEqual(botoes('esperando'), ['Caiu na conta', 'Não caiu']);
    assert.deepEqual(botoes('devolver'), ['Já devolvi', 'Não caiu']);
    assert.deepEqual(botoes('confirmado'), [], 'com resposta, só "Mudar"');
    assert.deepEqual(botoes('confirmado', true), ['Caiu na conta', 'Não caiu'], 'a palavra de quem recebeu ainda pode ser confirmada');
    assert.deepEqual(botoes('confirmado', true, '2026-12-27T10:00:00Z'), ['Não caiu']);
    assert.deepEqual(botoes('nao_caiu', true), ['Caiu na conta']);
    assert.deepEqual(botoes('devolvido', true), ['Ainda não devolvi']);
    assert.equal(P.seloDoPix({ situacao: 'confirmado', respondidoEm: null }).texto, 'Confirmado na hora');
    assert.equal(P.seloDoPix({ situacao: 'confirmado', respondidoEm: '2026-12-27T10:00:00Z' }).texto, 'Caiu na conta');
    assert.equal(P.comoFoiRecebido({ situacao: 'devolver', recebidoPor: 'Bia', donoConfirmouNaHora: true }), 'recebido por Bia · venda cancelada depois');
    assert.equal(P.comoFoiRecebido({ situacao: 'esperando', recebidoPor: null, donoConfirmouNaHora: false }), 'viu o comprovante');
  });

  // ── As telas ──
  caso('o delivery e a retirada recebem pela mesma peça, com a chave do pedido (a forma de um não passa para o próximo)', () => {
    assert.match(tela('app/delivery/page.tsx'), /<ConferenciaDoRecebimento/);
    const conferencia = tela('components/delivery/conferencia-recebimento.tsx');
    assert.match(conferencia, /<Conferencia key=\{pedido\.id\}/);
    for (const t of [conferencia, tela('app/pdv/retirada/page.tsx')]) {
      assert.match(t, /useRecebimento\(/);
      assert.match(t, /<FormaDoRecebimento/);
    }
    assert.equal(existsSync(join(src, 'components/pdv/split-pagamento.tsx')), false, 'a divisão antiga, com as formas fixas, saiu');
  });
  caso('toda tela que recebe com as formas do cadastro pede a conferência do Pix transferido', () => {
    for (const t of ['app/pdv/page.tsx', 'app/mesas/page.tsx', 'app/comandas/page.tsx', 'components/pdv/balcao/dividir-conta.tsx', 'components/pdv/forma-do-recebimento.tsx'])
      assert.match(tela(t), /ConferenciaPixTransferido|ReceberPixTransferido/, t);
    assert.match(tela('components/delivery/novo-pedido.tsx'), /!ehPixTransferido\(/, 'o pedido lançado à mão não oferece: ninguém viu o comprovante');
  });
  caso('o fechamento usa a regra da contagem e manda "maquininhaJunta"', () => {
    const t = tela('components/pdv/caixa-panel.tsx');
    assert.match(t, /camposDaContagem\(formasDoTurno/);
    assert.match(t, /maquininhaJunta: true/);
  });

  caso('o total decide e o zero em tudo pergunta (FT-7 e FT-9)', () => {
    assert.doesNotMatch(M.textoDaTroca({ registradoEm: 'Dinheiro', pagoEm: 'Maquininha', valor: 50 }), /bateu/, 'quem diz que bateu é a soma, não a troca');
    assert.match(tela('components/pdv/caixa-panel.tsx'), /temOQueContar === true && !contagem\.zeroMesmo/);
    assert.match(tela('components/pdv/resultado-do-fechamento.tsx'), /const bateu = zero\(diferenca\)/);
  });
  caso('a sangria: o texto de cada situação e o que falta no tipo (SG-1 a SG-7)', () => {
    assert.equal(G.apoioDaSangria({ situacao: 'sem_tipo', texto: null }), 'sem motivo escrito');
    assert.equal(G.apoioDaSangria({ situacao: 'sem_tipo', texto: 'pagar o gás' }), 'pagar o gás');
    assert.equal(G.apoioDaSangria({ situacao: 'guardado', texto: 'cofre' }), 'não é gasto · cofre');
    assert.equal(G.apoioDaSangria({ situacao: 'gasto', texto: null }), '');
    assert.equal(G.alcanceDaMudanca(0), null);
    assert.equal(G.alcanceDaMudanca(1), 'Vale também para a sangria já feita com este tipo.');
    assert.equal(G.alcanceDaMudanca(12), 'Vale também para as 12 sangrias já feitas com este tipo.');
    const t = { nome: 'Feira', contaComoGasto: true, grupo: 'Feira e insumos', pedeDescricao: false };
    assert.equal(G.faltaNoTipo(t), '');
    assert.equal(G.faltaNoTipo({ ...t, nome: '  ' }), 'Escreva o nome do tipo.');
    assert.equal(G.faltaNoTipo({ ...t, grupo: ' ' }), 'Escolha o grupo do gasto.');
    assert.equal(G.faltaNoTipo({ ...t, contaComoGasto: false, grupo: '' }), '', 'o que foi só guardado não tem grupo');
  });

  // ── A retirada com as opções do balcão (pedido do dono, 29/12/2026) ──
  const NOME = (it) => it.descricao;
  const porItem = (itens, total) => {
    const d = D.itensParaDividir(itens, total, NOME);
    return B.partesPorItem(d.itens.map((i) => i.valor), d.itens.map((_, i) => i % 2), 2, d.servico);
  };
  const somaCent = (l) => l.reduce((a, v) => a + Math.round(v * 100), 0);
  caso('dividir por item: a soma das partes é sempre o total do pedido, com desconto ou com adicional fora do item', () => {
    const itens = [{ descricao: 'Lanche', quantidade: 2, precoUnitario: 19.9 }, { descricao: 'Batata', quantidade: 1, precoUnitario: '12.35' }, { descricao: 'Molho', quantidade: 1, precoUnitario: 0 }];
    const certo = D.itensParaDividir(itens, 52.15, NOME);
    assert.deepEqual(certo, { itens: [{ key: '0', rotulo: '2× Lanche', valor: 39.8 }, { key: '1', rotulo: '1× Batata', valor: 12.35 }], servico: 0 });
    for (const total of [52.15, 46.94, 0.01, 33.33, 58.2, 100]) assert.equal(somaCent(porItem(itens, total)), Math.round(total * 100), `total ${total}`);
    assert.equal(somaCent(D.itensParaDividir(itens, 46.94, NOME).itens.map((i) => i.valor)), 4694, 'o desconto sai dos itens, no centavo');
    assert.equal(D.itensParaDividir(itens, 60, NOME).servico, 7.85, 'o adicional que não veio no item entra na proporção');
    assert.deepEqual(D.itensParaDividir([{ descricao: 'Lanche', quantidade: 3, precoUnitario: 10, total: 27 }], 27, NOME).itens[0].valor, 27, 'vale o total que o pedido gravou');
    for (const vazio of [null, undefined, [], [{ descricao: 'Sem preço' }]]) assert.deepEqual(D.itensParaDividir(vazio, 30, NOME), { itens: [], servico: 0 });
  });
  caso('a retirada abre a janela do balcão; o delivery segue com a conferência do que o entregador trouxe', () => {
    const retirada = tela('app/pdv/retirada/page.tsx');
    assert.match(retirada, /<FormaDoRecebimento r=\{r\} aoDividirConta=/);
    assert.match(retirada, /recebidoOpcional: true/);
    assert.match(retirada, /<DividirConta/);
    assert.match(tela('components/delivery/conferencia-recebimento.tsx'), /<FormaDoRecebimento r=\{r\} comValor \/>/);
  });
  caso('o faturamento do turno: só na tela, e só quando o servidor o manda; nada na impressão do fechamento', () => {
    const t = tela('app/caixa/fechamentos/page.tsx');
    assert.match(t, /vendo\.vendasDoTurno && <VendasDoTurno/);
    assert.match(t, /comVendas = todos\.some\(\(r\) => r\.vendasDoTurno\)/);
    for (const c of ['components/pdv/caixa-panel.tsx', 'components/pdv/resultado-do-fechamento.tsx']) assert.doesNotMatch(tela(c), /vendasDoTurno/, c);
  });

  console.log(`check:caixa-que-bate — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
