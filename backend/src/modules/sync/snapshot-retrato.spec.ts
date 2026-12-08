import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as http from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import 'reflect-metadata';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-84 (auditoria do Edge, PDF 345cb252, 07/12/2026): "A restauração mistura horários e pode deixar uma alteração fora dos
// próximos pulls". O arquivo da restauração (`/sync/snapshot`) lia cada página de 1.000 numa consulta solta: 1.001 clientes,
// depois da 1ª página o cliente 1 muda às 10:01 e o 1.001 às 10:02. O arquivo saía com o cliente 1 ANTIGO e o 1.001 NOVO; o
// servidor da loja posiciona o cursor de recebimento na maior linha do arquivo (10:02, `snapshot-carga.mjs`) e o recebimento
// seguinte não trazia a mudança das 10:01 — o cadastro ficava velho na loja para sempre. Agora todas as páginas e tabelas do
// arquivo são lidas num retrato só (transação REPEATABLE READ só de leitura): ou as duas mudanças estão no arquivo, ou nenhuma, e
// o cursor que sai dele nunca passa de uma mudança que ficou fora.
//
// O cursor da loja é o do daemon DE VERDADE (`edge/snapshot-carga.mjs`, avaliado como texto, como no `snapshot-carga.spec`). A API
// roda sobre UMA conexão (V136): dentro da transação, nada de pool — com outra consulta pelo pool, o teste trava.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('snapshot-retrato.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(180_000);

function carregar(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((x) => x[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const carga = carregar('snapshot-carga.mjs');

/** O banco da API com um gancho DEPOIS de cada consulta (pelo `db` e pelo `tx` da transação). */
function comGancho(db: any, depois: (linhas: any[]) => Promise<void>): any {
  const envolver = (alvo: any): any =>
    new Proxy(alvo, {
      get(o, p) {
        if (p === 'execute')
          return async (...a: any[]) => {
            const r = await o.execute(...a);
            await depois(r?.rows ?? r);
            return r;
          };
        if (p === 'transaction') return (fn: any, cfg: any) => o.transaction((tx: any) => fn(envolver(tx)), cfg);
        const v = o[p];
        return typeof v === 'function' ? v.bind(o) : v;
      },
    });
  return envolver(db);
}

/** O arquivo como o servidor da loja recebe (NDJSON gzip), separado por tabela. */
async function arquivo(svc: SyncService, tenantId: string): Promise<Record<string, any[]>> {
  const chunks: Buffer[] = [];
  const res: any = new PassThrough();
  res.setHeader = () => undefined;
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  const fim = new Promise((r) => res.on('end', r));
  await svc.snapshot(tenantId, res);
  await fim;
  const objs = gunzipSync(Buffer.concat(chunks))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  expect(objs[objs.length - 1].__fim).toBe(true);
  const saida: Record<string, any[]> = {};
  let atual = '';
  for (const o of objs) {
    if (o.__t) atual = o.__t;
    else if (!o.__fim) (saida[atual] ??= []).push(o);
  }
  return saida;
}

descrever('EDGE-R1-84 — o arquivo da restauração é um retrato só (as páginas não misturam horários)', () => {
  let pool: Pool; // o do teste (as mudanças no meio do arquivo)
  let poolApi: Pool; // o da API: UMA conexão
  const T = randomUUID();
  const ids = Array.from({ length: 1001 }, () => randomUUID()).sort(); // o arquivo pagina pelo id: o 1º e o 1.001º
  // Segundo cheio, sem fração: as horas do cenário (10:00, 10:01, 10:02) uma hora atrás.
  const base = Math.floor(Date.now() / 1000) * 1000 - 3600_000;
  const em = (s: number) => new Date(base + s * 1000).toISOString();
  let alterou = false;

  /** As mudanças do auditor, numa conexão À PARTE, logo depois da 1ª página de clientes. */
  async function mudarNoMeio(linhas: any[]) {
    if (alterou || !Array.isArray(linhas) || linhas.length !== 1000) return;
    if (!linhas.every((l) => l?.tenant_id === T && 'atualizado_em' in l)) return;
    alterou = true;
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('regem.sync', 'on', true)`); // a data fica a do cenário
      await c.query(`update cliente set nome = 'Cliente 1 (10:01)', atualizado_em = $2 where id = $1`, [ids[0], em(60)]);
      await c.query(`update cliente set nome = 'Cliente 1001 (10:02)', atualizado_em = $2 where id = $1`, [ids[1000], em(120)]);
      await c.query('commit');
    } finally {
      c.release();
    }
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 3 });
    poolApi = new Pool({ connectionString: URL_PG, max: 1, application_name: `edge2b-retrato-${process.pid}` });
    await pool.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-84')`, [T]);
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('regem.sync', 'on', true)`);
      // `origem_id` com 200 bytes aleatórios: o arquivo fica grande o bastante para a conexão lenta segurar a escrita (2º teste).
      await c.query(
        `insert into cliente (id, tenant_id, nome, origem_id, criado_em, atualizado_em)
         select x.id, $2, 'Cliente ' || x.n, x.o, $3, $3 from unnest($1::uuid[], $4::int[], $5::text[]) as x(id, n, o)`,
        [ids, T, em(0), ids.map((_, i) => i + 1), ids.map(() => randomBytes(200).toString('hex'))],
      );
      await c.query('commit');
    } finally {
      c.release();
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.query('delete from cliente where tenant_id = $1', [T]).catch(() => undefined);
      await pool.query('delete from sync_marcador where tenant_id = $1', [T]).catch(() => undefined);
      await pool.query('delete from empresa where id = $1', [T]).catch(() => undefined);
      await pool.end();
    }
    await poolApi?.end();
  });

  it('1.001 clientes, o 1 muda às 10:01 e o 1.001 às 10:02 entre as páginas: depois do arquivo e dos recebimentos, a loja tem os dois novos', async () => {
    const svc = new SyncService(comGancho(drizzle(poolApi, { schema }), mudarNoMeio));
    const arq = await arquivo(svc, T);
    expect(alterou).toBe(true); // as mudanças entraram DEPOIS da 1ª página
    expect(arq.cliente).toHaveLength(1001);

    // O cursor de recebimento que o servidor da loja grava depois da carga — o código do daemon.
    const c = await pool.connect();
    let cursor = '';
    try {
      await c.query(carga.SQL_MARCAS_DO_SNAPSHOT);
      await c.query(carga.SQL_MARCAR_LOTE, carga.paramsDoLote('cliente', arq.cliente, 'atualizado_em'));
      const r: any = await c.query(carga.sqlCursorDoRecebimento('cliente'), ['cliente']);
      cursor = `${r.rows[0].kc}|${r.rows[0].id}`;
    } finally {
      await c.query(carga.SQL_SEM_MARCAS).catch(() => undefined);
      c.release();
    }

    // A loja: o que veio no arquivo e, por cima, os recebimentos seguintes até não vir mais nada.
    const loja = new Map<string, string>(arq.cliente.map((l: any) => [String(l.id), l.nome]));
    let cursores: Record<string, string> = { cliente: cursor };
    for (let volta = 0; volta < 5; volta++) {
      const p: any = await svc.pull(T, undefined, cursores);
      const linhas: any[] = p.tabelas.cliente ?? [];
      for (const l of linhas) loja.set(String(l.id), l.nome);
      cursores = { cliente: p.cursores.cliente };
      if (!linhas.length) break;
    }
    expect({ cliente1: loja.get(ids[0]), cliente1001: loja.get(ids[1000]) }).toEqual({
      cliente1: 'Cliente 1 (10:01)',
      cliente1001: 'Cliente 1001 (10:02)',
    });
    // E o próprio arquivo é de um instante só: nenhuma das duas mudanças, ou as duas.
    const noArquivo = arq.cliente.filter((l: any) => l.id === ids[0] || l.id === ids[1000]).map((l: any) => /\(10:0/.test(l.nome));
    expect(new Set(noArquivo).size).toBe(1);
  });

  const app = `edge2b-retrato-${process.pid}`;
  const estadoDaApi = async () =>
    (await pool.query(`select state from pg_stat_activity where application_name = $1`, [app])).rows.map((x) => x.state);
  /** 'terminou' ou 'presa' depois de `ms` — o relógio sai junto (senão segura o jest até vencer). */
  const ate = <X>(p: Promise<X>, ms: number) => {
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const limite = new Promise<string>((r) => {
      relogio = setTimeout(() => r('presa'), ms);
    });
    return Promise.race([p.then(() => 'terminou'), limite]).finally(() => clearTimeout(relogio));
  };

  it('V167: com a loja lenta, a transação do retrato fecha quando a leitura do banco termina (o resto espera na memória)', async () => {
    const svc = new SyncService(drizzle(poolApi, { schema }) as any);
    // Uma conexão que ainda não lê nada (a rede da loja lenta).
    const res: any = new PassThrough({ highWaterMark: 1024 });
    res.setHeader = () => undefined;
    expect(await ate(svc.snapshot(T, res), 30_000)).toBe('terminou');
    expect(await estadoDaApi()).not.toContain('idle in transaction');
    // A loja lê depois, e o arquivo está inteiro.
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
    await new Promise((r) => res.on('end', r));
    const linhas = gunzipSync(Buffer.concat(chunks)).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(linhas[linhas.length - 1]).toEqual({ __fim: true, linhas: 1001 });
  });

  it('o servidor da loja que desiste no meio do arquivo não deixa a transação aberta nem a conexão presa', async () => {
    const antes = process.env.SYNC_SNAPSHOT_FOLGA_MB;
    process.env.SYNC_SNAPSHOT_FOLGA_MB = '0'; // folga mínima: o arquivo do teste não cabe e a transação espera a rede
    try {
      const svc = new SyncService(drizzle(poolApi, { schema }) as any);
      // Uma conexão que não lê: o gzip enche, a escrita espera — e a transação do retrato fica aberta esperando.
      const res: any = new PassThrough({ highWaterMark: 1024 });
      res.setHeader = () => undefined;
      const fim = svc.snapshot(T, res);
      let esperando = false;
      for (let i = 0; i < 100 && !esperando; i++) {
        esperando = (await estadoDaApi()).includes('idle in transaction');
        if (!esperando) await new Promise((r) => setTimeout(r, 100));
      }
      expect(esperando).toBe(true);
      res.destroy(); // a loja desistiu (o prazo dela venceu, a rede caiu)
      expect(await ate(fim, 10_000)).toBe('terminou');
      expect(await estadoDaApi()).not.toContain('idle in transaction');
      // A única conexão da API voltou ao pool.
      expect((await poolApi.query('select 1 as ok')).rows[0].ok).toBe(1);
    } finally {
      if (antes === undefined) delete process.env.SYNC_SNAPSHOT_FOLGA_MB;
      else process.env.SYNC_SNAPSHOT_FOLGA_MB = antes;
    }
  });

  it('o servidor da loja que desiste ANTES de o arquivo começar também não deixa a transação esperando', async () => {
    const antes = process.env.SYNC_SNAPSHOT_FOLGA_MB;
    process.env.SYNC_SNAPSHOT_FOLGA_MB = '0'; // folga mínima: sem conferir, a escrita esperaria para sempre uma conexão já fechada
    try {
      const svc = new SyncService(drizzle(poolApi, { schema }) as any);
      const res: any = new PassThrough({ highWaterMark: 1024 });
      res.setHeader = () => undefined;
      res.destroy(); // a loja desistiu enquanto a rota conferia o token…
      await new Promise((r) => setImmediate(r)); // …e o aviso de "fechou" já passou antes de o arquivo começar
      expect(await ate(svc.snapshot(T, res), 10_000)).toBe('terminou');
      expect(await estadoDaApi()).not.toContain('idle in transaction');
      expect((await poolApi.query('select 1 as ok')).rows[0].ok).toBe(1);
    } finally {
      if (antes === undefined) delete process.env.SYNC_SNAPSHOT_FOLGA_MB;
      else process.env.SYNC_SNAPSHOT_FOLGA_MB = antes;
    }
  });

  it('pela rede de verdade (http): o arquivo chega inteiro, e a loja que corta a conexão no meio não deixa a transação presa', async () => {
    const svc = new SyncService(drizzle(poolApi, { schema }) as any);
    let emCurso: Promise<void> | undefined;
    const srv = http.createServer((_req, res) => {
      emCurso = svc.snapshot(T, res as any);
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    const port = (srv.address() as any).port as number;
    try {
      // A loja baixa tudo: a resposta HTTP de verdade (o 'close' dela vem depois do fim) não corta o arquivo.
      const corpo = await new Promise<Buffer>((ok, falha) => {
        const pedido = http.get({ host: '127.0.0.1', port, path: '/sync/snapshot', agent: false }, (r) => {
          const partes: Buffer[] = [];
          r.on('data', (c: Buffer) => partes.push(Buffer.from(c)));
          r.on('end', () => ok(Buffer.concat(partes)));
          r.on('error', falha);
        });
        pedido.on('error', falha);
      });
      expect(await ate(emCurso!, 10_000)).toBe('terminou');
      const linhas = gunzipSync(corpo).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      expect(linhas[linhas.length - 1]).toEqual({ __fim: true, linhas: 1001 });

      // A loja corta a conexão no primeiro pedaço (o prazo dela venceu): a exportação termina e a conexão do banco volta.
      emCurso = undefined;
      await new Promise<void>((ok) => {
        const pedido = http.get({ host: '127.0.0.1', port, path: '/sync/snapshot', agent: false }, (r) => {
          r.on('error', () => undefined);
          r.once('data', () => {
            pedido.destroy();
            ok();
          });
        });
        pedido.on('error', () => undefined);
      });
      expect(emCurso).toBeDefined();
      expect(await ate(emCurso!, 10_000)).toBe('terminou');
      expect(await estadoDaApi()).not.toContain('idle in transaction');
      expect((await poolApi.query('select 1 as ok')).rows[0].ok).toBe(1);
    } finally {
      srv.closeAllConnections();
      await new Promise<void>((ok) => srv.close(() => ok()));
    }
  });
});
