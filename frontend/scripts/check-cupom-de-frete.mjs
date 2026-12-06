// O CUPOM DE FRETE NO CARDÁPIO — auditoria de Promoções R1b, PROMO-R1-45 (06/12/2026). O servidor só aceita (e só reserva o uso
// de) um cupom de frete grátis quando ele tira uma taxa de entrega que existe (`cupomDeFreteSemEfeito` em
// `backend/src/modules/cardapio/regras-do-cupom.ts`); sem o tipo e a taxa, a sugestão e o "Aplicar" mostravam o cupom de frete
// como aplicável na retirada e na entrega que já sai sem taxa. Confere que a tela manda:
//   1) no "Aplicar" (POST .../cupom), o tipo escolhido (entrega × retirada);
//   2) na sugestão (GET .../cupons-disponiveis), o tipo e a taxa SEM o cupom — e nenhuma taxa enquanto ela não se conhece
//      (sem bairro/localização) ou com um cupom de frete já aplicado (a taxa da tela já sairia zerada por ele);
//   3) a sugestão relê quando o tipo ou a taxa mudam, e só a resposta da leitura mais nova entra (V64).
// Uso: npm run check:cupom-de-frete
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const api = readFileSync(join(src, 'lib', 'api.ts'), 'utf8');
const tela = readFileSync(join(src, 'components', 'loja', 'cardapio', 'use-cardapio.ts'), 'utf8');

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

caso('a API manda o tipo no "Aplicar" e o tipo/taxa na sugestão', () => {
  assert.match(api, /JSON\.stringify\(\{ codigo, subtotal, telefone, clienteToken, tipo \}\)/);
  assert.match(api, /&tipo=\$\{frete\.tipo\}\$\{frete\.taxa != null \? `&taxa=\$\{frete\.taxa\}` : ''\}/);
});

caso('o "Aplicar" leva o tipo escolhido (retirada = sem efeito para o cupom de frete)', () => {
  assert.match(tela, /const tipo = entregaSel \? 'entrega' : 'retirada';/);
  assert.match(tela, /cardapioCupomValidar\(token, cod, total, chk\.telefone, getClienteToken\(token\) \|\| undefined, tipo\)/);
});

caso('a sugestão leva a taxa SEM o cupom, e nenhuma enquanto não se conhece', () => {
  assert.match(tela, /const tipoDaSugestao = entregaSel \? 'entrega' : 'retirada';/);
  assert.match(
    tela,
    /const taxaDaSugestao = !entregaSel \|\| taxaPendente \|\| \(cupomOk\?\.valido && cupomOk\.freteGratis\) \? null : taxa;/,
  );
  assert.match(tela, /cardapioCuponsDisponiveis\(token, soNumeros\(chk\.telefone\), Math\.round\(total\), \{ tipo: tipoDaSugestao, taxa: taxaDaSugestao \}\)/);
});

caso('a sugestão relê com o tipo e a taxa, e só a leitura mais nova entra', () => {
  assert.match(tela, /\[checkoutAberto, menu, token, chk\.telefone, total, tipoDaSugestao, taxaDaSugestao\]/);
  assert.match(tela, /\.then\(\(l: any\) => vale && setCuponsSugeridos/);
  assert.match(tela, /\.catch\(\(\) => vale && setCuponsSugeridos\(\[\]\)\)/);
});

console.log(`check:cupom-de-frete — ${n} verificações ok`);
