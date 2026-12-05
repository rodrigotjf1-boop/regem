import { spawn } from 'node:child_process';
import { createServer, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Client, Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE, RODADA 1 DO PROMPT ÚNICO (04/12/2026) — o envio por cursor e a reconciliação do sync (frente A).
//  • EDGE-R1-51: o envio normal deixava para trás o pagamento cuja transação começou antes e confirmou depois de outro mais
//    novo já ter subido (o cursor passou da data dele); só a descarga da reinstalação conferia pelo id. Agora a conferência
//    pelo id roda de tempos em tempos na operação normal, nas tabelas de dinheiro, sem andar o cursor.
//  • EDGE-R1-55: o fim da reconciliação (a fila e a volta do cursor do envio) gravava por OUTRA conexão antes de a página
//    confirmar — a confirmação que falhava deixava a fila vazia e a coluna nova nula para sempre. Agora na mesma transação.
//  • EDGE-R1-71: a falha na leitura da fila da reconciliação virava "fila vazia" — a tabela que espera subia com o valor local
//    e o cursor andava. Agora o envio fica para o próximo ciclo, com o cursor parado.
// O daemon de verdade (processo filho) contra uma nuvem falsa, num banco de LOJA só deste arquivo (o daemon mexe no
// `sync_state`, sem empresa — ERR-329/ERR-451/ERR-990).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-envio-reconciliacao.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(240_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
const ZERO = '00000000-0000-0000-0000-000000000000';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NOME_LOJA = `regem_edge_r1a_${process.pid}_${Date.now()}`;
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
    await pool.end().catch(() => undefined); // antes do drop (que derruba as conexões abertas)
    if (lojaCriada) await noBancoGeral(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
  });
}

// ── A nuvem falsa ───────────────────────────────────────────────────────────────────────────────────────────────────────

type Nuvem = { srv: Server; url: string; envios: any[][]; recebidos: Set<string>; conferidas: string[] };

/**
 * `meus`: só esses ids podem "faltar" na conferência (o resto conta como já na nuvem). `pull()`: a página do recebimento.
 * `aoEnviar(lotes)`: chamado (e esperado) antes de responder o envio. `semConferencia`: a rota responde 404.
 */
async function nuvemFalsa(op: {
  meus: Set<string>;
  pull?: () => any;
  aoEnviar?: (lotes: any[]) => Promise<void>;
  semConferencia?: boolean;
}): Promise<Nuvem> {
  const envios: any[][] = [];
  const recebidos = new Set<string>();
  const conferidas: string[] = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', async () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      const json = (status: number, corpo: any, r: ServerResponse = res) => {
        if (r.writableEnded || r.destroyed) return;
        r.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        r.end(JSON.stringify(corpo));
      };
      try {
        if (caminho === '/sync/push') {
          const lotes: any[] = JSON.parse(b || '{}').lotes ?? [];
          envios.push(lotes);
          if (op.aoEnviar) await op.aoEnviar(lotes);
          for (const l of lotes) for (const x of l.linhas ?? []) recebidos.add(String(x.id));
          return json(201, { serverTime: new Date().toISOString(), resultado: {} });
        }
        if (caminho === '/sync/conferir-envio') {
          if (op.semConferencia) return json(404, { statusCode: 404, message: 'Cannot POST /api/v1/sync/conferir-envio' });
          const c = JSON.parse(b || '{}');
          conferidas.push(String(c.tabela));
          return json(200, { faltam: (c.ids ?? []).filter((id: string) => op.meus.has(id) && !recebidos.has(id)) });
        }
        if (caminho === '/sync/pull') return json(200, op.pull?.() ?? { tabelas: {}, cursores: {} });
        if (caminho.startsWith('/edge/comandos')) return json(200, []);
        return json(200, {});
      } catch (e: any) {
        return json(500, { message: String(e?.message ?? e) });
      }
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`, envios, recebidos, conferidas };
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

const comOId = (lotes: any[], tabela: string, id: string) =>
  lotes.some((l: any) => l.tabela === tabela && l.linhas?.some((x: any) => x.id === id));
const vezesEnviado = (envios: any[][], tabela: string, id: string) =>
  envios.reduce((n, lotes) => n + lotes.filter((l: any) => l.tabela === tabela).reduce((m: number, l: any) => m + (l.linhas ?? []).filter((x: any) => x.id === id).length, 0), 0);

// ── O banco da loja: estado do daemon por caso ─────────────────────────────────────────────────────────────────────────

const pool = URL_PG ? new Pool({ connectionString: URL_LOJA, max: 4 }) : (null as unknown as Pool);
const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
const estado = async (chave: string) =>
  ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;
const gravarEstado = (chave: string, valor: string) =>
  q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);
// Transação numa conexão só (o `pool.query` de cada linha pode cair noutra conexão).
async function emTransacao(fn: (c: any) => Promise<void>) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await fn(c);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

// Cada caso: todas as tabelas com o cursor do envio no fim (nada sobe pelo cursor), sem reconciliação, sem desvio de relógio,
// sem as passadas da conferência contínua, e as marcas de "uma vez" já dadas (a semeadura da 1.29, a instalação nova, as TVs).
async function estadoLimpo() {
  await q(`create table if not exists sync_state (chave text primary key, valor text)`);
  await q(
    `delete from sync_state where chave like 'push\\_%' or chave like 'conferencia\\_envio\\_%'
        or chave in ('reconciliacao', 'sync_colunas_ausentes', 'relogio_desvio_s', 'sync_falhando_desde', 'pull_cursores', 'pull_cursor')`,
  );
  const tabelas = (await q(`select distinct table_name from information_schema.columns
                             where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
  for (const t of tabelas) {
    await gravarEstado(`push_${t}`, FUTURO);
    await gravarEstado(`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  }
  for (const k of ['reconciliacao_pos_1_29_v1', 'push_instalacao_nova', 'tv_no_envio', 'limpeza_escopo_v1', 'reenvio_lancamento_caixa_v1']) {
    await gravarEstado(k, 'feito');
  }
}

// O fim do pool fica no `afterAll` do banco (antes do `drop ... with (force)`, que derruba as conexões ainda abertas).
if (URL_PG) pool.on('error', () => undefined);

// ── EDGE-R1-55 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('EDGE-R1-55: o fim da reconciliação grava na transação da página', () => {
  let empresa = '';
  const DESDE = '2026-12-01T00:00:00.000Z';

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste EDGE-R1-55') returning id`))[0].id;
    // A "interrupção antes do commit": um gatilho de restrição ADIADO que recusa a confirmação enquanto houver a marca.
    await q(`create table if not exists zz_r155_falhar (x int)`);
    await q(`create or replace function zz_r155_falha() returns trigger language plpgsql as $f$
             begin
               if exists (select 1 from zz_r155_falhar) then
                 raise exception 'falha simulada na confirmação da página (EDGE-R1-55)';
               end if;
               return null;
             end $f$`);
    await q(`drop trigger if exists zz_r155 on compra_lista`);
    await q(`create constraint trigger zz_r155 after insert or update on compra_lista deferrable initially deferred
             for each row execute function zz_r155_falha()`);
  });

  afterAll(async () => {
    await q(`drop trigger if exists zz_r155 on compra_lista`).catch(() => undefined);
    await q(`drop function if exists zz_r155_falha()`).catch(() => undefined);
    await q(`drop table if exists zz_r155_falhar`).catch(() => undefined);
    if (empresa) {
      await q(`delete from compra_lista where tenant_id = $1`, [empresa]).catch(() => undefined);
    }
  });

  beforeEach(estadoLimpo);

  // A compra daqui: o vencimento acabou de chegar (coluna nova, nula) e a cópia daqui é MAIS NOVA que a da nuvem (25/11 × 22/11):
  // o upsert pela regra da mais nova não a toca — só a reconciliação copia o vencimento. A nuvem: vencimento 12/12/2026.
  async function compraEmReconciliacao(nome: string) {
    const c = new Client({ connectionString: URL_LOJA, options: '-c regem.sync=on' });
    await c.connect();
    let linha: any;
    try {
      linha = (await c.query(
        `insert into compra_lista (tenant_id, nome, status, created_at, updated_at)
         values ($1, $2, 'rascunho', '2026-11-20T10:00:00Z', '2026-11-25T10:00:00Z') returning *`,
        [empresa, nome],
      )).rows[0];
    } finally {
      await c.end();
    }
    const daNuvem = JSON.parse(JSON.stringify(linha));
    daNuvem.vencimento = '2026-12-12';
    daNuvem.updated_at = '2026-11-22T10:00:00.000Z';
    await gravarEstado('reconciliacao', JSON.stringify({ compra_lista: { cols: ['vencimento'], desde: DESDE, rebobinado: true, pullOk: false } }));
    await gravarEstado('pull_cursores', JSON.stringify({ compra_lista: `2026-11-01T00:00:00.000Z|${ZERO}` }));
    return { id: linha.id as string, pagina: { tabelas: { compra_lista: [daNuvem] }, cursores: { compra_lista: `${daNuvem.updated_at}|${daNuvem.id}` } } };
  }
  const vencimento = async (id: string) =>
    (await q(`select to_char(vencimento, 'YYYY-MM-DD') v from compra_lista where id = $1`, [id]))[0]?.v ?? null;
  const naFila = async () => Object.keys(JSON.parse((await estado('reconciliacao')) ?? '{}'));

  it('controle: a página confirmada copia o vencimento, fecha a fila e volta o cursor do envio', async () => {
    const { id, pagina } = await compraEmReconciliacao('Compra controle R1-55');
    const nuvem = await nuvemFalsa({ meus: new Set(), pull: () => pagina });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(r.saida).toMatch(/sync ok/);
      expect(await vencimento(id)).toBe('2026-12-12');
      expect(await naFila()).toEqual([]);
      expect(await estado('push_compra_lista')).toBe(`${DESDE}|${ZERO}`);
    } finally {
      nuvem.srv.close();
    }
  });

  it('a confirmação que falha mantém a tarefa pendente (fila, cursor do envio e linhas voltam juntos); a seguinte completa', async () => {
    const { id, pagina } = await compraEmReconciliacao('Compra interrompida R1-55');
    await q(`insert into zz_r155_falhar values (1)`);
    const nuvem = await nuvemFalsa({ meus: new Set(), pull: () => pagina });
    try {
      const r1 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(r1.saida).toMatch(/falha simulada na confirmação da página/);
      expect(await vencimento(id)).toBeNull();
      // antes: o fim da fila ia por outra conexão e já tinha confirmado — a fila vazia e o cursor do envio em `desde`
      expect(await naFila()).toEqual(['compra_lista']);
      expect(await estado('push_compra_lista')).toBe(FUTURO);
      // A leitura seguinte, sem a falha: a reconciliação ainda pendente copia o vencimento (antes: nulo para sempre).
      await q(`delete from zz_r155_falhar`);
      const r2 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(r2.saida).toMatch(/sync ok/);
      expect(await vencimento(id)).toBe('2026-12-12');
      expect(await naFila()).toEqual([]);
      expect(await estado('push_compra_lista')).toBe(`${DESDE}|${ZERO}`);
    } finally {
      await q(`delete from zz_r155_falhar`).catch(() => undefined);
      nuvem.srv.close();
    }
  });
});

// ── EDGE-R1-71 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// A falha SÓ na leitura da fila: o `sync_state` vira tabela particionada por chave (a partição 'reconciliacao' à parte); o teste
// trava SÓ essa partição quando a nuvem recebe a conferência da credencial da descarga e CANCELA a leitura do daemon presa atrás
// dela (`pg_cancel_backend`, só nas conexões dele — `PGAPPNAME`, V72); depois solta. As outras chaves seguem livres.
descrever('EDGE-R1-71: o envio não libera a tabela quando não consegue ler a fila da reconciliação', () => {
  let empresa = '';
  const APP = `zz-r171-${process.pid}`;

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste EDGE-R1-71') returning id`))[0].id;
  });

  afterAll(async () => {
    if (empresa) await q(`delete from produto where tenant_id = $1`, [empresa]).catch(() => undefined);
  });

  beforeEach(estadoLimpo);

  // O produto pausado aqui, esperando a reconciliação do `updated_at` (o daqui é artificial: subir agora sobrescreveria a nuvem).
  async function produtoEsperando(nome: string) {
    const r = (await q(
      `insert into produto (tenant_id, nome, pausado_estoque, updated_at) values ($1, $2, true, now())
       returning id, updated_at::text as ts`,
      [empresa, nome],
    ))[0];
    const cursor = `${new Date(new Date(r.ts).getTime() - 1000).toISOString()}|${ZERO}`;
    await gravarEstado('push_produto', cursor);
    await gravarEstado('reconciliacao', JSON.stringify({ produto: { cols: ['updated_at'], desde: new Date().toISOString(), rebobinado: true, pullOk: false } }));
    return { id: r.id as string, cursor };
  }

  it('controle: com a fila lida, o produto que espera não sobe e o cursor fica', async () => {
    const { id, cursor } = await produtoEsperando('Produto controle R1-71');
    const nuvem = await nuvemFalsa({ meus: new Set([id]) });
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url);
      expect(nuvem.envios.some((l) => comOId(l, 'produto', id))).toBe(false);
      expect(await estado('push_produto')).toBe(cursor);
      expect(d.codigo).not.toBe(0);
    } finally {
      nuvem.srv.close();
    }
  });

  it('com a leitura da fila caindo, o produto NÃO sobe, o cursor fica e a descarga sai 1', async () => {
    const { id, cursor } = await produtoEsperando('Produto com a fila ilegível R1-71');
    // O `sync_state` particionado: a chave 'reconciliacao' numa partição só dela.
    await emTransacao(async (c) => {
      await c.query(`create table sync_state_p (chave text not null primary key, valor text) partition by list (chave)`);
      await c.query(`create table sync_state_rec partition of sync_state_p for values in ('reconciliacao')`);
      await c.query(`create table sync_state_resto partition of sync_state_p default`);
      await c.query(`insert into sync_state_p select chave, valor from sync_state`);
      await c.query(`alter table sync_state rename to sync_state_plana`);
      await c.query(`alter table sync_state_p rename to sync_state`);
    });
    const trava = new Client({ connectionString: URL_LOJA });
    await trava.connect();
    const pidTrava = (await trava.query('select pg_backend_pid() as p')).rows[0].p as number;
    let travada = false;
    let cancelou = false;
    let outraPresa = '';
    const nuvem = await nuvemFalsa({
      meus: new Set([id]),
      // A conferência da credencial (o envio vazio, antes de tudo): trava a partição da fila ANTES de responder.
      aoEnviar: async (lotes) => {
        if (travada || lotes.length) return;
        travada = true;
        await trava.query('begin');
        await trava.query('lock table sync_state_rec in access exclusive mode');
      },
    });
    const vigia = (async () => {
      const fim = Date.now() + 120_000;
      while (Date.now() < fim) {
        if (travada) {
          const presas = await q(
            `select pid, query from pg_stat_activity
              where application_name = $1 and wait_event_type = 'Lock' and $2 = any(pg_blocking_pids(pid))`,
            [APP, pidTrava],
          );
          for (const x of presas) {
            if (!cancelou && /select valor from sync_state where chave/i.test(x.query)) {
              await q('select pg_cancel_backend($1)', [x.pid]);
              cancelou = true;
            } else if (!cancelou) {
              outraPresa = String(x.query).slice(0, 200);
            }
          }
          if (cancelou || outraPresa) {
            await espera(300);
            break;
          }
        }
        await espera(40);
      }
      await trava.query('rollback').catch(() => undefined);
    })();
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url, { PGAPPNAME: APP });
      await vigia;
      expect(outraPresa).toBe('');
      expect(cancelou).toBe(true);
      // antes: a falha virava "fila vazia" — o produto subia com o valor local da pausa e o cursor andava
      expect(nuvem.envios.some((l) => comOId(l, 'produto', id))).toBe(false);
      expect(await estado('push_produto')).toBe(cursor);
      expect(d.codigo).toBe(1);
      expect(d.saida).toMatch(/a fila da reconciliação não pôde ser lida/);
    } finally {
      await trava.query('rollback').catch(() => undefined);
      await trava.end().catch(() => undefined);
      nuvem.srv.close();
      // O `sync_state` volta a ser a tabela comum (com o que ficou nele).
      await emTransacao(async (c) => {
        await c.query(`create table sync_state_volta (chave text primary key, valor text)`);
        await c.query(`insert into sync_state_volta select chave, valor from sync_state`);
        await c.query(`drop table sync_state`);
        await c.query(`drop table sync_state_plana`);
        await c.query(`alter table sync_state_volta rename to sync_state`);
      });
    }
  });
});
