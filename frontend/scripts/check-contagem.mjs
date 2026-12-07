// Confere a aba Contagem do Estoque — auditoria do Estoque, rodada 1 (3º PDF, "Regem_Estoque_R1_c5dbae1", 06/12/2026):
// - decisão "Reenvio após exclusão de lista" (a recomendada): o 409 `LISTA_EXCLUIDA` mostra o aviso e esquece a chave pendente —
//   a gaveta não reabre com os dados da lista excluída nem recria por conta própria;
// - EST-R1-75: ao abrir a contagem, o produto excluído do estoque que ficou fora dela é dito pelo nome, com o caminho para tirá-lo;
// - EST-R1-93: "Salvar alterações" manda só o que mudou desde o que a gaveta abriu, e o 409 `LISTA_MUDOU` mostra os produtos gravados;
// - EST-R1-94: a "Última contagem" é o dia que a contagem atende; a concluída em outro dia diz "concluída em … · vale para …".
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

  // EST-R1-93: "Salvar alterações" manda só o que mudou desde o que a gaveta abriu; trocar os produtos leva o conjunto aberto.
  await caso('EST-R1-93: editar manda só o que mudou e o 409 LISTA_MUDOU mostra os produtos gravados', async () => {
    const aberta = C.listaParaComparar({
      id: 'L', nome: 'Grãos', recorrencia: 'diaria', diaSemana: null, diaMes: null, hora: '08:00:00', delegadoId: null,
      enviarKds: true, enviarDashboard: true, itemIds: ['arroz', 'feijao'],
    });
    const gaveta = (m = {}) => ({
      nome: 'Grãos', recorrencia: 'diaria', diaSemana: 1, diaMes: 1, hora: '08:00', delegadoId: null, enviarKds: true,
      enviarDashboard: true, itemIds: ['feijao', 'arroz'], ...m,
    });
    // O cenário do PDF: o 2º gestor muda só o horário — os produtos (que ele abriu) NÃO vão, a inclusão do 1º fica.
    assert.deepEqual(C.mudancasDaLista(aberta, gaveta({ hora: '09:00' })), { hora: '09:00' });
    // Nada mudou (a mesma lista em outra ordem, o nome com espaço, o dia de outra recorrência): corpo vazio.
    assert.deepEqual(C.mudancasDaLista(aberta, gaveta({ nome: ' Grãos ', diaSemana: 3 })), {});
    // Produtos trocados: os novos e os que a gaveta abriu.
    assert.deepEqual(C.mudancasDaLista(aberta, gaveta({ itemIds: ['arroz', 'feijao', 'milho'] })), {
      itemIds: ['arroz', 'feijao', 'milho'],
      itemIdsAntes: ['arroz', 'feijao'],
    });
    // Apagar o horário e o responsável vai como `null` (o ausente o servidor mantém).
    const comDono = { ...aberta, delegadoId: 'ana' };
    assert.deepEqual(C.mudancasDaLista(comDono, gaveta({ hora: null, delegadoId: '' })), { hora: null, delegadoId: null });
    // A agenda vai inteira quando uma parte muda.
    assert.deepEqual(C.mudancasDaLista(aberta, gaveta({ recorrencia: 'semanal', diaSemana: 2 })), { recorrencia: 'semanal', diaSemana: 2, diaMes: null });
    // O 409 LISTA_MUDOU traz o gravado (como o LISTA_JA_CRIADA).
    const mudou = { status: 409, code: 'LISTA_MUDOU', message: 'x', details: { lista: { ...aberta, itemIds: ['arroz', 'feijao', 'milho'] } } };
    assert.deepEqual(C.listaGravadaDoConflito(mudou)?.itemIds, ['arroz', 'feijao', 'milho']);
    // A gaveta: compara com o que abriu, manda só as mudanças, "Nada mudou" sem chamar a API, e no LISTA_MUDOU troca só os produtos.
    assert.ok(secao.includes('useState<ListaGravada | null>(() => (lista?.id ? listaParaComparar(lista) : null))'));
    assert.ok(secao.includes('const body = mudancas ?? { ...(chave ? { chave } : {}), ...conteudo };'));
    assert.ok(secao.includes(`toast.info('Nada mudou na lista.')`));
    assert.ok(secao.includes('setBase(gravada);'));
    assert.ok(secao.includes(`if ((err as { code?: string }).code !== 'LISTA_MUDOU') {`));
  });

  // EST-R1-94: a data da "Última contagem" é o dia que a contagem atende; concluída em outro dia, a tela diz os dois.
  await caso('EST-R1-94: "Última contagem" diz o dia que a contagem atende e, se virou o dia, quando foi concluída', async () => {
    assert.equal(C.apoioDaUltimaContagem('2026-12-05', '2026-12-06', 1), 'concluída em 06/12 · vale para 05/12');
    assert.equal(C.apoioDaUltimaContagem('2026-12-06', '2026-12-06', 0), 'hoje');
    assert.equal(C.apoioDaUltimaContagem('2026-12-03', '2026-12-03', 3), 'há 3 dia(s)');
    // Servidor antigo (sem o campo) ou valor estranho: só a idade, como antes.
    for (const v of [undefined, null, '', 'x']) assert.equal(C.apoioDaUltimaContagem('2026-12-05', v, 1), 'há 1 dia(s)');
    assert.ok(secao.includes('apoioDaUltimaContagem(l.ultimaContagem, l.ultimaConcluidaNoDia, -diasAte(l.ultimaContagem))'));
  });

  console.log(`\ncheck:contagem — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
