// Confere a gaveta Movimentações do produto (auditoria do Estoque "R1", 06/12/2026, frente G) — `src/lib/movimentacoes.ts`:
// - EST-R1-102: "Personalizar…" manda a DATA de início (`desde`), não os dias — o servidor filtra pela data operacional que a
//   linha mostra, no dia da loja; os atalhos mandam os dias;
// - EST-R1-103: a busca vai ao SERVIDOR (antes da página, com a contagem dela) e segue em "Ver as mais antigas";
// - EST-R1-104: "Exportar planilha" lê do servidor TODAS as linhas do conjunto com os MESMOS filtros da tela (`todas=1`), nunca
//   as páginas abertas; a planilha sai pelo escritor comum, sem R$ quando a pessoa não vê valores.
// Uso: npm run check:movimentacoes
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-movimentacoes-'));
// A lib e a que ela importa (os imports relativos ganham o `.mjs`).
for (const nome of ['conversao-unidade', 'movimentacoes'])
  writeFileSync(
    join(tmp, `${nome}.mjs`),
    ts
      .transpileModule(readFileSync(join(src, 'lib', `${nome}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"),
  );
const M = await import(pathToFileURL(join(tmp, 'movimentacoes.mjs')).href);
// A régua da busca do SERVIDOR (EST-R1-103): o título que ela procura tem de ser o que a tela mostra (V74).
writeFileSync(
  join(tmp, 'busca-servidor.mjs'),
  ts.transpileModule(readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'estoque', 'movimentacoes-busca.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const S = await import(pathToFileURL(join(tmp, 'busca-servidor.mjs')).href);
const gaveta = readFileSync(join(src, 'components', 'estoque', 'movimentacoes', 'gaveta-movimentacoes.tsx'), 'utf8');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log(`ok - ${nome}`);
};
const base = { itemId: 'item-1', periodo: '30', desde: '', tipo: 'todas', busca: '' };
const parametros = (url) => Object.fromEntries(new URL(url, 'http://x').searchParams);
/** 101 lançamentos: o mais antigo com o motivo "nota procurada" (o cenário do auditor). */
const cento_e_um = Array.from({ length: 101 }, (_, i) => ({
  id: `m${i}`,
  tipo: 'entrada',
  origem: 'manual',
  data: '2026-12-06',
  criadoEm: '2026-12-06T12:00:00Z',
  quantidade: 1,
  motivo: i === 100 ? 'nota procurada' : 'conferência',
  saldoDepois: 101 - i,
  custoUnitario: 2,
  custoMedioDepois: 2,
  acoes: { corrigir: true, desfazer: true, soCusto: false },
}));

try {
  await caso('EST-R1-102: "Personalizar…" manda a data (desde), não os dias; sem a data, ainda não lê', () => {
    const p = parametros(M.consultaDasMovimentacoes({ ...base, periodo: 'p', desde: '2026-12-06' }));
    assert.equal(p.desde, '2026-12-06');
    assert.equal(p.dias, undefined);
    assert.equal(M.consultaDasMovimentacoes({ ...base, periodo: 'p', desde: '' }), null);
    assert.equal(parametros(M.consultaDasMovimentacoes({ ...base, periodo: '7' })).dias, '7');
    assert.equal(parametros(M.consultaDasMovimentacoes({ ...base, periodo: '7' })).desde, undefined);
  });

  await caso('EST-R1-103: a busca vai ao servidor e segue em "Ver as mais antigas"', () => {
    const f = { ...base, busca: '  nota procurada ' };
    assert.equal(parametros(M.consultaDasMovimentacoes(f)).busca, 'nota procurada');
    const mais = parametros(M.consultaDasMovimentacoes(f, { antesDe: '1764999|abc' }));
    assert.equal(mais.busca, 'nota procurada');
    assert.equal(mais.antesDe, '1764999|abc');
    assert.equal(parametros(M.consultaDasMovimentacoes(base)).busca, undefined); // sem termo, sem o parâmetro
    assert.equal(M.termoDaBusca('x'.repeat(150)).length, 100); // o que a rota aceita
    // A tela não filtra mais as linhas que já chegaram: quem busca é o servidor (uma regra só — V74).
    assert.doesNotMatch(gaveta, /textoDaLinha/);
    assert.match(gaveta, /consultaDasMovimentacoes\(filtros, \{ antesDe:/);
  });

  await caso('EST-R1-103: o título que o servidor busca é o que a tela mostra, em todo tipo e origem (V74)', () => {
    const origens = ['manual', 'compra_item', 'recebimento_item', 'contagem_item', 'saldo_contado', 'producao', 'desperdicio', 'ajuste', 'correcao_nota', 'venda', 'estorno'];
    for (const tipo of ['entrada', 'saida', 'ajuste', 'vendas'])
      for (const origem of origens) assert.equal(S.tituloDoMovimento(tipo, origem), M.tituloDaLinha({ tipo, origem }), `${tipo}/${origem}`);
    // Sem acento e sem caixa: "conferencia" acha "Conferência"; o documento e quem liberou entram.
    const t = S.textoDaBusca({ tipo: 'entrada', origem: 'recebimento_item', documento: 'Nota NF 12 · Atacadão', motivo: 'Conferência', correcao: { liberadoPor: 'Ana Gerente' } });
    for (const termo of ['conferencia', 'atacadao', 'ana gerente', 'entrada pela nota']) assert.ok(t.includes(S.normalizarBusca(termo)), termo);
  });

  await caso('EST-R1-104: a planilha lê TODAS as linhas do servidor com os mesmos filtros, não as páginas abertas', async () => {
    const pedidas = [];
    const buscar = async (url) => {
      pedidas.push(url);
      const p = parametros(url);
      const linhas = p.busca ? cento_e_um.filter((l) => l.motivo.includes(p.busca)) : cento_e_um;
      return { linhas, proximo: null };
    };
    // Na 1ª página (100 na tela): a planilha leva as 101.
    const todas = await M.lerParaExportar(buscar, base);
    assert.equal(todas.length, 101);
    assert.equal(M.linhasDaPlanilha(todas, 'un', true).length, 101);
    // A consulta da exportação é a da LISTA com `todas=1` — os mesmos filtros, sem cursor.
    assert.equal(pedidas[0], `${M.consultaDasMovimentacoes(base)}&todas=1`);
    // Com a busca "nota procurada" (1 linha na tela), a planilha leva 1 — mesmo depois de abrir a 2ª página.
    const f = { ...base, periodo: 'p', desde: '2026-11-07', tipo: 'entradas', busca: 'nota procurada' };
    const uma = await M.lerParaExportar(buscar, f);
    assert.equal(uma.length, 1);
    assert.deepEqual(parametros(pedidas[1]), { itemId: 'item-1', desde: '2026-11-07', tipo: 'entradas', busca: 'nota procurada', todas: '1' });
    assert.equal(parametros(M.consultaDasMovimentacoes(f, { antesDe: '1|x', todas: true })).antesDe, undefined);
    // "Personalizar…" sem a data: nada a ler, nada exportado.
    assert.deepEqual(await M.lerParaExportar(buscar, { ...base, periodo: 'p' }), []);
    assert.equal(pedidas.length, 2);
    // A gaveta exporta por aqui — nunca pelas linhas já carregadas.
    assert.match(gaveta, /lerParaExportar\(/);
    assert.doesNotMatch(gaveta, /dados\.linhas\.map\(/);
  });

  // EST-R2-25 (auditoria do Estoque, rodada 2): "Exportar planilha" tocado nos 350 ms depois de digitar a busca exportava sem o
  // termo novo — a planilha saía com os filtros da lista ainda antiga. A planilha leva o texto do CAMPO.
  await caso('EST-R2-25: a planilha leva a busca do campo, mesmo antes de a lista aplicá-la (antes: a busca antiga)', async () => {
    const pedidas = [];
    const buscar = async (url) => {
      pedidas.push(url);
      const p = parametros(url);
      return { linhas: p.busca ? cento_e_um.filter((l) => l.motivo.includes(p.busca)) : cento_e_um, proximo: null };
    };
    // A lista ainda está com a busca vazia (o termo não foi aplicado); o campo já tem "nota procurada".
    const daLista = { ...base, busca: '' };
    const f = M.filtrosDaPlanilha(daLista, '  nota procurada  ');
    assert.deepEqual(f, { ...daLista, busca: 'nota procurada' });
    assert.equal((await M.lerParaExportar(buscar, f)).length, 1); // antes: 101 (sem o termo)
    assert.equal(parametros(pedidas[0]).busca, 'nota procurada');
    // O campo limpo exporta sem busca, mesmo com o termo antigo ainda na lista.
    assert.equal(M.filtrosDaPlanilha({ ...base, busca: 'velho' }, '   ').busca, '');
    // A gaveta exporta com os filtros da planilha (o campo), e aplica o termo à lista junto.
    const corpo = gaveta.slice(gaveta.indexOf('async function exportar'), gaveta.indexOf('const fecharDialogo'));
    assert.match(corpo, /filtrosDaPlanilha\(filtros, busca\)/);
    assert.match(corpo, /lerParaExportar\(\(url\) => api\.get\(url\), daPlanilha\)/);
    assert.match(corpo, /setBuscaEnviada\(daPlanilha\.busca\)/);
    assert.doesNotMatch(corpo, /lerParaExportar\([^)]*\), filtros\)/);
  });

  await caso('a planilha sem "Ver valores em R$" não leva custo; com, leva o custo e o custo médio depois', () => {
    const [sem] = M.linhasDaPlanilha(cento_e_um.slice(0, 1), 'un', false);
    assert.equal(Object.keys(sem).some((k) => /custo/i.test(k)), false);
    const [com] = M.linhasDaPlanilha(cento_e_um.slice(0, 1), 'un', true);
    assert.equal(com['Custo por unidade'], 2);
    assert.equal(com['Custo médio depois'], 2);
    assert.equal(com['Quantidade (un)'], 1);
    assert.equal(com.Data, '06/12/2026');
  });

  console.log(`\ncheck:movimentacoes — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
