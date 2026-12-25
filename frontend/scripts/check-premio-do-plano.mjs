// O PRÊMIO DA FIDELIDADE NO CARDÁPIO — ERR-1977, ERR-1978 e ERR-1979 (25/12/2026). A tela zerava todos os trios da sacola com um prêmio que
// dá um, mostrava desconto que o servidor não dava, pedia um Pix de R$ 0,00 e prometia pontos pelo valor do pedido. Confere:
//   1) a conta do prêmio (`src/lib/premio-do-plano.ts`) é a do SERVIDOR (`backend/src/modules/fidelidade/premio-do-plano.ts`, V74):
//      os mesmos casos nas duas, inclusive uma varredura de planos × sacolas;
//   2) quem conta ponto é a régua do servidor (`quem-conta-ponto.ts`);
//   3) por que o prêmio ainda não entrou, o ponto deste pedido e as frases;
//   4) as telas usam essas contas, e o painel da loja recusa o mesmo que o servidor.
// Uso: npm run check:premio-do-plano
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tela = (...p) => join(aqui, '..', 'src', ...p);
const servidor = (...p) => join(aqui, '..', '..', 'backend', 'src', ...p);
const ler = (arquivo) => readFileSync(arquivo, 'utf8');

const tmp = mkdtempSync(join(tmpdir(), 'check-premio-do-plano-'));
async function abrir(arquivo, nome, ajustar = (js) => js) {
  const { outputText } = ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  writeFileSync(join(tmp, `${nome}.mjs`), ajustar(outputText));
  return import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
}
await abrir(servidor('util', 'dinheiro.ts'), 'dinheiro');
const T = await abrir(tela('lib', 'premio-do-plano.ts'), 'da-tela');
const S = await abrir(servidor('modules', 'fidelidade', 'premio-do-plano.ts'), 'do-servidor', (js) => js.replace("'../../util/dinheiro'", "'./dinheiro.mjs'"));
// A régua do ponto só usa o `rotuloDoCanal` nas frases do atendente, que não entram aqui.
const Q = await abrir(servidor('modules', 'fidelidade', 'quem-conta-ponto.ts'), 'quem-conta', (js) => js.replace(/^import \{ rotuloDoCanal \}.*$/m, ''));
rmSync(tmp, { recursive: true, force: true });

let casos = 0;
const falhas = [];
function caso(nome, fn) {
  try {
    fn();
    casos++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(`${nome}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const linha = (produtoId, precoUnitario, quantidade = 1, precoSemExtras = null) => ({ produtoId, precoUnitario, quantidade, precoSemExtras });
const somar = (itens) => Math.round(itens.reduce((s, i) => s + i.precoUnitario * i.quantidade, 0) * 100) / 100;
const TRIOS = { recompensaTipo: 'percentual_produtos', recompensaValor: '100.00', recompensaProdutos: ['t1', 't2'] };

/** A mesma conta nas duas pontas; devolve a da tela. */
function conta(premio, itens, subtotal = somar(itens)) {
  const daTela = T.contaDoPremio(premio, itens, subtotal);
  assert.deepEqual(daTela, S.contaDoPremio(premio, itens, subtotal), `tela ≠ servidor em ${JSON.stringify({ premio, itens })}`);
  return daTela;
}

console.log('1) a conta do prêmio é a do servidor');
caso('100% em produtos marcados: UM, o mais caro, e não todos os do pedido', () => {
  const itens = [linha('t1', 35), linha('x', 20), linha('t2', 42.9, 2), linha('t1', 35)];
  assert.deepEqual(conta(TRIOS, itens), { desconto: 42.9, linha: 2 });
});
caso('os adicionais pagos continuam cobrados, e não decidem qual é o mais caro', () => {
  assert.deepEqual(conta(TRIOS, [linha('t1', 48, 1, 35), linha('t2', 40)]), { desconto: 40, linha: 1 });
  assert.deepEqual(conta(TRIOS, [linha('t1', 48, 1, 35)]), { desconto: 35, linha: 0 });
});
caso('sem nenhum produto marcado no pedido, o prêmio não tira nada', () => {
  assert.deepEqual(conta(TRIOS, [linha('x', 20)]), { desconto: 0, linha: null });
  assert.deepEqual(conta({ ...TRIOS, recompensaProdutos: null }, [linha('t1', 35)]), { desconto: 0, linha: null });
});
caso('abaixo de 100% é desconto em todos os marcados; % e R$ no pedido param no subtotal', () => {
  assert.deepEqual(conta({ ...TRIOS, recompensaValor: 50 }, [linha('t1', 35, 2), linha('x', 20)]), { desconto: 35, linha: null });
  assert.deepEqual(conta({ recompensaTipo: 'percentual_proximo', recompensaValor: '10' }, [linha('x', 33.33)]), { desconto: 3.33, linha: null });
  assert.deepEqual(conta({ recompensaTipo: 'valor_fixo', recompensaValor: '50.00' }, [linha('x', 20)]), { desconto: 20, linha: null });
});
caso('varredura: 6 planos × 500 sacolas dão o mesmo centavo e a mesma linha', () => {
  let semente = 20261225;
  const sortear = (max) => {
    semente = (semente * 48271) % 2147483647;
    return semente % max;
  };
  const planos = [
    TRIOS,
    { ...TRIOS, recompensaValor: '12.5' },
    { ...TRIOS, recompensaValor: '250' },
    { recompensaTipo: 'percentual_proximo', recompensaValor: '33.3' },
    { recompensaTipo: 'valor_fixo', recompensaValor: '17.35' },
    { recompensaTipo: null, recompensaValor: '10' },
  ];
  for (let n = 0; n < 500; n++) {
    const itens = Array.from({ length: 1 + sortear(5) }, () => {
      const preco = (100 + sortear(9000)) / 100;
      const extras = sortear(3) === 0 ? sortear(1500) / 100 : 0;
      const quantidade = sortear(6) === 0 ? (1 + sortear(1500)) / 1000 : 1 + sortear(3);
      return linha(['t1', 't2', 'x'][sortear(3)], Math.round((preco + extras) * 100) / 100, quantidade, extras ? preco : null);
    });
    for (const p of planos) {
      const { desconto } = conta(p, itens);
      assert.ok(desconto >= 0 && desconto <= somar(itens) + 0.01, 'o desconto não passa do valor dos itens');
    }
  }
});
caso('o prêmio dito na hora de usar é o do servidor, em todas as formas dele', () => {
  const planos = [TRIOS, { ...TRIOS, recompensaValor: 50 }, { recompensaTipo: 'percentual_proximo', recompensaValor: '10' }, { recompensaTipo: 'valor_fixo', recompensaValor: '5' }];
  const ditos = planos.map((p) => S.descricaoDoPremio(p, ['TRIO Um', 'TRIO Dois']));
  assert.deepEqual(ditos.map(T.premioNestePedido), ditos.map(S.premioNestePedido));
  assert.deepEqual(ditos.map(T.premioNestePedido), [
    '1 trio à sua escolha, por nossa conta', '50% de desconto em TRIO Um e TRIO Dois', '10% de desconto', 'R$ 5,00 de desconto',
  ]);
});

console.log('2) quem conta ponto é a régua do servidor');
caso('qualquer pedido, por categoria e por produto', () => {
  const pedido = [{ produtoId: 'p1', categoriaId: 'c1' }, { produtoId: 'p2', categoriaId: null }];
  const doPedido = { produtos: new Set(['p1', 'p2']), categorias: new Set(['c1']) };
  for (const [tipo, ids, esperado] of [
    ['qualquer', [], true], ['categoria', ['c1'], true], ['categoria', ['c2'], false], ['categoria', ['p1'], false],
    ['produto', ['p2'], true], ['produto', ['c1'], false], ['produto', [], false],
  ]) {
    assert.equal(T.contaNoPlano({ tipo, ids }, pedido), esperado, `tela: ${tipo} ${ids}`);
    assert.equal(Q.contaNoPlano({ qualificadorTipo: tipo, qualificadorIds: ids }, doPedido), esperado, `servidor: ${tipo} ${ids}`);
  }
});

console.log('3) por que ainda não entrou, o ponto deste pedido e as frases');
caso('o prêmio espera o produto dele e, na entrega, o pedido mínimo em itens (na retirada, não)', () => {
  const trio = [linha('t1', 35)];
  assert.deepEqual(T.situacaoDoPremio(TRIOS, [linha('x', 20)], 20, 30), { desconto: 0, linha: null, espera: { motivo: 'produto' } });
  assert.deepEqual(T.situacaoDoPremio(TRIOS, trio, 35, 50.5), { desconto: 0, linha: null, espera: { motivo: 'minimo', minimo: 50.5, falta: 15.5 } });
  assert.deepEqual(T.situacaoDoPremio(TRIOS, trio, 35, 35), { desconto: 35, linha: 0, espera: null });
  assert.deepEqual(T.situacaoDoPremio(TRIOS, trio, 35, null), { desconto: 35, linha: 0, espera: null });
  assert.deepEqual(T.situacaoDoPremio({ recompensaTipo: 'valor_fixo', recompensaValor: 5 }, [], 0, null), { desconto: 0, linha: null, espera: null });
});
caso('a sacola vira linha do prêmio com e sem os adicionais', () => {
  assert.deepEqual(T.linhasDoPremio([{ produtoId: 't1', preco: 48, precoSemExtras: 35, qtd: 2 }, { produtoId: 'x', preco: 5, qtd: 1 }]), [
    linha('t1', 48, 2, 35), linha('x', 5),
  ]);
});
const agora = new Date('2026-12-25T22:00:00Z');
const plano = { id: 'pl', nome: 'Clube', pontosMeta: 10, recompensa: '1 trio à sua escolha, por nossa conta', pontua: { tipo: 'categoria', ids: ['c1'] } };
const naSacola = [{ produtoId: 'p1', categoriaId: 'c1' }];
const cliente = (proximoPontoEm, pontos = 7) => ({ proximoPontoEm, planos: [{ id: 'pl', pontos, pontosMeta: 10, recompensa: plano.recompensa }] });
caso('cada pedido que conta soma UM ponto, seja qual for o valor', () => {
  const p = T.pontoDoPedido([plano], cliente(null), naSacola, agora);
  assert.deepEqual([p.situacao, p.pontos, p.meta, p.voltaEm], ['soma', 7, 10, null]);
});
caso('sem item do plano, a tela diz o que falta; no intervalo, quando volta a somar', () => {
  assert.equal(T.pontoDoPedido([plano], cliente(null), [{ produtoId: 'x', categoriaId: 'c9' }], agora).situacao, 'itens');
  const espera = T.pontoDoPedido([plano], cliente('2026-12-25T23:00:00.000Z'), naSacola, agora);
  assert.deepEqual([espera.situacao, espera.voltaEm], ['intervalo', '2026-12-25T23:00:00.000Z']);
  assert.equal(T.pontoDoPedido([plano], cliente('2026-12-25T21:00:00.000Z'), naSacola, agora).situacao, 'soma', 'o intervalo já passou');
});
caso('sem saber quem é o cliente, a tela não promete o ponto nem mostra "0"', () => {
  for (const c of [null, undefined, { planos: [] }]) {
    const p = T.pontoDoPedido([plano], c, naSacola, agora);
    assert.deepEqual([p.situacao, p.pontos], [null, null]);
  }
});
caso('sem plano que valha, nada; com dois, o que conta com esta sacola', () => {
  assert.equal(T.pontoDoPedido([], null, naSacola, agora), null);
  assert.equal(T.pontoDoPedido([], { proximoPontoEm: null, planos: [{ id: 'fim', ativo: false, pontosMeta: 5 }] }, naSacola, agora), null);
  const outro = { ...plano, id: 'outro', pontua: { tipo: 'produto', ids: ['p1'] } };
  assert.equal(T.pontoDoPedido([{ ...plano, pontua: { tipo: 'categoria', ids: ['c9'] } }, outro], cliente(null), naSacola, agora).id, 'outro');
});
caso('a regra em palavras, com os nomes do cardápio', () => {
  const cats = [{ id: 'c1', nome: 'Combos' }, { id: 'c2', nome: 'Trios' }, { id: 'c3', nome: 'Kits' }, { id: 'c4', nome: 'Baldes' }, { id: 'c5', nome: 'Jarras' }];
  const prods = [{ id: 'p1', nome: 'X-Bacon' }];
  const item = (tipo, ids) => T.itemQuePontua({ tipo, ids }, cats, prods);
  assert.equal(item('qualquer'), null);
  assert.equal(item('categoria', ['c1', 'c2']), 'um item de Combos ou Trios');
  assert.equal(item('categoria', cats.map((c) => c.id)), 'um item de Combos, Trios, Kits ou outra categoria do plano');
  assert.equal(item('produto', ['p1']), 'X-Bacon');
  assert.equal(item('categoria', ['fora-do-horario']), 'um dos itens do plano');
  assert.equal(T.regraDoPonto(null), 'Cada pedido soma 1 ponto');
  assert.equal(T.regraDoPonto('X-Bacon'), 'Cada pedido com X-Bacon soma 1 ponto');
});
caso('singular e plural, e o nome do plano que é uma frase inteira não vira título', () => {
  assert.deepEqual([T.emPontos(1), T.emPontos(2), T.faltamPontos(1), T.faltamPontos(3)], ['1 ponto', '2 pontos', 'Falta 1 ponto', 'Faltam 3 pontos']);
  assert.equal(T.nomeDoPlano('Clube do Trio'), 'Clube do Trio');
  assert.equal(T.nomeDoPlano('Após 10 pedidos com um combo, no 11º o cliente ganha 100% de desconto'), 'Fidelidade');
  assert.equal(T.nomeDoPlano(null), 'Fidelidade');
});

console.log('4) as telas usam essas contas');
const semComentarios = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const daLoja = (nome) => semComentarios(ler(tela('components', 'loja', 'cardapio', nome)));
caso('o gancho do cardápio desconta, pontua e envia o que mostrou', () => {
  const gancho = daLoja('use-cardapio.ts');
  assert.match(gancho, /situacaoDoPremio\(premio, linhasDoPremio\(cart\), total, entregaSel \?/, 'o prêmio sai da conta comum');
  assert.match(gancho, /pontoDoPedido\(promosLoja\?\.planos \?\? \[\], fidStatus, itens, /, 'o ponto sai da régua do plano');
  assert.match(gancho, /premioMostrado: premioDesc > 0 \? premioDesc : undefined/, 'o servidor confere o desconto que a tela mostrou');
  assert.match(gancho, /nadaAPagar: nadaAPagar \|\| undefined/, 'e o pedido que fechou em zero');
  assert.match(gancho, /fidelidade: r\.fidelidade \?\? null/, 'a confirmação conta o ponto que o servidor deu');
});
caso('nenhuma tela do cardápio promete ponto pelo valor nem escreve o prêmio por conta própria', () => {
  for (const nome of ['use-cardapio.ts', 'checkout.tsx', 'confirmacao.tsx', 'conta.tsx', 'vitrines.tsx']) {
    const codigo = daLoja(nome);
    assert.doesNotMatch(codigo, /pontosPrevistos|pontos a caminho/, `${nome}: ponto pelo total do pedido`);
    assert.doesNotMatch(codigo, /recompensaValor|% OFF|(?<!-)\bpts\b/, `${nome}: a frase do prêmio vem do servidor`);
  }
});
caso('o painel da loja recusa o mesmo que o servidor, com as mesmas frases', () => {
  const painel = ler(tela('components', 'delivery', 'fidelidade-panel.tsx'));
  const servico = ler(servidor('modules', 'fidelidade', 'fidelidade.service.ts'));
  for (const frase of ['Informe quanto o prêmio dá de desconto.', 'O desconto em porcentagem vai até 100%.', 'Marque ao menos um produto para o prêmio.']) {
    assert.ok(painel.includes(`toast.error('${frase}')`), `painel sem "${frase}"`);
    assert.ok(servico.includes(`BadRequestException('${frase}')`), `servidor sem "${frase}"`);
  }
  assert.match(painel, /premioEmPalavras\(p, produtos\)/, 'a lista diz o que o plano dá');
});

if (falhas.length) {
  console.error(`\n${falhas.length} falha(s):`);
  for (const f of falhas) console.error('  ✗', f);
  process.exit(1);
}
console.log(`\n${casos} casos do prêmio da fidelidade: ok`);
