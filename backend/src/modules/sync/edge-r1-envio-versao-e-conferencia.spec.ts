import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE, PDF 345cb252 (07/12/2026) — o envio e a conferência por id (frente C).
//  • EDGE-R1-80: a versão da linha viajava em MILISSEGUNDO (o `Date` do pg pelo JSON) e o banco guarda MICROSSEGUNDO. A comanda
//    editada na nuvem às .123100 e aqui às .123900 subia como .123: a nuvem ignorava a edição daqui (a mais nova) e as duas
//    conferências por id (a contínua e a da descarga) diziam "nada falta". Agora a versão viaja como texto com o microssegundo.
//  • EDGE-R1-82: a conferência contínua recomeçava SEMPRE na primeira tabela — a 1ª lenta estourava o prazo e as seguintes nunca
//    eram conferidas. Agora a rodada guarda a tabela em que parou e o ciclo seguinte continua dali.
//  • EDGE-R1-92: a falha ao ler a fila do reenvio (57014) valia "nada a reenviar" e o ciclo dizia "sync ok". Agora só a fila
//    ausente (42P01) vale vazia; o resto sobe e o ciclo registra a falha.
//  • Laterais (08/12/2026): C-L1 — o reprocessamento da fila na descarga também lê a versão inteira; C-L2 — o `pagamento_tef`
//    (só sobe, cursor `atualizado_em`) desempata pela mais nova: a aprovação depois do 1º envio chega à nuvem.
// O daemon de verdade (processo filho) num banco de LOJA só deste arquivo (o daemon mexe no `sync_state`, sem empresa —
// ERR-329/ERR-451/ERR-990); a nuvem é o SyncService de verdade sobre o banco do teste, filtrado pela empresa deste arquivo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-envio-versao-e-conferencia.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(240_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
const ZERO = '00000000-0000-0000-0000-000000000000';
// A versão de uma linha como texto com o microssegundo, em UTC (a mesma forma que o envio manda agora).
const VERSAO_SQL = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const NOME_LOJA = `regem_edge_r1c_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
let lojaCriada = false;

function rodarNode(args: string[], env: Record<string, string>, ms = 150_000): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), ms);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

const geral = URL_PG ? new Pool({ connectionString: URL_PG, max: 4 }) : (null as unknown as Pool);
const pool = URL_PG ? new Pool({ connectionString: URL_LOJA, max: 4 }) : (null as unknown as Pool);
if (URL_PG) {
  pool.on('error', () => undefined);
  geral.on('error', () => undefined);
}
const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
const qn = (s: string, p: any[] = []) => geral.query(s, p).then((r) => r.rows);
const estado = async (chave: string) =>
  ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;
const gravarEstado = (chave: string, valor: string) =>
  q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);

// Grava com o carimbo dado (a marca do sync, mig 259: o gatilho não troca a data), numa conexão só.
async function comCarimbo(p: Pool, fn: (c: PoolClient) => Promise<void>) {
  const c = await p.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('regem.sync', 'on', true)`);
    await fn(c);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

if (URL_PG) {
  beforeAll(async () => {
    await qn(`create database "${NOME_LOJA}"`);
    lojaCriada = true;
    const mig = await rodarNode([APLICAR], { DATABASE_URL: URL_LOJA, EDGE_MODE: 'true' }, 300_000);
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
  }, 300_000);

  afterAll(async () => {
    await pool.end().catch(() => undefined); // antes do drop (que derruba as conexões abertas)
    if (lojaCriada) await qn(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
    await geral.end().catch(() => undefined);
  });
}

// Cada caso: todas as tabelas com o cursor do envio no fim (nada sobe pelo cursor), sem reconciliação, sem desvio de relógio,
// sem as passadas da conferência contínua, e as marcas de "uma vez" já dadas (a semeadura da 1.29, a instalação nova, as TVs).
async function estadoLimpo() {
  await q(`create table if not exists sync_state (chave text primary key, valor text)`);
  await q(
    `delete from sync_state where chave like 'push\\_%' or chave like 'conferencia\\_envio\\_%'
        or chave in ('reconciliacao', 'sync_colunas_ausentes', 'relogio_desvio_s', 'sync_falhando_desde', 'sync_ultimo_erro',
                     'pull_cursores', 'pull_cursor')`,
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

// ── EDGE-R1-80 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// O cenário do auditor: a comanda na nuvem em .123100 e a edição da loja em .123900, no mesmo milissegundo.
descrever('EDGE-R1-80: a edição mais nova no mesmo milissegundo sobe e a conferência a vê', () => {
  let srv: Server;
  let cloud = '';
  let svc: SyncService;
  const T = randomUUID();
  const LOJA = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-r180-${randomUUID()}`;
  const ctx = { tenantId: T, unidadeId: LOJA, equipamentoId: SERVIDOR, token: TOKEN };
  const enviadas: any[] = []; // as linhas de comanda que chegaram ao push
  const errosDaNuvem: string[] = [];
  const telemetrias: any[] = []; // o que o daemon mandou ao /edge/telemetria
  const umaHoraAtras = new Date(Date.now() - 3600_000).toISOString();

  const daemon = (modo: string) =>
    rodarNode([DAEMON, modo], {
      EDGE_DATABASE_URL: URL_LOJA,
      DATABASE_URL: URL_LOJA,
      CLOUD_API: cloud,
      SYNC_TOKEN: TOKEN,
      EDGE_UNIDADE_ID: LOJA,
      SYNC_FETCH_RETRIES: '1',
    });

  beforeAll(async () => {
    // A NUVEM: a empresa, a loja e o servidor da loja (a credencial do sincronismo). A LOJA: a empresa e a loja.
    await qn(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-80')`, [T]);
    await qn(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja R1-80', $3)`, [LOJA, T, umaHoraAtras]);
    await qn(`insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token) values ($1, $2, $3, 'servidor_local', 'Servidor', $4)`, [
      SERVIDOR, T, LOJA, TOKEN,
    ]);
    await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-80')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja R1-80', $3)`, [LOJA, T, umaHoraAtras]);

    svc = new SyncService(drizzle(geral, { schema }) as any);
    srv = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const caminho = url.pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o ?? {}));
      };
      const h = (n: string) => (req.headers[n] as string | undefined) ?? undefined;
      try {
        if (caminho.startsWith('/sync/') && h('x-sync-token') !== TOKEN) return json(401, { message: 'Token de sync inválido.' });
        if (req.method === 'POST' && caminho === '/sync/push') {
          const lotes = JSON.parse(corpo || '{}').lotes ?? [];
          for (const l of lotes) if (l.tabela === 'comanda') enviadas.push(...(l.linhas ?? []));
          return json(201, await svc.push(ctx as any, lotes, { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') }));
        }
        if (req.method === 'GET' && caminho === '/sync/pull') {
          let cursores: Record<string, string> | undefined;
          try {
            const c = JSON.parse(url.searchParams.get('cursores') ?? '');
            if (c && typeof c === 'object' && !Array.isArray(c)) cursores = c;
          } catch { /* sem cursores: caminho antigo */ }
          return json(200, await svc.pull(T, url.searchParams.get('desde') ?? undefined, cursores, LOJA, SERVIDOR));
        }
        if (req.method === 'POST' && caminho === '/sync/conferir-envio') return json(200, await svc.conferirEnvio(T, JSON.parse(corpo || '{}')));
        if (caminho === '/sync/pedidos-pendentes') {
          return json(200, req.method === 'GET' ? await svc.pedidosPendentes(T, LOJA) : await svc.pedidosPorId(T, JSON.parse(corpo || '{}').ids ?? [], LOJA));
        }
        if (req.method === 'POST' && caminho === '/edge/telemetria') {
          telemetrias.push(JSON.parse(corpo || '{}'));
          return json(200, {});
        }
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        return json(404, { message: 'rota desconhecida' });
      } catch (e: any) {
        const status = typeof e?.getStatus === 'function' ? e.getStatus() : 500;
        if (status >= 500) errosDaNuvem.push(String(e?.stack ?? e));
        return json(status, typeof e?.getResponse === 'function' ? e.getResponse() : { message: String(e?.message ?? e) });
      }
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    for (const t of ['pagamento_tef', 'comanda']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await qn('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    for (const t of ['pagamento_tef', 'movimento_lote', 'comanda', 'sync_exclusao', 'equipamento', 'unidade'])
      await qn(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await qn('delete from empresa where id = $1', [T]).catch(() => undefined);
  });

  beforeEach(async () => {
    await estadoLimpo();
    enviadas.length = 0;
    telemetrias.length = 0;
  });

  // A mesma comanda nos dois lados: na nuvem com o texto e a versão dela; aqui com os da loja.
  async function comandaNosDoisLados(nuvem: { obs: string; v: string }, loja: { obs: string; v: string }) {
    const id = randomUUID();
    const criada = '2026-12-07T14:00:00.000000Z';
    for (const [p, x] of [[geral, nuvem], [pool, loja]] as const) {
      await comCarimbo(p, async (c) => {
        await c.query(`insert into comanda (id, tenant_id, status, obs, created_at, updated_at) values ($1, $2, 'aberta', $3, $4, $5)`, [
          id, T, x.obs, criada, x.v,
        ]);
      });
    }
    return id;
  }
  const naNuvem = async (id: string) =>
    (await qn(`select obs, ${VERSAO_SQL('updated_at')} as v from comanda where id = $1 and tenant_id = $2`, [id, T]))[0];

  it('o envio normal leva a versão inteira: a nuvem aplica a edição da loja (.123900 > .123100)', async () => {
    const id = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:00.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:00.123900Z' },
    );
    await gravarEstado('push_comanda', `2026-12-07T14:59:59Z|${ZERO}`); // a comanda está depois do cursor: sobe neste ciclo
    const r = await daemon('--um-ciclo');
    expect(r.saida).toMatch(/sync ok/);
    // O que subiu: a versão com o microssegundo (antes: "2026-12-07T15:00:00.123Z").
    const subiu = enviadas.filter((x) => x.id === id);
    expect(subiu.length).toBeGreaterThanOrEqual(1);
    expect(subiu[0].updated_at).toBe('2026-12-07T15:00:00.123900Z');
    expect(subiu[0]).not.toHaveProperty('__versao_integral_updated_at');
    // A nuvem ficou com a edição da loja e a versão dela (antes: 0 aplicadas, 1 ignorada — o texto da nuvem ficava).
    expect(await naNuvem(id)).toEqual({ obs: 'texto da loja', v: '2026-12-07T15:00:00.123900Z' });
    expect(errosDaNuvem).toEqual([]);
  });

  it('a descarga (a prova antes da reinstalação) acha a edição que o envio já tinha passado e a leva', async () => {
    // O envio normal já passou desta comanda (o cursor no fim): a edição da loja ficou só aqui — a nuvem tem a dela, mais velha.
    const id = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:01.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:01.123900Z' },
    );
    const d = await daemon('--descarregar');
    if (d.codigo !== 0) throw new Error(`--descarregar saiu ${d.codigo}:\n${d.saida.slice(-3000)}\nerros da nuvem: ${errosDaNuvem.join('\n')}`);
    // Antes: a conferência mandava .123, a nuvem dizia "não falta", a descarga saía 0 e o instalador apagaria o banco com a edição.
    expect(d.saida).toMatch(/comanda: 1 linha\(s\) que o cursor do envio já tinha passado NÃO estavam na nuvem/);
    expect(d.saida).toMatch(/conferência final pelo id — \d+ linha\(s\) conferida\(s\) na nuvem, 1 reenviada\(s\)/);
    expect(await naNuvem(id)).toEqual({ obs: 'texto da loja', v: '2026-12-07T15:00:01.123900Z' });
    // Conferida de novo: nada falta (a versão que o reenvio gravou é a mesma daqui).
    const d2 = await daemon('--descarregar');
    expect(d2.codigo).toBe(0);
    expect(d2.saida).toMatch(/conferência final pelo id — \d+ linha\(s\) conferida\(s\) na nuvem\n/);
    // O reparo funcionou: aviso, não erro (ERR-1757, #1712).
    expect(telemetrias.filter((x) => x.tipo === 'descarga_faltava_na_nuvem').map((x) => x.nivel)).toEqual(['warn']);
    expect(errosDaNuvem).toEqual([]);
  });

  // Achado do vigia de 10/12/2026: a descarga da troca 1.30.18 → 1.30.19 acusou 243 comandas "que NÃO estavam na nuvem" e mandou
  // 11 telemetrias de erro — e nada faltava: a 1.30.18 subia a versão cortada no milissegundo (a nuvem guardou .746000) e a loja
  // tinha .746474. A nuvem agora diz quais "faltam" só por isso; o reenvio continua (alinha a precisão), a frase separa as duas e
  // a telemetria (aviso) é só da lacuna de verdade.
  it('a descarga separa a cópia da nuvem cortada no milissegundo da lacuna de verdade (só esta vai à telemetria)', async () => {
    const cortada = await comandaNosDoisLados(
      { obs: 'o mesmo texto', v: '2026-12-07T15:00:05.456000Z' },
      { obs: 'o mesmo texto', v: '2026-12-07T15:00:05.456789Z' },
    );
    const editada = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:05.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:05.123900Z' },
    );
    const d = await daemon('--descarregar');
    if (d.codigo !== 0) throw new Error(`--descarregar saiu ${d.codigo}:\n${d.saida.slice(-3000)}\nerros da nuvem: ${errosDaNuvem.join('\n')}`);
    expect(d.saida).toMatch(
      /comanda: 1 linha\(s\) que o cursor do envio já tinha passado NÃO estavam na nuvem \(ou estavam mais velhas\); 1 linha\(s\) com a versão da nuvem cortada no milissegundo/,
    );
    expect(d.saida).toMatch(/conferência final pelo id — \d+ linha\(s\) conferida\(s\) na nuvem, 2 reenviada\(s\)/);
    // As duas reenviadas: a nuvem fica com a versão inteira da loja (e a edição dela).
    expect(await naNuvem(cortada)).toEqual({ obs: 'o mesmo texto', v: '2026-12-07T15:00:05.456789Z' });
    expect(await naNuvem(editada)).toEqual({ obs: 'texto da loja', v: '2026-12-07T15:00:05.123900Z' });
    // Uma telemetria só, em aviso, contando só a lacuna de verdade (antes: "2 linha(s)", em erro).
    const avisos = telemetrias.filter((x) => x.tipo === 'descarga_faltava_na_nuvem');
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ origem: 'sync', nivel: 'warn' });
    expect(avisos[0].mensagem).toMatch(/^comanda: 1 linha\(s\) que o cursor do envio já tinha passado não estavam na nuvem/);

    // Só cópias cortadas (o caso inteiro da troca de versão): o reenvio acontece, a frase não diz "NÃO estavam" e nada vai à
    // telemetria.
    telemetrias.length = 0;
    const outra = await comandaNosDoisLados(
      { obs: 'outro texto', v: '2026-12-07T15:00:06.789000Z' },
      { obs: 'outro texto', v: '2026-12-07T15:00:06.789001Z' },
    );
    const d2 = await daemon('--descarregar');
    if (d2.codigo !== 0) throw new Error(`--descarregar saiu ${d2.codigo}:\n${d2.saida.slice(-3000)}`);
    expect(d2.saida).toMatch(/comanda: 1 linha\(s\) com a versão da nuvem cortada no milissegundo/);
    expect(d2.saida).not.toMatch(/NÃO estavam na nuvem/);
    expect(d2.saida).toMatch(/conferência final pelo id — \d+ linha\(s\) conferida\(s\) na nuvem, 1 reenviada\(s\)/);
    expect(await naNuvem(outra)).toEqual({ obs: 'outro texto', v: '2026-12-07T15:00:06.789001Z' });
    expect(telemetrias.filter((x) => x.tipo === 'descarga_faltava_na_nuvem')).toEqual([]);
    expect(errosDaNuvem).toEqual([]);
  });

  it('a conferência contínua separa as duas do mesmo jeito (EDGE-R1-51)', async () => {
    const cortada = await comandaNosDoisLados(
      { obs: 'contínua igual', v: '2026-12-07T15:00:07.321000Z' },
      { obs: 'contínua igual', v: '2026-12-07T15:00:07.321654Z' },
    );
    const editada = await comandaNosDoisLados(
      { obs: 'contínua nuvem', v: '2026-12-07T15:00:07.654100Z' },
      { obs: 'contínua loja', v: '2026-12-07T15:00:07.654900Z' },
    );
    const r = await daemon('--um-ciclo');
    expect(r.saida).toMatch(/sync ok/);
    expect(r.saida).toMatch(
      /conferência do envio: comanda: 1 linha\(s\) que o cursor do envio já tinha passado NÃO estavam na nuvem \(ou estavam mais velhas\); 1 linha\(s\) com a versão da nuvem cortada no milissegundo/,
    );
    expect(await naNuvem(cortada)).toEqual({ obs: 'contínua igual', v: '2026-12-07T15:00:07.321654Z' });
    expect(await naNuvem(editada)).toEqual({ obs: 'contínua loja', v: '2026-12-07T15:00:07.654900Z' });
    const avisos = telemetrias.filter((x) => x.tipo === 'envio_faltava_na_nuvem');
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ origem: 'sync', nivel: 'warn' });
    expect(avisos[0].mensagem).toMatch(/^comanda: 1 linha\(s\)/);
    expect(errosDaNuvem).toEqual([]);
  });

  it('a nuvem: "mais velha" pelo valor inteiro na coluna do desempate; na tabela que só acrescenta, no milissegundo, como antes', async () => {
    const id = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:02.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:02.123900Z' },
    );
    const conferir = (tabela: string, coluna: string, ids: string[], versoes: string[]) => svc.conferirEnvio(T, { tabela, coluna, ids, versoes });
    expect((await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123900Z'])).faltam).toEqual([id]);
    expect((await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123100Z'])).faltam).toEqual([]);
    // O servidor da loja antigo (a versão cortada no milissegundo) continua sem acusar a mais nova da nuvem.
    expect((await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123Z'])).faltam).toEqual([]);
    // Achado do vigia de 10/12/2026: a edição de verdade no mesmo milissegundo (a cópia daqui com o microssegundo) NÃO vem marcada
    // como "cortada"; a cópia daqui sem nada abaixo do milissegundo e igual à da loja cortada nele, sim; a mais velha noutro
    // milissegundo e a que não existe aqui, não. A resposta sem nenhuma cortada fica a de sempre (`{ faltam }`).
    expect(await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123900Z'])).toEqual({ faltam: [id] });
    const cortada = await comandaNosDoisLados(
      { obs: 'igual', v: '2026-12-07T15:00:02.456000Z' },
      { obs: 'igual', v: '2026-12-07T15:00:02.456789Z' },
    );
    const ausente = randomUUID();
    expect(
      await conferir('comanda', 'updated_at', [cortada, id, ausente], [
        '2026-12-07T15:00:02.456789Z', '2026-12-07T15:00:02.123900Z', '2026-12-07T15:00:02.999999Z',
      ]),
    ).toEqual({ faltam: expect.arrayContaining([cortada, id, ausente]), cortadasNoMilissegundo: [cortada] });
    expect(await conferir('comanda', 'updated_at', [cortada], ['2026-12-07T15:00:02.457500Z'])).toEqual({ faltam: [cortada] });
    expect(await conferir('comanda', 'updated_at', [cortada], ['2026-12-07T15:00:02.456000Z'])).toEqual({ faltam: [] });
    // A tabela que só acrescenta (`on conflict do nothing`, sem coluna de alteração — a baixa por lote): o que subiu com a versão
    // cortada no milissegundo (o servidor de antes) não falta pela versão com o microssegundo — o reenvio não mudaria a cópia
    // daqui e ela faltaria para sempre.
    const mov = randomUUID();
    await comCarimbo(geral, async (c) => {
      await c.query(`insert into movimento_lote (id, tenant_id, movimento_id, lote_id, quantidade, created_at) values ($1, $2, $3, $4, 1, $5)`, [
        mov, T, randomUUID(), randomUUID(), '2026-12-07T15:00:03.123Z',
      ]);
    });
    expect((await conferir('movimento_lote', 'created_at', [mov], ['2026-12-07T15:00:03.123900Z'])).faltam).toEqual([]);
    // Fora da coluna do desempate não há "cortada": a comparação já é no milissegundo.
    expect(await conferir('movimento_lote', 'created_at', [mov], ['2026-12-07T15:00:04.000000Z'])).toEqual({ faltam: [mov] });
    // O comprovante do TEF (lateral C-L2) sobe pela coluna de ALTERAÇÃO dele (`atualizado_em`): é a coluna do desempate, pelo
    // valor inteiro — a cópia daqui em .123100 falta diante da loja em .123900 (o reenvio agora a atualiza).
    const tef = randomUUID();
    await comCarimbo(geral, async (c) => {
      await c.query(`insert into pagamento_tef (id, tenant_id, valor, criado_em, atualizado_em) values ($1, $2, 10, $3, $3)`, [
        tef, T, '2026-12-07T15:00:03.123100Z',
      ]);
    });
    expect((await conferir('pagamento_tef', 'atualizado_em', [tef], ['2026-12-07T15:00:03.123900Z'])).faltam).toEqual([tef]);
    expect((await conferir('pagamento_tef', 'atualizado_em', [tef], ['2026-12-07T15:00:03.123100Z'])).faltam).toEqual([]);
  });

  // Lateral C-L2 (V91, família do ERR-453): o comprovante do TEF sobe 'pendente' e, depois do 1º envio, o agente o aprova na loja
  // com o NSU — o gatilho da mig 272 carimba o `atualizado_em` e o envio leva a mudança pelo cursor. A nuvem a descartava
  // (`on conflict do nothing`): ficava 'pendente', sem o NSU, para sempre.
  it('C-L2: o pagamento_tef aprovado na loja depois do 1º envio chega à nuvem (a mais nova pelo atualizado_em)', async () => {
    const tef = randomUUID();
    await q(`insert into pagamento_tef (id, tenant_id, unidade_id, valor, forma, status) values ($1, $2, $3, 25.5, 'credito', 'pendente')`, [
      tef, T, LOJA,
    ]);
    await gravarEstado('push_pagamento_tef', `${umaHoraAtras}|${ZERO}`); // sobe neste ciclo, pelo cursor
    const naNuvemTef = async () =>
      (await qn(`select status, nsu, autorizacao, bandeira, ${VERSAO_SQL('atualizado_em')} as v from pagamento_tef where id = $1 and tenant_id = $2`, [
        tef, T,
      ]))[0];
    const r1 = await daemon('--um-ciclo');
    expect(r1.saida).toMatch(/sync ok/);
    const primeira = await naNuvemTef();
    expect(primeira).toMatchObject({ status: 'pendente', nsu: null });
    // O agente aprova na loja (como o `TefService.resultado`: sem a marca do sync, o gatilho carimba o `atualizado_em`).
    await q(
      `update pagamento_tef set status = 'aprovado', nsu = '000123', autorizacao = 'A1B2C3', bandeira = 'VISA', processado_em = now()
        where id = $1`,
      [tef],
    );
    const daLoja = (await q(`select ${VERSAO_SQL('atualizado_em')} as v from pagamento_tef where id = $1`, [tef]))[0].v as string;
    expect(daLoja > primeira.v).toBe(true);
    const r2 = await daemon('--um-ciclo');
    expect(r2.saida).toMatch(/sync ok/);
    // Antes: a nuvem ficava com { status: 'pendente', nsu: null, … } e a versão do 1º envio.
    expect(await naNuvemTef()).toEqual({ status: 'aprovado', nsu: '000123', autorizacao: 'A1B2C3', bandeira: 'VISA', v: daLoja });
    // A conferência por id usa a mesma coluna e a mesma precisão do push: nada falta (antes: faltava a cada passada, e o reenvio
    // não mudava nada).
    expect((await svc.conferirEnvio(T, { tabela: 'pagamento_tef', coluna: 'atualizado_em', ids: [tef], versoes: [daLoja] })).faltam).toEqual([]);
    // A cópia MAIS VELHA (a do 1º envio, chegando atrasada) não desfaz a aprovação: a mais nova vence.
    const velha = { id: tef, tenant_id: T, unidade_id: LOJA, valor: '25.5', forma: 'credito', status: 'pendente', nsu: null, atualizado_em: primeira.v };
    const rv: any = await svc.push(ctx as any, [{ tabela: 'pagamento_tef', linhas: [velha] }] as any);
    expect(rv.resultado.pagamento_tef).toMatchObject({ aplicadas: 0, ignoradas: 1 });
    expect(await naNuvemTef()).toMatchObject({ status: 'aprovado', nsu: '000123', v: daLoja });
    expect(errosDaNuvem).toEqual([]);
  });
});

// ── A nuvem falsa (EDGE-R1-82 e EDGE-R1-92) ───────────────────────────────────────────────────────────────────────────

type Nuvem = { srv: Server; url: string; conferidas: string[]; envios: any[][] };

/** `atraso(tabela)`: quanto a conferência daquela tabela demora (e depois responde "nada falta"). `aoEnviar(lotes)`: chamado
 *  (e esperado) antes de responder o envio. */
async function nuvemFalsa(op: { atraso?: (tabela: string) => number; aoEnviar?: (lotes: any[]) => Promise<void> } = {}): Promise<Nuvem> {
  const conferidas: string[] = [];
  const envios: any[][] = [];
  const srv = createServer(async (req, res) => {
    let b = '';
    for await (const c of req) b += c;
    const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
    const json = (status: number, corpo: any) => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(corpo));
    };
    try {
      if (caminho === '/sync/push') {
        const lotes: any[] = JSON.parse(b || '{}').lotes ?? [];
        envios.push(lotes);
        if (op.aoEnviar) await op.aoEnviar(lotes);
        return json(201, { serverTime: new Date().toISOString(), resultado: {} });
      }
      if (caminho === '/sync/conferir-envio') {
        const c = JSON.parse(b || '{}');
        conferidas.push(String(c.tabela));
        const ms = op.atraso?.(String(c.tabela)) ?? 0;
        if (ms > 0) await new Promise((r) => setTimeout(r, ms));
        return json(200, { faltam: [] });
      }
      if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    } catch (e: any) {
      return json(500, { message: String(e?.message ?? e) });
    }
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`, conferidas, envios };
}

const daemonNaNuvemFalsa = (modo: string, cloud: string, extra: Record<string, string> = {}) =>
  rodarNode([DAEMON, modo], {
    EDGE_DATABASE_URL: URL_LOJA,
    DATABASE_URL: URL_LOJA,
    CLOUD_API: cloud,
    SYNC_TOKEN: 'token-do-servidor',
    SYNC_FETCH_RETRIES: '1',
    EDGE_UNIDADE_ID: '',
    ...extra,
  });

// ── EDGE-R1-82 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// O cenário do auditor: duas tabelas elegíveis com linha (comanda e comanda_item), o prazo padrão de 10 s e a resposta da 1ª
// levando 11 s (com sucesso). Cada `--um-ciclo` é um processo novo (a memória da última rodada recomeça, como num reinício).
descrever('EDGE-R1-82: a conferência por id continua da tabela em que parou', () => {
  const T = randomUUID();

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-82')`, [T]);
    const comanda = (await q(`insert into comanda (tenant_id, status, obs) values ($1, 'aberta', 'r1-82') returning id`, [T]))[0].id;
    await q(`insert into comanda_item (tenant_id, comanda_id, descricao) values ($1, $2, 'Hambúrguer')`, [T, comanda]);
  });

  afterAll(async () => {
    await q(`delete from comanda_item where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from comanda where tenant_id = $1`, [T]).catch(() => undefined);
  });

  beforeEach(estadoLimpo);

  it('a 1ª tabela leva 11 s: o ciclo seguinte confere a comanda_item (antes: a comanda em todo ciclo e a comanda_item nunca)', async () => {
    const nuvem = await nuvemFalsa({ atraso: (t) => (t === 'comanda' ? 11_000 : 0) });
    try {
      const porCiclo: string[][] = [];
      const rodada: (string | null)[] = []; // `conferencia_envio__rodada` depois de cada ciclo
      const okDaComandaItem: unknown[] = []; // `okEm` da passada da comanda_item depois de cada ciclo
      for (let i = 0; i < 3; i++) {
        const antes = nuvem.conferidas.length;
        const r = await daemonNaNuvemFalsa('--um-ciclo', nuvem.url);
        expect(r.saida).toMatch(/sync ok/);
        porCiclo.push(nuvem.conferidas.slice(antes));
        rodada.push(await estado('conferencia_envio__rodada'));
        okDaComandaItem.push(JSON.parse((await estado('conferencia_envio_comanda_item')) || '{}').okEm ?? null);
      }
      // O que cada ciclo conferiu. Ciclo 1: a comanda (11 s) e o prazo estoura. Ciclo 2: continua DALI — a comanda_item (antes:
      // recomeçava na comanda, estourava de novo e a comanda_item nunca era conferida). Ciclo 3: rodada nova, da primeira tabela.
      expect(porCiclo).toEqual([['comanda'], ['comanda_item'], ['comanda']]);
      expect(okDaComandaItem[0]).toBeNull();
      expect(okDaComandaItem[1]).toBeTruthy(); // a passada da comanda_item terminou no ciclo 2
      // A rodada: guarda onde parou (ciclo 1), fecha depois de cobrir todas (ciclo 2) e guarda de novo (ciclo 3).
      expect(rodada).toEqual([JSON.stringify({ proxima: 'comanda_item' }), '', JSON.stringify({ proxima: 'comanda_item' })]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('a tabela grande que estoura o prazo no meio continua da posição gravada dela, e depois as seguintes', async () => {
    // Uma página por vez (`SYNC_CONFERENCIA_POR_PAGINA=1`) e cada resposta da comanda levando mais que o prazo: a comanda tem duas
    // linhas — a 2ª página fica para o ciclo seguinte, que depois segue para a comanda_item.
    await q(`insert into comanda (tenant_id, status, obs) values ($1, 'aberta', 'r1-82 b')`, [T]);
    const nuvem = await nuvemFalsa({ atraso: (t) => (t === 'comanda' ? 1_100 : 0) });
    const extra = { SYNC_CONFERENCIA_POR_PAGINA: '1', SYNC_CONFERENCIA_CONTINUA_LIMITE_MS: '1000' };
    try {
      const porCiclo: string[][] = [];
      for (let i = 0; i < 3; i++) {
        const antes = nuvem.conferidas.length;
        const r = await daemonNaNuvemFalsa('--um-ciclo', nuvem.url, extra);
        expect(r.saida).toMatch(/sync ok/);
        porCiclo.push(nuvem.conferidas.slice(antes));
      }
      // Cada ciclo: uma página da comanda (1,1 s > 1 s) — a 3ª página (vazia) fecha a passada e segue para a comanda_item.
      expect(porCiclo[0]).toEqual(['comanda']);
      expect(porCiclo[1]).toEqual(['comanda']);
      expect(porCiclo[2]).toEqual(['comanda_item']);
      expect(JSON.parse((await estado('conferencia_envio_comanda_item')) ?? '{}').okEm).toBeTruthy();
    } finally {
      nuvem.srv.close();
    }
  });
});

// ── EDGE-R1-92 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// O cenário do auditor: a leitura de `sync_fila` em `reenviarPendentes` devolve 57014 (comando cancelado). Para chegar lá de
// verdade: quando a comanda chega à nuvem falsa, o teste trava a `sync_fila` (access exclusive) e um vigia cancela SÓ a consulta
// da fila do reenvio presa atrás da trava do teste (`pg_blocking_pids` a partir do pid da conexão do teste — V72); depois solta.
descrever('EDGE-R1-92: a fila do reenvio que não pôde ser lida não vira "nada a reenviar"', () => {
  const T = randomUUID();
  let comanda = '';

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-92')`, [T]);
    comanda = (await q(`insert into comanda (tenant_id, status, obs) values ($1, 'aberta', 'r1-92') returning id`, [T]))[0].id;
  });

  afterAll(async () => {
    await q(`delete from comanda where tenant_id = $1`, [T]).catch(() => undefined);
  });

  beforeEach(async () => {
    await estadoLimpo();
    // Só a comanda deste caso sobe pelo cursor (as outras tabelas com o cursor no fim).
    await gravarEstado('push_comanda', `${new Date(Date.now() - 3600_000).toISOString()}|${ZERO}`);
  });

  it('57014 na leitura da fila: o ciclo registra a falha (antes: "sync ok" com o reenvio sem ler)', async () => {
    let cancelada = false;
    let vigia: Promise<void> = Promise.resolve();
    const nuvem = await nuvemFalsa({
      aoEnviar: async (lotes) => {
        if (!lotes.some((l: any) => l.tabela === 'comanda' && l.linhas?.some((x: any) => x.id === comanda))) return;
        const c = await pool.connect();
        await c.query('begin');
        await c.query('lock table sync_fila in access exclusive mode');
        const meuPid = (await c.query('select pg_backend_pid() as p')).rows[0].p;
        // O vigia: cancela a consulta da fila do reenvio quando ela estiver presa atrás DESTA conexão; depois solta a trava.
        vigia = (async () => {
          try {
            const ate = Date.now() + 90_000;
            while (Date.now() < ate && !cancelada) {
              const presa = await q(
                `select pid from pg_stat_activity
                  where datname = current_database() and pid <> pg_backend_pid()
                    and query like '%tipo = ''reenvio'' and tabela <> all%'
                    and $1 = any(pg_blocking_pids(pid))`,
                [meuPid],
              );
              if (presa.length) {
                await q(`select pg_cancel_backend($1)`, [presa[0].pid]);
                cancelada = true;
                break;
              }
              await new Promise((r) => setTimeout(r, 100));
            }
          } finally {
            await c.query('commit').catch(() => undefined);
            c.release();
          }
        })();
      },
    });
    try {
      const r = await daemonNaNuvemFalsa('--um-ciclo', nuvem.url, { SYNC_CONFERENCIA_CONTINUA_MS: '0' });
      await vigia;
      expect(cancelada).toBe(true); // a leitura da fila do reenvio foi MESMO cancelada (57014)
      expect(r.saida).toMatch(/sync FALHOU: .*a fila dos que esperam o pai \(sync_fila\) não pôde ser lida.*57014/);
      expect(r.saida).not.toMatch(/sync ok/);
      expect(r.codigo).toBe(1);
      expect(await estado('sync_falhando_desde')).toBeTruthy(); // a saúde vê (antes: vazio — "sincronizando")
      expect(await estado('sync_ultimo_erro')).toMatch(/57014/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('a fila que não existe (banco antigo, 42P01) continua valendo "nada a reenviar"', async () => {
    const nuvem = await nuvemFalsa();
    await q(`alter table sync_fila rename to sync_fila_r1_92`);
    try {
      const r = await daemonNaNuvemFalsa('--um-ciclo', nuvem.url, { SYNC_CONFERENCIA_CONTINUA_MS: '0' });
      expect(r.saida).toMatch(/sync ok/);
      expect(r.codigo).toBe(0);
    } finally {
      await q(`alter table sync_fila_r1_92 rename to sync_fila`);
      nuvem.srv.close();
    }
  });
});

// ── EDGE-R1-80, lateral C-L1 ───────────────────────────────────────────────────────────────────────────────────────────

// A descarga tenta de novo a linha que a nuvem recusou antes, noutro processo (`sync_fila` 'recusada' — `reprocessarFilaPresa`).
// Ela relia a linha pelo `linhasPorId` e a versão subia pelo `Date` do pg, cortada no milissegundo (.123900 → .123): a nuvem com
// .123100 ficava com a dela. O cursor do envio está no fim e a conferência da nuvem falsa diz "nada falta": quem leva a comanda à
// nuvem é só o reprocessamento da fila.
descrever('EDGE-R1-80 (lateral C-L1): a descarga reenvia a linha presa na fila com a versão inteira', () => {
  const T = randomUUID();
  const comanda = randomUUID();

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-80 C-L1')`, [T]);
    await comCarimbo(pool, async (c) => {
      await c.query(`insert into comanda (id, tenant_id, status, obs, created_at, updated_at) values ($1, $2, 'aberta', 'c-l1', $3, $4)`, [
        comanda, T, '2026-12-07T14:00:00.000000Z', '2026-12-07T15:00:05.123900Z',
      ]);
    });
  });

  afterAll(async () => {
    await q(`delete from sync_fila where tabela = 'comanda' and registro_id = $1`, [comanda]).catch(() => undefined);
    await q(`delete from comanda where tenant_id = $1`, [T]).catch(() => undefined);
  });

  beforeEach(estadoLimpo);

  it('a comanda recusada antes sobe com .123900 no reprocessamento da descarga (antes: .123)', async () => {
    // Recusada uma hora atrás (a descarga só tenta de novo as que entraram na fila antes dela).
    await q(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas, atualizado_em)
       values ('recusada', 'comanda', $1, '{}'::jsonb, 1, now() - interval '1 hour')
       on conflict (tipo, tabela, registro_id) do update set atualizado_em = excluded.atualizado_em`,
      [comanda],
    );
    const nuvem = await nuvemFalsa();
    try {
      const d = await daemonNaNuvemFalsa('--descarregar', nuvem.url);
      const subiu = nuvem.envios
        .flat()
        .filter((l: any) => l.tabela === 'comanda')
        .flatMap((l: any) => l.linhas ?? [])
        .filter((x: any) => x.id === comanda);
      if (!subiu.length) throw new Error(`a descarga não reenviou a comanda presa (saiu ${d.codigo}):\n${d.saida.slice(-3000)}`);
      expect(subiu).toHaveLength(1); // só o reprocessamento a levou
      expect(subiu[0].updated_at).toBe('2026-12-07T15:00:05.123900Z');
      expect(subiu[0]).not.toHaveProperty('__versao_integral_updated_at');
      // A nuvem aceitou (sem `pendentes`): a linha saiu da fila.
      expect(await q(`select 1 from sync_fila where tabela = 'comanda' and registro_id = $1`, [comanda])).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });
});
