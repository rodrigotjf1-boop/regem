// Confere as telas do Estoque da rodada 2 da auditoria (29/11/2026):
// - EST-R2-14: na importação, a linha repetida só segue bloqueada enquanto a que a bloqueia estiver marcada
//   (`src/lib/importar-planilha.ts`);
// - EST-R2-23: as unidades que pedem escolha são só as das linhas que VÃO entrar — a unidade antiga de um produto que
//   já existe não trava o "Conferir";
// - EST-R2-18: sem impressora, a geração de etiquetas não diz "enviada à impressão" (`src/lib/etiqueta-gerada.ts`);
// - EST-R2-12/13: depois de salvar a contagem, o produto que ficou sem ajuste é dito pelo nome, e a leitura por marca
//   leva o intervalo da 1ª à última marca (`src/lib/contagem-leitura.ts`);
// - EST-R2-15 (V64): a Inteligência de estoque só pinta a leitura mais nova — a do período anterior, chegando por último,
//   não volta o CMV;
// - EST-R2-21: "Criar" fornecedor na ficha do produto trava enquanto cria e manda a chave da intenção.
// Uso: npm run check:estoque-telas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-estoque-telas-'));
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
const adiada = () => {
  let soltar;
  const p = new Promise((ok, falha) => (soltar = { ok, falha }));
  return { p, ...soltar };
};

try {
  const I = await carregar(join(src, 'lib', 'importar-planilha.ts'), 'importar.mjs');
  const E = await carregar(join(src, 'lib', 'etiqueta-gerada.ts'), 'etiqueta.mjs');
  const C = await carregar(join(src, 'lib', 'contagem-leitura.ts'), 'contagem.mjs');
  const L = await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura.mjs');

  // A prévia do caso do relatório: Açúcar (comercial "Pacote 5 kg") → "Pacote 5 kg" repetida → Xarope novo.
  const acucar = { linha: 2, situacao: 'novo', unidadeArquivo: 'kg' };
  const pacote = { linha: 3, situacao: 'repetido', unidadeArquivo: 'un', repetidoDe: 2, situacaoSemRepeticao: 'novo' };
  const xarope = { linha: 4, situacao: 'novo', unidadeArquivo: 'L' };
  const igual = { linha: 5, situacao: 'igual', unidadeArquivo: 'saco velho' };

  await caso('EST-R2-14: com o Açúcar marcado, a linha "Pacote 5 kg" segue repetida e o Xarope entra', async () => {
    const marcados = new Set([2, 3, 4]);
    assert.equal(I.situacaoNaSelecao(pacote, marcados), 'repetido');
    assert.deepEqual(I.linhasEscolhidas([acucar, pacote, xarope], marcados).map((l) => l.linha), [2, 4]);
  });

  await caso('EST-R2-14: desmarcado o Açúcar, a linha que ele bloqueava volta a ser "novo" e pode entrar', async () => {
    const marcados = new Set([3, 4]);
    assert.equal(I.situacaoNaSelecao(pacote, marcados), 'novo');
    assert.deepEqual(I.linhasEscolhidas([acucar, pacote, xarope], marcados).map((l) => l.linha), [3, 4]);
  });

  // Conferência da R2 (30/11/2026): a tela olhava UM bloqueador e um nível — com dois bloqueadores ou em cascata, prometia
  // "Novo" e a gravação pulava a linha. Agora a régua é a da gravação (`produtos-planilha.service`, `importar`): na ordem, a
  // linha marcada que entra reserva as chaves; a que bate numa reservada é pulada.
  const gravacao = (enviadas) => {
    const ocupadas = new Set();
    return enviadas.filter((l) => {
      if (l.chaves.some((c) => ocupadas.has(c))) return false;
      for (const c of l.chaves) ocupadas.add(c);
      return true;
    });
  };
  const confereComAGravacao = (linhas, marcados) => {
    const escolhidas = I.linhasEscolhidas(linhas, marcados);
    assert.deepEqual(gravacao(escolhidas).map((l) => l.linha), escolhidas.map((l) => l.linha), 'a tela prometeu uma linha que a gravação pula');
    return escolhidas.map((l) => l.linha);
  };

  await caso('EST-R2-14 (bloqueio duplo): desmarcado o Arroz, a linha "Arroz · comercial Feijão" segue bloqueada pelo Feijão', async () => {
    const arroz = { linha: 2, situacao: 'novo', unidadeArquivo: 'kg', chaves: ['arroz'] };
    const feijao = { linha: 3, situacao: 'novo', unidadeArquivo: 'kg', chaves: ['feijao'] };
    const duplo = { linha: 4, situacao: 'repetido', unidadeArquivo: 'kg', repetidoDe: 2, situacaoSemRepeticao: 'novo', chaves: ['arroz', 'feijao'] };
    const linhas = [arroz, feijao, duplo];
    const marcados = new Set([3, 4]);
    const classes = I.classificarNaSelecao(linhas, marcados);
    assert.deepEqual(classes.get(4), { situacao: 'repetido', repetidoDe: 3 }); // antes: "novo" (só olhava a linha 2)
    assert.deepEqual(confereComAGravacao(linhas, marcados), [3]);
    // Desmarcado também o Feijão, a linha 4 entra.
    assert.equal(I.classificarNaSelecao(linhas, new Set([4])).get(4).situacao, 'novo');
    assert.deepEqual(confereComAGravacao(linhas, new Set([4])), [4]);
  });

  await caso('EST-R2-14 (cascata): a linha liberada reserva o comercial dela e bloqueia a seguinte, como na gravação', async () => {
    const arroz = { linha: 2, situacao: 'novo', unidadeArquivo: 'kg', chaves: ['arroz'] };
    const arrozPacote = { linha: 3, situacao: 'repetido', unidadeArquivo: 'pct', repetidoDe: 2, situacaoSemRepeticao: 'novo', chaves: ['arroz', 'pacote 1 kg'] };
    const pacote = { linha: 4, situacao: 'novo', unidadeArquivo: 'pct', chaves: ['pacote 1 kg'] };
    const linhas = [arroz, arrozPacote, pacote];
    const marcados = new Set([3, 4]);
    const classes = I.classificarNaSelecao(linhas, marcados);
    assert.equal(classes.get(3).situacao, 'novo');
    assert.deepEqual(classes.get(4), { situacao: 'repetido', repetidoDe: 3 }); // antes: "novo" — e a gravação o pulava
    assert.deepEqual(confereComAGravacao(linhas, marcados), [3]);
    // A marcação inicial passa pela mesma régua: os novos que entram de fato.
    assert.deepEqual([...I.marcacaoInicial(linhas)].sort(), [2, 4]);
  });

  await caso('EST-R2-14: a marcação inicial não deixa de fora o novo que só um PARECIDO (desmarcado) bloqueava', async () => {
    const parecido = { linha: 2, situacao: 'parecido', unidadeArquivo: 'kg', chaves: ['oleo'] };
    const novo = { linha: 3, situacao: 'repetido', unidadeArquivo: 'kg', repetidoDe: 2, situacaoSemRepeticao: 'novo', chaves: ['oleo'] };
    const linhas = [parecido, novo];
    const inicial = I.marcacaoInicial(linhas);
    assert.deepEqual([...inicial], [3]);
    assert.deepEqual(confereComAGravacao(linhas, inicial), [3]);
  });

  await caso('EST-R2-23: a unidade antiga de um produto IGUAL (fica de fora) não pede escolha; a da linha que entra, sim', async () => {
    const unidades = [{ noArquivo: 'saco velho' }, { noArquivo: 'L' }];
    const escolhidas = I.linhasEscolhidas([igual, xarope], new Set([5, 4]));
    assert.deepEqual(I.unidadesPendentes(unidades, escolhidas, {}).map((u) => u.noArquivo), ['L']);
    assert.deepEqual(I.unidadesPendentes(unidades, escolhidas, { L: 'litro' }), []);
  });

  await caso('EST-R2-18: sem impressora, o aviso diz que NÃO foram impressas (nunca "enviada à impressão")', async () => {
    const a = E.avisoDaGeracao({ criadas: 2, vias: 0, semImpressora: true });
    assert.equal(a.tipo, 'atencao');
    assert.match(a.texto, /não foram impressas/);
    assert.doesNotMatch(a.texto, /enviada/);
  });

  await caso('EST-R2-18/11: com impressora, "enviada(s)"; repetida, "já tinham sido geradas"; fila parcial, atenção', async () => {
    assert.deepEqual(E.avisoDaGeracao({ criadas: 2, vias: 2, semImpressora: false }).tipo, 'sucesso');
    assert.match(E.avisoDaGeracao({ criadas: 2, vias: 2, semImpressora: false }).texto, /enviada/);
    assert.match(E.avisoDaGeracao({ criadas: 3, vias: 0, repetida: true }).texto, /já tinham sido geradas/);
    assert.equal(E.avisoDaGeracao({ criadas: 3, vias: 1, semImpressora: false }).tipo, 'atencao');
  });

  await caso('EST-R2-13: a leitura por marca vai da 1ª à última marca informada; sem marcas, só a hora do último toque', async () => {
    const r = C.intervaloDaLeitura(
      ['A', 'B', 'C'],
      { A: '5', B: '5', C: '' },
      { A: '2026-11-29T10:00:00.000Z', B: '2026-11-29T10:20:00.000Z', C: '2026-11-29T10:30:00.000Z' },
      '2026-11-29T10:30:00.000Z',
    );
    assert.deepEqual(r, { contadoDesde: '2026-11-29T10:00:00.000Z', contadoEm: '2026-11-29T10:20:00.000Z' });
    assert.deepEqual(C.intervaloDaLeitura([], undefined, undefined, '2026-11-29T10:30:00.000Z'), { contadoEm: '2026-11-29T10:30:00.000Z' });
  });

  await caso('EST-R2-12/13: o produto que ficou sem ajuste é dito pelo nome, com o porquê', async () => {
    const nomes = { q: 'Queijo', p: 'Pacote' };
    const a = C.avisoDaContagem(
      { recontar: [{ itemId: 'q', motivo: 'leitura_mais_nova' }, { itemId: 'p', motivo: 'movimento_entre_marcas' }], itensComMovimento: 0 },
      true,
      (id) => nomes[id],
    );
    assert.equal(a.tipo, 'atencao');
    assert.match(a.texto, /2 produtos ficaram sem ajuste/);
    assert.match(a.texto, /Queijo \(outra contagem mais nova/);
    assert.match(a.texto, /Pacote \(houve venda ou produção entre as marcas\)/);
    assert.deepEqual(C.avisoDaContagem({ recontar: [], itensComMovimento: 0 }, true, () => ''), { tipo: 'sucesso', texto: 'Contagem salva e estoque ajustado.' });
  });

  await caso('EST-R2-15: a resposta de outubro chegando DEPOIS da de novembro não volta o CMV (resposta invertida e erro velho)', async () => {
    const lerUma = L.soAMaisNova();
    let cmv = null;
    let erro = null;
    const outubro = adiada();
    const novembro = adiada();
    const r1 = lerUma(() => outubro.p, (v) => (cmv = v), (e) => (erro = e));
    const r2 = lerUma(() => novembro.p, (v) => (cmv = v), (e) => (erro = e));
    novembro.ok(900);
    await r2;
    outubro.falha(new Error('outubro caiu'));
    assert.equal(await r1, false);
    assert.equal(cmv, 900);
    assert.equal(erro, null);
  });

  await caso('EST-R2-15: a Inteligência de estoque lê pelo soAMaisNova (e não pinta CMV fora dele)', async () => {
    const pagina = ler(join('app', 'estoque', 'page.tsx'));
    assert.match(pagina, /soAMaisNova\(\)/);
    const carregar = pagina.slice(pagina.indexOf('const carregar'), pagina.indexOf('async function bootstrapSnapshot'));
    assert.match(carregar, /await ler\(/);
    assert.ok(carregar.indexOf('setCmv(') > carregar.indexOf('await ler('), 'setCmv só dentro da leitura mais nova');
  });

  await caso('EST-R2-21: "Criar" fornecedor trava enquanto cria, manda a chave e não repete o id na seleção', async () => {
    const form = ler(join('components', 'estoque', 'produto-form.tsx'));
    const corpo = form.slice(form.indexOf('async function criarFornecedor'), form.indexOf('async function criarFornecedor') + 1200);
    assert.match(corpo, /criandoForn\.current\) return/);
    assert.match(corpo, /chave: intencaoForn\.current\.chave/);
    assert.match(corpo, /l\.includes\(f\.id\) \? l/);
    assert.match(corpo, /finally \{\s*criandoForn\.current = false/);
  });

  // DP-13 da conferência da R2 (30/11/2026): o fornecedor criado na CONFERÊNCIA DA COMPRA e o do cadastro rápido iam sem chave —
  // a resposta perdida seguida de nova tentativa criava o segundo cadastro.
  await caso('DP-13: o fornecedor da conferência da compra trava enquanto cria e manda a chave presa ao nome', async () => {
    const tela = ler(join('components', 'estoque', 'compra-conferir.tsx'));
    const corpo = tela.slice(tela.indexOf('async function cadastrarFornecedor'), tela.indexOf('async function cadastrarFornecedor') + 1200);
    assert.match(corpo, /criandoForn\.current\) return/);
    assert.match(corpo, /intencaoForn\.current\?\.nome !== nome\) intencaoForn\.current = \{ nome, chave: uuid\(\) \}/);
    assert.match(corpo, /chave: intencaoForn\.current\.chave/);
    assert.match(corpo, /l\.some\(\(x\) => x\.id === f\.id\) \? l/);
    assert.match(corpo, /finally \{\s*criandoForn\.current = false/);
  });

  await caso('DP-13: o cadastro rápido de fornecedor manda a chave da intenção e a apaga depois da resposta', async () => {
    const secoes = ler(join('components', 'cadastros', 'build-secoes.ts'));
    const corpo = secoes.slice(secoes.indexOf("api.post('/fornecedores'") - 80, secoes.indexOf("api.post('/fornecedores'") + 500);
    assert.match(corpo, /chave: chaveDoFornecedor\(v\)/);
    assert.match(corpo, /intencaoDoFornecedor = null/);
  });

  console.log(`\ncheck:estoque-telas — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
