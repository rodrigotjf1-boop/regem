// A FORMA DE PAGAR no "O que mudou" da gaveta do pedido (C14 P2 — `mockups/regem-forma-pagamento-cpf.html`, vista "Via,
// entregador e painel", aprovado pelo dono em 01/12/2026). Confere:
//   1) a regra pura `src/lib/forma-na-alteracao.ts`: a linha de → para, o detalhe para quem entrega (nada a cobrar, o Pix
//      pago, a maquininha) e o pedaço do histórico; a alteração de antes (sem a forma) não mostra nada;
//   2) o quadro (`alteracao-do-pedido.tsx`) mostra a linha e o resumo do histórico (`pedido-alterado.ts`) a leva.
// Uso: npm run check:forma-alterada
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-forma-alterada-'));
try {
  writeFileSync(
    join(tmp, 'forma-na-alteracao.mjs'),
    ts.transpileModule(readFileSync(join(src, 'lib', 'forma-na-alteracao.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const { linhaDaForma, resumoDaForma } = await import(pathToFileURL(join(tmp, 'forma-na-alteracao.mjs')).href);
  const so = (s) => String(s).replace(/\s/g, ' ');

  // dinheiro → cartão: a maquininha
  assert.deepEqual(linhaDaForma({ de: 'Dinheiro (troco para R$ 100,00)', para: 'Cartão (maquininha)', maquininha: true }), {
    de: 'Dinheiro (troco para R$ 100,00)',
    para: 'Cartão (maquininha)',
    detalhe: 'o entregador leva a maquininha',
  });
  // o Pix agora cobrindo tudo: nada a cobrar
  const tudo = linhaDaForma({ de: 'Dinheiro', para: 'Pix', pix: 53, nadaACobrar: true });
  assert.equal(tudo.para, 'Pix');
  assert.equal(so(tudo.detalhe), 'Pix de R$ 53,00 pago: nada a cobrar na entrega');
  // parte no Pix + o resto em dinheiro
  assert.equal(so(linhaDaForma({ de: 'Dinheiro', para: 'Pix R$ 20,00 + Dinheiro R$ 33,00', pix: 20 }).detalhe), 'Pix de R$ 20,00 pago; o resto na entrega');
  // duas formas na porta, sem Pix
  assert.equal(linhaDaForma({ de: 'Dinheiro', para: 'Cartão (maquininha) R$ 30,00 + Dinheiro R$ 23,00', maquininha: true }).detalhe, 'o entregador leva a maquininha');
  // sem detalhe e sem "de"
  assert.deepEqual(linhaDaForma({ de: '', para: 'Dinheiro' }), { de: '—', para: 'Dinheiro', detalhe: null });
  // a alteração de antes (sem a forma) e o lixo: nada
  for (const v of [null, undefined, {}, { de: 'x', para: '' }, { de: 'x', para: 3 }]) assert.equal(linhaDaForma(v), null);
  assert.equal(resumoDaForma({ de: 'Dinheiro', para: 'Cartão (maquininha)' }), 'pagamento: Cartão (maquininha)');
  assert.equal(resumoDaForma(null), null);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// ── 2) quem usa ─────────────────────────────────────────────────────────────────────────────────────────────────
const quadro = readFileSync(join(src, 'components', 'delivery', 'alteracao-do-pedido.tsx'), 'utf8');
assert.match(quadro, /linhaDaForma\(m\.pagamento\)/, 'o quadro "O que mudou" monta a linha da forma');
assert.match(quadro, /data-alteracao-forma/, 'o quadro mostra a linha da forma');
const lib = readFileSync(join(src, 'lib', 'pedido-alterado.ts'), 'utf8');
assert.match(lib, /resumoDaForma\(m\.pagamento\)/, 'o resumo do histórico leva a forma');
assert.match(lib, /pagamento\?: FormaNaMudanca/, 'a mudança tem a forma');

console.log('check:forma-alterada ok — a linha da forma, o detalhe para quem entrega e o histórico');
