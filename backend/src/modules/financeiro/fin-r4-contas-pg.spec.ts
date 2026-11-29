import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 4 (29/11/2026) — contas e DRE, contra Postgres (TEST_PG_URL):
// FIN-R4-02 estornar uma baixa anterior de uma quitação com juros reabria a conta com saldo negativo, e o negativo zerava outra
// conta no resumo e no fluxo; FIN-R4-05 religar a recorrência anunciava a próxima e deixava a série sem parcela aberta;
// FIN-R4-11 totalDespesas = 0.30000000000000004; parciais da rodada 3: FIN-R3-06 (a chave confere fornecedor, categoria, foto
// e loja) e FIN-R3-07 (mover a próxima livre leva as próximas livres dela).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r4-contas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('auditoria do Financeiro, rodada 4 — contas e DRE (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditadas: any[] = [];
  const financeiro = new FinanceiroService(db, { registrar: async (e: any) => void auditadas.push(e) } as any, {} as any);
  const empresas: string[] = [];
  let ator: string;
  const hoje = hojeISO();
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r4 contas')`, [id]);
    empresas.push(id);
    return id;
  };
  const conta = (o: Record<string, unknown> = {}) =>
    ({ tipo: 'pagar', descricao: 'Conta R4', valor: 100, vencimento: hoje, recorrencia: 'nenhuma', ...o }) as any;
  const nova = async (T: string, o: Record<string, unknown> = {}) => ((await financeiro.criar(T, ator, 'presidente', conta(o))) as any).id as string;
  const baixa = async (titulo: string, valor: number) =>
    (await q(`select id::text as id from lancamento_caixa where titulo_id = $1 and estorno_de is null and valor = $2`, [titulo, valor]))[0].id as string;
  const situacao = async (titulo: string) => (await q(`select status from titulo_financeiro where id = $1`, [titulo]))[0].status;
  const abertas = (T: string) =>
    q(`select vencimento::text as v, status, origem from titulo_financeiro where tenant_id = $1 and status = 'aberto' order by vencimento`, [T]);

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'fornecedor', 'colaborador', 'funcao'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  // Uma conta de R$ 100 paga com R$ 20 e depois `segunda` (R$ 110 = com juros; R$ 80 = sem juros), e outra conta de R$ 10 aberta.
  const cenario = async (segunda: number) => {
    const T = await novaEmpresa();
    const id = await nova(T);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 20, forma: 'pix', chave: randomUUID() } as any);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: segunda, forma: 'dinheiro', chave: randomUUID() } as any);
    await nova(T, { valor: 10, descricao: 'Outra conta' });
    return { T, id };
  };
  const aPagar = async (T: string) => [((await financeiro.resumo(T)) as any).aPagar, ((await financeiro.fluxoCaixa(T, 30)) as any).totalAPagar];

  it('FIN-R4-02: com juros, estornar a baixa ANTERIOR (R$ 20) mantém a conta quitada — a outra conta de R$ 10 continua devida', async () => {
    const { T, id } = await cenario(110);
    const r: any = await financeiro.estornar(T, ator, 'presidente', id, null, { lancamentoId: await baixa(id, 20), chave: randomUUID() });
    expect(r).toMatchObject({ ok: true, quitado: true, saldoRestante: 0 });
    expect(await situacao(id)).toBe('pago');
    expect(await aPagar(T)).toEqual([10, 10]);
  });

  it('FIN-R4-02: com juros, estornar a ÚLTIMA (R$ 110) reabre com R$ 80; sem juros, a anterior reabre R$ 20 e a última R$ 80', async () => {
    const a = await cenario(110);
    await financeiro.estornar(a.T, ator, 'presidente', a.id, null, { lancamentoId: await baixa(a.id, 110), chave: randomUUID() });
    expect(await situacao(a.id)).toBe('aberto');
    expect(await aPagar(a.T)).toEqual([90, 90]);
    const b = await cenario(80);
    await financeiro.estornar(b.T, ator, 'presidente', b.id, null, { lancamentoId: await baixa(b.id, 20), chave: randomUUID() });
    expect(await aPagar(b.T)).toEqual([30, 30]);
    const c = await cenario(80);
    await financeiro.estornar(c.T, ator, 'presidente', c.id, null, { chave: randomUUID() }); // sem escolher: a última
    expect(await aPagar(c.T)).toEqual([90, 90]);
  });

  it('FIN-R4-02: o saldo NEGATIVO de uma conta aberta (paga a mais) nunca abate o total devido das outras', async () => {
    const T = await novaEmpresa();
    const id = await nova(T);
    await nova(T, { valor: 10, descricao: 'Outra conta' });
    // Uma conta em aberto com R$ 130 baixados (estado que versões antigas deixavam): saldo −R$ 30.
    await q(`insert into lancamento_caixa (tenant_id, titulo_id, tipo, valor, data, categoria, forma) values ($1, $2, 'saida', 130, $3, 'conta', 'pix')`, [T, id, hoje]);
    expect(await aPagar(T)).toEqual([10, 10]);
  });

  it('FIN-R4-05: religar a recorrência reabre a próxima que o "Não repete" cancelou — a série volta a ter parcela aberta', async () => {
    const T = await novaEmpresa();
    const id = await nova(T, { recorrencia: 'semanal', vencimento: somarDias(hoje, 1) });
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    await financeiro.atualizar(T, ator, 'presidente', id, conta({ recorrencia: 'nenhuma', vencimento: somarDias(hoje, 1) }));
    expect((await abertas(T)).length).toBe(1);
    const r: any = await financeiro.atualizar(T, ator, 'presidente', id, conta({ recorrencia: 'semanal', vencimento: somarDias(hoje, 1) }));
    expect(r.proximaReaberta).toMatchObject({ vencimento: somarDias(hoje, 8) });
    expect(auditadas.find((a) => a.acao === 'reabriu_titulo')).toMatchObject({ detalhe: { motivo: 'recorrencia_religada', contaAnterior: id } });
    // Antes de quitar: a conta (+1) e a próxima (+8) com a série dela (+15, +22, +29) = R$ 500, como sem a cancelada.
    expect(((await financeiro.fluxoCaixa(T, 30)) as any).totalAPagar).toBe(500);
    const p: any = await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    expect(p.proximoVencimento).toBe(somarDias(hoje, 8));
    expect(await abertas(T)).toEqual([{ v: somarDias(hoje, 8), status: 'aberto', origem: 'recorrencia' }]);
  });

  it('FIN-R4-05: a próxima EXCLUÍDA pela pessoa fica como está, e pagar não anuncia uma próxima que não existe', async () => {
    const T = await novaEmpresa();
    const id = await nova(T, { recorrencia: 'semanal', vencimento: somarDias(hoje, 1) });
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    const [{ id: prox }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and id <> $2`, [T, id]);
    await financeiro.cancelar(T, ator, 'presidente', prox);
    const p: any = await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    expect(p.proximoVencimento).toBeNull();
    expect(await situacao(prox)).toBe('cancelado');
    expect(await abertas(T)).toEqual([]);
  });

  it('FIN-R4-11: R$ 0,10 + R$ 0,20 de despesas dão totalDespesas = 0,30 exato; a sangria fica fora', async () => {
    const T = await novaEmpresa();
    for (const [valor, categoria] of [[0.1, 'limpeza'], [0.2, 'gas'], [500, 'sangria']] as const)
      await q(`insert into lancamento_caixa (tenant_id, tipo, valor, data, categoria, forma) values ($1, 'saida', $2, $3, $4, 'dinheiro')`, [T, valor, hoje, categoria]);
    const d: any = await financeiro.dreCaixa(T, hoje, hoje);
    expect(d.totalDespesas).toBe(0.3);
    expect(d.resultado).toBe(-0.3);
    expect(d.despesas.map((x: any) => x.categoria).sort()).toEqual(['gas', 'limpeza']);
  });

  it('FIN-R3-06 (parcial): a mesma chave com outro fornecedor, categoria ou comprovante não é "repetido" — diz o que difere', async () => {
    const T = await novaEmpresa();
    const [{ id: fa }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor A') returning id::text as id`, [T]);
    const [{ id: fb }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor B') returning id::text as id`, [T]);
    const chave = randomUUID();
    const base = { valor: 125, categoria: 'Sede', fornecedorId: fa, fotoRef: 'comprovante-1.jpg', chave };
    const a: any = await financeiro.criar(T, ator, 'presidente', conta(base));
    const e: any = await financeiro
      .criar(T, ator, 'presidente', conta({ ...base, fornecedorId: fb, categoria: 'Filial', fotoRef: 'comprovante-2.jpg' }))
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'CONTA_JA_CADASTRADA', details: { conta: { id: a.id }, diferentes: ['o fornecedor', 'a categoria', 'o comprovante'] } });
    expect(await q(`select fornecedor_id::text as f, categoria, foto_ref as foto from titulo_financeiro where tenant_id = $1`, [T])).toEqual([
      { f: fa, categoria: 'Sede', foto: 'comprovante-1.jpg' },
    ]);
    // A mesma intenção com o mesmo conteúdo continua "repetido".
    expect(await financeiro.criar(T, ator, 'presidente', conta(base))).toMatchObject({ id: a.id, repetido: true });
  });

  it('FIN-R3-07 (parcial): mover a 1ª de três leva as próximas LIVRES dela; a que já tem baixa fica, com aviso', async () => {
    const montar = async () => {
      const T = await novaEmpresa();
      const id = await nova(T, { recorrencia: 'semanal', vencimento: '2027-01-04' });
      await financeiro.pagar(T, ator, 'presidente', id, {} as any);
      const [{ id: s1 }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and status = 'aberto'`, [T]);
      await financeiro.pagar(T, ator, 'presidente', s1, {} as any);
      const [{ id: s2 }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and status = 'aberto'`, [T]);
      await financeiro.estornar(T, ator, 'presidente', s1);
      await financeiro.estornar(T, ator, 'presidente', id);
      return { T, id, s1, s2 };
    };
    const a = await montar();
    expect((await abertas(a.T)).map((x: any) => x.v)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18']);
    await financeiro.atualizar(a.T, ator, 'presidente', a.id, conta({ recorrencia: 'semanal', vencimento: '2027-01-06' }));
    expect((await abertas(a.T)).map((x: any) => x.v)).toEqual(['2027-01-06', '2027-01-13', '2027-01-20']);
    // A 3ª com baixa parcial: a 2ª se move, a 3ª fica na data dela e a resposta avisa.
    const b = await montar();
    await financeiro.pagar(b.T, ator, 'presidente', b.s2, { valor: 30, forma: 'pix' } as any);
    const r: any = await financeiro.atualizar(b.T, ator, 'presidente', b.id, conta({ recorrencia: 'semanal', vencimento: '2027-01-06' }));
    expect((await abertas(b.T)).map((x: any) => x.v)).toEqual(['2027-01-06', '2027-01-13', '2027-01-18']);
    expect(r.proximaMantida).toMatchObject({ id: b.s2, motivo: 'com_baixa' });
    expect(r.proximaMantida.aviso).toContain('ficou na data dela');
  });
});
