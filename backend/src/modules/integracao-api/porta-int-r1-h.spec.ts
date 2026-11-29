import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { codificarCursor, lerCursor, lerInstante, vinculoCursor } from './cursor-integracao';
import { ProducaoIntegracaoService } from './producao-integracao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 1 (28/11/2026) — a porta DMS (`/integracao`): o instante inicial sem perder o
// microssegundo (INT-R1-31), a data que não existe recusada (INT-R1-32) e a fila de produção do Farol lida num retrato só
// (INT-R1-33).

const recusa = (v: string) => {
  try {
    lerInstante(v, 'confirmados_desde');
  } catch (e: any) {
    return e?.getStatus?.() ?? e?.status ?? 'erro';
  }
  return 'aceitou';
};

describe('INT-R1-31 — o instante inicial guarda os microssegundos', () => {
  it('seis casas ficam como vieram (antes: .123900 virava .123000 e a 1ª página trazia a venda de .123450)', () => {
    expect(lerInstante('2026-11-29T12:34:56.123900Z', 'x')).toBe('2026-11-29T12:34:56.123900Z');
    expect(lerInstante('2026-11-29T12:34:56.1234Z', 'x')).toBe('2026-11-29T12:34:56.123400Z');
    expect(lerInstante('2026-11-29T12:34:56Z', 'x')).toBe('2026-11-29T12:34:56.000000Z');
    expect(lerInstante('2026-11-29T12:34Z', 'x')).toBe('2026-11-29T12:34:00.000000Z');
  });
  it('mais de seis casas arredonda PARA CIMA (o banco guarda µs: "a partir de .1234567" não inclui .123456)', () => {
    expect(lerInstante('2026-11-29T12:34:56.123456700Z', 'x')).toBe('2026-11-29T12:34:56.123457Z');
    expect(lerInstante('2026-11-29T12:34:56.123456000Z', 'x')).toBe('2026-11-29T12:34:56.123456Z');
    expect(lerInstante('2026-12-31T23:59:59.9999999Z', 'x')).toBe('2027-01-01T00:00:00.000000Z');
  });
  it('o fuso vira UTC, inclusive na virada do ano', () => {
    expect(lerInstante('2026-12-31T23:30:00.5-03:00', 'x')).toBe('2027-01-01T02:30:00.500000Z');
    expect(lerInstante('2026-07-01T00:00:00+05:30', 'x')).toBe('2026-06-30T18:30:00.000000Z');
  });
  it('o cursor guarda o instante com µs e lê o de antes (milissegundos) na forma nova', () => {
    const v = vinculoCursor('00000000-0000-0000-0000-000000000001', null);
    const novo = codificarCursor('venda', v, { posicao: null, desde: '2026-11-29T12:34:56.123900Z' });
    expect(lerCursor(novo, 'venda', v).desde).toBe('2026-11-29T12:34:56.123900Z');
    const velho = codificarCursor('venda', v, { posicao: null, desde: '2026-11-29T12:34:56.123Z' });
    expect(lerCursor(velho, 'venda', v).desde).toBe(lerInstante('2026-11-29T12:34:56.123Z', 'x'));
  });
});

describe('INT-R1-32 — data e hora que não existem: 400', () => {
  it('30/02, 29/02 de ano comum, 31/04, 24h, 60 min, 60 s e fuso fora do relógio', () => {
    for (const v of [
      '2026-02-30T12:00:00Z',
      '2026-02-29T12:00:00Z',
      '2026-04-31T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-11-29T24:00:00Z',
      '2026-11-29T23:60:00Z',
      '2026-11-29T23:59:60Z',
      '2026-11-29T12:00:00+24:00',
      '2026-11-29T12:00:00',
    ])
      expect([v, recusa(v)]).toEqual([v, 400]);
  });
  it('controles: 29/02 de ano bissexto, 31/12 e 28/02 valem', () => {
    expect(lerInstante('2028-02-29T10:00:00Z', 'x')).toBe('2028-02-29T10:00:00.000000Z');
    expect(lerInstante('2026-12-31T23:59:59Z', 'x')).toBe('2026-12-31T23:59:59.000000Z');
    expect(lerInstante('2026-02-28T00:00:00-03:00', 'x')).toBe('2026-02-28T03:00:00.000000Z');
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('porta-int-r1-h.spec: sem TEST_PG_URL — bloco de banco PULADO');
jest.setTimeout(60_000);

descrever('INT-R1-33 — a fila de produção do Farol: cabeçalho e itens do mesmo instante (Postgres real)', () => {
  let pool: Pool;
  let outra: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG });
    outra = new Pool({ connectionString: URL_PG, max: 1 });
  });
  afterAll(async () => {
    for (const t of empresas) {
      await q('delete from producao_pedido_item where tenant_id = $1', [t]).catch(() => {});
      await q('delete from producao_pedido where tenant_id = $1', [t]).catch(() => {});
      await q('delete from unidade where tenant_id = $1', [t]).catch(() => {});
      await q('delete from empresa where id = $1', [t]).catch(() => {});
    }
    await outra.end();
    await pool.end();
  });

  it('o pedido que sai da janela ENTRE as leituras não chega sem itens (antes: cabeçalho com a lista vazia)', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste fila do farol r1') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    const p = (
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, destino_tipo, origem, status, numero, criado_em, updated_at)
         values ($1, $2, 'kds', 'balcao', 'preparo', 7, now() - interval '23 hours 59 minutes', now() - interval '23 hours 59 minutes') returning id`,
        [t, u],
      )
    )[0].id as string;
    await q(`insert into producao_pedido_item (tenant_id, pedido_id, descricao, quantidade, status) values ($1, $2, 'X-Burger', 1, 'ok')`, [t, p]);

    const svc: any = new ProducaoIntegracaoService(drizzle(pool, { schema }) as any);
    // Entre a 1ª leitura (os pedidos) e a 2ª (os itens), outra conexão faz o pedido sair da janela de 24 h — o que o
    // relógio faria sozinho no meio de uma resposta. A gravação é de verdade, COMMITADA, por outra sessão.
    const original = svc.rows.bind(svc);
    let n = 0;
    svc.rows = async (...args: any[]) => {
      const r = await original(...args);
      if (++n === 1) {
        await outra.query(`update producao_pedido set criado_em = now() - interval '3 days', updated_at = now() - interval '3 days' where id = $1`, [p]);
      }
      return r;
    };
    const resp: any = await svc.producao({ tenantId: t, unidadeId: u, lojaUnica: false, escopos: ['producao.ler'] });
    const pedidos = resp.pedidos ?? resp.itens ?? resp;
    const doPedido = (Array.isArray(pedidos) ? pedidos : []).find((x: any) => x.id === p);
    expect(doPedido).toBeTruthy();
    expect(doPedido.itens).toHaveLength(1);
  });
});
