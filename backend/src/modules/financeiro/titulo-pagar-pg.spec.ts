import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PAGAR E ESTORNAR A CONTA UMA VEZ SÓ — contra Postgres (TEST_PG_URL). O "Já paguei" do Mister (M3a parte 4) e o botão
// da tela chamam o MESMO `pagar`; dois toques ao mesmo tempo (dois aparelhos, a rede que reenvia, o duplo clique) não
// podem lançar a saída do caixa duas vezes. Idem o estorno: um só lançamento inverso por pagamento. Antes, os dois liam
// "aberto" e gravavam (a leitura vinha antes da troca da situação); agora a troca condicional vem primeiro.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('titulo-pagar-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('pagar e estornar a conta uma vez só (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 12 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const auditados: any[] = [];
  const financeiro = new FinanceiroService(db, { registrar: async (e: any) => void auditados.push(e) } as any, {} as any);
  let ator: string;
  const novaConta = async (o: { recorrencia?: string; descricao?: string } = {}) => {
    const t: any = await financeiro.criar(T, ator, 'presidente', { tipo: 'pagar', descricao: o.descricao ?? 'Boleto · teste', valor: 480, vencimento: '2026-11-30', recorrencia: o.recorrencia } as any);
    return t.id as string;
  };
  const lancamentos = (titulo: string) => q(`select tipo, valor::text as valor from lancamento_caixa where titulo_id = $1 order by created_at, tipo`, [titulo]);
  const situacao = async (titulo: string) => (await q(`select status from titulo_financeiro where id = $1`, [titulo]))[0]?.status;
  const varias = <T>(n: number, f: () => Promise<T>) => Promise.allSettled(Array.from({ length: n }, f));

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste pagar uma vez')`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
    // O pool já com as conexões abertas: senão os pedidos "ao mesmo tempo" saem um por vez (cada um esperando abrir a sua
    // conexão) e a corrida passa por sorte no código antigo (V98).
    await Promise.all(Array.from({ length: 10 }, () => pool.query('select pg_sleep(0.05)')));
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'colaborador', 'funcao']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('ERR-661 (rodada 7, MIS-I-03): o fornecedor de OUTRA empresa não entra na conta, e a lista não mostra o nome dele', async () => {
    const OUTRA = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'outra empresa do fornecedor')`, [OUTRA]);
    try {
      const [{ id: deFora }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor de Fora') returning id::text as id`, [OUTRA]);
      const [{ id: daCasa }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor da Casa') returning id::text as id`, [T]);
      await expect(financeiro.criar(T, ator, 'presidente', { tipo: 'pagar', descricao: 'Boleto', valor: 10, fornecedorId: deFora } as any)).rejects.toThrow('Fornecedor não encontrado.');
      const id = await novaConta({ descricao: 'Boleto · fornecedor' });
      await expect(financeiro.atualizar(T, ator, 'presidente', id, { tipo: 'pagar', descricao: 'Boleto', valor: 10, fornecedorId: deFora } as any)).rejects.toThrow('Fornecedor não encontrado.');
      await financeiro.atualizar(T, ator, 'presidente', id, { tipo: 'pagar', descricao: 'Boleto · fornecedor', valor: 480, fornecedorId: daCasa } as any);
      // A linha que chegou por outro caminho (o sincronismo) com o id de fora: a lista não traz o nome de fora.
      await q(`update titulo_financeiro set fornecedor_id = $2 where id = $1`, [id, deFora]);
      const lista: any[] = await financeiro.listar(T);
      expect(lista.find((x) => x.id === id)?.fornecedorNome ?? null).toBeNull();
    } finally {
      await q(`update titulo_financeiro set fornecedor_id = null where tenant_id = $1`, [T]);
      await q(`delete from fornecedor where tenant_id = any($1::uuid[])`, [[T, OUTRA]]);
      await q(`delete from empresa where id = $1`, [OUTRA]);
    }
  });

  it('cinco "pagar" ao mesmo tempo: um paga, os outros ouvem "não está aberto" — uma saída só no caixa', async () => {
    const id = await novaConta();
    const r = await varias(5, () => financeiro.pagar(T, ator, 'presidente', id, {} as any));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    for (const x of r.filter((y) => y.status === 'rejected') as PromiseRejectedResult[]) expect(x.reason).toBeInstanceOf(BadRequestException);
    expect(await lancamentos(id)).toEqual([{ tipo: 'saida', valor: '480' }]);
    expect(await situacao(id)).toBe('pago');
  });

  it('cinco "estornar" ao mesmo tempo: um estorna, os outros são recusados — um lançamento inverso só, e a conta volta a aberta', async () => {
    const id = await novaConta();
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    const r = await varias(5, () => financeiro.estornar(T, ator, 'presidente', id));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((await lancamentos(id)).map((l) => l.tipo).sort()).toEqual(['entrada', 'saida']);
    expect(await situacao(id)).toBe('aberto');
    // Paga de novo e estorna de novo: o ciclo segue funcionando (o pagamento novo é o que se estorna).
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    expect((await lancamentos(id)).map((l) => l.tipo).sort()).toEqual(['entrada', 'entrada', 'saida', 'saida']);
    expect(await situacao(id)).toBe('aberto');
    // Estornar a conta em aberto (nada pago agora) é recusado.
    await expect(financeiro.estornar(T, ator, 'presidente', id)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a conta recorrente paga duas vezes ao mesmo tempo gera UMA próxima', async () => {
    const id = await novaConta({ recorrencia: 'mensal' });
    await varias(4, () => financeiro.pagar(T, ator, 'presidente', id, {} as any));
    expect(await q(`select vencimento::text as v, status from titulo_financeiro where tenant_id = $1 and descricao = 'Boleto · teste' and id <> $2 and recorrencia = 'mensal'`, [T, id])).toEqual([
      { v: '2026-12-30', status: 'aberto' },
    ]);
  });

  // FIN-R1-02 (auditoria do Financeiro, 28/11/2026): baixa parcial é permitida (docs/logica-negocio.md §2.1 — saldo = valor −
  // Σ baixas). Antes, uma baixa de R$ 200 numa conta de R$ 480 fechava a conta: os R$ 280 sumiam das contas abertas e a
  // baixa seguinte era recusada ("não está aberto").
  it('FIN-R1-02: a baixa parcial deixa a conta aberta com o saldo; a que quita fecha e só ela cria a próxima recorrente', async () => {
    const id = await novaConta({ recorrencia: 'mensal', descricao: 'Parcial · teste' });
    const r1: any = await financeiro.pagar(T, ator, 'presidente', id, { valor: 200, forma: 'pix' } as any);
    expect(r1).toMatchObject({ quitado: false, saldoRestante: 280, proximoVencimento: null });
    expect(await situacao(id)).toBe('aberto');
    expect(Number((await financeiro.listar(T)).find((x: any) => x.id === id)?.saldo)).toBe(280);
    expect(await q(`select count(*)::int as n from titulo_financeiro where tenant_id = $1 and descricao = 'Parcial · teste'`, [T])).toEqual([{ n: 1 }]);

    const r2: any = await financeiro.pagar(T, ator, 'presidente', id, {} as any); // sem valor = o saldo
    expect(r2).toMatchObject({ quitado: true, saldoRestante: 0, proximoVencimento: '2026-12-30' });
    expect(await lancamentos(id)).toEqual([
      { tipo: 'saida', valor: '200' },
      { tipo: 'saida', valor: '280' },
    ]);
    expect(await situacao(id)).toBe('pago');
    expect(await q(`select count(*)::int as n from titulo_financeiro where tenant_id = $1 and descricao = 'Parcial · teste'`, [T])).toEqual([{ n: 2 }]);
    // Valor zero ou negativo na baixa (por fora da tela) é recusado.
    const outra = await novaConta({ descricao: 'Parcial zero · teste' });
    await expect(financeiro.pagar(T, ator, 'presidente', outra, { valor: 0 } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(await lancamentos(outra)).toEqual([]);
  });

  it('FIN-R1-02: quatro baixas parciais de R$ 100 ao mesmo tempo entram as quatro, e a conta fica aberta com R$ 80', async () => {
    const id = await novaConta({ descricao: 'Parcial ao mesmo tempo · teste' });
    const r = await varias(4, () => financeiro.pagar(T, ator, 'presidente', id, { valor: 100 } as any));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(4);
    expect((await lancamentos(id)).map((l) => l.valor)).toEqual(['100', '100', '100', '100']);
    expect(await situacao(id)).toBe('aberto');
    expect(Number((await financeiro.listar(T)).find((x: any) => x.id === id)?.saldo)).toBe(80);
  });

  it('FIN-R1-14: o estorno leva a forma da baixa; a baixa parcial também se estorna e o saldo volta', async () => {
    const id = await novaConta({ descricao: 'Estorno com a forma · teste' });
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 80, forma: 'pix' } as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    expect(await q(`select tipo, forma, valor::text as valor from lancamento_caixa where titulo_id = $1 order by created_at`, [id])).toEqual([
      { tipo: 'saida', forma: 'pix', valor: '80' },
      { tipo: 'entrada', forma: 'pix', valor: '80' },
    ]);
    expect(await situacao(id)).toBe('aberto');
    expect(Number((await financeiro.listar(T)).find((x: any) => x.id === id)?.saldo)).toBe(480);
    // Nada mais a estornar: a baixa única já tem o inverso.
    await expect(financeiro.estornar(T, ator, 'presidente', id)).rejects.toBeInstanceOf(BadRequestException);
    // Quitada em dinheiro e estornada: o inverso sai em dinheiro e a conta reabre.
    await financeiro.pagar(T, ator, 'presidente', id, { forma: 'dinheiro' } as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    expect(await q(`select forma, valor::text as valor from lancamento_caixa where titulo_id = $1 and estorno_de is not null order by created_at desc limit 1`, [id])).toEqual([
      { forma: 'dinheiro', valor: '480' },
    ]);
    expect(await situacao(id)).toBe('aberto');
  });

  // FIN-R1-10 e FIN-R1-11: às 22h no Brasil já é o dia seguinte em UTC — o horizonte de 30 dias ia até o dia 31; e o saldo
  // somado em reais (0,30 − 0,10 − 0,20) ficava em −0,0000…1, pintado de "negativo".
  it('FIN-R1-10 e FIN-R1-11: a projeção conta o horizonte pelo dia da loja e o saldo de R$ 0,00 não sai "negativo"', async () => {
    const T2 = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste projecao')`, [T2]);
    try {
      jest.useFakeTimers({
        now: new Date('2026-11-28T22:00:00-03:00'),
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
      });
      await q(`insert into lancamento_caixa (tenant_id, tipo, valor, data) values ($1, 'entrada', 0.30, '2026-11-28')`, [T2]);
      await q(
        `insert into titulo_financeiro (tenant_id, tipo, descricao, valor, vencimento) values
           ($1, 'pagar', 'dez centavos', 0.10, '2026-11-29'),
           ($1, 'pagar', 'vinte centavos', 0.20, '2026-11-30'),
           ($1, 'pagar', 'fora do horizonte', 5.00, '2026-12-29')`,
        [T2],
      );
      const f: any = await financeiro.fluxoCaixa(T2, 30);
      expect(f.projecao.map((p: any) => p.data)).toEqual(['2026-11-29', '2026-11-30']); // 28/11 + 30 = 28/12
      expect(f.projecao[1]).toMatchObject({ saldoProjetado: 0, negativo: false });
      expect(f).toMatchObject({ saldoFinal: 0, totalAPagar: 0.3 });
    } finally {
      jest.useRealTimers();
      for (const t of ['lancamento_caixa', 'titulo_financeiro']) await q(`delete from ${t} where tenant_id = $1`, [T2]);
      await q(`delete from empresa where id = $1`, [T2]);
    }
  });

  it('pagar, estornar e pagar de novo a conta recorrente não cria a próxima duas vezes (ERR-566)', async () => {
    const id = await novaConta({ recorrencia: 'mensal', descricao: 'Aluguel · teste' });
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    expect(await q(`select vencimento::text as v, status from titulo_financeiro where tenant_id = $1 and descricao = 'Aluguel · teste' and id <> $2`, [T, id])).toEqual([
      { v: '2026-12-30', status: 'aberto' },
    ]);
    expect((await lancamentos(id)).map((l) => l.tipo).sort()).toEqual(['entrada', 'saida', 'saida']);
  });
});
