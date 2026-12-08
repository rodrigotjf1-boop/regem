import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import {
  comandaEhDeCanal, faturamentoComanda, faturamentoPedido, gorjetaComanda, gorjetaPedido, pedidoVale,
} from '../../common/faturamento';
import { DashboardService } from './dashboard.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Lateral do DES-R1-25 (auditoria de Desempenho, rodada 2, 05/12/2026): as "vendas do dia", o balcão e o canal do Painel
// (`DashboardService.resumo`) ainda comparavam a data convertida NA COLUNA — `(fechada_em at time zone …)::date = dia`,
// idem `c.fechada_em` e `pe.criado_em`. Agora o dia é o intervalo entre as duas meias-noites da operação sobre a própria
// coluna, fim exclusivo (`noPeriodoDeDias`, V48), como a produção do dia.
//
// Hoje nenhum índice desce pela data nessas leituras (a comanda não tem índice pelo fechamento; o índice da mig 241 é
// parcial, `where desconto_marketplace > 0`, e não serve ao canal): medido com 43.800 comandas por empresa, as linhas lidas
// não mudam — 833 blocos antes e depois nas vendas, 593 no canal. A correção é de regra (a coluna crua é o que um índice
// pelo período pode usar). Por isso a prova é: (1) a GUARDA do V48 sobre o código do serviço — nenhuma data convertida na
// coluna, o que reprova no antigo; (2) a EQUIVALÊNCIA contra a cópia literal das consultas antigas, com a sessão do banco em
// três fusos, nas viradas do dia (00:00:00 entra, 23:59:59,999999 entra, as vizinhas da véspera e do dia seguinte não).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dashboard-vendas-do-dia.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const DIA = '2026-06-15';

describe('GUARDA (V48): o serviço do Painel não compara a data convertida na coluna', () => {
  it('nenhum `(coluna at time zone …)::date =` no dashboard.service.ts (o `now()` do marcador de agora não é coluna)', () => {
    const fonte = readFileSync(join(__dirname, 'dashboard.service.ts'), 'utf8');
    const convertidas = fonte.match(/\(\s*[a-z_][a-z0-9_.]*\s+at time zone\s+'America\/Sao_Paulo'\s*\)\s*::\s*date\s*=/gi) ?? [];
    expect(convertidas).toEqual([]);
  });
});

descrever('Lateral do DES-R1-25: vendas, balcão e canal do dia do Painel pelo intervalo do dia (Postgres)', () => {
  const opcoes = (fuso: string) => `-c timezone=${fuso} -c max_parallel_workers_per_gather=0`;
  const pool = new Pool({ connectionString: URL_PG, options: opcoes('UTC') });
  const dialeto = new PgDialect();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const t = randomUUID();
  const outra = randomUUID();
  let lojaA = '';
  let lojaB = '';

  /**
   * As consultas ANTIGAS do `resumo` (cópia literal: a data convertida na coluna) e a conta do bloco comercial. As "vendas do
   * dia" são as mesmas do ticket — balcão + pedidos que valem (REL-R1-07, auditoria de Relatórios R1): a consulta que contava
   * toda comanda fechada saiu do serviço, e com ela a cópia literal daqui.
   */
  const antigo = async (p: Pool, tenant: string, dia: string, unidade: string | null) => {
    const uni = unidade ? sql`and unidade_id = ${unidade}` : sql``;
    const linha = async (s: SQL) => {
      const { sql: texto, params } = dialeto.sqlToQuery(s);
      return (await p.query(texto, params as any[])).rows[0];
    };
    const balcao = await linha(sql`
        select count(*)::int as vendas,
               coalesce(sum(${faturamentoComanda('c')}), 0) as faturado,
               coalesce(sum(${gorjetaComanda('c')}), 0) as gorjeta
        from comanda c
        where c.tenant_id = ${tenant} and c.status = 'fechada' ${uni}
          and (c.fechada_em at time zone 'America/Sao_Paulo')::date = ${dia}::date
          and not ${comandaEhDeCanal('c')}`);
    const canal = await linha(sql`
        select count(*)::int as pedidos,
               coalesce(sum(${faturamentoPedido('pe')}), 0) as faturado,
               coalesce(sum(${gorjetaPedido('pe')}), 0) as gorjeta
        from pedido_externo pe
        where pe.tenant_id = ${tenant} and ${pedidoVale('pe')} ${uni}
          and (pe.criado_em at time zone 'America/Sao_Paulo')::date = ${dia}::date`);
    const n = (v: any) => Number(v) || 0;
    const faturado = n(balcao.faturado) + n(canal.faturado);
    const transacoes = n(balcao.vendas) + n(canal.pedidos);
    return {
      vendas: transacoes,
      faturado: Number(faturado.toFixed(2)),
      balcaoFaturado: Number(n(balcao.faturado).toFixed(2)),
      deliveryFaturado: Number(n(canal.faturado).toFixed(2)),
      gorjeta: Number((n(balcao.gorjeta) + n(canal.gorjeta)).toFixed(2)),
      ticketMedio: Number((transacoes ? faturado / transacoes : 0).toFixed(2)),
    };
  };
  const doServico = (r: any) => ({
    vendas: r.vendas.total,
    faturado: r.comercial.faturado,
    balcaoFaturado: r.comercial.balcaoFaturado,
    deliveryFaturado: r.comercial.deliveryFaturado,
    gorjeta: r.comercial.gorjeta,
    ticketMedio: r.comercial.ticketMedio,
  });

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste vendas do dia (painel)'), ($2, 'teste vendas do dia (outra)')`, [t, outra]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]);
    const [{ id: lojaOutra }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da outra') returning id`, [outra]);
    for (const [tenant, a, b] of [[t, lojaA, lojaB], [outra, lojaOutra, lojaOutra]]) {
      // Comandas, no relógio de Brasília: [quando fechou (null = aberta), loja, total, taxa de serviço %].
      const comanda = async (quando: string | null, loja: string, total: number, taxa = 0) => {
        const [{ id }] = await q(
          `insert into comanda (tenant_id, unidade_id, status, total, taxa_servico_pct, forma, aberta_em, fechada_em)
           values ($1, $2, $3, $4, $5, 'dinheiro', ($6::timestamp at time zone 'America/Sao_Paulo') - interval '1 hour',
                   ($7::timestamp at time zone 'America/Sao_Paulo'))
           returning id`,
          [tenant, loja, quando ? 'fechada' : 'aberta', total, taxa, quando ?? `${DIA} 12:00:00`, quando],
        );
        return id as string;
      };
      const pedido = (quando: string, loja: string, valor: number, status: string, comandaId: string | null = null) =>
        q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, comanda_id, criado_em)
           values ($1, $2, 'ifood', $3, 'entrega', $4, $4, $5, ($6::timestamp at time zone 'America/Sao_Paulo'))`,
          [tenant, loja, status, valor, comandaId, quando],
        );
      await comanda('2026-06-14 23:59:59.999999', a, 1000); // véspera: fora
      await comanda(`${DIA} 00:00:00`, a, 10); // a meia-noite em ponto é do dia
      await comanda(`${DIA} 12:30:00`, b, 20);
      await comanda(`${DIA} 23:59:59.999999`, a, 33, 10); // R$ 30 de venda + R$ 3 de serviço; o último microssegundo é do dia
      await comanda('2026-06-16 00:00:00', a, 2000); // dia seguinte: fora
      await comanda(null, a, 500); // aberta: fora
      const deCanal = await comanda(`${DIA} 15:00:00`, a, 40); // venda do dia, mas do canal (não é balcão)
      await pedido(`${DIA} 14:30:00`, a, 40, 'concluido', deCanal);
      await pedido('2026-06-14 23:59:59.999999', a, 500, 'concluido'); // véspera: fora
      await pedido(`${DIA} 00:00:00`, a, 15, 'concluido');
      await pedido(`${DIA} 23:59:59.999999`, b, 25, 'concluido');
      await pedido('2026-06-16 00:00:00', a, 700, 'concluido'); // dia seguinte: fora
      await pedido(`${DIA} 10:00:00`, a, 60, 'cancelado'); // não vale
    }
  });

  afterAll(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      for (const tabela of ['pedido_externo', 'comanda']) await c.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[t, outra]]);
      await c.query('commit');
    } catch {
      await c.query('rollback').catch(() => undefined);
    } finally {
      c.release();
    }
    await q(`delete from unidade where tenant_id = any($1::uuid[])`, [[t, outra]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[t, outra]]).catch(() => undefined);
    await pool.end();
  });

  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
    'EQUIVALÊNCIA: vendas, balcão, canal, gorjeta e ticket iguais aos das consultas antigas, nas viradas do dia (sessão em %s)',
    async (fuso) => {
      const p = new Pool({ connectionString: URL_PG, options: opcoes(fuso) });
      try {
        const painel = new DashboardService(drizzle(p, { schema }) as any);
        for (const dia of [DIA, '2026-06-14', '2026-06-16']) {
          for (const unidade of [null, lojaA, lojaB]) {
            const r: any = await painel.resumo(t, dia, true, unidade);
            expect(doServico(r)).toEqual(await antigo(p, t, dia, unidade));
          }
        }
        // Os números do dia, pela construção (a véspera, o dia seguinte, a aberta e o cancelado ficam fora). As vendas são as
        // do ticket (REL-R1-07): 3 do balcão + 3 pedidos que valem — antes, as 4 comandas fechadas (a do pedido entrava como
        // comanda e os 2 pedidos sem comanda ficavam fora), e o ticket de 23,33 não era o faturado ÷ as vendas mostradas.
        expect(doServico(await painel.resumo(t, DIA, true, null))).toEqual({
          vendas: 6, faturado: 140, balcaoFaturado: 60, deliveryFaturado: 80, gorjeta: 3, ticketMedio: 23.33,
        });
        expect(doServico(await painel.resumo(t, DIA, true, lojaA))).toEqual({
          vendas: 4, faturado: 95, balcaoFaturado: 40, deliveryFaturado: 55, gorjeta: 3, ticketMedio: 23.75,
        });
        expect(doServico(await painel.resumo(t, DIA, true, lojaB))).toEqual({
          vendas: 2, faturado: 45, balcaoFaturado: 20, deliveryFaturado: 25, gorjeta: 0, ticketMedio: 22.5,
        });
      } finally {
        await p.end();
      }
    },
  );
});
