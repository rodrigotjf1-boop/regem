import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 2 (29/11/2026) — contas a pagar/receber e projeção, contra Postgres (TEST_PG_URL):
// FIN-R2-04 editar valor/tipo da conta com baixa parcial distorcia o saldo; FIN-R2-05 a baixa reenviada virava duas
// saídas; FIN-R2-06 o estorno reenviado desfazia outra baixa; FIN-R2-21 excluir escondia o saldo e travava o estorno;
// FIN-R2-22 a projeção não mostrava as próximas ocorrências da recorrente; FIN-R2-23 a próxima mensal dependia do fuso;
// FIN-R2-24 a conta paga entre as duas leituras da projeção criava saldo "sobrando".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r2-contas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('auditoria do Financeiro, rodada 2 — contas e projeção (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const financeiro = new FinanceiroService(db, auditoria, {} as any);
  const empresas: string[] = [];
  let ator: string;
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r2 contas')`, [id]);
    empresas.push(id);
    return id;
  };
  const novaConta = async (T: string, o: { valor?: number; recorrencia?: string; vencimento?: string; tipo?: string } = {}) =>
    ((await financeiro.criar(T, ator, 'presidente', {
      tipo: o.tipo ?? 'pagar',
      descricao: 'Conta R2',
      valor: o.valor ?? 100,
      vencimento: o.vencimento ?? '2026-12-10',
      recorrencia: o.recorrencia,
    } as any)) as any).id as string;
  const baixas = (titulo: string) =>
    q(`select tipo, valor::numeric::float8 as valor, forma from lancamento_caixa where titulo_id = $1 order by created_at, valor`, [titulo]);
  const situacao = async (titulo: string) => (await q(`select status, valor::numeric::float8 as valor from titulo_financeiro where id = $1`, [titulo]))[0];
  const editar = (T: string, id: string, mudar: Record<string, unknown>) =>
    financeiro.atualizar(T, ator, 'presidente', id, { tipo: 'pagar', descricao: 'Conta R2', valor: 100, vencimento: '2026-12-10', ...mudar } as any);

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const T of empresas) {
      for (const t of ['lancamento_caixa', 'titulo_financeiro', 'colaborador', 'funcao']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    }
    await pool.end();
  });

  it('FIN-R2-04: com R$ 40 pagos, o valor não desce abaixo de 40 nem o tipo muda; igual ao pago, a conta fecha e a recorrente segue', async () => {
    const T = empresas[0];
    const id = await novaConta(T, { recorrencia: 'mensal' });
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix' } as any);
    await expect(editar(T, id, { valor: 30 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(editar(T, id, { tipo: 'receber' })).rejects.toBeInstanceOf(BadRequestException);
    expect(await situacao(id)).toEqual({ status: 'aberto', valor: 100 });
    const r: any = await financeiro.resumo(T);
    expect(r.aPagar).toBe(60);
    expect(r.aReceber).toBe(0);
    // Valor maior ou igual ao pago: aceita. Igual = quitada pela edição (e a próxima recorrente nasce, uma só).
    await editar(T, id, { valor: 120, recorrencia: 'mensal' });
    expect((await financeiro.resumo(T)).aPagar).toBe(80);
    await editar(T, id, { valor: 40, recorrencia: 'mensal' });
    expect(await situacao(id)).toEqual({ status: 'pago', valor: 40 });
    expect(await q(`select vencimento::text as v, status from titulo_financeiro where tenant_id = $1 and id <> $2`, [T, id])).toEqual([{ v: '2027-01-10', status: 'aberto' }]);
    // Sem baixa, o tipo pode mudar como sempre.
    const livre = await novaConta(T);
    await editar(T, livre, { tipo: 'receber' });
    expect((await q(`select tipo from titulo_financeiro where id = $1`, [livre]))[0].tipo).toBe('receber');
  });

  it('FIN-R2-05: a MESMA baixa de R$ 40 reenviada (mesma chave) sai uma vez; outra parcela de R$ 40 (outra chave) sai', async () => {
    const T = empresas[0];
    const id = await novaConta(T);
    const chave = randomUUID();
    const r1: any = await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave } as any);
    const r2: any = await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave } as any);
    expect(r1).toMatchObject({ quitado: false, saldoRestante: 60 });
    expect(r2).toMatchObject({ quitado: false, saldoRestante: 60, repetido: true });
    expect(await baixas(id)).toEqual([{ tipo: 'saida', valor: 40, forma: 'pix' }]);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave: randomUUID() } as any);
    expect((await baixas(id)).length).toBe(2);
    // A repetição da baixa que QUITOU devolve "quitado", não "não está aberto".
    const quita = randomUUID();
    await financeiro.pagar(T, ator, 'presidente', id, { chave: quita } as any);
    const r4: any = await financeiro.pagar(T, ator, 'presidente', id, { chave: quita } as any);
    expect(r4).toMatchObject({ quitado: true, saldoRestante: 0, repetido: true });
    expect((await baixas(id)).map((b) => b.valor).sort((a, b) => a - b)).toEqual([20, 40, 40]);
  });

  it('FIN-R2-06: o estorno reenviado (mesma chave) não desfaz a baixa anterior de outra forma — o saldo fica em R$ 70', async () => {
    const T = empresas[0];
    const id = await novaConta(T);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 30, forma: 'pix', chave: randomUUID() } as any);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 25, forma: 'dinheiro', chave: randomUUID() } as any);
    const chave = randomUUID();
    await financeiro.estornar(T, ator, 'presidente', id, null, { chave });
    const r2: any = await financeiro.estornar(T, ator, 'presidente', id, null, { chave }); // a resposta do primeiro se perdeu
    expect(r2).toMatchObject({ ok: true, repetido: true });
    const inversos = await q(`select valor::numeric::float8 as valor, forma from lancamento_caixa where titulo_id = $1 and estorno_de is not null`, [id]);
    expect(inversos).toEqual([{ valor: 25, forma: 'dinheiro' }]);
    expect(Number((await financeiro.listar(T)).find((x: any) => x.id === id)?.saldo)).toBe(70);
    // Pela baixa escolhida: a de R$ 25 já foi estornada — nada se lança de novo.
    const [{ id: baixa25 }] = await q(`select id::text as id from lancamento_caixa where titulo_id = $1 and estorno_de is null and valor = 25`, [id]);
    expect(await financeiro.estornar(T, ator, 'presidente', id, null, { lancamentoId: baixa25 })).toMatchObject({ repetido: true });
    // E a de R$ 30 em Pix, escolhida, é a que se estorna (com a forma dela).
    const [{ id: baixa30 }] = await q(`select id::text as id from lancamento_caixa where titulo_id = $1 and estorno_de is null and valor = 30`, [id]);
    await financeiro.estornar(T, ator, 'presidente', id, null, { lancamentoId: baixa30, chave: randomUUID() });
    expect(Number((await financeiro.listar(T)).find((x: any) => x.id === id)?.saldo)).toBe(100);
  });

  it('FIN-R2-21: a conta com baixa parcial não se exclui (estorne antes); estornada, exclui', async () => {
    const T = empresas[0];
    const id = await novaConta(T);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix' } as any);
    await expect(financeiro.cancelar(T, ator, 'presidente', id)).rejects.toBeInstanceOf(BadRequestException);
    expect((await situacao(id)).status).toBe('aberto');
    await financeiro.estornar(T, ator, 'presidente', id);
    await financeiro.cancelar(T, ator, 'presidente', id);
    expect((await situacao(id)).status).toBe('cancelado');
  });

  it('FIN-R2-22: a semanal em aberto projeta as próximas ocorrências da janela, uma vez cada — R$ 500 em 30 dias', async () => {
    const T = await novaEmpresa();
    const hoje = hojeISO();
    const id = await novaConta(T, { recorrencia: 'semanal', vencimento: somarDias(hoje, 1) });
    const f1: any = await financeiro.fluxoCaixa(T, 30);
    expect(f1.totalAPagar).toBe(500);
    expect(f1.projecao.map((p: any) => p.data)).toEqual([1, 8, 15, 22, 29].map((d) => somarDias(hoje, d)));
    // Pagar e estornar: a próxima (dia +8) já existe em aberto — ela conta por si, e a série não conta duas vezes.
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    expect(await q(`select count(*)::int as n from titulo_financeiro where tenant_id = $1 and status = 'aberto'`, [T])).toEqual([{ n: 2 }]);
    expect(((await financeiro.fluxoCaixa(T, 30)) as any).totalAPagar).toBe(500);
    // A conta sem recorrência (controle): só ela.
    const T2 = await novaEmpresa();
    await novaConta(T2, { vencimento: somarDias(hoje, 1) });
    expect(((await financeiro.fluxoCaixa(T2, 30)) as any).totalAPagar).toBe(100);
  });

  it('FIN-R2-23: a próxima da mensal de 31/01 é 28/02 (último dia do mês), pelo serviço', async () => {
    const T = empresas[0];
    const id = await novaConta(T, { recorrencia: 'mensal', vencimento: '2027-01-31' });
    const r: any = await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    expect(r.proximoVencimento).toBe('2027-02-28');
  });

  it('FIN-R2-24: a conta paga entre a leitura do caixa e a das contas não cria saldo "sobrando" — a projeção é de um instante só', async () => {
    const T = await novaEmpresa();
    const hoje = hojeISO();
    await q(`insert into lancamento_caixa (tenant_id, tipo, valor, categoria, forma, data) values ($1, 'entrada', 100, 'venda', 'dinheiro', $2)`, [T, hoje]);
    const id = await novaConta(T, { vencimento: hoje });
    // O gancho: logo depois da PRIMEIRA leitura da projeção, a conta é paga numa outra conexão (commit de verdade).
    let pagou = false;
    const aposPrimeiraLeitura = async () => {
      if (pagou) return;
      pagou = true;
      await financeiro.pagar(T, ator, 'presidente', id, {} as any);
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
    const f: any = await comPagamentoNoMeio.fluxoCaixa(T, 30);
    expect(pagou).toBe(true);
    // O instante da primeira leitura: R$ 100 no caixa e a conta de R$ 100 em aberto → R$ 0 no fim (antes: R$ 100).
    expect(f.saldoFinal).toBe(0);
    // A leitura seguinte já vê o pagamento: caixa R$ 0, nada a pagar.
    const depois: any = await financeiro.fluxoCaixa(T, 30);
    expect(depois).toMatchObject({ saldoAtual: 0, totalAPagar: 0, saldoFinal: 0 });
  });
});
