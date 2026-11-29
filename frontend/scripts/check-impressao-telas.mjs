// Telas da impressão — auditoria de Impressão, rodada 2 (29/11/2026).
//  IMP-R2-15: a prévia da linha agrupada ("Junto do de cima") segue a regra do papel (`src/lib/previa-agrupada.ts`): Normal,
//             sem negrito, e o 3º campo agrupado em sequência sai na linha dele (antes a prévia mostrava negrito/ampliado e
//             trocava o telefone pelo endereço, enquanto o papel imprimia os três).
//  IMP-R2-16: o selo da impressora em Equipamentos só aceita a leitura de estado MAIS NOVA (a de antes, chegando por último
//             com "pronta", pintava de verde a impressora sem papel).
// Uso: npm run check:impressao-telas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-impressao-telas-'));
const carregar = async (origem, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts.transpileModule(readFileSync(origem, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2017 },
    }).outputText,
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};
let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const { juntarNaLinhaDeCima, NIVEL_NORMAL } = await carregar(join(src, 'lib', 'previa-agrupada.ts'), 'previa-agrupada.mjs');
  const linha = (txt, extra = {}) => ({ txt, bold: true, lvl: 3, align: 'esquerda', ...extra });

  caso('IMP-R2-15: dois campos agrupados viram UMA linha, Normal e sem negrito (como o @LR do papel)', () => {
    const out = [linha('ANA CLIENTE')];
    assert.equal(juntarNaLinhaDeCima(out, '(21) 99999-0000', true), true);
    assert.deepEqual(out, [{ txt: 'ANA CLIENTE', dir: '(21) 99999-0000', bold: false, lvl: NIVEL_NORMAL, align: 'esquerda' }]);
  });

  caso('IMP-R2-15: o 3º campo agrupado em sequência NÃO troca o 2º — sai na linha dele, como no papel', () => {
    const out = [linha('ANA CLIENTE')];
    juntarNaLinhaDeCima(out, '(21) 99999-0000', true);
    assert.equal(juntarNaLinhaDeCima(out, 'Rua das Laranjeiras, 120', true), false);
    assert.equal(out[0].dir, '(21) 99999-0000');
  });

  caso('IMP-R2-15: campo de cima com várias linhas (ou nenhum) não agrupa — o servidor também não', () => {
    const out = [linha('1x X-SALADA'), linha('   BACON')];
    assert.equal(juntarNaLinhaDeCima(out, 'Mesa 4', false), false);
    assert.equal(out[1].dir, undefined);
    assert.equal(juntarNaLinhaDeCima([], 'Mesa 4', true), false);
  });

  caso('IMP-R2-15: a prévia do perfil usa a regra compartilhada (sem o negrito "anterior.bold || c.negrito")', () => {
    const tela = readFileSync(join(src, 'components', 'impressao', 'perfis-cupom.tsx'), 'utf8');
    assert.match(tela, /juntarNaLinhaDeCima\(out, mock\[0\], anteriorSimples\)/);
    assert.doesNotMatch(tela, /anterior\.bold = anterior\.bold \|\| c\.negrito/);
  });

  caso('IMP-R2-16: a leitura do estado das impressoras passa pelo "só a mais nova vale"', () => {
    const tela = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(tela, /const lerEstadoUm = useRef\(soAMaisNova\(\)\)\.current/);
    assert.match(tela, /lerEstadoUm\(\s*\(\) => api\.impressorasEstado\(\)/);
    assert.doesNotMatch(tela, /api\s*\.impressorasEstado\(\)\s*\.then/);
  });

  const { soAMaisNova } = await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura-mais-nova.mjs');
  // Duas leituras em voo: a de ANTES (pronta) chega por último — o selo fica com a mais nova (sem papel).
  const ler = soAMaisNova();
  let selo = null;
  let soltaAntiga;
  const antiga = ler(() => new Promise((r) => (soltaAntiga = r)), (v) => (selo = v));
  const nova = ler(() => Promise.resolve('sem_papel'), (v) => (selo = v));
  await nova;
  soltaAntiga('pronta');
  await antiga;
  caso('IMP-R2-16: a resposta antiga ("pronta") que chega depois não troca o selo "sem papel"', () => {
    assert.equal(selo, 'sem_papel');
  });

  console.log(`\ncheck:impressao-telas — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
