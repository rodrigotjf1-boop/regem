// Confere o selo da situação das IMPRESSORAS em Configurações › Equipamentos (`src/components/equipamentos/equipamento.ts`).
// IMP-R1-25 da auditoria da Impressão (28/11/2026): quando a leitura do estado falhava, o mapa de estados virava vazio e a
// impressora sem papel passava a selo verde "ativo". Agora a falha sem leitura anterior marca o mapa (`ESTADO_NAO_LIDO`) e a
// impressora sai "estado não lido" (aviso), nunca "ativo".
// Uso: npm run check:equipamentos
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-equipamentos-'));
const transpilar = (caminho, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  transpilar(join(src, 'lib', 'ponte-do-chat.ts'), 'ponte-do-chat.mjs');
  transpilar(join(src, 'components', 'equipamentos', 'equipamento.ts'), 'equipamento.mjs', [["'@/lib/ponte-do-chat'", "'./ponte-do-chat.mjs'"]]);
  const E = await import(pathToFileURL(join(tmp, 'equipamento.mjs')).href);
  const impressora = { id: 'imp-1', tipo: 'impressora', ativo: true, pareado: true };

  caso('impressora sem papel na última leitura: selo crítico', () => {
    const s = E.seloDe(impressora, { 'imp-1': { estado: 'sem_papel' } }, [impressora]);
    assert.equal(s.tom, 'critico');
    assert.equal(s.rotulo, 'sem papel');
  });
  caso('a leitura do estado falhou sem leitura anterior: "estado não lido", nunca o verde "ativo"', () => {
    const estado = { [E.ESTADO_NAO_LIDO]: true };
    assert.equal(E.situacaoDe(impressora, estado, [impressora]), 'atencao');
    assert.deepEqual(E.seloDe(impressora, estado, [impressora]), { tom: 'aviso', rotulo: 'estado não lido' });
  });
  caso('impressora que respondeu pronta: ativo (a leitura vale)', () => {
    assert.equal(E.situacaoDe(impressora, { 'imp-1': { estado: 'pronta' } }, [impressora]), 'ativo');
  });

  console.log(`\ncheck:equipamentos — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
