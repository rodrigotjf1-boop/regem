import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { PagarTituloDto } from './dto/pagar-titulo.dto';
import { hojeISO, somarDias } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 5 (30/11/2026) — contas e projeção, contra Postgres (TEST_PG_URL):
// FIN-R5-05 a baixa com data futura adiantava o dinheiro de hoje; parciais: FIN-R4-02 (conta antiga "aberta" já coberta),
// FIN-R4-05 (série desligada pela versão anterior não voltava), FIN-R3-07 (troca de frequência e série de 101), FIN-R2-05 (a
// mesma chave com outra data), FIN-R2-06 (o mesmo estorno com outra baixa), FIN-R1-10 (o dia da filial na projeção).

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (corpo: any) => pipe.transform(corpo, { type: 'body', metatype: PagarTituloDto, data: '' });

describe('a data da baixa pela API (FIN-R5-05)', () => {
  it('hoje passa; daqui a dois dias, formato torto: 400', async () => {
    expect(await pelaApi({ data: hojeISO() })).toMatchObject({ data: hojeISO() });
    for (const data of [somarDias(hojeISO(), 2), somarDias(hojeISO(), 30), '28/12/2026', '2026-12-28T10:00:00Z'])
      await expect(pelaApi({ data })).rejects.toBeInstanceOf(BadRequestException);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r5-contas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('auditoria do Financeiro, rodada 5 — contas e projeção (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const financeiro = new FinanceiroService(db, { registrar: async () => undefined } as any, {} as any);
  const empresas: string[] = [];
  let ator: string;
  const hoje = hojeISO();
  // 23h30 de 31/12 em Manaus (UTC−4); 00h30 de 01/01 em São Paulo (UTC−3).
  const VIRADA = new Date('2027-01-01T03:30:00Z');
  const naVirada = async <T>(fn: () => Promise<T>): Promise<T> => {
    jest.useFakeTimers({
      now: VIRADA,
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      return await fn();
    } finally {
      jest.useRealTimers();
    }
  };
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r5 contas')`, [id]);
    empresas.push(id);
    return id;
  };
  const loja = async (T: string, fuso: string) =>
    (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, $3) returning id::text as id`, [T, `Loja ${fuso}`, fuso]))[0].id as string;
  const conta = (o: Record<string, unknown> = {}) =>
    ({ tipo: 'pagar', descricao: 'Conta R5', valor: 100, vencimento: hoje, recorrencia: 'nenhuma', ...o }) as any;
  const nova = async (T: string, o: Record<string, unknown> = {}, atual: string | null = null) =>
    ((await financeiro.criar(T, ator, 'presidente', conta(o), atual)) as any).id as string;
  const codigo = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'sem erro';
    } catch (e: any) {
      if (e instanceof ConflictException) return (e.getResponse() as any)?.code ?? 'conflito';
      return e instanceof BadRequestException ? 'recusada' : String(e?.message ?? e);
    }
  };
  const abertas = (T: string) =>
    q(`select vencimento::text as v, recorrencia from titulo_financeiro where tenant_id = $1 and status = 'aberto' order by vencimento`, [T]);

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R5-05: a baixa vai até HOJE na loja da conta — nos dois lados da virada (Manaus 31/12 × São Paulo 01/01)', async () => {
    const T = await novaEmpresa();
    const manaus = await loja(T, 'America/Manaus');
    const sp = await loja(T, 'America/Sao_Paulo');
    const cm = await nova(T, { valor: 120, vencimento: '2027-01-28' }, manaus);
    const cs = await nova(T, { valor: 120, vencimento: '2027-01-28' }, sp);
    await naVirada(async () => {
      // Manaus ainda está em 31/12: 01/01 é futuro.
      expect(await codigo(financeiro.pagar(T, ator, 'presidente', cm, { data: '2027-01-01', valor: 10 } as any))).toBe('recusada');
      expect(await codigo(financeiro.pagar(T, ator, 'presidente', cm, { data: '2026-12-31', valor: 10 } as any))).toBe('sem erro');
      expect(await codigo(financeiro.pagar(T, ator, 'presidente', cm, { valor: 10 } as any))).toBe('sem erro');
      // São Paulo já está em 01/01: 01/01 passa, 02/01 não.
      expect(await codigo(financeiro.pagar(T, ator, 'presidente', cs, { data: '2027-01-01', valor: 10 } as any))).toBe('sem erro');
      expect(await codigo(financeiro.pagar(T, ator, 'presidente', cs, { data: '2027-01-02', valor: 10 } as any))).toBe('recusada');
    });
    // A baixa sem data em Manaus entra no dia de Manaus; a conta segue aberta com o que falta.
    expect(await q(`select data::text as d from lancamento_caixa where titulo_id = $1 order by data`, [cm])).toEqual([{ d: '2026-12-31' }, { d: '2026-12-31' }]);
    expect((await q(`select status from titulo_financeiro where id = $1`, [cm]))[0].status).toBe('aberto');
  });

  it('FIN-R1-10 (parcial): a projeção de Manaus às 23h30 de 31/12 usa o dia de Manaus no limite e nos vencidos', async () => {
    const T = await novaEmpresa();
    const manaus = await loja(T, 'America/Manaus');
    await nova(T, { valor: 9, vencimento: '2026-12-30' }, manaus);
    await nova(T, { valor: 20, vencimento: '2027-01-30' }, manaus);
    await nova(T, { valor: 37, vencimento: '2027-01-31' }, manaus);
    const f: any = await naVirada(() => financeiro.fluxoCaixa(T, 30, manaus));
    expect(f.totalAPagar).toBe(29);
    expect(f.projecao.map((p: any) => p.data)).toEqual(['2026-12-31', '2027-01-30']);
  });

  it('FIN-R4-02 (parcial): a conta "aberta" que a versão antiga deixou coberta aparece e age como quitada', async () => {
    const T = await novaEmpresa();
    const antiga = async () => {
      const id = await nova(T);
      // Como a versão anterior deixava: R$ 20 + R$ 110 baixados e a conta ainda "aberta" (saldo −R$ 10).
      for (const v of [20, 110])
        await q(`insert into lancamento_caixa (tenant_id, titulo_id, tipo, valor, data, categoria, forma) values ($1, $2, 'saida', $3, $4, 'conta', 'pix')`, [T, id, v, hoje]);
      return id;
    };
    const a = await antiga();
    await nova(T, { valor: 10, descricao: 'Outra conta' });
    const abertasNaLista = (await financeiro.listar(T, 'pagar', 'aberto')).map((x: any) => x.id);
    expect(abertasNaLista).not.toContain(a);
    expect((await financeiro.listar(T, undefined, 'pago')).find((x: any) => x.id === a)).toMatchObject({ status: 'pago', saldo: null });
    // "Pagar" nela: fica quitada, nada é lançado de novo.
    expect(await financeiro.pagar(T, ator, 'presidente', a, {} as any)).toMatchObject({ quitado: true, jaCoberta: true });
    expect((await q(`select status from titulo_financeiro where id = $1`, [a]))[0].status).toBe('pago');
    expect(await q(`select count(*)::int as n from lancamento_caixa where titulo_id = $1`, [a])).toEqual([{ n: 2 }]);
    // O estorno de uma das baixas numa conta antiga coberta: continua coberta (R$ 110 ≥ R$ 100) → quitada.
    const b = await antiga();
    const [{ id: vinte }] = await q(`select id::text as id from lancamento_caixa where titulo_id = $1 and valor = 20`, [b]);
    expect(await financeiro.estornar(T, ator, 'presidente', b, null, { lancamentoId: vinte })).toMatchObject({ quitado: true });
    expect((await q(`select status from titulo_financeiro where id = $1`, [b]))[0].status).toBe('pago');
    expect(((await financeiro.resumo(T)) as any).aPagar).toBe(10);
  });

  it('FIN-R4-05 (parcial): a série desligada pela VERSÃO ANTERIOR volta ao religar, pela trilha da auditoria; a excluída pela pessoa não', async () => {
    const T = await novaEmpresa();
    // A versão anterior: pagar (nasce a filha), estornar, e o "Não repete" cancelava a filha SEM marca, gravando a auditoria.
    const desligadaComoAntes = async (motivo: string | null) => {
      const id = await nova(T, { recorrencia: 'semanal', vencimento: somarDias(hoje, 1) });
      await financeiro.pagar(T, ator, 'presidente', id, {} as any);
      await financeiro.estornar(T, ator, 'presidente', id);
      const [{ id: filha }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and origem_id = $2`, [T, id]);
      await q(`update titulo_financeiro set status = 'cancelado' where id = $1`, [filha]);
      await q(`update titulo_financeiro set recorrencia = 'nenhuma' where id = $1`, [id]);
      await q(
        `insert into audit_log (tenant_id, actor_id, actor_perfil, tipo, acao, entidade_tipo, entidade_id, detalhe) values ($1, $2, 'presidente', 'financeiro', 'cancelou_titulo', 'titulo_financeiro', $3, $4)`,
        [T, ator, filha, JSON.stringify(motivo ? { motivo, contaAnterior: id } : { descricao: 'Conta R5', valor: 100 })],
      );
      return { id, filha };
    };
    const a = await desligadaComoAntes('recorrencia_desligada');
    const r: any = await financeiro.atualizar(T, ator, 'presidente', a.id, conta({ recorrencia: 'semanal', vencimento: somarDias(hoje, 1) }));
    expect(r.proximaReaberta).toMatchObject({ id: a.filha, vencimento: somarDias(hoje, 8) });
    expect((await q(`select status from titulo_financeiro where id = $1`, [a.filha]))[0].status).toBe('aberto');
    // A excluída pela pessoa (auditoria sem o motivo): fica, e pagar não anuncia próxima.
    const b = await desligadaComoAntes(null);
    const r2: any = await financeiro.atualizar(T, ator, 'presidente', b.id, conta({ recorrencia: 'semanal', vencimento: somarDias(hoje, 1) }));
    expect(r2.proximaReaberta).toBeUndefined();
    expect(((await financeiro.pagar(T, ator, 'presidente', b.id, {} as any)) as any).proximoVencimento).toBeNull();
    expect((await q(`select status from titulo_financeiro where id = $1`, [b.filha]))[0].status).toBe('cancelado');
  });

  it('FIN-R3-07 (parcial): trocar só a frequência (semanal → mensal) leva a próxima livre para a data e a frequência novas', async () => {
    const T = await novaEmpresa();
    const id = await nova(T, { recorrencia: 'semanal', vencimento: '2027-01-04' });
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    expect(await abertas(T)).toEqual([
      { v: '2027-01-04', recorrencia: 'semanal' },
      { v: '2027-01-11', recorrencia: 'semanal' },
    ]);
    await financeiro.atualizar(T, ator, 'presidente', id, conta({ recorrencia: 'mensal', vencimento: '2027-01-04' }));
    expect(await abertas(T)).toEqual([
      { v: '2027-01-04', recorrencia: 'mensal' },
      { v: '2027-02-04', recorrencia: 'mensal' },
    ]);
  });

  it('FIN-R3-07 (parcial): reagendar a raiz de uma série com 101 próximas livres move TODAS, na ordem', async () => {
    const T = await novaEmpresa();
    const raiz = await nova(T, { recorrencia: 'semanal', vencimento: '2027-01-04' });
    let pai = raiz;
    const linhas: any[] = [];
    for (let k = 1; k <= 101; k++) {
      const filha = uuidDeChave('titulo-recorrente-proxima', pai);
      linhas.push([filha, somarDias('2027-01-04', 7 * k), pai]);
      pai = filha;
    }
    await q(
      `insert into titulo_financeiro (id, tenant_id, tipo, descricao, valor, vencimento, recorrencia, origem, origem_id)
       select x.id::uuid, $1, 'pagar', 'Conta R5', 100, x.v::date, 'semanal', 'recorrencia', x.pai::uuid
         from json_to_recordset($2::json) as x(id text, v text, pai text)`,
      [T, JSON.stringify(linhas.map(([id, v, p]) => ({ id, v, pai: p })))],
    );
    await financeiro.atualizar(T, ator, 'presidente', raiz, conta({ recorrencia: 'semanal', vencimento: '2027-01-06' }));
    const datas = (await abertas(T)).map((x: any) => x.v);
    expect(datas.length).toBe(102);
    expect(datas).toEqual(Array.from({ length: 102 }, (_, k) => somarDias('2027-01-06', 7 * k)));
  });

  it('FIN-R2-05 (parcial): a mesma chave de baixa com OUTRA data dá conflito com a data gravada', async () => {
    const T = await novaEmpresa();
    const id = await nova(T);
    const chave = randomUUID();
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave, data: somarDias(hoje, -2) } as any);
    const e: any = await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave, data: somarDias(hoje, -3) } as any).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'BAIXA_JA_REGISTRADA', details: { data: somarDias(hoje, -2) } });
    // A mesma data (ou sem data): repetido, como antes.
    expect(await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave, data: somarDias(hoje, -2) } as any)).toMatchObject({ repetido: true });
    expect(await q(`select count(*)::int as n from lancamento_caixa where titulo_id = $1`, [id])).toEqual([{ n: 1 }]);
  });

  it('FIN-R2-06 (parcial): o mesmo estorno (mesma chave) com OUTRA baixa escolhida dá conflito e diz qual foi desfeita', async () => {
    const T = await novaEmpresa();
    const id = await nova(T);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 30, forma: 'pix', chave: randomUUID() } as any);
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 25, forma: 'dinheiro', chave: randomUUID() } as any);
    const [{ id: b30 }] = await q(`select id::text as id from lancamento_caixa where titulo_id = $1 and valor = 30`, [id]);
    const [{ id: b25 }] = await q(`select id::text as id from lancamento_caixa where titulo_id = $1 and valor = 25`, [id]);
    const chave = randomUUID();
    await financeiro.estornar(T, ator, 'presidente', id, null, { chave, lancamentoId: b25 });
    const e: any = await financeiro.estornar(T, ator, 'presidente', id, null, { chave, lancamentoId: b30 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'ESTORNO_JA_FEITO', details: { lancamentoDesfeito: b25 } });
    expect(await financeiro.estornar(T, ator, 'presidente', id, null, { chave, lancamentoId: b25 })).toMatchObject({ repetido: true });
    expect(await q(`select count(*)::int as n from lancamento_caixa where titulo_id = $1 and estorno_de is not null`, [id])).toEqual([{ n: 1 }]);
  });
});
