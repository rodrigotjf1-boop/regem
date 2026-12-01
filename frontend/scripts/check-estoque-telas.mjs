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

  // EST-R2-14 (reteste da rodada 4): duas linhas com o MESMO nome comercial; desmarcada a 1ª, as duas viram "novo" na tabela —
  // e o resumo e os filtros diziam "1 novo, 1 repetido" (contavam pelo resumo da prévia).
  await caso('EST-R2-14 (rodada 4): resumo e filtros contam pela seleção de agora — desmarcada a 1ª, 2 novos e 0 repetidos', async () => {
    const um = { linha: 2, situacao: 'novo', unidadeArquivo: 'kg', chaves: ['farinha', 'saco 25 kg'] };
    const dois = { linha: 3, situacao: 'repetido', unidadeArquivo: 'kg', repetidoDe: 2, situacaoSemRepeticao: 'novo', chaves: ['farinha especial', 'saco 25 kg'] };
    assert.deepEqual(I.contarNaSelecao([um, dois], new Set([2])), { novos: 1, parecidos: 0, iguais: 0, repetidos: 1 });
    assert.deepEqual(I.contarNaSelecao([um, dois], new Set()), { novos: 2, parecidos: 0, iguais: 0, repetidos: 0 });
    assert.deepEqual(I.contarNaSelecao([um, dois, igual], new Set([3])), { novos: 2, parecidos: 0, iguais: 1, repetidos: 0 });
    const tela = ler(join('components', 'estoque', 'importar-produtos.tsx'));
    assert.match(tela, /const conta = contarNaSelecao\(previa\?\.linhas \?\? \[\], marcados\)/);
    // Nenhuma contagem de situação sai mais do resumo da prévia (só o total e as linhas sem nome).
    assert.doesNotMatch(tela, /r\.(novos|parecidos|iguais|repetidos)\b/);
  });

  // EST-R4-10: Manaus às 23h30 de 31/12 (o Rio já em 01/01) — a gaveta da nota e a do desperdício mostravam e MANDAVAM o dia de
  // São Paulo (01/01). Agora o campo mostra o dia da loja que o servidor devolve e só a data ESCOLHIDA vai ao servidor.
  await caso('EST-R4-10: a gaveta mostra o dia da loja (o do servidor) e só manda a data escolhida', async () => {
    const D = await carregar(join(src, 'lib', 'dia-da-gaveta.ts'), 'dia-da-gaveta.mjs');
    assert.equal(D.diaDoServidor({ hoje: '2026-12-31' }), '2026-12-31'); // Manaus
    assert.equal(D.diaDoServidor({ hoje: '2027-01-01' }), '2027-01-01'); // Rio
    for (const ruim of [null, undefined, {}, { hoje: '31/12/2026' }, { hoje: 20261231 }, 'x']) assert.equal(D.diaDoServidor(ruim), null);
    assert.equal(D.dataParaEnviar('2027-01-01', false), undefined); // não escolhida: o servidor grava o dia da loja
    assert.equal(D.dataParaEnviar('2026-12-30', true), '2026-12-30'); // escolhida: fica
    assert.equal(D.dataParaEnviar('', true), undefined);
    for (const [arq, rota] of [
      [join('components', 'recebimento', 'recebimento-form.tsx'), '/recebimentos/hoje'],
      [join('components', 'estoque', 'desperdicio-secao.tsx'), '/desperdicios/hoje'],
    ]) {
      const tela = ler(arq);
      assert.ok(tela.replace(/\s+/g, '').includes(`api.get('${rota}')`), `${arq} lê ${rota}`);
      assert.match(tela, /if \(dia && !dataEscolhida\.current\) setData\(dia\)/);
      assert.match(tela, /data: dataParaEnviar\(data, dataEscolhida\.current\)/);
      assert.match(tela, /dataEscolhida\.current = true;/);
    }
    // A gaveta da nota calculava o próprio "hoje" de São Paulo (e o mandava sempre).
    assert.doesNotMatch(ler(join('components', 'recebimento', 'recebimento-form.tsx')), /timeZone: 'America\/Sao_Paulo'/);
  });

  // EST-R4-08: confirmar a Farinha, fechar o diálogo enquanto responde, abrir a Cenoura e chegar à conferência — a resposta da
  // Farinha fechava a janela da Cenoura. Cada abertura tem um número e a resposta só fecha o diálogo que a enviou.
  await caso('EST-R4-08: a resposta da planilha anterior não fecha a conferência de outra; o aviso diz a planilha', async () => {
    // O passo a passo: aberta a 1 (Farinha) e enviada; fechada (null); aberta a 2 (Cenoura); chega a resposta da 1.
    let aberta = 1;
    aberta = I.fecharSeForADoEnvio(aberta, 1); // a pessoa fechou a Farinha durante o envio
    assert.equal(aberta, null);
    aberta = 2; // abriu a Cenoura
    assert.equal(I.fecharSeForADoEnvio(aberta, 1), 2); // a resposta da Farinha chega: a Cenoura continua aberta
    assert.equal(I.fecharSeForADoEnvio(2, 2), null); // a resposta da própria Cenoura fecha a Cenoura
    assert.equal(I.fecharSeForADoEnvio(null, 1), null);
    assert.equal(I.avisoDaImportacao('farinha.xlsx', { criados: 1, jaExistiam: [] }), 'Planilha "farinha.xlsx": 1 produto(s) importado(s).');
    assert.equal(I.avisoDaImportacao('', { criados: 2, jaExistiam: ['x'], categoriasCriadas: ['c'] }), '2 produto(s) importado(s). 1 já existia(m) e ficou(aram) de fora. 1 categoria(s) criada(s).');
    const secao = ler(join('components', 'estoque', 'produtos-secao.tsx'));
    assert.match(secao, /setImportar\(\+\+aberturasDaImportacao\.current\)/);
    assert.match(secao, /key=\{importar\}/);
    assert.match(secao, /aoFechar=\{\(\) => fecharImportacao\(importar\)\}/);
    assert.match(secao, /aoImportar=\{\(\) => \{\s*fecharImportacao\(importar\);\s*reload\(\);\s*\}\}/);
    assert.doesNotMatch(secao, /setImportar\((true|false)\)/);
    const dialogo = ler(join('components', 'estoque', 'importar-produtos.tsx'));
    assert.match(dialogo, /toast\.success\(avisoDaImportacao\(previa\.arquivo, r\)\)/);
    assert.match(dialogo, /if \(!montado\.current\) toast\.error\(/);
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

  // ── Auditoria do Estoque, RODADA 3 (30/11/2026) ──────────────────────────────────────────────────────────────────────────
  const R = await carregar(join(src, 'lib', 'leitura-da-etiqueta.ts'), 'leitura-etiqueta.mjs');
  const O = await carregar(join(src, 'lib', 'campo-opcional.ts'), 'campo-opcional.mjs');

  await caso('EST-R2-14 (o caso do auditor): desmarcado o Açúcar e marcado o Pacote (comercial Xarope de agave), o Xarope fica repetido', async () => {
    const acucarR3 = { linha: 2, situacao: 'novo', unidadeArquivo: 'kg', chaves: ['acucar', 'pacote 5 kg'] };
    const pacoteR3 = { linha: 3, situacao: 'repetido', unidadeArquivo: 'un', repetidoDe: 2, situacaoSemRepeticao: 'novo', chaves: ['pacote 5 kg', 'xarope de agave'] };
    const xaropeR3 = { linha: 4, situacao: 'novo', unidadeArquivo: 'L', chaves: ['xarope de agave'] };
    const linhas = [acucarR3, pacoteR3, xaropeR3];
    const marcados = new Set([3, 4]);
    const classes = I.classificarNaSelecao(linhas, marcados);
    assert.equal(classes.get(3).situacao, 'novo');
    assert.deepEqual(classes.get(4), { situacao: 'repetido', repetidoDe: 3 }); // o seletor oferecia os dois
    assert.deepEqual(confereComAGravacao(linhas, marcados), [3]);
  });

  await caso('EST-R3-04: o reenvio do MESMO código leva a mesma chave; outro código (ou depois da resposta) leva outra', async () => {
    let seq = 0;
    const nova = () => `k${++seq}`;
    const t1 = R.tentativaDaLeitura(null, ' 123456789012 ', nova);
    assert.deepEqual(t1, { codigo: '123456789012', chave: 'k1' });
    assert.equal(R.tentativaDaLeitura(t1, '123456789012', nova).chave, 'k1'); // a resposta se perdeu: a mesma tentativa
    assert.equal(R.tentativaDaLeitura(t1, '999999999999', nova).chave, 'k2');
    assert.equal(R.tentativaDaLeitura(null, '123456789012', nova).chave, 'k3'); // a resposta chegou (null): leitura nova
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const corpo = tela.slice(tela.indexOf('async function ler('), tela.indexOf('async function abrir('));
    assert.match(corpo, /tentativa\.current = tentativaDaLeitura\(tentativa\.current, codigo, uuid\)/);
    assert.match(corpo, /api\.lerEtiqueta\(codigo\.trim\(\), tentativa\.current\.chave\)/);
    assert.ok(corpo.indexOf('tentativa.current = null') > corpo.indexOf('api.lerEtiqueta('), 'a tentativa só acaba com a resposta');
  });

  await caso('EST-R3-06: o contado negativo é erro no campo (zero e vazio valem) e trava o salvar', async () => {
    assert.match(C.erroDoContado('-2'), /não pode ser negativo/);
    assert.equal(C.erroDoContado('0'), null);
    assert.equal(C.erroDoContado(''), null);
    assert.equal(C.erroDoContado('3,5'), null);
    const tela = ler(join('components', 'estoque', 'contagem-contar.tsx'));
    assert.match(tela, /if \(salvando \|\| comErro\) return/);
    assert.match(tela, /disabled=\{salvando \|\| contados === 0 \|\| comErro > 0\}/);
  });

  await caso('EST-R3-07: o relógio corrigido pelo servidor — 35 s atrasado vira a hora certa; a margem vai junto', async () => {
    const enviado = Date.parse('2026-11-30T15:00:00.000Z'); // o aparelho, 35 s atrasado
    const r = C.relogioDaContagem('2026-11-30T15:00:35.400Z', enviado, enviado + 800);
    assert.deepEqual(r, { desvio: 35_000, incerteza: 400 });
    assert.equal(C.horaDaLeitura(r, Date.parse('2026-11-30T15:01:00.000Z')), '2026-11-30T15:01:35.000Z');
    assert.equal(C.margemDoRelogio(r), 2_400);
    assert.equal(C.margemDoRelogio(null), undefined);
    assert.equal(C.relogioDaContagem(undefined, enviado, enviado + 10), null);
    const a = C.avisoDaContagem({ recontar: [{ itemId: 'l', motivo: 'movimento_na_hora' }] }, true, () => 'Lata');
    assert.match(a.texto, /Lata \(houve venda ou produção na hora da leitura\)/);
    const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));
    assert.match(secao, /relogio: relogioDaContagem\(exec\?\.agora, enviadoEm, Date\.now\(\)\)/);
    const tela = ler(join('components', 'estoque', 'contagem-contar.tsx'));
    assert.match(tela, /horaDaLeitura\(relogio\)/);
    assert.match(tela, /margemRelogioMs: margemDoRelogio\(relogio\)/);
    assert.doesNotMatch(tela, /\[itemId\]: new Date\(\)\.toISOString\(\)/, 'a hora da leitura não sai mais do relógio do aparelho');
  });

  await caso('EST-R3-09: apagar a validade, o prazo após aberto e a categoria manda null; o que já era vazio fica ausente', async () => {
    assert.equal(O.textoOpcionalDaEdicao('', '2026-12-01'), null);
    assert.equal(O.textoOpcionalDaEdicao('', null), undefined);
    assert.equal(O.textoOpcionalDaEdicao('2026-12-05', '2026-12-01'), '2026-12-05');
    assert.equal(O.valorOpcionalDaEdicao('', 3), null);
    const form = ler(join('components', 'estoque', 'produto-form.tsx'));
    assert.match(form, /validade: textoOpcionalDaEdicao\(validade,/);
    assert.match(form, /validadeAbertoDias: valorOpcionalDaEdicao\(validadeAbertoDias,/);
    assert.match(form, /categoriaItemId: textoOpcionalDaEdicao\(categoriaItemId,/);
  });

  await caso('EST-R3-12: "Criar categoria" trava enquanto cria e manda a chave presa ao nome', async () => {
    const form = ler(join('components', 'estoque', 'produto-form.tsx'));
    const corpo = form.slice(form.indexOf('async function criarCategoria'), form.indexOf('async function criarCategoria') + 900);
    assert.match(corpo, /criandoCat\.current\) return/);
    assert.match(corpo, /chave: intencaoCat\.current\.chave/);
    assert.match(corpo, /finally \{\s*criandoCat\.current = false/);
  });

  await caso('EST-R3-10: a gaveta "Nova lista" de contagem manda a chave da intenção (só na criação)', async () => {
    const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));
    assert.match(secao, /const chave = useRef\(uuid\(\)\)\.current/);
    assert.match(secao, /\.\.\.\(lista\?\.id \? \{\} : \{ chave \}\)/);
  });

  await caso('EST-R2-15 (reteste): depois do snapshot a releitura é a do período da tela de AGORA, não o do clique', async () => {
    const box = { current: { inicio: '2026-10-01', fim: '2026-10-31' } };
    box.current = { inicio: '2026-11-01', fim: '2026-11-30' }; // a pessoa trocou o período durante o snapshot
    assert.deepEqual(L.periodoDaTela(box), { inicio: '2026-11-01', fim: '2026-11-30' });
    const pagina = ler(join('app', 'estoque', 'page.tsx'));
    const snap = pagina.slice(pagina.indexOf('async function bootstrapSnapshot'), pagina.indexOf('async function resolverAlerta'));
    assert.match(snap, /const agora = periodoDaTela\(periodo\);\s*await carregar\(agora\.inicio, agora\.fim\)/);
    assert.doesNotMatch(snap, /carregar\(inicio, fim\)/);
  });

  console.log(`\ncheck:estoque-telas — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
