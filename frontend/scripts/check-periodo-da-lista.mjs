// Confere o atalho "Últimos N dias" das listas (`src/lib/periodo-da-lista.ts`; EST-R1-97 da auditoria do Estoque — V46).
//
// Rodada 1 (06/12/2026): "Últimos 7 dias" são SETE datas civis contando hoje (a conta antiga trazia oito).
// Rodada 2 (PDF 5c7029a2): a conta ainda era feita no navegador, que só conhece o fuso de São Paulo — às 03h30 UTC de 01/01
// (23h30 de 31/12 em Manaus) Vistorias e Ordens pediam 26/12–01/01. Agora a tela manda só `dias=N` e o SERVIDOR resolve o
// período no dia da loja (`periodoDaListaDoEstoque`; o teste da conta e das rotas é `vistoria/periodo-da-lista-pg.spec.ts`).
// Este script trava a volta do padrão: as listas (`ui/lista.tsx`), o relatório de Ordens e as encerradas da página de Ordens
// pedem `dias=N` e nenhuma delas calcula datas (`hojeNaLoja`, `diasAtrasNaLoja`, `periodoDosUltimosDias`, `inicio=`/`de=`).
// Uso: npm run check:periodo-da-lista
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-periodo-da-lista-'));
const transpilar = (rel) =>
  ts
    .transpileModule(readFileSync(join(src, rel), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
    .outputText.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'");
const ler = (rel) => readFileSync(join(src, rel), 'utf8');

let n = 0;
const falhas = [];
const caso = (nome, fn) => {
  try {
    fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✕', nome, '\n     ', String(e?.message ?? e).split('\n').slice(0, 6).join('\n      '));
  }
};
/** A conta de datas que a tela NÃO pode voltar a fazer. */
const SEM_CONTA = /periodoDosUltimosDias|diasAtrasNaLoja|hojeNaLoja|diasAtras\(|86400000|86_400_000/;

try {
  writeFileSync(join(tmp, 'periodo-da-lista.mjs'), transpilar('lib/periodo-da-lista.ts'));
  const P = await import(pathToFileURL(join(tmp, 'periodo-da-lista.mjs')).href);

  caso('os atalhos viram dias=N (7, 30, 90); "Todo o período" (vazio) não manda nada', () => {
    assert.equal(P.consultaDosDias('7'), 'dias=7');
    assert.equal(P.consultaDosDias('30'), 'dias=30');
    assert.equal(P.consultaDosDias('90'), 'dias=90');
    assert.equal(P.consultaDosDias(''), '');
    assert.equal(P.consultaDosDias(null), '');
    assert.equal(P.consultaDosDias(undefined), '');
  });

  caso('só inteiros de 1 a 366 (o que a rota aceita): o resto é todo o período ou o teto', () => {
    assert.equal(P.diasDoAtalho('0'), null);
    assert.equal(P.diasDoAtalho('-3'), null);
    assert.equal(P.diasDoAtalho('abc'), null);
    assert.equal(P.diasDoAtalho('7.9'), 7);
    assert.equal(P.diasDoAtalho('1000'), 366);
    assert.equal(P.diasDoAtalho(1), 1);
  });

  caso('EST-R1-97 R2: ui/lista.tsx (consultaDoPeriodo) pede ?dias=N e não calcula datas', () => {
    const lista = ler('components/ui/lista.tsx');
    const corpo = lista.slice(lista.indexOf('export function consultaDoPeriodo'), lista.indexOf('export function useTelaLarga'));
    assert.match(corpo, /consultaDosDias\(v\)/);
    assert.doesNotMatch(corpo, /inicio=|fim=/);
    assert.doesNotMatch(corpo, SEM_CONTA);
  });

  caso('EST-R1-97 R2: o relatório de Ordens pede dias=N ao servidor; a chamada da API não monta de/ate', () => {
    const relatorio = ler('components/ordens/relatorio.tsx');
    assert.match(relatorio, /api\.ordensRelatorio\(consultaDosDias\(dias\)\)/);
    assert.doesNotMatch(relatorio, SEM_CONTA);
    const api = ler('lib/api.ts');
    const chamada = api.slice(api.indexOf('ordensRelatorio:'), api.indexOf('ordensRelatorio:') + 200);
    assert.doesNotMatch(chamada, /de=\$\{|ate=\$\{/);
  });

  caso('EST-R1-97 R2: as encerradas de app/ordens-producao/page.tsx pedem dias=N, sem a data calculada', () => {
    const pagina = ler('app/ordens-producao/page.tsx');
    assert.match(pagina, /situacao=encerradas[^\n]*consultaDosDias\(dias\)/);
    assert.doesNotMatch(pagina, /situacao=encerradas[^\n]*&de=/);
    assert.doesNotMatch(pagina, SEM_CONTA);
    assert.doesNotMatch(ler('components/ordens/ordem.ts'), /export function diasAtras/);
  });

  caso('as cinco listas do Estoque leem pelo consultaDoPeriodo (o dias=N), nenhuma monta inicio/fim à mão', () => {
    for (const [arq, rota] of [
      ['components/estoque/vistorias-secao.tsx', '/vistorias'],
      ['components/estoque/desperdicio-secao.tsx', '/desperdicios'],
      ['components/estoque/recebimento-secao.tsx', '/recebimentos'],
      ['components/estoque/compras-secao.tsx', '/compras/listas'],
    ]) {
      const t = ler(arq);
      assert.ok(t.includes(`\`${rota}\${consultaDoPeriodo(`), `${arq}: ${rota} sem o consultaDoPeriodo`);
      assert.doesNotMatch(t, /inicio=\$\{|fim=\$\{/, arq);
      assert.doesNotMatch(t, SEM_CONTA, arq);
    }
  });

  if (falhas.length) {
    console.error(`check:periodo-da-lista — ${falhas.length} caso(s) falharam, ${n} ok`);
    process.exitCode = 1;
  } else console.log(`check:periodo-da-lista — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
