import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { custoMedioNaLoja } from '../../common/custo-loja';
import { hojeISO } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CUSTO DO INSUMO NASCIDO NA LOJA ATRAVESSANDO O TETO DAS ENTRADAS (EST-R2-01, reteste da rodada 4) — contra Postgres.
// Numa página de 2 cadastros novos o leitor do daemon devolvia as 1.000 entradas no teto e ZERO com 1.001: o cadastro subia
// sozinho com o custo da loja (R$ 15) e as entradas, chegando depois pelo cursor, ponderavam de novo na nuvem (R$ 17,50). Agora:
//  - o leitor devolve todas as entradas até o teto POR REQUISIÇÃO e o daemon as manda em lotes de 1.000 na MESMA requisição do
//    cadastro (acima do teto, a página do cadastro se divide);
//  - o REENVIO da página depois de um lote que falhou (o cadastro já gravado aqui, as entradas não) não pondera de novo: sem
//    movimento nenhum do insumo aqui, vale o custo da loja (`retomarCustoDaLoja`).
// Não roda o daemon (nem toca no `sync_state`): o leitor é o `custo-da-nuvem.mjs` carregado à parte, e o envio é o `push` da nuvem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('custo-dos-novos-r4-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');
function carregarMjs(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

descrever('o custo do insumo nascido na loja com muitas entradas (EST-R2-01, rodada 4)', () => {
  let pool: Pool;
  let db: any;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  let loja: string;
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const hora = (minAtras: number) => new Date(Date.now() - minAtras * 60_000).toISOString();
  const custo = async (item: string) => Number(await custoMedioNaLoja(db, T, item, null));
  const edge = carregarMjs('custo-da-nuvem.mjs');

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    svc = new SyncService(db);
    await q(`insert into empresa (id, nome) values ($1, 'teste custo dos novos r4')`, [T]);
    // Empresa de UMA loja: o custo fica no cadastro (é nela que o custo da loja sobe junto do cadastro).
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['movimento_lote', 'lote', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'sync_exclusao', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  // ── O leitor do daemon (o banco faz de LOJA) ────────────────────────────────────────────────────────────────────────────
  async function insumoDaLojaComEntradas(n: number) {
    const [{ id }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 15) returning id`, [
      T, `Nasceu na loja ${randomUUID().slice(0, 6)}`,
    ]);
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
       select $1, $2, $3, 'entrada', 1, 20, 'compra', 'compra_item', gen_random_uuid(), $4 from generate_series(1, $5::int)`,
      [T, loja, id, hojeISO(), n],
    );
    return id as string;
  }
  const lerNaFotografia = async (ids: string[]) => {
    const foto = await edge.abrirFotografia(pool);
    const pagina = await foto.query(`select * from item_estoque where id = any($1::uuid[])`, [ids]);
    return foto.lerEntradasDosNovos(pagina.rows, hora(30));
  };

  it('2 cadastros novos com 1.000 e com 1.001 entradas: o leitor devolve TODAS (antes, 1.001 → nenhuma)', async () => {
    const a = await insumoDaLojaComEntradas(500);
    const b = await insumoDaLojaComEntradas(500);
    expect((await lerNaFotografia([a, b])).linhas).toHaveLength(1000);
    const c = await insumoDaLojaComEntradas(501);
    const lidas = await lerNaFotografia([a, c]);
    expect([lidas.linhas.length, lidas.excedeu]).toEqual([1001, false]);
    // Em lotes de 1.000 na mesma requisição (a nuvem aceita 50 lotes de até 5.000).
    expect(edge.lotesDasEntradas(lidas.linhas).map((l: any) => [l.tabela, l.linhas.length])).toEqual([
      ['movimento_estoque', 1000],
      ['movimento_estoque', 1],
    ]);
    // A forma antiga (só as linhas) também não zera mais.
    const foto = await edge.abrirFotografia(pool);
    const pagina = await foto.query(`select * from item_estoque where id = any($1::uuid[])`, [[a, c]]);
    expect(await foto.entradasDosNovos(pagina.rows, hora(30))).toHaveLength(1001);
  });

  it('acima do teto POR REQUISIÇÃO: "excedeu" (o daemon divide a página); um insumo sozinho não se divide', async () => {
    expect(edge.TETO_ENTRADAS_POR_ENVIO).toBe(8000);
    const grande = await insumoDaLojaComEntradas(edge.TETO_ENTRADAS_POR_ENVIO + 1);
    const outro = await insumoDaLojaComEntradas(1);
    expect(await lerNaFotografia([grande, outro])).toEqual({ linhas: [], excedeu: true });
    expect([edge.paginaMenor(2), edge.paginaMenor(7), edge.paginaMenor(1), edge.paginaMenor(0)]).toEqual([1, 3, null, null]);
  });

  it('o daemon lê pelo leitor novo, divide a página que passa do teto e manda as entradas em lotes na requisição do cadastro', () => {
    const fonte = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8');
    const trecho = fonte.slice(fonte.indexOf('let entradasDosNovos = [];'), fonte.indexOf('if (!r.rows.length) break;', fonte.indexOf('let entradasDosNovos = [];')));
    expect(trecho).toMatch(/await foto\.lerEntradasDosNovos\(r\.rows, parseCursorPush\(cur\)\.ts\)/);
    expect(trecho).toMatch(/const menor = lidas\.excedeu \? paginaMenor\(r\.rows\.length\) : null;/);
    expect(trecho).toMatch(/loteDaTabela\.set\(t\.tabela, menor\);\s*pagina--;\s*continue;/);
    expect(fonte).toMatch(/enviarLotes\(\[\{ tabela: t\.tabela, linhas: enviadas \}, \.\.\.lotesDasEntradas\(entradasDosNovos\)\]\)/);
  });

  // ── A nuvem (o banco faz de NUVEM: linhas que ainda não existem aqui) ───────────────────────────────────────────────────
  const cadastroDaLoja = (id: string, custoMedio: string) => ({
    id, tenant_id: T, nome: `Novo ${id.slice(0, 6)}`, unidade_medida: 'un', custo_medio: custoMedio, created_at: hora(10), updated_at: hora(1),
  });
  const entradas = (item: string, n: number, cu = 20) =>
    Array.from({ length: n }, (_, i) => ({
      id: randomUUID(), tenant_id: T, unidade_id: loja, item_id: item, tipo: 'entrada', quantidade: '1', custo_unitario: String(cu),
      motivo: 'compra', ref_tipo: 'compra_item', ref_id: randomUUID(), data: hojeISO(), created_at: new Date(Date.now() - (n - i) * 1000).toISOString(),
    }));

  it('o cadastro novo e as 1.001 entradas em 2 lotes da mesma requisição: o custo da loja (R$ 15), nada pondera de novo', async () => {
    const item = randomUUID();
    const es = entradas(item, 1001);
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '15')] }, ...edge.lotesDasEntradas(es)] as any);
    expect(await custo(item)).toBeCloseTo(15, 4);
    // O cursor normal dos movimentos manda as mesmas de novo: já existem, não ponderam.
    await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: es.slice(0, 1000) }] as any);
    expect(await custo(item)).toBeCloseTo(15, 4);
  });

  it('o REENVIO da página depois de o lote das entradas falhar (o cadastro já gravado aqui): o custo da loja, sem ponderar de novo', async () => {
    const item = randomUUID();
    const es = entradas(item, 1001);
    // 1ª tentativa: o cadastro gravou, o lote das entradas não chegou (a requisição caiu no meio).
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '15')] }] as any);
    expect(await custo(item)).toBeCloseTo(15, 4);
    // 2ª tentativa (a página de novo, numa fotografia nova: a loja ponderou mais uma entrada — R$ 15,01 lá).
    const mais = entradas(item, 1, 25);
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '15.01')] }, ...edge.lotesDasEntradas([...es, ...mais])] as any);
    expect(await custo(item)).toBeCloseTo(15.01, 4); // antes: as 1.002 entradas ponderavam sobre os R$ 15 da loja
  });

  it('com movimento do insumo AQUI (a nuvem já mexeu no custo), o reenvio não troca o custo e as entradas novas ponderam', async () => {
    const item = randomUUID();
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '10')] }] as any);
    // Uma venda registrada aqui: a nuvem tem movimento do insumo — o custo daqui não é mais só o da loja.
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 10, 'contagem', $4)`, [
      T, loja, item, hojeISO(),
    ]);
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '99')] }, { tabela: 'movimento_estoque', linhas: entradas(item, 10, 20) }] as any);
    expect(await custo(item)).toBeCloseTo(15, 4); // (10×10 + 10×20) / 20, ponderado aqui — o R$ 99 da cópia da loja não entra
  });
});
