import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { Client, Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R3-09 (auditoria do Edge R3, PDF 6062b7b7, 09/12/2026 — V37, V153): "Uma falha ao consultar a batida manda uma loja em dia
// refazer a sincronização inteira". O servidor da loja com a batida e o fim de ciclo de AGORA em `edge_status` e o cursor de um
// cadastro sem alteração (fornecedor) de 60 dias: o pull mantinha os cursores. Com UMA consulta a `edge_status` cancelada (57014),
// o mesmo pull devolvia `reinicializar=true` — o `catch { return true; }` de `precisaReinicializar` — e o daemon rebobinava tudo
// (`pull_cursor` em 1970, `pull_cursores` vazio, `restaurar_solicitado=1`).
// Agora só a AUSÊNCIA comprovada (sem linha; a tabela que não existe, 42P01) vale a regra antiga; a falha de passagem repete a
// leitura uma vez e, se continuar, o pull responde 503 com o motivo (a loja tenta de novo, nada é aplicado).
//
// O 57014 é DE VERDADE: a leitura do status fica presa atrás de uma trava do teste e é cancelada por `pg_cancel_backend`, achada
// pelo `pg_blocking_pids` a partir da conexão do teste e pelo nome da aplicação do serviço (V72, ERR-298). No CI o banco é DIVIDIDO
// entre as specs: uma trava na `edge_status` de todos seguraria as outras. Por isso o serviço deste teste lê uma cópia PRIVADA da
// tabela (mesmas colunas, num esquema só deste arquivo, à frente no `search_path` da conexão dele); o resto do pull lê o `public`.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('reinicializar-status-sem-leitura-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const diasAtras = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const HOJE = diasAtras(0.01);
const PARADA = () => ({ fornecedor: `${diasAtras(60)}|${randomUUID()}` }); // o cadastro sem alteração há 60 dias
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ESQ = `zz_r3_09_${process.pid}_${Date.now().toString(36)}`;
const APP = `zz-r3-09-${process.pid}`;

/** Cada leitura do status que o serviço fez: o código do erro (o do Postgres) ou "ok". */
type Leitura = { resultado?: string };

async function ate(cond: () => boolean | Promise<boolean>, oQue: string, prazoMs = 30_000) {
  const fim = Date.now() + prazoMs;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error(`o teste esperou demais: ${oQue}`);
    await esperar(15);
  }
}

descrever('EDGE-R3-09 — a falha ao ler o status do servidor nunca vira "recomece do zero"', () => {
  let base: Pool;
  let pool: Pool;
  let svc: SyncService;
  const leituras: Leitura[] = [];
  const avisos: string[] = [];
  let simular42P01 = false;
  const criadas: string[] = [];

  beforeAll(async () => {
    base = new Pool({ connectionString: URL_PG, max: 4 });
    await base.query(`create schema ${ESQ}`);
    await base.query(`create table ${ESQ}.edge_status (like public.edge_status including all)`);
    // O serviço numa conexão própria: o nome da aplicação acha a sessão dele; o `search_path` põe a cópia privada da tabela à
    // frente (só a `edge_status` existe no esquema do teste — o resto do pull lê o `public`).
    pool = new Pool({ connectionString: URL_PG, max: 3, application_name: APP, options: `-c search_path=${ESQ},public` });
    // Observa (não altera) cada leitura do status: o resultado de verdade do Postgres. O 42P01 é o único simulado — a tabela que
    // não existe não dá para provocar com o `public` atrás no caminho.
    const original = pool.query.bind(pool) as (...a: any[]) => any;
    (pool as any).query = (cfg: any, ...resto: any[]) => {
      const texto = String(typeof cfg === 'string' ? cfg : cfg?.text ?? '');
      if (!/from edge_status where equipamento_id/.test(texto)) return original(cfg, ...resto);
      const l: Leitura = {};
      leituras.push(l);
      if (simular42P01) {
        l.resultado = '42P01';
        const e: any = new Error('relation "edge_status" does not exist (simulado)');
        e.code = '42P01';
        return Promise.reject(e);
      }
      const p = original(cfg, ...resto);
      p.then(
        () => (l.resultado = 'ok'),
        (e: any) => (l.resultado = String(e?.code ?? 'sem código')),
      );
      return p;
    };
    svc = new SyncService(drizzle(pool, { schema }) as any);
    const anotar = (m: unknown) => avisos.push(String(m));
    (svc as any).logger = { log: () => undefined, warn: anotar, error: anotar, debug: () => undefined, verbose: () => undefined };
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (!base) return;
    for (const t of criadas) await base.query('delete from empresa where id = $1', [t]).catch(() => undefined);
    await base.query(apagarEsquemaDeTeste(ESQ)).catch(() => undefined);
    await base.end();
  });

  beforeEach(() => {
    leituras.length = 0;
    avisos.length = 0;
    simular42P01 = false;
  });

  /** Uma empresa do teste e o status do servidor dela (na cópia privada): batida e fim de ciclo como pedidos. */
  async function servidor(recebido: string, saude: any): Promise<{ t: string; eq: string }> {
    const t = randomUUID();
    await base.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R3-09')`, [t]);
    criadas.push(t);
    const eq = randomUUID();
    await base.query(
      `insert into ${ESQ}.edge_status (equipamento_id, tenant_id, versao, estado, saude, recebido_em)
       values ($1, $2, '1.30.18', 'sync_ok', $3::jsonb, $4)`,
      [eq, t, saude ? JSON.stringify(saude) : null, recebido],
    );
    return { t, eq };
  }
  const emDia = () => servidor(new Date().toISOString(), { fimDeCicloEm: new Date().toISOString(), syncFalhandoDesde: null });

  /** A sessão do serviço presa atrás da conexão do teste (V72): pelo `pg_blocking_pids` dela e pelo nome da aplicação. */
  async function presaAtras(trava: PoolClient): Promise<number | null> {
    const [{ pid: meu }] = (await trava.query('select pg_backend_pid() as pid')).rows;
    const r = await base.query(
      `select pid from pg_stat_activity where application_name = $1 and $2::int = any(pg_blocking_pids(pid))`,
      [APP, meu],
    );
    return r.rows[0]?.pid ?? null;
  }

  /**
   * `iniciar()` com a leitura do status CANCELADA `vezes` vezes (57014 de verdade). A trava fica com o teste até as `vezes` leituras
   * falharem; depois sai e o resto corre livre. Devolve o resultado (ou o erro) e o resultado de cada leitura.
   */
  async function comALeituraCancelada<T>(vezes: number, iniciar: () => Promise<T>, prazoMs = 30_000) {
    const trava = await base.connect();
    let solta = false;
    const soltar = async () => {
      if (solta) return;
      solta = true;
      await trava.query('rollback').catch(() => undefined);
      trava.release();
    };
    try {
      await trava.query('begin');
      await trava.query(`lock table ${ESQ}.edge_status in access exclusive mode`);
      let terminou = false;
      const p = iniciar().then(
        (v: T) => ({ v, e: undefined as any }),
        (e: any) => ({ v: undefined as T | undefined, e }),
      );
      void p.then(() => (terminou = true));
      for (let n = 1; n <= vezes; n++) {
        // A n-ésima leitura presa atrás do teste (ou já terminou — o código antigo não repete).
        let pid: number | null = null;
        await ate(async () => terminou || (leituras.length >= n && (pid = await presaAtras(trava)) != null), `a leitura ${n} presa`, prazoMs);
        if (terminou) break;
        await base.query('select pg_cancel_backend($1)', [pid]);
        await ate(() => terminou || leituras[n - 1]?.resultado != null, `a leitura ${n} cancelada`, prazoMs);
      }
      await soltar();
      return { ...(await p), leituras: leituras.map((l) => l.resultado ?? 'sem resposta') };
    } finally {
      await soltar();
    }
  }
  /** O pull do serviço com a leitura do status cancelada `vezes` vezes. */
  async function pullComALeituraCancelada(t: string, eq: string, vezes: number, desde = HOJE) {
    const x = await comALeituraCancelada(vezes, () => svc.pull(t, desde, PARADA(), null, eq) as Promise<any>);
    return { r: x.v as any, e: x.e, leituras: x.leituras };
  }

  it('controle: servidor em dia, cadastro parado há 60 dias, a leitura passa → não recomeça', async () => {
    const { t, eq } = await emDia();
    const r: any = await svc.pull(t, HOJE, PARADA(), null, eq);
    expect({ reinicializar: r.reinicializar, leituras: leituras.map((l) => l.resultado) }).toEqual({ reinicializar: undefined, leituras: ['ok'] });
  });

  it('o cenário do auditor: UMA leitura cancelada (57014) → repete a leitura e NÃO recomeça', async () => {
    const { t, eq } = await emDia();
    const x = await pullComALeituraCancelada(t, eq, 1);
    // antes: { reinicializar: true, leituras: ['57014'] } — o catch devolvia "sem status" e a loja em dia rebobinava tudo
    expect({ erro: x.e?.message, reinicializar: x.r?.reinicializar, leituras: x.leituras }).toEqual({
      erro: undefined,
      reinicializar: undefined,
      leituras: ['57014', 'ok'],
    });
  });

  it('a falha que continua: as duas leituras canceladas → 503 com o motivo, nunca "reinicializar"', async () => {
    const { t, eq } = await emDia();
    const x = await pullComALeituraCancelada(t, eq, 2);
    // antes: resolvia com reinicializar=true depois da 1ª falha (e nunca repetia)
    expect({
      status: x.e instanceof HttpException ? x.e.getStatus() : x.e ? `outro erro: ${x.e.message}` : 'resolveu',
      reinicializar: x.r?.reinicializar,
      leituras: x.leituras,
    }).toEqual({ status: 503, reinicializar: undefined, leituras: ['57014', '57014'] });
    expect(String(x.e.message)).toMatch(/status do servidor da loja/);
    expect(avisos.some((m) => /status do servidor da loja .* não lido \(duas tentativas\).*57014/.test(m))).toBe(true);
  });

  it('o servidor parado há 40 dias com a 1ª leitura cancelada → repete, lê o status e recomeça (o status decide)', async () => {
    const { t, eq } = await servidor(diasAtras(40), { fimDeCicloEm: diasAtras(40) });
    const x = await pullComALeituraCancelada(t, eq, 1, diasAtras(40));
    expect({ erro: x.e?.message, reinicializar: x.r?.reinicializar, leituras: x.leituras }).toEqual({
      erro: undefined,
      reinicializar: true,
      leituras: ['57014', 'ok'],
    });
  });

  it('ausência comprovada — servidor sem linha de status (nunca bateu) → a regra antiga: recomeça', async () => {
    const { t } = await emDia();
    const r: any = await svc.pull(t, HOJE, PARADA(), null, randomUUID());
    expect({ reinicializar: r.reinicializar, leituras: leituras.map((l) => l.resultado) }).toEqual({ reinicializar: true, leituras: ['ok'] });
  });

  it('ausência comprovada — banco sem a tabela (42P01) → a regra antiga: recomeça, sem repetir a leitura', async () => {
    const { t, eq } = await emDia();
    simular42P01 = true;
    const r: any = await svc.pull(t, HOJE, PARADA(), null, eq);
    expect({ reinicializar: r.reinicializar, leituras: leituras.map((l) => l.resultado) }).toEqual({ reinicializar: true, leituras: ['42P01'] });
  });

  // ── Ponta a ponta: o servidor da loja (`edge/sync-daemon.mjs`) contra uma nuvem falsa cujo `/sync/pull` é o SERVIÇO de verdade ──
  // O BANCO DA LOJA deste bloco é próprio (V6, ERR-990): o daemon mexe no `sync_state` (sem empresa) — no banco dividido do CI isso
  // atravessaria as outras specs. Um banco novo com as migrations do instalador, como o do `desempenho-r2-daemon.spec`.
  describe('o servidor da loja diante da falha: os cursores ficam e nada recomeça', () => {
    const RAIZ = join(__dirname, '..', '..', '..');
    // SYNC_DAEMON_DO_TESTE: outra cópia do daemon (o daemon não mudou neste item; o padrão é o da pasta `edge`).
    const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(RAIZ, 'edge', 'sync-daemon.mjs');
    const APLICAR = join(RAIZ, 'scripts', 'apply-all-local.mjs');
    const NOME_LOJA = `regem_r3_09_${process.pid}_${Date.now()}`;
    const URL_LOJA = (() => {
      const u = new URL(String(URL_PG));
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })();
    const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
    const CHAVES_DO_REINICIO = ['reinicializando', 'restaurar_solicitado', 'pull_cursores', 'pull_cursor', 'reinicializado_em'];
    let loja: Pool;
    let lojaCriada = false;
    const q = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
    const gravarEstado = (chave: string, valor: string) =>
      q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);
    const estado = async () => {
      const e: Record<string, string> = {};
      for (const x of await q(`select chave, valor from sync_state where chave = any($1::text[])`, [CHAVES_DO_REINICIO])) e[x.chave] = x.valor;
      return e;
    };
    async function noBancoGeral(texto: string) {
      const c = new Client({ connectionString: URL_PG });
      await c.connect();
      try {
        await c.query(texto);
      } finally {
        await c.end();
      }
    }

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
      loja = new Pool({ connectionString: URL_LOJA, max: 2 });
      await q(`create table if not exists sync_state (chave text primary key, valor text)`);
      // Sem reconciliação pós-atualização em curso e sem a semeadura da instalação nova; o envio com todos os cursores no fim
      // (nada sobe — o teste olha só o recebimento).
      await gravarEstado('reconciliacao_pos_1_29_v1', 'feito');
      await gravarEstado('push_instalacao_nova', 'feito');
      await q(
        `insert into sync_state (chave, valor)
         select 'push_' || t.table_name, $1 from (select distinct table_name from information_schema.columns
                                                  where table_schema = current_schema() and column_name = 'tenant_id') t
         union all
         select 'push_' || t.table_name || '__id', 'ffffffff-ffff-ffff-ffff-ffffffffffff'
           from (select distinct table_name from information_schema.columns
                  where table_schema = current_schema() and column_name = 'tenant_id') t
         on conflict (chave) do update set valor = excluded.valor`,
        [FUTURO],
      );
    }, 300_000);

    afterAll(async () => {
      if (loja) await loja.end();
      if (lojaCriada) await noBancoGeral(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
    });

    /** A nuvem falsa: o `/sync/pull` chama o serviço de verdade (o erro dele vira a resposta HTTP, como no Nest); o resto responde vazio. */
    async function nuvem(t: string, eq: string): Promise<{ srv: Server; url: string; pulls: number[] }> {
      const pulls: number[] = [];
      const srv = createServer((req, res) => {
        let b = '';
        req.on('data', (c) => (b += c));
        req.on('end', () => {
          const u = new URL(req.url ?? '/', 'http://x');
          const caminho = u.pathname.replace(/^\/api\/v1/, '');
          const json = (status: number, corpo: any) => {
            if (res.writableEnded || res.destroyed) return;
            res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(corpo));
          };
          if (caminho === '/sync/pull') {
            const desde = u.searchParams.get('desde') ?? undefined;
            const cursores = JSON.parse(u.searchParams.get('cursores') || '{}');
            svc.pull(t, desde, cursores, null, eq).then(
              (r: any) => {
                pulls.push(200);
                json(200, r);
              },
              (e: any) => {
                // Como o Nest responde: o texto da exceção vira `{ statusCode, message }`.
                const status = e instanceof HttpException ? e.getStatus() : 500;
                const corpo = e instanceof HttpException ? e.getResponse() : String(e?.message ?? e);
                pulls.push(status);
                json(status, typeof corpo === 'string' ? { statusCode: status, message: corpo } : corpo);
              },
            );
            return;
          }
          if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
          if (caminho === '/sync/conferir-envio') return json(200, { faltam: [], porAlvo: true });
          if (caminho === '/sync/snapshot') return json(404, { statusCode: 404, message: 'sem arquivo de restauração no teste' });
          if (caminho === '/sync/pedidos-pendentes') return req.method === 'GET' ? json(200, { pedidos: [] }) : json(201, { tabelas: {} });
          if (caminho.startsWith('/edge/comandos')) return json(200, []);
          if (caminho === '/edge/telemetria') return json(201, {});
          return json(200, {});
        });
      });
      await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
      return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`, pulls };
    }

    function rodarDaemon(cloud: string): Promise<{ codigo: number; saida: string }> {
      return new Promise((resolve) => {
        const p = spawn(process.execPath, [DAEMON, '--um-ciclo'], {
          env: {
            ...process.env,
            EDGE_DATABASE_URL: URL_LOJA,
            DATABASE_URL: URL_LOJA,
            CLOUD_API: cloud,
            SYNC_TOKEN: 'token-do-servidor',
            SYNC_FETCH_RETRIES: '1', // uma resposta por pull: a coreografia do cancelamento é a de uma requisição
            EDGE_UNIDADE_ID: '',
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

    /** A loja em dia: o dado mais novo de agora há pouco e o cadastro (fornecedor) parado há 60 dias. */
    async function lojaEmDia() {
      await q(`delete from sync_state where chave = any($1::text[])`, [
        [...CHAVES_DO_REINICIO, 'restaurando', 'restore_erro', 'restore_progresso', 'sync_falhando_desde'],
      ]);
      const cursores = PARADA();
      await gravarEstado('pull_cursor', HOJE);
      await gravarEstado('pull_cursores', JSON.stringify(cursores));
      return cursores;
    }

    it('a falha que continua: a nuvem responde 503 e o servidor da loja não rebobina nada (tenta no próximo ciclo)', async () => {
      const { t, eq } = await emDia();
      const cursores = await lojaEmDia();
      const n = await nuvem(t, eq);
      try {
        const x = await comALeituraCancelada(2, () => rodarDaemon(n.url), 90_000);
        const d = x.v as { codigo: number; saida: string };
        // antes: a nuvem respondia 200 com `reinicializar` (uma leitura só) e o daemon gravava pull_cursor 1970, pull_cursores {}
        // e pedia a restauração (o estado abaixo, depois da tentativa de restauração do mesmo ciclo)
        expect({ leituras: x.leituras, pulls: n.pulls, estado: await estado() }).toEqual({
          leituras: ['57014', '57014'],
          pulls: [503],
          estado: { pull_cursor: HOJE, pull_cursores: JSON.stringify(cursores) },
        });
        expect(d.saida).toMatch(/sync FALHOU: pull HTTP 503: .*status do servidor da loja/);
        expect(d.saida).not.toMatch(/ressincronizando do começo/);
      } finally {
        n.srv.close();
      }
    });

    it('a falha de passagem: a nuvem repete a leitura, responde 200 sem "reinicializar" e os cursores seguem', async () => {
      const { t, eq } = await emDia();
      const cursores = await lojaEmDia();
      const n = await nuvem(t, eq);
      try {
        const x = await comALeituraCancelada(1, () => rodarDaemon(n.url), 90_000);
        const d = x.v as { codigo: number; saida: string };
        const e = await estado();
        // O cadastro parado segue com a posição dele; nada de rebobinar nem de restauração pedida.
        // antes: uma leitura só, `reinicializar` na resposta, fornecedor sem posição, pull_cursor 1970 e reinicializando=1
        expect({
          leituras: x.leituras,
          pulls: n.pulls,
          fornecedor: JSON.parse(e.pull_cursores ?? '{}').fornecedor,
          pullCursorNaEpoca: e.pull_cursor === '1970-01-01T00:00:00Z',
          reinicializando: e.reinicializando,
          restaurarSolicitado: e.restaurar_solicitado,
          reinicializadoEm: e.reinicializado_em,
        }).toEqual({
          leituras: ['57014', 'ok'],
          pulls: [200],
          fornecedor: cursores.fornecedor,
          pullCursorNaEpoca: false,
          reinicializando: undefined,
          restaurarSolicitado: undefined,
          reinicializadoEm: undefined,
        });
        expect(d.saida).toMatch(/sync ok — pull \d+ linha\(s\)/);
        expect(d.saida).not.toMatch(/ressincronizando do começo/);
      } finally {
        n.srv.close();
      }
    });
  });
});
