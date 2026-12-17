import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import { ForbiddenException, HttpException, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Lateral A-L1 do EDGE-R3-09 (auditoria do Edge R3, PDF 6062b7b7, 09/12/2026 — V37, V53, V153): a Rota da cozinha aberta pela
// INTERNET numa loja com o servidor ligado se ajusta só no servidor (`salvarRotaDaCozinha` recusa com 403). O portão lia o
// servidor por `abertoPelaNuvemComServidor`, cujo `catch` devolve "sem servidor" — feito para a faixa da fila, que é só
// informação. No SALVAR, uma leitura cancelada (57014) fazia a nuvem gravar a rota e o "vai para" dos KDS de uma loja com o
// servidor ligado: o portão aberto pela falha, a nuvem mexendo no fluxo da cozinha no lugar da loja.
// Agora, no salvar, só a AUSÊNCIA comprovada (as tabelas que não existem, 42P01) vale "sem servidor"; a falha de passagem repete
// a leitura uma vez e, se continuar, o salvar responde 503 com o motivo — nada gravado, um `warn` com o código. As leituras
// (a faixa da fila, o "editável" da tela) seguem como estavam: informação, nunca derrubam a tela.
//
// O 57014 é DE VERDADE: a leitura do servidor fica presa atrás de uma trava do teste e é cancelada por `pg_cancel_backend`, achada
// pelo `pg_blocking_pids` a partir da conexão do teste e pelo nome da aplicação do serviço (V72, ERR-298). No CI o banco é DIVIDIDO
// entre as specs: o serviço deste teste lê cópias PRIVADAS da `edge_status` e da `edge_heartbeat` (num esquema só deste arquivo,
// à frente no `search_path` da conexão dele — o `current_schema()` do portão é esse esquema); o resto lê o `public`.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-rota-servidor-sem-leitura-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ESQ = `zz_r3_l1_${process.pid}_${Date.now().toString(36)}`;
const APP = `zz-r3-l1-${process.pid}`;

/** Cada leitura do servidor da loja que o portão fez: o código do erro (o do Postgres) ou "ok". */
type Leitura = { resultado?: string };

async function ate(cond: () => boolean | Promise<boolean>, oQue: string, prazoMs = 30_000) {
  const fim = Date.now() + prazoMs;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error(`o teste esperou demais: ${oQue}`);
    await esperar(15);
  }
}

descrever('Lateral A-L1 — a falha ao ler o servidor da loja nunca abre o salvar da Rota da cozinha pela nuvem', () => {
  let base: Pool;
  let pool: Pool;
  let svc: ProducaoPedidoService;
  const leituras: Leitura[] = [];
  const avisos: string[] = [];
  let simular42P01 = false;
  const criadas: string[] = [];
  const modoAntes = process.env.EDGE_MODE;
  let espiao: jest.SpyInstance;

  beforeAll(async () => {
    process.env.EDGE_MODE = 'false'; // a nuvem: é lá que o portão vale (no servidor da loja ele é sempre falso)
    base = new Pool({ connectionString: URL_PG, max: 4 });
    await base.query(`create schema ${ESQ}`);
    await base.query(`create table ${ESQ}.edge_status (like public.edge_status including all)`);
    // `edge_heartbeat` é só da nuvem (o banco do CI é de loja): só as colunas que o `edgeAtivo` lê.
    await base.query(`create table ${ESQ}.edge_heartbeat (tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`);
    pool = new Pool({ connectionString: URL_PG, max: 3, application_name: APP, options: `-c search_path=${ESQ},public` });
    // Observa (não altera) cada leitura do servidor da loja (`edgeAtivo`): o resultado de verdade do Postgres. O 42P01 é o único
    // simulado — a tabela que não existe não dá para provocar com o `public` atrás no caminho.
    const original = pool.query.bind(pool) as (...a: any[]) => any;
    (pool as any).query = (cfg: any, ...resto: any[]) => {
      const texto = String(typeof cfg === 'string' ? cfg : cfg?.text ?? '');
      if (!/from edge_status\s+where tenant_id/.test(texto)) return original(cfg, ...resto);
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
    svc = new ProducaoPedidoService(
      drizzle(pool, { schema }) as any,
      { registrar: async () => undefined } as any,
      { emit: () => undefined } as any,
    );
    espiao = jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
  });

  afterAll(async () => {
    espiao?.mockRestore();
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    if (pool) await pool.end();
    if (!base) return;
    for (const t of criadas) {
      for (const tab of ['kds_cor_config', 'equipamento', 'unidade'])
        await base.query(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => undefined);
      await base.query('delete from empresa where id = $1', [t]).catch(() => undefined);
    }
    await base.query(apagarEsquemaDeTeste(ESQ)).catch(() => undefined);
    await base.end();
  });

  beforeEach(() => {
    leituras.length = 0;
    avisos.length = 0;
    simular42P01 = false;
  });

  /** Uma empresa com uma loja, a Chapa e o Despacho; `comServidor`: o servidor da loja bateu agora (na cópia privada). */
  async function loja(comServidor: boolean) {
    const t = randomUUID();
    const u = randomUUID();
    const [chapa, desp] = [randomUUID(), randomUUID()];
    await base.query(`insert into empresa (id, nome) values ($1, 'Teste A-L1 rota x servidor')`, [t]);
    criadas.push(t);
    await base.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja')`, [u, t]);
    const eq = (id: string, nome: string, escopo: string) =>
      base.query(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo) values ($1,$2,$3,$4,$5,'kds',$6,true)`, [
        id, t, u, nome, 'tok-' + id, escopo,
      ]);
    await eq(desp, 'Despacho', 'despacho');
    await eq(chapa, 'Chapa', 'producao');
    if (comServidor)
      await base.query(
        `insert into ${ESQ}.edge_status (equipamento_id, tenant_id, unidade_id, versao, estado, recebido_em) values ($1, $2, $3, '1.30.18', 'ok', now())`,
        [randomUUID(), t, u],
      );
    return { t, u, chapa, desp };
  }

  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  const salvar = (x: { t: string; u: string; chapa: string; desp: string }) =>
    svc.salvarRotaDaCozinha(x.t, ATOR as any, x.u, {
      etapas: [
        { nome: 'Chapa', kds: [x.chapa] },
        { nome: 'Saída', kds: [x.desp] },
      ],
      vai: { [x.chapa]: x.desp },
    });
  const resultado = (e: any) =>
    !e
      ? 'salvou'
      : e instanceof ForbiddenException
        ? '403'
        : e instanceof HttpException
          ? `${e.getStatus()}`
          : `outro erro: ${e?.message ?? e}`;
  /** O que ficou gravado da rota da loja: a rota guardada e o "vai para" da Chapa. */
  async function gravado(x: { t: string; u: string; chapa: string }) {
    const r = await base.query(`select rota -> $2::text as r from kds_cor_config where tenant_id = $1 and unidade_id is null`, [x.t, x.u]);
    const p = await base.query(`select proximo_kds_id as p from equipamento where id = $1`, [x.chapa]);
    return { rotaGuardada: r.rows[0]?.r != null, vaiDaChapa: p.rows[0]?.p ?? null };
  }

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
   * `iniciar()` com a leitura do servidor CANCELADA `vezes` vezes (57014 de verdade). A trava fica com o teste até as `vezes`
   * leituras falharem; depois sai e o resto corre livre. Devolve o resultado (ou o erro) e o resultado de cada leitura.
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

  it('controle: com o servidor ligado a nuvem recusa (403); sem servidor, salva', async () => {
    const com = await loja(true);
    const e1 = await salvar(com).then(() => undefined, (e) => e);
    expect({ resultado: resultado(e1), gravado: await gravado(com), leituras: leituras.map((l) => l.resultado) }).toEqual({
      resultado: '403',
      gravado: { rotaGuardada: false, vaiDaChapa: null },
      leituras: ['ok'],
    });
    leituras.length = 0;
    const sem = await loja(false);
    const e2 = await salvar(sem).then(() => undefined, (e) => e);
    // Quem salva recebe a rota relida (`rotaDaCozinha`): uma leitura a mais do servidor, a do "editável" da tela.
    expect({ resultado: resultado(e2), gravado: await gravado(sem), leituras: leituras.map((l) => l.resultado) }).toEqual({
      resultado: 'salvou',
      gravado: { rotaGuardada: true, vaiDaChapa: sem.desp },
      leituras: ['ok', 'ok'],
    });
  });

  it('UMA leitura cancelada (57014) com o servidor ligado → repete a leitura e recusa (403), nada gravado', async () => {
    const x = await loja(true);
    const r = await comALeituraCancelada(1, () => salvar(x));
    // antes: { resultado: 'salvou', gravado: { rotaGuardada: true, vaiDaChapa: <Despacho> }, leituras: ['57014'] } — o `catch`
    // devolvia "sem servidor" e a nuvem gravava a rota da loja que tem servidor
    expect({ resultado: resultado(r.e), gravado: await gravado(x), leituras: r.leituras }).toEqual({
      resultado: '403',
      gravado: { rotaGuardada: false, vaiDaChapa: null },
      leituras: ['57014', 'ok'],
    });
  });

  it('a falha que continua: as duas leituras canceladas → 503 com o motivo, nada gravado, um aviso com o código', async () => {
    const x = await loja(true);
    const r = await comALeituraCancelada(2, () => salvar(x));
    // antes: salvava depois da 1ª falha (e nunca repetia)
    expect({ resultado: resultado(r.e), gravado: await gravado(x), leituras: r.leituras }).toEqual({
      resultado: '503',
      gravado: { rotaGuardada: false, vaiDaChapa: null },
      leituras: ['57014', '57014'],
    });
    expect(String(r.e.message)).toMatch(/servidor da loja/);
    expect(String(r.e.message)).toMatch(/não foi salva/);
    expect(avisos.some((a) => /servidor da loja/.test(a) && /57014/.test(a))).toBe(true);
  });

  it('loja SEM servidor e uma leitura cancelada → repete e salva (a falha de passagem não trava quem não tem servidor)', async () => {
    const x = await loja(false);
    const r = await comALeituraCancelada(1, () => salvar(x));
    // A 3ª leitura é a da rota relida que o salvar devolve.
    expect({ resultado: resultado(r.e), gravado: await gravado(x), leituras: r.leituras }).toEqual({
      resultado: 'salvou',
      gravado: { rotaGuardada: true, vaiDaChapa: x.desp },
      leituras: ['57014', 'ok', 'ok'],
    });
  });

  it('ausência comprovada (42P01) no salvar → "sem servidor" como antes, sem repetir', async () => {
    const x = await loja(false);
    simular42P01 = true;
    const e = await salvar(x).then(() => undefined, (er) => er);
    // A 2ª é a da rota relida que o salvar devolve (também sem a tabela).
    expect({ resultado: resultado(e), gravado: await gravado(x), leituras: leituras.map((l) => l.resultado) }).toEqual({
      resultado: 'salvou',
      gravado: { rotaGuardada: true, vaiDaChapa: x.desp },
      leituras: ['42P01', '42P01'],
    });
  });

  it('a LEITURA da rota (o "editável" da tela) segue como informação: a leitura cancelada não derruba a tela nem repete', async () => {
    const x = await loja(true);
    const r = await comALeituraCancelada(1, () => svc.rotaDaCozinha(x.t, x.u) as Promise<any>);
    expect({ erro: r.e?.message, loja: (r.v as any)?.loja, leituras: r.leituras }).toEqual({ erro: undefined, loja: x.u, leituras: ['57014'] });
    expect(avisos.some((a) => /servidor da loja no KDS/.test(a))).toBe(true);
  });
});
