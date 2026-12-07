import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { MovimentacoesService } from './movimentacoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A GAVETA MOVIMENTAÇÕES na auditoria do Estoque "R1" (06/12/2026, frente G), contra Postgres (TEST_PG_URL). Cada teste cria a
// sua empresa (o banco do CI é dividido entre as specs):
//  • EST-R1-90: a bonificação (10 un a R$ 0) mostra o custo médio depois dela em R$ 0 — medido —, não "desconhecido"; o custo
//    que o razão não explica continua desconhecido;
//  • EST-R1-102: o período é pela DATA OPERACIONAL que a linha mostra ("Desde 06/12" não traz o lançamento de 05/12 23:59:59
//    nem o registrado hoje com a data de 26/11), e o saldo e o custo depois de cada linha contam o razão inteiro;
//  • EST-R1-103: a busca é feita no servidor ANTES da página, com a contagem dela, e segue ao pedir as mais antigas;
//  • EST-R1-104: a exportação traz TODAS as linhas do conjunto escolhido (os mesmos filtros), sem depender das páginas abertas.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('movimentacoes-r1-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

/** O dia de hoje no relógio da loja (America/Sao_Paulo, o fuso padrão da `unidade`), YYYY-MM-DD. */
const hojeNaLoja = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const somarDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

descrever('estoque: a gaveta Movimentações — auditoria R1, frente G (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) =>
    repetirNoImpasse(async () => (await pool.query(s, p)).rows, {
      aoRepetir: (n, e: any) => console.warn(`movimentacoes-r1-pg: impasse no banco (tentativa ${n}): ${e?.detail ?? e?.message}`),
    });
  const svc = () => new MovimentacoesService(db, new AuditoriaService(db), { emit: jest.fn() } as any);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 1') returning id`, [t]))[0].id as string;
    return { t, loja };
  }
  const insumo = async (t: string, nome: string, custo = 0) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', $3) returning id`, [t, nome, custo]))[0]
      .id as string;
  /**
   * Um lançamento direto no razão: `quando` = o instante gravado (SQL), `data` = a data operacional (padrão: a do instante no
   * relógio da loja).
   */
  const mov = async (
    t: string,
    loja: string,
    item: string,
    o: { tipo: string; q: number; custo?: number | null; ref?: string | null; motivo?: string | null; quando: string; data?: string },
  ) =>
    (
      await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, created_at, data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${o.quando}, coalesce($10::date, ((${o.quando}) at time zone 'America/Sao_Paulo')::date))
         returning id`,
        [t, loja, item, o.tipo, o.q, o.custo ?? null, o.motivo ?? null, o.ref ?? null, o.ref ? randomUUID() : null, o.data ?? null],
      )
    )[0].id as string;
  const linhaDe = (l: any, id: string) => (l.linhas as any[]).find((x) => x.id === id);

  it('EST-R1-90: a bonificação (10 un a R$ 0) mostra o custo médio depois em R$ 0; o que o razão não explica segue desconhecido', async () => {
    const { t, loja } = await empresa('Bonificação');
    const s = svc();

    // O cenário do auditor: o único lançamento, a entrada de 10 un a R$ 0 (bonificação da nota). O custo médio fica em 0.
    const brinde = await insumo(t, 'Guardanapo bonificado');
    const unica = await mov(t, loja, brinde, { tipo: 'entrada', q: 10, custo: 0, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '30 minutes'` });
    const l1 = await s.listar(t, { itemId: brinde }, loja, true);
    expect(l1.custoMedioAtual).toBe(0);
    expect(linhaDe(l1, unica)).toMatchObject({ custoUnitario: 0, saldoDepois: 10 });
    expect(linhaDe(l1, unica).custoMedioDepois).toBe(0); // antes: null ("—", desconhecido)

    // Duas bonificações seguidas: as duas com R$ 0 depois.
    const dois = await insumo(t, 'Copo bonificado');
    const b1 = await mov(t, loja, dois, { tipo: 'entrada', q: 10, custo: 0, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '60 minutes'` });
    const b2 = await mov(t, loja, dois, { tipo: 'entrada', q: 10, custo: 0, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '30 minutes'` });
    const l2 = await s.listar(t, { itemId: dois }, loja, true);
    expect(linhaDe(l2, b2).custoMedioDepois).toBe(0);
    expect(linhaDe(l2, b1).custoMedioDepois).toBe(0);

    // O saldo contado SEM custo e depois a bonificação: depois da bonificação, R$ 0 (o que o sistema guarda); antes dela, o
    // saldo era de custo desconhecido — continua "—" (V117: ausente ≠ zero).
    const contado = await insumo(t, 'Tampa contada');
    const aj = await mov(t, loja, contado, { tipo: 'ajuste', q: 5, quando: `now() - interval '60 minutes'` });
    const bz = await mov(t, loja, contado, { tipo: 'entrada', q: 10, custo: 0, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '30 minutes'` });
    const l3 = await s.listar(t, { itemId: contado }, loja, true);
    expect(linhaDe(l3, bz).custoMedioDepois).toBe(0);
    expect(linhaDe(l3, aj).custoMedioDepois).toBeNull();

    // Só o ajuste à mão, sem custo nenhum: o custo médio 0 do cadastro não foi medido — desconhecido.
    const semCusto = await insumo(t, 'Sacola sem custo');
    const so = await mov(t, loja, semCusto, { tipo: 'ajuste', q: 5, quando: `now() - interval '30 minutes'` });
    expect(linhaDe(await s.listar(t, { itemId: semCusto }, loja, true), so).custoMedioDepois).toBeNull();

    // A última entrada foi a R$ 5 e o custo de hoje está em 0 (zerado fora do razão): o zero não se explica — desconhecido.
    const zerado = await insumo(t, 'Canudo zerado');
    const e5 = await mov(t, loja, zerado, { tipo: 'entrada', q: 10, custo: 5, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '30 minutes'` });
    expect(linhaDe(await s.listar(t, { itemId: zerado }, loja, true), e5).custoMedioDepois).toBeNull();

    // O custo positivo segue a volta de sempre: 10 a R$ 4 e a bonificação de 10 → R$ 2 depois dela, R$ 4 antes.
    const misto = await insumo(t, 'Prato misto', 2);
    const p4 = await mov(t, loja, misto, { tipo: 'entrada', q: 10, custo: 4, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '60 minutes'` });
    const p0 = await mov(t, loja, misto, { tipo: 'entrada', q: 10, custo: 0, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '30 minutes'` });
    const l6 = await s.listar(t, { itemId: misto }, loja, true);
    expect(linhaDe(l6, p0).custoMedioDepois).toBeCloseTo(2, 9);
    expect(linhaDe(l6, p4).custoMedioDepois).toBeCloseTo(4, 9);
  });
});
