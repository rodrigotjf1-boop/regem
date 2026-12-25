// CARDÁPIO DE PAPEL (mig 616; protótipo `mockups/regem-cardapio-de-papel.html`, PA-1 a PA-12). Confere:
//   1) as opções com que a gaveta abre, a marcação das categorias e os textos da gaveta e da faixa;
//   2) o pedido da folha contra o SERVIDOR (V158): os campos que a tela manda são os que ele aceita, os tipos e as letras são os
//      mesmos e o nome do arquivo é o que ele dá.
// Uso: npm run check:cardapio-de-papel
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const servidor = join(aqui, '..', '..', 'backend', 'src', 'modules', 'cardapio-papel');
const tmp = mkdtempSync(join(tmpdir(), 'check-cardapio-de-papel-'));
for (const nome of ['hoje-na-loja', 'produto-varias-categorias', 'cardapio-de-papel']) {
  const js = ts.transpileModule(readFileSync(join(lib, `${nome}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  writeFileSync(join(tmp, `${nome}.mjs`), js.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"));
}
const P = await import(pathToFileURL(join(tmp, 'cardapio-de-papel.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
// O "R$" do navegador vem com um espaço que não quebra a linha.
const semNbsp = (s) => s.replace(/\s/g, ' ');

const cadastro = (extra = {}) => ({
  categorias: [
    { id: 'c1', nome: 'Lanches' },
    { id: 'c2', nome: 'Bebidas' },
    { id: 'outros', nome: 'Outros' },
  ],
  pausados: [],
  adicionaisPausados: [],
  semPreco: [],
  temAlergenos: true,
  ultima: null,
  ...extra,
});
const DA_MESA = { tipo: 'mesa', letra: 'normal', descricao: true, adicionais: true, alergenos: true, taxaServico: false, pausados: false, categorias: null };
const ultima = (opcoes = {}, extra = {}) => ({ saiuEm: '2026-12-13T01:30:00.000Z', quem: 'Ana', opcoes: { ...DA_MESA, ...opcoes }, mudou: false, ...extra });

console.log('Cardápio de papel');

caso('sem folha nenhuma, a gaveta abre com o cardápio da mesa completo', () => {
  assert.deepEqual(P.opcoesIniciais(cadastro()), DA_MESA);
});
caso('a loja sem alérgeno informado abre com ele desligado, também quando a última folha o levava', () => {
  assert.equal(P.opcoesIniciais(cadastro({ temAlergenos: false })).alergenos, false);
  assert.equal(P.opcoesIniciais(cadastro({ temAlergenos: false, ultima: ultima() })).alergenos, false);
});
caso('abre com as opções da última folha', () => {
  const da = { tipo: 'braile', letra: 'normal', descricao: false, adicionais: false, alergenos: false, taxaServico: true, pausados: true, categorias: ['c2'] };
  assert.deepEqual(P.opcoesIniciais(cadastro({ ultima: ultima(da) })), da);
});
caso('depois da lista da porta, a folha da mesa parte do padrão (a da porta sai sem descrição nem adicional)', () => {
  const o = P.opcoesIniciais(cadastro({ ultima: ultima({ tipo: 'porta', letra: 'grande', descricao: false, adicionais: false, alergenos: false }) }));
  assert.deepEqual(o, { ...DA_MESA, tipo: 'porta', letra: 'grande' });
});
caso('a categoria que não existe mais sai da marcação; sem nenhuma das antigas, valem todas', () => {
  assert.deepEqual(P.opcoesIniciais(cadastro({ ultima: ultima({ categorias: ['c2', 'velha'] }) })).categorias, ['c2']);
  assert.equal(P.opcoesIniciais(cadastro({ ultima: ultima({ categorias: ['velha'] }) })).categorias, null);
});
caso('marcar e desmarcar as categorias: todas marcadas = null, e a ordem é a do cardápio', () => {
  const todas = ['c1', 'c2', 'outros'];
  assert.deepEqual(P.alternarCategoria(null, 'c1', todas), ['c2', 'outros']);
  assert.deepEqual(P.alternarCategoria(['outros'], 'c1', todas), ['c1', 'outros']);
  assert.equal(P.alternarCategoria(['c2', 'outros'], 'c1', todas), null);
  assert.deepEqual(P.alternarCategoria(['c1'], 'c1', todas), []);
  assert.deepEqual(P.alternarCategoria([], 'c2', todas), ['c2']);
});
caso('o que fica de fora por estar pausado: o adicional só conta na folha que leva os adicionais', () => {
  const d = cadastro({ pausados: ['Milk-shake'], adicionaisPausados: ['Cheddar'] });
  assert.deepEqual(P.pausadosDaFolha(d, DA_MESA), ['Milk-shake', 'Cheddar (adicional)']);
  assert.deepEqual(P.pausadosDaFolha(d, { ...DA_MESA, adicionais: false }), ['Milk-shake']);
  assert.deepEqual(P.pausadosDaFolha(d, { ...DA_MESA, tipo: 'porta' }), ['Milk-shake']);
  assert.deepEqual(P.pausadosDaFolha(d, { ...DA_MESA, tipo: 'braile' }), ['Milk-shake', 'Cheddar (adicional)']);
});
caso('a lista de nomes: até cinco por extenso, daí em diante "e mais N"', () => {
  assert.equal(P.resumirNomes([]), '');
  assert.equal(P.resumirNomes(['A']), 'A');
  assert.equal(P.resumirNomes(['A', 'B', 'C', 'D', 'E']), 'A, B, C, D e E');
  assert.equal(P.resumirNomes(['A', 'B', 'C', 'D', 'E', 'F', 'G']), 'A, B, C, D, E e mais 2');
  // A faixa recebe só os cinco primeiros, com o total.
  assert.equal(P.resumirNomes(['A', 'B', 'C', 'D', 'E'], 9), 'A, B, C, D, E e mais 4');
});
caso('o preço vem em centavos', () => {
  assert.equal(semNbsp(P.precoEmTexto([2000])), 'R$ 20,00');
  assert.equal(semNbsp(P.precoEmTexto([300, 450])), 'R$ 3,00 e R$ 4,50');
  assert.equal(semNbsp(P.precoEmTexto([123456])), 'R$ 1.234,56');
});
caso('a última folha, no dia e na hora da loja', () => {
  assert.equal(P.fraseDaUltima(null), 'Nenhuma folha saiu ainda.');
  assert.equal(P.fraseDaUltima(ultima()), 'Última folha: cardápio da mesa, 12/12/2026 às 22:30, por Ana. Os preços continuam os mesmos.');
  assert.equal(P.fraseDaUltima(ultima({ tipo: 'porta' }, { quem: null, mudou: true })), 'Última folha: lista de preços da porta, 12/12/2026 às 22:30.');
});
caso('a faixa diz quantos preços mudaram e quantos itens saíram', () => {
  const f = (extra = {}) => ({ opcoes: DA_MESA, categorias: null, quantosPrecos: 0, quantosSairam: 0, ...extra });
  assert.equal(P.tituloDaFolhaVelha(f({ quantosPrecos: 1 })), 'O cardápio da mesa está com 1 preço antigo.');
  assert.equal(P.tituloDaFolhaVelha(f({ quantosPrecos: 12 })), 'O cardápio da mesa está com 12 preços antigos.');
  assert.equal(P.tituloDaFolhaVelha(f({ quantosSairam: 2 })), 'O cardápio da mesa está com 2 itens que saíram do cardápio.');
  assert.equal(
    P.tituloDaFolhaVelha(f({ opcoes: { ...DA_MESA, tipo: 'porta' }, quantosPrecos: 2, quantosSairam: 1, categorias: ['Lanches', 'Bebidas'] })),
    'A lista de preços da porta (Lanches e Bebidas) está com 2 preços antigos e 1 item que saiu do cardápio.',
  );
  assert.equal(P.tituloDaFolhaVelha(f({ opcoes: { ...DA_MESA, tipo: 'braile' }, quantosPrecos: 1 })), 'O cardápio em braile está com 1 preço antigo.');
});

// ───────── o pedido contra o servidor ─────────
const folha = readFileSync(join(servidor, 'folha.ts'), 'utf8');
const servico = readFileSync(join(servidor, 'cardapio-papel.service.ts'), 'utf8');
const lista = (nome) => {
  const m = new RegExp(`const ${nome} = \\[([^\\]]+)\\]`).exec(folha);
  assert.ok(m, `não achei ${nome} em folha.ts do servidor`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};
caso('os campos do pedido são os que o servidor aceita', () => {
  assert.deepEqual(Object.keys(P.opcoesIniciais(cadastro())).sort(), lista('CAMPOS').sort());
});
caso('os tipos de folha e as letras são os do servidor', () => {
  assert.deepEqual(P.FOLHAS.map((f) => f.tipo), lista('TIPOS_DA_FOLHA'));
  assert.deepEqual(lista('LETRAS_DA_FOLHA'), ['normal', 'grande']);
});
caso('o nome do arquivo é o que o servidor dá', () => {
  const m = /const NOME_DO_ARQUIVO[^=]*=\s*\{([^}]+)\}/.exec(servico);
  assert.ok(m, 'não achei NOME_DO_ARQUIVO no serviço');
  const nomes = Object.fromEntries([...m[1].matchAll(/(\w+): '([^']+)'/g)].map((x) => [x[1], x[2]]));
  for (const { tipo } of P.FOLHAS) {
    assert.equal(P.nomeDoArquivo(tipo, '2026-12-24'), `${nomes[tipo]}-2026-12-24.${tipo === 'braile' ? 'txt' : 'pdf'}`);
  }
});

console.log(`${n} casos.`);
