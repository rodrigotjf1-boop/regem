// O PREÇO NO BALCÃO × O PREÇO NO CARDÁPIO DIGITAL vive em DOIS arquivos (mig 609, decisões P-1 a P-11) — `src/lib/preco-do-canal.ts`
// (a tela mostra, confere e decide o que mandar) e `backend/src/common/preco-do-canal.ts` (o servidor grava e cobra) — e os dois
// têm de dar a MESMA resposta (V40). Este script transpila os dois com o TypeScript do projeto (no do servidor, o `@nestjs/common`,
// o `drizzle-orm` e a promoção trocados por peças mínimas: só as funções puras entram na comparação), roda os mesmos casos em cada
// um e falha se algum diferir; depois confere o `precoQueMudou` (P-6: só o que a pessoa mudou vai ao servidor) e que as telas usam
// a regra em vez de escrever a conta de novo.
// Uso: npm run check:preco-do-canal
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-preco-do-canal-'));
const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const carregar = async (texto, nome) => {
  writeFileSync(join(tmp, nome), transpilar(texto));
  return import(pathToFileURL(join(tmp, nome)).href);
};

// As peças mínimas do servidor: a recusa vira um erro com o status 400, o `sql` não é usado nas funções comparadas.
const PECAS = [
  "export class BadRequestException extends Error { constructor(m) { super(m); this.status = 400; } }",
  'export const sql = Object.assign(() => null, { raw: (t) => t });',
  'export const precoAnunciado = () => null;',
  'export const precoComPromocao = (base) => ({ preco: base });',
  'export const recusaDoParDePrecos = () => null;',
].join('\n');
const servidorSemDependencias = (texto) => {
  const semImports = texto
    .replace(/^import \{ BadRequestException \} from '@nestjs\/common';$/m, '')
    .replace(/^import \{ sql, type SQL \} from 'drizzle-orm';$/m, 'type SQL = unknown;')
    .replace(/^import \{ precoAnunciado, precoComPromocao, recusaDoParDePrecos \} from '\.\/preco-promocional';$/m, '');
  // Os imports mudaram de forma: a troca não pode sumir calada (o servidor carregaria o pacote de verdade ou nem carregaria).
  assert.doesNotMatch(semImports, /^import /m, 'import novo em backend/src/common/preco-do-canal.ts: atualize as peças deste check');
  return `${PECAS}\n${semImports}`;
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const recusaDoServidor = (servidor, valor) => {
  try {
    servidor.precoCardapioDoPedido(valor);
    return null;
  } catch (e) {
    assert.equal(e?.status, 400, `o servidor recusou ${JSON.stringify(valor)} sem 400: ${e}`);
    return e.message;
  }
};

// Os valores que chegam: o número do servidor, o texto do `numeric`, o campo da tela (vírgula, espaços, vazio, lixo).
const VALORES = [
  undefined, null, '', '   ', 0, '0', '0,00', -1, '-5', 0.01, '0,01', 19.9, '19,90', ' 19,90 ', '19.90', 25, '25.00', '25,5',
  '19,999', 19.999, 999999.99, '999999,99', 1000000, '1000000', 'abc', '12a', NaN, Infinity, '1e3', true,
];
const CANAIS = [undefined, null, '', 'cardapio', 'manual', 'ifood', '99food', 'gogem', 'totem', 'cw', 'balcao', 'whatsapp'];
const TIPOS = [undefined, null, '', 'entrega', 'retirada', 'consumo', 'mesa', 'delivery'];

try {
  const tela = await carregar(readFileSync(join(src, 'lib', 'preco-do-canal.ts'), 'utf8'), 'tela.mjs');
  let servidor = null;
  try {
    const servidorTs = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'common', 'preco-do-canal.ts'), 'utf8');
    servidor = await carregar(servidorSemDependencias(servidorTs), 'servidor.mjs');
  } catch (e) {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui. A regra da tela é conferida do mesmo jeito.
    // No CI o repositório vem inteiro: ali a falta do arquivo é erro (a comparação não pode sumir calada).
    if (e?.code !== 'ENOENT' || process.env.CI) throw e;
    console.log('  · servidor fora desta pasta: confere só a regra da tela');
  }

  if (servidor) {
    caso('o canal do pedido do Delivery é o mesmo na tela e no servidor, em todo canal × tipo', () => {
      for (const canal of CANAIS)
        for (const tipo of TIPOS)
          assert.equal(tela.canalDoPedidoDoDelivery(canal, tipo), servidor.canalDoPedidoDoDelivery(canal, tipo), `canal ${canal} · tipo ${tipo}`);
    });
    caso('o preço que o cardápio digital cobra é o mesmo na tela e no servidor (P-3: vazio = o do balcão)', () => {
      for (const balcao of VALORES)
        for (const cardapio of VALORES)
          assert.equal(
            tela.precoNoCardapioDigital(balcao, cardapio),
            servidor.precoBaseDoCanal('cardapio', balcao, cardapio),
            `balcão ${JSON.stringify(balcao)} · cardápio ${JSON.stringify(cardapio)}`,
          );
    });
    caso('a tela recusa o preço do cardápio exatamente quando o servidor recusa (P-11), com a mesma frase no zero, no teto e nas casas', () => {
      for (const v of VALORES) {
        const daTela = tela.recusaDoPrecoNoCardapio(v);
        const doServidor = recusaDoServidor(servidor, v);
        assert.equal(daTela === null, doServidor === null, `${JSON.stringify(v)}: tela ${JSON.stringify(daTela)} × servidor ${JSON.stringify(doServidor)}`);
        if (daTela && !/inválido/.test(daTela)) assert.equal(daTela, doServidor, `a frase de ${JSON.stringify(v)}`);
      }
    });
    caso('o que a tela manda ao editar (precoQueMudou) o servidor aceita, sempre que a tela não recusou', () => {
      for (const agora of VALORES)
        for (const antes of ['25.00', null, '19.90']) {
          if (tela.recusaDoPrecoNoCardapio(agora) !== null) continue;
          const vai = tela.precoQueMudou(agora, antes);
          if (vai === undefined) continue;
          assert.equal(recusaDoServidor(servidor, vai), null, `${JSON.stringify(agora)} sobre ${antes} mandaria ${JSON.stringify(vai)}`);
        }
    });
  }

  caso('precoQueMudou: só o que a pessoa mudou vai (P-6)', () => {
    assert.equal(tela.precoQueMudou('25', '25'), undefined, 'igual: não vai');
    assert.equal(tela.precoQueMudou('25,00', '25.00'), undefined, 'a vírgula da tela e o texto do banco: igual');
    assert.equal(tela.precoQueMudou(25, '25.00'), undefined, 'o número e o texto: igual');
    assert.equal(tela.precoQueMudou('', '25'), null, 'esvaziado agora: vai null (vale o do balcão)');
    assert.equal(tela.precoQueMudou('  ', '25.00'), null, 'só espaços = vazio');
    assert.equal(tela.precoQueMudou('', null), undefined, 'vazio sobre vazio: não vai');
    assert.equal(tela.precoQueMudou('', ''), undefined);
    assert.equal(tela.precoQueMudou('abc', '25'), undefined, 'erro de digitação não apaga o guardado');
    assert.equal(tela.precoQueMudou('26', '25'), 26, 'mudou: vai o novo');
    assert.equal(tela.precoQueMudou('26,50', '25.00'), 26.5);
    assert.equal(tela.precoQueMudou('19,90', null), 19.9, 'o cardápio que seguia o balcão ganha preço próprio');
  });
  caso('canalDoPedidoDoDelivery: o cardápio e a entrega lançada à mão = o cardápio; o resto, o balcão (P-2, P-8)', () => {
    assert.equal(tela.canalDoPedidoDoDelivery('cardapio', 'retirada'), 'cardapio');
    assert.equal(tela.canalDoPedidoDoDelivery('manual', 'entrega'), 'cardapio');
    assert.equal(tela.canalDoPedidoDoDelivery('manual', 'retirada'), 'balcao');
    assert.equal(tela.canalDoPedidoDoDelivery('ifood', 'entrega'), 'balcao');
    assert.equal(tela.canalDoPedidoDoDelivery('99food', 'entrega'), 'balcao');
  });

  const ler = (...partes) => readFileSync(join(src, ...partes), 'utf8');
  caso('as telas usam a regra em vez de escrever a conta de novo', () => {
    const produtos = ler('app', 'produtos', 'page.tsx');
    assert.match(produtos, /precoQueMudou\(f\.precoVenda, valoresAntes\.current\.precoVenda\)/, 'Cadastros › Cardápio: o balcão pelo precoQueMudou');
    assert.match(produtos, /precoQueMudou\(f\.precoCardapio, valoresAntes\.current\.precoCardapio\)/, 'Cadastros › Cardápio: o cardápio pelo precoQueMudou');
    assert.match(ler('components', 'delivery', 'novo-pedido.tsx'), /canalDoPedidoDoDelivery\('manual', tipo\)/, 'o pedido manual pelo canal da regra');
    assert.match(ler('components', 'delivery', 'pedido-detalhe.tsx'), /canalDoPreco=\{canalDoPedidoDoDelivery\(p\.canal, p\.tipo\)\}/, 'o item acrescentado pelo canal do pedido');
    for (const arq of [['components', 'delivery', 'novo-pedido.tsx'], ['components', 'delivery', 'pedido-detalhe.tsx']])
      assert.doesNotMatch(ler(...arq), /canal\s*===\s*'manual'\s*&&\s*\w*\.?tipo\s*===\s*'entrega'/, `regra do canal escrita à mão em ${arq.join('/')}`);
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`check:preco-do-canal — ${n} verificações ok`);
