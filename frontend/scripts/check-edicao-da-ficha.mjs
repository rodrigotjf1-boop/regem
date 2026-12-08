// Confere a edição da ficha técnica (auditoria do Estoque, "Rodada 1" de 06/12/2026 — `src/lib/edicao-da-ficha.ts`):
// - EST-R1-81: o 2º gestor, com a ficha aberta ANTES de o 1º acrescentar o queijo, muda só o preço para R$ 25,00 — o corpo leva
//   só o preço (a composição velha de 2 linhas não vai e não apaga o queijo); mudando a composição, ela vai com a versão que abriu;
//   o 409 `FICHA_ALTERADA` devolve a ficha atual;
// - EST-R1-76: mudar só o NOME não reenvia a composição; quando ela vai, cada linha leva o id que a tela abriu; a ficha nova e a
//   duplicada não levam id; o aviso das opções "Sem …" que ficaram sem o ingrediente diz o caminho do menu.
// Uso: npm run check:edicao-da-ficha
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-edicao-da-ficha-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const E = await carregar(join(src, 'lib', 'edicao-da-ficha.ts'), 'edicao-da-ficha.mjs');

  // O corpo como a página monta (`corpoDoFormulario`), para a ficha do auditor: 2 ingredientes, sem preço.
  const linha = (id, nome, itemId, quantidade) => ({ id, insumoNome: nome, quantidade, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 1, itemId, somenteDelivery: false });
  const pao = linha('l-pao', 'Pão', 'i-pao', 1);
  const carne = linha('l-carne', 'Carne', 'i-carne', 1);
  const aberta = {
    nome: 'X-Burguer', categoria: 'prato', rendimento: 1, rendimentoUnidade: 'porção', conversoes: [],
    precoVenda: undefined, metaCmv: 31.5, margemPerda: null, ingredientes: [pao, carne],
  };

  await caso('EST-R1-81: o formulário velho que muda só o preço para R$ 25,00 manda só o preço — a composição de 2 linhas não vai', async () => {
    const corpo = E.corpoDaEdicaoDaFicha(aberta, { ...aberta, precoVenda: 25 }, 'v0');
    assert.deepEqual(corpo, { precoVenda: 25 });
  });

  await caso('EST-R1-81: a composição que mudou vai inteira, com a versão que a tela abriu', async () => {
    const queijo = { insumoNome: 'Queijo', quantidade: 1, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 2, itemId: 'i-queijo', somenteDelivery: false };
    const corpo = E.corpoDaEdicaoDaFicha(aberta, { ...aberta, ingredientes: [pao, carne, queijo] }, 'v0');
    assert.deepEqual(Object.keys(corpo).sort(), ['ingredientes', 'versaoComposicao']);
    assert.equal(corpo.versaoComposicao, 'v0');
    assert.equal(corpo.ingredientes.length, 3);
  });

  await caso('EST-R1-76: mudar só o nome não reenvia a composição (o id das linhas não muda no servidor)', async () => {
    assert.deepEqual(E.corpoDaEdicaoDaFicha(aberta, { ...aberta, nome: 'X-Burguer da casa' }, 'v0'), { nome: 'X-Burguer da casa' });
  });

  await caso('nada mudou → corpo vazio; a ordem das chaves e o `undefined` não contam como mudança', async () => {
    const mesmo = { ...aberta, ingredientes: aberta.ingredientes.map((l) => ({ somenteDelivery: l.somenteDelivery, ...l, somenteBalcao: undefined })) };
    assert.deepEqual(E.corpoDaEdicaoDaFicha(aberta, mesmo, 'v0'), {});
  });

  await caso('EST-R1-40 segue valendo: limpar o preço que havia manda `null`', async () => {
    assert.deepEqual(E.corpoDaEdicaoDaFicha({ ...aberta, precoVenda: 32 }, { ...aberta, precoVenda: null }, 'v0'), { precoVenda: null });
  });

  await caso('sem a versão (servidor antigo), a composição vai sem ela', async () => {
    const corpo = E.corpoDaEdicaoDaFicha(aberta, { ...aberta, ingredientes: [pao] }, null);
    assert.deepEqual(Object.keys(corpo), ['ingredientes']);
  });

  await caso('EST-R1-81: o 409 FICHA_ALTERADA devolve a ficha atual; outro erro não é conflito', async () => {
    const atual = { id: 'f1', ingredientes: [pao, carne, { insumoNome: 'Queijo' }] };
    assert.equal(E.fichaDoConflito({ status: 409, code: 'FICHA_ALTERADA', details: { atual } }), atual);
    assert.equal(E.fichaDoConflito({ status: 409, code: 'FICHA_ALTERADA' }), null);
    assert.equal(E.fichaDoConflito({ status: 409, code: 'ORDEM_MUDOU' }), undefined);
    assert.equal(E.fichaDoConflito(new Error('x')), undefined);
    assert.equal(E.fichaDoConflito(null), undefined);
  });

  await caso('EST-R1-76: o aviso das opções "Sem …" diz quais e o caminho do menu (Cadastros › Cardápio › Complementos)', async () => {
    assert.equal(E.avisoDasOpcoesSemIngrediente([]), null);
    assert.equal(E.avisoDasOpcoesSemIngrediente(undefined), null);
    const um = E.avisoDasOpcoesSemIngrediente(['Sem pão']);
    assert.match(um, /^A opção "Sem pão" ficou sem o ingrediente para tirar/);
    assert.match(um, /Cadastros › Cardápio › o produto › Complementos/);
    const varios = E.avisoDasOpcoesSemIngrediente(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    assert.match(varios, /^As opções "A", "B", "C", "D", "E" e mais 2 ficaram/);
  });

  // A página: o salvar da edição passa pelo corpo do que mudou e a linha leva o id só na edição.
  const pagina = readFileSync(join(src, 'app', 'fichas', 'page.tsx'), 'utf8');
  await caso('a página monta o corpo da edição por `corpoDaEdicaoDaFicha` e manda o id da linha só na edição', async () => {
    assert.match(pagina, /corpoDaEdicaoDaFicha\(corpoDoFormulario\(formAntes, true\), corpoDoFormulario\(agora, true\), versaoAntes\)/);
    assert.match(pagina, /\.\.\.\(editando && i\.id \? \{ id: i\.id \} : \{\}\)/);
    assert.match(pagina, /fichaDoConflito\(e\)/);
    assert.match(pagina, /Abrir a versão atual/);
  });

  console.log(`check:edicao-da-ficha — ${n} casos OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
