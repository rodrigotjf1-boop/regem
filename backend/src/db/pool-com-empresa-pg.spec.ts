import { randomUUID } from 'node:crypto';
import { Connection, Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PoolComEmpresa, SemEmpresaNoBanco, comEmpresaNoBanco, conferirBarreira } from './pool-com-empresa';
import { comCaminhoPorEmpresa } from './drizzle.module';
import { apagarEsquemaDeTeste } from '../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A separação por empresa dentro do banco (AG0, A18, E1 e E3) contra o Postgres de verdade: como na nuvem, um LOGIN com o
// atalho das regras (o da API) que assume, dentro da transação, um papel SEM login e SEM atalho (o da barreira). Os dois são
// deste teste, com uma tabela com a regra da mig 615 num esquema próprio (nada das tabelas do Regem), e o `PoolComEmpresa` com
// UMA conexão — assim a prova de que a empresa e o papel não passam para a próxima entrega usa a mesma conexão física.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pool-com-empresa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const A = randomUUID();
const B = randomUUID();
const SUFIXO = randomUUID().replace(/-/g, '').slice(0, 12);
const PAPEL = `regem_rls_teste_${SUFIXO}`;
const LOGIN = `regem_api_teste_${SUFIXO}`;
const ESQUEMA = `teste_rls_${SUFIXO}`;
const SENHA = `s${SUFIXO}`; // só deste teste; os dois papéis somem no fim
const T = `${ESQUEMA}.lancamento`;

descrever('a separação por empresa dentro do banco (A18, E1 a E3)', () => {
  const admin = new Pool({ connectionString: URL_PG });
  let poolRls: PoolComEmpresa;
  const db = () => drizzle(poolRls) as any;
  const soma = (d: any) => d.execute(sql.raw(`select coalesce(sum(valor), 0)::int as s, count(*)::int as n from ${T}`));

  beforeAll(async () => {
    await admin.query(`create role ${PAPEL} nologin`);
    await admin.query(`create role ${LOGIN} login password '${SENHA}' bypassrls`);
    await admin.query(`grant ${PAPEL} to ${LOGIN} with inherit false`);
    await admin.query(`create schema ${ESQUEMA}`);
    await admin.query(`create table ${T} (id serial primary key, tenant_id uuid not null, valor int not null)`);
    await admin.query(`alter table ${T} enable row level security`);
    // A expressão da mig 615: com `nullif`, a conexão sem a empresa vê NADA. A da 191 (`current_setting(...)::uuid`, sem
    // `nullif`) dá erro 22P02 com o valor vazio que o `set_config` local deixa depois do commit — também fecha, mas por erro.
    await admin.query(
      `create policy tenant_isolation on ${T} to ${PAPEL}
         using (tenant_id = nullif(current_setting('app.tenant', true), '')::uuid)
         with check (tenant_id = nullif(current_setting('app.tenant', true), '')::uuid)`,
    );
    await admin.query(`grant usage on schema ${ESQUEMA} to ${PAPEL}, ${LOGIN}`);
    await admin.query(`grant select, insert, update, delete on ${T} to ${PAPEL}, ${LOGIN}`);
    await admin.query(`grant usage, select on sequence ${ESQUEMA}.lancamento_id_seq to ${PAPEL}`);
    await admin.query(`insert into ${T} (tenant_id, valor) values ($1, 10), ($1, 20), ($2, 700)`, [A, B]);
    const u = new URL(URL_PG!);
    u.username = LOGIN;
    u.password = SENHA;
    poolRls = new PoolComEmpresa({ connectionString: u.toString(), max: 1 }, PAPEL);
  });

  afterAll(async () => {
    await poolRls?.end();
    await admin.query(apagarEsquemaDeTeste(ESQUEMA));
    await admin.query(`drop role if exists ${LOGIN}`);
    await admin.query(`drop role if exists ${PAPEL}`);
    await admin.end();
  });

  it('sem a empresa no contexto, recusa antes de pegar a conexão — na consulta solta e na transação — e não prende conexão', async () => {
    await expect(poolRls.query('select 1')).rejects.toBeInstanceOf(SemEmpresaNoBanco);
    await expect(db().transaction(async (tx: any) => tx.execute(sql`select 1`))).rejects.toBeInstanceOf(SemEmpresaNoBanco);
    expect(() => comEmpresaNoBanco('nao-e-uuid', () => 1)).toThrow('empresa inválida');
    expect(() => new PoolComEmpresa({ connectionString: URL_PG }, `x'; reset role; --`)).toThrow('papel inválido');
    // com uma conexão só: se alguma tivesse ficado presa, esta esperaria para sempre
    expect((await comEmpresaNoBanco(A, () => soma(db()))).rows[0]).toEqual({ s: 30, n: 2 });
    expect(poolRls.waitingCount).toBe(0);
  });

  it('a consulta solta só vê e só grava a empresa do contexto', async () => {
    expect((await comEmpresaNoBanco(B, () => soma(db()))).rows[0]).toEqual({ s: 700, n: 1 });
    await comEmpresaNoBanco(A, () => db().execute(sql.raw(`insert into ${T} (tenant_id, valor) values ('${A}', 5)`)));
    // gravar na outra empresa: a política recusa (42501)
    await expect(comEmpresaNoBanco(A, () => db().execute(sql.raw(`insert into ${T} (tenant_id, valor) values ('${B}', 1)`)))).rejects.toMatchObject({
      code: '42501',
    });
    // mudar ou apagar a linha da outra empresa: a linha não aparece
    expect((await comEmpresaNoBanco(A, () => db().execute(sql.raw(`update ${T} set valor = 0 where tenant_id = '${B}'`)))).rowCount).toBe(0);
    expect((await comEmpresaNoBanco(A, () => db().execute(sql.raw(`delete from ${T} where tenant_id = '${B}'`)))).rowCount).toBe(0);
    const { rows } = await admin.query(`select tenant_id::text as e, sum(valor)::int as s from ${T} group by 1`);
    expect(Object.fromEntries(rows.map((r: any) => [r.e, r.s]))).toEqual({ [A]: 35, [B]: 700 });
  });

  it('a transação do Drizzle leva a empresa desde o begin, e a transação de dentro (savepoint) também', async () => {
    const r = await comEmpresaNoBanco(B, () =>
      db().transaction(async (tx: any) => {
        const dentro = await tx.execute(sql`select current_setting('app.tenant', true) as e, current_user::text as papel`);
        const aninhada = await tx.transaction(async (t2: any) => t2.execute(sql.raw(`select count(*)::int as n from ${T}`)));
        return { e: dentro.rows[0].e, papel: dentro.rows[0].papel, n: aninhada.rows[0].n };
      }),
    );
    expect(r).toEqual({ e: B, papel: PAPEL, n: 1 });
  });

  it('a transação que falha volta inteira e a conexão volta ao pool', async () => {
    await expect(
      comEmpresaNoBanco(A, () =>
        db().transaction(async (tx: any) => {
          await tx.execute(sql.raw(`insert into ${T} (tenant_id, valor) values ('${A}', 1000)`));
          throw new Error('desistiu');
        }),
      ),
    ).rejects.toThrow('desistiu');
    // a consulta solta que falha também devolve a conexão
    await expect(comEmpresaNoBanco(A, () => db().execute(sql.raw(`select 1/0`)))).rejects.toMatchObject({ code: '22012' });
    expect((await comEmpresaNoBanco(A, () => soma(db()))).rows[0]).toEqual({ s: 35, n: 3 });
  });

  it('a conexão volta ao pool sem a empresa: a próxima entrega não herda a anterior', async () => {
    await comEmpresaNoBanco(A, () => soma(db()));
    // a mesma conexão (o pool tem uma), pega por fora da troca: a empresa acabou com o commit
    const cru = await (Pool.prototype.connect as any).call(poolRls);
    try {
      const { rows } = await cru.query(`select current_setting('app.tenant', true) as e, current_user::text as papel`);
      expect([null, '']).toContain(rows[0].e);
      expect(rows[0].papel).toBe(LOGIN); // e o papel da barreira também: a conexão volta a ser a do login
      await cru.query(`set role ${PAPEL}`);
      expect((await cru.query(`select count(*)::int as n from ${T}`)).rows[0].n).toBe(0); // sem a empresa, a regra não deixa ver nada
      await cru.query('reset role');
    } finally {
      cru.release();
    }
    // e a transação seguinte, de outra empresa, vê só a dela
    const n = await comEmpresaNoBanco(B, () => db().transaction(async (tx: any) => (await soma(tx)).rows[0].n));
    expect(n).toBe(1);
  });

  it('o proxy do módulo: com a empresa no contexto, o db do papel sem bypass; sem ela, o de sempre', async () => {
    const d = comCaminhoPorEmpresa(drizzle(admin) as any, db());
    expect((await soma(d)).rows[0].n).toBe(4); // o de sempre (o dono da tabela) vê as 4 linhas
    expect((await comEmpresaNoBanco(B, () => soma(d))).rows[0]).toEqual({ s: 700, n: 1 });
    expect((await comEmpresaNoBanco(A, () => d.transaction(async (tx: any) => (await soma(tx)).rows[0]))).n).toBe(3);
  });

  /** A promessa ou um erro com o motivo depois de `ms` — o pool de uma conexão que travou não segura o teste até o fim. */
  const semTravar = async <R>(p: Promise<R>, ms = 5_000): Promise<R> => {
    let relogio: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<never>((_, falha) => {
          relogio = setTimeout(() => falha(new Error(`o pool travou: a conexão não voltou em ${ms} ms`)), ms);
        }),
      ]);
    } finally {
      clearTimeout(relogio);
    }
  };

  it('o begin da transação que FALHA devolve a conexão (o Drizzle não a devolve nesse caso): o pool de uma conexão segue', async () => {
    for (let i = 0; i < 3; i++) {
      // o nível de isolamento entra cru no `begin`: um inválido faz o próprio begin falhar
      await expect(
        comEmpresaNoBanco(A, () => db().transaction(async (tx: any) => tx.execute(sql`select 1`), { isolationLevel: 'nao existe' } as any)),
      ).rejects.toMatchObject({ code: '42601' });
    }
    // com UMA conexão: se alguma das três tivesse ficado emprestada, esta esperaria para sempre
    expect((await semTravar<any>(comEmpresaNoBanco(A, () => soma(db())))).rows[0].n).toBe(3);
    expect(poolRls.waitingCount).toBe(0);
  });

  it('a marca da empresa sai na devolução: o begin cru de quem pega a mesma conexão depois não leva a empresa anterior', async () => {
    await comEmpresaNoBanco(A, () => db().transaction(async (tx: any) => tx.execute(sql`select 1`)));
    const cru = await (Pool.prototype.connect as any).call(poolRls);
    try {
      await cru.query('begin'); // a conexão já passou pela troca do `begin`: com a marca velha, ele levaria a empresa A
      const { rows } = await cru.query(`select current_setting('app.tenant', true) as e`);
      expect([null, '']).toContain(rows[0].e);
      await cru.query('rollback');
    } finally {
      cru.release();
    }
  });

  it('a forma com callback do connect: recusa sem a empresa; com ela, a conexão leva a empresa e o done devolve uma vez só', async () => {
    const pegar = () =>
      new Promise<{ err: any; client: any; done: (e?: any) => void }>((fim) => poolRls.connect((err, client, done) => fim({ err, client, done })));
    const sem = await pegar();
    expect(sem.err).toBeInstanceOf(SemEmpresaNoBanco);
    expect(sem.client).toBeUndefined();
    const com = await semTravar(comEmpresaNoBanco(B, pegar));
    try {
      await com.client.query('begin');
      const { rows } = await com.client.query(`select current_setting('app.tenant', true) as e, count(*)::int as n from ${T}`);
      expect(rows[0]).toEqual({ e: B, n: 1 });
      await com.client.query('rollback');
    } finally {
      com.done();
    }
    expect(() => com.client.release()).not.toThrow(); // a segunda devolução da mesma entrega não faz nada
    expect((await semTravar<any>(comEmpresaNoBanco(A, () => soma(db())))).rows[0].n).toBe(3);
  });

  it('empresas diferentes ao mesmo tempo, com uma conexão e com várias: cada consulta e cada transação vê só a sua', async () => {
    const { rows: contagem } = await admin.query(`select tenant_id::text as e, count(*)::int as n from ${T} group by 1`);
    const esperado: Record<string, number> = Object.fromEntries(contagem.map((r: any) => [r.e, r.n]));
    const u = new URL(URL_PG!);
    u.username = LOGIN;
    u.password = SENHA;
    const varias = new PoolComEmpresa({ connectionString: u.toString(), max: 3 }, PAPEL);
    try {
      for (const p of [poolRls, varias]) {
        const d = drizzle(p) as any;
        const rodadas = Array.from({ length: 12 }, (_, i) => {
          const e = i % 2 ? A : B;
          return comEmpresaNoBanco(e, async () => {
            const solta = (await soma(d)).rows[0].n;
            const naTransacao = await d.transaction(async (tx: any) => {
              await new Promise((r) => setTimeout(r, i % 3)); // as transações se intercalam
              return (await soma(tx)).rows[0].n;
            });
            return { e, solta, naTransacao };
          });
        });
        for (const r of await semTravar(Promise.all(rodadas), 20_000)) {
          expect([r.e, r.solta, r.naTransacao]).toEqual([r.e, esperado[r.e], esperado[r.e]]);
        }
      }
    } finally {
      await varias.end();
    }
  });

  // ── E2: a consulta solta numa ida só ──────────────────────────────────────────────────────────────────────────────

  /** As idas ao banco de `fn`, contadas no protocolo: cada `Sync` (o fim de um lote do protocolo estendido) e cada
   * consulta simples é uma. Na E1 a consulta solta eram três (begin, a consulta, commit). */
  const idasDe = async <R>(fn: () => Promise<R>): Promise<{ r: R; idas: number }> => {
    const sync = jest.spyOn(Connection.prototype as any, 'sync');
    const simples = jest.spyOn(Connection.prototype as any, 'query');
    try {
      const r = await fn();
      return { r, idas: sync.mock.calls.length + simples.mock.calls.length };
    } finally {
      sync.mockRestore();
      simples.mockRestore();
    }
  };
  const contarDe = async (e: string) => (await admin.query(`select count(*)::int as n from ${T} where tenant_id = $1`, [e])).rows[0].n as number;
  const conexaoSemEmpresa = async () => {
    const cru = await semTravar<any>((Pool.prototype.connect as any).call(poolRls));
    try {
      const { rows } = await cru.query(`select current_setting('app.tenant', true) as e, current_user::text as papel`);
      expect([null, '']).toContain(rows[0].e);
      expect(rows[0].papel).toBe(LOGIN);
    } finally {
      cru.release();
    }
  };

  it('a consulta solta vai numa ida só, com a empresa valendo nela e acabando com ela (E2)', async () => {
    const nA = await contarDe(A);
    const solta = await idasDe<any>(() =>
      comEmpresaNoBanco(A, () => poolRls.query(`select current_setting('app.tenant', true) as e, current_user::text as papel, count(*)::int as n from ${T}`)),
    );
    expect(solta.idas).toBe(1);
    expect(solta.r.rows[0]).toEqual({ e: A, papel: PAPEL, n: nA });
    // a do Drizzle com parâmetro, também numa ida
    const drz = await idasDe(() => comEmpresaNoBanco(B, () => db().execute(sql`select count(*)::int as n from ${sql.raw(T)} where valor > ${0}`)));
    expect(drz.idas).toBe(1);
    expect((drz.r as any).rows[0].n).toBe(await contarDe(B));
    await conexaoSemEmpresa();
  });

  it('a que não cabe numa ida vai pela transação curta da E1: dois comandos, nome preparado e o begin cru', async () => {
    const multi = await idasDe(() => comEmpresaNoBanco(A, () => poolRls.query(`select 1 as um; select count(*)::int as n from ${T}`)));
    expect(multi.idas).toBe(3);
    expect((multi.r as any)[1].rows[0].n).toBe(await contarDe(A));
    const nomeada = await idasDe<any>(() =>
      comEmpresaNoBanco(B, () => poolRls.query({ name: `soma_${SUFIXO}`, text: `select count(*)::int as n from ${T} where valor > $1`, values: [0] })),
    );
    expect(nomeada.idas).toBe(3);
    expect(nomeada.r.rows[0].n).toBe(await contarDe(B));
    // o begin cru não deixa a conexão devolvida no meio de uma transação
    await comEmpresaNoBanco(A, () => poolRls.query('begin'));
    const { rows } = await admin.query(`select state from pg_stat_activity where usename = $1`, [LOGIN]);
    expect(rows.map((r: any) => r.state)).not.toContain('idle in transaction');
    await conexaoSemEmpresa();
  });

  it('a consulta numa ida que falha (no banco ou ao montar os valores) devolve a conexão sem a empresa, e o pool segue', async () => {
    await expect(comEmpresaNoBanco(A, () => poolRls.query({ text: `select 1 / $1::int`, values: [0] }))).rejects.toMatchObject({ code: '22012' });
    await conexaoSemEmpresa(); // a mesma conexão (o erro do banco não a descarta), sem a empresa do lote que falhou
    const valorRuim = {
      toPostgres: () => {
        throw new Error('valor ruim');
      },
    };
    await expect(comEmpresaNoBanco(A, () => poolRls.query({ text: `select $1::text as t`, values: [valorRuim] }))).rejects.toThrow('valor ruim');
    // com UMA conexão: se a que falhou ao montar os valores tivesse ficado emprestada, esta esperaria para sempre
    for (let i = 0; i < 3; i++) expect((await semTravar<any>(comEmpresaNoBanco(B, () => soma(db())))).rows[0].n).toBe(await contarDe(B));
    expect(poolRls.waitingCount).toBe(0);
    await conexaoSemEmpresa();
  });

  it('o papel que não pode ser assumido recusa a consulta e a transação (nunca segue sem a barreira), e a conferência diz o que falta', async () => {
    const u = new URL(URL_PG!);
    u.username = LOGIN;
    u.password = SENHA;
    const alheio = `regem_rls_alheio_${SUFIXO}`;
    await admin.query(`create role ${alheio} nologin`);
    const daApi = new Pool({ connectionString: u.toString(), max: 1 });
    const semPapel = new PoolComEmpresa({ connectionString: u.toString(), max: 1 }, alheio);
    const semExistir = new PoolComEmpresa({ connectionString: u.toString(), max: 1 }, `nao_existe_${SUFIXO}`);
    try {
      for (const p of [semPapel, semExistir]) {
        await expect(comEmpresaNoBanco(A, () => p.query(`select count(*)::int as n from ${T}`))).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|22023|42704)$/) });
        await expect(comEmpresaNoBanco(A, () => (drizzle(p) as any).transaction(async (tx: any) => soma(tx)))).rejects.toMatchObject({
          code: expect.stringMatching(/^(42501|22023|42704)$/),
        });
      }
      expect(await conferirBarreira(daApi, `nao_existe_${SUFIXO}`, ESQUEMA)).toEqual({ existe: false, pode: false, semRegra: ['lancamento'] });
      expect(await conferirBarreira(daApi, alheio, ESQUEMA)).toEqual({ existe: true, pode: false, semRegra: ['lancamento'] });
      expect(await conferirBarreira(daApi, PAPEL, ESQUEMA)).toEqual({ existe: true, pode: true, semRegra: [] });
    } finally {
      await Promise.all([daApi.end(), semPapel.end(), semExistir.end()]);
      await admin.query(`drop role ${alheio}`);
    }
  });

  it('o modo em lista, os conversores de tipo e o objeto de quem chama seguem como na consulta comum', async () => {
    const cfg = {
      text: `select $1::int as a, 2 as b`,
      values: [7],
      rowMode: 'array',
      types: { getTypeParser: () => (v: string) => `x${v}` },
    };
    const r: any = await comEmpresaNoBanco(A, () => poolRls.query(cfg as any));
    expect(r.rows).toEqual([['x7', 'x2']]);
    expect(r.fields.map((f: any) => f.name)).toEqual(['a', 'b']);
    expect(r.rowCount).toBe(1);
    expect(Object.keys(cfg)).toEqual(['text', 'values', 'rowMode', 'types']); // a Query do pg não escreveu no objeto dele
    // a gravação numa ida: o rowCount e o returning da consulta, nunca os do `set_config`
    const g: any = await comEmpresaNoBanco(B, () => poolRls.query({ text: `update ${T} set valor = valor where tenant_id = $1 returning id`, values: [B] }));
    expect(g.command).toBe('UPDATE');
    expect(g.rowCount).toBe(await contarDe(B));
  });
});
