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
  const p2 = (x: number) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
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
  /** A lista com a consulta como a rota a recebe (texto em cada campo). */
  const ler = (s: MovimentacoesService, t: string, consulta: Record<string, string | undefined>, loja: string | null, ver = true): Promise<any> =>
    s.listar(t, consulta as any, loja, ver);
  /**
   * 101 entradas à mão, uma por minuto; a MAIS ANTIGA com o motivo "nota procurada", as outras "Conferência N" (o cenário do
   * auditor: a lista diz 101 e traz 100).
   */
  const centoEUm = (t: string, loja: string, item: string) =>
    q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at, data)
       select $1, $2, $3, 'entrada', 1, case when g = 1 then 'nota procurada' else 'Conferência ' || g end,
              now() - make_interval(mins => 200 - g), ((now() - make_interval(mins => 200 - g)) at time zone 'America/Sao_Paulo')::date
         from generate_series(1, 101) g`,
      [t, loja, item],
    );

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

  it('EST-R1-102: "Desde" é pela data operacional que a linha mostra; o saldo e o custo depois contam o razão inteiro', async () => {
    const { t, loja } = await empresa('Desde');
    const s = svc();
    const hoje = hojeNaLoja();
    const ontem = somarDias(hoje, -1);
    const dia26 = somarDias(hoje, -10);
    // 7 a R$ 10 + 11 a R$ 20 + 3 a R$ 25 → custo médio (70 + 220 + 75) / 21.
    const leite = await insumo(t, 'Leite', 365 / 21);
    // O cenário do auditor: 7 un datada de ontem, gravada às 23:59:59 de ontem (no relógio da loja); 11 un registrada HOJE com a
    // data operacional de dez dias atrás (o "26/11" do relatório); 3 un de hoje.
    const e7 = await mov(t, loja, leite, {
      tipo: 'entrada', q: 7, custo: 10, ref: 'compra_item', motivo: 'compra',
      quando: `('${ontem} 23:59:59'::timestamp at time zone 'America/Sao_Paulo')`, data: ontem,
    });
    const e11 = await mov(t, loja, leite, { tipo: 'entrada', q: 11, custo: 20, ref: 'compra_item', motivo: 'compra', quando: `now() - interval '2 seconds'`, data: dia26 });
    const e3 = await mov(t, loja, leite, { tipo: 'entrada', q: 3, custo: 25, ref: 'compra_item', motivo: 'compra', quando: `now()`, data: hoje });

    // "Desde hoje" (a tela manda a data; a de antes mandava `dias=1`): só a entrada de hoje, com o saldo 21 de depois dela.
    for (const filtro of [{ desde: hoje }, { dias: '1' }]) {
      const l = await ler(s, t, { itemId: leite, ...filtro }, loja);
      expect(l.linhas.map((x: any) => x.id)).toEqual([e3]);
      expect(l.contagens.todas).toBe(1);
      expect(l.saldoAtual).toBe(21);
      expect(l.linhas[0]).toMatchObject({ data: hoje, saldoDepois: 21 });
      expect((l as any).desde).toBe(hoje);
    }

    // "Desde ontem": a de hoje e a de ontem — não a de 26/11, registrada no meio delas. O saldo e o custo médio depois de cada
    // linha contam o razão inteiro (a de 26/11 inclusive): depois da de ontem, 7 un a R$ 10.
    const l2 = await ler(s, t, { itemId: leite, desde: ontem }, loja);
    expect(l2.linhas.map((x: any) => x.id)).toEqual([e3, e7]);
    expect(linhaDe(l2, e7)).toMatchObject({ data: ontem, saldoDepois: 7 });
    expect(linhaDe(l2, e7).custoMedioDepois).toBeCloseTo(10, 9);
    expect(linhaDe(l2, e3).custoMedioDepois).toBeCloseTo(365 / 21, 9);
    // O selo MV-12 compara com a entrada ANTERIOR pela posição (a de 26/11, R$ 20 → R$ 25: dentro da faixa), como a lista de
    // produtos — nunca com a de ontem (R$ 10, que daria o selo).
    expect(linhaDe(l2, e3).custoForaDaFaixa).toBeUndefined();

    // Os 30 dias trazem as três, a de 26/11 na posição em que foi registrada.
    const l3 = await ler(s, t, { itemId: leite, dias: '30' }, loja);
    expect(l3.linhas.map((x: any) => x.id)).toEqual([e3, e11, e7]);
    expect(linhaDe(l3, e11)).toMatchObject({ data: dia26, saldoDepois: 18 });

    // A CADEIA vale pela data da RAIZ (a que a linha mostra): a nota de 5 dias atrás desfeita e recebida de novo HOJE (o "receber
    // de novo" grava a data do recebimento novo) não aparece em "Desde hoje"; nos 30 dias, aparece na data dela, com o novo.
    const manteiga = await insumo(t, 'Manteiga', 10);
    const cincoDias = somarDias(hoje, -5);
    const raiz = await mov(t, loja, manteiga, {
      tipo: 'entrada', q: 5, custo: 10, ref: 'compra_item', motivo: 'compra',
      quando: `('${cincoDias} 10:00:00'::timestamp at time zone 'America/Sao_Paulo')`, data: cincoDias,
    });
    const estorno = (
      await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, corrige_id, data, created_at)
         values ($1, $2, $3, 'entrada', -5, 10, 'recebimento desfeito', 'correcao_estorno', $4, $4, $5, now() - interval '1 minute') returning id`,
        [t, loja, manteiga, raiz, cincoDias],
      )
    )[0].id as string;
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, corrige_id, data, created_at)
       values ($1, $2, $3, 'entrada', 4, 10, 'compra', 'correcao', $4, $5, $6, now())`,
      [t, loja, manteiga, estorno, raiz, hoje],
    );
    const hojeM = await ler(s, t, { itemId: manteiga, desde: hoje }, loja);
    expect(hojeM.linhas).toEqual([]);
    expect(hojeM.contagens.todas).toBe(0);
    const trintaM = await ler(s, t, { itemId: manteiga, dias: '30' }, loja);
    expect(trintaM.linhas.map((x: any) => x.id)).toEqual([raiz]);
    expect(trintaM.linhas[0]).toMatchObject({ data: cincoDias, quantidade: 4, saldoDepois: 4, correcao: { estado: 'corrigida' } });

    // O "desde" conferido (V158): data inválida, depois de hoje, mais de 366 dias, ou junto com os dias — 400.
    for (const ruim of [{ desde: '2026-13-01' }, { desde: somarDias(hoje, 1) }, { desde: somarDias(hoje, -366) }, { desde: hoje, dias: '7' }])
      await expect(ler(s, t, { itemId: leite, ...ruim }, loja)).rejects.toMatchObject({ status: 400 });
    // 366 dias contando hoje ainda vale.
    await expect(ler(s, t, { itemId: leite, desde: somarDias(hoje, -365) }, loja)).resolves.toMatchObject({ dias: 366 });
  });

  it('EST-R1-103: a busca acha o documento além da 1ª página, conta pela busca e segue ao pedir as mais antigas', async () => {
    const { t, loja } = await empresa('Busca');
    const s = svc();
    const papel = await insumo(t, 'Papel toalha');
    await centoEUm(t, loja, papel);

    // Sem busca: 101 no período, 100 na página — a "nota procurada" (a mais antiga) não está nela.
    const sem = await ler(s, t, { itemId: papel }, loja);
    expect(sem.contagens.todas).toBe(101);
    expect(sem.linhas).toHaveLength(100);
    expect(sem.linhas.some((l: any) => l.motivo === 'nota procurada')).toBe(false);

    // A busca no SERVIDOR, antes da página: acha a 101ª e a contagem é a da busca (antes: 101, e a tela dizia "Nada").
    const achou = await ler(s, t, { itemId: papel, busca: '  NOTA procurada ' }, loja);
    expect(achou.linhas.map((l: any) => l.motivo)).toEqual(['nota procurada']);
    expect(achou.contagens).toMatchObject({ todas: 1, entradas: 1, saidas: 0, ajustes: 0 });
    expect(achou.proximo).toBeNull();
    expect(achou.busca).toBe('NOTA procurada');

    // Sem acento e sem caixa; a busca segue em "Ver as mais antigas" (a página 2 só tem o que a busca acha).
    const p1 = await ler(s, t, { itemId: papel, busca: 'conferencia', limite: '60' }, loja);
    expect(p1.contagens.todas).toBe(100);
    expect(p1.linhas).toHaveLength(60);
    const p2 = await ler(s, t, { itemId: papel, busca: 'conferencia', limite: '60', antesDe: p1.proximo }, loja);
    expect(p2.linhas).toHaveLength(40);
    expect(p2.proximo).toBeNull();
    expect([...p1.linhas, ...p2.linhas].every((l: any) => /^Conferência /.test(l.motivo))).toBe(true);
    // Pelo título que a tela mostra; nada achado = contagem zero.
    expect((await ler(s, t, { itemId: papel, busca: 'lançada à mão' }, loja)).contagens.todas).toBe(101);
    expect((await ler(s, t, { itemId: papel, busca: 'nada disso' }, loja)).contagens.todas).toBe(0);
    // A busca conferida (V158): até 100 letras.
    await expect(ler(s, t, { itemId: papel, busca: 'x'.repeat(101) }, loja)).rejects.toMatchObject({ status: 400 });
  });

  it('EST-R1-104: a planilha traz TODAS as linhas do conjunto escolhido, com os mesmos filtros, sem depender das páginas', async () => {
    const { t, loja } = await empresa('Planilha');
    const s = svc();
    const copo = await insumo(t, 'Copo descartável');
    await centoEUm(t, loja, copo);

    // A 1ª página tem 100; a planilha (`todas=1`) leva as 101, na MESMA ordem e com as mesmas linhas das duas páginas.
    const p1 = await ler(s, t, { itemId: copo }, loja);
    const p2 = await ler(s, t, { itemId: copo, antesDe: p1.proximo }, loja);
    const tudo = await ler(s, t, { itemId: copo, todas: '1' }, loja);
    expect(tudo.linhas).toHaveLength(101); // antes: 100 (o `todas` não existia)
    expect(tudo.proximo).toBeNull();
    expect(tudo.linhas.map((l: any) => l.id)).toEqual([...p1.linhas, ...p2.linhas].map((l: any) => l.id));

    // Os mesmos filtros da tela: a busca que deixa 1 linha → a planilha leva 1 (antes: as 101 das páginas abertas); o tipo.
    const uma = await ler(s, t, { itemId: copo, todas: '1', busca: 'nota procurada' }, loja);
    expect(uma.linhas.map((l: any) => l.motivo)).toEqual(['nota procurada']);
    expect((await ler(s, t, { itemId: copo, todas: '1', tipo: 'saidas' }, loja)).linhas).toEqual([]);
    expect((await ler(s, t, { itemId: copo, todas: '1', desde: somarDias(hojeNaLoja(), 1) }, loja).catch((e: any) => e.status))).toBe(400);

    // O `todas` conferido (V158): só "1", e sem página.
    for (const ruim of [{ todas: 'sim' }, { todas: '1', limite: '50' }, { todas: '1', antesDe: p1.proximo }])
      await expect(ler(s, t, { itemId: copo, ...ruim }, loja)).rejects.toMatchObject({ status: 400 });
  });
});
