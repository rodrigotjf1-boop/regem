// Confere a aba Contagem do Estoque — auditoria do Estoque, rodada 1 (3º PDF, "Regem_Estoque_R1_c5dbae1", 06/12/2026):
// - decisão "Reenvio após exclusão de lista" (a recomendada): o 409 `LISTA_EXCLUIDA` mostra o aviso e esquece a chave pendente —
//   a gaveta não reabre com os dados da lista excluída nem recria por conta própria;
// - EST-R1-75: ao abrir a contagem, o produto excluído do estoque que ficou fora dela é dito pelo nome, com o caminho para tirá-lo.
// Uso: npm run check:contagem
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-contagem-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const ler = (rel) => readFileSync(join(src, rel), 'utf8');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const C = await carregar(join(src, 'lib', 'contagem-leitura.ts'), 'contagem.mjs');
  const P = await carregar(join(src, 'lib', 'intencao-pendente.ts'), 'intencao.mjs');
  const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));

  // Decisão "Reenvio após exclusão de lista": o servidor recusa com 409 `LISTA_EXCLUIDA`, sem os dados da lista excluída. A gaveta
  // mostra a mensagem (não passa a editar nada) e libera a chave: o próximo "Criar lista" leva chave nova e cria outra.
  await caso('Reenvio após exclusão: o 409 LISTA_EXCLUIDA não reabre a gaveta com dados e esquece a chave pendente', async () => {
    const excluida = { status: 409, code: 'LISTA_EXCLUIDA', message: 'Esta lista foi criada e depois excluída. Para usar de novo, crie outra.' };
    assert.equal(C.listaGravadaDoConflito(excluida), null);
    assert.equal(P.respostaDecidiu(excluida), true);
    assert.ok(secao.includes(`respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DA_LISTA, chave)`), 'a recusa (4xx) libera a chave');
    assert.ok(secao.includes(`setErro(err instanceof Error ? err.message : 'Erro ao salvar')`), 'a gaveta mostra a mensagem do servidor');
  });

  // EST-R1-75: o produto excluído do estoque fica fora da contagem nova; ao abrir, a tela diz qual e onde tirá-lo da lista.
  await caso('EST-R1-75: ao abrir, o produto excluído é dito pelo nome com o caminho para tirá-lo da lista', async () => {
    assert.equal(
      C.avisoForaDaContagem([{ itemId: 'f', nome: 'Feijão' }]),
      '"Feijão" foi excluído do estoque e ficou fora desta contagem. Para tirá-lo da lista, use "Editar" na linha da lista.',
    );
    assert.equal(
      C.avisoForaDaContagem([{ nome: 'Arroz' }, { nome: 'Feijão' }, { nome: 'Milho' }]),
      '"Arroz", "Feijão" e "Milho" foram excluídos do estoque e ficaram fora desta contagem. Para tirá-los da lista, use "Editar" na linha da lista.',
    );
    // Nenhum fora, servidor antigo (sem o campo) ou lixo: sem aviso.
    for (const v of [[], undefined, null, 'x', [{ nome: '  ' }]]) assert.equal(C.avisoForaDaContagem(v), null);
    // O aviso sai ao abrir, e o botão que ele cita existe na linha da lista (V65).
    assert.ok(secao.includes('const fora = avisoForaDaContagem(exec?.foraDaContagem);'));
    assert.ok(secao.includes(`rotulo: 'Editar'`));
  });

  console.log(`\ncheck:contagem — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
