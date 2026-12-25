// O PREÇO QUE A TELA DO PRODUTO ANUNCIA — auditoria de Promoções R1b, PROMO-R1-33 (06/12/2026). Confere:
//   1) a regra pura (`components/loja/cardapio/preco-anunciado.ts`): com variação escolhida, o preço dela sem "de"; sem escolha,
//      o menor entre as variações, sem "de"; sem variação, o preço e o "de" do servidor — o mesmo que o servidor cobra
//      (`precoAnunciado` em `backend/src/common/preco-promocional.ts`);
//   2) a tela do produto usa essa regra no topo (os quatro modelos), no "-N%" e no preço da sacola (a linha da sacola sai de
//      `escolhas-do-produto.ts`, que chama a mesma regra) — nenhum `sel.precoDe` / `sel.precoVenda` lido direto (era o que
//      mostrava "de R$ 30 por R$ 20" e mandava R$ 35 para a sacola).
// Uso: npm run check:preco-anunciado
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'loja', 'cardapio');
const tmp = mkdtempSync(join(tmpdir(), 'check-preco-anunciado-'));
const js = ts.transpileModule(readFileSync(join(raiz, 'preco-anunciado.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
writeFileSync(join(tmp, 'preco-anunciado.mjs'), js);
const { precoNaTela } = await import(pathToFileURL(join(tmp, 'preco-anunciado.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// O cenário do PDF: R$ 30, promocional R$ 20, uma variação obrigatória de R$ 35.
const doPdf = { precoVenda: 20, precoDe: 30, variacoes: [{ id: 'v1', nome: 'Única', precoVenda: 35 }] };
caso('variação escolhida: o preço dela, sem "de" (antes, "de R$ 30 por R$ 20" com R$ 35 na sacola)', () => {
  assert.deepEqual(precoNaTela(doPdf, doPdf.variacoes[0]), { precoVenda: 35, precoDe: null });
});
caso('sem escolha: o menor preço entre as variações, sem "de"', () => {
  assert.deepEqual(precoNaTela(doPdf), { precoVenda: 35, precoDe: null });
  assert.deepEqual(precoNaTela({ precoVenda: 20, precoDe: 30, variacoes: [{ precoVenda: 40 }, { precoVenda: '32.5' }, { precoVenda: 'x' }] }), {
    precoVenda: 32.5,
    precoDe: null,
  });
});
caso('sem variação: o preço e o "de" do servidor (a promoção que vale)', () => {
  assert.deepEqual(precoNaTela({ precoVenda: 20, precoDe: 30, variacoes: [] }), { precoVenda: 20, precoDe: 30 });
  assert.deepEqual(precoNaTela({ precoVenda: 15, precoDe: null }), { precoVenda: 15, precoDe: null });
  assert.deepEqual(precoNaTela(null), { precoVenda: 0, precoDe: null });
});

const tela = readFileSync(join(raiz, 'produto.tsx'), 'utf8');
const linhaDaSacola = readFileSync(join(raiz, 'escolhas-do-produto.ts'), 'utf8');
caso('a tela do produto usa a regra no topo, no "-N%" e na sacola', () => {
  assert.match(tela, /import \{ precoNaTela \} from '\.\/preco-anunciado'/);
  assert.match(tela, /const anunciado = precoNaTela\(sel, variacao\)/);
  assert.match(tela, /const linha = linhaDaSacola\(sel, /);
  assert.match(tela, /brl\(linha\.preco \* qtd\)/, 'o botão mostra o preço da linha que vai para a sacola');
  assert.match(linhaDaSacola, /let preco = precoNaTela\(produto, variacao\)\.precoVenda/);
  assert.doesNotMatch(linhaDaSacola, /produto\??\.precoVenda|produto\??\.precoDe/, 'preço lido direto do produto na linha da sacola');
  assert.match(tela, /pctDesconto\(anunciado\)/);
  assert.doesNotMatch(tela, /sel\??\.precoDe|sel\??\.precoVenda|<Preco p=\{sel\}/, 'preço lido direto do produto na tela');
  assert.equal((tela.match(/<Preco p=\{anunciado\} \/>/g) ?? []).length, 2);
  assert.equal((tela.match(/anunciado\.precoDe != null && <s>\{brl\(anunciado\.precoDe\)\}<\/s>/g) ?? []).length, 2);
});

console.log(`check:preco-anunciado — ${n} verificações ok`);
