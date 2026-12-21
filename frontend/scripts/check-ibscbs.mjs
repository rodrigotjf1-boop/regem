// A sugestão do cClassTrib (IBS/CBS) vive em DOIS arquivos — `src/lib/ibscbs-classificacao.ts` (a tela mostra "Automático —
// 200047") e `backend/src/modules/fiscal/ibscbs-classificacao.ts` (a nota usa) — e os dois têm de dar a MESMA resposta. Este
// script transpila os dois com o TypeScript do projeto, roda os mesmos casos e falha se algum diferir; depois confere as
// respostas que importam e a lista aceita.
// Uso: npm run check:ibscbs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-ibscbs-'));
const carregar = async (origem, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts.transpileModule(readFileSync(origem, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};

const NCMS = ['', null, '21069090', '2106.90.90', '22030000', '2204', '22089000', '22021000', '22011000', '2209', '19059090', '220', '0'];
const CSOSNS = [null, '102', '500'];
const LIGACOES = [{}, { fichaId: 'f' }, { itemId: 'i' }, { fichaId: 'f', itemId: 'i' }];

try {
  const tela = await carregar(join(aqui, '..', 'src', 'lib', 'ibscbs-classificacao.ts'), 'tela.mjs');
  let servidor = null;
  try {
    servidor = await carregar(join(aqui, '..', '..', 'backend', 'src', 'modules', 'fiscal', 'ibscbs-classificacao.ts'), 'servidor.mjs');
  } catch (e) {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui. A regra da tela é conferida do mesmo jeito.
    console.log('  (o arquivo do servidor não está nesta cópia — só a tela é conferida)');
  }
  let n = 0;
  if (servidor) {
    assert.deepEqual([...tela.CCLASSTRIB_ACEITOS], [...servidor.CCLASSTRIB_ACEITOS], 'a lista aceita difere');
    for (const ncm of NCMS)
      for (const csosn of CSOSNS)
        for (const l of LIGACOES) {
          const p = { ncm, csosn, ...l };
          assert.equal(tela.sugestaoCClassTrib(p), servidor.sugestaoCClassTrib(p), `difere em ${JSON.stringify(p)}`);
          n++;
        }
  }
  assert.equal(tela.sugestaoCClassTrib({ ncm: '22030000', fichaId: 'f' }), '000001'); // a alcoólica vence a ficha
  assert.equal(tela.sugestaoCClassTrib({ ncm: '21069090', fichaId: 'f' }), '200047');
  assert.equal(tela.sugestaoCClassTrib({ ncm: '22021000' }), '000001');
  assert.equal(tela.sugestaoCClassTrib({ ncm: '21069090' }), '200047');
  for (const c of tela.CCLASSTRIB_ACEITOS) assert.ok(tela.ROTULO_CCLASSTRIB[c], `sem rótulo: ${c}`);
  console.log(`check:ibscbs ok — ${n} casos iguais na tela e no servidor`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
