import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 7 (30/11/2026) — FIN-R5-05 (parcial), contra Postgres (TEST_PG_URL): a conta paga pela
// versão anterior com a baixa de data FUTURA. DESFAZER essa baixa gravava o inverso no dia de HOJE: o caixa de hoje subia o que
// nunca saiu e o "a pagar" contava o título reaberto E a baixa futura (dois R$ 100 até o dia dela). A baixa ainda sem efeito,
// desfeita, nunca valeu: o par sai do saldo, do fluxo e da DRE; o estorno de valor já liquidado segue com a data real.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r7-contas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('auditoria do Financeiro, rodada 7 — desfazer a baixa com data futura (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const financeiro = new FinanceiroService(db, new AuditoriaService(db), {} as any);
  const empresas: string[] = [];
  let ator: string;
  const hoje = hojeISO();
  /** O primeiro dia do mês que vem: a baixa futura que vira o mês. */
  const proximoMes = (() => {
    const [a, m] = hoje.split('-').map(Number);
    return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
  })();
  const fimDoMes = (dia: string) => {
    const [a, m] = dia.split('-').map(Number);
    return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  };
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r7 contas')`, [id]);
    empresas.push(id);
    return id;
  };
  const nova = async (T: string, o: Record<string, unknown> = {}) =>
    ((await financeiro.criar(T, ator, 'presidente', { tipo: 'pagar', descricao: 'Conta R7', valor: 100, vencimento: hoje, recorrencia: 'nenhuma', ...o } as any, null)) as any)
      .id as string;
  /** A baixa como a versão anterior gravava: com a data escolhida (até futura). */
  const baixaAntiga = async (T: string, titulo: string, tipo: 'entrada' | 'saida', valor: number, data: string) =>
    (await q(`insert into lancamento_caixa (tenant_id, titulo_id, tipo, valor, data, categoria, forma) values ($1, $2, $3, $4, $5, 'conta', 'pix') returning id::text as id`, [T, titulo, tipo, valor, data]))[0]
      .id as string;
  const inversos = (titulo: string) =>
    q(`select tipo, valor::float8 as valor, data::text as data, estorno_de::text as "estornoDe" from lancamento_caixa where titulo_id = $1 and estorno_de is not null order by created_at`, [titulo]);

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('a pagar: desfazer a baixa de R$ 100 marcada para daqui a 7 dias não mexe no caixa de hoje e deixa só os R$ 100 do título (com o reenvio)', async () => {
    const T = await novaEmpresa();
    const em7 = somarDias(hoje, 7);
    const id = await nova(T);
    const baixa = await baixaAntiga(T, id, 'saida', 100, em7);
    await q(`update titulo_financeiro set status = 'pago' where id = $1`, [id]);
    // Antes: a obrigação aparece uma vez (a baixa futura ainda não saiu do caixa).
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 100, aReceber: 0, saldoCaixa: 0 });

    const chave = randomUUID();
    expect(await financeiro.estornar(T, ator, 'presidente', id, null, { chave })).toMatchObject({ quitado: false, lancamentoDesfeito: baixa });
    // O inverso vale no dia da baixa que ele desfaz — o par nunca teve efeito.
    expect(await inversos(id)).toEqual([{ tipo: 'entrada', valor: 100, data: em7, estornoDe: baixa }]);
    expect((await q(`select status from titulo_financeiro where id = $1`, [id]))[0].status).toBe('aberto');
    // R$ 0 de variação hoje e só o título a pagar (antes: caixa +R$ 100 e R$ 200 a pagar).
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 100, aReceber: 0, saldoCaixa: 0 });
    const f: any = await financeiro.fluxoCaixa(T, 30);
    expect(f.saldoAtual).toBe(0);
    expect([f.totalAPagar, f.totalAReceber]).toEqual([100, 0]);
    expect(f.projecao).toEqual([expect.objectContaining({ data: hoje, aPagar: 100, aReceber: 0, saldoProjetado: -100 })]);
    // A DRE de hoje até o dia da baixa: nada (o par está fora).
    const dre: any = await financeiro.dreCaixa(T, hoje, em7);
    expect([dre.receitas, dre.totalDespesas, dre.resultado]).toEqual([0, 0, 0]);

    // O reenvio do mesmo estorno não lança outro.
    expect(await financeiro.estornar(T, ator, 'presidente', id, null, { chave })).toMatchObject({ repetido: true });
    expect(await inversos(id)).toHaveLength(1);
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 100, aReceber: 0, saldoCaixa: 0 });
  });

  it('a receber, baixa PARCIAL no mês que vem: desfeita, o "a receber" volta aos R$ 100 do título — nada no caixa de hoje nem na virada do mês', async () => {
    const T = await novaEmpresa();
    const id = await nova(T, { tipo: 'receber' });
    const baixa = await baixaAntiga(T, id, 'entrada', 40, proximoMes);
    // Parcial: a conta segue aberta; o "a receber" conta os R$ 60 de saldo e os R$ 40 que chegam no mês que vem.
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 0, aReceber: 100, saldoCaixa: 0 });

    expect(await financeiro.estornar(T, ator, 'presidente', id, null, { chave: randomUUID() })).toMatchObject({ quitado: false, saldoRestante: 100, lancamentoDesfeito: baixa });
    expect(await inversos(id)).toEqual([{ tipo: 'saida', valor: 40, data: proximoMes, estornoDe: baixa }]);
    // Antes: R$ 140 a receber e −R$ 40 no caixa de hoje.
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 0, aReceber: 100, saldoCaixa: 0 });
    const f: any = await financeiro.fluxoCaixa(T, 60);
    expect(f.saldoAtual).toBe(0);
    expect([f.totalAPagar, f.totalAReceber]).toEqual([0, 100]);
    expect(f.projecao).toEqual([expect.objectContaining({ data: hoje, aReceber: 100, aPagar: 0, saldoProjetado: 100 })]);
    // A DRE deste mês e a do mês que vem: o par fora das duas.
    for (const [de, ate] of [[hoje, fimDoMes(hoje)], [proximoMes, fimDoMes(proximoMes)]]) {
      const dre: any = await financeiro.dreCaixa(T, de, ate);
      expect([dre.receitas, dre.totalDespesas, dre.resultado]).toEqual([0, 0, 0]);
    }
  });

  it('o inverso que a versão anterior gravou HOJE para uma baixa futura também fica fora do saldo e do "a pagar" em dobro', async () => {
    const T = await novaEmpresa();
    const em7 = somarDias(hoje, 7);
    const id = await nova(T);
    const baixa = await baixaAntiga(T, id, 'saida', 100, em7);
    // Como a versão anterior desfazia: o inverso com a data de hoje e a conta reaberta.
    await q(`insert into lancamento_caixa (tenant_id, titulo_id, tipo, valor, data, categoria, forma, estorno_de) values ($1, $2, 'entrada', 100, $3, 'conta', 'pix', $4)`, [T, id, hoje, baixa]);
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 100, aReceber: 0, saldoCaixa: 0 });
    const f: any = await financeiro.fluxoCaixa(T, 30);
    expect(f.saldoAtual).toBe(0);
    expect([f.totalAPagar, f.totalAReceber]).toEqual([100, 0]);
  });

  it('o estorno de valor JÁ liquidado (hoje ou antes) continua com a data de hoje', async () => {
    const T = await novaEmpresa();
    // A baixa de hoje pela tela.
    const id = await nova(T);
    await financeiro.pagar(T, ator, 'presidente', id, { forma: 'pix' } as any);
    expect((await financeiro.resumo(T)).saldoCaixa).toBe(-100);
    await financeiro.estornar(T, ator, 'presidente', id);
    expect((await inversos(id)).map((l: any) => l.data)).toEqual([hoje]);
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 100, aReceber: 0, saldoCaixa: 0 });
    // A baixa de 3 dias atrás: o inverso é de hoje (o dinheiro voltou hoje), não do dia da baixa.
    const id2 = await nova(T, { tipo: 'receber', valor: 50 });
    await baixaAntiga(T, id2, 'entrada', 50, somarDias(hoje, -3));
    await q(`update titulo_financeiro set status = 'pago' where id = $1`, [id2]);
    await financeiro.estornar(T, ator, 'presidente', id2);
    expect((await inversos(id2)).map((l: any) => l.data)).toEqual([hoje]);
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 100, aReceber: 50, saldoCaixa: 0 });
  });
});
