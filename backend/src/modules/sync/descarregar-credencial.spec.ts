import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENVIO ANTES DA REINSTALAÇÃO COM A CREDENCIAL RECUSADA (ERR-123).
//
// Na loja (29/09), a máquina tinha uma instalação antiga cujo servidor já tinha ido para outra
// máquina: a nuvem respondia 401 a tudo. O push tratava o 401 como "linha veneno" e reenviava
// o banco inteiro linha a linha — 14 minutos — marcando cada linha como enviada sem nada ter
// subido. E um banco sem nada novo a enviar não fazia requisição nenhuma: saía 0 com a
// credencial morta, e o instalador apagaria o banco. Estes testes rodam o daemon de verdade
// contra uma nuvem falsa e guardam: a recusa para o envio na primeira requisição, com código de
// saída próprio (4), sem mexer em cursor; e o relógio fora não vira "tudo enviado".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('descarregar-credencial.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const RECUSA = { message: 'Token de sync inválido.', error: 'Unauthorized', statusCode: 401 };

type Pedido = { url: string; lotes: any[] | null };

/** Nuvem falsa: `responder(n)` decide o status da n-ésima requisição (1, 2, ...); `cabecalhos` troca, p.ex., o `Date`. */
async function nuvemFalsa(responder: (n: number) => { status: number; corpo: any; cabecalhos?: Record<string, string> }) {
  const pedidos: Pedido[] = [];
  const srv: Server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      // A conferência final da descarga (EDGE-R3-01): esta nuvem tem tudo — e não conta como requisição do `responder`.
      if ((req.url ?? '').startsWith('/api/v1/sync/conferir-envio')) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ faltam: [] }));
      }
      let lotes: any[] | null = null;
      try {
        lotes = JSON.parse(b || '{}').lotes ?? null;
      } catch {
        /* corpo não-JSON */
      }
      pedidos.push({ url: req.url ?? '', lotes });
      const r = responder(pedidos.length);
      res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8', ...(r.cabecalhos ?? {}) });
      res.end(JSON.stringify(r.corpo));
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  const porta = (srv.address() as AddressInfo).port;
  return { srv, pedidos, url: `http://127.0.0.1:${porta}/api/v1` };
}

/** Roda `sync-daemon --descarregar` ASSÍNCRONO (a nuvem falsa responde neste mesmo processo). */
function descarregar(cloud: string): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, '--descarregar'], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_PG,
        DATABASE_URL: URL_PG,
        CLOUD_API: cloud,
        SYNC_TOKEN: 'token-da-instalacao-antiga',
        SYNC_FETCH_RETRIES: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), 90_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

descrever('--descarregar com a credencial recusada (ERR-123)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  // O que sobe ANTES de `categoria_produto` na lista do daemon (o cadastro da loja, fase 3B): no teste do envio, o cursor
  // dessas vai para o futuro — o banco de teste tem linhas delas de outras specs, e o 1º lote tem de ser o desta linha.
  const ANTES = (() => {
    const fonte = readFileSync(DAEMON, 'utf8');
    const bloco = fonte.slice(fonte.indexOf('const PUSH_TABLES = ['), fonte.indexOf("{ tabela: 'categoria_produto'"));
    return [...bloco.matchAll(/tabela: '([a-z_]+)'/g)].map((m) => m[1]);
  })();
  // `sync_state` é a tabela de estado do daemon (no banco da loja). O teste mexe nestas chaves;
  // o que havia antes volta no fim.
  const CHAVES = ['push_seq', 'push_categoria_produto', 'relogio_desvio_s', ...ANTES.map((t) => `push_${t}`)];
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state where chave = any($1::text[])`, [CHAVES]);
    await q(`delete from sync_state where chave = any($1::text[])`, [CHAVES]);
    empresa = (await q(`insert into empresa (nome) values ('Teste descarregar 401') returning id`))[0].id;
  });

  afterAll(async () => {
    if (empresa) {
      await q(`delete from categoria_produto where tenant_id = $1`, [empresa]);
      await q(`delete from empresa where id = $1`, [empresa]);
    }
    if (tabelaExistia) {
      await q(`delete from sync_state where chave = any($1::text[])`, [CHAVES]);
      for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
    } else {
      await q(`drop table if exists sync_state`);
    }
    await pool.end();
  });

  const estado = async (chave: string) =>
    ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;

  it('credencial recusada logo na conferência: sai 4 em UMA requisição, sem enviar nada', async () => {
    const nuvem = await nuvemFalsa(() => ({ status: 401, corpo: RECUSA }));
    try {
      const r = await descarregar(nuvem.url);
      expect(r.codigo).toBe(4);
      expect(nuvem.pedidos).toHaveLength(1);
      expect(nuvem.pedidos[0].url).toBe('/api/v1/sync/push');
      expect(nuvem.pedidos[0].lotes).toEqual([]); // a conferência vai vazia
      expect(r.saida).toMatch(/RECUSOU este servidor \(HTTP 401: Token de sync inválido\.\)/);
      expect(r.saida).not.toMatch(/dead-letter/);
      expect(await estado('push_seq')).toBeNull(); // nada avançou
    } finally {
      nuvem.srv.close();
    }
  });

  it('credencial recusada no meio do envio: para no lote, sem "linha veneno" e sem avançar o cursor', async () => {
    // Uma linha nova numa tabela que sobe, com o cursor logo antes dela: o 1º lote a leva.
    const [linha] = await q(
      `insert into categoria_produto (tenant_id, nome, updated_at) values ($1, 'Lanches', now()) returning id, updated_at::text as ts`,
      [empresa],
    );
    const cursor = `${new Date(new Date(linha.ts).getTime() - 1000).toISOString()}|00000000-0000-0000-0000-000000000000`;
    await q(`insert into sync_state (chave, valor) values ('push_categoria_produto', $1)
             on conflict (chave) do update set valor = excluded.valor`, [cursor]);
    expect(ANTES).toContain('unidade'); // a leitura da lista do daemon funcionou
    for (const t of ANTES)
      await q(`insert into sync_state (chave, valor) values ($1, '9999-12-31T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff')
               on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`]);
    // A conferência passa (a credencial ainda valia) e a nuvem passa a recusar no meio.
    const nuvem = await nuvemFalsa((n) => (n === 1 ? { status: 201, corpo: {} } : { status: 401, corpo: RECUSA }));
    try {
      const r = await descarregar(nuvem.url);
      expect(r.codigo).toBe(4);
      expect(nuvem.pedidos).toHaveLength(2); // conferência + o 1º lote — antes: uma por LINHA
      expect(nuvem.pedidos[1].lotes?.[0]?.tabela).toBe('categoria_produto');
      expect(nuvem.pedidos[1].lotes?.[0]?.linhas.map((l: any) => l.id)).toContain(linha.id);
      expect(r.saida).not.toMatch(/dead-letter/);
      expect(await estado('push_categoria_produto')).toBe(cursor); // a linha continua para enviar
    } finally {
      nuvem.srv.close();
    }
  });

  it('relógio fora: o envio suspenso NÃO sai 0 ("tudo enviado") — sai 1 sem requisição nenhuma', async () => {
    await q(`insert into sync_state (chave, valor) values ('relogio_desvio_s', '7200')
             on conflict (chave) do update set valor = excluded.valor`);
    // EDGE-R2-11: a descarga mede o relógio de novo antes de travar — aqui a nuvem confirma: este PC está 2 h adiantado.
    const nuvem = await nuvemFalsa(() => ({
      status: 201,
      corpo: {},
      cabecalhos: { date: new Date(Date.now() - 7200_000).toUTCString() },
    }));
    try {
      const r = await descarregar(nuvem.url);
      expect(r.codigo).toBe(1);
      expect(nuvem.pedidos.filter((p) => p.url.endsWith('/sync/push'))).toHaveLength(0);
      expect(r.saida).toMatch(/rel[óo]gio/i);
    } finally {
      nuvem.srv.close();
      await q(`delete from sync_state where chave = 'relogio_desvio_s'`);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// A PRIMEIRA CARGA DO SERVIDOR DA LOJA (ERR-132) — um ciclo do daemon real contra a nuvem falsa.
//
// Na loja piloto (30/09), a primeira carga do zero trazia milhares de filhos antes do pai; cada
// um era tentado e desfeito num ponto de salvamento da MESMA transação, e o Postgres esgotou a
// tabela de travas ("53200 out of shared memory"). O ciclo voltava inteiro e o seguinte repetia
// a mesma página: o servidor nunca recebeu a loja. Reproduzido no Postgres 17 da loja; aqui o
// teto de tentativas desfeitas vem baixo (SYNC_TETO_DESFEITAS) para provar o gravar em partes
// sem precisar de 13 mil tentativas. Mesmo arquivo do bloco acima: os dois mexem no estado do
// daemon (`sync_state`) e não podem rodar ao mesmo tempo.

/** Nuvem falsa do ciclo: devolve a página dada no pull e aceita o resto. */
async function nuvemDoCiclo(pagina: any) {
  const srv: Server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const u = req.url ?? '';
      res.writeHead(u.startsWith('/api/v1/sync/push') ? 201 : 200, { 'content-type': 'application/json; charset=utf-8' });
      if (u.startsWith('/api/v1/sync/pull')) return res.end(JSON.stringify(pagina));
      if (u.startsWith('/api/v1/edge/comandos')) return res.end('[]');
      return res.end('{}');
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
}

/** Roda `sync-daemon --um-ciclo` (assíncrono: a nuvem falsa responde neste processo). */
function umCiclo(cloud: string, extra: Record<string, string> = {}): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, '--um-ciclo'], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_PG,
        DATABASE_URL: URL_PG,
        CLOUD_API: cloud,
        SYNC_TOKEN: 'token-do-servidor',
        SYNC_FETCH_RETRIES: '1',
        SYNC_PUSH_LIMITE_MS: '1500', // o push do banco compartilhado do CI não interessa aqui
        EDGE_UNIDADE_ID: '',
        ...extra,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), 100_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

descrever('primeira carga do servidor da loja (ERR-132)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  // Um ciclo inteiro mexe em muitas chaves do estado do daemon e na fila de órfãos: tudo o que
  // havia antes volta no fim.
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let orfaosAntes: any[] = [];
  let empresa: string | null = null;

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    orfaosAntes = await q(`select tipo, tabela, registro_id, conteudo, tentativas from sync_fila where tipo = 'orfao'`);
    empresa = (await q(`insert into empresa (nome) values ('Teste primeira carga') returning id`))[0].id;
  });

  afterAll(async () => {
    try {
      await q(`drop trigger if exists zz_teste_sem_recurso on categoria_produto`);
      await q(`drop function if exists zz_teste_sem_recurso()`);
      if (empresa) {
        await q(`delete from producao_pedido_item where tenant_id = $1`, [empresa]);
        await q(`delete from categoria_produto where tenant_id = $1`, [empresa]);
        await q(`delete from empresa where id = $1`, [empresa]);
      }
      await q(`delete from sync_fila where tipo = 'orfao'`);
      for (const o of orfaosAntes) {
        await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ($1,$2,$3,$4,$5)`, [
          o.tipo, o.tabela, o.registro_id, o.conteudo, o.tentativas,
        ]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  const estado = async (chave: string) =>
    ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;

  it('órfãos em massa: o ciclo termina gravando em partes e o cursor anda junto com as linhas', async () => {
    const agora = Date.now();
    const itens = Array.from({ length: 60 }, (_, i) => ({
      id: randomUUID(),
      tenant_id: empresa,
      pedido_id: randomUUID(), // o pedido ainda não chegou
      descricao: `Item ${i}`,
      quantidade: '1',
      status: 'ok',
      updated_at: new Date(agora - (60 - i) * 1000).toISOString(),
    }));
    const cursor = `${itens[59].updated_at}|${itens[59].id}`;
    const nuvem = await nuvemDoCiclo({
      tabelas: { producao_pedido_item: itens },
      cursores: { producao_pedido_item: cursor },
      proximoCursor: itens[59].updated_at,
    });
    try {
      const r = await umCiclo(nuvem.url, { SYNC_TETO_DESFEITAS: '20' });
      expect(r.saida).toMatch(/sync ok/);
      expect(r.codigo).toBe(0);
      expect(r.saida).toMatch(/carga grande gravada em \d+ partes/);
      expect(r.saida).not.toMatch(/53200/);
      expect(JSON.parse((await estado('pull_cursores')) ?? '{}')).toMatchObject({ producao_pedido_item: cursor });
      const [fila] = await q(
        `select count(*)::int n from sync_fila where tipo = 'orfao' and tabela = 'producao_pedido_item' and registro_id = any($1::uuid[])`,
        [itens.map((x) => x.id)],
      );
      expect(fila.n).toBe(60); // esperam o pai — nada foi pulado
      expect(await estado('sync_falhando_desde')).toBe('');
    } finally {
      nuvem.srv.close();
    }
  });

  it('falta de recurso do banco derruba o ciclo: nada é pulado e o cursor não anda', async () => {
    // Gatilho só para a linha marcada: o mesmo 53200 que a primeira carga produzia.
    await q(`create or replace function zz_teste_sem_recurso() returns trigger as $$
             begin
               if new.nome = 'zz-sem-recurso' then
                 raise exception 'out of shared memory' using errcode = '53200';
               end if;
               return new;
             end $$ language plpgsql`);
    await q(`drop trigger if exists zz_teste_sem_recurso on categoria_produto`);
    await q(`create trigger zz_teste_sem_recurso before insert on categoria_produto
             for each row execute function zz_teste_sem_recurso()`);
    const agora = new Date().toISOString();
    const cats = [
      { id: randomUUID(), tenant_id: empresa, nome: 'Bebidas (primeira carga)', updated_at: agora },
      { id: randomUUID(), tenant_id: empresa, nome: 'zz-sem-recurso', updated_at: agora },
    ];
    const cursorAntes = await estado('pull_cursores');
    const nuvem = await nuvemDoCiclo({
      tabelas: { categoria_produto: cats },
      cursores: { categoria_produto: `${agora}|${cats[1].id}` },
      proximoCursor: agora,
    });
    try {
      const r = await umCiclo(nuvem.url);
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/sync FALHOU: 53200/);
      expect(r.saida).not.toMatch(/IGNORADA/); // antes: a linha era pulada e o cursor andava
      expect(await estado('pull_cursores')).toBe(cursorAntes);
      const [bebidas] = await q(`select count(*)::int n from categoria_produto where id = $1`, [cats[0].id]);
      expect(bebidas.n).toBe(0); // o ciclo voltou inteiro
      expect(await estado('sync_falhando_desde')).toMatch(/^\d{4}-\d{2}-\d{2}T/); // vai na batida
    } finally {
      nuvem.srv.close();
      await q(`drop trigger if exists zz_teste_sem_recurso on categoria_produto`);
      await q(`drop function if exists zz_teste_sem_recurso()`);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// ENVIO ADIADO (ERR-278) — o daemon real contra uma nuvem que atrasa ou recusa o envio.
//
// Medido na loja em 21/10: o envio que passava do tempo era REPETIDO na hora e batia na trava do
// primeiro (429 "Já há um push deste dispositivo em curso"); o ciclo inteiro contava como falha, o
// intervalo esticava até 5 min e a nuvem deixava de ver o servidor como vivo — pedidos de canal
// levando de 2 a 5 minutos para descer. Agora o envio que passou do tempo não se repete, o 429 e o
// tempo esgotado deixam o lote para o próximo ciclo (sem falha) e o --descarregar NÃO apaga o banco
// com um lote pendente. Mesmo arquivo dos blocos acima: todos mexem no `sync_state`.

/** Nuvem falsa do envio: `push(n, lotes)` decide a n-ésima requisição de envio (status, corpo, atraso). */
async function nuvemDoEnvio(push: (n: number, lotes: any[]) => { status: number; corpo?: any; atrasoMs?: number }) {
  const envios: any[][] = [];
  const srv: Server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const u = req.url ?? '';
      const responder = (status: number, corpo: any) => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      if (u.startsWith('/api/v1/sync/push')) {
        let lotes: any[] = [];
        try {
          lotes = JSON.parse(b || '{}').lotes ?? [];
        } catch {
          /* corpo não-JSON */
        }
        envios.push(lotes);
        const r = push(envios.length, lotes);
        if (r.atrasoMs) setTimeout(() => responder(r.status, r.corpo ?? {}), r.atrasoMs);
        else responder(r.status, r.corpo ?? {});
        return;
      }
      if (u.startsWith('/api/v1/sync/pull')) return responder(200, { tabelas: {}, cursores: {} });
      if (u.startsWith('/api/v1/edge/comandos')) return responder(200, []);
      // A conferência final da descarga (EDGE-R3-01): esta nuvem tem tudo.
      if (u.startsWith('/api/v1/sync/conferir-envio')) return responder(200, { faltam: [] });
      return responder(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, envios, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
}

/** Roda o daemon real (`--descarregar` ou `--um-ciclo`) com o ambiente dado. */
function rodarDaemon(
  modo: '--descarregar' | '--um-ciclo' | '--conferir-pedidos',
  cloud: string,
  extra: Record<string, string>,
  prazoMs = 100_000,
): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, modo], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_PG,
        DATABASE_URL: URL_PG,
        CLOUD_API: cloud,
        SYNC_TOKEN: 'token-do-servidor',
        EDGE_UNIDADE_ID: '',
        ...extra,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), prazoMs);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

const EM_CURSO = { statusCode: 429, message: 'Já há um push deste dispositivo em curso.', error: 'Too Many Requests' };

descrever('envio adiado: 429 "em curso" e envio que passou do tempo (ERR-278)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;
  let cursor = '';
  let linhaId = '';

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    empresa = (await q(`insert into empresa (nome) values ('Teste envio adiado') returning id`))[0].id;
    const [linha] = await q(
      `insert into categoria_produto (tenant_id, nome, updated_at) values ($1, 'Porções', now()) returning id, updated_at::text as ts`,
      [empresa],
    );
    linhaId = linha.id;
    cursor = `${new Date(new Date(linha.ts).getTime() - 1000).toISOString()}|00000000-0000-0000-0000-000000000000`;
  });

  // Cada caso começa com a linha nova da categoria logo depois do cursor e sem marca de falha; as outras
  // tabelas com o cursor no fim (nada delas sobe), para o 1º lote enviado ser o da categoria.
  beforeEach(async () => {
    await q(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s')`);
    const futuro = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, futuro]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
    await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [cursor]);
  });

  afterAll(async () => {
    try {
      if (empresa) {
        await q(`delete from categoria_produto where tenant_id = $1`, [empresa]);
        await q(`delete from empresa where id = $1`, [empresa]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  const estado = async (chave: string) =>
    ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;
  const comLinhas = (envios: any[][]) => envios.filter((l) => l.length && l[0]?.linhas?.length);

  it('--descarregar: o envio que passou do tempo NÃO se repete, sai 1 (o banco fica) e o cursor não anda', async () => {
    // A conferência da credencial responde na hora; o 1º lote demora mais que o tempo do envio.
    const nuvem = await nuvemDoEnvio((n) => (n === 1 ? { status: 201 } : { status: 201, atrasoMs: 2500 }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_PUSH_TIMEOUT_MS: '800', SYNC_FETCH_RETRIES: '3' });
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/ficou pendente \(o envio passou do tempo\) — NÃO apagar o banco/);
      const lotes = comLinhas(nuvem.envios);
      expect(lotes).toHaveLength(1); // antes: repetia na hora (até 3 vezes) em cima da própria trava
      expect(lotes[0][0].tabela).toBe('categoria_produto');
      expect(lotes[0][0].linhas.map((l: any) => l.id)).toContain(linhaId);
      expect(await estado('push_categoria_produto')).toBe(cursor);
    } finally {
      nuvem.srv.close();
    }
  });

  it('--descarregar: 429 "em curso" no lote sai 1 (o banco fica), sem "linha veneno" e sem andar o cursor', async () => {
    const nuvem = await nuvemDoEnvio((n) => (n === 1 ? { status: 201 } : { status: 429, corpo: EM_CURSO }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '3' });
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/ficou pendente \(outro envio deste servidor ainda está na nuvem\) — NÃO apagar o banco/);
      expect(r.saida).not.toMatch(/dead-letter/);
      expect(comLinhas(nuvem.envios)).toHaveLength(1);
      expect(await estado('push_categoria_produto')).toBe(cursor);
    } finally {
      nuvem.srv.close();
    }
  });

  it('um ciclo: 429 "em curso" deixa o lote para o próximo ciclo — "sync ok", sem marca de falha', async () => {
    const nuvem = await nuvemDoEnvio(() => ({ status: 429, corpo: EM_CURSO }));
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { SYNC_FETCH_RETRIES: '3' });
      expect(r.saida).toMatch(/sync ok — pull \d+ linha\(s\), push 0 linha\(s\) \(categoria_produto fica para o próximo ciclo: outro envio/);
      expect(r.saida).not.toMatch(/sync FALHOU/);
      expect(r.codigo).toBe(0); // o ciclo não contou falha (não estica o intervalo)
      expect(await estado('sync_falhando_desde')).toBe('');
      expect(await estado('push_categoria_produto')).toBe(cursor);
    } finally {
      nuvem.srv.close();
    }
  });

  it('um ciclo: o envio que passou do tempo não se repete e não vira falha', async () => {
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, atrasoMs: 2500 }));
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { SYNC_PUSH_TIMEOUT_MS: '800', SYNC_FETCH_RETRIES: '3' });
      expect(r.saida).toMatch(/categoria_produto fica para o próximo ciclo \(o envio passou do tempo; lote de 200\)/);
      expect(r.saida).toMatch(/sync ok/);
      expect(r.saida).not.toMatch(/sync FALHOU/);
      expect(r.codigo).toBe(0);
      expect(comLinhas(nuvem.envios)).toHaveLength(1);
      expect(await estado('sync_falhando_desde')).toBe('');
    } finally {
      nuvem.srv.close();
    }
  });
});

// ===== CONFERÊNCIA RÁPIDA DOS PEDIDOS (ERR-280) =====
// O pull anda por um cursor de data, e um pedido gravado com data anterior a ele nunca desceria (o eco do envio com o
// relógio da loja adiantado, uma gravação que termina tarde na nuvem). A cada ~30 s o servidor da loja pergunta quais
// pedidos ele precisa ter (id e versão) e pede PELO ID o que falta. Aqui, o daemon real (`--conferir-pedidos`) contra uma
// nuvem falsa, com o banco do teste fazendo de banco da loja. Mesmo arquivo dos blocos acima: todos mexem no `sync_state`.

/**
 * Nuvem falsa da conferência: `lista()` responde a pergunta; `porId(ids)`, o pedido pelo id; `pull()`, o pull do ciclo.
 * Guarda o que foi pedido. O resto (envio, batida, licença) responde 200 vazio.
 */
async function nuvemDaConferencia(o: {
  lista: () => { status: number; corpo?: any };
  porId?: (ids: string[]) => { status: number; corpo?: any };
  pull?: () => any;
}) {
  const porIdPedidos: string[][] = [];
  const telemetria: any[] = [];
  const srv: Server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const u = req.url ?? '';
      const responder = (status: number, corpo: any) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      let corpo: any = {};
      try {
        corpo = JSON.parse(b || '{}');
      } catch {
        /* corpo não-JSON */
      }
      if (u.startsWith('/api/v1/sync/pedidos-pendentes') && req.method === 'GET') {
        const r = o.lista();
        return responder(r.status, r.corpo ?? {});
      }
      if (u.startsWith('/api/v1/sync/pedidos-pendentes') && req.method === 'POST') {
        porIdPedidos.push(corpo.ids ?? []);
        const r = o.porId ? o.porId(corpo.ids ?? []) : { status: 500, corpo: { message: 'sem resposta' } };
        return responder(r.status, r.corpo ?? {});
      }
      if (u.startsWith('/api/v1/edge/telemetria')) {
        telemetria.push(corpo);
        return responder(201, {});
      }
      if (u.startsWith('/api/v1/sync/pull')) return responder(200, o.pull ? o.pull() : { tabelas: {}, cursores: {} });
      if (u.startsWith('/api/v1/sync/push')) return responder(201, {});
      if (u.startsWith('/api/v1/edge/comandos')) return responder(200, []);
      return responder(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, porIdPedidos, telemetria, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
}

descrever('conferência rápida dos pedidos (ERR-280)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  // Gravação como a do daemon (sessão marcada como sync): o carimbo não troca a versão e a exclusão não vira registro.
  const comoSync = async (s: string, p: any[] = []) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('regem.sync', 'on', true)`);
      const r = await c.query(s, p);
      await c.query('commit');
      return r.rows;
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  };
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let E = '';

  // A linha como a nuvem a manda (as datas em texto completo) + `__v`, a versão inteira.
  const naNuvem = async (id: string) =>
    (await q(`select to_jsonb(p) || jsonb_build_object('__v', p.updated_at::text) as j from pedido_externo p where id = $1`, [id]))[0].j;
  const clienteNaNuvem = async (id: string) => (await q(`select to_jsonb(c) as j from cliente c where id = $1`, [id]))[0].j;
  const novoPedido = async (display: string, cliente: string | null = null) =>
    (await q(`insert into pedido_externo (tenant_id, canal, status, cliente_id, display_id) values ($1, 'ifood', 'novo', $2, $3) returning id`, [
      E,
      cliente,
      display,
    ]))[0].id as string;
  const novoCliente = async (nome: string) => (await q(`insert into cliente (tenant_id, nome) values ($1, $2) returning id`, [E, nome]))[0].id as string;
  const daLista = (...js: any[]) => ({ status: 200, corpo: { pedidos: js.map((j) => ({ id: j.id, v: j.updated_at })) } });
  const existe = async (id: string) => (await q(`select count(*)::int as n from pedido_externo where id = $1`, [id]))[0].n === 1;

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    E = (await q(`insert into empresa (nome) values ('Teste conferência rápida') returning id`))[0].id;
  });

  beforeEach(async () => {
    await q(`delete from sync_state where chave = 'pull_cursores'`);
    await comoSync(`delete from pedido_externo where tenant_id = $1`, [E]);
    await comoSync(`delete from cliente where tenant_id = $1`, [E]);
  });

  afterAll(async () => {
    try {
      if (E) {
        await comoSync(`delete from pedido_externo where tenant_id = $1`, [E]);
        await comoSync(`delete from cliente where tenant_id = $1`, [E]);
        await q(`delete from sync_exclusao where tenant_id = $1`, [E]).catch(() => undefined);
        await q(`delete from sync_marcador where tenant_id = $1`, [E]).catch(() => undefined);
        await q(`delete from empresa where id = $1`, [E]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  it('traz pelo id o pedido que falta aqui, com os pagamentos e o cliente novo — e não pede o que está igual ou mais novo aqui', async () => {
    const cli = await novoCliente('Cliente novo');
    const novo = await novoPedido('#101', cli);
    await q(`insert into pedido_externo_pagamento (tenant_id, pedido_externo_id, forma, valor) values ($1, $2, 'pix', 30), ($1, $2, 'dinheiro', 12.5)`, [
      E,
      novo,
    ]);
    const jNovo = await naNuvem(novo);
    const jCli = await clienteNaNuvem(cli);
    const jPags = (await q(`select to_jsonb(p) as j from pedido_externo_pagamento p where pedido_externo_id = $1`, [novo])).map((x: any) => x.j);
    const jIgual = await naNuvem(await novoPedido('#102'));
    const maisNovoAqui = await novoPedido('#103');
    const jMaisNovo = await naNuvem(maisNovoAqui);
    // A loja ainda não recebeu o #101 (nem o cliente dele); o #103 ela mudou depois da versão que a nuvem tem.
    await comoSync(`delete from pedido_externo where id = $1`, [novo]);
    await comoSync(`delete from cliente where id = $1`, [cli]);
    await comoSync(`update pedido_externo set updated_at = updated_at + interval '1 minute' where id = $1`, [maisNovoAqui]);

    const nuvem = await nuvemDaConferencia({
      lista: () => daLista(jNovo, jIgual, jMaisNovo),
      porId: (ids) => ({
        status: 201,
        corpo: { tabelas: { cliente: [jCli], pedido_externo: [jNovo].filter((j) => ids.includes(j.id)), pedido_externo_pagamento: jPags } },
      }),
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, {});
      expect(r.codigo).toBe(0);
      expect(nuvem.porIdPedidos).toEqual([[novo]]); // só o que faltava
      expect(r.saida).toMatch(/pedidos: 1 pedido\(s\) gravado\(s\) pela conferência rápida \(faltavam 1\)/);
      const [aqui] = await q(`select status, cliente_id, updated_at = $2::timestamptz as mesma_versao from pedido_externo where id = $1`, [
        novo,
        jNovo.updated_at,
      ]);
      expect(aqui).toEqual({ status: 'novo', cliente_id: cli, mesma_versao: true });
      const formas = (await q(`select forma from pedido_externo_pagamento where pedido_externo_id = $1 order by forma`, [novo])).map((x: any) => x.forma);
      expect(formas).toEqual(['dinheiro', 'pix']);
      // Gravado com a versão da nuvem, inteira: a próxima conferência não pede de novo (nada de laço a cada 30 s).
      const r2 = await rodarDaemon('--conferir-pedidos', nuvem.url, {});
      expect(r2.codigo).toBe(0);
      expect(r2.saida).toMatch(/"faltavam":0/);
      expect(nuvem.porIdPedidos).toHaveLength(1);
    } finally {
      nuvem.srv.close();
    }
  });

  it('o pedido mais velho aqui é atualizado; o cliente que a loja já tem não é sobrescrito; sem o cliente, o pedido entra sem ele', async () => {
    const daLoja = await novoCliente('Nome da loja');
    const velho = await novoPedido('#201', daLoja);
    // Na nuvem, o canal cancelou o #201 (versão mais nova) e o cliente tem outro nome.
    await comoSync(`update pedido_externo set status = 'cancelado', updated_at = now() + interval '1 minute' where id = $1`, [velho]);
    const jVelho = await naNuvem(velho);
    const jClienteNuvem = { ...(await clienteNaNuvem(daLoja)), nome: 'Nome da nuvem' };
    await comoSync(`update pedido_externo set status = 'novo', updated_at = now() where id = $1`, [velho]); // a loja ficou para trás
    // O #202 aponta para um cliente que nem a nuvem manda.
    const fantasma = await novoCliente('Cliente que não desce');
    const semCliente = await novoPedido('#202', fantasma);
    const jSem = await naNuvem(semCliente);
    await comoSync(`delete from pedido_externo where id = $1`, [semCliente]);
    await comoSync(`delete from cliente where id = $1`, [fantasma]);

    const nuvem = await nuvemDaConferencia({
      lista: () => daLista(jVelho, jSem),
      porId: () => ({ status: 201, corpo: { tabelas: { cliente: [jClienteNuvem], pedido_externo: [jVelho, jSem] } } }),
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, {});
      expect(r.codigo).toBe(0);
      expect(nuvem.porIdPedidos).toEqual([[velho, semCliente]]);
      expect((await q(`select status from pedido_externo where id = $1`, [velho]))[0].status).toBe('cancelado');
      expect((await q(`select nome from cliente where id = $1`, [daLoja]))[0].nome).toBe('Nome da loja');
      expect((await q(`select cliente_id from pedido_externo where id = $1`, [semCliente]))[0]).toEqual({ cliente_id: null });
    } finally {
      nuvem.srv.close();
    }
  });

  it('o pedido ATRÁS do cursor do pull — que o pull nunca traria — vem pela conferência e vai para a telemetria; o cursor fica', async () => {
    const atras = await novoPedido('#301');
    const atras2 = await novoPedido('#302');
    const jAtras = await naNuvem(atras);
    const jAtras2 = await naNuvem(atras2);
    const adiante = await novoPedido('#303');
    await comoSync(`update pedido_externo set updated_at = now() + interval '1 minute' where id = $1`, [adiante]);
    const jAdiante = await naNuvem(adiante);
    await comoSync(`delete from pedido_externo where id = any($1::uuid[])`, [[atras, atras2, adiante]]);
    // O pull já passou da versão do #301 e do #302 (o eco do envio com o relógio adiantado, ou uma gravação que terminou
    // tarde na nuvem); o #303 está depois do cursor (o pull o traria no próximo ciclo). Dois atrás e um adiante: a conta
    // ao contrário daria 1.
    const [{ t }] = await q(`select (greatest($1::timestamptz, $2::timestamptz) + interval '5 seconds')::text as t`, [jAtras.__v, jAtras2.__v]);
    const cursores = JSON.stringify({ pedido_externo: `${t}|00000000-0000-0000-0000-000000000000` });
    await q(`insert into sync_state (chave, valor) values ('pull_cursores', $1) on conflict (chave) do update set valor = excluded.valor`, [cursores]);

    const nuvem = await nuvemDaConferencia({
      lista: () => daLista(jAtras, jAtras2, jAdiante),
      porId: () => ({ status: 201, corpo: { tabelas: { pedido_externo: [jAtras, jAtras2, jAdiante] } } }),
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, {});
      expect(r.codigo).toBe(0);
      expect(r.saida).toMatch(/pedidos: 3 pedido\(s\) gravado\(s\) pela conferência rápida \(faltavam 3\) — 2 estava\(m\) ATRÁS do cursor do pull/);
      expect(nuvem.telemetria.map((x) => x.tipo)).toEqual(['pedido_fora_do_cursor']);
      expect(await existe(atras)).toBe(true);
      expect(await existe(atras2)).toBe(true);
      expect(await existe(adiante)).toBe(true);
      expect((await q(`select valor from sync_state where chave = 'pull_cursores'`))[0].valor).toBe(cursores);
    } finally {
      nuvem.srv.close();
    }
  });

  it('o pedido que a LOJA já tocou (aceitou, cancelou) nunca é pedido nem sobrescrito — nem com a versão da nuvem parecendo mais nova', async () => {
    // Na nuvem: os dois ainda "novo", com uma mudança (o pagamento) DEPOIS do que a loja fez — o relógio daqui atrasado.
    const aceito = await novoPedido('#501');
    const cancelado = await novoPedido('#502');
    await comoSync(`update pedido_externo set pago = true, updated_at = now() + interval '1 minute' where id = any($1::uuid[])`, [[aceito, cancelado]]);
    const jAceito = await naNuvem(aceito);
    const jCancelado = await naNuvem(cancelado);
    // Na loja: um aceito (venda feita) e um cancelado, com a data do relógio daqui (antes da versão da nuvem).
    const venda = randomUUID();
    await comoSync(`update pedido_externo set status = 'confirmado', comanda_id = $2, updated_at = now() where id = $1`, [aceito, venda]);
    await comoSync(`update pedido_externo set status = 'cancelado', updated_at = now() where id = $1`, [cancelado]);
    // Um que falta, para a conferência pedir alguma coisa — e a "nuvem" devolve os dois tocados junto (a corrida: a loja
    // agiu entre a comparação e a gravação; a trava tem de estar NA gravação).
    const falta = await novoPedido('#503');
    const jFalta = await naNuvem(falta);
    await comoSync(`delete from pedido_externo where id = $1`, [falta]);
    const nuvem = await nuvemDaConferencia({
      lista: () => daLista(jAceito, jCancelado, jFalta),
      porId: () => ({ status: 201, corpo: { tabelas: { pedido_externo: [jAceito, jCancelado, jFalta] } } }),
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, {});
      expect(r.codigo).toBe(0);
      expect(nuvem.porIdPedidos).toEqual([[falta]]); // os tocados nem são pedidos
      expect(r.saida).toMatch(/pedidos: 1 pedido\(s\) gravado\(s\) pela conferência rápida \(faltavam 1\)/);
      // E, mesmo vindo na resposta, não são sobrescritos — senão "novo" de novo, aceito de novo: venda em dobro.
      const [a] = await q(`select status, comanda_id from pedido_externo where id = $1`, [aceito]);
      expect(a).toEqual({ status: 'confirmado', comanda_id: venda });
      expect((await q(`select status from pedido_externo where id = $1`, [cancelado]))[0].status).toBe('cancelado');
      expect(await existe(falta)).toBe(true);
    } finally {
      nuvem.srv.close();
    }
  });

  it('o PULL não devolve a "novo" o pedido que a loja já aceitou ou cancelou, mesmo com a data da nuvem "mais nova"; o cancelamento do canal desce', async () => {
    const aceito = await novoPedido('#601');
    const canceladoAqui = await novoPedido('#602');
    const aceito2 = await novoPedido('#603');
    // A nuvem: os três com versão 1 min depois do que a loja fez (o relógio daqui atrasado) — #601 e #602 ainda "novo" (a
    // nuvem não soube do aceite nem do cancelamento da loja); #603 cancelado pelo canal.
    await comoSync(`update pedido_externo set updated_at = now() + interval '1 minute' where id = any($1::uuid[])`, [[aceito, canceladoAqui, aceito2]]);
    const jAceito = await naNuvem(aceito);
    const jCanceladoAqui = await naNuvem(canceladoAqui);
    const jCancelamento = { ...(await naNuvem(aceito2)), status: 'cancelado' };
    const venda = randomUUID();
    await comoSync(`update pedido_externo set status = 'confirmado', comanda_id = $2, updated_at = now() where id = $1`, [aceito, venda]);
    await comoSync(`update pedido_externo set status = 'cancelado', updated_at = now() where id = $1`, [canceladoAqui]);
    await comoSync(`update pedido_externo set status = 'confirmado', comanda_id = $2, updated_at = now() where id = $1`, [aceito2, randomUUID()]);
    // Nada a enviar: o envio de toda tabela começa no fim (só o pull importa aqui).
    const futuro = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, futuro]);
    }
    const nuvem = await nuvemDaConferencia({
      lista: () => ({ status: 200, corpo: { pedidos: [] } }),
      pull: () => ({ tabelas: { pedido_externo: [jAceito, jCanceladoAqui, jCancelamento] }, cursores: {} }),
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, {});
      expect(r.saida).toMatch(/sync ok/);
      expect(r.codigo).toBe(0);
      // Pela data a nuvem venceria; voltar a "novo, sem venda" faria a loja aceitar de novo — venda em dobro.
      expect((await q(`select status, comanda_id from pedido_externo where id = $1`, [aceito]))[0]).toEqual({ status: 'confirmado', comanda_id: venda });
      expect((await q(`select status from pedido_externo where id = $1`, [canceladoAqui]))[0].status).toBe('cancelado');
      expect((await q(`select status from pedido_externo where id = $1`, [aceito2]))[0].status).toBe('cancelado'); // o canal cancelou: desce
    } finally {
      nuvem.srv.close();
    }
  });

  it('O3: o cancelamento do canal MAIS VELHO que o aceite daqui desce e o vínculo com a venda daqui fica; o cancelado daqui não volta a "pronto"', async () => {
    // Auditoria do KDS, 11/11/2026. O canal cancelou NA NUVEM (lá sem venda: comanda vazia, nunca confirmado) 1 min antes
    // de este servidor aceitar — a cópia daqui é a MAIS NOVA. Pela data o cancelamento não descia; e, copiada por cima, a
    // linha da nuvem soltava a venda daqui do pedido (ninguém mais a achava para desfazer).
    const cancelado = await novoPedido('#701');
    await comoSync(
      `update pedido_externo set status = 'cancelado', cancelado_em = now() - interval '1 minute', motivo_cancelamento = 'Cancelado pelo ifood',
              updated_at = now() - interval '1 minute' where id = $1`,
      [cancelado],
    );
    const jCancelado = await naNuvem(cancelado);
    const venda = randomUUID();
    await comoSync(
      `update pedido_externo set status = 'confirmado', comanda_id = $2, confirmado_em = now(), cancelado_em = null,
              motivo_cancelamento = null, updated_at = now() where id = $1`,
      [cancelado, venda],
    );
    // E o contrário: cancelado AQUI (1 min atrás) e a nuvem, que ainda não soube, com uma versão "pronto" mais nova.
    const canceladoAqui = await novoPedido('#702');
    const jPronto = { ...(await naNuvem(canceladoAqui)), status: 'pronto' };
    await comoSync(`update pedido_externo set status = 'cancelado', updated_at = now() - interval '1 minute' where id = $1`, [canceladoAqui]);
    const futuro = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, futuro]);
    }
    const nuvem = await nuvemDaConferencia({
      lista: () => ({ status: 200, corpo: { pedidos: [] } }),
      pull: () => ({ tabelas: { pedido_externo: [jCancelado, jPronto] }, cursores: {} }),
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, {});
      expect(r.saida).toMatch(/sync ok/);
      expect(r.codigo).toBe(0);
      const [p] = await q(`select status, comanda_id, confirmado_em, motivo_cancelamento from pedido_externo where id = $1`, [cancelado]);
      // Cancelado, com a venda DAQUI ainda ligada (o `EdgePedidosProcessor` a desfaz) e sem `confirmado_em` — a marca de
      // que a nuvem nunca viu o aceite (e por isso não desfaz nada lá).
      expect(p).toEqual({ status: 'cancelado', comanda_id: venda, confirmado_em: null, motivo_cancelamento: 'Cancelado pelo ifood' });
      expect((await q(`select status from pedido_externo where id = $1`, [canceladoAqui]))[0].status).toBe('cancelado');
    } finally {
      nuvem.srv.close();
    }
  });

  it('nuvem sem a rota (404, antes do deploy): não é erro — o pedido segue descendo pelo ciclo', async () => {
    const nuvem = await nuvemDaConferencia({ lista: () => ({ status: 404, corpo: { message: 'Cannot GET' } }) });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, {});
      expect(r.codigo).toBe(0);
      expect(r.saida).toMatch(/"semRota":true/);
      expect(nuvem.porIdPedidos).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('falha da nuvem no pedido pelo id: sai 1 com a causa e nada é gravado (a próxima conferência tenta de novo)', async () => {
    const id = await novoPedido('#401');
    const j = await naNuvem(id);
    await comoSync(`delete from pedido_externo where id = $1`, [id]);
    const nuvem = await nuvemDaConferencia({
      lista: () => daLista(j),
      porId: () => ({ status: 500, corpo: { message: 'erro interno' } }),
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/pedidos pelo id HTTP 500/);
      expect(await existe(id)).toBe(false);
    } finally {
      nuvem.srv.close();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// A TV DE SENHAS QUE JÁ EXISTIA SOBE ANTES DE O INSTALADOR APAGAR O BANCO (decisão do dono, 24/10/2026 — parear sem
// reinstalar). Ela entrou no filtro do envio agora; a que já estava no servidor ficou para trás do cursor e não subiria
// nunca. O daemon a carimba UMA vez ('tv_no_envio') e o envio a leva. Mesmo arquivo dos blocos acima: mexe no
// `sync_state` do daemon e não pode rodar junto com eles.
descrever('--descarregar leva a TV de senhas que já existia, uma vez só', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const TODAS = (() => {
    const fonte = readFileSync(DAEMON, 'utf8');
    const inicio = fonte.indexOf('const PUSH_TABLES = [');
    const bloco = fonte.slice(inicio, fonte.indexOf('\n];', inicio));
    return [...new Set([...bloco.matchAll(/tabela: '([a-z_]+)'/g)].map((m) => m[1]))];
  })();
  const CHAVES = ['push_seq', 'tv_no_envio', 'relogio_desvio_s', ...TODAS.map((t) => `push_${t}`)];
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;
  let tv: string | null = null;

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state where chave = any($1::text[])`, [CHAVES]);
    await q(`delete from sync_state where chave = any($1::text[])`, [CHAVES]);
    empresa = (await q(`insert into empresa (nome) values ('Teste TV no envio') returning id`))[0].id;
    tv = randomUUID();
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'tela_senhas', 'TV do balcão', $3)`, [tv, empresa, 'tok-' + randomUUID()]);
    await q(`set session_replication_role = replica`); // a data antiga fica (sem o gatilho de carimbo)
    await q(`update equipamento set updated_at = now() - interval '1 day' where id = $1`, [tv]);
    await q(`set session_replication_role = origin`);
    // Só o equipamento envia, com o cursor DEPOIS da TV (como na loja: o filtro a deixava de fora e o cursor passou).
    expect(TODAS).toContain('equipamento');
    for (const t of TODAS)
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [
        `push_${t}`,
        t === 'equipamento'
          ? `${new Date(Date.now() - 3_600_000).toISOString()}|00000000-0000-0000-0000-000000000000`
          : '9999-12-31T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff',
      ]);
  });

  afterAll(async () => {
    if (empresa) {
      await q(`delete from equipamento where tenant_id = $1`, [empresa]);
      await q(`delete from empresa where id = $1`, [empresa]);
    }
    if (tabelaExistia) {
      await q(`delete from sync_state where chave = any($1::text[])`, [CHAVES]);
      for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
    } else {
      await q(`drop table if exists sync_state`);
    }
    await pool.end();
  });

  const atualizadaEm = async () => String((await q(`select updated_at::text as t from equipamento where id = $1`, [tv]))[0].t);

  it('a TV antiga sobe no envio antes de apagar; na próxima vez, não é carimbada de novo', async () => {
    const nuvem = await nuvemFalsa(() => ({ status: 201, corpo: {} }));
    try {
      await descarregar(nuvem.url);
      const subiram = nuvem.pedidos.flatMap((p) => p.lotes ?? []).filter((l: any) => l.tabela === 'equipamento').flatMap((l: any) => l.linhas.map((x: any) => x.id));
      expect(subiram).toContain(tv);
      expect(((await q(`select valor from sync_state where chave = 'tv_no_envio'`))[0] ?? {}).valor).toBe('feito');
      const depois = await atualizadaEm();
      await descarregar(nuvem.url);
      expect(await atualizadaEm()).toBe(depois); // uma vez só
    } finally {
      nuvem.srv.close();
    }
  });
});

// ===== A LINHA QUE ESPERA O PAI (CAR-F-03 da revisão de 25/11/2026) =====
// O daemon real contra uma nuvem que, no primeiro envio, recusa o pagamento por falta do pedido (`pendentes`). Antes o cursor
// andava e a linha nunca mais subia; agora ela vai para a `sync_fila` (tipo 'reenvio') e sobe de novo no fim do mesmo envio.
// Mesmo arquivo dos blocos acima: todos mexem no `sync_state`.
descrever('a linha recusada por falta do pai sobe de novo (CAR-F-03)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;
  let pagamento = '';
  let cursor = '';

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    empresa = (await q(`insert into empresa (nome) values ('Teste reenvio do pai') returning id`))[0].id;
    const [ped] = await q(`insert into pedido_externo (tenant_id, canal, tipo, status, total) values ($1, 'anotaai', 'entrega', 'concluido', 50) returning id`, [empresa]);
    const [pg] = await q(
      `insert into pedido_externo_pagamento (tenant_id, pedido_externo_id, forma, valor, created_at) values ($1, $2, 'dinheiro', 20, now()) returning id, created_at::text as ts`,
      [empresa, ped.id],
    );
    pagamento = pg.id;
    cursor = `${new Date(new Date(pg.ts).getTime() - 1000).toISOString()}|00000000-0000-0000-0000-000000000000`;
    // Só a tabela dos pagamentos sobe (as outras com o cursor no fim).
    await q(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s')`);
    const futuro = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((x: any) => x.table_name);
    for (const tb of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${tb}`, futuro]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${tb}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
    await q(`update sync_state set valor = $1 where chave = 'push_pedido_externo_pagamento'`, [cursor]);
    await q(`delete from sync_fila where tipo = 'reenvio'`);
  });

  afterAll(async () => {
    try {
      await q(`delete from sync_fila where tipo = 'reenvio'`).catch(() => undefined);
      if (empresa) {
        await q(`delete from pedido_externo_pagamento where tenant_id = $1`, [empresa]);
        await q(`delete from pedido_externo where tenant_id = $1`, [empresa]);
        await q(`delete from empresa where id = $1`, [empresa]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  it('a nuvem diz que o pagamento espera o pedido: ele sobe de novo no fim do envio e sai da fila quando entra', async () => {
    let vezes = 0;
    const nuvem = await nuvemDoEnvio((_n, lotes) => {
      const lote = lotes.find((l: any) => l.tabela === 'pedido_externo_pagamento');
      if (!lote?.linhas?.some((l: any) => l.id === pagamento)) return { status: 201, corpo: { resultado: {} } };
      vezes++;
      return vezes === 1
        ? { status: 201, corpo: { resultado: { pedido_externo_pagamento: { aplicadas: 0, ignoradas: 1, pendentes: [pagamento] } } } }
        : { status: 201, corpo: { resultado: { pedido_externo_pagamento: { aplicadas: 1, ignoradas: 0 } } } };
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { SYNC_FETCH_RETRIES: '3' });
      expect(r.saida).toMatch(/sync ok/);
      const comPagamento = nuvem.envios.filter((lotes) => lotes.some((l: any) => l.tabela === 'pedido_externo_pagamento' && l.linhas?.some((x: any) => x.id === pagamento)));
      expect(comPagamento).toHaveLength(2); // antes: 1 — o cursor andava e a linha nunca mais subia
      expect(await q(`select count(*)::int as n from sync_fila where tipo = 'reenvio'`)).toEqual([{ n: 0 }]);
    } finally {
      nuvem.srv.close();
    }
  });
});

// ===== A LIMPEZA DA REINSTALAÇÃO COM LINHA QUE AINDA NÃO ESTÁ NA NUVEM (EDGE-R1-01 e EDGE-R1-02, auditoria do edge, 28/11/2026) =====
// O --descarregar é a conferência que o instalador faz antes de APAGAR o banco da loja (código 0 = pode apagar). Duas brechas:
// (01) a linha que espera o pai na nuvem fica na `sync_fila` (tipo 'reenvio') — tabela "descartável", fora da conta das
// pendências — e o --descarregar saía 0 com ela lá; a que esgotava as 50 tentativas era APAGADA da fila; (02) a linha recusada
// pela nuvem (4xx) era lembrada só por um contador EM MEMÓRIA, e o --descarregar roda num processo NOVO: contava 0 com o cursor
// já depois da linha. Agora as três ficam na fila e travam o apagamento (código 2) até subirem. Mesmo arquivo: mexe no `sync_state`.
descrever('a reinstalação não apaga o banco com linha fora da nuvem (EDGE-R1-01 e EDGE-R1-02)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;
  let linhaId = '';

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    empresa = (await q(`insert into empresa (nome) values ('Teste limpeza da reinstalação') returning id`))[0].id;
  });

  // Cada caso: uma categoria NOVA logo depois do cursor, as outras tabelas com o cursor no fim (nada delas sobe), fila limpa.
  beforeEach(async () => {
    await q(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s')`);
    const futuro = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, futuro]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
    const [linha] = await q(
      `insert into categoria_produto (tenant_id, nome, updated_at) values ($1, 'Bebidas', now()) returning id, updated_at::text as ts`,
      [empresa],
    );
    linhaId = linha.id;
    const cursor = `${new Date(new Date(linha.ts).getTime() - 1000).toISOString()}|00000000-0000-0000-0000-000000000000`;
    await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [cursor]);
  });

  afterEach(async () => {
    await q(`delete from sync_fila where registro_id = $1`, [linhaId]);
  });

  afterAll(async () => {
    try {
      if (empresa) {
        await q(`delete from categoria_produto where tenant_id = $1`, [empresa]);
        await q(`delete from empresa where id = $1`, [empresa]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  const comALinha = (lotes: any[]) => lotes.some((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => x.id === linhaId));
  const fila = (tipo: string) => q(`select tipo, tentativas from sync_fila where registro_id = $1 and tipo = $2`, [linhaId, tipo]);

  it('EDGE-R1-01: a linha que espera o pai na nuvem trava o apagamento (sai 2), e continua na fila', async () => {
    const nuvem = await nuvemDoEnvio((_n, lotes) =>
      comALinha(lotes)
        ? { status: 201, corpo: { resultado: { categoria_produto: { aplicadas: 0, ignoradas: 1, pendentes: [linhaId] } } } }
        : { status: 201, corpo: { resultado: {} } },
    );
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r.codigo).toBe(2); // antes: 0 — o instalador apagava o banco com a linha fora da nuvem
      expect(r.saida).toMatch(/categoria_produto: 1 esperam o pai na nuvem/);
      expect(await fila('reenvio')).toEqual([{ tipo: 'reenvio', tentativas: 1 }]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R1-01: a que esgota o reenvio fica marcada na fila (não some) e continua travando', async () => {
    // A linha já subiu antes (o cursor está depois dela) e está no reenvio pela 49ª vez: esta é a 50ª.
    await q(`update sync_state set valor = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff' where chave = 'push_categoria_produto'`);
    await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('reenvio', 'categoria_produto', $1, '{}', 49)`, [linhaId]);
    const nuvem = await nuvemDoEnvio((_n, lotes) =>
      comALinha(lotes)
        ? { status: 201, corpo: { resultado: { categoria_produto: { aplicadas: 0, ignoradas: 1, pendentes: [linhaId] } } } }
        : { status: 201, corpo: { resultado: {} } },
    );
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r.codigo).toBe(2);
      expect(r.saida).toMatch(/categoria_produto: 1 esgotaram o reenvio/);
      expect(await fila('reenvio_esgotado')).toHaveLength(1); // antes: apagada da fila — e o banco podia ser apagado
      expect(await fila('reenvio')).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R1-02: a recusa de um processo ANTERIOR trava o apagamento no processo seguinte; aceita depois, sai da fila', async () => {
    let aceitar = false;
    const nuvem = await nuvemDoEnvio((_n, lotes) =>
      comALinha(lotes) && !aceitar
        ? { status: 422, corpo: { statusCode: 422, message: 'nome inválido' } }
        : { status: 201, corpo: { resultado: {} } },
    );
    try {
      // 1º processo: a nuvem recusa a linha (dead-letter) e o cursor anda.
      const r1 = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r1.codigo).toBe(2);
      expect(await fila('recusada')).toEqual([{ tipo: 'recusada', tentativas: 1 }]);
      // 2º processo (o instalador roda um novo): o cursor já passou da linha — antes saía 0 aqui.
      const r2 = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r2.codigo).toBe(2);
      expect(r2.saida).toMatch(/categoria_produto: 1 recusadas pela nuvem/);
      expect(await fila('recusada')).toEqual([{ tipo: 'recusada', tentativas: 2 }]); // tentou de novo e contou
      // A nuvem passa a aceitar (o conteúdo foi corrigido do lado de lá): a tentativa explícita a leva e ela sai da fila.
      aceitar = true;
      const r3 = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r3.saida).not.toMatch(/recusadas pela nuvem/);
      expect(await fila('recusada')).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// RODADA 2 DA AUDITORIA DO EDGE (29/11/2026) — a descarga que o instalador faz antes de APAGAR o banco da loja (0 = pode
// apagar). EDGE-R1-02 (reteste): a falha AO GRAVAR a recusa era engolida e o cursor andava — o processo seguinte saía 0.
// EDGE-R2-01: a tabela que espera a reconciliação de colunas não sobe nada, e a linha local dela ficava depois do cursor —
// saía 0. EDGE-R2-03: o reenvio dos que esperavam o pai ia num corpo só (até 1.000 linhas; mil pedidos passam dos 10 MiB da
// API). EDGE-R2-11: o desvio de relógio guardado (o do último ciclo) travava a descarga com o relógio já corrigido.
// EDGE-R2-12: mil recusadas de uma tabela em espera escondiam a recusada de outra tabela. Mesmo arquivo: mexe no `sync_state`.
descrever('a descarga não libera apagar o banco com linha fora da nuvem — rodada 2 (EDGE-R1-02, EDGE-R2-01, 03, 11, 12)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;
  let linhaId = '';
  const idsDoTeste: string[] = [];

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    empresa = (await q(`insert into empresa (nome) values ('Teste descarga rodada 2') returning id`))[0].id;
  });

  // Cada caso: uma categoria NOVA logo depois do cursor, as outras tabelas com o cursor no fim (nada delas sobe), sem fila de
  // reconciliação e sem desvio de relógio guardado.
  beforeEach(async () => {
    await q(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s', 'reconciliacao')`);
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
    const [linha] = await q(
      `insert into categoria_produto (tenant_id, nome, updated_at) values ($1, 'Sobremesas', now()) returning id, updated_at::text as ts`,
      [empresa],
    );
    linhaId = linha.id;
    idsDoTeste.push(linha.id);
    const cursor = `${new Date(new Date(linha.ts).getTime() - 1000).toISOString()}|00000000-0000-0000-0000-000000000000`;
    await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [cursor]);
  });

  afterEach(async () => {
    await q(`delete from sync_fila where registro_id = any($1::uuid[]) or conteudo->>'teste' = 'edge-r2'`, [idsDoTeste]);
  });

  afterAll(async () => {
    try {
      await q(`drop trigger if exists zz_teste_falha_recusa on sync_fila`);
      await q(`drop function if exists zz_teste_falha_recusa()`);
      await q(`drop sequence if exists zz_teste_falha_recusa_seq`);
      if (empresa) {
        await q(`delete from categoria_produto where tenant_id = $1`, [empresa]);
        await q(`delete from fornecedor where tenant_id = $1`, [empresa]);
        await q(`delete from empresa where id = $1`, [empresa]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  const estado = async (chave: string) =>
    ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;
  const comALinha = (lotes: any[]) => lotes.some((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => x.id === linhaId));
  const fila = (tipo: string) => q(`select tipo, tentativas from sync_fila where registro_id = $1 and tipo = $2`, [linhaId, tipo]);
  const emEspera = (tabela: string) =>
    q(`insert into sync_state (chave, valor) values ('reconciliacao', $1) on conflict (chave) do update set valor = excluded.valor`, [
      JSON.stringify({ [tabela]: { cols: ['updated_at'], desde: new Date().toISOString(), rebobinado: true, pullOk: false } }),
    ]);

  it('EDGE-R1-02 (reteste): a falha ao GRAVAR a recusa não anda o cursor — o processo seguinte ainda trava', async () => {
    // A 1ª gravação da recusa DESTA linha falha (sequência: não volta no rollback); as seguintes passam.
    await q(`create sequence if not exists zz_teste_falha_recusa_seq`);
    await q(`select setval('zz_teste_falha_recusa_seq', 1, false)`);
    await q(`create or replace function zz_teste_falha_recusa() returns trigger language plpgsql as $f$
             begin
               if new.tipo = 'recusada' and new.registro_id = '${linhaId}'::uuid and nextval('zz_teste_falha_recusa_seq') = 1 then
                 raise exception 'falha simulada ao gravar a recusa';
               end if;
               return new;
             end $f$`);
    await q(`drop trigger if exists zz_teste_falha_recusa on sync_fila`);
    await q(`create trigger zz_teste_falha_recusa before insert on sync_fila for each row execute function zz_teste_falha_recusa()`);
    const nuvem = await nuvemDoEnvio((_n, lotes) =>
      comALinha(lotes)
        ? { status: 422, corpo: { statusCode: 422, message: 'nome inválido' } }
        : { status: 201, corpo: { resultado: {} } },
    );
    try {
      const r1 = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r1.codigo).not.toBe(0);
      expect(await fila('recusada')).toEqual([]); // a gravação falhou…
      // …e o processo seguinte (o instalador roda outro) a envia de novo e grava a recusa: antes o cursor já tinha passado da
      // linha, a fila estava vazia e ele saía 0 — o banco era apagado com a linha que a nuvem nunca aceitou.
      const r2 = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r2.codigo).toBe(2);
      expect(r2.saida).toMatch(/recusada\(s\) pela nuvem/);
      expect(await fila('recusada')).toEqual([{ tipo: 'recusada', tentativas: 1 }]);
    } finally {
      nuvem.srv.close();
      await q(`drop trigger if exists zz_teste_falha_recusa on sync_fila`);
    }
  });

  it('EDGE-R2-01: a tabela que espera a reconciliação, com linha local depois do cursor, trava o apagamento (sai 2)', async () => {
    await emEspera('categoria_produto');
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r.codigo).toBe(2); // antes: 0 — a linha nunca subiu e o instalador apagava o banco
      // N ≥ 1: no CI o banco é dividido entre as specs — as categorias de outras também ficam depois do cursor.
      expect(r.saida).toMatch(/categoria_produto: [1-9]\d* linha\(s\) — a tabela espera a reconcilia/);
      expect(nuvem.envios.some(comALinha)).toBe(false); // a tabela em espera não sobe nada
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-03: o reenvio dos que esperavam o pai vai em blocos do tamanho do envio, não num corpo só', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++)
      ids.push((await q(`insert into categoria_produto (tenant_id, nome, updated_at) values ($1, $2, now()) returning id`, [empresa, `Reenvio ${i}`]))[0].id);
    idsDoTeste.push(...ids);
    await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [FUTURO]); // já subiram: só o reenvio as leva
    for (const id of ids)
      await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('reenvio', 'categoria_produto', $1, '{}', 0)`, [id]);
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_LINHAS: '1' });
      const doReenvio = nuvem.envios.flat().filter((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => ids.includes(x.id)));
      expect(doReenvio.map((l: any) => l.linhas.length)).toEqual([1, 1, 1]); // antes: [3] — um corpo só, com tudo
      expect(await q(`select 1 from sync_fila where tipo = 'reenvio' and registro_id = any($1::uuid[])`, [ids])).toEqual([]);
      expect(r.saida).not.toMatch(/esperam o pai/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-02: a descarga (sem limite de tempo) não para no teto de páginas — leva tudo e confere o que ficou', async () => {
    const ids = [linhaId];
    for (let i = 0; i < 2; i++)
      ids.push((await q(`insert into categoria_produto (tenant_id, nome, updated_at) values ($1, $2, now()) returning id`, [empresa, `Página ${i}`]))[0].id);
    idsDoTeste.push(...ids);
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      // Uma linha por página e o teto (do envio com limite de tempo) em 2 páginas: a descarga não tem teto.
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_LINHAS: '1', SYNC_PUSH_MAX_PAGINAS: '2' });
      const subiram = new Set(nuvem.envios.flat().filter((l: any) => l.tabela === 'categoria_produto').flatMap((l: any) => l.linhas.map((x: any) => x.id)));
      expect(ids.every((id) => subiram.has(id))).toBe(true);
      expect(r.saida).not.toMatch(/descarregar FALHOU/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-11: o desvio guardado de um relógio já corrigido não trava a descarga — mede de novo com a nuvem', async () => {
    await q(`insert into sync_state (chave, valor) values ('relogio_desvio_s', '1200') on conflict (chave) do update set valor = excluded.valor`);
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(r.saida).not.toMatch(/envio suspenso pelo rel/); // antes: saía 1 sem contato nenhum com a nuvem
      expect(nuvem.envios.some(comALinha)).toBe(true); // a linha subiu
      expect(Math.abs(Number(await estado('relogio_desvio_s')))).toBeLessThan(60); // medido de novo
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-12: mil recusadas de uma tabela em espera não escondem a recusada de outra tabela', async () => {
    await emEspera('categoria_produto');
    await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas, atualizado_em)
             select 'recusada', 'categoria_produto', gen_random_uuid(), '{"teste":"edge-r2"}', 1, now() - interval '1 minute'
               from generate_series(1, 1000)`);
    const [forn] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor teste R2-12') returning id`, [empresa]);
    idsDoTeste.push(forn.id);
    await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas, atualizado_em)
             values ('recusada', 'fornecedor', $1, '{}', 1, now() - interval '1 minute')`, [forn.id]);
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      const subiu = nuvem.envios.flat().some((l: any) => l.tabela === 'fornecedor' && l.linhas?.some((x: any) => x.id === forn.id));
      expect(subiu).toBe(true); // antes: nunca tentada — as mil da tabela em espera ocupavam a página
      expect(await q(`select 1 from sync_fila where tipo = 'recusada' and registro_id = $1`, [forn.id])).toEqual([]);
      expect(r.codigo).toBe(2); // as mil da tabela em espera continuam travando
    } finally {
      nuvem.srv.close();
    }
  });

  // ── Conferência da rodada 2 (30/11/2026): os casos que faltavam e os defeitos achados de passagem ──

  // As linhas na fila de reenvio, depois do cursor (já "subiram"): só o reenvio as leva.
  const noReenvio = async (nomes: string[]) => {
    const ids: string[] = [];
    for (const nome of nomes)
      ids.push((await q(`insert into categoria_produto (tenant_id, nome, updated_at) values ($1, $2, now()) returning id`, [empresa, nome]))[0].id);
    idsDoTeste.push(...ids);
    await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [FUTURO]);
    for (const id of ids)
      await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('reenvio', 'categoria_produto', $1, '{}', 0)`, [id]);
    return ids;
  };
  const lotesCom = (nuvem: { envios: any[][] }, ids: string[]) =>
    nuvem.envios.flat().filter((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => ids.includes(x.id)));
  // Milhares de páginas: o daemon grava o estado a cada uma — sem esperar o disco em cada `commit` (só no teste; a lógica é a
  // mesma), o caso cabe no tempo do CI.
  const SEM_ESPERAR_O_DISCO = { PGOPTIONS: `${process.env.PGOPTIONS ?? ''} -c synchronous_commit=off`.trim() };

  it('DP-2: a tabela que sobe SEM as colunas novas (reconciliação em curso), com linha mudada aqui depois, trava o apagamento', async () => {
    // Reconciliação de `categoria_produto` desde 1 min atrás, com o `updated_at` real: o envio leva a linha SEM a coluna que
    // este servidor ainda não recebeu da nuvem ('nome', aqui) e o cursor anda — o valor dela, mudado aqui, só existe aqui.
    await q(`insert into sync_state (chave, valor) values ('reconciliacao', $1) on conflict (chave) do update set valor = excluded.valor`, [
      JSON.stringify({ categoria_produto: { cols: ['nome'], desde: new Date(Date.now() - 60_000).toISOString(), rebobinado: true, pullOk: false } }),
    ]);
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      const enviada = lotesCom(nuvem, [linhaId])[0]?.linhas.find((x: any) => x.id === linhaId);
      expect(enviada).toBeDefined();
      expect(enviada).not.toHaveProperty('nome'); // subiu sem a coluna
      expect(r.codigo).toBe(2); // antes: 0 — o instalador apagava o banco com o único valor da coluna
      expect(r.saida).toMatch(/categoria_produto: [1-9]\d* linha\(s\) — mudaram aqui depois da atualiza.+o e subiram SEM as colunas novas \(nome\)/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('DP-3: no reenvio, a nuvem recusa (422) UMA linha do bloco — as outras saem da fila e a recusada vira "recusada"', async () => {
    const ids = await noReenvio(['DP-3 a', 'DP-3 b', 'DP-3 c']);
    const veneno = ids[1];
    const nuvem = await nuvemDoEnvio((_n, lotes) =>
      lotes.some((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => x.id === veneno))
        ? { status: 422, corpo: { statusCode: 422, message: 'nome inválido' } }
        : { status: 201, corpo: { resultado: {} } },
    );
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      // antes: as três ficavam no 'reenvio' para sempre (o 4xx não isolava nem contava), e a descarga dizia "esperam o pai"
      expect(await q(`select registro_id::text as id, tipo, tentativas from sync_fila where registro_id = any($1::uuid[])`, [ids])).toEqual([
        { id: veneno, tipo: 'recusada', tentativas: 1 },
      ]);
      expect(r.codigo).toBe(2);
      expect(r.saida).toMatch(/categoria_produto: 1 recusadas pela nuvem/);
      expect(r.saida).not.toMatch(/esperam o pai/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('DP-3: a linha única recusada no reenvio (413, maior que o limite da API) vira "recusada" e não volta a cada ciclo', async () => {
    const [id] = await noReenvio(['DP-3 grande']);
    const nuvem = await nuvemDoEnvio((_n, lotes) =>
      lotes.some((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => x.id === id))
        ? { status: 413, corpo: { statusCode: 413, message: 'request entity too large' } }
        : { status: 201, corpo: { resultado: {} } },
    );
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(lotesCom(nuvem, [id])).toHaveLength(1); // uma tentativa, sem repetir a mesma linha sozinha
      expect(await q(`select tipo from sync_fila where registro_id = $1`, [id])).toEqual([{ tipo: 'recusada' }]);
      expect(r.saida).toMatch(/categoria_produto: 1 recusadas pela nuvem/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-03: o reenvio respeita o teto de BYTES — 3 linhas de ~3 KB com teto de 8.000 vão em [2, 1]', async () => {
    const ids = await noReenvio([0, 1, 2].map((i) => `Média ${i} ${'x'.repeat(3000)}`));
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_BYTES: '8000' });
      expect(lotesCom(nuvem, ids).map((l: any) => l.linhas.length).sort()).toEqual([1, 2]); // antes: [3] — um corpo só
      expect(await q(`select 1 from sync_fila where registro_id = any($1::uuid[])`, [ids])).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-03: a linha única maior que o teto de bytes vai sozinha e não segura as outras', async () => {
    const ids = await noReenvio(['Pequena 1', `Grande ${'x'.repeat(20_000)}`, 'Pequena 2']);
    const grande = ids[1];
    const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
    try {
      await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_BYTES: '8000' });
      const lotes = lotesCom(nuvem, ids);
      expect(lotes.find((l: any) => l.linhas.some((x: any) => x.id === grande))?.linhas).toHaveLength(1); // antes: 3
      expect(new Set(lotes.flatMap((l: any) => l.linhas.map((x: any) => x.id)))).toEqual(new Set(ids));
      expect(await q(`select 1 from sync_fila where registro_id = any($1::uuid[])`, [ids])).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-03: o bloco do reenvio que falha (503) fica na fila como estava; os outros saem; a descarga seguinte o leva', async () => {
    const ids = await noReenvio(['Repete 1', 'Repete 2', 'Repete 3']);
    let falhou: string | null = null;
    const nuvem = await nuvemDoEnvio((_n, lotes) => {
      const lote = lotes.find((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => ids.includes(x.id)));
      if (lote && !falhou) {
        falhou = lote.linhas[0].id;
        return { status: 503, corpo: { statusCode: 503, message: 'fora do ar' } };
      }
      return { status: 201, corpo: { resultado: {} } };
    });
    try {
      await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_LINHAS: '1' });
      // antes: um corpo só — o 503 deixava as três na fila
      expect(await q(`select registro_id::text as id, tipo, tentativas from sync_fila where registro_id = any($1::uuid[])`, [ids])).toEqual([
        { id: falhou, tipo: 'reenvio', tentativas: 0 },
      ]);
      await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_LINHAS: '1' });
      expect(await q(`select 1 from sync_fila where registro_id = any($1::uuid[])`, [ids])).toEqual([]);
      expect(lotesCom(nuvem, [falhou as unknown as string])).toHaveLength(2); // a 2ª descarga o levou
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-02: os dois lados do teto antigo (10.000 páginas) — com 10.000 e com 10.001 linhas, uma por página, todas sobem', async () => {
    // O teto antigo era fixo (10.000 páginas) e valia também na descarga: com a 10.001ª linha depois do cursor, saía 0.
    // Só no teste: o índice do envio é (tenant_id, updated_at, id) e o keyset da página não filtra a empresa — sem um índice
    // (updated_at, id), cada uma das 10 mil páginas varria a tabela inteira (a lógica é a mesma, só a leitura fica barata).
    await q(`create index if not exists zz_teste_fronteira_r202 on categoria_produto (updated_at, id)`);
    try {
      for (const total of [10_000, 10_001]) {
        const ids = (
          await q(
            `insert into categoria_produto (tenant_id, nome, updated_at)
             select $1, 'Fronteira ' || $2::int || ' ' || g, now() from generate_series(1, $2::int) g returning id`,
            [empresa, total],
          )
        ).map((x: any) => x.id as string);
        idsDoTeste.push(...ids);
        // O cursor logo antes das linhas novas (as dos casos anteriores ficam para trás).
        const [{ ts }] = await q(
          `select (min(updated_at) - interval '1 microsecond')::text as ts from categoria_produto where id = any($1::uuid[])`,
          [ids],
        );
        await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [`${ts}|ffffffff-ffff-ffff-ffff-ffffffffffff`]);
        const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
        try {
          const r = await rodarDaemon(
            '--descarregar',
            nuvem.url,
            { SYNC_FETCH_RETRIES: '1', SYNC_PUSH_MAX_LINHAS: '1', ...SEM_ESPERAR_O_DISCO },
            600_000,
          );
          const subiram = new Set<string>();
          for (const l of nuvem.envios.flat()) if (l.tabela === 'categoria_produto') for (const x of l.linhas ?? []) subiram.add(x.id);
          expect(ids.filter((id) => !subiram.has(id))).toEqual([]); // antes (10.001): a última ficava aqui e a descarga saía 0
          expect(r.saida).not.toMatch(/descarregar FALHOU/);
          if (/o envio parou antes do fim/.test(r.saida)) {
            // No CI as specs dividem o banco, e o daemon confere TODAS as tabelas que sobem (`linhasDepoisDoCursor`): outra spec
            // pode gravar em qualquer uma (e apagar na limpeza dela) enquanto este envio de 10 mil páginas anda — aí "parou
            // antes do fim" é a resposta CERTA, e é de fora. O que este teste garante é que o aviso NÃO é do nosso lote:
            // nenhuma das nossas linhas ficou depois do cursor do envio (a mesma comparação do daemon). Antes a prova
            // procurava, depois do fim, uma linha de fora em `categoria_produto` — e ela podia estar noutra tabela ou já ter
            // sido apagada pela limpeza da outra spec (caiu 2× no CI de 01/12, runs 46736981989 e 46743280851).
            const [{ valor }] = await q(`select valor from sync_state where chave = 'push_categoria_produto'`);
            const cursor = String(valor ?? '');
            const corte = cursor.indexOf('|');
            expect(corte).toBeGreaterThan(0);
            const [{ n }] = await q(
              `select count(*)::int as n from categoria_produto
                where id = any($1::uuid[])
                  and (updated_at > $2::timestamptz or (updated_at = $2::timestamptz and id > $3::uuid))`,
              [ids, cursor.slice(0, corte), cursor.slice(corte + 1)],
            );
            expect(n).toBe(0); // antes (10.001): a última ficava depois do cursor e o aviso era do nosso lote
          }
        } finally {
          nuvem.srv.close();
        }
      }
    } finally {
      await q(`drop index if exists zz_teste_fronteira_r202`);
    }
  }, 1_300_000);

  it('EDGE-R2-02: linha gravada aqui enquanto o último lote ia para a nuvem fica depois do cursor — sai 2, "o envio parou antes do fim"', async () => {
    let gravou = false;
    const nuvem = await nuvemDoEnvio((_n, lotes) => {
      if (!gravou && comALinha(lotes)) {
        gravou = true;
        // A loja grava outra categoria enquanto o lote está a caminho (a resposta demora): ela fica depois do cursor.
        pool
          .query(`insert into categoria_produto (tenant_id, nome, updated_at) values ($1, 'Gravada no meio do envio', now()) returning id`, [empresa])
          .then((x) => idsDoTeste.push(x.rows[0].id))
          .catch(() => undefined);
        return { status: 201, corpo: { resultado: {} }, atrasoMs: 500 };
      }
      return { status: 201, corpo: { resultado: {} } };
    });
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1' });
      expect(gravou).toBe(true);
      expect(r.codigo).toBe(2); // sem a conferência pelo cursor, saía 0: "tudo na nuvem"
      expect(r.saida).toMatch(/categoria_produto: [1-9]\d* linha\(s\) — o envio parou antes do fim/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-11: a medição do relógio que FALHA mantém a trava — sai 1, sem nenhum envio, e o desvio guardado fica', async () => {
    await q(`insert into sync_state (chave, valor) values ('relogio_desvio_s', '1200') on conflict (chave) do update set valor = excluded.valor`);
    const pedidos: string[] = [];
    const srv: Server = createServer((req, res) => {
      pedidos.push(req.url ?? '');
      if ((req.url ?? '').includes('/ping')) {
        req.socket.destroy(); // a nuvem não responde à medição
        return;
      }
      req.resume();
      req.on('end', () => {
        res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
        res.end('{}');
      });
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    try {
      const r = await rodarDaemon('--descarregar', `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`, { SYNC_FETCH_RETRIES: '1' });
      expect(pedidos.some((u) => u.includes('/ping'))).toBe(true); // tentou medir de novo
      expect(pedidos.filter((u) => u.includes('/sync/push'))).toEqual([]);
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/envio suspenso pelo rel/);
      expect(await estado('relogio_desvio_s')).toBe('1200');
    } finally {
      srv.close();
    }
  });

  it('EDGE-R2-12: 999, 1.000 e 1.001 recusadas de uma tabela que tenta — cada uma vai UMA vez, a de outra tabela também, e a fila zera', async () => {
    for (const total of [999, 1000, 1001]) {
      const forns = (
        await q(`insert into fornecedor (tenant_id, nome) select $1, 'Fornecedor R2-12 ' || g from generate_series(1, $2::int) g returning id`, [
          empresa,
          total,
        ])
      ).map((x: any) => x.id as string);
      // A outra tabela vem DEPOIS de 'fornecedor' na ordem das páginas (tabela, registro, tipo).
      const [uni] = await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [empresa, `Loja R2-12 ${total}`]);
      const todos = [...forns, uni.id as string];
      idsDoTeste.push(...todos);
      await q(
        `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas, atualizado_em)
         select 'recusada', 'fornecedor', x, '{}', 1, now() - interval '1 minute' from unnest($1::uuid[]) x`,
        [forns],
      );
      await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas, atualizado_em)
               values ('recusada', 'unidade', $1, '{}', 1, now() - interval '1 minute')`, [uni.id]);
      const nuvem = await nuvemDoEnvio(() => ({ status: 201, corpo: { resultado: {} } }));
      try {
        await rodarDaemon('--descarregar', nuvem.url, { SYNC_FETCH_RETRIES: '1', ...SEM_ESPERAR_O_DISCO }, 300_000);
        const vezes = new Map<string, number>();
        for (const l of nuvem.envios.flat())
          if (l.tabela === 'fornecedor' || l.tabela === 'unidade') for (const x of l.linhas ?? []) vezes.set(x.id, (vezes.get(x.id) ?? 0) + 1);
        expect(todos.filter((id) => vezes.get(id) !== 1)).toEqual([]); // nem repetida, nem esquecida
        expect(await q(`select count(*)::int as n from sync_fila where registro_id = any($1::uuid[])`, [todos])).toEqual([{ n: 0 }]);
      } finally {
        nuvem.srv.close();
      }
    }
  }, 900_000);
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// RODADA 2 DA AUDITORIA DO EDGE — o RECEBIMENTO (um ciclo do daemon real). EDGE-R2-04: a exclusão que um filho local bloqueia
// (23503) abortava a transação do recebimento — a exclusão seguinte e o cursor davam 25P02 e a página voltava inteira, todo
// ciclo. EDGE-R2-05: a fila das linhas que esperam o pai guardava só 5.000 e o cursor andava. Mesmo arquivo: mexe no `sync_state`.
descrever('o recebimento não para na exclusão bloqueada nem perde a fila — rodada 2 (EDGE-R2-04 e EDGE-R2-05)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let filaAntes: any[] = [];
  let empresa: string | null = null;

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    filaAntes = await q(`select tipo, tabela, registro_id, conteudo, tentativas from sync_fila where tipo in ('orfao', 'exclusao')`);
    empresa = (await q(`insert into empresa (nome) values ('Teste recebimento rodada 2') returning id`))[0].id;
  });

  // Sem reconciliação para semear (a marca da 1.29 já feita) e o envio com o cursor no fim: o ciclo só recebe.
  beforeEach(async () => {
    await q(`delete from sync_state where chave in ('reconciliacao', 'pull_cursores')`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    await q(`delete from sync_fila where tipo in ('orfao', 'exclusao')`);
  });

  afterAll(async () => {
    try {
      if (empresa) {
        await q(`delete from producao_pedido_item where tenant_id = $1`, [empresa]);
        await q(`delete from producao_pedido where tenant_id = $1`, [empresa]);
        await q(`delete from produto where tenant_id = $1`, [empresa]);
        await q(`delete from categoria_produto where tenant_id = $1`, [empresa]);
        await q(`delete from sync_exclusao where tenant_id = $1`, [empresa]);
        await q(`delete from empresa where id = $1`, [empresa]);
      }
      await q(`delete from sync_fila where tipo in ('orfao', 'exclusao')`);
      for (const o of filaAntes) {
        await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ($1,$2,$3,$4,$5)`, [
          o.tipo, o.tabela, o.registro_id, o.conteudo, o.tentativas,
        ]);
      }
      if (tabelaExistia) {
        await q(`delete from sync_state`);
        for (const l of estadoAntes) await q(`insert into sync_state (chave, valor) values ($1, $2)`, [l.chave, l.valor]);
      } else {
        await q(`drop table if exists sync_state`);
      }
    } finally {
      await pool.end();
    }
  });

  const estado = async (chave: string) =>
    ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;

  it('EDGE-R2-04: a exclusão bloqueada por um filho vai para a fila; a independente é aplicada e o cursor anda', async () => {
    const [p1] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Com produto') returning id`, [empresa]);
    const [p2] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Sem produto') returning id`, [empresa]);
    await q(`insert into produto (tenant_id, nome, categoria_id) values ($1, 'Produto preso', $2)`, [empresa, p1.id]);
    const agora = Date.now();
    const exclusao = (id: string, i: number) => ({
      id: randomUUID(), tenant_id: empresa, tabela: 'categoria_produto', registro_id: id, created_at: new Date(agora + i).toISOString(),
    });
    const e1 = exclusao(p1.id, 0);
    const e2 = exclusao(p2.id, 1);
    const cursor = `${e2.created_at}|${e2.id}`;
    const nuvem = await nuvemDoCiclo({ tabelas: { sync_exclusao: [e1, e2] }, cursores: { sync_exclusao: cursor } });
    try {
      await umCiclo(nuvem.url);
      // A independente saiu; a que o produto segura ficou e espera na fila.
      expect((await q(`select id from categoria_produto where id = any($1::uuid[])`, [[p1.id, p2.id]])).map((x: any) => x.id)).toEqual([p1.id]);
      expect(await q(`select tentativas from sync_fila where tipo = 'exclusao' and registro_id = $1`, [p1.id])).toEqual([{ tentativas: 1 }]);
      // O cursor andou junto (antes: 25P02 na gravação dele — a página voltava inteira, todo ciclo).
      expect(JSON.parse((await estado('pull_cursores')) ?? '{}').sync_exclusao).toBe(cursor);
    } finally {
      nuvem.srv.close();
    }
  });

  // DP-1 (conferência da rodada 2, 30/11/2026 — regressão do #1470): a `sync_exclusao` da nuvem não tem índice único (apagar,
  // recriar pelo envio de uma loja e apagar de novo grava duas). A mesma exclusão bloqueada entrava DUAS vezes no mesmo
  // `insert ... on conflict do update` da fila: 21000, a transação abortava, o cursor dava 25P02 — o recebimento parava de novo.
  const exclusaoDe = (id: string, quando: number) => ({
    id: randomUUID(), tenant_id: empresa, tabela: 'categoria_produto', registro_id: id, created_at: new Date(quando).toISOString(),
  });

  it('DP-1: a exclusão bloqueada que já esperava na fila e chega DE NOVO na página não derruba o recebimento', async () => {
    const [p1] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Presa na fila e na página') returning id`, [empresa]);
    const [p2] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Livre DP-1') returning id`, [empresa]);
    await q(`insert into produto (tenant_id, nome, categoria_id) values ($1, 'Produto que segura', $2)`, [empresa, p1.id]);
    await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('exclusao', 'categoria_produto', $1, '{}', 1)`, [p1.id]);
    const agora = Date.now();
    const e1 = exclusaoDe(p1.id, agora);
    const e2 = exclusaoDe(p2.id, agora + 1);
    const cursor = `${e2.created_at}|${e2.id}`;
    const nuvem = await nuvemDoCiclo({ tabelas: { sync_exclusao: [e1, e2] }, cursores: { sync_exclusao: cursor } });
    try {
      await umCiclo(nuvem.url);
      expect((await q(`select id from categoria_produto where id = any($1::uuid[])`, [[p1.id, p2.id]])).map((x: any) => x.id)).toEqual([p1.id]);
      expect(await q(`select tentativas from sync_fila where tipo = 'exclusao' and registro_id = $1`, [p1.id])).toEqual([{ tentativas: 2 }]);
      expect(JSON.parse((await estado('pull_cursores')) ?? '{}').sync_exclusao).toBe(cursor); // antes: 21000 → 25P02, não andava
    } finally {
      nuvem.srv.close();
    }
  });

  it('DP-1: duas exclusões da MESMA linha bloqueada na mesma página — uma linha na fila e o cursor anda', async () => {
    const [p3] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Presa duas vezes na página') returning id`, [empresa]);
    const [p4] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Livre DP-1 b') returning id`, [empresa]);
    await q(`insert into produto (tenant_id, nome, categoria_id) values ($1, 'Produto que segura b', $2)`, [empresa, p3.id]);
    const agora = Date.now();
    const pagina = [exclusaoDe(p3.id, agora), exclusaoDe(p3.id, agora + 1), exclusaoDe(p4.id, agora + 2)];
    const cursor = `${pagina[2].created_at}|${pagina[2].id}`;
    const nuvem = await nuvemDoCiclo({ tabelas: { sync_exclusao: pagina }, cursores: { sync_exclusao: cursor } });
    try {
      await umCiclo(nuvem.url);
      expect((await q(`select id from categoria_produto where id = any($1::uuid[])`, [[p3.id, p4.id]])).map((x: any) => x.id)).toEqual([p3.id]);
      expect(await q(`select tentativas from sync_fila where tipo = 'exclusao' and registro_id = $1`, [p3.id])).toEqual([{ tentativas: 1 }]);
      expect(JSON.parse((await estado('pull_cursores')) ?? '{}').sync_exclusao).toBe(cursor);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R2-05: 5.001 linhas esperando o pai ficam TODAS na fila (eram só as 5.000 primeiras) e entram quando os pais chegam', async () => {
    // 5.000 do pedido A que já esperavam de ciclos anteriores (na fila) + 1 do pedido B que chega agora, os dois pedidos (pais)
    // ainda ausentes.
    const pedidoA = randomUUID();
    const pedidoB = randomUUID();
    await q(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
       select 'orfao', 'producao_pedido_item', x.id,
              jsonb_build_object('id', x.id, 'tenant_id', $1::uuid, 'pedido_id', $2::uuid, 'descricao', 'Item antigo',
                                 'quantidade', '1', 'status', 'ok', 'updated_at', now()),
              1
         from (select gen_random_uuid() as id from generate_series(1, 5000)) x`,
      [empresa, pedidoA],
    );
    const nova = {
      id: randomUUID(), tenant_id: empresa, pedido_id: pedidoB, descricao: 'Item novo', quantidade: '1', status: 'ok',
      updated_at: new Date().toISOString(),
    };
    const nuvem = await nuvemDoCiclo({
      tabelas: { producao_pedido_item: [nova] },
      cursores: { producao_pedido_item: `${nova.updated_at}|${nova.id}` },
    });
    try {
      await umCiclo(nuvem.url);
      const n = (await q(`select count(*)::int as n from sync_fila where tipo = 'orfao' and tabela = 'producao_pedido_item'
                           and conteudo->>'tenant_id' = $1`, [empresa]))[0].n;
      expect(n).toBe(5001); // antes: 5.000 — a 5.001ª sumia e o cursor andava
      expect(await q(`select 1 from sync_fila where tipo = 'orfao' and registro_id = $1`, [nova.id])).toHaveLength(1);
    } finally {
      nuvem.srv.close();
    }
    // O ciclo seguinte traz os dois pedidos: as 5.001 entram e a fila zera.
    const agora = new Date().toISOString();
    const pais = [pedidoA, pedidoB].sort().map((id) => ({ id, tenant_id: empresa, updated_at: agora }));
    const nuvem2 = await nuvemDoCiclo({
      tabelas: { producao_pedido: pais },
      cursores: { producao_pedido: `${agora}|${pais[1].id}` },
    });
    try {
      await umCiclo(nuvem2.url);
      expect(await q(`select count(*)::int as n from producao_pedido_item where tenant_id = $1 and pedido_id = any($2::uuid[])`, [
        empresa, [pedidoA, pedidoB],
      ])).toEqual([{ n: 5001 }]); // antes: 5.000 — a que não coube na fila nunca mais apareceu
      expect(await q(`select count(*)::int as n from sync_fila where tipo = 'orfao' and conteudo->>'tenant_id' = $1`, [empresa])).toEqual([{ n: 0 }]);
    } finally {
      nuvem2.srv.close();
    }
  }, 300_000);
});
