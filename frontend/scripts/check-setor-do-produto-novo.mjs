// O SETOR DO PRODUTO NOVO (pedido do dono, 24/12/2026: "deixe a opção dele default para quando houver novos cadastros ja fique com
// a config similar a dos novos"). Confere:
//   1) a regra pura `src/lib/setor-do-produto-novo.ts`: o setor da maioria dos produtos ativos da categoria, com o "sem setor"
//      contando (a categoria das bebidas que não vão à cozinha continua sem setor); a categoria sem produto segue a loja inteira;
//      no empate, um setor vence o "sem setor" e, entre setores, o de menor id; o setor que não existe mais conta como "sem setor";
//   2) Cadastros › Cardápio usa a regra: o produto novo abre com ela, a troca de categoria a refaz enquanto a pessoa não escolheu
//      outro setor, e o "— nenhum —" do produto novo vai como null (o servidor só põe o setor dos outros com o campo ausente);
//   3) o servidor tem a mesma régua (a consulta) e a usa só com o campo ausente.
// Uso: npm run check:setor-do-produto-novo
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');

const tmp = mkdtempSync(join(tmpdir(), 'check-setor-do-produto-novo-'));
writeFileSync(
  join(tmp, 'setor-do-produto-novo.mjs'),
  ts.transpileModule(readFileSync(join(src, 'lib', 'setor-do-produto-novo.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const { setorDoProdutoNovo } = await import(pathToFileURL(join(tmp, 'setor-do-produto-novo.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// Setores e produtos de mentira (ids no formato do banco, em minúsculas).
const CHAPA = '6e000000-0000-4000-8000-000000000001';
const BAR = '6e000000-0000-4000-8000-000000000002';
const MONTAGEM = '6e000000-0000-4000-8000-000000000003';
const APAGADO = '6e000000-0000-4000-8000-000000000009';
const setores = [{ id: CHAPA }, { id: BAR }, { id: MONTAGEM }];
const LANCHES = 'ca000000-0000-4000-8000-000000000001';
const BEBIDAS = 'ca000000-0000-4000-8000-000000000002';
const SOBREMESAS = 'ca000000-0000-4000-8000-000000000003';
const NOVA = 'ca000000-0000-4000-8000-00000000ffff';
const p = (categoriaId, setorProducaoId, ativo = true) => ({ categoriaId, setorProducaoId, ativo });
// A loja de exemplo: lanches na chapa, bebidas sem setor (não vão à cozinha), uma bebida no bar e sobremesas no setor apagado.
const produtos = [
  p(LANCHES, CHAPA),
  p(LANCHES, CHAPA),
  p(LANCHES, CHAPA),
  p(LANCHES, null),
  p(BEBIDAS, null),
  p(BEBIDAS, null),
  p(BEBIDAS, BAR),
  p(BEBIDAS, CHAPA, false), // inativo: não conta
  p(SOBREMESAS, APAGADO), // setor que não existe mais: conta como "sem setor"
];

caso('sem categoria: a maioria da loja inteira', () => {
  // chapa 3 × sem setor 4 (1 lanche, 2 bebidas, 1 sobremesa) × bar 1 → sem setor
  assert.equal(setorDoProdutoNovo(produtos, setores), '');
  assert.equal(setorDoProdutoNovo(produtos.slice(0, 4), setores, null), CHAPA);
});

caso('com categoria: a maioria DELA vence a da loja', () => {
  assert.equal(setorDoProdutoNovo(produtos, setores, LANCHES), CHAPA);
  assert.equal(setorDoProdutoNovo([...produtos, p(BEBIDAS, BAR), p(BEBIDAS, BAR)], setores, BEBIDAS), BAR);
});

caso('a categoria sem setor (as bebidas que não vão à cozinha) continua sem setor', () => {
  assert.equal(setorDoProdutoNovo(produtos, setores, BEBIDAS), '');
});

caso('a categoria ainda sem produto segue a loja inteira', () => {
  assert.equal(setorDoProdutoNovo(produtos, setores, NOVA), '');
  assert.equal(setorDoProdutoNovo(produtos.slice(0, 4), setores, NOVA), CHAPA);
});

caso('o produto inativo não conta e o setor apagado conta como "sem setor"', () => {
  assert.equal(setorDoProdutoNovo([p(LANCHES, BAR, false), p(LANCHES, MONTAGEM)], setores, LANCHES), MONTAGEM);
  assert.equal(setorDoProdutoNovo(produtos, setores, SOBREMESAS), '');
  assert.equal(setorDoProdutoNovo([p(LANCHES, APAGADO), p(LANCHES, APAGADO), p(LANCHES, BAR)], setores, LANCHES), '');
  // A categoria só com inativos é "sem produto": segue a loja inteira.
  assert.equal(setorDoProdutoNovo([p(LANCHES, BAR, false), p(BEBIDAS, MONTAGEM)], setores, LANCHES), MONTAGEM);
});

caso('no empate: um setor vence o "sem setor"; entre setores, o de menor id (a mesma ordem do servidor)', () => {
  assert.equal(setorDoProdutoNovo([p(LANCHES, null), p(LANCHES, MONTAGEM)], setores, LANCHES), MONTAGEM);
  assert.equal(setorDoProdutoNovo([p(LANCHES, MONTAGEM), p(LANCHES, null)], setores, LANCHES), MONTAGEM);
  assert.equal(setorDoProdutoNovo([p(LANCHES, MONTAGEM), p(LANCHES, BAR)], setores, LANCHES), BAR);
  assert.equal(setorDoProdutoNovo([p(LANCHES, BAR), p(LANCHES, MONTAGEM)], setores, LANCHES), BAR);
});

caso('a loja sem produto nenhum, ou sem setores cadastrados: sem setor', () => {
  assert.equal(setorDoProdutoNovo([], setores), '');
  assert.equal(setorDoProdutoNovo([], setores, LANCHES), '');
  assert.equal(setorDoProdutoNovo([p(LANCHES, CHAPA)], []), '');
});

caso('Cadastros › Cardápio: o produto novo abre com o setor dos outros e o "nenhum" vai como null', () => {
  const t = readFileSync(join(src, 'app', 'produtos', 'page.tsx'), 'utf8');
  assert.match(t, /from '@\/lib\/setor-do-produto-novo'/);
  assert.match(t, /setorAutomatico\.current = setorDoProdutoNovo\(produtos \?\? \[\], setores\);/);
  assert.match(t, /setF\(\{ \.\.\.vazio\(\), setorProducaoId: setorAutomatico\.current \}\);/);
  // a troca de categoria do produto novo refaz o setor, só se a pessoa não escolheu outro
  assert.match(t, /!editId && 'categoriaId' in patch && !\('setorProducaoId' in patch\) && s\.setorProducaoId === setorAutomatico\.current/);
  assert.match(t, /const auto = setorDoProdutoNovo\(produtos \?\? \[\], setores, prox\.categoriaId \|\| null\);/);
  assert.match(t, /setorProducaoId: f\.setorProducaoId \|\| \(editId \? undefined : null\),/);
});

caso('o servidor: a mesma régua, e só com o campo ausente', () => {
  let svc = null;
  try {
    svc = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'produto', 'produto.service.ts'), 'utf8');
  } catch {
    // imagem só do frontend: o CI (repositório inteiro) confere
  }
  if (svc === null) return;
  const consulta = svc.slice(svc.indexOf('private async setorDosOutrosProdutos'), svc.indexOf('async criar('));
  assert.ok(consulta.length > 0, 'a função setorDosOutrosProdutos não foi achada antes do criar');
  assert.match(consulta, /left join setor s on s\.id = p\.setor_producao_id and s\.tenant_id = p\.tenant_id and s\.deleted_at is null/);
  assert.match(consulta, /and p\.ativo is not false/);
  assert.match(consulta, /select setor from ativos where categoria_id = \$\{cat\}::uuid\s+union all\s+select setor from ativos where not exists \(select 1 from ativos where categoria_id = \$\{cat\}::uuid\)/);
  assert.match(consulta, /order by count\(\*\) desc, setor nulls last/);
  assert.match(svc, /dto\.setorProducaoId !== undefined \|\| dto\.vaiParaProducao === false/);
});

console.log(`check:setor-do-produto-novo — ${n} conferências ok`);
