// "PEÇA DE NOVO" E "PEDIR DE NOVO" NO CARDÁPIO DIGITAL — ERR-1917 (24/12/2026). O pedido antigo ia para a sacola com o preço
// daquele dia e sem nenhuma escolha, e o do Anota AI, do iFood e da 99 ia sem o produto (erro 500 no fechamento). Confere:
//   1) a conta (`pedir-de-novo.ts` e `escolhas-do-produto.ts`): o que entra igual, com as escolhas e o preço de hoje; o que abre a
//      tela do produto; o que a loja não tem agora, dito pelo nome; o cartão da vitrine e os avisos;
//   2) a regra das etapas é a do SERVIDOR (`backend/src/common/adicionais.ts`, V74): o que a tela põe direto na sacola, o
//      fechamento aceita e conta as mesmas vezes;
//   3) o gancho e as telas usam essa conta.
// Uso: npm run check:pedir-de-novo
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const pasta = join(aqui, '..', 'src', 'components', 'loja', 'cardapio');
const tmp = mkdtempSync(join(tmpdir(), 'check-pedir-de-novo-'));
const traduzir = (origem, nome) =>
  writeFileSync(
    join(tmp, `${nome}.mjs`),
    ts
      .transpileModule(readFileSync(origem, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
      .outputText.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"),
  );
for (const nome of ['preco-anunciado', 'escolhas-do-produto', 'pedir-de-novo']) traduzir(join(pasta, `${nome}.ts`), nome);
traduzir(join(aqui, '..', '..', 'backend', 'src', 'common', 'adicionais.ts'), 'adicionais-do-servidor');
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
const E = await abrir('escolhas-do-produto');
const D = await abrir('pedir-de-novo');
const S = await abrir('adicionais-do-servidor');
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// Um cardápio de exemplo, no formato em que o menu chega à tela.
const opcao = (id, nome, precoDelta = 0, extra = {}) => ({ id, nome, precoDelta, informativa: false, padraoMarcada: false, imagemRef: null, ...extra });
const etapa = (id, nome, opcoes, extra = {}) => ({ id, nome, tipo: 'adicionar', min: 0, max: null, obrigatorio: false, regra: 'varias_sem_repeticao', opcoes, ...extra });
const produto = (id, nome, precoVenda, extra = {}) => ({ id, nome, precoVenda, precoDe: null, imagemRef: null, esgotado: false, variacoes: [], grupos: [], ...extra });
const xBacon = produto('p-x', 'X-Bacon', 20, {
  precoDe: 25,
  grupos: [
    etapa('g-ad', 'Adicionais', [opcao('o-bacon', 'Bacon', 4), opcao('o-ovo', 'Ovo', 2.5)], { max: 3, regra: 'varias_com_repeticao' }),
    etapa('g-mo', 'Molhos', [opcao('o-alho', 'Alho'), opcao('o-barb', 'Barbecue')], { max: 2 }),
    etapa('g-ta', 'Talheres?', [opcao('o-sim', 'Sim', 0, { informativa: true, padraoMarcada: true })], { max: 1, regra: 'uma' }),
  ],
});
const trio = produto('p-t', 'TRIO X-Bacon', 40, {
  imagemRef: 'trio.png',
  grupos: [
    etapa('g-be', 'Bebida', [opcao('o-coca', 'Coca lata'), opcao('o-guarana', 'Guaraná lata')], { max: 1, obrigatorio: true, regra: 'uma' }),
    etapa('g-ba', 'Batata', [opcao('o-media', 'Média', 0, { padraoMarcada: true }), opcao('o-grande', 'Grande', 5)], { max: 1, min: 1, regra: 'uma' }),
  ],
});
const suco = produto('p-s', 'Suco', 8, { variacoes: [{ id: 'v-p', nome: 'P', precoVenda: 8, atributos: {} }, { id: 'v-g', nome: 'G', precoVenda: 12, atributos: {} }] });
const combo = produto('p-n', 'Combo de Natal', 90, { esgotado: true });
const MENU = [xBacon, trio, suco, combo];

const escolha = (id, nome, vezes = 1) => ({ id, nome, vezes });
/** Um item como o servidor devolve (`ItemDeNovo` de `backend/src/modules/cardapio/pedir-de-novo.ts`). */
const antigo = (produtoId, nome, extra = {}) => ({
  produtoId, variacaoId: null, escolhas: [], nome, descricao: `${nome} (como estava)`, imagemRef: null, quantidade: 1, observacao: null, precoUnitario: 1, ...extra,
});
const montar = (...itens) => D.montarDeNovo(itens, MENU);

caso('o item igual entra direto: as escolhas do cliente, a repetida duas vezes, e o preço de HOJE (não o daquele dia)', () => {
  const d = montar(antigo('p-x', 'X-Bacon', { escolhas: [escolha('o-bacon', 'Bacon', 2), escolha('o-alho', 'Alho')], quantidade: 3, observacao: 'bem passado' }));
  assert.deepEqual(D.linhasProntas(d), [
    {
      key: 'p-x::o-alho,o-bacon,o-bacon:bem passado', produtoId: 'p-x', variacaoId: undefined, complementos: ['o-bacon', 'o-bacon', 'o-alho'],
      nome: 'X-Bacon', sub: '2x Bacon · Alho', preco: 28, precoSemExtras: 20, obs: 'bem passado', qtd: 3,
    },
  ]);
  assert.deepEqual(d.semAgora, []);
  assert.equal(D.avisoDeNovo(d), 'X-Bacon está na sacola');
});

caso('o que o cliente não tinha escolhido não entra: a opção opcional que o cadastro marca de fábrica fica de fora', () => {
  assert.deepEqual(D.linhasProntas(montar(antigo('p-x', 'X-Bacon')))[0].complementos, []);
});

caso('item sem produto (o do Anota AI que saiu do cadastro), fora do menu ou esgotado: dito pelo nome, nunca na sacola', () => {
  const d = montar(antigo(null, 'Guaravita'), antigo('p-outro', 'Torta'), antigo('p-n', 'Combo de Natal'), antigo('p-x', 'X-Bacon'));
  assert.equal(d.itens.length, 1);
  assert.deepEqual(d.semAgora, ['Guaravita', 'Torta', 'Combo de Natal']);
  assert.equal(D.avisoDeNovo(d), 'X-Bacon está na sacola. Agora não tem: Guaravita, Torta, Combo de Natal');
});

caso('nada do pedido à venda: o motivo com os nomes, sem cartão na vitrine; pedido sem item nenhum tem a sua frase', () => {
  const d = montar(antigo(null, 'Guaravita'), antigo('p-n', 'Combo de Natal'), antigo(null, 'Guaravita'));
  assert.equal(D.nadaParaRepetir(d), 'Nada deste pedido está à venda agora: Guaravita, Combo de Natal.');
  assert.equal(D.cartaoDeNovo(d), null);
  for (const vazio of [undefined, []]) {
    assert.equal(D.nadaParaRepetir(D.montarDeNovo(vazio, MENU)), 'Este pedido não tem itens para repetir.');
    assert.equal(D.cartaoDeNovo(D.montarDeNovo(vazio, MENU)), null);
  }
});

caso('a bebida obrigatória que não existe mais: a tela abre com o resto marcado e diz o que não tem', () => {
  const d = montar(antigo('p-t', 'TRIO X-Bacon', { escolhas: [escolha(null, 'Guaravita'), escolha('o-grande', 'Grande')], quantidade: 2 }));
  assert.deepEqual(D.linhasProntas(d), []);
  assert.equal(d.itens[0].pronto, false);
  assert.deepEqual(d.itens[0].escolhas, { variacaoId: undefined, complementos: ['o-grande'], obs: '', qtd: 2 });
  assert.equal(D.avisoDeNovo(d), 'Escolha o que falta em TRIO X-Bacon. Agora não tem: Guaravita');
});

caso('a etapa obrigatória vazia que o cadastro já marca: abre marcada, para conferir', () => {
  const d = montar(antigo('p-t', 'TRIO X-Bacon', { escolhas: [escolha('o-coca', 'Coca lata')] }));
  assert.equal(d.itens[0].pronto, false);
  assert.deepEqual(d.itens[0].escolhas.complementos, ['o-coca', 'o-media']);
  assert.equal(D.pedeEscolha(d.itens[0]), 'Confira as escolhas de TRIO X-Bacon');
});

caso('o adicional opcional que saiu: o lanche entra sem ele, e o aviso diz qual', () => {
  const d = montar(antigo('p-x', 'X-Bacon', { escolhas: [escolha(null, 'Cheddar'), escolha('o-ovo', 'Ovo')] }));
  assert.equal(D.linhasProntas(d)[0].sub, 'Ovo');
  assert.equal(D.linhasProntas(d)[0].preco, 22.5);
  assert.equal(D.avisoDeNovo(d), 'X-Bacon está na sacola. Agora não tem: Cheddar');
});

caso('"Sem cebola" que não é mais opção: vai na observação, uma vez só, e não vira "agora não tem"', () => {
  const obsDe = (escolhas, observacao) => D.linhasProntas(montar(antigo('p-x', 'X-Bacon', { escolhas, observacao })))[0].obs;
  assert.equal(obsDe([escolha(null, 'Sem cebola'), escolha(null, '- picles')], 'bem passado'), 'Sem cebola. - picles. bem passado');
  assert.equal(obsDe([escolha(null, 'Sem cebola')], 'por favor sem cebola'), 'por favor sem cebola');
  assert.deepEqual(montar(antigo('p-x', 'X-Bacon', { escolhas: [escolha(null, 'Sem cebola')] })).semAgora, []);
  // "Semente" não é "sem": continua um adicional que a loja não tem.
  assert.deepEqual(montar(antigo('p-x', 'X-Bacon', { escolhas: [escolha(null, 'Sementes')] })).semAgora, ['Sementes']);
});

caso('tamanho: o mesmo entra com o preço dele; o que saiu abre a tela para escolher', () => {
  const g = montar(antigo('p-s', 'Suco', { variacaoId: 'v-g' }));
  assert.equal(D.linhasProntas(g)[0].preco, 12);
  assert.equal(D.linhasProntas(g)[0].sub, 'G');
  const saiu = montar(antigo('p-s', 'Suco', { variacaoId: 'v-antiga' }));
  assert.equal(saiu.itens[0].pronto, false);
  assert.equal(saiu.itens[0].escolhas.variacaoId, undefined);
  assert.equal(D.pedeEscolha(saiu.itens[0]), 'Escolha o que falta em Suco');
});

caso('a escolha que não cabe mais (o máximo diminuiu, ou a etapa não repete): abre com o que cabe, não some calada', () => {
  const quatro = montar(antigo('p-x', 'X-Bacon', { escolhas: [escolha('o-bacon', 'Bacon', 2), escolha('o-ovo', 'Ovo', 2)] }));
  assert.equal(quatro.itens[0].pronto, false);
  assert.deepEqual(quatro.itens[0].escolhas.complementos, ['o-bacon', 'o-bacon', 'o-ovo']);
  const dobro = montar(antigo('p-x', 'X-Bacon', { escolhas: [escolha('o-alho', 'Alho', 2)] }));
  assert.equal(dobro.itens[0].pronto, false);
  assert.deepEqual(dobro.itens[0].escolhas.complementos, ['o-alho']);
  assert.equal(D.pedeEscolha(dobro.itens[0]), 'Confira as escolhas de X-Bacon');
});

caso('o cartão da vitrine: os nomes na ordem do pedido e o total de hoje; 0 quando falta escolher', () => {
  const cheio = montar(antigo('p-s', 'Suco', { variacaoId: 'v-g', quantidade: 2 }), antigo('p-x', 'X-Bacon', { escolhas: [escolha('o-ovo', 'Ovo')] }));
  assert.deepEqual(D.cartaoDeNovo(cheio), { nomes: ['Suco', 'X-Bacon'], imagemRef: null, total: 46.5 });
  assert.equal(D.avisoDeNovo(cheio), '2 itens na sacola');
  const falta = montar(antigo('p-t', 'TRIO X-Bacon'), antigo('p-x', 'X-Bacon'));
  assert.deepEqual(D.cartaoDeNovo(falta), { nomes: ['TRIO X-Bacon', 'X-Bacon'], imagemRef: 'trio.png', total: 0 });
  assert.equal(D.avisoDeNovo(falta), 'X-Bacon está na sacola. Escolha o que falta em TRIO X-Bacon');
});

caso('a sacola: a linha igual soma a quantidade e guarda o lugar; a diferente entra no fim', () => {
  const linha = (extra) => E.linhaDaSacola(xBacon, { complementos: [], obs: '', qtd: 1, ...extra });
  const antes = [linha({ complementos: ['o-ovo'] }), linha({ obs: 'sem sal' })];
  const depois = E.juntarNaSacola(antes, [linha({ complementos: ['o-ovo'], qtd: 2 }), linha({}), linha({ qtd: 4 })]);
  assert.deepEqual(depois.map((i) => [i.sub, i.obs, i.qtd]), [['Ovo', '', 3], ['', 'sem sal', 1], ['', '', 5]]);
  assert.equal(antes[0].qtd, 1, 'a sacola de antes não muda');
});

caso('a resposta da versão anterior da API (itens crus, sem `escolhas` nem `nome`) não quebra a tela', () => {
  const d = D.montarDeNovo([{ codigo: '12', descricao: 'X-Tudo', quantidade: 1 }, { produtoId: 'p-x', descricao: 'X-Bacon', quantidade: '2' }], MENU);
  assert.deepEqual(d.semAgora, ['X-Tudo']);
  assert.equal(D.linhasProntas(d)[0].qtd, 2);
});

caso('as etapas pela regra do SERVIDOR: o que entra direto, o fechamento aceita e conta as mesmas vezes (3.000 sorteios)', () => {
  // Sorteio com semente fixa: a mesma lista em toda máquina.
  let semente = 20261224;
  const sortear = (ate) => {
    semente = (semente * 1103515245 + 12345) % 2147483648;
    return Math.floor((semente / 2147483648) * ate);
  };
  let diretos = 0;
  let abertos = 0;
  for (let k = 0; k < 3000; k++) {
    const grupos = Array.from({ length: 1 + sortear(3) }, (_, g) => {
      const max = [null, 1, 2, 3][sortear(4)];
      return etapa(`g${g}`, `Etapa ${g}`, Array.from({ length: 1 + sortear(3) }, (_, o) => opcao(`g${g}o${o}`, `Opção ${g}${o}`, sortear(5))), {
        max, min: sortear(3), obrigatorio: sortear(2) === 1, regra: max === 1 ? 'uma' : ['varias_sem_repeticao', 'varias_com_repeticao'][sortear(2)],
      });
    });
    const p = produto('p', 'Sorteado', 10, { grupos });
    const todas = grupos.flatMap((g) => g.opcoes);
    const escolhas = todas.filter(() => sortear(2)).map((o) => escolha(o.id, o.nome, 1 + sortear(3)));
    const [item] = D.montarDeNovo([antigo('p', 'Sorteado', { escolhas })], [p]).itens;
    const pedidas = escolhas.flatMap((e) => Array(e.vezes).fill(e.id));
    const noServidor = (ids) => S.conferirEtapasDaLinha(grupos, ids, (id) => grupos.find((g) => g.opcoes.some((o) => o.id === id))?.id);
    const { naoFecha, vezes } = noServidor(pedidas);
    const mudou = [...vezes.values()].reduce((s, q) => s + q, 0) !== pedidas.length; // a etapa não repete: o servidor conta uma vez só
    assert.equal(item.pronto, !naoFecha && !mudou, JSON.stringify({ grupos, escolhas }));
    if (item.pronto) {
      diretos++;
      assert.deepEqual([...item.escolhas.complementos].sort(), [...pedidas].sort());
    } else {
      abertos++;
      // O que a tela abre marcado nunca passa do máximo: o cliente só completa.
      const sobra = noServidor(item.escolhas.complementos).naoFecha;
      assert.notEqual(sobra?.tipo, 'maximo', JSON.stringify({ grupos, escolhas }));
    }
  }
  assert.ok(diretos > 200 && abertos > 200, `o sorteio passou pelos dois lados (${diretos} diretos, ${abertos} abertos)`);
});

const ler = (nome) => readFileSync(join(pasta, nome), 'utf8').replace(/\r\n/g, '\n');
caso('o gancho e as telas usam a conta', () => {
  const gancho = ler('use-cardapio.ts');
  assert.match(gancho, /montarDeNovo\(itens, produtos\)/);
  assert.match(gancho, /montarDeNovo\(ultimoPedido\?\.itens, produtos\)/, 'o cartão sai da mesma conta');
  assert.doesNotMatch(gancho, /precoUnitario/, 'o preço daquele dia não vai para a sacola');
  assert.doesNotMatch(gancho, /complementos: \[\]/, 'nenhuma linha nasce sem as escolhas');
  assert.match(gancho, /if \(!ct \|\| !ultimoPedido \|\| repetindo\) return;/, 'o segundo toque não põe o pedido em dobro');
  assert.match(ler('produto.tsx'), /sel\.inicial \?\? \{ complementos: marcadasDeFabrica\(sel\.grupos\)/);
  assert.match(ler('cardapio-templates.tsx'), /key=\{`produto-\$\{c\.sel\.id\}-\$\{c\.sel\.vez \?\? 0\}-\$\{i\}`\}/);
  assert.match(ler('conta.tsx'), /const motivo = c\.reordenar\(r\.itens\);\n\s+if \(motivo\) setErro\(motivo\);/);
  assert.match(ler('vitrines.tsx'), /const p = c\.pecaDeNovo;/);
});

console.log(`check:pedir-de-novo — ${n} verificações ok`);
