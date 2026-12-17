import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CampanhaService } from './campanha.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CAMPANHAS — auditoria de Promoções R1 (04/12/2026), contra o Postgres real (TEST_PG_URL):
//  • PROMO-R1-16: o cupom automático de 1 dia criado às 22h de São Paulo vale até o dia SEGUINTE da loja (a conta era em UTC);
//  • PROMO-R1-17: o cadastro recusa só o início ou só o fim; a lista diz "ativa" pela madrugada do dia em que a faixa começou;
//  • PROMO-R1-18: a Recuperação com −1 (ou 0, ou vazio) dias é recusada na prévia e no criar — antes, ia para todos;
//  • PROMO-R1-19: a quebra do teste A/B conta envios e cliques por envio e só atribui pedido a envio que SAIU.
// O banco do CI é o de uma loja: as tabelas só da nuvem (campanha, envio, exclusão) sobem num schema SÓ DESTE TESTE (LIC-088);
// a sessão em UTC, como a nuvem (V46).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('campanha-promo-r1-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

/** Só o relógio é falso: os temporizadores do `pg` seguem os de verdade. */
const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];

descrever('campanhas: calendário, público e resultados (PROMO-R1-16 a 19)', () => {
  const SCHEMA = `teste_camp_promo_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let admin: Pool;
  let pool: Pool;
  let svc: CampanhaService;
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  beforeAll(async () => {
    admin = new Pool({ connectionString: URL_PG });
    await admin.query(`create schema ${SCHEMA}`);
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public -c timezone=UTC` });
    await pool.query(`
      create table ${SCHEMA}.marketing_optout (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null, telefone text not null,
        cliente_id uuid, motivo text, criado_em timestamptz not null default now());
      create table ${SCHEMA}.campanha (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null, criado_por uuid, segmento text not null,
        mensagem text not null, intervalo_seg integer not null default 7, teto_dia integer, total integer not null default 0,
        enviados integer not null default 0, falhas integer not null default 0, status text not null default 'enviando',
        instancia_tipo text not null default 'loja', tipo text not null default 'avulsa', link text, imagem_ref text,
        dias_semana jsonb, hora_inicio time, hora_fim time, teto_semana integer, teto_mes integer, cupom_codigo text,
        agendada boolean not null default false, inicia_em timestamptz, termina_em timestamptz, template_nome text,
        template_idioma text, template_vars jsonb, mensagem_b text, cliques integer not null default 0, clube_premio_id uuid,
        criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now());
      create table ${SCHEMA}.campanha_envio (
        id uuid primary key default gen_random_uuid(), campanha_id uuid not null, tenant_id uuid not null, cliente_id uuid,
        telefone text not null, status text not null default 'pendente', erro text, enviado_em timestamptz,
        variante text, clicou boolean not null default false, clicado_em timestamptz);`);
    const db: any = drizzle(pool, { schema });
    const numeros = { resolver: async () => ({ provedor: 'evolution', instancia: 'loja-1' }) };
    const cloud = { limiteEnvio: async () => null };
    svc = new CampanhaService(db, {} as any, numeros as any, cloud as any);
  });

  afterAll(async () => {
    jest.useRealTimers();
    await pool?.end();
    if (!admin) return;
    for (const t of empresas) {
      for (const tab of ['pedido_externo', 'cupom', 'cliente']) await admin.query(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await admin.query(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await admin.query(apagarEsquemaDeTeste(SCHEMA));
    await admin.end();
  });

  async function empresa() {
    const [{ id }] = (await admin.query(`insert into empresa (nome) values ('Teste campanhas PROMO-R1') returning id`)).rows;
    empresas.push(id);
    return id as string;
  }
  /** Um cliente com o último pedido há `dias` dias (null = nunca pediu). */
  const cliente = async (t: string, nome: string, tel: string, dias: number | null, o: { optOut?: boolean } = {}) =>
    (
      await admin.query(
        `insert into cliente (tenant_id, nome, telefone, ultimo_pedido_em, opt_out_marketing)
         values ($1, $2, $3, case when $4::int is null then null else now() - make_interval(days => $4::int) end, $5) returning id`,
        [t, nome, tel, dias, o.optOut ?? false],
      )
    ).rows[0].id as string;
  const pedido = (t: string, clienteId: string, total: number, horasAtras: number, o: { canal?: string; status?: string } = {}) =>
    admin.query(
      `insert into pedido_externo (tenant_id, canal, cliente_id, total, status, criado_em)
       values ($1, $2, $3, $4, $5, now() - make_interval(hours => $6::int))`,
      [t, o.canal ?? 'cardapio', clienteId, total, o.status ?? 'concluido', horasAtras],
    );
  const MSG = { tipo: 'avulsa', mensagem: 'Sentimos sua falta! Responda SAIR para não receber.' };

  it('PROMO-R1-16: às 22h de 04/12 em São Paulo, o cupom automático de 1 dia vale até 05/12 (não 06/12)', async () => {
    const t = await empresa();
    const codigo = `NOITE${randomUUID().slice(0, 6).toUpperCase()}`;
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2026-12-05T01:00:00Z') }); // 04/12 22h em SP
    try {
      await svc.criar(t, null, null, { ...MSG, tipo: 'cupom', segmento: 'todos', criarCupom: true, cupomCodigo: codigo, cupomValor: 10, cupomDuracaoDias: 1 });
    } finally {
      jest.useRealTimers();
    }
    expect(await q(`select validade::text as validade from cupom where tenant_id = $1 and codigo = $2`, [t, codigo])).toEqual([{ validade: '2026-12-05' }]);
  });

  it('PROMO-R1-16: a duração 0 ou negativa é recusada antes de criar o cupom e a campanha', async () => {
    const t = await empresa();
    for (const dias of [0, -1, 1.5]) {
      const codigo = `RUIM${randomUUID().slice(0, 6).toUpperCase()}`;
      await expect(
        svc.criar(t, null, null, { ...MSG, tipo: 'cupom', segmento: 'todos', criarCupom: true, cupomCodigo: codigo, cupomValor: 10, cupomDuracaoDias: dias }),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(await q(`select count(*)::int as n from cupom where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
    expect(await q(`select count(*)::int as n from campanha where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
  });

  it('PROMO-R1-18: a Recuperação conta só quem não pede há N dias; −1, 0 e vazio são recusados na prévia e no criar', async () => {
    const t = await empresa();
    const ana = await cliente(t, 'Ana Antiga', '21987650001', 60); // não pede há 60 dias: entra
    await cliente(t, 'Beto Recente', '21987650002', 1); // comprou ontem: fica de fora
    await cliente(t, 'Cris Saiu', '21987650003', 60, { optOut: true }); // pediu para sair
    const davi = await cliente(t, 'Davi iFood', '21987650004', 60); // só pediu pelo iFood (marketplace)
    await pedido(t, davi, 40, 24 * 60, { canal: 'ifood' });
    await cliente(t, 'Edu Nunca', '21987650005', null); // nunca pediu

    expect(await svc.previa(t, 'recuperacao', 45)).toMatchObject({ total: 1 });
    expect(await svc.previa(t, 'recuperacao', '45')).toMatchObject({ total: 1 }); // como vem da consulta da tela
    for (const ruim of [-1, '-1', 0, '0', '', undefined, 2.5, 'abc'])
      await expect(svc.previa(t, 'recuperacao', ruim)).rejects.toMatchObject({ status: 400 });

    await expect(svc.criar(t, null, null, { ...MSG, segmento: 'recuperacao', recuperacaoDias: -1 })).rejects.toMatchObject({ status: 400 });
    expect(await q(`select count(*)::int as n from campanha where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
    const r = await svc.criar(t, null, null, { ...MSG, segmento: 'recuperacao', recuperacaoDias: 45 });
    expect(r.total).toBe(1);
    expect(await q(`select cliente_id from campanha_envio where campanha_id = $1`, [r.id])).toEqual([{ cliente_id: ana }]);
  });

  it('PROMO-R1-17: só o início ou só o fim é recusado antes de gravar (nem campanha nem cupom)', async () => {
    const t = await empresa();
    await cliente(t, 'Ana Agenda', '21987651001', 3);
    const codigo = `AGENDA${randomUUID().slice(0, 6).toUpperCase()}`;
    const base = { ...MSG, tipo: 'cupom', segmento: 'todos', agendada: true, diasSemana: [5], criarCupom: true, cupomCodigo: codigo, cupomValor: 10, cupomDuracaoDias: 3 };
    await expect(svc.criar(t, null, null, { ...base, horaInicio: '19:00', horaFim: null })).rejects.toThrow('Informe também o horário de fim');
    await expect(svc.criar(t, null, null, { ...base, horaInicio: null, horaFim: '23:00' })).rejects.toThrow('Informe também o horário de início');
    expect(await q(`select count(*)::int as n from campanha where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
    expect(await q(`select count(*)::int as n from cupom where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
    // Os dois vazios (o dia todo) e os dois preenchidos passam.
    await svc.criar(t, null, null, { ...base, cupomCodigo: `${codigo}A`, horaInicio: null, horaFim: null });
    await svc.criar(t, null, null, { ...base, cupomCodigo: `${codigo}B`, horaInicio: '22:00', horaFim: '02:00' });
    expect(await q(`select hora_inicio::text as i, hora_fim::text as f from campanha where tenant_id = $1 order by criado_em, hora_inicio nulls first`, [t])).toEqual([
      { i: null, f: null },
      { i: '22:00:00', f: '02:00:00' },
    ]);
  });

  it('PROMO-R1-17: a lista diz "ativa" na madrugada de sábado da campanha de sexta 22h–2h e "aguardando" na madrugada de sexta', async () => {
    const t = await empresa();
    await cliente(t, 'Ana Sexta', '21987652001', 3);
    const r = await svc.criar(t, null, null, { ...MSG, segmento: 'todos', agendada: true, diasSemana: [5], horaInicio: '22:00', horaFim: '02:00' });
    const estado = async (iso: string) => {
      svc.relogio = () => new Date(iso);
      return ((await svc.listar(t)) as any[]).find((c) => c.id === r.id)?.estado;
    };
    try {
      expect(await estado('2026-12-05T04:00:00Z')).toBe('ativa'); // sábado 1h em SP
      expect(await estado('2026-12-05T02:00:00Z')).toBe('ativa'); // sexta 23h em SP
      expect(await estado('2026-12-04T04:00:00Z')).toBe('aguardando'); // sexta 1h em SP: a madrugada da faixa de quinta
    } finally {
      svc.relogio = () => new Date();
    }
  });

  it('PROMO-R1-19: o A/B conta 1 envio, 1 clique e 2 pedidos na A; e 0 pedido na B (o envio que falhou não atribui)', async () => {
    const t = await empresa();
    const [{ id: camp }] = await q(
      `insert into campanha (tenant_id, segmento, mensagem, mensagem_b, status, total, enviados, falhas, cliques)
       values ($1, 'todos', 'Mensagem A', 'Mensagem B', 'concluida', 3, 2, 1, 1) returning id`,
      [t],
    );
    const a = await cliente(t, 'Ana Variante A', '21987653001', 1);
    const b1 = await cliente(t, 'Beto Variante B', '21987653002', 30);
    const b2 = await cliente(t, 'Cris Falhou', '21987653003', 1);
    const envio = (c: string, tel: string, variante: string, status: string, clicou = false) =>
      q(
        `insert into campanha_envio (campanha_id, tenant_id, cliente_id, telefone, variante, status, enviado_em, clicou)
         values ($1, $2, $3, $4, $5, $6, now() - interval '2 days', $7)`,
        [camp, t, c, tel, variante, status, clicou],
      );
    await envio(a, '21987653001', 'A', 'enviado', true);
    await envio(b1, '21987653002', 'B', 'enviado');
    await envio(b2, '21987653003', 'B', 'falha'); // a tentativa que falhou também grava o enviado_em
    await pedido(t, a, 30, 24);
    await pedido(t, a, 20, 20);
    await pedido(t, a, 99, 22, { status: 'cancelado' }); // cancelado não conta
    await pedido(t, b2, 50, 24); // comprou, mas a mensagem não saiu

    const m: any = await svc.metricas(t, camp);
    expect(m.ab).toEqual([
      { variante: 'A', enviados: 1, cliques: 1, pedidos: 2 },
      { variante: 'B', enviados: 1, cliques: 0, pedidos: 0 },
    ]);
    // O total segue o mesmo critério: os pedidos distintos de quem recebeu um envio que saiu.
    expect({ pedidos: m.pedidos, valor: m.valor }).toEqual({ pedidos: 2, valor: 50 });
    const somaDasVariantes = m.ab.reduce((s: number, v: any) => s + v.pedidos, 0);
    expect(somaDasVariantes).toBe(m.pedidos);
  });
});
