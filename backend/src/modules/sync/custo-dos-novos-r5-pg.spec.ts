import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { custoMedioNaLoja } from '../../common/custo-loja';
import { hojeISO } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CUSTO FINAL do insumo nascido na loja com MAIS entradas do que cabem numa requisição (EST-R2-01, reteste da rodada 5) — contra
// Postgres. Um insumo sozinho com mais de 8.000 entradas antes da 1ª subida: o leitor do daemon devolve "excedeu", a página não se
// divide (é um insumo só) e o cadastro sobe SOZINHO com o custo da loja (que já inclui todas as entradas); as entradas chegam
// depois, pelo cursor normal dos movimentos, em várias requisições. A pergunta do auditor: o custo da nuvem — que desce e vale nos
// dois lados (`custo-da-nuvem.mjs`) — fecha com o da loja depois que a fila drena?
// O banco faz de NUVEM (o `push` de verdade). O número de entradas não muda a conta da nuvem (cada requisição pondera as entradas
// que trouxe, em ordem): o teste usa poucas, em envios separados, que é o que o excesso produz.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('custo-dos-novos-r5-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o custo final do insumo cujo cadastro subiu sem as entradas (EST-R2-01, rodada 5)', () => {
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

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    svc = new SyncService(db);
    await q(`insert into empresa (id, nome) values ($1, 'teste custo dos novos r5')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]); // UMA loja: custo no cadastro
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['movimento_lote', 'lote', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'sync_exclusao', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const cadastroDaLoja = (id: string, custoMedio: string) => ({
    id, tenant_id: T, nome: `Novo ${id.slice(0, 6)}`, unidade_medida: 'un', custo_medio: custoMedio, created_at: hora(60), updated_at: hora(1),
  });
  /** Um movimento da loja, `minAtras` minutos atrás (a ordem em que aconteceram na loja). */
  const mov = (item: string, minAtras: number, tipo: string, qtd: number, cu: number | null, refTipo: string | null) => ({
    id: randomUUID(), tenant_id: T, unidade_id: loja, item_id: item, tipo, quantidade: String(qtd), custo_unitario: cu == null ? null : String(cu),
    motivo: refTipo === 'compra_item' ? 'compra' : 'contagem', ref_tipo: refTipo, ref_id: randomUUID(), data: hojeISO(), created_at: hora(minAtras),
  });

  it('só compras, preços diferentes (10 a R$ 20, 10 a R$ 40, 20 a R$ 25): as entradas que chegam depois refazem R$ 27,50 — fecha com a loja', async () => {
    const item = randomUUID();
    // Na loja: do saldo zero, (10×20 + 10×40 + 20×25) / 40 = R$ 27,50 — o custo que sobe no cadastro.
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '27.5')] }] as any);
    expect(await custo(item)).toBeCloseTo(27.5, 4);
    // As entradas, pelo cursor, em duas requisições (o que o excesso produz).
    await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [mov(item, 50, 'entrada', 10, 20, 'compra_item'), mov(item, 40, 'entrada', 10, 40, 'compra_item')] }] as any);
    await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [mov(item, 30, 'entrada', 20, 25, 'compra_item')] }] as any);
    // A 1ª entrada chega com o saldo da nuvem em zero (o custo vira o dela) e as outras ponderam na ordem: o mesmo caminho da loja.
    expect(await custo(item)).toBeCloseTo(27.5, 4);
  });

  it('LIMITE CONHECIDO — com saldo ANTES da 1ª compra (a contagem de 10 un a R$ 10 do cadastro), a nuvem pondera de novo sobre o custo da loja', async () => {
    const item = randomUUID();
    // Na loja: cadastro a R$ 10, contagem de 10 un (não pondera), compra de 10 a R$ 40 → (10×10 + 10×40) / 20 = R$ 25.
    await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadastroDaLoja(item, '25')] }] as any);
    await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [mov(item, 50, 'ajuste', 10, null, 'saldo_contado')] }] as any);
    await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [mov(item, 40, 'entrada', 10, 40, 'compra_item')] }] as any);
    // A compra pondera sobre os R$ 25 da loja (que JÁ a incluem) com o saldo de 10: (10×25 + 10×40) / 20 = R$ 32,50 — e é este
    // valor que desce para a loja. Só acontece com o cadastro subindo SEM as entradas: um insumo com mais de 8.000 entradas antes
    // da 1ª subida (o daemon avisa no log). Ver o relatório da rodada 5 (ADIADO, com a correção proposta).
    expect(await custo(item)).toBeCloseTo(32.5, 4);
  });
});
