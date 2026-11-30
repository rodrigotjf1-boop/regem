import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 6 (30/11/2026) — contas, recorrência e DRE, contra Postgres (TEST_PG_URL):
// FIN-R5-05 (parcial) a baixa com data futura gravada pela versão anterior punha o dinheiro no saldo de hoje; FIN-R4-05
// (parcial) desligar, religar e EXCLUIR a filha à mão — pagar a mãe a ressuscitava; FIN-R2-05 (parcial) a baixa parcial
// reenviada com a mesma chave pedindo a quitação voltava "repetido"; FIN-R6-08 a gorjeta da DRE somada em frações (a rede não
// batia com a soma das lojas).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r6-contas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('auditoria do Financeiro, rodada 6 — contas, recorrência e DRE (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  // A auditoria DE VERDADE: a recorrência decide pela trilha (o "Não repete" e a exclusão da pessoa).
  const financeiro = new FinanceiroService(db, new AuditoriaService(db), {} as any);
  const empresas: string[] = [];
  let ator: string;
  const hoje = hojeISO();
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r6 contas')`, [id]);
    empresas.push(id);
    return id;
  };
  const conta = (o: Record<string, unknown> = {}) =>
    ({ tipo: 'pagar', descricao: 'Conta R6', valor: 100, vencimento: hoje, recorrencia: 'nenhuma', ...o }) as any;
  const nova = async (T: string, o: Record<string, unknown> = {}, atual: string | null = null) =>
    ((await financeiro.criar(T, ator, 'presidente', conta(o), atual)) as any).id as string;
  const loja = async (T: string, nome: string) =>
    (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id::text as id`, [T, nome]))[0].id as string;

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'comanda', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R5-05 (parcial): a baixa com data futura da versão anterior fica fora do saldo de hoje e entra no dia dela', async () => {
    const T = await novaEmpresa();
    const em28 = somarDias(hoje, 28);
    const receber = await nova(T, { tipo: 'receber', valor: 120, vencimento: em28 });
    const pagar = await nova(T, { tipo: 'pagar', valor: 50, vencimento: em28 });
    // Como a versão anterior deixava: o Pix com data de daqui a 28 dias e as contas quitadas na hora.
    for (const [titulo, tipo, valor] of [[receber, 'entrada', 120], [pagar, 'saida', 50]] as const) {
      await q(`insert into lancamento_caixa (tenant_id, titulo_id, tipo, valor, data, categoria, forma) values ($1, $2, $3, $4, $5, 'conta', 'pix')`, [T, titulo, tipo, valor, em28]);
      await q(`update titulo_financeiro set status = 'pago' where id = $1`, [titulo]);
    }
    // Uma entrada de hoje (o controle): essa conta no saldo.
    await q(`insert into lancamento_caixa (tenant_id, tipo, valor, data, categoria, forma) values ($1, 'entrada', 30, $2, 'venda', 'dinheiro')`, [T, hoje]);
    expect(await financeiro.resumo(T)).toEqual({ aPagar: 50, aReceber: 120, saldoCaixa: 30 });
    const f: any = await financeiro.fluxoCaixa(T, 30);
    expect(f.saldoAtual).toBe(30);
    expect(f.projecao).toEqual([expect.objectContaining({ data: em28, aReceber: 120, aPagar: 50, saldoProjetado: 100 })]);
  });

  it('FIN-R4-05 (parcial): desligar, religar e EXCLUIR a filha à mão — pagar a mãe não a ressuscita', async () => {
    const T = await novaEmpresa();
    const mae = await nova(T, { recorrencia: 'semanal', vencimento: somarDias(hoje, 1) });
    await financeiro.pagar(T, ator, 'presidente', mae, {} as any);
    await financeiro.estornar(T, ator, 'presidente', mae);
    const [{ id: filha }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and id <> $2`, [T, mae]);
    await financeiro.atualizar(T, ator, 'presidente', mae, conta({ recorrencia: 'nenhuma', vencimento: somarDias(hoje, 1) }));
    const r: any = await financeiro.atualizar(T, ator, 'presidente', mae, conta({ recorrencia: 'semanal', vencimento: somarDias(hoje, 1) }));
    expect(r.proximaReaberta?.id).toBe(filha);
    // A pessoa exclui a filha (ela não vale mais).
    await financeiro.cancelar(T, ator, 'presidente', filha);
    const p: any = await financeiro.pagar(T, ator, 'presidente', mae, {} as any);
    expect(p.proximoVencimento).toBeNull();
    expect((await q(`select status from titulo_financeiro where id = $1`, [filha]))[0].status).toBe('cancelado');
    expect(((await financeiro.fluxoCaixa(T, 30)) as any).totalAPagar).toBe(0);
  });

  it('FIN-R2-05 (parcial): a chave da baixa PARCIAL reenviada pedindo a quitação (sem valor) dá conflito — não "repetido"', async () => {
    const T = await novaEmpresa();
    const id = await nova(T);
    const chave = randomUUID();
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave } as any);
    const e: any = await financeiro.pagar(T, ator, 'presidente', id, { forma: 'pix', chave } as any).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'BAIXA_JA_REGISTRADA', details: { valor: 40, parcial: true } });
    expect(await q(`select count(*)::int as n from lancamento_caixa where titulo_id = $1`, [id])).toEqual([{ n: 1 }]);
    // A mesma intenção (R$ 40) repetida segue "repetido"; a quitação com outra chave quita.
    expect(await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave } as any)).toMatchObject({ repetido: true });
    const q2 = randomUUID();
    expect(await financeiro.pagar(T, ator, 'presidente', id, { forma: 'pix', chave: q2 } as any)).toMatchObject({ quitado: true });
    // E a chave que QUITOU, repetida sem valor, continua "repetido".
    expect(await financeiro.pagar(T, ator, 'presidente', id, { forma: 'pix', chave: q2 } as any)).toMatchObject({ quitado: true, repetido: true });
  });

  it('FIN-R6-08: a gorjeta da DRE em centavos por comanda — cada loja e a rede somam os mesmos centavos (com um estorno junto)', async () => {
    const T = await novaEmpresa();
    const u1 = await loja(T, 'Loja 1');
    const u2 = await loja(T, 'Loja 2');
    const comanda = async (u: string, total: number) =>
      (await q(`insert into comanda (tenant_id, unidade_id, status, total, taxa_servico_pct, forma) values ($1, $2, 'fechada', $3, 10, 'dinheiro') returning id::text as id`, [T, u, total]))[0].id as string;
    const entrada = async (u: string, c: string, valor: number) =>
      (await q(`insert into lancamento_caixa (tenant_id, unidade_id, comanda_id, tipo, valor, data, categoria, forma) values ($1, $2, $3, 'entrada', $4, $5, 'venda', 'dinheiro') returning id::text as id`, [T, u, c, valor, hoje]))[0].id as string;
    // R$ 11 (R$ 10 + R$ 1 de serviço) em cada loja; o garçom entregou R$ 10,50 em cada (o acerto fechou com R$ 0,50 de diferença).
    await entrada(u1, await comanda(u1, 11), 10.5);
    await entrada(u2, await comanda(u2, 11), 10.5);
    // O cancelamento no mesmo dia, na loja 1: a venda de R$ 11 entrou e foi estornada — fica fora das duas visões.
    const cancelada = await comanda(u1, 11);
    const ent = await entrada(u1, cancelada, 11);
    await q(`insert into lancamento_caixa (tenant_id, unidade_id, comanda_id, tipo, valor, data, categoria, forma, estorno_de) values ($1, $2, $3, 'saida', 11, $4, 'venda', 'dinheiro', $5)`, [T, u1, cancelada, hoje, ent]);
    const l1: any = await financeiro.dreCaixa(T, hoje, hoje, u1);
    const l2: any = await financeiro.dreCaixa(T, hoje, hoje, u2);
    const rede: any = await financeiro.dreCaixa(T, hoje, hoje, null);
    expect([l1.receitas, l1.gorjeta, l2.receitas, l2.gorjeta]).toEqual([9.55, 0.95, 9.55, 0.95]);
    expect([rede.receitas, rede.gorjeta]).toEqual([19.1, 1.9]);
    expect(Math.round((l1.gorjeta + l2.gorjeta) * 100)).toBe(Math.round(rede.gorjeta * 100));
  });
});
