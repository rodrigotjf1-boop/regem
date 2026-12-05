import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 6 (01/12/2026) — a contagem, contra Postgres (TEST_PG_URL), com os números do auditor:
//  EST-R6-01: saldo 10; a lista A lê 9 às 10h; a lista B lê 8 às 10h10 e lança −2; B segue ABERTA (falta outro produto); A salva a
//             leitura antiga depois → a proteção da leitura mais nova olhava só as contagens CONCLUÍDAS, a base de A era 8 e A lançava
//             +1 (o saldo voltava a 9) com o aviso "Estoque ajustado pela contagem.".
//  EST-R6-03: a contagem aberta às 22h50 de 31/12 em Manaus e o 2º "Contar" às 23h30 → o dia era o de São Paulo (01/01) e a mesma
//             lista ganhava outra contagem no mesmo dia de Manaus (o bloco no fim do arquivo).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r6-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem, rodada 6: a leitura mais nova de uma contagem ABERTA também vale (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_lote', 'movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R6 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    return { t, quem, s: contagem() };
  }
  const loja = async (t: string, nome: string) =>
    (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
  const produto = async (t: string, nome: string) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [t, nome]))[0].id as string;
  const entrada = (t: string, itemId: string, qtd: number, unidadeId: string | null = null) =>
    q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'entrada', $4, 'teste', $5::timestamptz)`, [t, unidadeId, itemId, qtd, minutosAtras(120)]);
  const saldo = async (itemId: string, unidadeId: string | null = null) =>
    Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1 and ($2::uuid is null or unidade_id = $2::uuid)`, [itemId, unidadeId]))[0].s);
  const ajustesDaContagem = async (itemId: string) =>
    (await q(`select count(*)::int as n from movimento_estoque where item_id = $1 and motivo = 'contagem'`, [itemId]))[0].n as number;
  /** Abre a contagem da lista e a "recua" `minutos`: as leituras do teste caem dentro de [abertura, agora]. */
  async function abrir(s: ContagemService, t: string, listaId: string, quem: string, minutos: number, unidadeId: string | null = null) {
    const exec: any = await s.iniciarExecucao(t, listaId, quem, unidadeId);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(minutos)]);
    return exec.id as string;
  }
  /** O último aviso de gestão que a contagem mandou às telas. */
  const ultimoAviso = () => [...eventos.emit.mock.calls].reverse().find((c) => c[0] === 'kds.alerta.sistema')?.[1];

  /**
   * O cenário do auditor: saldo 10; A abre há 60 min e B (queijo + arroz) há 50 min; B lê o queijo há 20 min (10h10) e salva só ele,
   * ficando ABERTA por faltar o arroz. Devolve os ids para cada caso completar com a leitura atrasada de A (há 30 min = 10h).
   */
  async function bAbertaLeu8(o: { bAjusta?: boolean; bConclui?: boolean; lojaDeB?: 'mesma' | 'outra' } = {}) {
    const { t, quem, s } = await empresa();
    const loja1 = await loja(t, 'Loja 1');
    const loja2 = o.lojaDeB === 'outra' ? await loja(t, 'Loja 2') : loja1;
    const queijo = await produto(t, 'Queijo R6-01');
    const arroz = await produto(t, 'Arroz R6-01');
    for (const l of new Set([loja1, loja2])) for (const i of [queijo, arroz]) await entrada(t, i, 10, l);
    const la: any = await s.createLista(t, { nome: 'Lista A', recorrencia: 'avulsa', itemIds: [queijo] } as any, loja1);
    const lb: any = await s.createLista(t, { nome: 'Lista B', recorrencia: 'avulsa', itemIds: [queijo, arroz] } as any, loja2);
    const ea = await abrir(s, t, la.id, quem, 60, loja1);
    const eb = await abrir(s, t, lb.id, quem, 50, loja2);
    const itensDeB = [{ itemId: queijo, contado: 8, contadoEm: minutosAtras(20) }];
    if (o.bConclui) itensDeB.push({ itemId: arroz, contado: 10, contadoEm: minutosAtras(19) });
    const rb: any = await s.salvarContagem(t, eb, quem, { aplicarAjuste: o.bAjusta !== false, itens: itensDeB } as any);
    expect(rb).toMatchObject({ concluida: !!o.bConclui, faltam: o.bConclui ? 0 : 1 });
    return { t, quem, s, loja1, loja2, queijo, arroz, ea, eb };
  }

  it('EST-R6-01: B ABERTA lê 8 às 10h10 e lança −2; A lê 9 às 10h e salva depois → fica 8 e A pede recontagem (antes: +1, saldo 9)', async () => {
    const c = await bAbertaLeu8();
    expect(await saldo(c.queijo)).toBe(8);
    const corpoA = { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any;
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, corpoA);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(8); // antes: 9
    expect(await ajustesDaContagem(c.queijo)).toBe(1); // só o −2 de B
    expect(ultimoAviso().detalhe).not.toMatch(/Estoque ajustado pela contagem/); // antes: "Estoque ajustado pela contagem."
    expect(ultimoAviso().detalhe).toMatch(/pedem nova contagem/);
    // A leitura antiga fica no histórico, com o motivo gravado na linha.
    expect(await q(`select contado::float8 as c, recontar_motivo as m from contagem_item where execucao_id = $1`, [c.ea])).toEqual([{ c: 9, m: 'leitura_mais_nova' }]);

    // O REENVIO de A (a resposta se perdeu): o mesmo produto e o mesmo motivo, sem ajustar.
    const ra2: any = await c.s.salvarContagem(c.t, c.ea, c.quem, corpoA);
    expect(ra2).toMatchObject({ repetida: true, ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    // B termina o arroz depois: o queijo segue 8.
    const rb2: any = await c.s.salvarContagem(c.t, c.eb, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.arroz, contado: 10, contadoEm: minutosAtras(1) }] } as any);
    expect(rb2).toMatchObject({ concluida: true, ajustados: 0 });
    expect([await saldo(c.queijo), await saldo(c.arroz)]).toEqual([8, 10]);
  });

  it('EST-R6-01: B CONCLUÍDA (o controle do auditor) — o mesmo resultado: fica 8 e A pede recontagem', async () => {
    const c = await bAbertaLeu8({ bConclui: true });
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(8);
  });

  it('EST-R6-01: B ABERTA como CONFERÊNCIA SEM AJUSTE (lê 8, saldo segue 10) — a leitura de A, mais antiga e diferente, não ajusta: pede recontagem', async () => {
    const c = await bAbertaLeu8({ bAjusta: false });
    expect(await saldo(c.queijo)).toBe(10);
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(10); // antes: 9 (a mais antiga ajustava contra a conferência mais nova)
  });

  it('EST-R6-01: a MESMA quantidade (A também lê 8 às 10h) — nada a ajustar nem a reconferir, fica 8', async () => {
    const c = await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 8, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [] });
    expect(await saldo(c.queijo)).toBe(8);
  });

  it('EST-R6-01: o cliente SEM a hora (app antigo) — a leitura de A não desfaz a parcial de B: fica 8 e pede recontagem', async () => {
    const c = await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9 }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(8); // antes: 9
  });

  it('EST-R6-01: FILIAL distinta — a parcial aberta da loja 2 não trava a loja 1 (9 na loja 1, 8 na loja 2); outra empresa fica de fora', async () => {
    const c = await bAbertaLeu8({ lojaDeB: 'outra' });
    // Outra empresa com a mesma situação (uma parcial aberta mais nova) não entra na consulta.
    await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 1, recontar: [] });
    expect([await saldo(c.queijo, c.loja1), await saldo(c.queijo, c.loja2)]).toEqual([9, 8]);
  });

  it('EST-R6-01 (controle): a leitura de A MAIS NOVA que a parcial aberta de B (7 às 10h20) continua ajustando — a ordem de salvar não decide', async () => {
    const c = await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 7, contadoEm: minutosAtras(10) }] } as any);
    expect(ra).toMatchObject({ ajustados: 1, recontar: [] });
    expect(await saldo(c.queijo)).toBe(7);
  });
});

// EST-R6-03: o DIA DA LOJA ao abrir, retomar e mostrar a contagem — com a mesma régua do ajuste (`diaDaLojaDoEstoque`: a loja da lista;
// sem ela, a única loja da empresa). O relógio em 01/01/2027 02h50 UTC (22h50 de 31/12 em Manaus, 23h50 no Rio) e 03h30 UTC (23h30
// em Manaus; o Rio e São Paulo já em 01/01): o 2º "Contar" procurava a aberta de 01/01 (o dia de São Paulo), não achava a de 31/12 e
// abria OUTRA contagem da mesma lista no mesmo dia de Manaus. Só o relógio (`Date`) é simulado: os temporizadores do pg seguem.
const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];

descrever('contagem, rodada 6: o dia da LOJA ao abrir, retomar e mostrar a contagem (EST-R6-03, Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  const as = (iso: string) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date(iso) });
  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R6-03 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    return { t, quem, s: contagem() };
  }
  const lojaNoFuso = async (t: string, nome: string, fuso: string) =>
    (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, $3) returning id`, [t, nome, fuso]))[0].id as string;
  const produto = async (t: string, nome: string) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [t, nome]))[0].id as string;

  it('EST-R6-03: Manaus abre às 22h50 e o 2º terminal às 23h30 RETOMA a mesma (antes: outra, de 01/01); às 00h30 (04h30 UTC) abre a do dia novo; o Rio às 03h30 já abre a de 01/01', async () => {
    const { t, quem, s } = await empresa();
    const manaus = await lojaNoFuso(t, 'Loja Manaus', 'America/Manaus');
    const rio = await lojaNoFuso(t, 'Loja Rio', 'America/Sao_Paulo');
    const sal = await produto(t, 'Sal R6-03');
    const lm: any = await s.createLista(t, { nome: 'Diária Manaus', recorrencia: 'diaria', itemIds: [sal] } as any, manaus);
    const lr: any = await s.createLista(t, { nome: 'Diária Rio', recorrencia: 'diaria', itemIds: [sal] } as any, rio);
    as('2027-01-01T02:50:00Z');
    const m1: any = await s.iniciarExecucao(t, lm.id, quem, manaus);
    const r1: any = await s.iniciarExecucao(t, lr.id, quem, rio);
    expect([m1.data, r1.data]).toEqual(['2026-12-31', '2026-12-31']);
    as('2027-01-01T03:30:00Z');
    const m2: any = await s.iniciarExecucao(t, lm.id, quem, manaus); // o outro terminal toca "Contar"
    expect(m2.id).toBe(m1.id); // antes: outra contagem, gravada em 01/01
    expect(m2.data).toBe('2026-12-31');
    const r2: any = await s.iniciarExecucao(t, lr.id, quem, rio);
    expect(r2.id).not.toBe(r1.id); // o Rio já está em 01/01: a aberta de 31/12 não é retomada
    expect(r2.data).toBe('2027-01-01');
    as('2027-01-01T04:30:00Z'); // 00h30 de 01/01 em Manaus
    const m3: any = await s.iniciarExecucao(t, lm.id, quem, manaus);
    expect(m3.id).not.toBe(m1.id);
    expect(m3.data).toBe('2027-01-01');
    expect(await q(`select data::text as d from contagem_execucao where lista_id = $1 order by created_at`, [lm.id])).toEqual([{ d: '2026-12-31' }, { d: '2027-01-01' }]);
  });

  it('EST-R6-03: a filial ÚNICA (lista sem loja) em Manaus — concluída às 22h50 de 31/12, às 23h30 a lista segue "Em dia" (antes: "para hoje" pelo dia de São Paulo)', async () => {
    const { t, quem, s } = await empresa();
    await lojaNoFuso(t, 'Loja única Manaus', 'America/Manaus');
    const sal = await produto(t, 'Sal R6-03 loja única');
    const l: any = await s.createLista(t, { nome: 'Diária loja única', recorrencia: 'diaria', itemIds: [sal] } as any, null);
    as('2027-01-01T02:50:00Z');
    const e: any = await s.iniciarExecucao(t, l.id, quem, null);
    expect(e.data).toBe('2026-12-31');
    const r: any = await s.salvarContagem(t, e.id, quem, { aplicarAjuste: false, itens: [{ itemId: sal, contado: 3 }] } as any);
    expect(r).toMatchObject({ concluida: true });
    as('2027-01-01T03:30:00Z');
    const lista = (await s.listListas(t, null)).find((x: any) => x.id === l.id);
    expect(lista).toMatchObject({ ultimaContagem: '2026-12-31', previstaHoje: true, pendenteHoje: false }); // antes: pendenteHoje true
    // O 2º "Contar" na mesma noite de Manaus abre uma nova (a de 31/12 já concluiu) — com o dia 31/12, não 01/01.
    const e2: any = await s.iniciarExecucao(t, l.id, quem, null);
    expect(e2.data).toBe('2026-12-31'); // antes: 2027-01-01
  });

  it('EST-R6-03: o "Hora de contar" da lista sem loja na filial única de Manaus usa o relógio de Manaus (a mesma régua da tela)', async () => {
    const { t, s } = await empresa();
    await lojaNoFuso(t, 'Loja única Manaus 2', 'America/Manaus');
    const sal = await produto(t, 'Sal R6-03 aviso');
    const l: any = await s.createLista(t, { nome: 'Diária 23h20', recorrencia: 'diaria', hora: '23:20', itemIds: [sal] } as any, null);
    await q(`update contagem_lista set enviar_kds = true where id = $1`, [l.id]);
    eventos.emit.mockClear();
    await s.alertasContagem(new Date('2027-01-01T03:25:00Z')); // 23h25 de 31/12 em Manaus (00h25 de 01/01 em São Paulo)
    const avisos = eventos.emit.mock.calls.filter(([n, p]: any[]) => n === 'kds.alerta.sistema' && p?.tenantId === t).map(([, p]: any[]) => p.titulo);
    expect(avisos).toEqual(['Contagem: Diária 23h20']); // antes: nada (a janela era a de São Paulo, 23h55 → 00h25)
  });
});

// V136 / ERR-927 (achado de passagem da rodada 6): dentro de `db.transaction(tx)` a ABERTURA lia os saldos (`saldos`) e a GRAVAÇÃO
// lia a loja da lista e o movimento desde a abertura (`lojaDaLista`, `movimentoDesde`) por OUTRA conexão do pool, com a da
// transação presa (na abertura, com a lista travada; na gravação, com a contagem travada). Num pool de 2 conexões, três aberturas
// (ou três gravações) juntas nunca terminavam: as duas transações abertas esperavam uma conexão que nenhuma soltava — o mesmo
// desenho do DP-07 (`estoque-r2-concorrencia-pg.spec.ts`).
descrever('contagem, rodada 6: a abertura e a gravação usam só a conexão da transação (V136, Postgres real, pool de 2)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_lote', 'movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  /** Uma empresa com três listas avulsas, cada uma com o seu produto de saldo 10. */
  async function tresListas() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem V136 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    const s = new (ContagemService as any)(db, eventos, auditoria) as ContagemService;
    const itens: string[] = [];
    const listas: string[] = [];
    for (const n of ['a', 'b', 'c']) {
      const item = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [t, `Sal V136 ${n}`]))[0].id as string;
      await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, 'entrada', 10, 'teste', $3::timestamptz)`, [t, item, minutosAtras(120)]);
      const l: any = await s.createLista(t, { nome: `Avulsa V136 ${n}`, recorrencia: 'avulsa', itemIds: [item] } as any);
      itens.push(item);
      listas.push(l.id);
    }
    return { t, quem, s, itens, listas };
  }

  /** Roda as operações JUNTAS num pool de 2 conexões; se travar, recusa em 15 s e derruba as conexões presas. */
  async function noPoolDeDuas<T>(nome: string, operacoes: (s: ContagemService) => Promise<T>[]): Promise<T[]> {
    const app = `r6a-v136-${nome}-${randomUUID().slice(0, 6)}`;
    const pequeno = new Pool({ connectionString: URL_PG, max: 2, application_name: app });
    // A conexão ociosa derrubada no `finally` vira um 'error' do pool — sem ouvinte, o jest o acusaria no teste seguinte (DP-07). A
    // conexão PRESA numa transação (o código antigo) avisa no próprio cliente: o ouvinte vai em cada um ("Unhandled error" sem ele).
    pequeno.on('error', () => undefined);
    pequeno.on('connect', (c) => c.on('error', () => undefined));
    const s = new (ContagemService as any)(drizzle(pequeno, { schema }), eventos, auditoria) as ContagemService;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    try {
      const travou = new Promise<never>((_, rej) => {
        prazo = setTimeout(() => rej(new Error('o pool travou: as transações esperam uma conexão que nenhuma solta')), 15_000);
      });
      return await Promise.race([Promise.all(operacoes(s)), travou]);
    } finally {
      if (prazo) clearTimeout(prazo);
      await q(`select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1`, [app]).catch(() => undefined);
      // Com clientes presos (o código antigo), o `end()` esperaria por eles para sempre e o teste só caía no prazo do jest (120 s):
      // no máximo 2 s, e a falha é a do "o pool travou".
      await Promise.race([pequeno.end().catch(() => undefined), new Promise((ok) => setTimeout(ok, 2_000))]);
    }
  }

  it('V136: três "Contar" juntos num pool de 2 conexões terminam — os saldos da abertura são lidos pela transação', async () => {
    const { t, quem, listas } = await tresListas();
    const abertas: any[] = await noPoolDeDuas('abrir', (s) => listas.map((l) => s.iniciarExecucao(t, l, quem))); // antes: travava
    expect(new Set(abertas.map((e) => e.id)).size).toBe(3);
    for (const e of abertas) expect(e.itens.map((i: any) => Number(i.saldoSistema))).toEqual([10]);
  });

  it('V136: três gravações com ajuste juntas num pool de 2 conexões terminam — a loja e o movimento são lidos pela transação', async () => {
    const { t, quem, s, itens, listas } = await tresListas();
    const execs: string[] = [];
    for (const l of listas) {
      const e: any = await s.iniciarExecucao(t, l, quem);
      await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [e.id, minutosAtras(60)]);
      execs.push(e.id);
    }
    const r: any[] = await noPoolDeDuas('salvar', (sp) =>
      execs.map((e, i) => sp.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: itens[i], contado: 8, contadoEm: minutosAtras(5) }] } as any)),
    ); // antes: travava
    expect(r.map((x) => [x.ajustados, x.concluida])).toEqual([[1, true], [1, true], [1, true]]);
    for (const i of itens)
      expect(Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [i]))[0].s)).toBe(8);
  });
});
