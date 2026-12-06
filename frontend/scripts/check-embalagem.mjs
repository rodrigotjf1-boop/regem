// A regra de "que linha da ficha entra em que venda" vive em DOIS arquivos — `src/lib/embalagem-da-ficha.ts`
// (a ficha mostra o custo do balcão e o do delivery enquanto a pessoa digita) e
// `backend/src/common/embalagem-da-ficha.ts` (o servidor calcula o custo e baixa o estoque) — e os
// dois têm de dar a MESMA resposta. Este script transpila os dois com o TypeScript do projeto, roda
// todas as combinações em cada um e falha se alguma diferir; depois confere o que importa.
// Uso: npm run check:embalagem
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-embalagem-'));
const carregar = async (origem, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts.transpileModule(readFileSync(origem, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const LINHAS = [{}, { somenteBalcao: true }, { somenteDelivery: true }, { somenteBalcao: false, somenteDelivery: null }, { somenteBalcao: true, somenteDelivery: true }];
const CANAIS = ['balcao', 'delivery', 'nenhum'];

try {
  const tela = await carregar(join(aqui, '..', 'src', 'lib', 'embalagem-da-ficha.ts'), 'tela.mjs');
  let servidor = null;
  try {
    servidor = await carregar(join(aqui, '..', '..', 'backend', 'src', 'common', 'embalagem-da-ficha.ts'), 'servidor.mjs');
  } catch (e) {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui. No CI o repositório vem
    // inteiro: ali a falta do arquivo é erro (a comparação não pode sumir calada).
    if (e?.code !== 'ENOENT' || process.env.CI) throw e;
    console.log('  · servidor fora desta pasta: confere só a regra da tela');
  }

  if (servidor)
    caso('a tela e o servidor dão a mesma resposta em todas as combinações', () => {
      let comparados = 0;
      for (const linha of LINHAS)
        for (const canal of CANAIS)
          for (const mesma of [false, true]) {
            assert.equal(tela.linhaEntra(linha, canal, mesma), servidor.linhaEntra(linha, canal, mesma), `${JSON.stringify(linha)} · ${canal} · mesma=${mesma}`);
            comparados++;
          }
      assert.equal(comparados, 30);
    });

  const { linhaEntra, semZerosFinais } = tela;
  const ingrediente = {}, doBalcao = { somenteBalcao: true }, doDelivery = { somenteDelivery: true };
  // burger: 8,00 de ingredientes + 0,30 de papel do balcão + 1,50 de caixa do delivery
  const ficha = [{ ...ingrediente, custo: 8 }, { ...doBalcao, custo: 0.3 }, { ...doDelivery, custo: 1.5 }];
  const custo = (canal, mesma) => Number(ficha.filter((l) => linhaEntra(l, canal, mesma)).reduce((s, l) => s + l.custo, 0).toFixed(2));

  caso('dois cadastros (o padrão): balcão soma a embalagem do balcão; delivery, a do delivery', () => {
    assert.equal(custo('balcao', false), 8.3);
    assert.equal(custo('delivery', false), 9.5);
    assert.equal(custo('nenhum', false), 8);
  });

  caso('mesma embalagem: a do delivery vale para as duas vendas; a do balcão fica guardada', () => {
    assert.equal(custo('balcao', true), 9.5);
    assert.equal(custo('delivery', true), 9.5);
    assert.equal(custo('nenhum', true), 8);
    assert.equal(linhaEntra(doBalcao, 'balcao', true), false);
  });

  caso('ficha de hoje (só ingredientes e embalagem de delivery) não muda de conta com a chave desligada', () => {
    const deHoje = [{ custo: 8 }, { somenteDelivery: true, custo: 1.5 }];
    const soma = (canal) => deHoje.filter((l) => linhaEntra(l, canal, false)).reduce((s, l) => s + l.custo, 0);
    assert.equal(soma('balcao'), 8);
    assert.equal(soma('delivery'), 9.5);
  });

  caso('número sem os zeros do banco: "2.000" → "2"', () => {
    assert.equal(semZerosFinais('2.000'), '2');
    assert.equal(semZerosFinais('1.250'), '1.25');
    assert.equal(semZerosFinais(1), '1');
    assert.equal(semZerosFinais('0.0277777777777778'), '0.0277777777777778');
    assert.equal(semZerosFinais(null, '1'), '1');
    assert.equal(semZerosFinais(''), '');
    assert.equal(semZerosFinais('abc'), 'abc');
  });

  // ── EST-R1-39 (auditoria do Estoque): a sub-receita entra na ficha-mãe pelo custo dela NA MESMA VENDA ──
  const { custoDaLinhaNoCanal } = tela;
  // O que a lista de fichas devolve de cada sub-receita (`computarDois`): o custo de 1 unidade do rendimento em cada venda.
  const daLista = (balcao, delivery, insumos) => ({ custoPorcao: balcao, custoPorcaoDelivery: delivery, custoPorcaoInsumos: insumos });
  const naTela = (linhas, canal, mesma, subs) =>
    Number(linhas.reduce((s, l) => s + custoDaLinhaNoCanal(l, canal, mesma, l.sub ? subs[l.sub] : null, l.fatorDaSub ?? 1), 0).toFixed(2));

  caso('EST-R1-39: sub-receita com R$ 5 de ingrediente e R$ 4 de embalagem do delivery, produto a R$ 20 — balcão R$ 5 (25%), delivery R$ 9 (45%)', () => {
    const subs = { molho: daLista(5, 9, 5) };
    const mae = [{ sub: 'molho', quantidade: 1, fatorCorrecao: 1, custoUnitario: 5 }];
    assert.equal(naTela(mae, 'balcao', false, subs), 5);
    assert.equal(naTela(mae, 'delivery', false, subs), 9); // antes: 5 — o custo do balcão nas duas vendas
    assert.equal((naTela(mae, 'balcao', false, subs) / 20) * 100, 25);
    assert.equal((naTela(mae, 'delivery', false, subs) / 20) * 100, 45);
    // A resposta antiga do servidor (sem o custo do delivery da sub-receita): o do balcão, como antes.
    assert.equal(naTela(mae, 'delivery', false, { molho: { custoPorcao: 5 } }), 5);
  });

  if (servidor) {
    // O servidor de verdade: `custoTotalFicha` (`backend/src/common/regras-negocio.ts`, que importa a regra de embalagem dele).
    const origem = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'common', 'regras-negocio.ts'), 'utf8');
    const js = ts
      .transpileModule(origem, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/from '\.\/embalagem-da-ficha'/g, "from './servidor.mjs'");
    writeFileSync(join(tmp, 'regras.mjs'), js);
    const regras = await import(pathToFileURL(join(tmp, 'regras.mjs')).href);
    caso('EST-R1-39: a tela e o servidor dão o mesmo custo da ficha-mãe com sub-receita, em cada venda e com a chave da embalagem', () => {
      const ing = (custoUnitario, extra = {}) => ({ quantidade: 1, fatorCorrecao: 1, custoUnitario, ...extra });
      const MAPAS = {
        'sub com embalagem do delivery (o caso do auditor)': {
          molho: { rendimento: 1, ingredientes: [ing(5), ing(4, { somenteDelivery: true })] },
          mae: { rendimento: 1, ingredientes: [{ ...ing(0), subFichaId: 'molho' }] },
        },
        'sub com as duas embalagens, margem de perda e 200 grama de um molho que rende 1 kg': {
          molho: { rendimento: 1, margemPerda: 10, ingredientes: [ing(5), ing(0.5, { somenteBalcao: true }), ing(4, { somenteDelivery: true })] },
          mae: { rendimento: 2, ingredientes: [{ ...ing(0), subFichaId: 'molho', quantidade: 0.2, fatorDaSub: 0.001, quantidadeNaTela: 200 }, ing(3), ing(1.5, { somenteDelivery: true })] },
        },
        'sub dentro de sub': {
          base: { rendimento: 4, ingredientes: [ing(8), ing(2, { somenteDelivery: true })] },
          molho: { rendimento: 1, ingredientes: [{ ...ing(0), subFichaId: 'base', quantidade: 2 }, ing(1)] },
          mae: { rendimento: 1, ingredientes: [{ ...ing(0), subFichaId: 'molho', quantidade: 3 }] },
        },
      };
      let comparados = 0;
      for (const [nome, mapa] of Object.entries(MAPAS))
        for (const mesma of [false, true])
          for (const canal of CANAIS) {
            const porUnidade = (id, c) => regras.custoTotalFicha(id, mapa, c, mesma) / (Number(mapa[id].rendimento) || 1);
            const subs = Object.fromEntries(
              Object.keys(mapa).map((id) => [id, daLista(porUnidade(id, 'balcao'), porUnidade(id, 'delivery'), porUnidade(id, 'nenhum'))]),
            );
            // A linha na tela: a quantidade como a pessoa digitou (200 grama) e o fator da unidade dela.
            const linhasDaTela = mapa.mae.ingredientes.map((l) => ({ ...l, sub: l.subFichaId, quantidade: l.quantidadeNaTela ?? l.quantidade }));
            const tela_ = naTela(linhasDaTela, canal, mesma, subs);
            const servidor_ = Number(regras.custoTotalFicha('mae', mapa, canal, mesma).toFixed(2));
            assert.equal(tela_, servidor_, `${nome} · ${canal} · mesma=${mesma}`);
            comparados++;
          }
      assert.equal(comparados, 18);
    });

    // ── EST-R1-53: a linha gravada com quantidade negativa (antes da recusa) baixava o custo previsto; a produção a ignorava ──
    caso('EST-R1-53: a linha que a produção não consome (quantidade × fator ≤ 0) fica fora do custo, na tela e no servidor', () => {
      const linha = (quantidade, custoUnitario, extra = {}) => ({ quantidade, fatorCorrecao: 1, custoUnitario, ...extra });
      // O cenário do auditor: 2 kg de carne a R$ 10 + −1 kg de molho a R$ 5. Antes: R$ 15; a produção consome só a carne = R$ 20.
      const auditor = { ficha: { rendimento: 1, ingredientes: [linha(2, 10), linha(-1, 5)] } };
      for (const canal of CANAIS)
        for (const mesma of [false, true]) {
          assert.equal(regras.custoTotalFicha('ficha', auditor, canal, mesma), 20, `servidor · ${canal} · mesma=${mesma}`);
          assert.equal(naTela(auditor.ficha.ingredientes, canal, mesma, {}), 20, `tela · ${canal} · mesma=${mesma}`);
        }
      // Fator negativo, custo negativo e a sub-receita com quantidade negativa: as duas contas iguais em todas as vendas.
      const MAPAS = {
        'fator negativo': { mae: { rendimento: 1, ingredientes: [linha(2, 10), linha(1, 5, { fatorCorrecao: -1 })] } },
        'custo negativo (zero é sem custo)': { mae: { rendimento: 2, ingredientes: [linha(2, 10), linha(1, -5)] } },
        'sub-receita com quantidade negativa': {
          molho: { rendimento: 1, ingredientes: [linha(1, 4)] },
          mae: { rendimento: 1, ingredientes: [linha(1, 3), { ...linha(-2, 0), subFichaId: 'molho' }, linha(-1, 2, { somenteDelivery: true })] },
        },
      };
      for (const [nome, mapa] of Object.entries(MAPAS))
        for (const mesma of [false, true])
          for (const canal of CANAIS) {
            const porUnidade = (id, c) => regras.custoTotalFicha(id, mapa, c, mesma) / (Number(mapa[id].rendimento) || 1);
            const subs = Object.fromEntries(
              Object.keys(mapa).map((id) => [id, daLista(porUnidade(id, 'balcao'), porUnidade(id, 'delivery'), porUnidade(id, 'nenhum'))]),
            );
            const linhasDaTela = mapa.mae.ingredientes.map((l) => ({ ...l, sub: l.subFichaId }));
            assert.equal(naTela(linhasDaTela, canal, mesma, subs), Number(regras.custoTotalFicha('mae', mapa, canal, mesma).toFixed(2)), `${nome} · ${canal} · mesma=${mesma}`);
          }
      assert.equal(regras.custoTotalFicha('mae', MAPAS['fator negativo'], 'nenhum'), 20);
      assert.equal(regras.custoTotalFicha('mae', MAPAS['custo negativo (zero é sem custo)'], 'nenhum'), 20);
      assert.equal(regras.custoTotalFicha('mae', MAPAS['sub-receita com quantidade negativa'], 'delivery'), 3);
    });
  }

  caso('EST-R1-39: a ficha soma pelo canal e mostra os dois custos quando diferem (a tela das fichas)', () => {
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'fichas', 'page.tsx'), 'utf8');
    const custoDe = pagina.slice(pagina.indexOf('const custoDe = '), pagina.indexOf('const custoInsumos'));
    assert.match(custoDe, /custoDaLinhaNoCanal\(i, canal, mesmaEmbalagem, sub, fator\)/);
    assert.match(custoDe, /fatorParaEstoque\(i\.unidade, sub\.rendimentoUnidade \|\| 'porção', sub\.conversoes \?\? \[\]\) \?\? 1/);
    assert.match(pagina, /const doisCustos = \(!mesmaEmbalagem && \(temDelivery \|\| temBalcao\)\) \|\| Math\.abs\(custoTotalDelivery - custoTotal\) > 0\.0001;/);
    assert.match(pagina, /\{extraDelivery && <Row label="\+ Custos delivery"/);
  });

  console.log(`\ncheck:embalagem — ${n} grupos de casos, todos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
