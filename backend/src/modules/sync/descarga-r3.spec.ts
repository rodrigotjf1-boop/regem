import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { ConferirEnvioDto } from './dto/conferir-envio.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE, RODADA 3 (29/11/2026) — a descarga que o instalador faz antes de APAGAR o banco da loja (0 = pode apagar)
// e o recebimento.
//  • EDGE-R3-01: o cursor do envio anda pela data. A linha gravada com data ANTERIOR a ele (uma transação longa que confirma
//    depois de outra mais nova já ter subido; o relógio que voltou; o id menor) nunca subia, e a descarga saía 0. Agora a
//    descarga confere PELO ID com a nuvem (`POST /sync/conferir-envio`) e reenvia o que falta.
//  • EDGE-R3-02: a resposta do envio que caía no meio da leitura, depois do 200, virava "nenhum pendente": o reenvio tirava da
//    fila o pagamento que a nuvem tinha devolvido em `pendentes`, e o envio normal andava o cursor. Agora é indeterminada.
//  • EDGE-R2-05 (parcial da rodada 2): a fila de órfãos lida por OUTRA conexão, com a falha tratada como "fila vazia" — um órfão
//    novo na página apagava os antigos. Agora pela conexão da transação, e saem só os lidos.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('descarga-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(150_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

// O BANCO DA LOJA deste arquivo: um banco novo com as migrations do instalador (como o do `reinstalacao-simulada.spec` e o de
// uma instalação nova). O daemon mexe no `sync_state` (o estado dele, SEM empresa) e a conferência final olha a tabela INTEIRA
// pelo id — no banco DIVIDIDO do CI, o `descarregar-credencial.spec` apagava e regravava o mesmo `sync_state` ao mesmo tempo
// (os cursores "no futuro" deste arquivo sumiam e as 6.773 categorias dos outros specs entravam na descarga; a restauração
// batia em chave repetida) — ERR-329/ERR-451. A loja de verdade tem um banco só dela; o teste também.
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const NOME_LOJA = `regem_descarga_r3_${process.pid}_${Date.now()}`;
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

describe('conferência final da descarga — a rota (sem banco)', () => {
  it('só a nuvem responde (@CloudOnly: no servidor da loja, 404)', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, SyncController.prototype.conferirEnvio)).toBe(true);
  });

  it('aceita até 2.000 ids, todos uuid, e a tabela com nome simples', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const validar = (body: unknown) => pipe.transform(body, { type: 'body', metatype: ConferirEnvioDto });
    const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
    const ok = await validar({ tabela: 'categoria_produto', coluna: 'updated_at', ids: ids(2000), versoes: [null] });
    expect(ok).toBeInstanceOf(ConferirEnvioDto);
    expect((ok as any).versoes).toEqual([null]); // o campo não é descartado pelo `whitelist` (V100)
    await expect(validar({ tabela: 'categoria_produto', ids: ids(2001) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validar({ tabela: 'categoria_produto', ids: ['nao-e-uuid'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validar({ tabela: 'categoria"; drop table x; --', ids: ids(1) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validar({ tabela: 'categoria_produto', coluna: 'a b', ids: ids(1) })).rejects.toBeInstanceOf(BadRequestException);
  });
});

descrever('conferência final da descarga — a nuvem (Postgres, EDGE-R3-01)', () => {
  let pool: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const OUTRA = randomUUID();

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'conferencia envio r3'), ($2, 'outra empresa r3')`, [T, OUTRA]);
  });

  afterAll(async () => {
    try {
      await q(`delete from sync_exclusao where tenant_id = any($1::uuid[])`, [[T, OUTRA]]);
      await q(`delete from categoria_produto where tenant_id = any($1::uuid[])`, [[T, OUTRA]]);
      await q(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]);
    } finally {
      await pool.end();
    }
  });

  const categoria = async (tenant: string, nome: string, versao: string) =>
    (await q(`insert into categoria_produto (tenant_id, nome, updated_at) values ($1, $2, $3) returning id`, [tenant, nome, versao]))[0]
      .id as string;

  it('devolve só o que a nuvem não tem ou tem mais velho; a apagada aqui e a mais nova aqui não faltam', async () => {
    // O que o envio gravou: a versão em milissegundo (o `Date` do pg pelo JSON) — a mesma que o servidor manda na conferência.
    const igual = await categoria(T, 'Igual', '2026-11-30T12:00:00.123Z');
    const velhaAqui = await categoria(T, 'Mais velha aqui', '2026-11-30T12:00:00.000Z');
    const novaAqui = await categoria(T, 'Mais nova aqui (mudou na nuvem)', '2026-11-30T12:00:05.654321Z');
    const deOutra = await categoria(OUTRA, 'De outra empresa', '2026-11-30T12:00:00.123Z');
    const nunca = randomUUID();
    const apagada = randomUUID();
    await q(`insert into sync_exclusao (tenant_id, tabela, registro_id) values ($1, 'categoria_produto', $2)`, [T, apagada]);
    const ids = [igual, velhaAqui, novaAqui, deOutra, nunca, apagada];
    const versoes = ['2026-11-30T12:00:00.123Z', '2026-11-30T12:00:01.000Z', '2026-11-30T12:00:01.000Z', '2026-11-30T12:00:00.123Z',
      '2026-11-30T12:00:00.000Z', '2026-11-30T12:00:00.000Z'];
    const r = await svc.conferirEnvio(T, { tabela: 'categoria_produto', coluna: 'updated_at', ids, versoes });
    expect(new Set(r.faltam)).toEqual(new Set([velhaAqui, deOutra, nunca]));
    // Sem a coluna de versão (banco antigo da loja), ou com a versão ilegível: confere só se existe.
    const s = await svc.conferirEnvio(T, { tabela: 'categoria_produto', coluna: null, ids, versoes: null });
    expect(new Set(s.faltam)).toEqual(new Set([deOutra, nunca]));
    const ilegivel = await svc.conferirEnvio(T, { tabela: 'categoria_produto', coluna: 'updated_at', ids: [velhaAqui], versoes: ['ontem'] });
    expect(ilegivel.faltam).toEqual([]);
    // Coluna fora das do cursor não entra (não compara `nome`).
    const fora = await svc.conferirEnvio(T, { tabela: 'categoria_produto', coluna: 'nome', ids: [velhaAqui], versoes: ['2999-01-01T00:00:00Z'] });
    expect(fora.faltam).toEqual([]);
  });

  it('recusa tabela fora do envio e id inválido', async () => {
    await expect(svc.conferirEnvio(T, { tabela: 'empresa', ids: [randomUUID()] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.conferirEnvio(T, { tabela: 'sync_state', ids: [randomUUID()] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.conferirEnvio(T, { tabela: 'categoria_produto', ids: ['x'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.conferirEnvio(T, { tabela: 'categoria_produto', ids: [] })).resolves.toEqual({ faltam: [] });
  });
});

// ── O daemon de verdade contra uma nuvem falsa ──────────────────────────────────────────────────────────────────────────

type NuvemR3 = { srv: Server; envios: any[][]; conferidas: string[]; url: string };

/**
 * Nuvem falsa da descarga. O banco do teste é DIVIDIDO com outras specs: só os ids de `meus` podem "faltar" na conferência
 * (o resto conta como já na nuvem). `push(lotes, res)` devolve true quando ele mesmo respondeu (ex.: cortou o corpo).
 */
async function nuvemR3(op: { meus: Set<string>; semConferencia?: boolean; push?: (lotes: any[], res: ServerResponse) => boolean }): Promise<NuvemR3> {
  const envios: any[][] = [];
  const conferidas: string[] = [];
  const recebidos = new Set<string>();
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      const json = (status: number, corpo: any) => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      if (caminho === '/sync/push') {
        let lotes: any[] = [];
        try {
          lotes = JSON.parse(b || '{}').lotes ?? [];
        } catch {
          /* corpo não-JSON */
        }
        envios.push(lotes);
        if (op.push?.(lotes, res)) return;
        for (const l of lotes) for (const x of l.linhas ?? []) recebidos.add(String(x.id));
        return json(201, { serverTime: new Date().toISOString(), resultado: {} });
      }
      if (caminho === '/sync/conferir-envio') {
        if (op.semConferencia) return json(404, { statusCode: 404, message: 'Cannot POST /api/v1/sync/conferir-envio' });
        const c = JSON.parse(b || '{}');
        conferidas.push(String(c.tabela));
        return json(200, { faltam: (c.ids ?? []).filter((id: string) => op.meus.has(id) && !recebidos.has(id)) });
      }
      if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, envios, conferidas, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
}

/** Responde 201 com o corpo cortado: metade do JSON e a conexão derrubada (`cortar`), ou o JSON truncado inteiro (`truncar`). */
function respostaInterrompida(res: ServerResponse, corpo: any, modo: 'cortar' | 'truncar') {
  const cheio = JSON.stringify(corpo);
  const parte = cheio.slice(0, Math.floor(cheio.length / 2));
  if (modo === 'truncar') {
    res.writeHead(201, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(parte)) });
    res.end(parte);
    return;
  }
  res.writeHead(201, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(cheio)) });
  res.write(parte);
  setTimeout(() => res.socket?.destroy(), 30);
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
    const prazo = setTimeout(() => p.kill(), 120_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

const comOId = (lotes: any[], id: string) => lotes.some((l: any) => l.tabela === 'categoria_produto' && l.linhas?.some((x: any) => x.id === id));

descrever('a descarga confere pelo id e a resposta interrompida não confirma nada (EDGE-R3-01, EDGE-R3-02)', () => {
  const pool = new Pool({ connectionString: URL_LOJA });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let empresa: string | null = null;
  const meus = new Set<string>();

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    empresa = (await q(`insert into empresa (nome) values ('Teste descarga rodada 3') returning id`))[0].id;
  });

  // Cada caso: todas as tabelas com o cursor do envio no fim (nada delas sobe pelo cursor), sem reconciliação e sem desvio de
  // relógio guardado. O caso posiciona o cursor da categoria quando precisa.
  beforeEach(async () => {
    await q(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s', 'reconciliacao')`);
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
  });

  afterEach(async () => {
    await q(`delete from sync_fila where registro_id = any($1::uuid[])`, [[...meus]]);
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
  const cursorAntesDe = async (ts: string) =>
    q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [
      `${new Date(new Date(ts).getTime() - 1000).toISOString()}|00000000-0000-0000-0000-000000000000`,
    ]);
  const nova = async (nome: string, exec: { query: (s: string, p: any[]) => Promise<any> } = pool) => {
    const r = (await exec.query(`insert into categoria_produto (tenant_id, nome, updated_at) values ($1, $2, now()) returning id, updated_at::text as ts`, [empresa, nome])).rows[0];
    meus.add(r.id);
    return r as { id: string; ts: string };
  };
  // Com uma transação ABERTA na mesma empresa: o gatilho do marcador do sync (mig 264) sorteia 1 de 4 "baldes" por empresa e
  // tabela — no mesmo balde, a inserção espera a transação aberta (que só confirma depois: o teste travaria). Com prazo de
  // trava curto, tenta de novo (outro sorteio).
  const novaSemEsperar = async (nome: string) => {
    const c = await pool.connect();
    try {
      await c.query(`set lock_timeout = '1s'`);
      for (let tent = 1; ; tent++) {
        try {
          return await nova(nome, c);
        } catch (e: any) {
          if (e?.code !== '55P03' || tent >= 15) throw e;
        }
      }
    } finally {
      await c.query(`set lock_timeout = 0`).catch(() => undefined);
      c.release();
    }
  };

  it('EDGE-R3-01: a linha da transação longa, que confirma depois de a mais nova já ter subido, é levada pela conferência final', async () => {
    // Duas transações a ~70 ms uma da outra: a 1ª fica aberta (como no PREPARE TRANSACTION do auditor), a 2ª confirma e sobe.
    const longa = new Client({ connectionString: URL_LOJA });
    await longa.connect();
    const nuvem = await nuvemR3({ meus });
    try {
      await longa.query('begin');
      const r1 = await nova('Transação longa R3-01', longa);
      await espera(70);
      const r2 = await novaSemEsperar('Transação curta R3-01');
      await cursorAntesDe(r1.ts);
      const d1 = await rodarDaemon('--descarregar', nuvem.url);
      expect(d1.saida).not.toMatch(/descarregar FALHOU/);
      expect(nuvem.envios.some((l) => comOId(l, r2.id))).toBe(true);
      expect(nuvem.envios.some((l) => comOId(l, r1.id))).toBe(false); // ainda não confirmada: invisível para o envio
      // O cursor já passou da data da 1ª, que agora confirma.
      await longa.query('commit');
      const antes = nuvem.envios.length;
      const d2 = await rodarDaemon('--descarregar', nuvem.url);
      expect(d2.saida).not.toMatch(/descarregar FALHOU/);
      // antes: nenhum envio — o cursor já tinha passado e a descarga saía liberando apagar o banco com a linha
      expect(nuvem.envios.slice(antes).some((l) => comOId(l, r1.id))).toBe(true);
      expect(d2.saida).toMatch(/categoria_produto: 1 linha\(s\) que o cursor do envio já tinha passado NÃO estavam na nuvem/);
      expect(nuvem.conferidas).toContain('categoria_produto');
    } finally {
      await longa.query('rollback').catch(() => undefined);
      await longa.end();
      nuvem.srv.close();
    }
  });

  it('EDGE-R3-01: relógio que voltou — a linha gravada com data anterior ao cursor sobe pela conferência', async () => {
    const r = await nova('Relógio que voltou R3-01');
    // O cursor já está 45 s depois da linha (o relógio do Windows voltou depois de a linha anterior subir).
    await q(`update sync_state set valor = $1 where chave = 'push_categoria_produto'`, [
      `${new Date(new Date(r.ts).getTime() + 45_000).toISOString()}|00000000-0000-0000-0000-000000000000`,
    ]);
    const nuvem = await nuvemR3({ meus });
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url);
      expect(nuvem.envios.some((l) => comOId(l, r.id))).toBe(true); // antes: nunca subia
      expect(d.saida).not.toMatch(/descarregar FALHOU/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R3-01: faltando linha numa tabela que espera a reconciliação, a descarga trava (sai 2) — não sobe nada dela', async () => {
    const r = await nova('Espera a reconciliação R3-01'); // o cursor da categoria está no fim: nada "depois do cursor"
    await q(`insert into sync_state (chave, valor) values ('reconciliacao', $1) on conflict (chave) do update set valor = excluded.valor`, [
      JSON.stringify({ categoria_produto: { cols: ['updated_at'], desde: new Date().toISOString(), rebobinado: true, pullOk: false } }),
    ]);
    const nuvem = await nuvemR3({ meus });
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url);
      expect(d.codigo).toBe(2); // antes: 0 (ou 3) — o instalador podia apagar o banco com a linha
      expect(d.saida).toMatch(/categoria_produto: [1-9]\d* linha\(s\) — NÃO estão na nuvem \(o cursor do envio já tinha passado delas\)/);
      expect(nuvem.envios.some((l) => comOId(l, r.id))).toBe(false);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R3-01: a nuvem sem a conferência (404) não libera apagar — sai 1', async () => {
    await nova('Nuvem sem a conferência R3-01');
    const nuvem = await nuvemR3({ meus, semConferencia: true });
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url);
      expect(d.codigo).toBe(1); // antes: não perguntava nada — saía 0 (ou 3)
      expect(d.saida).toMatch(/a nuvem ainda não tem a conferência final por id/);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R3-02: no reenvio, a resposta que cai no meio (depois do 201) não tira o pagamento da fila — continua esperando o pai', async () => {
    const r = await nova('Reenvio com a resposta cortada R3-02');
    await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('reenvio', 'categoria_produto', $1, '{}', 0)`, [r.id]);
    const corpo = { serverTime: new Date().toISOString(), resultado: { categoria_produto: { aplicadas: 0, ignoradas: 1, pendentes: [r.id] } } };
    const nuvem = await nuvemR3({
      meus,
      push: (lotes, res) => {
        if (!comOId(lotes, r.id)) return false;
        respostaInterrompida(res, corpo, 'cortar');
        return true;
      },
    });
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url);
      expect(nuvem.envios.some((l) => comOId(l, r.id))).toBe(true);
      // antes: o corpo cortado virava "nenhum pendente" e a linha saía da fila (e a descarga podia sair 0)
      expect(await q(`select tipo, tentativas from sync_fila where registro_id = $1`, [r.id])).toEqual([{ tipo: 'reenvio', tentativas: 0 }]);
      expect(d.codigo).not.toBe(0);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R3-02: no reenvio, o JSON incompleto (corpo lido inteiro, mas truncado) também não confirma', async () => {
    const r = await nova('Reenvio com o JSON truncado R3-02');
    await q(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('reenvio', 'categoria_produto', $1, '{}', 0)`, [r.id]);
    const corpo = { serverTime: new Date().toISOString(), resultado: { categoria_produto: { aplicadas: 0, ignoradas: 1, pendentes: [r.id] } } };
    const nuvem = await nuvemR3({
      meus,
      push: (lotes, res) => {
        if (!comOId(lotes, r.id)) return false;
        respostaInterrompida(res, corpo, 'truncar');
        return true;
      },
    });
    try {
      await rodarDaemon('--descarregar', nuvem.url);
      expect(await q(`select tipo from sync_fila where registro_id = $1`, [r.id])).toEqual([{ tipo: 'reenvio' }]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('EDGE-R3-02: no envio normal, a resposta cortada não anda o cursor e a descarga não libera (sai 1)', async () => {
    const r = await nova('Envio com a resposta cortada R3-02');
    await cursorAntesDe(r.ts);
    const cursor = await estado('push_categoria_produto');
    const corpo = { serverTime: new Date().toISOString(), resultado: { categoria_produto: { aplicadas: 0, ignoradas: 1, pendentes: [r.id] } } };
    const nuvem = await nuvemR3({
      meus,
      push: (lotes, res) => {
        if (!comOId(lotes, r.id)) return false;
        respostaInterrompida(res, corpo, 'cortar');
        return true;
      },
    });
    try {
      const d = await rodarDaemon('--descarregar', nuvem.url);
      expect(nuvem.envios.some((l) => comOId(l, r.id))).toBe(true);
      expect(await estado('push_categoria_produto')).toBe(cursor); // antes: andava — e o pendente se perdia
      expect(d.codigo).toBe(1);
      expect(d.saida).toMatch(/confirmação indeterminada/);
    } finally {
      nuvem.srv.close();
    }
  });
});

// EDGE-R2-05 (parcial da rodada 2, reteste da rodada 3): a leitura da fila de órfãos que FALHA não pode virar "fila vazia".
// A falha é provocada de verdade: o teste trava a `sync_fila` (lock exclusivo) quando a nuvem entrega a página e CANCELA a
// leitura da fila que o daemon fizer (`pg_cancel_backend`, só nas conexões dele — `PGAPPNAME`); depois solta a trava.
descrever('o recebimento não perde a fila de órfãos quando a leitura dela falha (EDGE-R2-05, rodada 3)', () => {
  const pool = new Pool({ connectionString: URL_LOJA });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let estadoAntes: { chave: string; valor: string }[] = [];
  let tabelaExistia = false;
  let filaAntes: any[] = [];
  let empresa: string | null = null;
  const APP = `zz-r205-${process.pid}`;

  beforeAll(async () => {
    tabelaExistia = !!(await q(`select to_regclass('public.sync_state') t`))[0].t;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    estadoAntes = await q(`select chave, valor from sync_state`);
    filaAntes = await q(`select tipo, tabela, registro_id, conteudo, tentativas from sync_fila where tipo in ('orfao', 'exclusao')`);
    empresa = (await q(`insert into empresa (nome) values ('Teste fila de órfãos R2-05 r3') returning id`))[0].id;
    await q(`delete from sync_state where chave in ('reconciliacao', 'pull_cursores')`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    await q(`delete from sync_fila where tipo in ('orfao', 'exclusao')`);
  });

  afterAll(async () => {
    try {
      if (empresa) {
        await q(`delete from producao_pedido_item where tenant_id = $1`, [empresa]);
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

  const orfaosDaEmpresa = async () =>
    (await q(`select count(*)::int as n from sync_fila where tipo = 'orfao' and conteudo->>'tenant_id' = $1`, [empresa]))[0].n as number;

  it('com um órfão novo na página e a leitura da fila caindo, os antigos ficam e o cursor não anda; no ciclo seguinte, todos na fila', async () => {
    const pedidoA = randomUUID();
    const pedidoB = randomUUID();
    await q(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
       select 'orfao', 'producao_pedido_item', x.id,
              jsonb_build_object('id', x.id, 'tenant_id', $1::uuid, 'pedido_id', $2::uuid, 'descricao', 'Item antigo',
                                 'quantidade', '1', 'status', 'ok', 'updated_at', now()),
              1
         from (select gen_random_uuid() as id from generate_series(1, 50)) x`,
      [empresa, pedidoA],
    );
    const novo = {
      id: randomUUID(), tenant_id: empresa, pedido_id: pedidoB, descricao: 'Item novo', quantidade: '1', status: 'ok',
      updated_at: new Date().toISOString(),
    };
    const cursorDaPagina = `${novo.updated_at}|${novo.id}`;
    const pagina = { tabelas: { producao_pedido_item: [novo] }, cursores: { producao_pedido_item: cursorDaPagina } };

    const trava = new Client({ connectionString: URL_LOJA });
    await trava.connect();
    const pidTrava = (await trava.query('select pg_backend_pid() as p')).rows[0].p as number;
    let travar = true;
    let travada = false;
    const srv = createServer((req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', async () => {
        const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
        if (caminho === '/sync/pull' && travar && !travada) {
          travada = true;
          await trava.query('begin');
          await trava.query('lock table sync_fila in access exclusive mode');
        }
        res.writeHead(caminho === '/sync/push' ? 201 : 200, { 'content-type': 'application/json; charset=utf-8' });
        if (caminho === '/sync/pull') return res.end(JSON.stringify(pagina));
        if (caminho.startsWith('/edge/comandos')) return res.end('[]');
        return res.end('{}');
      });
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
    // O vigia: espera a sessão DO DAEMON presa atrás da trava do teste (V72) e cancela a leitura da fila; solta a trava logo depois.
    let cancelou = false;
    let outraPresa = '';
    const vigia = (async () => {
      const fim = Date.now() + 90_000;
      while (Date.now() < fim) {
        const presas = await q(
          `select pid, query from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock' and $2 = any(pg_blocking_pids(pid))`,
          [APP, pidTrava],
        );
        for (const x of presas) {
          if (!cancelou && /select\s+tabela,\s*(registro_id::text as registro_id,\s*)?conteudo,\s*tentativas\s+from sync_fila/i.test(x.query)) {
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
        await espera(40);
      }
      await trava.query('rollback').catch(() => undefined);
    })();
    try {
      const r1 = await rodarDaemon('--um-ciclo', url, { PGAPPNAME: APP, SYNC_PUSH_LIMITE_MS: '1500' });
      await vigia;
      expect(outraPresa).toBe(''); // a primeira coisa presa tem de ser a leitura da fila de órfãos
      expect(cancelou).toBe(true);
      // antes: a falha virava "fila vazia" — o `delete` da fila inteira deixava só o novo (50 → 0 antigos) e o cursor andava
      expect(await orfaosDaEmpresa()).toBe(50);
      expect(JSON.parse((await q(`select valor from sync_state where chave = 'pull_cursores'`))[0]?.valor ?? '{}').producao_pedido_item).not.toBe(cursorDaPagina);
      expect(r1.saida).toMatch(/sync FALHOU/); // a página volta inteira: o próximo ciclo tenta de novo
      // O ciclo seguinte, sem a falha: os 50 antigos e o novo, todos na fila; o cursor anda.
      travar = false;
      await rodarDaemon('--um-ciclo', url, { SYNC_PUSH_LIMITE_MS: '1500' });
      expect(await orfaosDaEmpresa()).toBe(51);
      expect(await q(`select 1 from sync_fila where tipo = 'orfao' and registro_id = $1`, [novo.id])).toHaveLength(1);
      expect(JSON.parse((await q(`select valor from sync_state where chave = 'pull_cursores'`))[0]?.valor ?? '{}').producao_pedido_item).toBe(cursorDaPagina);
    } finally {
      await trava.query('rollback').catch(() => undefined);
      await trava.end().catch(() => undefined);
      srv.close();
    }
  });
});
