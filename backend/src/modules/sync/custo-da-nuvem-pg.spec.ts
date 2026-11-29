import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { ComprasService } from '../compras/compras.service';
import { UnidadeService } from '../unidade/unidade.service';
import { custoMedioNaLoja, ponderarCustoDaEntrada } from '../../common/custo-loja';
import { hojeISO } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CUSTO MÉDIO NA AUDITORIA DO ESTOQUE, RODADA 2 (29/11/2026) — contra Postgres (TEST_PG_URL).
//
// EST-R2-01: duas entradas sem internet entre a loja e a nuvem. A mesma unidade com 10 un a R$ 10; a loja recebe 10 a R$ 20 (pela
// conta dela, R$ 15) e a nuvem 10 a R$ 40 (R$ 25). O sync escolhia UM custo pela data — R$ 15 nas duas cópias —, quando os três
// movimentos dão R$ 23,33. Agora o custo é da nuvem: a cópia da loja não o troca e a entrada que sobe pondera aqui, uma vez só; a
// loja recebe o custo da nuvem no pull (`edge/custo-da-nuvem.mjs`).
// EST-R2-02: ao ficar UMA loja, a entrada gravava o custo no cadastro (sobre a base antiga) e a tela da loja lia a linha dela.
// EST-R2-03: a nota com a bonificação (R$ 0) do mesmo insumo agrupava a linha SEM custo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('custo-da-nuvem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');
function carregarMjs(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

descrever('o custo médio entre a loja e a nuvem (EST-R2-01, 02, 03)', () => {
  let pool: Pool;
  let db: any;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const custo = async (item: string, loja: string | null = null) => Number(await custoMedioNaLoja(db, T, item, loja));
  const hora = (minAtras: number) => new Date(Date.now() - minAtras * 60_000).toISOString();

  // Um insumo com 10 un a R$ 10 (o saldo inicial sem custo, como a contagem; o custo vem do cadastro).
  async function insumo(loja: string) {
    const [{ id }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 10) returning id`, [T, `Insumo ${randomUUID().slice(0, 6)}`]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 10, 'contagem', $4)`, [T, loja, id, hojeISO()]);
    return id as string;
  }
  // Uma entrada de nota com o custo ponderado AQUI (a nuvem), como o recebimento faz.
  async function entradaDaNuvem(item: string, loja: string, qtd: number, cu: number) {
    await db.transaction(async (tx: any) => {
      const [m] = await tx.execute(sql.raw(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
         values ('${T}', '${loja}', '${item}', 'entrada', ${qtd}, ${cu}, 'recebimento', 'recebimento_item', '${randomUUID()}', '${hojeISO()}') returning id`),
      ).then((r: any) => r.rows ?? r);
      await ponderarCustoDaEntrada(tx, T, m.id, item, qtd, cu);
    });
  }
  // O movimento da loja como ele sobe (a linha inteira).
  const movimentoDaLoja = (item: string, loja: string, qtd: number, cu: number, ref = 'compra_item') => ({
    id: randomUUID(), tenant_id: T, unidade_id: loja, item_id: item, tipo: 'entrada', quantidade: String(qtd), custo_unitario: String(cu),
    motivo: 'compra', ref_tipo: ref, ref_id: randomUUID(), data: hojeISO(), created_at: hora(2),
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    svc = new SyncService(db);
    await q(`insert into empresa (id, nome) values ($1, 'teste custo da nuvem')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    for (const t of ['movimento_lote', 'lote', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  describe('EST-R2-01 — empresa de uma loja (o custo no cadastro)', () => {
    let loja: string;
    beforeAll(async () => {
      [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja única') returning id`, [T]);
    });
    afterAll(async () => {
      await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
    });

    it('a entrada da loja e a da nuvem, sem internet entre elas: R$ 23,33 (não R$ 15 pela data)', async () => {
      const item = await insumo(loja);
      await entradaDaNuvem(item, loja, 10, 40); // a nuvem: (10×10 + 10×40) / 20 = 25
      expect(await custo(item)).toBeCloseTo(25, 4);
      // A loja recebeu 10 a R$ 20 sem internet (pela conta dela, R$ 15) e a cópia dela sobe "mais nova".
      const [cad] = await q(`select * from item_estoque where id = $1`, [item]);
      const daLoja = { ...JSON.parse(JSON.stringify(cad)), custo_medio: '15', updated_at: new Date().toISOString() };
      const mov = movimentoDaLoja(item, loja, 10, 20);
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [daLoja] } as any, { tabela: 'movimento_estoque', linhas: [mov] } as any]);
      expect(await custo(item)).toBeCloseTo(70 / 3, 4); // (10×10 + 10×20 + 10×40) / 30
      // O reenvio do mesmo envio (a resposta se perdeu) não pondera de novo.
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [daLoja] } as any, { tabela: 'movimento_estoque', linhas: [mov] } as any]);
      expect(await custo(item)).toBeCloseTo(70 / 3, 4);
    });

    it('a devolução e o ajuste que sobem não mexem no custo (só a compra, a nota e a produção ponderam)', async () => {
      const item = await insumo(loja);
      await svc.push(ctx() as any, [
        { tabela: 'movimento_estoque', linhas: [movimentoDaLoja(item, loja, 5, 99, 'estorno'), { ...movimentoDaLoja(item, loja, 3, 77), tipo: 'ajuste', ref_tipo: null }] } as any,
      ]);
      expect(await custo(item)).toBeCloseTo(10, 4);
    });

    it('o insumo que NASCEU na loja sobe com o custo dela e as entradas do mesmo envio não contam de novo', async () => {
      const item = randomUUID();
      const cad = { id: item, tenant_id: T, nome: `Novo ${item.slice(0, 6)}`, unidade_medida: 'un', custo_medio: '15', updated_at: new Date().toISOString() };
      const ajuste = { ...movimentoDaLoja(item, loja, 10, 0), tipo: 'ajuste', custo_unitario: null, ref_tipo: null, created_at: hora(5) };
      const mov = movimentoDaLoja(item, loja, 10, 20); // na loja: (10×10 + 10×20) / 20 = 15
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cad] } as any, { tabela: 'movimento_estoque', linhas: [ajuste, mov] } as any]);
      expect(await custo(item)).toBeCloseTo(15, 4);
    });
  });

  describe('EST-R2-01 — empresa de duas lojas (o custo na linha da loja) e o pull da loja', () => {
    let a: string;
    let b: string;
    beforeAll(async () => {
      [{ id: a }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
      [{ id: b }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    });
    afterAll(async () => {
      await q(`update unidade set deleted_at = now() where id = any($1::uuid[])`, [[a, b]]);
    });

    it('a linha da loja A que sobe "mais nova" não troca o custo daqui; a entrada dela pondera: R$ 23,33', async () => {
      const item = await insumo(a);
      await entradaDaNuvem(item, a, 10, 40);
      expect(await custo(item, a)).toBeCloseTo(25, 4);
      const [iu] = await q(`select * from item_estoque_unidade where item_id = $1 and unidade_id = $2`, [item, a]);
      const daLoja = { ...JSON.parse(JSON.stringify(iu)), custo_medio: '15', updated_at: new Date().toISOString() };
      await svc.push(ctx() as any, [{ tabela: 'item_estoque_unidade', linhas: [daLoja] } as any, { tabela: 'movimento_estoque', linhas: [movimentoDaLoja(item, a, 10, 20)] } as any]);
      expect(await custo(item, a)).toBeCloseTo(70 / 3, 4);
      expect(await custo(item, b)).toBeCloseTo(10, 4); // a B não muda
    });

    it('a linha da loja que NASCE aqui pelo push não traz o custo dela (a entrada pondera sobre o cadastro): R$ 15', async () => {
      const item = await insumo(a);
      // O id da linha por loja é o mesmo nos dois lados (o par insumo × loja, mig 258).
      const [{ id: idDoPar }] = await q(`select md5($1::text || $2::text)::uuid as id`, [item, a]);
      const iuDaLoja = { id: idDoPar, tenant_id: T, item_id: item, unidade_id: a, custo_medio: '15', updated_at: new Date().toISOString() };
      await svc.push(ctx() as any, [{ tabela: 'item_estoque_unidade', linhas: [iuDaLoja] } as any, { tabela: 'movimento_estoque', linhas: [movimentoDaLoja(item, a, 10, 20)] } as any]);
      expect(await custo(item, a)).toBeCloseTo(15, 4); // e não (20×15 + 10×20)/30 = 16,67 (a entrada contada duas vezes)
    });

    it('no pull, o custo da nuvem vale mesmo com a linha da loja mais nova, sem mudar a data dela', async () => {
      const { sqlCustoDaNuvem } = carregarMjs('custo-da-nuvem.mjs');
      const item = await insumo(a);
      const id = randomUUID();
      await q(`insert into item_estoque_unidade (id, tenant_id, item_id, unidade_id, custo_medio, estoque_minimo) values ($1, $2, $3, $4, 15, 7)`, [id, T, item, a]);
      const [antes] = await q(`select updated_at from item_estoque_unidade where id = $1`, [id]);
      const daNuvem = { id, custo_medio: '23.3333', estoque_minimo: '2', updated_at: hora(60) }; // "mais velha" pela data
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(`select set_config('regem.sync', 'on', true)`); // a conexão do daemon abre assim
        const s = sqlCustoDaNuvem('item_estoque_unidade', [daNuvem]);
        await c.query(s.text, s.values);
        await c.query('commit');
      } finally {
        c.release();
      }
      const [r] = await q(`select custo_medio, estoque_minimo, updated_at from item_estoque_unidade where id = $1`, [id]);
      expect(Number(r.custo_medio)).toBeCloseTo(23.3333, 4); // o custo é o da nuvem
      expect(Number(r.estoque_minimo)).toBe(7); // o resto segue a regra da mais nova (aqui, a local)
      expect(new Date(r.updated_at).getTime()).toBe(new Date(antes.updated_at).getTime()); // não volta a subir
      expect(sqlCustoDaNuvem('produto', [daNuvem])).toBeNull();
      expect(sqlCustoDaNuvem('item_estoque', [{ id, custo_medio: null }])).toBeNull(); // o cadastro não aceita vazio
    });

    it('o daemon aplica o custo da nuvem nos dois caminhos do pull (linha a linha e em lote)', () => {
      const fonte = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8');
      const corpo = (nome: string) => fonte.slice(fonte.indexOf(`async function ${nome}(`), fonte.indexOf('\n}\n', fonte.indexOf(`async function ${nome}(`)));
      expect(corpo('upsertLocal')).toMatch(/sqlCustoDaNuvem\(tabela, \[row\]\)/);
      expect(corpo('upsertLote')).toMatch(/sqlCustoDaNuvem\(tabela, rows\)/);
    });
  });

  describe('EST-R2-02 — de duas lojas para uma (e de volta)', () => {
    it('desativar B: a entrada de A pondera sobre a média de A e a leitura mostra o mesmo valor (R$ 30)', async () => {
      const T2 = randomUUID();
      await q(`insert into empresa (id, nome) values ($1, 'teste custo duas lojas')`, [T2]);
      try {
        const [{ id: a }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'A') returning id`, [T2]);
        const [{ id: b }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'B') returning id`, [T2]);
        const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha', 'un', 10) returning id`, [T2]);
        const entrada = async (loja: string, qtd: number, cu: number) =>
          db.transaction(async (tx: any) => {
            const r: any = await tx.execute(sql.raw(
              `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
               values ('${T2}', '${loja}', '${item}', 'entrada', ${qtd}, ${cu}, 'recebimento', 'recebimento_item', '${randomUUID()}', '${hojeISO()}') returning id`),
            );
            await ponderarCustoDaEntrada(tx, T2, (r.rows ?? r)[0].id, item, qtd, cu);
          });
        await entrada(a, 10, 10);
        await entrada(a, 10, 30);
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(20, 4);
        const unidades = new UnidadeService(db, { registrar: async () => undefined } as any);
        await unidades.remove(T2, b);
        await entrada(a, 10, 50); // A sozinha: (20×20 + 10×50) / 30 = 30
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(30, 4); // a tela da loja
        expect(Number(await custoMedioNaLoja(db, T2, item, null))).toBeCloseTo(30, 4); // o cadastro
        // Volta a ter duas lojas: A segue com o custo de quando era a única; a próxima entrada de A pondera sobre ele.
        const c = await unidades.create(T2, { nome: 'C' } as any);
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(30, 4);
        await entrada(a, 10, 70); // (30×30 + 10×70) / 40 = 40
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(40, 4);
        expect(Number(await custoMedioNaLoja(db, T2, item, c.id))).toBeCloseTo(30, 4); // a C parte do cadastro
      } finally {
        for (const t of ['movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T2]).catch(() => undefined);
        await q(`delete from auditoria where tenant_id = $1`, [T2]).catch(() => undefined);
        await q('delete from empresa where id = $1', [T2]).catch(() => undefined);
      }
    });
  });

  describe('EST-R2-03 — a bonificação na nota do Mister', () => {
    it('1 un a R$ 10 + 1 un grátis do mesmo insumo, com 2 un a R$ 10: custo R$ 7,50 (não fica R$ 10)', async () => {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da nota') returning id`, [T]);
      try {
        const item = await insumo(loja);
        await q(`update movimento_estoque set quantidade = 2 where item_id = $1`, [item]); // 2 un a R$ 10
        const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
        const controle = lojasAtivas > 1 ? loja : null;
        const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
        await compras.registrarPedidoRecebido(
          T,
          { nome: 'NF 1 · fornecedor', fornecedorId: null, dataRecebimento: hojeISO(), notaRef: '1', itens: [{ itemId: item, quantidade: 1, custoUnitario: 10 }, { itemId: item, quantidade: 1, custoUnitario: 0 }] },
          loja,
        );
        expect(Number(await custoMedioNaLoja(db, T, item, controle))).toBeCloseTo(7.5, 4); // (2×10 + 2×5) / 4
      } finally {
        await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
      }
    });

    it('a linha sem preço nenhum continua SEM custo (não vira zero): o custo não muda', async () => {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da nota 2') returning id`, [T]);
      try {
        const item = await insumo(loja);
        const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
        const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
        await compras.registrarPedidoRecebido(T, { nome: 'NF 2', fornecedorId: null, dataRecebimento: hojeISO(), notaRef: '2', itens: [{ itemId: item, quantidade: 5 }] }, loja);
        expect(Number(await custoMedioNaLoja(db, T, item, lojasAtivas > 1 ? loja : null))).toBeCloseTo(10, 4);
      } finally {
        await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
      }
    });
  });
});
