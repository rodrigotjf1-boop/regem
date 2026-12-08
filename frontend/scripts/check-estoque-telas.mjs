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

  // EST-R1-30 (auditoria do Estoque, 04/12/2026): a prévia anunciava "Tempero" (do produto que já existe e não entra) e "Frutas";
  // só "Frutas" era criada. O servidor tira as das linhas iguais; a tela mostra só as das linhas MARCADAS.
  await caso('EST-R1-30: "Categorias que serão criadas" só das linhas marcadas (a desmarcada e a igual não criam nada)', async () => {
    const banana = { linha: 3, situacao: 'novo', unidadeArquivo: 'kg', categoria: 'Frutas', chaves: ['banana de teste'] };
    const salsa = { linha: 4, situacao: 'parecido', unidadeArquivo: 'kg', categoria: 'Ervas Frescas', chaves: ['salsa de teste'] };
    const alho = { linha: 2, situacao: 'igual', unidadeArquivo: 'kg', categoria: 'Tempero', chaves: ['alho de teste'] };
    const linhas = [alho, banana, salsa];
    const criadas = (novas, marcados) => I.categoriasQueSeraoCriadas(novas, I.linhasEscolhidas(linhas, new Set(marcados)));
    // o servidor antigo mandava "Tempero" também: a linha igual nunca é escolhida, então não aparece
    assert.deepEqual(criadas(['Ervas frescas', 'Frutas', 'Tempero'], [2, 3]), ['Frutas']);
    assert.deepEqual(criadas(['Ervas frescas', 'Frutas'], [3, 4]), ['Ervas frescas', 'Frutas']); // caixa e acento não importam
    assert.deepEqual(criadas(['Ervas frescas', 'Frutas'], []), []);
    const tela = ler(join('components', 'estoque', 'importar-produtos.tsx'));
    assert.match(tela, /categoriasQueSeraoCriadas\(previa\?\.categoriasNovas \?\? \[\], escolhidos\)/);
    assert.doesNotMatch(tela, /previa\.categoriasNovas\.(length|join)/); // a frase não sai mais da lista crua da prévia
  });

  // EST-R1-49 (auditoria do Estoque, 04/12/2026): 5.001 opções escolhidas — o servidor cortava em 5.000 com "sucesso", a 5.001ª
  // ficava intacta e a tela limpava a seleção. Agora o servidor recusa acima do teto (400) e a tela manda em lotes de 5.000.
  await caso('EST-R1-49: 5.001 opções vão em dois lotes (5.000 + 1); 5.000, em um; o lote que falha diz o que fez e o que faltou', async () => {
    const M = await carregar(join(src, 'lib', 'opcoes-em-massa.ts'), 'opcoes-em-massa.mjs');
    assert.equal(M.OPCOES_MASSA_MAX, 5000);
    // o mesmo teto do servidor
    const servico = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'produto', 'produto.service.ts'), 'utf8');
    assert.match(servico, new RegExp(`export const OPCOES_MASSA_MAX = ${M.OPCOES_MASSA_MAX};`));
    const ids = (n) => Array.from({ length: n }, (_, i) => `id-${i + 1}`);
    const lotes = [];
    const servidor = async (lote) => {
      if (lote.length > 5000) throw new Error('acima do teto');
      lotes.push(lote.length);
      return lote.length;
    };
    const r1 = await M.emLotesDeOpcoes(ids(5001), servidor);
    assert.deepEqual([lotes, r1.feitas, r1.faltaram, r1.erro], [[5000, 1], 5001, [], undefined]);
    assert.deepEqual(M.avisoDosLotes(r1, 'excluída(s)'), { ok: true, texto: '5001 opção(ões) excluída(s).' });
    lotes.length = 0;
    const r2 = await M.emLotesDeOpcoes([...ids(5000), 'id-1'], servidor); // repetido não abre outro lote
    assert.deepEqual([lotes, r2.feitas], [[5000], 5000]);
    // o 2º lote falha: as 5.000 do 1º ficam feitas, a 5.001ª segue selecionada e o aviso diz isso
    let chamada = 0;
    const r3 = await M.emLotesDeOpcoes(ids(5001), async (lote) => {
      if (++chamada === 2) throw new Error('Sem conexão');
      return lote.length;
    });
    assert.deepEqual([r3.feitas, r3.enviados.length, r3.faltaram], [5000, 5000, ['id-5001']]);
    assert.deepEqual(M.avisoDosLotes(r3, 'excluída(s)'), {
      ok: false,
      texto: '5000 opção(ões) excluída(s); 1 não foram alteradas (seguem selecionadas): Sem conexão',
    });
    const tela = ler(join('components', 'produtos', 'opcoes-card.tsx'));
    assert.match(tela, /emLotesDeOpcoes\(ids, async \(lote\) => \{\s*const x: any = await api\.excluirOpcoesMassa\(lote\)/);
    assert.match(tela, /emLotesDeOpcoes\(ids, async \(lote\) => \{\s*const x: any = await api\.precoCustoOpcoesMassa\(lote, v\)/);
    assert.doesNotMatch(tela, /api\.(excluirOpcoesMassa|precoCustoOpcoesMassa)\(ids\b/); // a lista inteira numa chamada só, nunca mais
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

  // EST-R1-34 (auditoria do Estoque, prompt único, 04/12/2026): a vistoria de Manaus às 23h30 de 31/12 — a gaveta mostrava e
  // MANDAVA o dia de São Paulo (01/01). Agora a régua da gaveta do desperdício: o dia da loja que o servidor devolve
  // (`GET /vistorias/hoje`) e só a data ESCOLHIDA vai ao servidor.
  await caso('EST-R1-34: a gaveta da vistoria mostra o dia da loja (o do servidor) e só manda a data escolhida', async () => {
    const tela = ler(join('components', 'estoque', 'vistorias-secao.tsx'));
    assert.ok(tela.replace(/\s+/g, '').includes(`api.get('/vistorias/hoje')`), 'a gaveta lê /vistorias/hoje');
    assert.match(tela, /if \(dia && !dataEscolhida\.current\) setData\(dia\)/);
    assert.match(tela, /data: dataParaEnviar\(data, dataEscolhida\.current\)/);
    assert.match(tela, /dataEscolhida\.current = true;/);
    assert.doesNotMatch(tela, /data: data \|\| undefined/); // antes: o dia de São Paulo ia sempre
  });

  // EST-R1-45: com o "Queijo" na lista, recarregar com 503 só nos produtos (categorias e fornecedores ok) — a aba dizia "Nenhum
  // produto cadastrado". Agora a falha guarda a última lista boa e a página diz qual leitura falhou (V37).
  await caso('EST-R1-45: 503 só nos produtos — o "Queijo" fica, a página diz qual leitura falhou e nunca "nenhum cadastrado"', async () => {
    const LL = await carregar(join(src, 'lib', 'lista-lida.ts'), 'lista-lida.mjs');
    const queijo = { id: 'q1', nome: 'Queijo' };
    const ok = (value) => ({ status: 'fulfilled', value });
    const caiu = (status, message) => ({ status: 'rejected', reason: Object.assign(new Error(message), { status }) });
    let itens = LL.proximaLista(LL.listaNaoLida(), ok([queijo]));
    let cats = LL.proximaLista(LL.listaNaoLida(), ok([{ id: 'c1' }]));
    let forn = LL.proximaLista(LL.listaNaoLida(), ok([{ id: 'f1' }]));
    // Recarregar: 503 só nos produtos.
    itens = LL.proximaLista(itens, caiu(503, 'Serviço indisponível'));
    cats = LL.proximaLista(cats, ok([{ id: 'c1' }]));
    forn = LL.proximaLista(forn, ok([{ id: 'f1' }]));
    assert.deepEqual(itens.linhas, [queijo]); // antes: [] e "Nenhum produto cadastrado"
    assert.equal(LL.semLinhasDaLista(itens), null);
    const leituras = (i, c, f) => [{ nome: 'os produtos', lista: i }, { nome: 'as categorias', lista: c }, { nome: 'os fornecedores', lista: f }];
    assert.equal(LL.avisoDasLeituras(leituras(itens, cats, forn)), 'Não consegui ler os produtos agora (Serviço indisponível). A tela mostra a última leitura.');
    // A leitura seguinte que dá certo apaga o aviso.
    assert.equal(LL.avisoDasLeituras(leituras(LL.proximaLista(itens, ok([queijo])), cats, forn)), null);
    // Sem leitura boa antes: "não consegui ler" (com "Tentar de novo"), nunca o vazio.
    const nunca = LL.proximaLista(LL.listaNaoLida(), caiu(503, 'Serviço indisponível'));
    assert.equal(LL.semLinhasDaLista(nunca), 'erro');
    assert.equal(LL.avisoDasLeituras(leituras(nunca, cats, forn)), 'Não consegui ler os produtos agora (Serviço indisponível).');
    // O vazio só com a leitura que deu certo e veio vazia; o 200 fora do formato é falha, com a lista boa (ERR-1290).
    assert.equal(LL.semLinhasDaLista(LL.proximaLista(itens, ok([]))), 'vazio');
    assert.deepEqual(LL.proximaLista(itens, ok({ erro: 'x' })).linhas, [queijo]);
    // O controle do auditor (só fornecedores falham): preserva — e agora diz.
    const fornCaiu = LL.proximaLista(forn, caiu(503, 'Serviço indisponível'));
    assert.deepEqual(fornCaiu.linhas, [{ id: 'f1' }]);
    assert.match(LL.avisoDasLeituras(leituras(LL.proximaLista(itens, ok([queijo])), cats, fornCaiu)), /^Não consegui ler os fornecedores agora/);
    // A recusa (403: a supervisão sem fornecedores) é esperada e silenciosa, e invalida a guardada (ERR-1307).
    const recusa = LL.proximaLista(forn, caiu(403, 'Sem permissão'));
    assert.deepEqual([recusa.estado, recusa.linhas], ['recusada', []]);
    assert.equal(LL.avisoDasLeituras(leituras(LL.proximaLista(itens, ok([queijo])), cats, recusa)), null);
    // A página e a lista pelos mesmos helpers.
    const pagina = ler(join('app', 'operacao', 'page.tsx'));
    for (const [estado, i] of [['setItensLidos', 0], ['setCategoriasLidas', 1], ['setFornecedoresLidos', 2]])
      assert.match(pagina, new RegExp(`${estado}\\(\\(a\\) => proximaLista\\(a, r\\[${i}\\]\\)\\)`));
    assert.doesNotMatch(pagina, /val\(0, \[\]/);
    assert.match(pagina, /const lerListas = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(pagina, /avisoDasLeituras\(\[/);
    assert.match(pagina, /leitura=\{itensLidos\}/);
    const secao = ler(join('components', 'estoque', 'produtos-secao.tsx'));
    assert.match(secao, /semLinhasDaLista\(leitura\)/);
    assert.match(secao, /\{semLinhas === 'erro' \|\| semLinhas === 'recusada' \? \(/);
  });

  // EST-R1-46: a leitura inicial da pausa automática (ligada) em andamento; desligar, a gravação terminar e só então a resposta
  // antiga chegar — a tela mostrava "ligado" com o servidor desligado. Agora a leitura passa pelo `soAMaisNova` e a gravação a
  // descarta (antes e depois); a tela mostra o que o servidor gravou (V64).
  await caso('EST-R1-46: a leitura inicial (ligada) chegando DEPOIS da gravação (desligada) não volta a tela para "ligado"', async () => {
    const lerPausa = L.soAMaisNova();
    let tela = true;
    const inicial = adiada();
    const r0 = lerPausa(() => inicial.p, (r) => { if (r) tela = !!r.ativo; });
    lerPausa.invalidar(); // o clique em desligar
    tela = false;
    const gravacao = adiada();
    const g = gravacao.p.then((r) => { lerPausa.invalidar(); tela = r.ativo; });
    gravacao.ok({ ativo: false });
    await g;
    inicial.ok({ ativo: true }); // a resposta antiga chega por último
    await r0;
    assert.equal(tela, false);
    // A página: a leitura pela fila, a gravação invalida ANTES de gravar, mostra o `ativo` do servidor e trava o interruptor.
    const pagina = ler(join('app', 'operacao', 'page.tsx'));
    assert.match(pagina, /const lerPausa = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(pagina, /lerPausa\(\s*\(\) => api\.autoPausaCardapio\(\)/);
    assert.doesNotMatch(pagina, /api\.autoPausaCardapio\(\)\.then/);
    const troca = pagina.slice(pagina.indexOf('onChange={async (e) => {'), pagina.indexOf("toast.error('Erro ao salvar.')"));
    assert.ok(troca.indexOf('lerPausa.invalidar()') > -1 && troca.indexOf('lerPausa.invalidar()') < troca.indexOf('api.setAutoPausaCardapio('));
    assert.match(troca, /setAutoPausa\(typeof r\?\.ativo === 'boolean' \? r\.ativo : v\)/);
    assert.match(pagina, /disabled=\{salvandoPausa\}/);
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
    // A tela (rodada 5): uma tentativa POR CÓDIGO pelo helper comum — ver o caso EST-R3-04 (rodada 5) abaixo.
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const corpo = tela.slice(tela.indexOf('async function ler('), tela.indexOf('async function abrir('));
    assert.match(corpo, /api\.lerEtiqueta\(lido, chave\)/);
    assert.ok(corpo.indexOf('liberarIntencao(armazem, TIPO_DA_LEITURA, chave)') > corpo.indexOf('api.lerEtiqueta('), 'a tentativa só acaba com a resposta');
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
    // Rodada 5: a chave vem do helper da intenção pendente (sobrevive ao recarregar) — ver o caso EST-R2-10/R2-11/R3-10 abaixo.
    const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));
    assert.match(secao, /const chave = idDaLista \? null : chaveDaIntencao\(armazem, TIPO_DA_LISTA, dono, conteudo, uuid, \{ qualquerConteudo: true \}\)/);
    assert.match(secao, /\.\.\.\(chave \? \{ chave \} : \{\}\)/);
  });

  // ── Auditoria do Estoque, RODADA 4, frente C (contagem) ─────────────────────────────────────────────────────────────────
  await caso('EST-R4-07: a gravação parcial diz que a contagem continua aberta e quantos faltam', async () => {
    const a = C.avisoDaContagem({ recontar: [], itensComMovimento: 0, concluida: false, faltam: 1 }, true, () => '');
    assert.equal(a.tipo, 'atencao');
    assert.match(a.texto, /Contagem salva e estoque ajustado\. Faltam 1 produto: a contagem continua aberta/);
    assert.deepEqual(C.avisoDaContagem({ recontar: [], concluida: true, faltam: 0 }, true, () => ''), { tipo: 'sucesso', texto: 'Contagem salva e estoque ajustado.' });
    const r = C.avisoDaContagem({ recontar: [{ itemId: 'a', motivo: 'ja_contado' }, { itemId: 'l', motivo: 'movimento_sem_hora' }], concluida: false, faltam: 2 }, true, (id) => (id === 'a' ? 'Arroz' : 'Lata'));
    assert.match(r.texto, /Arroz \(já foi contado nesta contagem com outro número\)/);
    assert.match(r.texto, /Lata \(houve venda ou produção depois que a contagem abriu e a leitura veio sem a hora\)/);
    assert.match(r.texto, /Faltam 2 produtos/);
  });

  await caso('EST-R4-07: o histórico não diz "tudo conferiu" com 1 de 2 e mostra a situação parcial', async () => {
    assert.deepEqual(C.diferencaNoHistorico({ itens: 2, contados: 1, comDiferenca: 0 }), { tom: 'neutro', texto: 'nenhuma nos contados' });
    assert.deepEqual(C.diferencaNoHistorico({ itens: 2, contados: 2, comDiferenca: 0 }), { tom: 'ok', texto: 'tudo conferiu' });
    assert.deepEqual(C.diferencaNoHistorico({ itens: 2, contados: 2, comDiferenca: 1 }), { tom: 'aviso', texto: '1 produto(s)' });
    assert.equal(C.diferencaNoHistorico({ itens: 2, contados: 0, comDiferenca: 0 }), null);
    assert.deepEqual(C.situacaoNoHistorico({ status: 'aberta', itens: 2, contados: 1 }), { tom: 'aviso', texto: 'em andamento · faltam 1' });
    assert.deepEqual(C.situacaoNoHistorico({ status: 'concluida', itens: 2, contados: 1 }), { tom: 'aviso', texto: 'concluída sem 1' });
    assert.deepEqual(C.situacaoNoHistorico({ status: 'concluida', itens: 2, contados: 2 }), { tom: 'ok', texto: 'concluída' });
    const tela = ler(join('components', 'estoque', 'contagem-contar.tsx'));
    assert.match(tela, /diferencaNoHistorico\(h\)/);
    assert.match(tela, /situacaoNoHistorico\(h\)/);
    assert.doesNotMatch(tela, /Number\(h\.contados\) > 0 \? <Selo tom="ok">tudo conferiu/);
  });

  await caso('EST-R4-07: a tela "Contar" abre com o que a contagem já leu (o progresso de outro aparelho)', async () => {
    const marcasDe = (i) => (Array.isArray(i.marcas) && i.marcas.length >= 2 ? i.marcas : []);
    const g = C.leiturasGuardadas(
      [
        { itemId: 'arroz', contado: '8' },
        { itemId: 'feijao', contado: null },
        { itemId: 'queijo', contado: '6', marcas: ['A', 'B'], porMarca: { A: 4, B: 2 } },
      ],
      marcasDe,
    );
    assert.deepEqual(g, { contado: { arroz: '8' }, porMarca: { queijo: { A: '4', B: '2' } } });
    const tela = ler(join('components', 'estoque', 'contagem-contar.tsx'));
    assert.match(tela, /useState<Record<string, string>>\(guardadas\.contado\)/);
    assert.match(tela, /useState<Record<string, Record<string, string>>>\(guardadas\.porMarca\)/);
  });

  await caso('EST-R3-10 (rodada 4): o 409 da mesma chave traz a lista gravada e a gaveta passa a editá-la', async () => {
    const erro = { status: 409, code: 'LISTA_JA_CRIADA', message: 'x', details: { lista: { id: 'L1', nome: 'Tarde', recorrencia: 'diaria', diaSemana: null, diaMes: null, hora: '15:00', delegadoId: null, enviarKds: true, enviarDashboard: true, itemIds: ['s'] } } };
    assert.deepEqual(C.listaGravadaDoConflito(erro), { id: 'L1', nome: 'Tarde', recorrencia: 'diaria', diaSemana: null, diaMes: null, hora: '15:00', delegadoId: null, enviarKds: true, enviarDashboard: true, itemIds: ['s'] });
    assert.equal(C.listaGravadaDoConflito({ status: 409, code: 'OUTRO' }), null);
    assert.equal(C.listaGravadaDoConflito(new Error('rede')), null);
    const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));
    const corpo = secao.slice(secao.indexOf('const gravada = listaGravadaDoConflito(err)'), secao.indexOf('const gravada = listaGravadaDoConflito(err)') + 900);
    assert.match(corpo, /setIdDaLista\(gravada\.id\)/);
    assert.match(corpo, /setRecorrencia\(gravada\.recorrencia\)/);
    assert.match(corpo, /setEnviarKds\(gravada\.enviarKds\)/);
    assert.match(secao, /if \(idDaLista\) await api\.atualizarContagemLista\(idDaLista, body\)/);
  });

  // ── Auditoria do Estoque, RODADA 4, frente C (etiquetas) ────────────────────────────────────────────────────────────────
  await caso('EST-R3-04 (rodada 4): a tentativa sem resposta sobrevive ao recarregar — mesma pessoa e loja; a resposta libera', async () => {
    const mem = new Map();
    const armazem = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
    const dono = R.donoDaTentativa('ana', 'loja1');
    const t = R.tentativaDaLeitura(null, '123456789012', () => 'k1');
    R.guardarTentativa(armazem, dono, t, 1_000);
    // A página recarregou: a tentativa volta e o mesmo código leva a MESMA chave.
    const volta = R.tentativaGuardada(armazem, dono, 2_000);
    assert.deepEqual(volta, { codigo: '123456789012', chave: 'k1' });
    assert.equal(R.tentativaDaLeitura(volta, '123456789012', () => 'k2').chave, 'k1');
    assert.equal(R.tentativaGuardada(armazem, R.donoDaTentativa('bia', 'loja1'), 2_000), null); // outra pessoa
    assert.equal(R.tentativaGuardada(armazem, R.donoDaTentativa('ana', 'loja2'), 2_000), null); // outra loja
    assert.equal(R.tentativaGuardada(armazem, dono, 1_000 + R.VALIDADE_DA_TENTATIVA_MS), null); // venceu
    R.guardarTentativa(armazem, dono, null);
    assert.equal(R.tentativaGuardada(armazem, dono, 2_000), null); // a resposta chegou
    const quebrado = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('cheio'); }, removeItem: () => {} };
    assert.equal(R.tentativaGuardada(quebrado, dono), null);
    R.guardarTentativa(quebrado, dono, t); // não derruba a leitura
    // A tela (rodada 5): a tentativa por código vai ao helper comum ANTES do envio e só a resposta a libera; a tentativa única
    // guardada pela versão anterior passa para a lista com a MESMA chave.
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const corpo = tela.slice(tela.indexOf('async function ler('), tela.indexOf('async function abrir('));
    assert.ok(corpo.indexOf('chaveDaIntencao(armazem, TIPO_DA_LEITURA, dono, { codigo: lido }, uuid)') >= 0, 'a chave por código');
    assert.ok(corpo.indexOf('chaveDaIntencao(') < corpo.indexOf('api.lerEtiqueta('), 'guarda ANTES do envio');
    assert.ok(corpo.indexOf('liberarIntencao(armazem, TIPO_DA_LEITURA, chave)') > corpo.indexOf('api.lerEtiqueta('), 'apaga só com a resposta');
    assert.match(tela, /const antiga = tentativaGuardada\(armazem, dono\)/);
    assert.match(tela, /chaveDaIntencao\(armazem, TIPO_DA_LEITURA, dono, \{ codigo: antiga\.codigo \}, \(\) => antiga\.chave\)/);
    assert.match(tela, /donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\)/);
    assert.match(corpo, /avisoDaLeitura\(r\)/);
  });

  await caso('EST-R1-09 (rodada 4): às 23h30 de 31/12 em Manaus a gaveta abre com 31/12 (não o dia de São Paulo)', async () => {
    const agora = new Date('2027-01-01T03:30:00Z');
    assert.equal(R.hojeNoFusoDaLoja('America/Manaus', agora), '2026-12-31');
    assert.equal(R.hojeNoFusoDaLoja('America/Sao_Paulo', agora), '2027-01-01');
    assert.equal(R.hojeNoFusoDaLoja(null, agora), '2027-01-01'); // servidor antigo: o da operação
    assert.equal(R.hojeNoFusoDaLoja('Fuso/Inexistente', agora), '2027-01-01');
    // A gaveta abre pelo dia que o SERVIDOR devolve (EST-R1-55, abaixo); sem ele (servidor antigo), pelo fuso da loja — esta regra.
    assert.equal(R.fabricacaoInicial({ fuso: 'America/Manaus' }, agora), '2026-12-31');
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    assert.match(tela, /useState\(\(\) => fabricacaoInicial\(fontes\)\)/);
    assert.doesNotMatch(tela, /useState\(hojeIso\)/);
  });

  await caso('EST-R4-06: a lista das vivas por página no servidor — total, contagens e "Mostrar mais" sem repetir', async () => {
    const r = { etiquetas: [{ id: 'a' }, { id: 'b' }], total: 1001, filtrados: 1001, contagens: { todas: 1001, vencidas: 3, vencemAteAmanha: 5, emUso: 333, fechadas: 668 }, proximo: '2027-03-01|b' };
    assert.deepEqual(R.paginaDasEtiquetas(r), r);
    assert.equal(R.paginaDasEtiquetas([{ id: 'x' }]), null); // servidor antigo: a lista de sempre
    assert.equal(R.paginaDasEtiquetas(null), null);
    assert.deepEqual(R.juntarPagina([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]).map((e) => e.id), ['a', 'b', 'c']);
    assert.deepEqual(R.FILTROS_DAS_ETIQUETAS, ['vencidas', 'vencem_ate_amanha', 'em_uso', 'fechadas']);
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    assert.match(tela, /api\.etiquetasValidade\(true, \{ busca: buscaFirme \|\| undefined, filtro: filtroDaSituacao, limite \}\)/);
    assert.match(tela, /if \(n !== leitura\.current\) return;/); // só a leitura mais nova pinta (V64)
    assert.match(tela, /total=\{totalVivas\}/);
    assert.match(tela, /<SituacoesDoServidor contagens=\{pagina\.contagens\}/);
    assert.match(tela, /Mostrar mais \$\{/);
    // As fichas da tela e os filtros do servidor na MESMA ordem.
    const rotulos = [...tela.matchAll(/\{ rotulo: '([^']+)', filtro:/g)].map((m) => m[1]);
    assert.deepEqual(rotulos, ['Vencidas', 'Vencem até amanhã', 'Em uso', 'Fechadas']);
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

  // ── Auditoria do Estoque, RODADA 5, frente C ────────────────────────────────────────────────────────────────────────────
  await caso('EST-R5-02: o reenvio diz o que recontar e "já estava salva"; "estoque ajustado" só com ajuste lançado agora', async () => {
    const lata = () => 'Lata';
    // O reenvio (resposta perdida) com a leitura que pediu recontagem: o produto e o motivo, sem "estoque ajustado".
    const r = C.avisoDaContagem({ ok: true, repetida: true, contados: 0, ajustados: 0, recontar: [{ itemId: 'l', motivo: 'movimento_sem_hora' }], concluida: true, faltam: 0 }, true, lata);
    assert.equal(r.tipo, 'atencao');
    assert.match(r.texto, /^Esta contagem já estava salva, mas este produto ficou sem ajuste — conte de novo: Lata \(houve venda ou produção depois/);
    assert.doesNotMatch(r.texto, /estoque ajustado/);
    // O reenvio sem nada a recontar: já salva, nada lançado de novo.
    assert.deepEqual(C.avisoDaContagem({ repetida: true, contados: 0, ajustados: 0, recontar: [], concluida: true, faltam: 0 }, true, lata), {
      tipo: 'sucesso',
      texto: 'Esta contagem já estava salva — nada foi lançado de novo.',
    });
    // Gravado sem diferença: não diz "estoque ajustado".
    assert.deepEqual(C.avisoDaContagem({ contados: 1, ajustados: 0, recontar: [], concluida: true, faltam: 0 }, true, lata), {
      tipo: 'sucesso',
      texto: 'Contagem salva — o saldo já batia, nada a ajustar.',
    });
    assert.deepEqual(C.avisoDaContagem({ contados: 1, ajustados: 1, recontar: [], concluida: true, faltam: 0 }, true, lata), {
      tipo: 'sucesso',
      texto: 'Contagem salva e estoque ajustado.',
    });
    // A contagem AINDA ABERTA reenviada (contados 0) com a que pede recontagem: "já estava salva" + o produto.
    assert.match(
      C.avisoDaContagem({ contados: 0, ajustados: 0, recontar: [{ itemId: 'l', motivo: 'movimento_sem_hora' }], concluida: false, faltam: 1 }, true, lata).texto,
      /^Esta contagem já estava salva, mas este produto ficou sem ajuste — conte de novo: Lata .* Faltam 1 produto/,
    );
    // Outro número de outro aparelho (`ja_contado`) não é reenvio.
    assert.match(C.avisoDaContagem({ contados: 0, ajustados: 0, recontar: [{ itemId: 'l', motivo: 'ja_contado' }] }, true, lata).texto, /^Contagem salva, mas/);
  });

  await caso('EST-R5-04: "Etiqueta baixada." só com a baixa; a via substituída diz qual vale; o reenvio da abertura diz "aberta"', async () => {
    // Via substituída: o servidor não baixou nada (antes: "Etiqueta baixada.").
    const sub = R.avisoDaLeitura({ acao: 'informativo', status: 'substituida', substituta: { codigo: '200000000017', status: 'em_uso' } });
    assert.equal(sub.tipo, 'info');
    assert.match(sub.texto, /nada mudou\. A etiqueta que vale é a #200000000017: leia a via nova\./);
    assert.doesNotMatch(sub.texto, /baixada/);
    assert.match(R.avisoDaLeitura({ acao: 'informativo', status: 'substituida', substituta: { codigo: '2', status: 'baixado' } }).texto, /A via nova \(#2\) também já saiu da lista/);
    assert.match(R.avisoDaLeitura({ acao: 'informativo', status: 'substituida' }).texto, /Leia a via nova/);
    // Baixa confirmada pelo servidor.
    assert.deepEqual(R.avisoDaLeitura({ acao: 'baixado' }), { tipo: 'sucesso', texto: 'Etiqueta baixada.' });
    // O reenvio da abertura (mesma chave): "aberta", nunca "baixada".
    assert.deepEqual(R.avisoDaLeitura({ acao: 'aberto', reimpresso: false, repetida: true }), { tipo: 'sucesso', texto: 'Etiqueta aberta (em uso).' });
    assert.deepEqual(R.avisoDaLeitura({ acao: 'aberto', reimpresso: true, impressa: true, repetida: true }), { tipo: 'sucesso', texto: 'Aberta — nova via impressa (validade encurtou).' });
    assert.equal(R.avisoDaLeitura({ acao: 'aberto', reimpresso: true, impressa: false }).tipo, 'erro');
    assert.equal(R.avisoDaLeitura({ acao: 'aberto', confirmacao: true, repetida: true }).tipo, 'info');
    // Já baixada, vencida, ou uma ação que a tela não conhece: nada mudou, nunca "baixada".
    assert.equal(R.avisoDaLeitura({ acao: 'informativo', status: 'baixado' }).texto, 'Esta etiqueta já tinha sido baixada — nada mudou.');
    assert.match(R.avisoDaLeitura({ acao: 'informativo', status: 'vencido' }).texto, /perda \(vencida\) — nada mudou/);
    assert.deepEqual(R.avisoDaLeitura({ acao: 'outra' }), { tipo: 'info', texto: 'A leitura não mudou esta etiqueta.' });
    assert.equal(R.avisoDaLeitura(null).tipo, 'info');
  });

  await caso('EST-R5-05: falha ao ler a lista não vira "Nenhuma etiqueta viva" — 1º acesso, depois de abrir, vazia de verdade, recuperação', async () => {
    const vivas37 = Array.from({ length: 37 }, (_, i) => ({ id: `e${i}` }));
    // 1º acesso sem rede: não leu (nada a mostrar, sem a orientação de gerar).
    assert.deepEqual(R.estadoDaLista(null, 0, 'Failed to fetch'), { estado: 'nao_li', desatualizada: false, orientarGerar: false });
    assert.deepEqual(R.estadoDaLista(null, 0, null), { estado: 'carregando', desatualizada: false, orientarGerar: false });
    // 37 vivas; depois de abrir uma embalagem só a releitura da lista falha (503): as 37 ficam, com "Tentar de novo".
    assert.deepEqual(R.estadoDaLista(vivas37, 37, 'Serviço indisponível'), { estado: 'com_etiquetas', desatualizada: true, orientarGerar: false });
    // Lista vazia legítima (resposta válida): a orientação de gerar.
    assert.deepEqual(R.estadoDaLista([], 0, null), { estado: 'vazia', desatualizada: false, orientarGerar: true });
    assert.equal(R.estadoDaLista([], 0, 'x').orientarGerar, false); // a vazia antiga com erro depois: não orienta
    // Recuperação com a busca ativa: a resposta boa limpa o erro.
    assert.deepEqual(R.estadoDaLista([{ id: 'e36' }], 37, null), { estado: 'com_etiquetas', desatualizada: false, orientarGerar: false });
    // A tela: o erro não vira lista vazia; a lista da tela só muda com a resposta boa; "gere" só com `orientarGerar`.
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const rel = tela.slice(tela.indexOf('const reload = useCallback('), tela.indexOf('async function tentarDeNovo('));
    assert.doesNotMatch(rel, /etiquetasValidade\([^)]*\)\)?\.catch\(\(\) => \[\]\)/);
    assert.ok(rel.indexOf('setErroLista(lida.erro)') < rel.indexOf('setLista('), 'o erro sai antes de mexer na lista');
    assert.match(tela, /situacaoDaLista\.orientarGerar \? \(\s*<Vazio>Nenhuma etiqueta viva\. Gere/);
    assert.match(tela, /situacaoDaLista\.estado === 'nao_li'[\s\S]{0,80}<ErroDeLeitura/);
    assert.match(tela, /situacaoDaLista\.desatualizada &&/);
  });

  await caso('EST-R1-47: 503 só nas FONTES da gaveta não vira "Nenhuma fonte com validade" — o erro, "Tentar de novo" e a última leitura boa', async () => {
    // O cenário do auditor: 1 lote elegível; a lista e o modelo respondem, só a consulta às fontes dá 503.
    assert.deepEqual(R.estadoDasFontes(false, 0, 'Serviço indisponível'), { estado: 'nao_li', desatualizada: false, orientarCadastro: false });
    assert.deepEqual(R.estadoDasFontes(false, 0, null), { estado: 'carregando', desatualizada: false, orientarCadastro: false });
    // Já tinha lido o lote (1 fonte) e a releitura falhou: a fonte fica, o gerar continua, com o aviso e "Tentar de novo".
    assert.deepEqual(R.estadoDasFontes(true, 1, 'Serviço indisponível'), { estado: 'com_fontes', desatualizada: true, orientarCadastro: false });
    // Com 200 de volta: a fonte e o gerar, sem aviso. Vazio de verdade (resposta válida): a orientação de cadastrar.
    assert.deepEqual(R.estadoDasFontes(true, 1, null), { estado: 'com_fontes', desatualizada: false, orientarCadastro: false });
    assert.deepEqual(R.estadoDasFontes(true, 0, null), { estado: 'vazia', desatualizada: false, orientarCadastro: true });
    assert.equal(R.estadoDasFontes(true, 0, 'x').orientarCadastro, false);
    // A tela: a falha das fontes não vira SEM_FONTES; as fontes só mudam com a resposta boa; "Nenhuma fonte" só com `orientarCadastro`.
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const rel = tela.slice(tela.indexOf('const reload = useCallback('), tela.indexOf('async function tentarDeNovo('));
    assert.doesNotMatch(rel, /etiquetaFontes\(\)\.catch\(/, 'a falha das fontes não pode virar lista vazia');
    assert.match(rel, /if \(f\.ok\) \{\s*setFontes\(/);
    assert.match(rel, /setErroFontes\(f\.erro\)/);
    const gaveta = tela.slice(tela.indexOf('function GerarEtiqueta('), tela.indexOf('function PerdaDialogo('));
    assert.match(gaveta, /estadoDasFontes\(fontesLidas, chaves\.length, erroFontes\)/);
    assert.match(gaveta, /situacaoDasFontes\.estado === 'nao_li' \? \(\s*<ErroDeLeitura oQue="as fontes de validade"/);
    assert.match(gaveta, /situacaoDasFontes\.orientarCadastro \? \(\s*<p[^>]*>\s*Nenhuma fonte com validade\. Ative/);
    assert.match(gaveta, /situacaoDasFontes\.desatualizada && \(/);
    assert.match(gaveta, /const semFontes = situacaoDasFontes\.estado !== 'com_fontes';/);
  });

  const VL = await carregar(join(src, 'lib', 'validade-do-lote.ts'), 'validade-do-lote.mjs');

  await caso('EST-R1-33: 23h30 de 31/12 em Manaus — o lote de Manaus que vence em 31/12 "vence hoje"; o de São Paulo já venceu', async () => {
    const agora = new Date('2027-01-01T03:30:00Z'); // 23h30 de 31/12 em Manaus; 00h30 de 01/01 em São Paulo
    assert.equal(VL.hojeDoLote('America/Manaus', agora), '2026-12-31');
    assert.equal(VL.diasDoLote({ validade: '2026-12-31', fuso: 'America/Manaus' }, agora), 0);
    assert.deepEqual(VL.situacaoDoLote({ validade: '2026-12-31', fuso: 'America/Manaus' }, agora), { tom: 'critico', texto: 'vence hoje' });
    // O de São Paulo, na mesma lista (visão de várias lojas): cada lote pelo fuso da loja dele.
    assert.deepEqual(VL.situacaoDoLote({ validade: '2026-12-31', fuso: 'America/Sao_Paulo' }, agora), { tom: 'critico', texto: 'vencido há 1 dia(s)' });
    // Servidor antigo (sem `fuso`) ou fuso inválido: o da operação, como antes.
    assert.equal(VL.diasDoLote({ validade: '2026-12-31' }, agora), -1);
    assert.equal(VL.diasDoLote({ validade: '2026-12-31', fuso: 'Lugar/Nenhum' }, agora), -1);
    // A tela usa a lib (o dia do lote), não mais o `diasAte` do fuso de São Paulo.
    const tela = ler(join('components', 'estoque', 'validades-secao.tsx'));
    assert.match(tela, /from '@\/lib\/validade-do-lote'/);
    assert.doesNotMatch(tela, /diasAte\(/);
  });

  await caso('EST-R1-50: validade PENDENTE, SEM validade e com data futura — filtro, contagem e selo separados', async () => {
    const pendente = { validade: null, validadePendente: true, validadeIndefinida: false };
    const sem = { validade: null, validadePendente: false, validadeIndefinida: true };
    const futuro = { validade: '2099-03-10', validadePendente: false, validadeIndefinida: false };
    const lotes = [pendente, sem, futuro];
    const conta = (rotulo) => lotes.filter(VL.SITUACOES_DO_LOTE.find((s) => s.rotulo === rotulo).filtro).length;
    assert.deepEqual(VL.SITUACOES_DO_LOTE.map((s) => s.rotulo), ['Vencidos', 'Vencem em 7 dias', 'No prazo', 'Validade a confirmar', 'Sem validade']);
    assert.equal(conta('Validade a confirmar'), 1);
    assert.equal(conta('Sem validade'), 1); // antes: 2 (o pendente junto)
    assert.equal(conta('No prazo'), 1);
    assert.deepEqual(VL.situacaoDoLote(pendente), { tom: 'aviso', texto: 'validade a confirmar' });
    assert.deepEqual(VL.situacaoDoLote(sem), { tom: 'neutro', texto: 'sem validade' }); // o selo do mockup
    // O lote antigo sem data e sem marca (de antes da mig 504) segue "sem validade".
    assert.deepEqual(VL.situacaoDoLote({ validade: null }), { tom: 'neutro', texto: 'sem validade' });
    // A data que chegou depois vence a marca.
    assert.equal(VL.validadeAConfirmar({ validade: '2099-03-10', validadePendente: true }), false);
    const tela = ler(join('components', 'estoque', 'validades-secao.tsx'));
    assert.match(tela, /const SITUACOES = SITUACOES_DO_LOTE;/);
    assert.match(tela, /const situacao = \(l: any\) => situacaoDoLote\(l\);/);
  });

  const PC = await carregar(join(src, 'lib', 'intencao-pendente.ts'), 'intencao-pendente-c.mjs');
  const armazemC = () => {
    const mem = new Map();
    return { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  };

  await caso('EST-R3-04 (rodada 5): duas leituras em voo — a resposta de A não apaga a tentativa de B; B de novo leva a MESMA chave', async () => {
    const a = armazemC();
    const dono = PC.donoDaIntencao('ana', 'loja1');
    let n = 0;
    const nova = () => `k${++n}`;
    const chaveDe = (codigo, agora) => PC.chaveDaIntencao(a, R.TIPO_DA_LEITURA, dono, { codigo }, nova, { agora });
    const kA = chaveDe('111111111111', 1_000); // envia A
    const kB = chaveDe('222222222222', 1_100); // envia B (abre; a resposta se perde)
    assert.notEqual(kA, kB);
    PC.liberarIntencao(a, R.TIPO_DA_LEITURA, kA); // A confirma depois
    // B lido de novo aos 3 min: a MESMA chave (antes: outra chave → o servidor baixava o pote aberto como consumido).
    assert.equal(chaveDe('222222222222', 1_100 + 3 * 60_000), kB);
    // Só a resposta de B libera a de B; depois, a leitura deliberada seguinte de B é outra.
    PC.liberarIntencao(a, R.TIPO_DA_LEITURA, kB);
    assert.notEqual(chaveDe('222222222222', 1_100 + 4 * 60_000), kB);
    // A tentativa única da versão anterior (rodada 4) entra na lista com a mesma chave.
    const b = armazemC();
    R.guardarTentativa(b, dono, { codigo: '333333333333', chave: 'velha' }, 1_000);
    const antiga = R.tentativaGuardada(b, dono, 2_000);
    PC.chaveDaIntencao(b, R.TIPO_DA_LEITURA, dono, { codigo: antiga.codigo }, () => antiga.chave, { agora: 2_000 });
    R.guardarTentativa(b, dono, null);
    assert.equal(PC.chaveDaIntencao(b, R.TIPO_DA_LEITURA, dono, { codigo: '333333333333' }, () => 'nova', { agora: 3_000 }), 'velha');
    // O dono da leitura é o mesmo texto nos dois helpers (pessoa|loja).
    assert.equal(PC.donoDaIntencao('ana', 'loja1'), R.donoDaTentativa('ana', 'loja1'));
  });

  await caso('EST-R2-10 / R2-11 / R3-10 (rodada 5): perda, geração de etiquetas e lista de contagem — recarregar e redigitar reusa a chave', async () => {
    // O cenário: envia, a resposta se perde, RECARREGA (a gaveta nova) e redigita a mesma coisa → a MESMA chave.
    for (const tipo of ['perda-lote', 'etiquetas-gerar', 'contagem-lista']) {
      const a = armazemC();
      const dono = PC.donoDaIntencao('ana', 'loja1');
      let k = 0;
      const nova = () => `${tipo}-${++k}`;
      const corpo = { descricao: 'Molho vencido', itemId: 'i1', quantidade: 2, nome: 'Tarde', itemIds: ['a', 'b'] };
      const primeira = PC.chaveDaIntencao(a, tipo, dono, corpo, nova, { qualquerConteudo: true, agora: 1_000 });
      assert.equal(PC.chaveDaIntencao(a, tipo, dono, { ...corpo }, nova, { qualquerConteudo: true, agora: 60_000 }), primeira, tipo);
      // Mudou o conteúdo antes da resposta: a mesma chave — o servidor decide (409 com o gravado, nunca um 2º lote).
      assert.equal(PC.chaveDaIntencao(a, tipo, dono, { ...corpo, quantidade: 3 }, nova, { qualquerConteudo: true, agora: 60_000 }), primeira, tipo);
      PC.liberarIntencao(a, tipo, primeira); // só a resposta (ou a recusa 4xx) libera
      assert.notEqual(PC.chaveDaIntencao(a, tipo, dono, corpo, nova, { qualquerConteudo: true, agora: 61_000 }), primeira, tipo);
    }
    // As três gavetas: a chave pelo helper ANTES do envio, presa à pessoa e à loja; liberada só depois da resposta ou na recusa.
    const telas = [
      [join('components', 'estoque', 'desperdicio-secao.tsx'), 'TIPO_DA_PERDA', "api.post('/desperdicios'"],
      [join('components', 'estoque', 'etiquetas-secao.tsx'), 'TIPO_DA_GERACAO', 'api.criarEtiqueta('],
      [join('components', 'estoque', 'contagem-secao.tsx'), 'TIPO_DA_LISTA', 'api.criarContagemLista('],
      // EST-R1-57 (2º PDF da rodada 1): a gaveta da vistoria passou a mandar a chave — a mesma régua das outras.
      [join('components', 'estoque', 'vistorias-secao.tsx'), 'TIPO_DA_VISTORIA', "api.post('/vistorias'"],
    ];
    for (const [arq, tipo, envio] of telas) {
      const tela = ler(arq);
      assert.doesNotMatch(tela, /const chave = useRef\(uuid\(\)\)\.current/, `${arq}: a chave só na memória da gaveta`);
      assert.match(tela, /donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\)/, arq);
      const iChave = tela.indexOf(`chaveDaIntencao(armazem, ${tipo}, dono,`);
      const iEnvio = tela.indexOf(envio);
      const iLibera = tela.indexOf(`liberarIntencao(armazem, ${tipo}, chave)`);
      assert.ok(iChave >= 0 && iChave < iEnvio, `${arq}: a chave é guardada ANTES do envio`);
      assert.ok(iLibera > iEnvio, `${arq}: só a resposta libera`);
      assert.ok(tela.includes(`respostaDecidiu(err)) liberarIntencao(armazem, ${tipo}, chave)`), `${arq}: a recusa (4xx) libera`);
    }
  });

  // ── Auditoria do Estoque, RODADA 5, frente B (produção e o helper comum da intenção pendente) ─────────────────────────────
  const P = await carregar(join(src, 'lib', 'intencao-pendente.ts'), 'intencao-pendente.mjs');
  const armazemDeTeste = () => {
    const mem = new Map();
    return { mem, getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  };

  await caso('intencao-pendente: a intenção sem resposta sobrevive ao recarregar — mesmo conteúdo, mesma chave; a resposta libera', async () => {
    const a = armazemDeTeste();
    const dono = P.donoDaIntencao('ana', 'loja1');
    let n = 0;
    const nova = () => `k${++n}`;
    const corpo = { fichaId: 'f1', quantidadePlanejada: 10, dataProducao: '2026-12-05', canais: ['linha_tempo'], setorId: undefined };
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, corpo, nova, { agora: 1_000 }), 'k1');
    // RECARREGOU: a gaveta nova monta o mesmo corpo (outra ordem das chaves, `undefined` a mais) → a MESMA chave.
    const igual = { canais: ['linha_tempo'], dataProducao: '2026-12-05', quantidadePlanejada: 10, fichaId: 'f1', horaInicio: undefined };
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, igual, nova, { agora: 2_000 }), 'k1');
    // Outro conteúdo, sem a opção: outra intenção (chave nova) — e as duas ficam guardadas até a resposta de cada uma.
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, { ...corpo, quantidadePlanejada: 12 }, nova, { agora: 2_000 }), 'k2');
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, corpo, nova, { agora: 2_500 }), 'k1');
    // A resposta da k2 não libera a k1.
    P.liberarIntencao(a, 'ordem-producao', 'k2');
    assert.deepEqual(P.intencoesPendentes(a, 'ordem-producao', dono, 3_000).map((x) => x.chave), ['k1']);
    // Com `qualquerConteudo` (o servidor compara e responde 409): a pendente vale para qualquer conteúdo.
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, { ...corpo, quantidadePlanejada: 99 }, nova, { qualquerConteudo: true, agora: 3_000 }), 'k1');
    // Outra pessoa, outra loja, outra gaveta, vencida: chave nova.
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', P.donoDaIntencao('bia', 'loja1'), corpo, nova, { agora: 3_000 }), 'k3');
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', P.donoDaIntencao('ana', 'loja2'), corpo, nova, { agora: 3_000 }), 'k4');
    assert.equal(P.chaveDaIntencao(a, 'perda-lote', dono, corpo, nova, { agora: 3_000 }), 'k5');
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, corpo, nova, { agora: 1_000 + P.VALIDADE_DA_INTENCAO_MS }), 'k6');
    // A resposta chegou: a próxima intenção igual (de propósito) é outra.
    P.liberarIntencao(a, 'ordem-producao', 'k6');
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, corpo, nova, { agora: 1_000 + P.VALIDADE_DA_INTENCAO_MS }), 'k7');
    // Só a resposta que decidiu libera: 4xx sim; rede (status 0), 5xx e erro sem status, não.
    assert.equal(P.respostaDecidiu({ status: 409 }), true);
    assert.equal(P.respostaDecidiu({ status: 400 }), true);
    assert.equal(P.respostaDecidiu({ status: 0 }), false);
    assert.equal(P.respostaDecidiu({ status: 503 }), false);
    assert.equal(P.respostaDecidiu(new Error('rede')), false);
    // Armazém quebrado ou ausente: o envio segue (chave nova a cada vez, como antes).
    const quebrado = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('cheio'); }, removeItem: () => { throw new Error('x'); } };
    assert.equal(P.chaveDaIntencao(quebrado, 'ordem-producao', dono, corpo, () => 'z1'), 'z1');
    P.liberarIntencao(quebrado, 'ordem-producao', 'z1');
    assert.equal(P.chaveDaIntencao(null, 'ordem-producao', dono, corpo, () => 'z2'), 'z2');
    // No máximo MAXIMO_DE_INTENCOES por gaveta (as mais antigas saem).
    const b = armazemDeTeste();
    for (let i = 0; i < P.MAXIMO_DE_INTENCOES + 3; i++) P.chaveDaIntencao(b, 't', dono, { i }, () => `c${i}`, { agora: 1_000 });
    assert.equal(P.intencoesPendentes(b, 't', dono, 1_000).length, P.MAXIMO_DE_INTENCOES);
  });

  await caso('EST-R4-04 (rodada 5): nova ordem — perder a resposta, RECARREGAR a gaveta e redigitar a mesma ordem leva a MESMA chave', async () => {
    // O cenário do auditor: a 1ª gaveta manda a ordem e a resposta se perde; a página recarrega (outra gaveta, outro `useRef`)
    // e a pessoa redigita a mesma ordem. A chave sai da sessão da aba — a mesma —, e o servidor devolve a ordem já criada.
    const a = armazemDeTeste();
    const dono = P.donoDaIntencao('ana', 'loja1');
    const corpo = { fichaId: 'f1', quantidadePlanejada: 10, unidade: 'unidade', dataProducao: '2026-12-05', horaInicio: '08:00', canais: ['linha_tempo'], liberar: true, titulo: 'Massa de pão', unidadeId: 'loja1' };
    const primeira = P.chaveDaIntencao(a, 'ordem-producao', dono, corpo, () => 'gaveta-1', { qualquerConteudo: true, agora: 1_000 });
    const depoisDeRecarregar = P.chaveDaIntencao(a, 'ordem-producao', dono, { ...corpo }, () => 'gaveta-2', { qualquerConteudo: true, agora: 60_000 });
    assert.equal(depoisDeRecarregar, primeira); // antes: 'gaveta-2' — duas ordens
    // Mudou a quantidade depois de recarregar: a MESMA chave, e o servidor responde 409 ORDEM_JA_CRIADA (ele compara).
    assert.equal(P.chaveDaIntencao(a, 'ordem-producao', dono, { ...corpo, quantidadePlanejada: 12 }, () => 'gaveta-3', { qualquerConteudo: true, agora: 60_000 }), primeira);
    const tela = ler(join('components', 'ordens', 'ordem-form.tsx'));
    const salvar = tela.slice(tela.indexOf('async function salvar('), tela.indexOf('const semLista'));
    assert.doesNotMatch(tela, /useRef\(uuid\(\)\)/); // a chave da memória da gaveta morria ao recarregar
    assert.match(salvar, /chave = chaveDaIntencao\(sessao, 'ordem-producao', donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\), corpo, uuid, \{ qualquerConteudo: true \}\)/);
    assert.ok(salvar.indexOf('chaveDaIntencao(') < salvar.indexOf('api.criarOrdemProducao('), 'guarda ANTES do envio');
    assert.ok(salvar.indexOf("liberarIntencao(sessao, 'ordem-producao', chave); // só a resposta libera") > salvar.indexOf('api.criarOrdemProducao('), 'libera só com a resposta');
    // EST-R1-38: a resposta que decidiu libera a intenção da gaveta que enviou (a avulsa ou a recorrente).
    assert.match(salvar, /const tipo = f\.recorrente \? 'ordem-recorrencia' : 'ordem-producao';/);
    assert.match(salvar, /if \(chave && respostaDecidiu\(err\)\) liberarIntencao\(sessao, tipo, chave\)/);
  });

  await caso('EST-R1-38: ordem recorrente de 4 — perder a resposta e repetir na mesma gaveta (ou depois de recarregar) leva a MESMA chave', async () => {
    // O cenário do auditor: "Repetir todo dia" ligado, a resposta se perde depois de gravar e a pessoa toca de novo. Antes a
    // recorrência ia SEM chave e nasciam duas definições (duas ordens de 4 em cada dia). Agora a chave sai da sessão da aba, como
    // a da ordem avulsa, e o servidor devolve a definição já criada (`ordem-producao-r1-pg.spec.ts`).
    const a = armazemDeTeste();
    const dono = P.donoDaIntencao('ana', 'loja1');
    const corpo = { fichaId: 'f1', quantidadePlanejada: 4, unidade: 'unidade', dataProducao: '2026-12-05', canais: ['linha_tempo'], liberar: true, titulo: 'Massa de pão', unidadeId: 'loja1' };
    const primeira = P.chaveDaIntencao(a, 'ordem-recorrencia', dono, corpo, () => 'rec-1', { qualquerConteudo: true, agora: 1_000 });
    assert.equal(P.chaveDaIntencao(a, 'ordem-recorrencia', dono, { ...corpo }, () => 'rec-2', { qualquerConteudo: true, agora: 30_000 }), primeira);
    // A recorrente e a avulsa são intenções diferentes: a pendente de uma não vira a chave da outra.
    assert.notEqual(P.chaveDaIntencao(a, 'ordem-producao', dono, corpo, () => 'av-1', { qualquerConteudo: true, agora: 30_000 }), primeira);
    const tela = ler(join('components', 'ordens', 'ordem-form.tsx'));
    const salvar = tela.slice(tela.indexOf('async function salvar('), tela.indexOf('const semLista'));
    const recorrente = salvar.slice(salvar.indexOf('if (f.recorrente) {'), salvar.indexOf('} else {'));
    assert.match(recorrente, /chave = chaveDaIntencao\(sessao, 'ordem-recorrencia', donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\), corpo, uuid, \{ qualquerConteudo: true \}\)/);
    assert.match(recorrente, /await api\.ordemRecorrencia\(\{ \.\.\.corpo, chave \}\)/); // antes: api.ordemRecorrencia(corpo) — sem chave
    assert.ok(recorrente.indexOf('chaveDaIntencao(') < recorrente.indexOf('api.ordemRecorrencia('), 'guarda ANTES do envio');
    assert.ok(recorrente.indexOf("liberarIntencao(sessao, 'ordem-recorrencia', chave); // só a resposta libera") > recorrente.indexOf('api.ordemRecorrencia('), 'libera só com a resposta');
  });

  // ── Auditoria do Estoque, RODADA 6 (01/12/2026) ──────────────────────────────────────────────────────────────────────────────
  await caso('EST-R6-02: perda de 3 kg gravada, resposta perdida, reenvio com 429 → depois do limite a MESMA chave: uma perda e um movimento (e ordem, etiquetas, lista, leitura)', async () => {
    // O servidor de mentira deduplica pela chave, como os serviços (`uuidDeChave` — `desperdicio.service.ts`, ordem, etiquetas,
    // lista): a mesma chave devolve o que a 1ª gravou; uma chave nova grava outra vez (o movimento em dobro).
    const servidor = () => {
      const gravadas = new Map();
      return { gravadas, gravar: (chave, corpo) => (gravadas.has(chave) ? gravadas.get(chave) : (gravadas.set(chave, corpo), corpo)) };
    };
    // O caminho de CADA gaveta (`desperdicio-secao`, `ordem-form`, `etiquetas-secao` — gerar e ler —, `contagem-secao`): a chave
    // ANTES do envio; a resposta libera; o erro libera só se `respostaDecidiu`.
    let k = 0;
    const enviar = async (a, tipo, dono, corpo, envio, opcoes) => {
      const chave = PC.chaveDaIntencao(a, tipo, dono, corpo, () => `${tipo}-${++k}`, opcoes);
      try {
        await envio(chave);
        PC.liberarIntencao(a, tipo, chave);
      } catch (err) {
        if (PC.respostaDecidiu(err)) PC.liberarIntencao(a, tipo, chave);
      }
      return chave;
    };
    const semResposta = () => Object.assign(new Error('Sem conexão com o servidor.'), { status: 0, code: 'NETWORK' });
    // Exatamente o erro que `api.ts` monta no 429 (`muitasChamadas`).
    const limite = () => Object.assign(new Error('O servidor recebeu chamadas demais desta rede agora.'), { status: 429, code: 'MUITAS_CHAMADAS' });
    const fluxos = [
      ['perda-lote', { itemId: 'farinha', loteId: 'B', quantidade: 3, motivo: 'validade' }, { qualquerConteudo: true }],
      ['ordem-producao', { fichaId: 'f1', quantidadePlanejada: 10, dataProducao: '2026-12-05' }, { qualquerConteudo: true }],
      ['etiquetas-gerar', { itemId: 'molho', quantidade: 6, loteId: 'L1' }, { qualquerConteudo: true }],
      ['contagem-lista', { nome: 'Fechamento', itemIds: ['a', 'b'] }, { qualquerConteudo: true }],
      ['vistoria-registrar', { tipo: 'abertura', observacao: 'Câmara fria a 3 °C' }, { qualquerConteudo: true }],
      [R.TIPO_DA_LEITURA, { codigo: '111111111111' }, {}],
    ];
    for (const [tipo, corpo, opcoes] of fluxos) {
      const a = armazemC();
      const dono = PC.donoDaIntencao('ana', 'loja1');
      const srv = servidor();
      // 1º envio: o servidor GRAVA e a resposta se perde.
      const k1 = await enviar(a, tipo, dono, corpo, (chave) => { srv.gravar(chave, corpo); throw semResposta(); }, opcoes);
      // 2º envio: o limite do servidor responde 429 ANTES de o serviço consultar a chave (nada gravado).
      const k2 = await enviar(a, tipo, dono, corpo, () => { throw limite(); }, opcoes);
      assert.equal(k2, k1, `${tipo}: o reenvio leva a mesma chave`);
      assert.equal(PC.intencoesPendentes(a, tipo, dono).length, 1, `${tipo}: o 429 não decide — a intenção segue guardada`); // antes: 0
      // Os escopos: outra pessoa e outra loja não herdam a chave pendente (e não a apagam).
      assert.notEqual(PC.chaveDaIntencao(a, tipo, PC.donoDaIntencao('bia', 'loja1'), corpo, () => 'de-bia', opcoes), k1, `${tipo}: outra pessoa`);
      assert.notEqual(PC.chaveDaIntencao(a, tipo, PC.donoDaIntencao('ana', 'loja2'), corpo, () => 'da-loja2', opcoes), k1, `${tipo}: outra loja`);
      // 3º envio, passado o limite: a MESMA chave — o servidor devolve o que a 1ª gravou; um registro só.
      const k3 = await enviar(a, tipo, dono, corpo, (chave) => srv.gravar(chave, corpo), opcoes);
      assert.equal(k3, k1, `${tipo}: depois do limite, a mesma chave`); // antes: outra chave
      assert.equal(srv.gravadas.size, 1, `${tipo}: uma gravação só`); // antes: 2 (a 2ª baixa de 3 kg)
      assert.deepEqual(PC.intencoesPendentes(a, tipo, dono), [], `${tipo}: a resposta da chave libera`);
      // O CONFLITO DEFINITIVO (409 do serviço — a chave já gravada com outro conteúdo): decide; a próxima é outra intenção.
      const k4 = await enviar(a, tipo, dono, corpo, () => { throw Object.assign(new Error('já criada'), { status: 409, code: 'ORDEM_JA_CRIADA' }); }, opcoes);
      assert.deepEqual(PC.intencoesPendentes(a, tipo, dono), [], `${tipo}: o 409 do serviço libera`);
      assert.notEqual(PC.chaveDaIntencao(a, tipo, dono, corpo, () => 'nova', opcoes), k4, `${tipo}: depois do 409, outra intenção`);
    }
    // A régua: o que não chegou ao serviço não decide; a recusa do serviço decide.
    for (const e of [{ status: 429 }, { status: 429, code: 'MUITAS_CHAMADAS' }, { status: 408 }, { status: 425 }, { status: 401, code: 'AUTH_UNAUTHENTICATED' },
      { status: 409, code: 'LOJA_CARREGANDO' }, { status: 403, code: 'TERMINAL_NAO_RECONHECIDO' }, { status: 0 }, { status: 503 }, {}])
      assert.equal(PC.respostaDecidiu(e), false, JSON.stringify(e));
    for (const e of [{ status: 400 }, { status: 403 }, { status: 404 }, { status: 409 }, { status: 409, code: 'LISTA_JA_CRIADA' }, { status: 422 }])
      assert.equal(PC.respostaDecidiu(e), true, JSON.stringify(e));
  });

  const OP = await carregar(join(src, 'components', 'ordens', 'leitura-das-ordens.ts'), 'leitura-das-ordens.mjs');
  const paginaDasOrdens = ler(join('app', 'ordens-producao', 'page.tsx'));

  await caso('EST-R4-09 (rodada 5): 20.001 pendências — chegam 20.000, o aviso NÃO diz "todas" e o "Mostrar mais" traz a que faltou', async () => {
    // O servidor simulado: 20.001 pendências em ordem (as mais recentes primeiro), páginas de 500 pelo cursor.
    const total = 20_001;
    const pend = Array.from({ length: total }, (_, i) => ({ id: `p${i}`, status: 'pendencia_critica', cursor: `c${i}` }));
    let chamadas = 0;
    const buscar = async (consulta) => {
      chamadas++;
      const u = new URLSearchParams(consulta);
      const limite = Number(u.get('limite'));
      const apos = u.get('apos');
      const de = apos ? pend.findIndex((o) => o.cursor === apos) + 1 : 0;
      return pend.slice(de, de + limite);
    };
    const p = await OP.lerPaginas(buscar, 'situacao=abertas&pendentes=true');
    assert.equal(p.linhas.length, 20_000);
    assert.equal(p.completo, false);
    assert.equal(chamadas, OP.TETO_DE_PAGINAS);
    const continuar = OP.continuacaoDe(p, { linhas: p.linhas, completo: true, apos: '' });
    assert.equal(OP.temMais(continuar), true);
    const aviso = OP.avisoDaLista({ continuar, abertas: 20_000, pendencias: 20_000, encerradas: 0 });
    assert.doesNotMatch(aviso, /todas/i); // antes: "(e todas as pendências)"
    assert.match(aviso, /20\.000 pendências/);
    assert.match(aviso, /HÁ MAIS pendências/);
    assert.match(aviso, /Mostrar mais/);
    // "Mostrar mais": continua de onde parou e traz só a que faltou — sem repetir.
    const mais = await OP.lerPaginas(buscar, 'situacao=abertas&pendentes=true', continuar.pendencias);
    assert.deepEqual(mais.linhas.map((o) => o.id), ['p20000']);
    assert.equal(mais.completo, true);
    const juntas = OP.juntarSemRepetir(p.linhas, p.linhas.slice(0, 3), mais.linhas);
    assert.equal(juntas.length, total);
    assert.equal(OP.temMais(OP.continuacaoDe(mais, null)), false);
    assert.equal(OP.avisoDaLista({ continuar: OP.continuacaoDe(mais, null), abertas: total, pendencias: total, encerradas: 0 }), null);
    // Só as abertas paradas no teto: aí sim "todas as pendências" (a leitura delas chegou ao fim).
    assert.match(OP.avisoDaLista({ continuar: { pendencias: '', abertas: 'cX' }, abertas: 20_000, pendencias: 7, encerradas: 0 }), /todas as 7 pendências, mas há mais ordens em aberto/);
    assert.match(OP.avisoDaLista({ continuar: { pendencias: '', abertas: '' }, abertas: 3, pendencias: 0, encerradas: OP.LIMITE }), /no máximo 500 ordens encerradas/);
    // A página: o aviso vem do `avisoDaLista` e o botão "Mostrar mais" chama a continuação.
    assert.doesNotMatch(paginaDasOrdens, /\(e todas as pendências\)/);
    assert.match(paginaDasOrdens, /const aviso = avisoDaLista\(\{ continuar, abertas: abertas\.length, pendencias, encerradas: encerradas\.length \}\)/);
    assert.match(paginaDasOrdens, /onClick=\{\(\) => void mostrarMais\(\)\}/);
    assert.match(paginaDasOrdens, /c\.pendencias \? lerPaginas\(buscarOrdens, PENDENTES, c\.pendencias\)/);
  });

  // EST-R6-04: a tela de mentira com os MESMOS callbacks da página (`carregar` e `mostrarMais`), ligada às leituras pelo helper que
  // a PÁGINA usa (`const ler = useRef(<helper>()).current`) — com a página antiga (um `soAMaisNova` só), o cenário reproduz o defeito.
  const quadroDeTeste = () => {
    const fabrica = /const ler = useRef\((\w+)\(\)\)\.current;/.exec(paginaDasOrdens)?.[1];
    assert.ok(fabrica && typeof L[fabrica] === 'function', 'a página cria as leituras por um helper de leitura-mais-nova');
    const ler = L[fabrica]();
    const carga = ler.carregar ?? ler;
    const mais = ler.continuar ?? ler;
    // A tela com 30 dias: 20 mil abertas (aqui 2), o cursor do "Mostrar mais" e as encerradas de 30 dias.
    const tela = { abertas: ['a1', 'a2'], continuar: { pendencias: 'c30', abertas: '' }, encerradas: ['enc 5 dias', 'enc 20 dias'], periodoLido: '30', erro: '', toast: '' };
    const carregar = (dias, d) => {
      tela.erro = '';
      return carga(() => d.p, ([abertas, continuar, encerradas]) => Object.assign(tela, { abertas, continuar, encerradas, periodoLido: dias }), (e) => (tela.erro = e.message));
    };
    const mostrarMais = (d) =>
      mais(() => d.p, ([linhas, continuar]) => Object.assign(tela, { abertas: [...tela.abertas, ...linhas], continuar }), (e) => (tela.toast = e.message));
    return { tela, carregar, mostrarMais };
  };
  const de7Dias = [['b1', 'b2'], { pendencias: 'c7', abertas: '' }, ['enc 5 dias']];
  const paginaDaLista30 = [['a3'], { pendencias: '', abertas: '' }];

  await caso('EST-R6-04: 30 dias com "Mostrar mais" disponível → escolher 7 e tocar "Mostrar mais" antes da resposta: 7 dias aparece nas DUAS ordens de resposta', async () => {
    // (a) A página de abertas chega DEPOIS da carga de 7 dias (o caso do auditor): a carga pinta; a página da lista velha é descartada.
    {
      const { tela, carregar, mostrarMais } = quadroDeTeste();
      const d7 = adiada();
      const dm = adiada();
      const r7 = carregar('7', d7);
      const rm = mostrarMais(dm);
      d7.ok(de7Dias);
      await r7;
      dm.ok(paginaDaLista30);
      await rm;
      assert.deepEqual(tela.encerradas, ['enc 5 dias'], 'as encerradas de 7 dias'); // antes: as de 30 dias
      assert.equal(tela.periodoLido, '7'); // antes: '30' com o seletor em 7
      assert.deepEqual(tela.abertas, ['b1', 'b2'], 'a página do cursor da lista de 30 não entra na lista nova');
      assert.deepEqual(tela.continuar, { pendencias: 'c7', abertas: '' }, 'o cursor é o da lista que está na tela');
    }
    // (b) A página chega ANTES: entra na lista que ainda está na tela; a carga de 7 dias, depois, pinta por cima.
    {
      const { tela, carregar, mostrarMais } = quadroDeTeste();
      const d7 = adiada();
      const dm = adiada();
      const r7 = carregar('7', d7);
      const rm = mostrarMais(dm);
      dm.ok(paginaDaLista30);
      await rm;
      assert.deepEqual(tela.abertas, ['a1', 'a2', 'a3']);
      d7.ok(de7Dias);
      await r7;
      assert.deepEqual([tela.encerradas, tela.periodoLido, tela.abertas], [['enc 5 dias'], '7', ['b1', 'b2']]); // antes: 30 dias
    }
    // (c) A ordem inversa dos cliques ("Mostrar mais" e depois 7): 7 dias aparece nas duas ordens de resposta.
    for (const paginaPrimeiro of [true, false]) {
      const { tela, carregar, mostrarMais } = quadroDeTeste();
      const d7 = adiada();
      const dm = adiada();
      const rm = mostrarMais(dm);
      const r7 = carregar('7', d7);
      if (paginaPrimeiro) { dm.ok(paginaDaLista30); await rm; d7.ok(de7Dias); await r7; } else { d7.ok(de7Dias); await r7; dm.ok(paginaDaLista30); await rm; }
      assert.deepEqual([tela.encerradas, tela.periodoLido, tela.abertas], [['enc 5 dias'], '7', ['b1', 'b2']], `página primeiro: ${paginaPrimeiro}`);
    }
  });

  await caso('EST-R6-04: o erro e a recarga — a falha da carga de 7 dias aparece; a falha da página da lista velha não; a recarga depois de uma ação também prende o cursor', async () => {
    // A carga de 7 FALHA com a página em voo: o erro aparece (antes era descartado e a tela seguia em 30 dias, seletor em 7).
    {
      const { tela, carregar, mostrarMais } = quadroDeTeste();
      const d7 = adiada();
      const dm = adiada();
      const r7 = carregar('7', d7);
      const rm = mostrarMais(dm);
      d7.falha(new Error('503 nas ordens'));
      await r7;
      assert.equal(tela.erro, '503 nas ordens');
      dm.ok(paginaDaLista30);
      await rm;
    }
    // A página da lista de 30 FALHA depois de a de 7 pintar: o erro dela não vira aviso (o cursor nem é mais o da tela).
    {
      const { tela, carregar, mostrarMais } = quadroDeTeste();
      const d7 = adiada();
      const dm = adiada();
      const r7 = carregar('7', d7);
      const rm = mostrarMais(dm);
      d7.ok(de7Dias);
      await r7;
      dm.falha(new Error('sem rede'));
      await rm;
      assert.equal(tela.toast, '');
      assert.equal(tela.periodoLido, '7');
    }
    // A página falha com a lista dela AINDA na tela: o aviso aparece.
    {
      const { tela, mostrarMais } = quadroDeTeste();
      const dm = adiada();
      const rm = mostrarMais(dm);
      dm.falha(new Error('sem rede'));
      await rm;
      assert.equal(tela.toast, 'sem rede');
    }
    // A recarga depois de uma ação (`recarregar` = a mesma carga, no período de agora) com uma página em voo: a página velha sai.
    {
      const { tela, carregar, mostrarMais } = quadroDeTeste();
      const dm = adiada();
      const rm = mostrarMais(dm);
      const dr = adiada();
      const rr = carregar('30', dr);
      dr.ok([['a1', 'a2', 'nova'], { pendencias: 'c30b', abertas: '' }, ['enc 5 dias', 'enc 20 dias']]);
      await rr;
      dm.ok(paginaDaLista30);
      await rm;
      assert.deepEqual(tela.abertas, ['a1', 'a2', 'nova']);
      assert.deepEqual(tela.continuar, { pendencias: 'c30b', abertas: '' });
    }
    // A página: a carga e o "Mostrar mais" pelas duas filas do mesmo helper.
    const carga = paginaDasOrdens.slice(paginaDasOrdens.indexOf('const carregar = useCallback('), paginaDasOrdens.indexOf('async function mostrarMais('));
    const maisDaPagina = paginaDasOrdens.slice(paginaDasOrdens.indexOf('async function mostrarMais('), paginaDasOrdens.indexOf('useEffect('));
    assert.match(paginaDasOrdens, /const ler = useRef\(cargaComContinuacao\(\)\)\.current;/);
    assert.match(carga, /return ler\.carregar\(/);
    assert.match(maisDaPagina, /await ler\.continuar\(/);
  });

  await caso('EST-R6-04 (contrato das páginas): 500 ordens e depois um OBJETO no lugar da página seguinte → erro, não "chegou ao fim com 500"', async () => {
    const lote = Array.from({ length: OP.LIMITE }, (_, i) => ({ id: `o${i}`, cursor: `c${i}` }));
    let vez = 0;
    const buscar = async () => (vez++ === 0 ? lote : { mensagem: 'formato inesperado' });
    await assert.rejects(() => OP.lerPaginas(buscar, 'situacao=abertas'), /formato inesperado/); // antes: { linhas: 500, completo: true }
    // O controle: com a lista certa, as 501.
    let v2 = 0;
    const certo = async () => (v2++ === 0 ? lote : [{ id: 'o500', cursor: 'c500' }]);
    const r = await OP.lerPaginas(certo, 'situacao=abertas');
    assert.equal(r.linhas.length, OP.LIMITE + 1);
    assert.equal(r.completo, true);
    // As encerradas também passam pela régua da lista.
    assert.match(paginaDasOrdens, /situacao=encerradas[^\n]*\.then\(listaDaResposta\)/);
  });

  await caso('EST-R5-06: 30 dias e logo 7 — a resposta de 30 chegando DEPOIS não pinta, e o rótulo é o do período que a tela mostra', async () => {
    // O cenário do auditor com o mesmo `soAMaisNova` da página: a de 7 volta primeiro ([5 dias]); a de 30 ([5, 20 dias]) depois.
    const lerOrdens = L.soAMaisNova();
    const tela = { encerradas: null, periodoLido: null, erro: '' };
    const aplicar = (dias) => (e) => { tela.encerradas = e; tela.periodoLido = dias; };
    const de30 = adiada();
    const de7 = adiada();
    const r30 = lerOrdens(() => de30.p, aplicar('30'), (e) => (tela.erro = String(e)));
    const r7 = lerOrdens(() => de7.p, aplicar('7'), (e) => (tela.erro = String(e)));
    de7.ok(['5 dias']);
    await r7;
    de30.ok(['5 dias', '20 dias']);
    assert.equal(await r30, false);
    assert.deepEqual(tela, { encerradas: ['5 dias'], periodoLido: '7', erro: '' }); // antes: as de 30 sob o rótulo "7 dias"
    // O caminho de erro também: a de 30 falhando depois não troca a lista boa de 7 por "erro".
    const de30b = adiada();
    const de7b = adiada();
    const e30 = lerOrdens(() => de30b.p, aplicar('30'), (e) => (tela.erro = String(e)));
    const e7 = lerOrdens(() => de7b.p, aplicar('7'), (e) => (tela.erro = String(e)));
    de7b.ok(['5 dias']);
    await e7;
    de30b.falha(new Error('503'));
    await e30;
    assert.equal(tela.erro, '');
    // A página: as TRÊS leituras numa vez só de `ler`; o rótulo pelo período lido; a releitura depois da ação pelo período de AGORA.
    // (Rodada 6, EST-R6-04: a fila da carga é a `ler.carregar` do `cargaComContinuacao`, um `soAMaisNova` só para as cargas.)
    assert.match(paginaDasOrdens, /const ler = useRef\(cargaComContinuacao\(\)\)\.current;/);
    const carga = paginaDasOrdens.slice(paginaDasOrdens.indexOf('const carregar = useCallback('), paginaDasOrdens.indexOf('async function mostrarMais('));
    assert.match(carga, /return ler\.carregar\(/);
    assert.match(carga, /lerPaginas\(buscarOrdens, PENDENTES\)/);
    assert.match(carga, /situacao=encerradas/);
    assert.match(carga, /setPeriodoLido\(dias\);/);
    assert.match(carga, /\(e\) => setErroCarga\(/);
    assert.doesNotMatch(carga, /try \{/);
    assert.match(paginaDasOrdens, /const rotuloPeriodo = PERIODOS\.find\(\(p\) => p\.v === periodoLido\)/);
    assert.match(paginaDasOrdens, /const recarregar = \(\) => carregar\(periodoDaTela\(periodoAgora\)\);/);
    assert.doesNotMatch(paginaDasOrdens, /periodo \? rotuloPeriodo/);
  });

  await caso('EST-R1-40: ficha com preço R$ 32 — limpar o campo e salvar manda `null` (o servidor limpa); R$ 28 troca; sem mexer, ausente', async () => {
    // O cenário do auditor: o PATCH omitia o campo (`pv || undefined`) e o serviço mantinha os R$ 32. A regra é a do custo manual
    // (V122, `lib/campo-opcional.ts`): esvaziado agora → null; vazio que já era vazio → ausente; digitado → o número.
    assert.equal(O.valorOpcionalDaEdicao('', '32.00'), null);
    assert.equal(O.valorOpcionalDaEdicao('28', '32.00'), 28);
    assert.equal(O.valorOpcionalDaEdicao('32', '32.00'), 32);
    assert.equal(O.valorOpcionalDaEdicao('', null), undefined); // ficha nova ou sem preço: nada a limpar
    const pagina = ler(join('app', 'fichas', 'page.tsx'));
    // O corpo é montado por `corpoDoFormulario` (EST-R1-81: o salvar da edição manda só o que mudou desde que a gaveta abriu).
    const corpo = pagina.slice(pagina.indexOf('function corpoDoFormulario('), pagina.indexOf('export default function FichasPage'));
    assert.match(corpo, /precoVenda: valorOpcionalDaEdicao\(e\.precoVenda, editando \? e\.precoAntes : null\),/);
    assert.doesNotMatch(corpo, /precoVenda: pv \|\| undefined/); // antes: o vazio virava ausente e o preço antigo ficava
    // O "antes" é o preço que a ficha aberta trouxe do servidor — e a nova (ou o duplicar) começa sem ele.
    assert.match(pagina, /precoAntes: f\.precoVenda != null \? String\(f\.precoVenda\) : '',/);
    assert.match(pagina.slice(pagina.indexOf('function editar('), pagina.indexOf('async function confirmarEmbalagem(')), /setPrecoAntes\(e\.precoAntes\);/);
    assert.match(pagina.slice(pagina.indexOf('function resetForm('), pagina.indexOf('function editar(')), /setPrecoAntes\(''\);/);
  });

  // ── Auditoria do Estoque (prompt único, "Rodada 1", 04/12/2026), frente A: a gaveta de movimento de Estoque › Produtos ─────────
  // EST-R1-21: a resposta perdida DEPOIS da gravação e o "Registrar movimento" de novo lançavam a entrada outra vez (10 → 14).
  // EST-R1-23: a gaveta aberta em kg e o cadastro trocado para g — a entrada de 2 entrava como 2 g. EST-R1-25: a data inicial e a
  // mandada eram o dia de São Paulo (23h30 de 31/12 em Manaus → 01/01).
  await caso('EST-R1-21/23/25: a gaveta de movimento manda a chave da intenção, a unidade vista e só a data escolhida (o dia da loja)', async () => {
    const secao = ler(join('components', 'estoque', 'produtos-secao.tsx'));
    const g = secao.slice(secao.indexOf('function MovimentarDialogo('), secao.indexOf('function ExcluirDialogo('));
    assert.ok(g.length > 0, 'a gaveta de movimento existe');
    // EST-R1-21: a chave pelo helper ANTES do envio, presa à pessoa e à loja, uma intenção por produto; liberada só pela resposta.
    assert.match(g, /donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\)/);
    assert.match(g, /const tipoDaIntencao = `\$\{TIPO_DO_MOVIMENTO\}:\$\{item\.id\}`;/);
    const iChave = g.indexOf('chaveDaIntencao(armazem, tipoDaIntencao, dono, corpo, uuid, { qualquerConteudo: true })');
    const iEnvio = g.indexOf("api.post('/estoque/movimentos', { chave, ...corpo })");
    const iLibera = g.indexOf('liberarIntencao(armazem, tipoDaIntencao, chave)');
    assert.ok(iChave >= 0 && iChave < iEnvio, 'a chave é guardada ANTES do envio');
    assert.ok(iLibera > iEnvio, 'só a resposta libera');
    assert.ok(g.includes('respostaDecidiu(err)) liberarIntencao(armazem, tipoDaIntencao, chave)'), 'a recusa (4xx) libera');
    assert.doesNotMatch(g, /useRef\(uuid\(\)\)/);
    // EST-R1-23: a unidade que a pessoa vê vai junto.
    assert.match(g, /unidade: un,/);
    // EST-R1-25: o dia da loja do servidor; só a data escolhida vai.
    assert.ok(g.replace(/\s+/g, '').includes("api.get('/estoque/hoje')"), 'lê o dia da loja');
    assert.match(g, /if \(vivo && dia && !dataEscolhida\.current\) setData\(dia\)/);
    assert.match(g, /data: dataParaEnviar\(data, dataEscolhida\.current\)/);
    assert.match(g, /dataEscolhida\.current = true;/);
    assert.doesNotMatch(g, /timeZone: 'America\/Sao_Paulo'/);
    // As recusas que mudam o que a lista mostra (a unidade mudou; o movimento já tinha entrado): fechar relê a lista.
    assert.match(g, /codigo === 'UNIDADE_MUDOU' \|\| codigo === 'MOVIMENTO_JA_LANCADO'/);
    assert.match(g, /aoFechar=\{fechar\}/);
  });

  // ── Auditoria do Estoque R1b (2º PDF, 04/12/2026), frente B: ordens de produção e fichas técnicas ─────────────────────────────
  // EST-R1-52: na gaveta Nova ordem, a ficha do pesto punha o "Pesto pronto" como saída; trocar para a ficha do molho de tomate (sem
  // produto ligado) mantinha o pesto e a ordem de 3 kg de molho dava entrada de 3 kg de "Pesto pronto". A régua da tela é a do servidor
  // (`ProducaoService.exigirSaidaDaFicha`): o produto feito por OUTRA ficha não serve; o sem ficha ligada e o desta ficha servem.
  await caso('EST-R1-52: trocar a ficha do pesto pela do molho tira o "Pesto pronto" e pede nova escolha; a escolha do gestor que serve fica', async () => {
    const S = await carregar(join(src, 'lib', 'saida-da-ficha.ts'), 'saida-da-ficha.mjs');
    const itens = [
      { id: 'pesto-pronto', nome: 'Pesto pronto', fichaId: 'pesto' },
      { id: 'molho-pronto', nome: 'Molho pronto', fichaId: null },
      { id: 'massa-pronta', nome: 'Massa pronta', fichaId: 'massa' },
    ];
    // A ficha do pesto: o único produto dela entra sozinho.
    const pesto = S.saidaAoTrocarFicha({ fichaId: 'pesto', saidaAtual: '', escolhidaPeloGestor: false, itens });
    assert.deepEqual(pesto, { itemSaidaId: 'pesto-pronto', escolhidaPeloGestor: false, saiu: null });
    // O cenário do auditor: troca para o molho de tomate (nenhum produto ligado) — antes ficava 'pesto-pronto'.
    const molho = S.saidaAoTrocarFicha({ fichaId: 'tomate', saidaAtual: pesto.itemSaidaId, escolhidaPeloGestor: pesto.escolhidaPeloGestor, itens });
    assert.equal(molho.itemSaidaId, '');
    assert.equal(molho.saiu?.nome, 'Pesto pronto');
    // Troca para a ficha da massa: o produto dela entra no lugar.
    assert.equal(S.saidaAoTrocarFicha({ fichaId: 'massa', saidaAtual: 'pesto-pronto', escolhidaPeloGestor: false, itens }).itemSaidaId, 'massa-pronta');
    // A escolha EXPLÍCITA do gestor: o produto sem ficha ligada fica ao trocar a ficha (e "nenhum" escolhido também).
    assert.deepEqual(S.saidaAoTrocarFicha({ fichaId: 'massa', saidaAtual: 'molho-pronto', escolhidaPeloGestor: true, itens }), { itemSaidaId: 'molho-pronto', escolhidaPeloGestor: true, saiu: null });
    assert.equal(S.saidaAoTrocarFicha({ fichaId: 'pesto', saidaAtual: '', escolhidaPeloGestor: true, itens }).itemSaidaId, '');
    // ...mas a escolha explícita do produto de OUTRA ficha não passa para esta.
    assert.equal(S.saidaAoTrocarFicha({ fichaId: 'tomate', saidaAtual: 'pesto-pronto', escolhidaPeloGestor: true, itens }).itemSaidaId, '');
    // A lista oferece só o que serve para a ficha (sem ficha escolhida, todos).
    assert.deepEqual(S.saidasDaFicha(itens, 'tomate').map((x) => x.id), ['molho-pronto']);
    assert.deepEqual(S.saidasDaFicha(itens, 'pesto').map((x) => x.id), ['pesto-pronto', 'molho-pronto']);
    assert.equal(S.saidasDaFicha(itens, '').length, 3);
    // A gaveta usa a régua: na troca da ficha, nas opções e na escolha do gestor; o aviso pede nova escolha.
    const tela = ler(join('components', 'ordens', 'ordem-form.tsx'));
    assert.match(tela, /saidaAoTrocarFicha\(\{ fichaId, saidaAtual: f\.itemSaidaId, escolhidaPeloGestor: f\.saidaEscolhida, itens: insumos\?\.itens \?\? \[\] \}\)/);
    assert.match(tela, /muda\(\{ fichaId, itemSaidaId: r\.itemSaidaId, saidaEscolhida: r\.escolhidaPeloGestor \}\)/);
    assert.match(tela, /saidasDaFicha\(insumos\?\.itens \?\? \[\], f\.fichaId\)\.map/);
    assert.match(tela, /muda\(\{ itemSaidaId: e\.target\.value, saidaEscolhida: true \}\)/);
    assert.match(tela, /data-aviso-saida="trocou-a-ficha"/);
    assert.doesNotMatch(tela, /\.\.\.\(fichaId && feitos\.length === 1 \? \{ itemSaidaId: feitos\[0\]\.id \} : \{\}\)/); // antes: a ficha nova sem produto mantinha o da anterior
  });

  // EST-R1-53: a ficha aceitava a quantidade negativa (2 kg de carne a R$ 10 + −1 kg de molho a R$ 5 = custo previsto R$ 15), e a
  // produção ignorava a linha. A tela confere com a regra e a frase do servidor (`fichas.service › conferirNumerosDasLinhas`).
  await caso('EST-R1-53: a linha com quantidade, fator ou custo negativo não sai da tela; zero e vazio seguem valendo', async () => {
    const F = await carregar(join(src, 'lib', 'linha-da-ficha.ts'), 'linha-da-ficha.mjs');
    // O cenário do auditor: −1 kg de molho.
    assert.deepEqual(F.problemaDaLinha({ insumoNome: 'Molho', quantidade: '-1', fatorCorrecao: '1', custoUnitario: '5' }, 2), {
      campo: 'quantidade',
      mensagem: 'Quantidade de "Molho": informe um número igual ou maior que zero.',
    });
    assert.equal(F.problemaDaLinha({ insumoNome: 'Carne', quantidade: '2', fatorCorrecao: '1', custoUnitario: '10' }, 1), null);
    assert.equal(F.problemaDaLinha({ insumoNome: 'Sal', quantidade: '-0.5', fatorCorrecao: '1', custoUnitario: '' }, 3)?.campo, 'quantidade');
    assert.equal(F.problemaDaLinha({ insumoNome: 'Batata', quantidade: '1', fatorCorrecao: '-1.2', custoUnitario: '3' }, 1)?.campo, 'fatorCorrecao');
    assert.equal(F.problemaDaLinha({ insumoNome: 'Óleo', quantidade: '1', fatorCorrecao: '1', custoUnitario: '-4' }, 1)?.campo, 'custoUnitario');
    // Na linha ligada (estoque ou sub-receita) o custo é travado na tela: o negativo gravado antes não prende a pessoa e vai como zero.
    assert.equal(F.problemaDaLinha({ insumoNome: 'Farinha', itemId: 'f', quantidade: '1', fatorCorrecao: '1', custoUnitario: '-4' }, 1), null);
    assert.equal(F.problemaDaLinha({ insumoNome: 'Massa', subFichaId: 'm', quantidade: '1', fatorCorrecao: '1', custoUnitario: '-4' }, 1), null);
    assert.equal(F.problemaDaLinha({ insumoNome: 'Farinha', itemId: 'f', quantidade: '-1', fatorCorrecao: '1', custoUnitario: '4' }, 1)?.campo, 'quantidade');
    assert.deepEqual(['-4', '', '0', '2.5', 'x'].map(F.custoParaSalvar), [0, 0, 0, 2.5, 0]);
    // Vazio e zero valem o padrão do salvar (quantidade 0, fator 1, custo 0): a tela não os recusa.
    assert.equal(F.problemaDaLinha({ insumoNome: 'Água', quantidade: '', fatorCorrecao: '', custoUnitario: '' }, 1), null);
    assert.equal(F.problemaDaLinha({ insumoNome: 'Água', quantidade: '0', fatorCorrecao: '0', custoUnitario: '0' }, 1), null);
    // A linha sem nome é dita pela posição; o id do campo é o que a tela usa para focar.
    assert.match(F.problemaDaLinha({ insumoNome: '', quantidade: '-1' }, 4).mensagem, /"ingrediente 4"/);
    assert.equal(F.idDoCampoDaLinha('quantidade', 3), 'ing-quantidade-3');
    // A tela: confere antes de montar o corpo, foca o campo recusado e o marca (`aria-invalid`).
    const pagina = ler(join('app', 'fichas', 'page.tsx'));
    const salvar = pagina.slice(pagina.indexOf('async function salvar()'), pagina.indexOf('const body ='));
    assert.match(salvar, /const problema = problemaDaLinha\(i, idx \+ 1\);/);
    assert.match(salvar, /document\.getElementById\(campo\)\?\.focus\(\);\s+return;/);
    assert.match(pagina, /custoUnitario: custoParaSalvar\(i\.custoUnitario\),/);
    for (const campo of ['quantidade', 'fatorCorrecao', 'custoUnitario'])
      assert.match(pagina, new RegExp(`<Input id=\\{idDoCampoDaLinha\\('${campo}', idx\\)\\}[^>]*aria-invalid=\\{campoInvalido === idDoCampoDaLinha\\('${campo}', idx\\) \\|\\| undefined\\}`));
  });

  // ── Auditoria do Estoque, 2º PDF da rodada 1 (EST-R1-51..71), frente C: etiquetas de validade e vistorias ────────────────────────
  // EST-R1-54: no "Usado" o campo de fabricação SAÍA da tela e a data continuava no envio — e o servidor ignorava a fabricação no
  // usado. Agora o campo fica nos dois modos (o "Manipulado em" do mockup), com a explicação da validade aberta.
  await caso('EST-R1-54: a data de fabricação aparece no "Novo" e no "Usado" — nada sai da tela e continua no envio', async () => {
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const g = tela.slice(tela.indexOf('function GerarEtiqueta('), tela.indexOf('function PerdaDialogo('));
    assert.ok(g.length > 0, 'a gaveta Gerar existe');
    assert.doesNotMatch(g, /\{tipoUso === 'novo' && \(\s*<div className="space-y-1\.5">\s*<Label htmlFor="etq-fab">/, 'o campo não depende do modo');
    assert.match(g, /<Label htmlFor="etq-fab">Data de fabricação<\/Label>/);
    assert.match(g, /aria-describedby=\{tipoUso === 'usado' \? 'etq-fab-ajuda' : undefined\}/);
    assert.match(g, /id="etq-fab-ajuda"/);
  });

  // EST-R1-57: a resposta da vistoria se perdia e o "Registrar vistoria" de novo gravava a 2ª. A chave da intenção pelo helper, presa
  // à pessoa e à loja, guardada ANTES do envio, liberada pela resposta ou pela recusa que decidiu (o 409 com o gravado).
  await caso('EST-R1-57: a gaveta da vistoria manda a chave da intenção (sobrevive ao recarregar) e só a resposta a libera', async () => {
    const tela = ler(join('components', 'estoque', 'vistorias-secao.tsx'));
    assert.match(tela, /const TIPO_DA_VISTORIA = 'vistoria-registrar';/);
    assert.match(tela, /donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\)/);
    const iChave = tela.indexOf('chaveDaIntencao(armazem, TIPO_DA_VISTORIA, dono, corpo, uuid, { qualquerConteudo: true })');
    const iEnvio = tela.indexOf("api.post('/vistorias', { ...corpo, chave })");
    assert.ok(iChave >= 0 && iChave < iEnvio, 'a chave é guardada ANTES do envio');
    assert.ok(tela.indexOf('liberarIntencao(armazem, TIPO_DA_VISTORIA, chave)') > iEnvio, 'só a resposta libera');
    assert.ok(tela.includes('respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DA_VISTORIA, chave)'), 'a recusa (4xx) libera');
    assert.doesNotMatch(tela, /useRef\(uuid\(\)\)/);
    // A data continua só a ESCOLHIDA (EST-R1-34): a chave não muda essa regra.
    assert.match(tela, /data: dataParaEnviar\(data, dataEscolhida\.current\)/);
  });

  // EST-R1-55: às 23h59min50s de 04/12 em São Paulo, o aparelho 20 s adiantado abria a gaveta com 05/12 e MANDAVA 05/12 — a etiqueta
  // de 5 dias vencia em 10/12, não 09/12. Agora a gaveta abre pelo dia que o servidor devolve com as fontes e só manda a data escolhida.
  await caso('EST-R1-55: a gaveta abre com o dia do SERVIDOR (não o do aparelho) e só manda a fabricação que a pessoa escolheu', async () => {
    const DG = await carregar(join(src, 'lib', 'dia-da-gaveta.ts'), 'dia-da-gaveta-c.mjs');
    const adiantado = new Date('2026-12-05T03:00:10Z'); // o aparelho 20 s à frente: 00h00min10s de 05/12 em São Paulo
    assert.equal(R.fabricacaoInicial({ hoje: '2026-12-04', fuso: 'America/Sao_Paulo' }, adiantado), '2026-12-04');
    assert.equal(R.fabricacaoInicial({ hoje: 'amanhã', fuso: 'America/Sao_Paulo' }, adiantado), '2026-12-05'); // resposta estranha: o fuso
    assert.equal(R.fabricacaoInicial(null, adiantado), '2026-12-05'); // sem fontes ainda: o da operação
    // Sem escolha, nada vai (o servidor grava o dia da loja na hora de gravar); a escolhida vai como está.
    assert.equal(DG.dataParaEnviar('2026-12-04', false), undefined);
    assert.equal(DG.dataParaEnviar('2026-12-05', true), '2026-12-05');
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const g = tela.slice(tela.indexOf('function GerarEtiqueta('), tela.indexOf('function PerdaDialogo('));
    assert.match(g, /useState\(\(\) => fabricacaoInicial\(fontes\)\)/);
    assert.match(g, /if \(!fabricacaoTocada\.current\) setFabricacao\(fabricacaoInicial\(\{ hoje: fontes\.hoje, fuso: fontes\.fuso \}\)\);\s*\}, \[fontes\.hoje, fontes\.fuso\]\);/);
    assert.match(g, /fabricacao: dataParaEnviar\(fabricacao, fabricacaoTocada\.current\),/);
    assert.doesNotMatch(g, /^\s*fabricacao,\s*$/m, 'a data da tela não vai sem ter sido escolhida');
    assert.doesNotMatch(g, /hojeNoFusoDaLoja\(/, 'a gaveta não abre pelo relógio do aparelho quando o servidor deu o dia');
    // As fontes da página podem ter horas: a gaveta relê ao abrir (o dia do servidor e as fontes de agora).
    assert.match(g, /useEffect\(\(\) => \{\s*aoTentarFontes\(\);\s*\/\/ eslint-disable-next-line react-hooks\/exhaustive-deps\s*\}, \[\]\);/);
  });

  // EST-R1-56: a gaveta aberta antes da exclusão gerava etiqueta do produto excluído. O servidor recusa com 409 `FONTE_INDISPONIVEL`
  // (o motivo na mensagem); a gaveta relê as fontes e a escolhida, que saiu da lista, volta a "— escolha —" com o aviso.
  await caso('EST-R1-56: a fonte que saiu — a gaveta relê as fontes no 409 FONTE_INDISPONIVEL e desmarca a escolhida que sumiu', async () => {
    const tela = ler(join('components', 'estoque', 'etiquetas-secao.tsx'));
    const g = tela.slice(tela.indexOf('function GerarEtiqueta('), tela.indexOf('function PerdaDialogo('));
    const iCatch = g.indexOf('} catch (err: any) {');
    assert.ok(iCatch > 0 && g.indexOf("if (err?.code === 'FONTE_INDISPONIVEL') aoTentarFontes();", iCatch) > iCatch, 'o 409 relê as fontes');
    assert.match(g, /if \(!fontesLidas \|\| !fonteKey \|\| chaves\.includes\(fonteKey\)\) return;\s*setFonteKey\(''\);/);
    assert.match(g, /setErro\(\(atual\) => atual \|\| 'A fonte escolhida saiu da lista \(excluída, desativada ou esgotada\)\. Escolha de novo\.'\);/);
  });

  // ── Auditoria do Estoque R1b (2º PDF), frente D: o painel da operação e a lista de contagem ───────────────────────────────
  const LLd = await carregar(join(src, 'lib', 'lista-lida.ts'), 'lista-lida-d.mjs');
  const paginaDoEstoque = ler(join('app', 'operacao', 'page.tsx'));

  // EST-R1-45 (variante): as TRÊS leituras falham (falha geral) e depois voltam — o aviso antigo ficava (um `erro` à parte,
  // ligado só na falha geral e nunca limpo). Agora o aviso sai do estado de cada leitura: some na recuperação; a falha guarda a
  // última lista boa (V37).
  await caso('EST-R1-45 (variante): falha geral e recuperação — o aviso some e a falha manteve a última leitura boa', async () => {
    const ok = (value) => ({ status: 'fulfilled', value });
    const caiu = { status: 'rejected', reason: Object.assign(new Error('Serviço indisponível'), { status: 503 }) };
    const nomes = ['os produtos', 'as categorias', 'os fornecedores'];
    const leituras = (ls) => ls.map((lista, i) => ({ nome: nomes[i], lista }));
    let ls = [[{ id: 'q1', nome: 'Queijo' }], [{ id: 'c1' }], [{ id: 'f1' }]].map((v) => LLd.proximaLista(LLd.listaNaoLida(), ok(v)));
    ls = ls.map((l) => LLd.proximaLista(l, caiu)); // a falha geral
    assert.equal(
      LLd.avisoDasLeituras(leituras(ls)),
      'Não consegui ler os produtos, as categorias e os fornecedores agora (Serviço indisponível). A tela mostra a última leitura.',
    );
    assert.deepEqual(ls[0].linhas, [{ id: 'q1', nome: 'Queijo' }]); // o último carregamento válido fica
    ls = ls.map((l, i) => LLd.proximaLista(l, ok([[{ id: 'q1', nome: 'Queijo' }, { id: 'q2', nome: 'Leite' }], [{ id: 'c1' }], [{ id: 'f1' }]][i])));
    assert.equal(LLd.avisoDasLeituras(leituras(ls)), null); // a recuperação limpa o aviso
    assert.equal(ls[0].linhas.length, 2);
    // A página: nenhum erro guardado à parte — o aviso é só o derivado das leituras, com "Tentar de novo".
    assert.doesNotMatch(paginaDoEstoque, /setErro\(/);
    assert.doesNotMatch(paginaDoEstoque, /const \[erro, setErro\]/);
    assert.match(paginaDoEstoque, /const avisoDaLeitura = avisoDasLeituras\(\[/);
    assert.match(paginaDoEstoque, /onClick=\{\(\) => reload\(\)\}>Tentar de novo</);
  });

  // EST-R1-46 (variante): a falha ao LER a pausa automática deixava o interruptor "ligado" (nascia ligado e a falha não mudava
  // nada). Agora só o valor confirmado pelo servidor aparece; a falha diz "Não consegui ler…" com "Tentar de novo"; a recusa some.
  await caso('EST-R1-46 (variante): a pausa automática só aparece confirmada — falha mostra "não consegui ler" e "Tentar de novo"', async () => {
    assert.deepEqual(LLd.ajusteNaoLido(), { valor: null, estado: 'carregando', motivo: '' });
    assert.deepEqual(LLd.proximoAjuste({ status: 'fulfilled', value: { ativo: false } }), { valor: false, estado: 'ok', motivo: '' });
    assert.deepEqual(LLd.proximoAjuste({ status: 'fulfilled', value: { ativo: true } }), { valor: true, estado: 'ok', motivo: '' });
    const falha = LLd.proximoAjuste({ status: 'rejected', reason: Object.assign(new Error('Serviço indisponível'), { status: 503 }) });
    assert.deepEqual(falha, { valor: null, estado: 'erro', motivo: 'Serviço indisponível' }); // antes: a tela seguia "ligada"
    assert.deepEqual(LLd.proximoAjuste({ status: 'rejected', reason: new TypeError('Failed to fetch') }), { valor: null, estado: 'erro', motivo: 'Failed to fetch' });
    assert.equal(LLd.proximoAjuste({ status: 'rejected', reason: Object.assign(new Error('Sem permissão'), { status: 403 }) }).estado, 'recusada');
    assert.deepEqual(LLd.proximoAjuste({ status: 'fulfilled', value: {} }), { valor: null, estado: 'erro', motivo: 'resposta fora do formato esperado' });
    assert.deepEqual(LLd.proximoAjuste({ status: 'fulfilled', value: null }).valor, null);
    assert.deepEqual(LLd.ajusteGravado(false), { valor: false, estado: 'ok', motivo: '' });
    // A página: nasce sem valor, a leitura trata a falha, o interruptor só com valor confirmado, o aviso com "Tentar de novo".
    assert.doesNotMatch(paginaDoEstoque, /useState\(true\)/);
    assert.match(paginaDoEstoque, /useState<AjusteLido>\(ajusteNaoLido\)/);
    assert.match(paginaDoEstoque, /\(e\) => setPausaLida\(proximoAjuste\(\{ status: 'rejected', reason: e \}\)\)/);
    assert.match(paginaDoEstoque, /\{autoPausa === null \? \(/);
    assert.match(paginaDoEstoque, /pausaLida\.estado !== 'recusada' && \(/);
    assert.match(paginaDoEstoque, /Não consegui ler esta configuração agora \(\{pausaLida\.motivo\}\)\./);
    assert.match(paginaDoEstoque, /onClick=\{\(\) => lerAutoPausa\(\)\}>Tentar de novo</);
    assert.match(paginaDoEstoque, /const setAutoPausa = \(v: boolean\) => setPausaLida\(ajusteGravado\(v\)\);/);
  });

  // EST-R1-65: a lista de contagem é de UMA loja — em "Todas as lojas" numa empresa de várias lojas (o servidor marca cada produto
  // com `minimoPorLoja`), a gaveta "Nova lista" avisa e não deixa criar (o servidor recusa com "Escolha a loja…"); editar segue.
  await caso('EST-R1-65: a gaveta "Nova lista" em "Todas as lojas" avisa para escolher a loja e não cria', async () => {
    const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));
    assert.match(secao, /const todasAsLojas = itens\.some\(\(i\) => i\?\.minimoPorLoja === true\);/);
    assert.match(secao, /todasAsLojas=\{todasAsLojas\}/);
    assert.match(secao, /const pedeLoja = todasAsLojas && !idDaLista;/);
    assert.match(secao, /const falta = nome\.trim\(\)\.length < 2 \|\| itemIds\.length === 0 \|\| pedeLoja;/);
    assert.ok(secao.includes('Você está vendo todas as lojas. Escolha a loja no topo da tela para criar a lista de contagem — cada loja tem o próprio estoque.'));
    assert.match(secao, /disabled=\{falta \|\| salvando\}/);
  });

  // EST-R1-58: a mesma chave reenviada com outra loja no topo — o servidor recusa com 409 `LISTA_DE_OUTRA_LOJA`, SEM os dados da lista
  // da outra loja. A gaveta só mostra a mensagem (não passa a editar nada) e libera a chave: o próximo "Criar lista" cria nesta loja.
  await caso('EST-R1-58: o 409 LISTA_DE_OUTRA_LOJA não reabre a gaveta com dados e libera a chave', async () => {
    const outraLoja = { status: 409, code: 'LISTA_DE_OUTRA_LOJA', message: 'Esta lista já tinha sido criada em outra loja…' };
    assert.equal(C.listaGravadaDoConflito(outraLoja), null);
    assert.equal(P.respostaDecidiu(outraLoja), true);
    const secao = ler(join('components', 'estoque', 'contagem-secao.tsx'));
    assert.ok(secao.includes(`respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DA_LISTA, chave)`), 'a recusa (4xx) libera a chave');
    assert.match(secao, /\{salvando \? 'Salvando…' : idDaLista \? 'Salvar alterações' : 'Criar lista'\}/); // o botão que a mensagem cita
  });

  console.log(`\ncheck:estoque-telas — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
