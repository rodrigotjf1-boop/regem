import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO } from '../../common/data';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 2 (29/11/2026) — formas de pagamento e o resumo, contra Postgres (TEST_PG_URL).
// FIN-R2-29 a taxa extra "2,50" gravava 0 (e "1.200" gravava 1,2): o servidor fazia `Number(texto) || 0`.
// FIN-R2-37 duas primeiras leituras ao mesmo tempo semeavam as 7 formas padrão duas vezes (14 linhas, nomes repetidos).
// Resumo (de passagem do FIN-A): a conta paga entre a leitura das contas e a do caixa contava o mesmo dinheiro duas vezes.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r2-formas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('auditoria do Financeiro, rodada 2 — formas de pagamento e resumo (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const financeiro = new FinanceiroService(db, auditoria, {} as any);
  const empresas: string[] = [];
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r2 formas')`, [id]);
    empresas.push(id);
    return id;
  };

  beforeAll(async () => {
    await Promise.all(Array.from({ length: 6 }, () => pool.query('select pg_sleep(0.05)')));
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'forma_pagamento', 'colaborador', 'funcao'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R2-29: a taxa extra digitada com vírgula não vira zero — o texto ambíguo é recusado, o número da tela grava certo', async () => {
    const T = await novaEmpresa();
    const taxa = async (id: string) => (await q(`select taxa_extra::text as t from forma_pagamento where id = $1`, [id]))[0]?.t ?? null;
    // O texto pt-BR cru (a tela antiga mandava o que foi digitado) não vira 0: é recusado com o motivo.
    for (const texto of ['2,50', '3,75', '1.200', 'abc', '-1'])
      await expect(financeiro.criarFormaPagamento(T, { nome: `Forma ${texto}`, tipo: 'outro', taxaExtra: texto })).rejects.toThrow(BadRequestException);
    expect(await q(`select count(*)::int as n from forma_pagamento where tenant_id = $1`, [T])).toEqual([{ n: 0 }]);
    // O número que a tela manda (lido por lerValorDigitado) grava com 2 casas; o "2.50" que volta do banco também.
    const a: any = await financeiro.criarFormaPagamento(T, { nome: 'Vale A', tipo: 'vr', taxaExtra: 2.5 });
    expect(await taxa(a.id)).toBe('2.50');
    await financeiro.atualizarFormaPagamento(T, a.id, { taxaExtra: 3.75 });
    expect(await taxa(a.id)).toBe('3.75');
    await financeiro.atualizarFormaPagamento(T, a.id, { taxaExtra: '1200.5' });
    expect(await taxa(a.id)).toBe('1200.50');
    await expect(financeiro.atualizarFormaPagamento(T, a.id, { taxaExtra: '3,75' })).rejects.toThrow(BadRequestException);
    expect(await taxa(a.id)).toBe('1200.50'); // a recusa não mexe no que estava
    // Vazio = não informado.
    await financeiro.atualizarFormaPagamento(T, a.id, { taxaExtra: '' });
    expect(await taxa(a.id)).toBeNull();
  });

  it('FIN-R2-37: duas primeiras leituras ao mesmo tempo semeiam as formas padrão UMA vez (7 linhas, nomes únicos)', async () => {
    const T = await novaEmpresa();
    // A barreira: a gravação das formas padrão só segue quando as DUAS leituras já viram o cadastro vazio — a ordem que
    // os dois terminais abrindo a tela juntos produzem.
    let chegaram = 0;
    let liberar!: () => void;
    const juntos = new Promise<void>((r) => (liberar = r));
    const esperarOOutro = async () => {
      if (++chegaram >= 2) liberar();
      await Promise.race([juntos, new Promise((r) => setTimeout(r, 3000))]);
    };
    const comBarreira = (alvo: any): any =>
      new Proxy(alvo, {
        get(o: any, p: string | symbol) {
          if (p === 'then')
            return (ok: any, falha: any) =>
              esperarOOutro().then(() => o.then(ok, falha));
          const v = o[p];
          if (typeof v !== 'function') return v;
          return (...a: any[]) => {
            const r = v.apply(o, a);
            return r && typeof r === 'object' ? comBarreira(r) : r;
          };
        },
      });
    const dbComBarreira = new Proxy(db, {
      get(o: any, p: string | symbol) {
        if (p === 'insert') return (tabela: any) => comBarreira(o.insert(tabela));
        const v = o[p];
        return typeof v === 'function' ? v.bind(o) : v;
      },
    });
    const doisTerminais = new FinanceiroService(dbComBarreira, auditoria, {} as any);
    const [a, b] = await Promise.all([doisTerminais.listarFormasPagamento(T), doisTerminais.listarFormasPagamento(T)]);
    const [{ n, nomes }] = await q(`select count(*)::int as n, count(distinct nome)::int as nomes from forma_pagamento where tenant_id = $1`, [T]);
    expect({ n, nomes }).toEqual({ n: 7, nomes: 7 });
    expect((a as any[]).length).toBe(7);
    expect((b as any[]).length).toBe(7);
    // Uma terceira leitura não semeia de novo.
    expect(((await financeiro.listarFormasPagamento(T)) as any[]).length).toBe(7);
  });

  it('o resumo lê as contas e o saldo do caixa no mesmo instante — a conta paga no meio não é contada duas vezes', async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    const [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
    await q(`insert into lancamento_caixa (tenant_id, tipo, valor, categoria, forma, data) values ($1, 'entrada', 100, 'venda', 'dinheiro', $2)`, [T, hojeISO()]);
    const conta: any = await financeiro.criar(T, ator, 'presidente', { tipo: 'pagar', descricao: 'Conta resumo', valor: 100, vencimento: hojeISO() } as any);
    // Antes de pagar: R$ 100 a pagar e R$ 100 no caixa.
    expect(await financeiro.resumo(T)).toMatchObject({ aPagar: 100, saldoCaixa: 100 });
    let pagou = false;
    const aposPrimeiraLeitura = async () => {
      if (pagou) return;
      pagou = true;
      await financeiro.pagar(T, ator, 'presidente', conta.id, {} as any);
    };
    const envolver = (alvo: any): any =>
      new Proxy(alvo, {
        get(o: any, p: string | symbol) {
          if (p === 'execute')
            return async (...a: any[]) => {
              const r = await o.execute(...a);
              await aposPrimeiraLeitura();
              return r;
            };
          if (p === 'transaction') return (fn: any, cfg?: any) => o.transaction((tx: any) => fn(envolver(tx)), cfg);
          const v = o[p];
          return typeof v === 'function' ? v.bind(o) : v;
        },
      });
    const comPagamentoNoMeio = new FinanceiroService(envolver(db), auditoria, {} as any);
    const r: any = await comPagamentoNoMeio.resumo(T);
    // Um instante só: ou antes do pagamento (100 a pagar, 100 no caixa) ou depois (0 e 0) — nunca 100 a pagar com o caixa
    // já em zero (o mesmo dinheiro contado como devido e como saído).
    expect([r.aPagar, r.saldoCaixa]).toEqual([100, 100]);
    expect(pagou).toBe(true);
    expect(await financeiro.resumo(T)).toMatchObject({ aPagar: 0, saldoCaixa: 0 });
  });
});
