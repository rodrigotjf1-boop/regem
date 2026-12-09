/* eslint-disable @typescript-eslint/no-explicit-any */

// O STATUS E A OFERTA DA ATUALIZAÇÃO (Configurações › Servidor local) — auditoria do Edge, PDF 345cb252 (07/12/2026), frente J:
//   EDGE-R1-105 — com o `sync_state` recusando a leitura, o status dizia "sem versão nova, sem agendamento, versão não recolhida"
//                 (o `getState` engolia a falha chave a chave); a restauração, na mesma falha, já respondia 503. Agora a leitura é
//                 uma só e a falha sobe (503);
//   EDGE-R1-126 — a verificação gravava a oferta em quatro instruções soltas: a falha só na das notas deixava a 1.32.3 com as
//                 notas da 1.32.2 e o recolhimento falso. Agora a oferta inteira (e quando foi obtida) vai numa instrução só;
//   EDGE-R1-128 (a parte do servidor) — a oferta guardada antes da instalação (a versão que agora roda) não volta a ser oferecida.
//
// `sync_state` não tem empresa: banco PRÓPRIO, nunca o dividido do CI (V6, ERR-990).
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { ServiceUnavailableException } from '@nestjs/common';
import { EdgeService } from './edge.service';

const dialeto = new PgDialect();
const textoDo = (q: any) => dialeto.sqlToQuery(q).sql;
const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
});

/** O serviço com o banco dado; o resto da máquina (o progresso do script, a versão revertida, o modo) neutro. */
function servico(db: any, avisos: string[] = []): any {
  const s: any = new EdgeService(db);
  s.garanteEdge = () => undefined;
  s.lerProgresso = () => null;
  s.versaoRevertida = () => null;
  s.logger = { warn: (m: string) => avisos.push(String(m)), log: () => undefined, error: (m: string) => avisos.push(String(m)) };
  return s;
}

/** A nuvem falsa da verificação: responde a oferta dada. */
const nuvemQueOferece = (info: any) => async () => ({ ok: true, status: 200, json: async () => info, text: async () => '' });

describe('EDGE-R1-105: o status com a leitura do sync_state falhando (banco falso)', () => {
  it('a falha SÓ no sync_state é 503 — antes: disponivel=false, agendadaPara=null, versaoAtualRecolhida=false', async () => {
    const db = {
      execute: jest.fn(async (q: any) => {
        const t = textoDo(q);
        if (/from sync_state/i.test(t)) throw new Error('could not read block 7 in file "base/16384/2619": read only 0 of 8192 bytes');
        return { rows: [] };
      }),
    };
    const avisos: string[] = [];
    const p = servico(db, avisos).statusAtualizacao();
    await expect(p).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(servico(db).statusAtualizacao()).rejects.toThrow(/Não consegui ler o estado da atualização/);
    expect(avisos.join('\n')).toMatch(/could not read block 7/); // V11: o 5xx com log local
  });

  it('a tabela do sincronizador ainda não existe (42P01): 503 que aponta o serviço do sync', async () => {
    const db = {
      execute: jest.fn(async (q: any) => {
        if (/from sync_state/i.test(textoDo(q))) throw Object.assign(new Error('relation "sync_state" does not exist'), { code: '42P01' });
        return { rows: [] };
      }),
    };
    await expect(servico(db).statusAtualizacao()).rejects.toThrow(/sincronizador do servidor da loja ainda não preparou o banco/);
  });

  it('as chaves do status numa consulta só (o mesmo instante; antes, uma por chave)', async () => {
    const consultas: string[] = [];
    const db = {
      execute: jest.fn(async (q: any) => {
        const t = textoDo(q);
        if (/from sync_state/i.test(t)) consultas.push(t);
        return { rows: [] };
      }),
    };
    await servico(db).statusAtualizacao();
    expect(consultas).toHaveLength(1);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atualizacao-status-r1.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');

comBanco('no Postgres de verdade (sync_state como o sync-daemon a cria)', () => {
  const NOME = `regem_status_atu_r1_${process.pid}_${Date.now()}`;
  const URL_LOJA = (() => {
    const u = new URL(URL_PG!);
    u.pathname = `/${NOME}`;
    return u.toString();
  })();
  let pool: Pool;
  let falharSyncState = false;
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
    pool = new Pool({ connectionString: URL_LOJA, max: 2 });
    await pool.query(`create table if not exists sync_state (chave text primary key, valor text)`);
    // A leitura do sync_state falha quando o teste manda (as outras consultas seguem) — o cenário do auditor: "falha SÓ na
    // leitura de sync_state".
    const original = pool.query.bind(pool);
    (pool as any).query = (cfg: any, ...resto: any[]) => {
      const texto = typeof cfg === 'string' ? cfg : cfg?.text ?? '';
      if (falharSyncState && /^\s*select[\s\S]*from sync_state/i.test(texto))
        return Promise.reject(new Error('could not read block 0 in file "base/16384/2619": read only 0 of 8192 bytes'));
      return original(cfg, ...resto);
    };
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  }, 60_000);
  beforeEach(async () => {
    falharSyncState = false;
    await pool.query(`drop trigger if exists falha_nas_notas on sync_state`);
    await pool.query(`delete from sync_state`);
    process.env.APP_VERSION = '1.32.1';
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';
  });

  const estado = async () =>
    Object.fromEntries((await pool.query(`select chave, valor from sync_state order by chave`)).rows.map((l) => [l.chave, l.valor]));

  describe('EDGE-R1-105', () => {
    beforeEach(async () => {
      // A 1.33.0 agendada para 07/12 08:00 UTC e a versão atual (1.32.1) recolhida.
      await pool.query(
        `insert into sync_state (chave, valor) values ('update_disponivel', '1.33.0'), ('update_notas', 'notas da 1.33.0'),
           ('update_atual_recolhida', '1'), ('update_agendado_para', '2026-12-07T08:00:00.000Z'), ('update_agendado_versao', '1.33.0')`,
      );
    });

    it('controle: a consulta traz os três dados (a versão nova, o agendamento e o recolhimento)', async () => {
      const st: any = await servico(drizzle(pool) as any).statusAtualizacao();
      expect(st).toMatchObject({
        atual: '1.32.1',
        disponivel: true,
        ultima: '1.33.0',
        agendadaPara: '2026-12-07T08:00:00.000Z',
        agendadaVersao: '1.33.0',
        versaoAtualRecolhida: true,
      });
    });

    it('falha SÓ na leitura do sync_state: 503 (antes: disponivel=false, agendadaPara=null, versaoAtualRecolhida=false)', async () => {
      falharSyncState = true;
      const avisos: string[] = [];
      const e = await servico(drizzle(pool) as any, avisos).statusAtualizacao().catch((x: any) => x);
      expect(e).toBeInstanceOf(ServiceUnavailableException);
      expect(e.getStatus()).toBe(503);
      // A restauração, sob a mesma falha, também é 503 (a mesma régua — V74).
      await expect(servico(drizzle(pool) as any).statusRestauracao()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(avisos.join('\n')).toMatch(/não li o estado no banco do servidor/);
    });
  });

  describe('EDGE-R1-126', () => {
    beforeEach(async () => {
      // A oferta 1.32.2 já guardada (por uma verificação completa anterior), sem recolhimento.
      await pool.query(
        `insert into sync_state (chave, valor) values ('update_disponivel', '1.32.2'), ('update_url', 'https://pacote.teste/1.32.2.zip'),
           ('update_notas', 'notas da 1.32.2'), ('update_atual_recolhida', ''), ('update_verificado_em', '2026-12-07T10:00:00.000Z')`,
      );
    });
    const oferta132_3 = {
      atualizar: true,
      ultima: '1.32.3',
      url: 'https://pacote.teste/1.32.3.zip',
      notas: 'notas da 1.32.3',
      versaoAtualRecolhida: true,
    };

    it('a gravação das notas interrompida: nada muda — a 1.32.2 com as notas dela e sem recolhimento (antes: 1.32.3 com as notas da 1.32.2)', async () => {
      // Interrompe SÓ a gravação das notas novas no banco da loja.
      await pool.query(`
        create or replace function falha_nas_notas() returns trigger language plpgsql as $f$
        begin
          if new.chave = 'update_notas' and new.valor = 'notas da 1.32.3' then
            raise exception 'could not extend file "base/16384/2619": No space left on device';
          end if;
          return new;
        end $f$`);
      await pool.query(`create trigger falha_nas_notas before insert or update on sync_state for each row execute function falha_nas_notas()`);
      const avisos: string[] = [];
      const s = servico(drizzle(pool) as any, avisos);
      s.transporteDaNuvem = nuvemQueOferece(oferta132_3);
      const r: any = await s.verificarAtualizacao().catch((x: any) => ({ lancou: x }));
      // A consulta manual falha, dizendo que vale a última verificação completa.
      expect(r.ok).toBe(false);
      expect(r.erro).toMatch(/Continua valendo a última verificação completa/);
      expect(avisos.join('\n')).toMatch(/No space left on device/);
      // Ao reabrir o estado: a oferta inteira é a de antes, com a data dela.
      const st: any = await servico(drizzle(pool) as any).statusAtualizacao();
      expect(st).toMatchObject({
        disponivel: true,
        ultima: '1.32.2',
        notas: 'notas da 1.32.2',
        versaoAtualRecolhida: false,
        verificadoEm: '2026-12-07T10:00:00.000Z',
      });
      expect((await estado()).update_url).toBe('https://pacote.teste/1.32.2.zip');
    });

    it('controle sem a falha: a 1.32.3 com as notas dela, o recolhimento e a hora da verificação', async () => {
      const s = servico(drizzle(pool) as any);
      s.transporteDaNuvem = nuvemQueOferece(oferta132_3);
      const antes = Date.now();
      const r: any = await s.verificarAtualizacao();
      expect(r).toMatchObject({ ok: true, disponivel: true, ultima: '1.32.3', versaoAtualRecolhida: true });
      const st: any = await servico(drizzle(pool) as any).statusAtualizacao();
      expect(st).toMatchObject({ disponivel: true, ultima: '1.32.3', notas: 'notas da 1.32.3', versaoAtualRecolhida: true });
      expect(Date.parse(st.verificadoEm)).toBeGreaterThanOrEqual(antes - 1000);
      expect((await estado()).update_url).toBe('https://pacote.teste/1.32.3.zip');
    });

    it('a nuvem diz que não há versão nova: a oferta inteira sai junto (versão, endereço, notas) e o recolhimento é o de agora', async () => {
      const s = servico(drizzle(pool) as any);
      s.transporteDaNuvem = nuvemQueOferece({ atualizar: false, ultima: '1.32.1', versaoAtualRecolhida: false });
      await s.verificarAtualizacao();
      const e = await estado();
      expect([e.update_disponivel, e.update_url, e.update_notas, e.update_atual_recolhida]).toEqual(['', '', '', '']);
      const st: any = await servico(drizzle(pool) as any).statusAtualizacao();
      expect(st).toMatchObject({ disponivel: false, ultima: null, notas: null, versaoAtualRecolhida: false });
    });

    it('a gravação é UMA instrução (as cinco chaves juntas)', async () => {
      const escritas: string[] = [];
      const s = servico({
        execute: jest.fn(async (q: any) => {
          const t = textoDo(q);
          if (/insert into sync_state/i.test(t)) escritas.push(t);
          return { rows: [] };
        }),
      });
      s.transporteDaNuvem = nuvemQueOferece(oferta132_3);
      await s.verificarAtualizacao();
      // EDGE-R2-27: a oferta leva também a revisão (6 pares numa instrução); antes dela, só a garantia da linha da revisão (que a
      // trava da gravação condicional segura), sem nenhum par da oferta.
      const daOferta = escritas.filter((t) => /\(\$\d+, \$\d+\)/.test(t));
      expect(daOferta).toHaveLength(1);
      expect((daOferta[0].match(/\(\$\d+, \$\d+\)/g) ?? []).length).toBe(6);
      expect(escritas.length).toBeLessThanOrEqual(2);
    });
  });

  describe('EDGE-R1-128 (servidor): a oferta da versão que já roda não volta a ser oferecida', () => {
    it('instalada a 2.0.0, a oferta 2.0.0 guardada de antes não é "disponível"; a 2.0.1 é', async () => {
      process.env.APP_VERSION = '2.0.0';
      await pool.query(`insert into sync_state (chave, valor) values ('update_disponivel', '2.0.0'), ('update_notas', 'notas da 2.0.0')`);
      const st: any = await servico(drizzle(pool) as any).statusAtualizacao();
      expect(st).toMatchObject({ atual: '2.0.0', disponivel: false, ultima: null, revertida: false });
      await pool.query(`update sync_state set valor = '2.0.1' where chave = 'update_disponivel'`);
      expect(await servico(drizzle(pool) as any).statusAtualizacao()).toMatchObject({ disponivel: true, ultima: '2.0.1' });
      // Antes de instalar (1.0.0), a 2.0.0 é oferta.
      process.env.APP_VERSION = '1.0.0';
      await pool.query(`update sync_state set valor = '2.0.0' where chave = 'update_disponivel'`);
      expect(await servico(drizzle(pool) as any).statusAtualizacao()).toMatchObject({ disponivel: true, ultima: '2.0.0' });
    });
  });
});
