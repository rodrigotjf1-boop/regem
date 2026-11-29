import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 3 (29/11/2026) — formas de pagamento, contra Postgres (TEST_PG_URL):
// FIN-R3-15 dois cliques em "Salvar" (ou o reenvio depois de a resposta se perder) criavam duas formas iguais;
// FIN-R3-11 salvar só a observação numa aba trazia de volta a taxa extra antiga que outra aba tinha mudado.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r3-formas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('auditoria do Financeiro, rodada 3 — formas de pagamento (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const financeiro = new FinanceiroService(db, { registrar: async () => undefined } as any, {} as any);
  const empresas: string[] = [];
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r3 formas')`, [id]);
    empresas.push(id);
    return id;
  };
  const codigo = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'sem erro';
    } catch (e: any) {
      return e instanceof ConflictException ? (e.getResponse() as any)?.code ?? 'conflito' : String(e?.message ?? e);
    }
  };
  afterAll(async () => {
    await q(`delete from forma_pagamento where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R3-15: a mesma chave (dois cliques, ou o reenvio) cria UMA forma; outra chave ou sem chave, outra', async () => {
    const T = await novaEmpresa();
    const chave = randomUUID();
    const [a, b]: any[] = await Promise.all([
      financeiro.criarFormaPagamento(T, { nome: 'Vale Ame', tipo: 'vr', chave }),
      financeiro.criarFormaPagamento(T, { nome: 'Vale Ame', tipo: 'vr', chave }),
    ]);
    expect(b.id).toBe(a.id);
    expect(await q(`select count(*)::int as n from forma_pagamento where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
    await financeiro.criarFormaPagamento(T, { nome: 'Vale Ame 2', tipo: 'vr', chave: randomUUID() });
    await financeiro.criarFormaPagamento(T, { nome: 'Vale Ame 3', tipo: 'vr' });
    expect(await q(`select count(*)::int as n from forma_pagamento where tenant_id = $1`, [T])).toEqual([{ n: 3 }]);
  });

  it('FIN-R3-11: a edição com a versão lida antes de outra aba salvar é recusada — a taxa nova não volta a ser a antiga', async () => {
    const T = await novaEmpresa();
    const f: any = await financeiro.criarFormaPagamento(T, { nome: 'Crédito', tipo: 'credito', taxaExtra: 2 });
    const [lida]: any[] = (await financeiro.listarFormasPagamento(T)).filter((x: any) => x.id === f.id);
    expect(typeof lida.versao).toBe('string');
    // A aba B muda a taxa para R$ 3,50 (com a versão que leu)...
    const b: any = await financeiro.atualizarFormaPagamento(T, f.id, { taxaExtra: 3.5, versao: lida.versao });
    expect(b.versao).not.toBe(lida.versao);
    // ...e a aba A, aberta antes, salva a observação com a versão velha: recusada, nada muda.
    expect(await codigo(financeiro.atualizarFormaPagamento(T, f.id, { obs: 'só no balcão', taxaExtra: 2, versao: lida.versao }))).toBe('FORMA_MUDOU');
    expect(await q(`select taxa_extra::text as t, obs from forma_pagamento where id = $1`, [f.id])).toEqual([{ t: '3.50', obs: null }]);
    // Com a versão de agora (a tela relida), passa — e manda só a observação: a taxa fica a de B.
    const [agora]: any[] = (await financeiro.listarFormasPagamento(T)).filter((x: any) => x.id === f.id);
    await financeiro.atualizarFormaPagamento(T, f.id, { obs: 'só no balcão', versao: agora.versao });
    expect(await q(`select taxa_extra::text as t, obs from forma_pagamento where id = $1`, [f.id])).toEqual([{ t: '3.50', obs: 'só no balcão' }]);
    // Sem versão e PARCIAL (outro chamador), como antes.
    await financeiro.atualizarFormaPagamento(T, f.id, { obs: 'livre' });
    expect((await q(`select obs from forma_pagamento where id = $1`, [f.id]))[0].obs).toBe('livre');
  });

  it('FIN-R3-11 (parcial da rodada 4): o formulário COMPLETO sem versão (tela de antes da atualização) pede para reler — a taxa não volta', async () => {
    const T = await novaEmpresa();
    const f: any = await financeiro.criarFormaPagamento(T, { nome: 'Crédito', tipo: 'credito', taxaExtra: 2.5 });
    await financeiro.atualizarFormaPagamento(T, f.id, { taxaExtra: 3.75 });
    // A tela antiga manda a forma inteira como a leu (taxa R$ 2,50) com a nota nova, sem versão.
    const antiga = { id: f.id, nome: 'Crédito', tipo: 'credito', ativo: true, cardapio: false, tiposPedido: ['delivery', 'retirada', 'balcao'], taxaExtra: 2.5, obs: 'nota da aba antiga', bandeiras: [] };
    expect(await codigo(financeiro.atualizarFormaPagamento(T, f.id, antiga))).toBe('FORMA_RELER');
    expect(await q(`select taxa_extra::text as t, obs from forma_pagamento where id = $1`, [f.id])).toEqual([{ t: '3.75', obs: null }]);
  });

  it('FIN-R3-15 (parcial da rodada 4): a mesma chave com a taxa trocada (R$ 2,50 → R$ 7,50) não é "repetido": diz o que ficou gravado', async () => {
    const T = await novaEmpresa();
    const chave = randomUUID();
    const a: any = await financeiro.criarFormaPagamento(T, { nome: 'Vale X', tipo: 'vr', taxaExtra: 2.5, chave });
    const e: any = await financeiro.criarFormaPagamento(T, { nome: 'Vale X', tipo: 'vr', taxaExtra: 7.5, chave }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictException);
    const corpo = e.getResponse();
    expect(corpo.code).toBe('FORMA_JA_CRIADA');
    expect(corpo.details.forma).toMatchObject({ id: a.id, taxaExtra: '2.50' });
    expect(typeof corpo.details.forma.versao).toBe('string');
    expect(corpo.details.diferentes).toEqual(['taxaExtra']);
    expect(await q(`select count(*)::int as n, max(taxa_extra)::text as t from forma_pagamento where tenant_id = $1`, [T])).toEqual([{ n: 1, t: '2.50' }]);
    // O reenvio IGUAL continua "repetido" com sucesso.
    expect(await financeiro.criarFormaPagamento(T, { nome: 'Vale X', tipo: 'vr', taxaExtra: 2.5, chave })).toMatchObject({ id: a.id, repetido: true });
  });
});
