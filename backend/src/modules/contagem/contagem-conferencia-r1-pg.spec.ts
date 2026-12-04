import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';
import { EstoqueService } from '../estoque/estoque.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE (prompt único, "Rodada 1", 04/12/2026) — EST-R1-22, contra Postgres (TEST_PG_URL), com os números do auditor:
// saldo 10; às 10h a lista lê 12; depois a pessoa confere fisicamente 10 e lança o ajuste à mão para 10 (sem diferença); por fim a lista
// antiga é salva. Antes: o ajuste sem diferença não deixava marca (nada era gravado) e a lista levava o saldo a 12 sem pedir
// recontagem. Agora a conferência sem diferença fica gravada (um ajuste de 0, marcado como `saldo_contado`) e a lista antiga pede
// recontagem. Controle do auditor: a conferência mais recente de 11 (com diferença) já era preservada.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-conferencia-r1-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem, prompt único R1: a conferência à mão SEM diferença também é a leitura mais nova (EST-R1-22, Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** O cenário: saldo 10 na loja; a lista aberta há 60 min; a leitura da lista há 30 min (as "10h"). */
  async function cenario(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R1-22 ${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    const lojaA = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]))[0].id as string;
    const queijo = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'kg') returning id`, [t, `Queijo ${nome}`]))[0].id as string;
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'entrada', 10, 'teste', $4::timestamptz)`,
      [t, lojaA, queijo, minutosAtras(120)],
    );
    const contagem = new (ContagemService as any)(db, eventos, auditoria) as ContagemService;
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const lista: any = await contagem.createLista(t, { nome: `Lista ${nome}`, recorrencia: 'avulsa', itemIds: [queijo] } as any, lojaA);
    const exec: any = await contagem.iniciarExecucao(t, lista.id, quem, lojaA);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(60)]);
    return { t, quem, lojaA, queijo, contagem, estoque, execId: exec.id as string };
  }
  const saldo = async (itemId: string) =>
    Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [itemId]))[0].s);

  it('EST-R1-22: a lista lê 12 às 10h; a conferência à mão confirma 10 (sem diferença); a lista antiga salva depois NÃO leva a 12 — pede recontagem', async () => {
    const c = await cenario('sem diferença');
    const r: any = await c.estoque.createMovimento(c.t, { itemId: c.queijo, tipo: 'ajuste', saldoContado: 10, motivo: 'conferi' } as any, c.lojaA, ator);
    expect(r).toMatchObject({ semMudanca: true });
    expect(await saldo(c.queijo)).toBe(10);
    const rs: any = await c.contagem.salvarContagem(c.t, c.execId, c.quem, {
      aplicarAjuste: true,
      itens: [{ itemId: c.queijo, contado: 12, contadoEm: minutosAtras(30) }],
    } as any);
    expect(await saldo(c.queijo)).toBe(10); // antes: 12
    expect(rs).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    // A conferência ficou gravada: um ajuste de 0 marcado como leitura do estoque (antes: nada — a marca se perdia).
    expect(await q(`select tipo, quantidade::float8 as q, ref_tipo from movimento_estoque where item_id = $1 and ref_tipo = 'saldo_contado'`, [c.queijo])).toEqual([
      { tipo: 'ajuste', q: 0, ref_tipo: 'saldo_contado' },
    ]);
  });

  it('EST-R1-22 (controle do auditor): a conferência mais recente de 11 (com diferença) fica 11 e a lista pede recontagem', async () => {
    const c = await cenario('com diferença');
    await c.estoque.createMovimento(c.t, { itemId: c.queijo, tipo: 'ajuste', saldoContado: 11, motivo: 'conferi' } as any, c.lojaA, ator);
    const rs: any = await c.contagem.salvarContagem(c.t, c.execId, c.quem, {
      aplicarAjuste: true,
      itens: [{ itemId: c.queijo, contado: 12, contadoEm: minutosAtras(30) }],
    } as any);
    expect(await saldo(c.queijo)).toBe(11);
    expect(rs).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
  });

  it('EST-R1-22: a conferência sem diferença ANTES da leitura (dentro da margem do relógio) não é movimento — a leitura mais nova ajusta', async () => {
    const c = await cenario('antes da leitura');
    await c.estoque.createMovimento(c.t, { itemId: c.queijo, tipo: 'ajuste', saldoContado: 10 } as any, c.lojaA, ator);
    // A leitura logo DEPOIS da conferência (dentro da margem padrão do relógio, 1 min): a conferência de 0 não muda o saldo, então não
    // pede recontagem "movimento na hora" nem conta como "movimento durante a contagem".
    const rs: any = await c.contagem.salvarContagem(c.t, c.execId, c.quem, {
      aplicarAjuste: true,
      itens: [{ itemId: c.queijo, contado: 12, contadoEm: new Date().toISOString() }],
    } as any);
    expect(rs).toMatchObject({ ajustados: 1, recontar: [], suspeitos: [] });
    expect(await saldo(c.queijo)).toBe(12);
  });
});
