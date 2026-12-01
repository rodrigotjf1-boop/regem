import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Client, Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE, RODADA 4 (30/11/2026) — FRENTE A (sincronização), no daemon de verdade.
//  • EDGE-R4-01: o pagamento de R$ 17 chega ANTES do pedido e vai para a fila de órfãos; a página seguinte traz a EXCLUSÃO dele
//    (zero linhas apagadas: ele não estava na tabela) e a cópia continuava na fila; quando o pedido chegava, a loja INSERIA o
//    pagamento já excluído. Agora a exclusão tira da fila a cópia pendente (pela ordem dos eventos: a recriação posterior fica).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r4-sync.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(180_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';

// O BANCO DA LOJA deste arquivo: um banco novo com as migrations do instalador. O daemon mexe no `sync_state` e na `sync_fila`
// (sem empresa): no banco DIVIDIDO do CI, outra spec apagaria e regravaria o mesmo estado ao mesmo tempo (ERR-329/ERR-451/ERR-990).
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const NOME_LOJA = `regem_edge_r4_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
let lojaCriada = false;

async function noBancoGeral(sql: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

if (URL_PG) {
  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME_LOJA}"`);
    lojaCriada = true;
    const mig = await new Promise<{ codigo: number; saida: string }>((resolve) => {
      const p = spawn(process.execPath, [APLICAR], {
        env: { ...process.env, DATABASE_URL: URL_LOJA, EDGE_MODE: 'true' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let saida = '';
      p.stdout.on('data', (d) => (saida += d));
      p.stderr.on('data', (d) => (saida += d));
      p.on('close', (codigo) => resolve({ codigo: codigo ?? -1, saida }));
    });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
  }, 300_000);

  afterAll(async () => {
    if (lojaCriada) await noBancoGeral(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
  });
}

function rodarDaemon(modo: '--descarregar' | '--um-ciclo', cloud: string, extra: Record<string, string> = {}): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, modo], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_LOJA,
        DATABASE_URL: URL_LOJA,
        CLOUD_API: cloud,
        SYNC_TOKEN: 'token-do-servidor',
        SYNC_FETCH_RETRIES: '1',
        SYNC_PUSH_LIMITE_MS: '1500',
        EDGE_UNIDADE_ID: '',
        ...extra,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), 150_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

/** Nuvem falsa do recebimento: cada `GET /sync/pull` entrega a próxima página da lista (depois da última, nada). */
async function nuvemDePaginas(paginas: any[]): Promise<{ srv: Server; url: string; entregues: () => number }> {
  let i = 0;
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      const json = (status: number, corpo: any) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      if (caminho === '/sync/pull') return json(200, i < paginas.length ? paginas[i++] : { tabelas: {}, cursores: {} });
      if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`, entregues: () => i };
}

descrever('EDGE-R4-01: a exclusão vinda da nuvem tira da fila a cópia que esperava o pai', () => {
  const pool = new Pool({ connectionString: URL_LOJA });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let empresa = '';

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste EDGE-R4-01') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    await q(`delete from sync_state where chave in ('reconciliacao', 'pull_cursores')`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    // O envio não é o assunto: todas as tabelas com o cursor no fim (nada sobe).
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  const pagamento = (pedido: string, criadoEm: string) => ({
    id: randomUUID(), tenant_id: empresa, pedido_externo_id: pedido, forma: 'dinheiro', forma_pagamento_id: null, valor: '17.00', created_at: criadoEm,
  });
  const pedidoDe = (id: string, em: string) => ({
    id, tenant_id: empresa, canal: 'ifood', tipo: 'entrega', status: 'concluido', total: '17.00', itens: [], criado_em: em, updated_at: em,
  });
  const exclusao = (registro: string, em: string) => ({
    id: randomUUID(), tenant_id: empresa, tabela: 'pedido_externo_pagamento', registro_id: registro, created_at: em,
  });
  const naFila = async (id: string) =>
    (await q(`select tipo from sync_fila where registro_id = $1 order by tipo`, [id])).map((x: any) => x.tipo as string);
  const pagamentoGravado = async (id: string) =>
    (await q(`select valor::float8 as v from pedido_externo_pagamento where id = $1`, [id])).map((x: any) => x.v as number);
  const cursores = async () => JSON.parse((await q(`select valor from sync_state where chave = 'pull_cursores'`))[0]?.valor ?? '{}');

  it('o pagamento excluído enquanto esperava o pedido NÃO reaparece quando o pedido chega (o1 → o2 → o3)', async () => {
    const pedido = randomUUID();
    const pag = pagamento(pedido, '2026-11-30T15:00:00.000Z');
    const paginas = [
      { tabelas: { pedido_externo_pagamento: [pag] }, cursores: { pedido_externo_pagamento: `2026-11-30T15:00:00.000Z|${pag.id}` } },
      { tabelas: { sync_exclusao: [exclusao(pag.id, '2026-11-30T15:01:00.000Z')] }, cursores: { sync_exclusao: `2026-11-30T15:01:00.000Z|o2-${pag.id}` } },
      { tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T15:02:00.000Z')] }, cursores: { pedido_externo: `2026-11-30T15:02:00.000Z|${pedido}` } },
    ];
    const nuvem = await nuvemDePaginas(paginas);
    try {
      const o1 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(o1.codigo).toBe(0);
      expect(await naFila(pag.id)).toEqual(['orfao']); // chegou antes do pedido: espera o pai
      const o2 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(o2.codigo).toBe(0);
      expect((await cursores()).sync_exclusao).toBe(paginas[1].cursores.sync_exclusao);
      expect(await naFila(pag.id)).toEqual([]); // antes: a cópia continuava na fila ('orfao')
      const o3 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(o3.codigo).toBe(0);
      expect(nuvem.entregues()).toBe(3);
      expect(await q(`select 1 from pedido_externo where id = $1`, [pedido])).toHaveLength(1); // o pedido chegou
      expect(await pagamentoGravado(pag.id)).toEqual([]); // antes: [17] — o pagamento excluído entrava
    } finally {
      nuvem.srv.close();
    }
  });

  it('controle: o pagamento JÁ gravado some ao receber a exclusão', async () => {
    const pedido = randomUUID();
    const pag = pagamento(pedido, '2026-11-30T16:00:00.000Z');
    const nuvem = await nuvemDePaginas([
      {
        tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T16:00:00.000Z')], pedido_externo_pagamento: [pag] },
        cursores: { pedido_externo: `2026-11-30T16:00:00.000Z|${pedido}`, pedido_externo_pagamento: `2026-11-30T16:00:00.000Z|${pag.id}` },
      },
      { tabelas: { sync_exclusao: [exclusao(pag.id, '2026-11-30T16:01:00.000Z')] }, cursores: { sync_exclusao: `2026-11-30T16:01:00.000Z|c-${pag.id}` } },
    ]);
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await pagamentoGravado(pag.id)).toEqual([17]);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await pagamentoGravado(pag.id)).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('a recriação POSTERIOR à exclusão (versão mais nova) continua na fila e entra quando o pedido chega', async () => {
    const pedido = randomUUID();
    // A cópia que espera é de DEPOIS da exclusão (a linha voltou a existir na nuvem): a exclusão mais velha não a apaga.
    const pag = pagamento(pedido, '2026-11-30T17:05:00.000Z');
    const nuvem = await nuvemDePaginas([
      { tabelas: { pedido_externo_pagamento: [pag] }, cursores: { pedido_externo_pagamento: `2026-11-30T17:05:00.000Z|${pag.id}` } },
      { tabelas: { sync_exclusao: [exclusao(pag.id, '2026-11-30T17:00:00.000Z')] }, cursores: { sync_exclusao: `2026-11-30T17:00:00.000Z|r-${pag.id}` } },
      { tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T17:06:00.000Z')] }, cursores: { pedido_externo: `2026-11-30T17:06:00.000Z|${pedido}` } },
    ]);
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await naFila(pag.id)).toEqual(['orfao']);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await pagamentoGravado(pag.id)).toEqual([17]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('retomada depois de uma queda no meio da página da exclusão: nada pela metade, e a exclusão volta a valer', async () => {
    const pedido = randomUUID();
    const pag = pagamento(pedido, '2026-11-30T18:00:00.000Z');
    const ex = exclusao(pag.id, '2026-11-30T18:01:00.000Z');
    const paginaDaExclusao = (cursor: string) => ({ tabelas: { sync_exclusao: [ex] }, cursores: { sync_exclusao: cursor } });
    // A "queda": a gravação do cursor desta página falha DEPOIS de a exclusão ter sido aplicada na transação.
    await q(`create or replace function zz_queda_r401() returns trigger language plpgsql as $$
             begin
               if new.chave = 'pull_cursores' and new.valor like '%QUEDA-R401%' then
                 raise exception 'queda simulada no meio da página (EDGE-R4-01)' using errcode = '57P01';
               end if;
               return new;
             end $$`);
    await q(`drop trigger if exists zz_queda_r401 on sync_state`);
    await q(`create trigger zz_queda_r401 before insert or update on sync_state for each row execute function zz_queda_r401()`);
    const nuvem = await nuvemDePaginas([
      { tabelas: { pedido_externo_pagamento: [pag] }, cursores: { pedido_externo_pagamento: `2026-11-30T18:00:00.000Z|${pag.id}` } },
      paginaDaExclusao(`2026-11-30T18:01:00.000Z|QUEDA-R401`),
      paginaDaExclusao(`2026-11-30T18:01:00.000Z|${ex.id}`),
      { tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T18:02:00.000Z')] }, cursores: { pedido_externo: `2026-11-30T18:02:00.000Z|${pedido}` } },
    ]);
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await naFila(pag.id)).toEqual(['orfao']);
      const caiu = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(caiu.codigo).toBe(1);
      expect(caiu.saida).toMatch(/queda simulada/);
      expect(await naFila(pag.id)).toEqual(['orfao']); // a transação voltou inteira: a cópia segue lá, o cursor não andou
      expect((await cursores()).sync_exclusao ?? '').not.toMatch(/QUEDA-R401/);
      await q(`drop trigger if exists zz_queda_r401 on sync_state`);
      await rodarDaemon('--um-ciclo', nuvem.url); // a mesma exclusão de novo, agora sem queda
      expect(await naFila(pag.id)).toEqual([]);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await q(`select 1 from pedido_externo where id = $1`, [pedido])).toHaveLength(1);
      expect(await pagamentoGravado(pag.id)).toEqual([]);
    } finally {
      await q(`drop trigger if exists zz_queda_r401 on sync_state`).catch(() => undefined);
      nuvem.srv.close();
    }
  });
});
