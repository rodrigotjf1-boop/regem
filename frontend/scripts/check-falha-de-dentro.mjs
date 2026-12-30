// A falha de dentro do servidor não vai crua à tela (ERR-2093). O filtro da API (`backend/src/common/telemetria-exception.filter.ts`) cobre toda
// falha inesperada com a mesma frase e o código `INTERNAL_ERROR`; ela não diz nada a quem lê, e quem sabe o que não deu é a tela. O jeito antigo
// só olhava a falta de código, que nunca acontece, e os roteiros simulavam a falha sem ele: passavam, e a loja lia "Ocorreu um erro interno.".
// Uso: npm run check:falha-de-dentro
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..');
const src = join(front, 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-falha-'));
let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const arquivos = (dir, termina) =>
  readdirSync(dir).flatMap((nome) => {
    if (nome === 'node_modules') return [];
    const cheio = join(dir, nome);
    return statSync(cheio).isDirectory() ? arquivos(cheio, termina) : termina.test(nome) ? [cheio] : [];
  });

try {
  const api = readFileSync(join(src, 'lib', 'api.ts'), 'utf8').replace(/\r\n/g, '\n');
  const pedaco = api.match(/export const FALHA_DE_DENTRO = [\s\S]*?\nexport function handleApiError\([\s\S]*?\n\}\n/);
  assert.ok(pedaco, 'não achei `FALHA_DE_DENTRO` seguida de `handleApiError` em src/lib/api.ts');
  writeFileSync(join(tmp, 'frase.mjs'), ts.transpileModule(pedaco[0], { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
  const { FALHA_DE_DENTRO, handleApiError } = await import(pathToFileURL(join(tmp, 'frase.mjs')).href);

  caso('a frase que a tela conhece é a que o servidor escreve', () => {
    const filtro = readFileSync(join(front, '..', 'backend', 'src', 'common', 'telemetria-exception.filter.ts'), 'utf8');
    assert.ok(filtro.includes(`message: '${FALHA_DE_DENTRO}'`), `o filtro do servidor não escreve "${FALHA_DE_DENTRO}"`);
  });
  caso('a falha de dentro sai com a frase de quem chamou; sem ela, com a de sempre', () => {
    assert.equal(handleApiError(new Error(FALHA_DE_DENTRO), 'Não consegui ler os prazos.'), 'Não consegui ler os prazos.');
    assert.equal(handleApiError(new Error(FALHA_DE_DENTRO)), 'Não foi possível concluir. Tente de novo.');
  });
  caso('o motivo do serviço continua chegando inteiro, também numa falha 5xx', () => {
    assert.equal(handleApiError(new Error('A IA não respondeu. Tente de novo.'), 'Não consegui.'), 'A IA não respondeu. Tente de novo.');
    assert.equal(handleApiError(new Error(''), 'Não consegui.'), 'Não consegui.');
    assert.equal(handleApiError('qualquer coisa', 'Não consegui.'), 'Não consegui.');
  });

  caso('nenhum cliente da tela olha só a falta de código', () => {
    const antigos = arquivos(src, /\.(ts|tsx)$/).filter((a) => /\.status >= 500 && !\w+\??\.code\b/.test(readFileSync(a, 'utf8')));
    assert.deepEqual(antigos.map((a) => relative(front, a)), [], 'use `status >= 500 && (!corpo?.code || corpo.code === \'INTERNAL_ERROR\')`');
  });
  caso('nenhum roteiro simula a falha de dentro sem o código que o servidor manda', () => {
    const semCodigo = (t) => (t.match(/\{ statusCode: [^{}]*message: '(?:Internal server error|Ocorreu um erro interno\.)'[^{}]*\}/g) ?? []).some((corpo) => !/\bcode: /.test(corpo));
    const antigos = arquivos(join(front, 'roteiros'), /\.mjs$/).filter((a) => semCodigo(readFileSync(a, 'utf8')));
    assert.deepEqual(antigos.map((a) => relative(front, a)), [], 'a falha simulada leva `code: \'INTERNAL_ERROR\'` e a frase do servidor');
  });
  console.log(`check:falha-de-dentro ok (${n} casos)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
