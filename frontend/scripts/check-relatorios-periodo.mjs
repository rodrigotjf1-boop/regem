// Confere as telas da frente D da auditoria de Relatórios, rodada 1 (07/12/2026):
// - REL-R1-06 e D2: o período que a barra manda e o que ela escreve (`src/lib/periodo-da-tela.ts`) — sem a faixa, as DATAS puras
//   (o servidor corta com o fim exclusivo; o servidor antigo completa o dia até o último microssegundo); com a faixa, a hora nas
//   PONTAS ("de 05/12 às 18:00 a 06/12 às 02:00"); Fidelidades e Cashbacks com o mesmo período das outras abas;
// - REL-R1-19: Cancelamentos de itens em páginas do servidor (`src/lib/retiradas.ts`) — a resposta antiga (a lista) continua
//   servindo, o cursor lê as 301 sem repetir nem pular, o CSV lê todas as páginas, as pessoas de mesmo nome são duas opções.
// Uso: npm run check:relatorios-periodo
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-relatorios-periodo-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const ler = (rel) => readFileSync(join(src, rel), 'utf8');
/** O código sem os comentários de linha (a explicação cita o que NÃO se faz). */
const codigo = (rel) =>
  ler(rel)
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const P = await carregar(join(src, 'lib', 'periodo-da-tela.ts'), 'periodo.mjs');
  const R = await carregar(join(src, 'lib', 'retiradas.ts'), 'retiradas.mjs');
  // O `dataBr` da lista sem o ano (o de hoje): "2026-12-05" → "05/12".
  const dataBr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

  // ── REL-R1-06 e D2: o período da barra ────────────────────────────────────────────────────────────────────────────────
  await caso('REL-R1-06: sem a faixa, a barra manda as DATAS puras (nada de "23:59:59", que perdia a venda das 23:59:59,5)', async () => {
    assert.deepEqual(P.carimbosDoPeriodo('2026-12-05', '2026-12-05', null), { inicioTs: '2026-12-05', fimTs: '2026-12-05' });
    assert.deepEqual(P.carimbosDoPeriodo('2026-11-06', '2026-12-05', null), { inicioTs: '2026-11-06', fimTs: '2026-12-05' });
    assert.deepEqual(P.carimbosDoPeriodo('', '', null), { inicioTs: '', fimTs: '' });
  });

  await caso('D2: com a faixa, a hora vale nas PONTAS — "05/12 18:00:00" a "06/12 02:00:59" (o servidor lê o minuto final inteiro)', async () => {
    const faixa = { horaDe: '18:00', horaAte: '02:00' };
    assert.deepEqual(P.carimbosDoPeriodo('2026-12-05', '2026-12-06', faixa), { inicioTs: '2026-12-05 18:00:00', fimTs: '2026-12-06 02:00:59' });
    // Um dia só, a faixa do dia inteiro: o fim é o minuto 23:59 inteiro.
    assert.deepEqual(P.carimbosDoPeriodo('2026-12-05', '2026-12-05', { horaDe: '00:00', horaAte: '23:59' }), {
      inicioTs: '2026-12-05 00:00:00',
      fimTs: '2026-12-05 23:59:59',
    });
    // A hora apagada no campo vale o dia inteiro naquela ponta.
    assert.deepEqual(P.carimbosDoPeriodo('2026-12-05', '2026-12-06', { horaDe: '', horaAte: '' }), {
      inicioTs: '2026-12-05 00:00:00',
      fimTs: '2026-12-06 23:59:59',
    });
  });

  await caso('D2: o texto da barra — um dia, o período, a faixa num dia e a noite que passa da meia-noite (as pontas)', async () => {
    assert.equal(P.textoDoPeriodo('2026-12-05', '2026-12-05', null, dataBr), '05/12');
    assert.equal(P.textoDoPeriodo('2026-12-05', '2026-12-07', null, dataBr), '05/12 a 07/12');
    assert.equal(P.textoDoPeriodo('2026-12-05', '2026-12-05', { horaDe: '18:00', horaAte: '23:59' }, dataBr), '05/12, das 18:00 às 23:59');
    assert.equal(P.textoDoPeriodo('2026-12-05', '2026-12-06', { horaDe: '18:00', horaAte: '02:00' }, dataBr), 'de 05/12 às 18:00 a 06/12 às 02:00');
    assert.equal(P.textoDoPeriodo('', '2026-12-06', null, dataBr), '');
  });

  await caso('a barra usa as duas regras (não monta carimbo nem texto por conta própria)', async () => {
    const barra = codigo('components/relatorios/periodo.tsx');
    assert.match(barra, /textoDoPeriodo\(de, ate, faixa, dataBr\)/);
    assert.match(barra, /\.\.\.carimbosDoPeriodo\(de, ate, faixa\)/);
    assert.doesNotMatch(barra, /:59`/, 'o carimbo ":59" é só do lib/periodo-da-tela.ts');
    // A hora inicial depois da final só é erro num dia só (a noite de 05/12 18:00 a 06/12 02:00 vale).
    assert.match(barra, /hora\.comHora && de === ate && hora\.horaDe > hora\.horaAte/);
  });

  await caso('D2: Fidelidades e Cashbacks pedem o MESMO período das outras abas (com a hora), codificado na URL', async () => {
    const pagina = codigo('app/relatorios/page.tsx');
    assert.match(pagina, /api\.fidelidadeRelatorioPeriodo\(inicioTs, fimTs\)/);
    assert.match(pagina, /api\.cashbackRelatorio\(inicioTs, fimTs\)/);
    const api = codigo('lib/api.ts');
    assert.match(api, /\/fidelidade\/relatorio\/periodo\?inicio=\$\{encodeURIComponent\(inicio\)\}&fim=\$\{encodeURIComponent\(fim\)\}/);
    assert.match(api, /\/cashback\/relatorio\?inicio=\$\{encodeURIComponent\(inicio\)\}&fim=\$\{encodeURIComponent\(fim\)\}/);
  });

  // ── REL-R1-19: Cancelamentos de itens ─────────────────────────────────────────────────────────────────────────────────
  await caso('REL-R1-19: a resposta em páginas é reconhecida; a lista do servidor antigo (um array) continua servindo', async () => {
    const r = { itens: [{ id: 'a' }], total: 301, filtrados: 1, contagens: { todas: 1, semJustificativa: 1, comJustificativa: 0 }, operadores: [], proxima: null };
    assert.deepEqual(R.paginaDasRetiradas(r), r);
    assert.equal(R.paginaDasRetiradas([{ id: 'x' }]), null);
    assert.equal(R.paginaDasRetiradas(null), null);
    assert.equal(R.paginaDasRetiradas({ itens: [] }), null);
  });

  await caso('REL-R1-19: a consulta leva só o que tem valor, e sempre o limite (é ele que pede a página ao servidor)', async () => {
    assert.deepEqual(R.parametrosDasRetiradas({}), { limite: '100' });
    assert.deepEqual(R.parametrosDasRetiradas({ busca: '  Ana  ', situacao: 'sem_justificativa', operador: 'sem', apos: 'x|y', limite: 1000 }), {
      busca: 'Ana',
      situacao: 'sem_justificativa',
      operador: 'sem',
      apos: 'x|y',
      limite: '1000',
    });
    assert.deepEqual([...R.SITUACOES_DAS_RETIRADAS], ['sem_justificativa', 'com_justificativa']);
    // A busca longa é cortada no teto do servidor (80), não vira 400.
    assert.equal(R.parametrosDasRetiradas({ busca: 'x'.repeat(120) }).busca.length, 80);
  });

  // Um servidor falso com o MESMO cursor do real (instante|id, ordem instante desc, id desc): 301 retiradas, 150 no MESMO
  // instante — a lista lida por páginas não repete nem pula.
  const p2 = (x) => String(x).padStart(2, '0');
  // As 150 primeiras no mesmo instante; as outras, cada uma mais antiga que a anterior (a 300 é a mais antiga de todas).
  const instante = (i) => (i < 150 ? '2026-12-05T23:59:59.500000Z' : `2026-12-05T${p2(20 - Math.floor((i - 150) / 60))}:${p2(59 - ((i - 150) % 60))}:00.000000Z`);
  const todas = Array.from({ length: 301 }, (_, i) => ({
    id: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
    data: instante(i),
    ator: 'Ana',
    descricao: i === 300 ? 'Coca-Cola (a mais antiga)' : `Item ${i}`,
    justificativa: '',
  })).sort((a, b) => (a.data === b.data ? b.id.localeCompare(a.id) : b.data.localeCompare(a.data)));
  const posicao = (x) => `${x.data}|${x.id}`;
  const servidor = (apos, limite) => {
    const [a, id] = apos ? apos.split('|') : [];
    const resto = apos ? todas.filter((x) => x.data < a || (x.data === a && x.id < id)) : todas;
    const pagina = resto.slice(0, limite);
    return {
      itens: pagina,
      total: todas.length,
      filtrados: todas.length,
      contagens: { todas: todas.length, semJustificativa: todas.length, comJustificativa: 0 },
      operadores: [],
      proxima: resto.length > limite ? posicao(pagina[pagina.length - 1]) : null,
    };
  };

  await caso('REL-R1-19: o CSV lê TODAS as páginas (301, com 150 no mesmo instante) sem repetir nem pular', async () => {
    const r = await R.lerTodasAsRetiradas(async (apos) => servidor(apos, 100));
    assert.equal(r.completo, true);
    assert.equal(r.itens.length, 301);
    assert.equal(new Set(r.itens.map((x) => x.id)).size, 301);
    assert.equal(r.itens[r.itens.length - 1].descricao, 'Coca-Cola (a mais antiga)');
  });

  await caso('REL-R1-19: o CSV para no teto (e diz que não está completo) e no cursor que não anda', async () => {
    const r = await R.lerTodasAsRetiradas(async (apos) => servidor(apos, 100), 250);
    assert.equal(r.completo, false);
    assert.equal(r.itens.length, 250);
    assert.equal(r.filtrados, 301);
    let voltas = 0;
    const preso = await R.lerTodasAsRetiradas(async () => {
      voltas++;
      return { ...servidor(null, 10), proxima: 'sempre|o-mesmo' };
    });
    assert.equal(preso.completo, false);
    assert.equal(voltas, 2);
    // O servidor antigo: a 1ª resposta é a lista de sempre — a tela exporta o que tem.
    assert.equal(await R.lerTodasAsRetiradas(async () => [{ id: 'x' }]), null);
  });

  await caso('REL-R1-19: "Mostrar mais" junta sem repetir a retirada que veio nas duas páginas', async () => {
    assert.deepEqual(R.juntarRetiradas([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]).map((x) => x.id), ['a', 'b', 'c']);
  });

  await caso('REL-R1-19: duas pessoas com o mesmo nome são duas opções em "Quem retirou" (pelo id)', async () => {
    assert.deepEqual(
      R.opcoesDeQuemRetirou([
        { id: 'u1', nome: 'Ana' },
        { id: 'u2', nome: 'Ana' },
        { id: 'u3', nome: 'Bruno' },
        { id: 'sem', nome: '—' },
      ]),
      [
        { v: 'u1', rotulo: 'Ana (1)' },
        { v: 'u2', rotulo: 'Ana (2)' },
        { v: 'u3', rotulo: 'Bruno' },
        { v: 'sem', rotulo: 'Sem identificação' },
      ],
    );
  });

  await caso('REL-R1-19: a tela busca no SERVIDOR (com espera de digitação), conta pelo servidor e exporta todas as páginas', async () => {
    const tela = codigo('app/vendas/remocoes/page.tsx');
    assert.match(tela, /api\.remocoesItens\(de, ate, loja\.total, consulta\(\)\)/);
    assert.match(tela, /setTimeout\(\(\) => setBuscaFirme\(busca\.trim\(\)\), 300\)/);
    assert.match(tela, /n !== leitura\.current/, 'só a leitura mais nova vale (V64)');
    assert.match(tela, /contagens=\{pagina \?/);
    assert.match(tela, /lerTodasAsRetiradas\(/);
    assert.match(tela, /baixarCsv\('itens-retirados'/);
    assert.match(tela, /Mostrar mais/);
    // "não li" ≠ "vazio" (V37): com a lista na tela, a falha da releitura avisa e mantém a lista.
    assert.match(tela, /Não consegui atualizar a lista/);
    // A tela não filtra no navegador a lista que já veio filtrada do servidor.
    assert.match(tela, /const base = doServidor\s*\?\s*todos/);
  });

  console.log(`\ncheck:relatorios-periodo — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
