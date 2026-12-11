// ORDEM DE PRODUÇÃO — auditoria do Estoque (PDF R1, frente E):
// - EST-R1-82: a unidade da ordem entra na conta. A conta vive em DOIS arquivos — `src/lib/ordem-de-producao.ts` (a gaveta mostra
//   a conta e só oferece as unidades que entram nela) e `backend/src/modules/ordem-producao/quantidade-da-ordem.ts` (o servidor
//   baixa e dá entrada) —, e os dois têm de dar a MESMA resposta. Este script transpila os dois (com a conversão de unidade de
//   cada lado), roda os mesmos casos e falha se algum diferir; depois confere o cenário do auditor e a gaveta.
// - EST-R1-99: "Lançar depois" só do que ainda está a fazer — a pendência crítica não volta a "aguardando lançamento".
// Uso: npm run check:ordem-de-producao
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-ordem-de-producao-'));
const transpilar = (origem, nome, troca = (t) => t) =>
  writeFileSync(
    join(tmp, nome),
    troca(
      ts.transpileModule(readFileSync(origem, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
      }).outputText,
    ),
  );
const ler = (rel) => readFileSync(join(src, rel), 'utf8');

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const c = (unidadeDe, fator, unidadePara) => ({ unidadeDe, fator, unidadePara });

try {
  transpilar(join(src, 'lib', 'conversao-unidade.ts'), 'tela-conversao.mjs');
  transpilar(join(src, 'lib', 'ordem-de-producao.ts'), 'tela.mjs', (t) => t.replace(/from '\.\/conversao-unidade'/g, "from './tela-conversao.mjs'"));
  const T = await import(pathToFileURL(join(tmp, 'tela.mjs')).href);
  const servidorTs = join(aqui, '..', '..', 'backend', 'src', 'modules', 'ordem-producao', 'quantidade-da-ordem.ts');
  let S = null;
  if (existsSync(servidorTs)) {
    transpilar(join(aqui, '..', '..', 'backend', 'src', 'common', 'conversao-unidade.ts'), 'servidor-conversao.mjs');
    transpilar(servidorTs, 'servidor.mjs', (t) => t.replace(/from '\.\.\/\.\.\/common\/conversao-unidade'/g, "from './servidor-conversao.mjs'"));
    S = await import(pathToFileURL(join(tmp, 'servidor.mjs')).href);
  } else console.log('  (imagem só do frontend: o arquivo do servidor não está aqui — a regra da tela é conferida do mesmo jeito)');

  // Fichas de exemplo: a do auditor e as variações que mudam a conta.
  const FICHAS = {
    'massa do auditor: rende 1 kg, porção 100 g': { rendeEm: 'kg', conversoes: [], rendimento: 1, porcaoTamanho: 100, porcaoUnidade: 'g' },
    'rende 1 kg, porção 0,1 kg': { rendeEm: 'kg', conversoes: [], rendimento: 1, porcaoTamanho: 0.1, porcaoUnidade: 'kg' },
    'rende 5 kg, sem porção': { rendeEm: 'kg', conversoes: [], rendimento: 5 },
    'rende 2 litro, porção 250 ml': { rendeEm: 'litro', conversoes: [], rendimento: 2, porcaoTamanho: 250, porcaoUnidade: 'ml' },
    'rende 50 unidade (pães), sem porção': { rendeEm: 'unidade', conversoes: [], rendimento: 50 },
    'rende 10 porções (sem unidade)': { rendeEm: 'porção', conversoes: [], rendimento: 10 },
    'rende 3 saco, 1 saco = 1,5 kg': { rendeEm: 'saco', conversoes: [c('saco', 1.5, 'kg')], rendimento: 3 },
    'porção que não se converte (100 ml numa ficha em kg)': { rendeEm: 'kg', conversoes: [], rendimento: 1, porcaoTamanho: 100, porcaoUnidade: 'ml' },
  };
  const UNIDADES = ['porção', 'porções', 'kg', 'grama', 'g', 'litro', 'ml', 'unidade', 'un', '', null, 'saco', 'caixa', 'fatia'];
  const QUANTIDADES = [1, 2, 0.5, 3, 500];

  if (S)
    caso('a tela e o servidor dão a MESMA conta em todas as fichas, unidades e quantidades', () => {
      for (const [nome, ficha] of Object.entries(FICHAS))
        for (const u of UNIDADES)
          for (const q of QUANTIDADES)
            assert.deepEqual(T.quantidadeNoRendimento(q, u, ficha), S.quantidadeNoRendimento(q, u, ficha), `${nome} · ${q} ${u}`);
    });

  const R = S ?? T;
  const massa = FICHAS['massa do auditor: rende 1 kg, porção 100 g'];
  caso('EST-R1-82: a ordem de 1 kg da massa (porção de 100 g) movimenta 1 kg — antes 0,1 kg (contava porções)', () => {
    assert.deepEqual(R.quantidadeNoRendimento(1, 'kg', massa), { quantidade: 1, como: 'medida' });
    assert.deepEqual(T.quantidadeNoRendimento(1, 'kg', massa), { quantidade: 1, como: 'medida' });
  });
  caso('EST-R1-82: o controle do auditor — 2 porções = 0,2 kg; 500 grama = 0,5 kg', () => {
    assert.deepEqual(R.quantidadeNoRendimento(2, 'porção', massa), { quantidade: 0.2, como: 'porcao' });
    assert.deepEqual(R.quantidadeNoRendimento(500, 'grama', massa), { quantidade: 0.5, como: 'medida' });
    assert.deepEqual(R.quantidadeNoRendimento(3, 'porção', massa), { quantidade: 0.3, como: 'porcao' }); // sem o 0,30000000000000004
  });
  caso('EST-R1-82: a unidade que não se converte no rendimento é recusada ("litro" numa ficha em kg)', () => {
    assert.deepEqual(R.quantidadeNoRendimento(1, 'litro', massa), { erro: 'unidade_sem_conversao' });
    assert.deepEqual(R.quantidadeNoRendimento(1, 'caixa', FICHAS['rende 5 kg, sem porção']), { erro: 'unidade_sem_conversao' });
    assert.deepEqual(R.quantidadeNoRendimento(1, 'kg', FICHAS['porção que não se converte (100 ml numa ficha em kg)']), { erro: 'porcao_sem_conversao' });
  });
  caso('o que sempre valeu para quem não escolhe ("unidade"): com porção, porções; sem porção, fichas inteiras', () => {
    assert.deepEqual(R.quantidadeNoRendimento(2, 'unidade', massa), { quantidade: 0.2, como: 'porcao' });
    assert.deepEqual(R.quantidadeNoRendimento(2, 'unidade', FICHAS['rende 5 kg, sem porção']), { quantidade: 10, como: 'fichas' });
    // A ficha que rende EM unidades: "unidade" é a unidade do rendimento — 40 pães são 40 pães, não 40 fichas de 50.
    assert.deepEqual(R.quantidadeNoRendimento(40, 'unidade', FICHAS['rende 50 unidade (pães), sem porção']), { quantidade: 40, como: 'medida' });
    // A ficha que rende em porções (sem unidade): "porção" é a do rendimento.
    assert.deepEqual(R.quantidadeNoRendimento(3, 'porção', FICHAS['rende 10 porções (sem unidade)']), { quantidade: 3, como: 'medida' });
    // Conversão do rendimento: 3 kg de uma ficha em sacos de 1,5 kg = 2 sacos.
    assert.deepEqual(R.quantidadeNoRendimento(3, 'kg', FICHAS['rende 3 saco, 1 saco = 1,5 kg']), { quantidade: 2, como: 'medida' });
  });

  caso('EST-R1-82: a gaveta só oferece as unidades que entram na conta, com "porção" primeiro quando a ficha tem porção', () => {
    assert.deepEqual(T.unidadesDaOrdem(massa), ['porção', 'kg', 'grama']);
    assert.deepEqual(T.unidadesDaOrdem(FICHAS['rende 5 kg, sem porção']), ['kg', 'grama']);
    assert.deepEqual(T.unidadesDaOrdem(FICHAS['rende 2 litro, porção 250 ml']), ['porção', 'litro', 'ml']);
    assert.deepEqual(T.unidadesDaOrdem(FICHAS['rende 10 porções (sem unidade)']), ['porção']);
    assert.deepEqual(T.unidadesDaOrdem(FICHAS['porção que não se converte (100 ml numa ficha em kg)']), []);
    // Cada unidade oferecida dá uma conta no servidor (nenhuma é recusada depois de escolhida).
    for (const ficha of Object.values(FICHAS))
      for (const u of T.unidadesDaOrdem(ficha)) assert.ok('quantidade' in R.quantidadeNoRendimento(1, u, ficha), `${u} oferecida e recusada`);
    // Trocar a ficha: a unidade que não serve mais volta para a primeira da lista; a que serve fica.
    assert.equal(T.unidadeDaOrdemParaFicha('unidade', massa), 'porção');
    assert.equal(T.unidadeDaOrdemParaFicha('grama', massa), 'grama');
    assert.equal(T.unidadeDaOrdemParaFicha('porção', FICHAS['rende 5 kg, sem porção']), 'kg');
    // A ficha da lista (sem unidade de rendimento = porções).
    assert.deepEqual(T.fichaDaOrdem({ rendimento: '1', rendimentoUnidade: 'kg', porcaoTamanho: '100', porcaoUnidade: 'grama', conversoes: null }), {
      rendeEm: 'kg', conversoes: [], rendimento: 1, porcaoTamanho: '100', porcaoUnidade: 'grama',
    });
    assert.equal(T.fichaDaOrdem({ rendimento: 0 }).rendeEm, 'porção');
  });

  caso('EST-R1-82: a gaveta usa a régua — o seletor livre de unidade saiu, a conta aparece e a unidade enviada é a da régua', () => {
    const tela = ler(join('components', 'ordens', 'ordem-form.tsx'));
    assert.doesNotMatch(tela, /SeletorDeUnidade/); // antes: qualquer unidade da lista, e o servidor contava porções
    assert.match(tela, /const unidades = daOrdem \? unidadesDaOrdem\(daOrdem\) : \[\];/);
    assert.match(tela, /const unidade = daOrdem \? unidadeDaOrdemParaFicha\(f\.unidade, daOrdem\) : '';/);
    assert.match(tela, /quantidadeNoRendimento\(Number\(f\.quantidadePlanejada\) \|\| 0, unidade, daOrdem\)/);
    assert.match(tela, /\{unidades\.map\(\(u\) => <option key=\{u\} value=\{u\}>\{u\}<\/option>\)\}/);
    const salvar = tela.slice(tela.indexOf('async function salvar('), tela.indexOf('const semLista'));
    assert.match(salvar, /quantidadePlanejada: Number\(f\.quantidadePlanejada\),\s*unidade,/);
    assert.match(tela, /<Label htmlFor="ordem-unidade">Unidade<\/Label>\s*<Select id="ordem-unidade"/); // V101: rótulo ligado
  });

  caso('EST-R1-99: "Lançar depois" só de planejada, liberada e em produção — a pendência crítica e a aguardando não', () => {
    for (const s of ['planejada', 'liberada', 'em_producao']) assert.equal(T.podeLancarDepois({ status: s }), true, s);
    for (const s of ['aguardando_lancamento', 'pendencia_critica', 'concluida_total', 'concluida_parcial', 'nao_concluida', 'cancelada', '', undefined])
      assert.equal(T.podeLancarDepois({ status: s }), false, String(s));
    assert.equal(T.podeLancarDepois(null), false);
    const tela = ler(join('components', 'ordens', 'ordem-concluir.tsx'));
    assert.match(tela, /const lancaDepois = podeLancarDepois\(ordem\);/);
    assert.match(tela, /\{lancaDepois && <Button type="button" variant="outline" onClick=\{\(\) => void enviar\(true\)\} disabled=\{salvando\}>Lançar depois<\/Button>\}/);
    // A mesma lista do servidor (`OrdemProducaoService.LANCAM_DEPOIS`).
    const servidor = join(aqui, '..', '..', 'backend', 'src', 'modules', 'ordem-producao', 'ordem-producao.service.ts');
    if (existsSync(servidor))
      assert.match(readFileSync(servidor, 'utf8'), /static readonly LANCAM_DEPOIS = \['planejada', 'liberada', 'em_producao'\];/);
  });

  // EST-R3-15 (auditoria do Estoque, rodada 3): o painel "Planejado × produzido" mostrava 0,4 g e 0,2 g como "0 kg" e "0 kg" (e
  // 1 g e 0,5 g como "0,001 kg" nos dois). Agora o total de massa ou volume abaixo de 1 kg (1 litro) vai a grama (ml) e nenhum
  // valor diferente de zero sai como "0".
  transpilar(join(src, 'lib', 'totais-do-relatorio.ts'), 'totais.mjs');
  const Totais = await import(pathToFileURL(join(tmp, 'totais.mjs')).href);
  const total = (unidade, planejado, produzido) => ({ unidade, ordens: 1, planejado, produzido, quebra: Number((planejado - produzido).toPrecision(12)), aderencia: null });
  caso('EST-R3-15: 0,4 g e 0,2 g somados em kg aparecem em grama — "0,4 grama" e "0,2 grama", nunca "0 kg"', () => {
    const t = Totais.totalParaMostrar(total('kg', 0.0004, 0.0002));
    assert.deepEqual([t.unidade, t.planejado, t.produzido, t.quebra], ['grama', 0.4, 0.2, 0.2]);
    assert.deepEqual([Totais.quantidadeLegivel(t.planejado), Totais.quantidadeLegivel(t.produzido)], ['0,4', '0,2']);
    // 1 g e 0,5 g: antes "0,001 kg" nos dois cartões.
    const u = Totais.totalParaMostrar(total('kg', 0.001, 0.0005));
    assert.deepEqual([u.unidade, Totais.quantidadeLegivel(u.planejado), Totais.quantidadeLegivel(u.produzido)], ['grama', '1', '0,5']);
    // Volume: 250 ml e 200 ml somados em litro.
    const v = Totais.totalParaMostrar(total('litro', 0.25, 0.2));
    assert.deepEqual([v.unidade, v.planejado, v.produzido], ['ml', 250, 200]);
    // A partir de 1 kg (o maior dos dois), fica em kg; o outro não vira zero.
    const w = Totais.totalParaMostrar(total('kg', 2, 0.0004));
    assert.deepEqual([w.unidade, Totais.quantidadeLegivel(w.planejado), Totais.quantidadeLegivel(w.produzido)], ['kg', '2', '0,0004']);
    assert.equal(Totais.totalParaMostrar(total('kg', 1, 0.5)).unidade, 'kg');
    // Unidade que não é medida fixa e o zero ficam como estão.
    assert.deepEqual(Totais.totalParaMostrar(total('unidade', 0.5, 0.25)), total('unidade', 0.5, 0.25));
    assert.equal(Totais.totalParaMostrar(total('kg', 0, 0)).unidade, 'kg');
  });
  caso('EST-R3-15: quantidadeLegivel — até 3 casas; o diferente de zero que viraria "0" sai com 3 algarismos significativos', () => {
    assert.equal(Totais.quantidadeLegivel(0), '0');
    assert.equal(Totais.quantidadeLegivel(1234.5678), '1.234,568');
    assert.equal(Totais.quantidadeLegivel(0.0004), '0,0004');
    assert.equal(Totais.quantidadeLegivel(0.000123456), '0,000123');
    assert.equal(Totais.quantidadeLegivel(-0.0001), '-0,0001');
    assert.equal(Totais.quantidadeLegivel('abc'), '0');
    const tela = ler(join('components', 'ordens', 'relatorio.tsx'));
    assert.match(tela, /const totais = totaisDoResumo\(resumo\)\.map\(totalParaMostrar\);/);
    assert.match(tela, /`\$\{quantidadeLegivel\(n\)\} \$\{unidade\}`/);
    assert.doesNotMatch(tela, /num\(r\.(planejada|produzida|quebra)\)/); // as linhas da tabela também
  });

  // EST-R3-14 (rodada 3; V64): 90 dias e logo 7 — a resposta de 90 que chegava por último trocava os totais sob "últimos 7 dias", e o
  // erro dela apagava a leitura boa. A prova de comportamento é o roteiro `listas-largas` (as respostas entregues fora de ordem).
  caso('EST-R3-14: o relatório lê por `soAMaisNova` e o rótulo sai do período da resposta mostrada', () => {
    const tela = ler(join('components', 'ordens', 'relatorio.tsx'));
    assert.match(tela, /const ler = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(tela, /\(resposta\) => setDados\(\{ dias, resposta \}\),/);
    assert.match(tela, /PERIODOS\.find\(\(p\) => p\.v === dados\?\.dias\)/);
    assert.doesNotMatch(tela, /setDados\(await api\.ordensRelatorio/);
  });

  console.log(`check:ordem-de-producao — ${n} caso(s) ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
