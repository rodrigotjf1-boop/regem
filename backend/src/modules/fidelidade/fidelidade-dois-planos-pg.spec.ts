import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FidelidadeService } from './fidelidade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-1542 (achado fora do PDF da auditoria de Promoções, 07/12/2026): o saldo de pontos é por PLANO desde a 077, mas o
// índice único (tenant_id, telefone) da 045 ficou — o cliente que já tinha saldo num plano não ganhava ponto no SEGUNDO
// plano da mesma empresa: o gatilho do extrato grava com `on conflict (plano_id, telefone)`, que não cobre a violação do
// outro índice, o 23505 subia e a pontuação do pedido inteiro falhava. A 566 tira o índice; a 045 deixou de criá-lo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fidelidade-dois-planos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const TEL = '21955550042';

descrever('fidelidade — o mesmo telefone em dois planos da empresa (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db: any = drizzle(pool, { schema });
  const svc = new FidelidadeService(db);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['fidelidade_resgate', 'fidelidade_ponto', 'fidelidade_ajuste', 'fidelidade_cliente', 'fidelidade_plano'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  it('o índice antigo (empresa, telefone) não existe mais — a 566 o tirou e a 045 não o cria', async () => {
    expect(await q(`select 1 from pg_indexes where schemaname = current_schema() and indexname = 'uq_fidelidade_tenant_tel'`)).toEqual([]);
    // O que vale é o de (plano, telefone) — a 077 —, e ele segue lá.
    expect((await q(`select 1 from pg_indexes where schemaname = current_schema() and indexname = 'idx_fidelidade_cliente_plano_tel'`)).length).toBe(1);
  });

  it('um pedido pontua nos DOIS planos e o saldo de cada plano é dele; o segundo pedido soma em cada um', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste fidelidade — dois planos') returning id`))[0].id as string;
    empresas.push(t);
    const plano = async (nome: string, meta: number) =>
      (
        await q(
          `insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor) values ($1, $2, $3, 'valor_fixo', 5) returning id`,
          [t, nome, meta],
        )
      )[0].id as string;
    const a = await plano('Cartão do lanche', 10);
    const b = await plano('Cartão da bebida', 10);

    // Sem intervalo entre pedidos (0 h) para o segundo pedido pontuar logo.
    const r1 = await svc.pontuarPedido(t, { telefone: TEL, nome: 'Cliente', pedidoId: '11111111-1111-4111-8111-000000000001', produtoIds: [] }, 0);
    expect(r1.pontosGanhos).toBe(2); // antes: o 23505 do índice antigo derrubava a pontuação no segundo plano
    const r2 = await svc.pontuarPedido(t, { telefone: TEL, nome: 'Cliente', pedidoId: '11111111-1111-4111-8111-000000000002', produtoIds: [] }, 0);
    expect(r2.pontosGanhos).toBe(2);

    const saldos = await q(`select plano_id, pontos, nome from fidelidade_cliente where tenant_id = $1 and telefone = $2 order by plano_id`, [t, TEL]);
    expect(saldos.length).toBe(2);
    expect(Object.fromEntries(saldos.map((s: any) => [s.plano_id, s.pontos]))).toEqual({ [a]: 2, [b]: 2 });
    expect(saldos.every((s: any) => s.nome === 'Cliente')).toBe(true);
    expect(await (svc as any).saldo(t, a, TEL)).toBe(2);
    expect(await (svc as any).saldo(t, b, TEL)).toBe(2);
  });
});
