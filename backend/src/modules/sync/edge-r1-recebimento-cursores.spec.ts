import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import 'reflect-metadata';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE (PDF 345cb252, 07/12/2026) — FRENTE A, o recebimento (pull) e os cursores, do lado da NUVEM e da
// RECONCILIAÇÃO (o lado do servidor da loja, EDGE-R1-117, está em `edge-r1-recebimento-daemon.spec.ts`):
//  • EDGE-R1-118: a tabela lida VAZIA e sem posição própria não ganhava cursor; a posição de outra tabela (o piso global, o
//    `proximoCursor`) passava a valer para ela. O setor cadastrado logo depois da leitura dela (e a função ligada a ele, 20 ms
//    depois, já lida) ficava atrás do piso: a função chegava, o setor nunca.
//  • EDGE-R1-120: "pular a tabela sem mudança" comparava o marcador e o cursor como TEXTO — o texto do timestamptz sai no fuso
//    da SESSÃO. Cursor lido em UTC, edição e leitura em America/Sao_Paulo: a edição confirmada parecia anterior ao cursor.
//  • EDGE-R1-132: a coluna que chegava com a reconciliação já paginada entrava na tarefa aberta, a leitura seguia do cursor
//    (1.000) e a tarefa fechava: só a última linha recebia a coluna nova.
// A nuvem é o `SyncService` de verdade sobre o banco do teste (cada caso com a sua empresa); a reconciliação é o módulo do
// servidor da loja (avaliado como texto, como o `push-ritmo.spec`) com um esquema só deste arquivo como banco da loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-recebimento-cursores.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const EPOCA = '1970-01-01T00:00:00Z';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

// O pool da nuvem com um GANCHO depois de cada consulta: o Drizzle chama `pool.query(config, params)`; o gancho recebe o texto
// da consulta e roda ANTES de o `SyncService` ver a resposta (o "logo depois de o servidor ler a tabela").
function comGancho(pool: Pool, gancho: { fn: ((texto: string) => Promise<void>) | null }): Pool {
  return new Proxy(pool, {
    get(alvo, prop) {
      if (prop === 'query') {
        return (...args: any[]) => {
          const r = (alvo.query as any)(...args);
          const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
          if (!r || typeof r.then !== 'function') return r;
          return r.then(async (x: any) => {
            if (gancho.fn) await gancho.fn(texto);
            return x;
          });
        };
      }
      const v = Reflect.get(alvo, prop, alvo);
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
}

// ── EDGE-R1-118 ────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('EDGE-R1-118: a tabela lida vazia guarda o ponto de onde foi lida', () => {
  let nuvem: Pool;
  let svc: SyncService;
  const gancho: { fn: ((texto: string) => Promise<void>) | null } = { fn: null };
  const T = randomUUID();
  const LOJA = randomUUID();

  beforeAll(async () => {
    nuvem = new Pool({ connectionString: URL_PG, max: 4 });
    svc = new SyncService(drizzle(comGancho(nuvem, gancho), { schema }) as any);
    await nuvem.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-118')`, [T]);
    await nuvem.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja R1-118')`, [LOJA, T]);
  });

  afterAll(async () => {
    gancho.fn = null;
    await nuvem?.query(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await nuvem?.end().catch(() => undefined);
  });

  it('o setor cadastrado logo depois da leitura vazia chega na consulta seguinte, mesmo com o piso global depois dele', async () => {
    const setorId = randomUUID();
    const funcaoId = randomUUID();
    let disparou = false;
    // Logo depois de o servidor LER a tabela de setores (vazia): o setor Chapa e, 20 ms depois, a função Chapeiro ligada a ele.
    gancho.fn = async (texto) => {
      if (disparou || !/from "setor"/.test(texto)) return;
      disparou = true;
      await nuvem.query(`insert into setor (id, tenant_id, unidade_id, nome) values ($1, $2, $3, 'Chapa')`, [setorId, T, LOJA]);
      await espera(20);
      await nuvem.query(`insert into funcao (id, tenant_id, setor_id, nome) values ($1, $2, $3, 'Chapeiro')`, [funcaoId, T, setorId]);
    };
    // A carga inicial (o servidor da loja sem posição nenhuma).
    const r1: any = await svc.pull(T, EPOCA, {}, LOJA, null);
    gancho.fn = null;
    expect(disparou).toBe(true);
    expect(r1.tabelas.setor).toEqual([]);
    expect(r1.tabelas.funcao.map((x: any) => x.id)).toEqual([funcaoId]);
    // O piso global (o maior instante visto, que o servidor da loja grava em `pull_cursor`) já passou do setor.
    const setorTs = (await nuvem.query(`select updated_at::text as t from setor where id = $1`, [setorId])).rows[0].t;
    const pisoDepois = (await nuvem.query(`select $1::timestamptz > $2::timestamptz as d`, [r1.proximoCursor, setorTs])).rows[0].d;
    expect(pisoDepois).toBe(true);

    // As três consultas seguintes, como o servidor da loja faz (`aplicarPull`: mescla os cursores devolvidos e grava o piso).
    let cursores: Record<string, string> = { ...r1.cursores };
    let desde: string = r1.proximoCursor;
    const setoresPorConsulta: string[][] = [];
    for (let i = 0; i < 3; i++) {
      const r: any = await svc.pull(T, desde, cursores, LOJA, null);
      setoresPorConsulta.push(r.tabelas.setor.map((x: any) => x.id));
      cursores = { ...cursores, ...r.cursores };
      if (r.proximoCursor) desde = r.proximoCursor;
    }
    // antes: as três sem o setor (a posição da função valia também para a tabela de setores)
    expect(setoresPorConsulta[0]).toEqual([setorId]);
    expect(setoresPorConsulta[1]).toEqual([]);
    expect(setoresPorConsulta[2]).toEqual([]);
    // e a tabela tem agora a posição PRÓPRIA (a do setor), não a da função
    expect(String(cursores.setor)).toMatch(new RegExp(`\\|${setorId}$`));

    // Controle: a consulta desde a origem traz os dois.
    const desdeAOrigem: any = await svc.pull(T, EPOCA, {}, LOJA, null);
    expect(desdeAOrigem.tabelas.setor.map((x: any) => x.id)).toEqual([setorId]);
    expect(desdeAOrigem.tabelas.funcao.map((x: any) => x.id)).toEqual([funcaoId]);
  });
});

// ── EDGE-R1-120 ────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('EDGE-R1-120: o fuso da sessão não esconde a edição confirmada', () => {
  let utc: Pool;
  let sp: Pool;
  const T = randomUUID();
  const LOJA = randomUUID();
  const SETOR = randomUUID();

  beforeAll(async () => {
    utc = new Pool({ connectionString: URL_PG, max: 2, options: '-c timezone=UTC' });
    sp = new Pool({ connectionString: URL_PG, max: 2, options: '-c timezone=America/Sao_Paulo' });
    await utc.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-120')`, [T]);
    await utc.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja R1-120')`, [LOJA, T]);
    await utc.query(`insert into setor (id, tenant_id, unidade_id, nome) values ($1, $2, $3, 'Cozinha')`, [SETOR, T, LOJA]);
  });

  afterAll(async () => {
    await utc?.query(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await utc?.end().catch(() => undefined);
    await sp?.end().catch(() => undefined);
  });

  it('cursor lido em UTC, edição e leitura em America/Sao_Paulo: a edição desce na primeira consulta', async () => {
    const naUtc = new SyncService(drizzle(utc, { schema }) as any);
    const emSp = new SyncService(drizzle(sp, { schema }) as any);
    // A leitura do setor com a conexão em UTC.
    const r1: any = await naUtc.pull(T, EPOCA, {}, LOJA, null);
    expect(r1.tabelas.setor.map((x: any) => x.id)).toEqual([SETOR]);
    let cursores: Record<string, string> = { ...r1.cursores };
    let desde: string = r1.proximoCursor;
    expect(String(cursores.setor)).toMatch(/\+00\|/); // o texto do cursor saiu no fuso da sessão (UTC)
    const cursorDoSetor = cursores.setor;

    // A edição do nome, numa sessão em America/Sao_Paulo (o gatilho carimba `updated_at` e o marcador com `now()`).
    await sp.query(`update setor set nome = 'Cozinha quente' where id = $1`, [SETOR]);
    // O Postgres confirma: o marcador é POSTERIOR ao cursor.
    const posterior = (await sp.query(
      `select max(mudou_em) > split_part($2, '|', 1)::timestamptz as d from sync_marcador where tenant_id = $1 and tabela = 'setor'`,
      [T, cursorDoSetor],
    )).rows[0].d;
    expect(posterior).toBe(true);

    // Dois pedidos de sync com a sessão em America/Sao_Paulo.
    const r2: any = await emSp.pull(T, desde, cursores, LOJA, null);
    // antes: zero edições e a posição mantida (o texto "…-03" do marcador vinha antes do texto "…+00" do cursor)
    expect(r2.tabelas.setor.map((x: any) => x.nome)).toEqual(['Cozinha quente']);
    expect(r2.cursores.setor).not.toBe(cursorDoSetor);
    cursores = { ...cursores, ...r2.cursores };
    if (r2.proximoCursor) desde = r2.proximoCursor;
    const r3: any = await emSp.pull(T, desde, cursores, LOJA, null);
    expect(r3.tabelas.setor).toEqual([]);
    cursores = { ...cursores, ...r3.cursores };
    if (r3.proximoCursor) desde = r3.proximoCursor;
    // De volta a UTC: nada a mais (a edição já desceu, uma vez só).
    const r4: any = await naUtc.pull(T, desde, cursores, LOJA, null);
    expect(r4.tabelas.setor).toEqual([]);
  });

  it('o marcador anterior ao cursor pula a tabela sem consultá-la; o igual ao cursor não pula (nas duas sessões)', async () => {
    // Um setor com a versão 1 h à frente (gravada pela loja com o relógio adiantado): o cursor fica nele e o marcador (o
    // `now()` da gravação) é ANTERIOR ao cursor — a tabela não tem nada depois do que o servidor já tem.
    await utc.query(
      `insert into setor (id, tenant_id, unidade_id, nome, updated_at) values ($1, $2, $3, 'Estoque', now() + interval '1 hour')`,
      [randomUUID(), T, LOJA],
    );
    const naUtc = new SyncService(drizzle(utc, { schema }) as any);
    const r1: any = await naUtc.pull(T, EPOCA, {}, LOJA, null);
    expect(r1.tabelas.setor.map((x: any) => x.nome).sort()).toEqual(['Cozinha quente', 'Estoque']);
    const cursores = { ...r1.cursores };
    for (const pool of [utc, sp]) {
      const vistas: string[] = [];
      const espiao = new SyncService(drizzle(comGancho(pool, { fn: async (t) => void vistas.push(t) }), { schema }) as any);
      const r: any = await espiao.pull(T, r1.proximoCursor, cursores, LOJA, null);
      expect(r.tabelas.setor).toEqual([]);
      expect(r.cursores.setor).toBe(cursores.setor);
      expect(vistas.some((t) => /from "setor"/.test(t))).toBe(false); // pulada sem consultar
      // a loja tem o marcador IGUAL ao cursor (a mesma gravação): na igualdade NÃO pula — antes, em America/Sao_Paulo, o texto
      // "…-03" do marcador vinha antes do "…+00" do cursor e a tabela era pulada também aqui
      expect(vistas.some((t) => /from "unidade"/.test(t))).toBe(true);
    }
  });
});
