/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO E O COMEÇO DA RESTAURAÇÃO no servidor da loja — auditoria do Edge, PDF 345cb252 (07/12/2026), frente E:
//  • EDGE-R1-96 — com o 1º pedido na fila, o 2º (o clique repetido) lia o estado, o daemon pegava o 1º e consumia o pedido, e a
//    gravação do 2º o recolocava: `ok: true`, e ao fim da 1ª o painel dizia "na fila" e o daemon baixava e aplicava tudo de novo.
//    Agora a API devolve o estado (`jaNaFila`/`jaEmAndamento`) e só grava na VEZ do pedido — a mesma trava (`for update` em
//    `restaurar_solicitado`) que o daemon pega para começar (`edge/restauracao-estado.mjs › pegarOPedido`, V151).
//  • As transições do módulo que o daemon usa (EDGE-R1-95 e EDGE-R1-121): o começo numa transação só, a resposta perdida do commit
//    conferida pela tentativa (V142) e a marca que sobrou resolvida pelo modo.
// `sync_state` não tem empresa: banco PRÓPRIO, nunca o dividido do CI (V6, ERR-990). A ordem é controlada por um gancho depois da
// leitura da API, com consultas reais; a espera da trava, pela sessão presa ATRÁS da do teste (`pg_blocking_pids`, V72).
// Prova no código antigo: com o `edge.service.ts` de 345cb252 o caso do auditor e o pedido duplo reprovam (a API grava o pedido de
// novo, o painel fica "na fila" depois da 1ª e o daemon pega uma 2ª restauração).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { ServiceUnavailableException } from '@nestjs/common';
import { EdgeService } from './edge.service';

const dialeto = new PgDialect();
const textoDo = (q: any) => dialeto.sqlToQuery(q).sql;

/** `edge/restauracao-estado.mjs` é ESM puro (sem import): avaliado como texto — o MESMO código que o daemon usa. */
function carregarModulo(): Record<string, any> {
  const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'restauracao-estado.mjs'), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((x) => x[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const m = carregarModulo();

/** O serviço com o banco dado; fora do edge também (o `garanteEdge` não pesa no teste). */
function servico(db: any): any {
  const s: any = new EdgeService(db);
  s.garanteEdge = () => undefined;
  return s;
}

/**
 * O banco da API com um gancho: depois da leitura (SELECT) que `quando` escolher, roda `gancho` ANTES de devolver o resultado à
 * API — a ordem do auditor ("entre a leitura e a gravação da API, o daemon inicia a 1ª"). Vale fora e dentro da transação.
 */
function bancoComGancho(real: any, quando: (texto: string, n: number) => boolean, gancho: () => Promise<void>) {
  let n = 0;
  const info = { disparou: false, selects: [] as string[] };
  const embrulhar = (exec: any) => async (q: any) => {
    const texto = textoDo(q);
    const r = await exec.execute(q);
    if (/^\s*select/i.test(texto)) {
      n++;
      info.selects.push(texto);
      if (!info.disparou && quando(texto, n)) {
        info.disparou = true;
        await gancho();
      }
    }
    return r;
  };
  return {
    info,
    db: {
      execute: embrulhar(real),
      transaction: (fn: any) => real.transaction((tx: any) => fn({ execute: embrulhar(tx) })),
    },
  };
}

describe('EDGE-R1-96 sem banco: a gravação do pedido que falha vira 503 com o motivo (nunca "ok")', () => {
  it('a leitura respondeu "livre" e a transação do pedido caiu → 503, nada dito como pedido', async () => {
    const db = {
      execute: jest.fn(async () => ({ rows: [{ chave: 'restaurar_solicitado', valor: '0' }, { chave: 'restaurando', valor: '0' }] })),
      transaction: jest.fn(async () => {
        throw new Error('Connection terminated unexpectedly');
      }),
    };
    const s = servico(db);
    (s as any).logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn() };
    await expect(s.solicitarRestauracao()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect((s as any).logger.error).toHaveBeenCalledWith(expect.stringMatching(/não gravei o pedido/));
  });
});

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('restauracao-pedido.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');
jest.setTimeout(60_000);

comBanco('EDGE-R1-96 e as transições do módulo, no Postgres de verdade (sync_state como o sync-daemon a cria)', () => {
  const NOME = `regem_rest_pedido_${process.pid}_${Date.now()}`;
  const URL_LOJA = (() => {
    const u = new URL(URL_PG!);
    u.pathname = `/${NOME}`;
    return u.toString();
  })();
  const APP_API = `zz-rest-api-${process.pid}`;
  const APP_DAEMON = `zz-rest-daemon-${process.pid}`;
  let poolApi: Pool;
  let poolDaemon: Pool;
  let poolTeste: Pool;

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
    await noBancoGeral(`create database "${NOME}"`);
    poolApi = new Pool({ connectionString: URL_LOJA, max: 3, application_name: APP_API });
    poolDaemon = new Pool({ connectionString: URL_LOJA, max: 3, application_name: APP_DAEMON });
    poolTeste = new Pool({ connectionString: URL_LOJA, max: 2 });
    await poolTeste.query(`create table if not exists sync_state (chave text primary key, valor text)`);
  }, 60_000);
  afterAll(async () => {
    await Promise.all([poolApi?.end(), poolDaemon?.end(), poolTeste?.end()]);
    await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  }, 60_000);

  const estado = async (): Promise<Record<string, string>> => {
    const r = await poolTeste.query(`select chave, valor from sync_state`);
    return Object.fromEntries(r.rows.map((l: any) => [l.chave, l.valor ?? '']));
  };
  const comecarCom = async (pares: Record<string, string>) => {
    await poolTeste.query(`delete from sync_state`);
    for (const [k, v] of Object.entries(pares)) await poolTeste.query(`insert into sync_state (chave, valor) values ($1, $2)`, [k, v]);
  };
  /** "A 1ª termina": o resultado gravado como o daemon grava, numa transação (a da carga). */
  const terminarA1 = async () => {
    const c = await poolDaemon.connect();
    try {
      await c.query('begin');
      await m.gravarOResultado(c, { em: '2026-12-07T20:00:00.000Z', total: 1 });
      await c.query('commit');
    } finally {
      c.release();
    }
  };

  it('o caso do auditor: pedido repetido com o 1º na fila e o daemon pegando o 1º no meio → "já na fila", e depois da 1ª o painel fica livre', async () => {
    await comecarCom({ restaurar_solicitado: '1', restaurando: '0' });
    let daemon: any = null;
    const { db, info } = bancoComGancho(drizzle(poolApi), (_t, n) => n === 1, async () => {
      daemon = await m.pegarOPedido(poolDaemon, 't-1');
    });
    const r = await servico(db).solicitarRestauracao();
    expect(info.disparou).toBe(true);
    expect(daemon).toEqual({ pegou: true });
    // antes: { ok: true } — e o pedido NOVO ficava gravado
    expect(r).toEqual({ ok: true, jaNaFila: true });
    await terminarA1();
    const st = await servico(drizzle(poolApi)).statusRestauracao();
    // antes: solicitado=true, restaurando=false, livre=false
    expect(st).toMatchObject({ solicitado: false, restaurando: false, livre: true });
    // e o daemon não baixa o mesmo conjunto de novo (antes: pegou uma 2ª)
    expect(await m.pegarOPedido(poolDaemon, 't-2')).toEqual({ pegou: false });
  });

  it('dois pedidos com o painel livre: o 2º lê "livre", o 1º grava e o daemon começa no meio → o 2º recebe "já em andamento", sem 2ª carga', async () => {
    await comecarCom({ restaurar_solicitado: '0', restaurando: '0' });
    let primeiro: any = null;
    let daemon: any = null;
    const { db, info } = bancoComGancho(drizzle(poolApi), (_t, n) => n === 1, async () => {
      primeiro = await servico(drizzle(poolApi)).solicitarRestauracao();
      daemon = await m.pegarOPedido(poolDaemon, 't-1');
    });
    const segundo = await servico(db).solicitarRestauracao();
    expect(info.disparou).toBe(true);
    expect(primeiro).toEqual({ ok: true });
    expect(daemon).toEqual({ pegou: true });
    // antes: { ok: true } — o pedido consumido pelo daemon voltava à fila
    expect(segundo).toEqual({ ok: true, jaEmAndamento: true });
    await terminarA1();
    expect(await servico(drizzle(poolApi)).statusRestauracao()).toMatchObject({ solicitado: false, livre: true });
    expect(await m.pegarOPedido(poolDaemon, 't-2')).toEqual({ pegou: false });
  });

  it('a VEZ é a mesma: o daemon que começa enquanto a API decide espera a API (pg_blocking_pids) e pega o pedido dela, uma vez', async () => {
    await comecarCom({ restaurar_solicitado: '0', restaurando: '0' });
    let daemon: Promise<any> | null = null;
    let esperou = false;
    const { db, info } = bancoComGancho(drizzle(poolApi), (t) => /for update/i.test(t), async () => {
      daemon = m.pegarOPedido(poolDaemon, 't-1');
      // A sessão do daemon presa ATRÁS da sessão da API (V72) — nunca "qualquer espera de trava".
      for (let i = 0; i < 500 && !esperou; i++) {
        const r = await poolTeste.query(
          `select exists (
             select 1 from pg_stat_activity d
              where d.datname = current_database() and d.application_name = $1
                and exists (select 1 from unnest(pg_blocking_pids(d.pid)) b join pg_stat_activity a on a.pid = b
                             where a.application_name = $2)
           ) as preso`,
          [APP_DAEMON, APP_API],
        );
        esperou = r.rows[0].preso === true;
        if (!esperou) await new Promise((ok) => setTimeout(ok, 20));
      }
    });
    const r = await servico(db).solicitarRestauracao();
    expect(info.disparou).toBe(true);
    expect(esperou).toBe(true);
    expect(r).toEqual({ ok: true });
    // Depois do commit da API o daemon relê: o pedido é dela e ele o pega (uma restauração para um pedido).
    expect(await daemon).toEqual({ pegou: true });
    expect(await estado()).toMatchObject({ restaurar_solicitado: '0', restaurando: '1', restauracao_tentativa: 't-1' });
  });

  it('sem linha nenhuma ainda (instalação nova): o pedido grava e o daemon o pega', async () => {
    await poolTeste.query(`delete from sync_state`);
    expect(await servico(drizzle(poolApi)).solicitarRestauracao()).toEqual({ ok: true });
    expect(await servico(drizzle(poolApi)).statusRestauracao()).toMatchObject({ solicitado: true, livre: false });
    expect(await m.pegarOPedido(poolDaemon, 't-1')).toEqual({ pegou: true });
    expect(await servico(drizzle(poolApi)).solicitarRestauracao()).toEqual({ ok: true, jaEmAndamento: true });
  });

  // ── as transições do módulo (o daemon) ──────────────────────────────────────────────────────────────────────────────────

  /** Um pool cuja conexão confirma o commit no banco e PERDE a resposta (a conexão cai depois de o banco gravar). */
  function poolQuePerdeOCommit(real: Pool, releituraFalha = false) {
    return {
      connect: async () => {
        const c = await real.connect();
        return {
          query: async (texto: any, valores?: any) => {
            if (texto === 'commit') {
              await c.query('commit');
              throw new Error('Connection terminated unexpectedly');
            }
            return c.query(texto, valores);
          },
          release: (e?: any) => c.release(e),
        };
      },
      query: async (texto: any, valores?: any) => {
        if (releituraFalha) throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
        return real.query(texto, valores);
      },
    };
  }

  it('EDGE-R1-95 (módulo): o começo é UMA transação — pedido consumido e marca de execução numa instrução só', async () => {
    await comecarCom({ restaurar_solicitado: '1', restaurando: '0' });
    const textos: string[] = [];
    const pool = {
      connect: async () => {
        const c = await poolDaemon.connect();
        return { query: (t: any, v?: any) => (textos.push(String(t)), c.query(t, v)), release: (e?: any) => c.release(e) };
      },
      query: (t: any, v?: any) => poolDaemon.query(t, v),
    };
    expect(await m.pegarOPedido(pool, 't-1')).toEqual({ pegou: true });
    expect(textos[0]).toBe('begin');
    expect(textos[textos.length - 1]).toBe('commit');
    const gravacoes = textos.filter((t) => /^\s*insert into sync_state .* unnest/i.test(t));
    expect(gravacoes).toHaveLength(1); // as cinco chaves juntas: nunca um instante "nada pedido e nada rodando"
    expect(await estado()).toMatchObject({ restaurar_solicitado: '0', restaurando: '1', restauracao_tentativa: 't-1', restore_erro: '', restore_progresso: '0' });
  });

  it('EDGE-R1-95 (módulo): a resposta do commit se perde → a releitura acha a marca DESTA tentativa e segue (não fica presa)', async () => {
    await comecarCom({ restaurar_solicitado: '1', restaurando: '0' });
    const r = await m.pegarOPedido(poolQuePerdeOCommit(poolDaemon), 't-1');
    expect(r).toMatchObject({ pegou: true, confirmadoNaReleitura: true });
    expect(await estado()).toMatchObject({ restaurar_solicitado: '0', restaurando: '1', restauracao_tentativa: 't-1' });
  });

  it('EDGE-R1-95 (módulo): commit sem resposta e releitura sem banco → "incerta"; no ciclo seguinte o pedido volta à fila e recomeça', async () => {
    await comecarCom({ restaurar_solicitado: '1', restaurando: '0' });
    const r = await m.pegarOPedido(poolQuePerdeOCommit(poolDaemon, true), 't-1');
    expect(r).toMatchObject({ pegou: false, incerta: true });
    expect(await estado()).toMatchObject({ restaurar_solicitado: '0', restaurando: '1' }); // o commit entrou
    expect(await m.conferirAMarca(poolDaemon, { modo: 'incerta', tentativa: 't-1' })).toBe('voltou_para_a_fila');
    expect(await estado()).toMatchObject({ restaurar_solicitado: '1', restaurando: '0', restore_erro: '' });
    expect(await m.pegarOPedido(poolDaemon, 't-2')).toEqual({ pegou: true });
  });

  it('EDGE-R1-95 (módulo): o começo que NÃO entrou (erro antes do commit) → o pedido segue na fila, nada marcado', async () => {
    await comecarCom({ restaurar_solicitado: '1', restaurando: '0' });
    const pool = {
      connect: async () => {
        const c = await poolDaemon.connect();
        return {
          query: async (t: any, v?: any) => {
            if (/unnest/.test(String(t))) throw new Error('canceling statement due to statement timeout');
            return c.query(t, v);
          },
          release: (e?: any) => c.release(e),
        };
      },
      query: (t: any, v?: any) => poolDaemon.query(t, v),
    };
    const r = await m.pegarOPedido(pool, 't-1');
    expect(r).toMatchObject({ pegou: false });
    expect(r.erro?.message).toMatch(/statement timeout/);
    expect(await estado()).toMatchObject({ restaurar_solicitado: '1', restaurando: '0' });
  });

  it('EDGE-R1-121 (módulo): o modo "reinicio" solta a marca e o pedido com o motivo; sem marca, nada', async () => {
    await comecarCom({ restaurar_solicitado: '0', restaurando: '1', restauracao_tentativa: 'de-outro-processo', restore_erro: '' });
    expect(await m.conferirAMarca(poolDaemon, { modo: 'reinicio' })).toBe('liberou');
    expect(await estado()).toMatchObject({ restaurar_solicitado: '0', restaurando: '0', restore_erro: m.MOTIVO_DO_REINICIO });
    expect(await servico(drizzle(poolApi)).statusRestauracao()).toMatchObject({ livre: true, erro: m.MOTIVO_DO_REINICIO });
    expect(await m.conferirAMarca(poolDaemon, { modo: 'reinicio' })).toBe('nada');
  });

  it('"falhou": só a marca DESTA tentativa sai (com o motivo); a carga que entrou com a resposta perdida não vira falha', async () => {
    await comecarCom({ restaurar_solicitado: '0', restaurando: '1', restauracao_tentativa: 'outra' });
    expect(await m.conferirAMarca(poolDaemon, { modo: 'falhou', tentativa: 't-1', motivo: 'x' })).toBe('nada');
    expect(await estado()).toMatchObject({ restaurando: '1' });
    await comecarCom({ restaurar_solicitado: '0', restaurando: '1', restauracao_tentativa: 't-1' });
    expect(await m.conferirAMarca(poolDaemon, { modo: 'falhou', tentativa: 't-1', motivo: 'snapshot HTTP 502: x' })).toBe('liberou');
    expect(await estado()).toMatchObject({ restaurando: '0', restore_erro: 'snapshot HTTP 502: x' });
    // a carga confirmou (data desta carga no banco) e só a resposta se perdeu: o erro que o ciclo gravou sai
    await comecarCom({ restaurar_solicitado: '0', restaurando: '0', restauracao_tentativa: 't-1', restaurado_em: 'E1', restore_erro: 'Connection terminated' });
    expect(await m.conferirAMarca(poolDaemon, { modo: 'falhou', tentativa: 't-1', em: 'E1', motivo: 'Connection terminated' })).toBe('carga_entrou');
    expect(await estado()).toMatchObject({ restaurando: '0', restore_erro: '', restaurado_em: 'E1' });
  });
});
