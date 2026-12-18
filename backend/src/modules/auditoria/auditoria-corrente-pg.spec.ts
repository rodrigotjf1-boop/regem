import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService, canonico, resumo, CADEIA_DA_NUVEM, PREFIXO_DA_LOJA } from './auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CORRENTE DA AUDITORIA POR QUEM ESCREVE (mig 586, A32 — a auditoria do Regem no padrão da do hub).
//
// Antes, cada lado (a nuvem e o servidor de cada loja) numerava a corrente da empresa pelo maior `seq` que ele via; as linhas
// que a loja sobe se misturavam com as da nuvem (na nuvem, 44 números repetidos em 2 empresas, o 1 aparecendo 21 vezes numa
// delas) e a conferência acusava quebra onde só havia duas correntes; e apagar as últimas linhas não deixava rastro.
// Este teste confere: a corrente da nuvem com a cabeça (o corte do fim aparece), a da loja à parte, as linhas de antes
// conferidas elo a elo pelo resumo do anterior (duas correntes começando no 1 não são quebra; o elo removido no meio é), e
// gravações ao mesmo tempo sem número repetido.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('auditoria-corrente-pg.spec: sem TEST_PG_URL — PULADO');

descrever('auditoria — a corrente de quem escreve, com a cabeça da nuvem (mig 586)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG, max: 12 });
  const modoAntes = process.env.EDGE_MODE;

  afterEach(() => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
  });
  afterAll(async () => {
    await pool.end();
  }, 60_000);

  // Tudo numa transação desfeita no fim: a auditoria não se apaga (mig 023), então nada fica no banco dividido.
  const emTransacao = async (fn: (c: PoolClient, db: any) => Promise<void>) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await fn(c, drizzle(c, { schema }));
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  };
  const novaEmpresa = async (c: PoolClient, nome: string): Promise<string> =>
    (await c.query(`insert into empresa (nome) values ($1) returning id`, [nome])).rows[0].id;
  const linhas = async (c: PoolClient, t: string) =>
    (
      await c.query(
        `select cadeia, seq, prev_hash, hash, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as criado
           from audit_log where tenant_id = $1 and seq is not null order by cadeia nulls first, seq`,
        [t],
      )
    ).rows;

  it('a nuvem grava na corrente "nuvem" com a cabeça; o elo removido no fim e a data mudada aparecem', async () => {
    delete process.env.EDGE_MODE;
    await emTransacao(async (c, db) => {
      const t = await novaEmpresa(c, 'teste auditoria corrente nuvem');
      const svc = new AuditoriaService(db);
      for (let i = 1; i <= 3; i++) await svc.registrarNaTransacao(db, { tenantId: t, tipo: 'teste', acao: `a${i}`, detalhe: { i } });

      const ls = await linhas(c, t);
      expect(ls.map((l) => [l.cadeia, l.seq])).toEqual([
        [CADEIA_DA_NUVEM, 1],
        [CADEIA_DA_NUVEM, 2],
        [CADEIA_DA_NUVEM, 3],
      ]);
      expect(ls[0].prev_hash).toBe('');
      expect(ls[1].prev_hash).toBe(ls[0].hash);
      const cab = (await c.query(`select seq, hash from audit_cadeia_cabeca where tenant_id = $1`, [t])).rows;
      expect(cab).toEqual([{ seq: '3', hash: ls[2].hash }]);
      expect(await svc.verificarCadeia(t)).toEqual({ ok: true, total: 3, quebras: [] });

      // O último elo some (gatilhos desligados só nesta transação): a corrente termina no 2 e a cabeça está no 3.
      await c.query(`set local session_replication_role = replica`);
      await c.query(`delete from audit_log where tenant_id = $1 and seq = 3`, [t]);
      const semOFim = await svc.verificarCadeia(t);
      expect(semOFim.ok).toBe(false);
      expect(semOFim.quebras).toEqual([
        { cadeia: CADEIA_DA_NUVEM, seq: 3, motivo: 'o fim não bate com a cabeça (no 3) — elo removido no fim ou gravado por fora' },
      ]);

      // A data de uma linha muda: o resumo (que leva o instante) não confere mais.
      await c.query(`update audit_log set created_at = created_at - interval '1 hour' where tenant_id = $1 and seq = 1`, [t]);
      const motivos = (await svc.verificarCadeia(t)).quebras.map((q: any) => `${q.seq}:${q.motivo}`);
      expect(motivos).toContain('1:hash não confere — registro adulterado');
    });
  });

  it('a loja grava na corrente dela ("loja-…"), sem cabeça; com a da nuvem na mesma empresa, nada se repete', async () => {
    await emTransacao(async (c, db) => {
      const t = await novaEmpresa(c, 'teste auditoria corrente loja');
      const svc = new AuditoriaService(db);
      process.env.EDGE_MODE = 'true';
      await svc.registrarNaTransacao(db, { tenantId: t, tipo: 'teste', acao: 'loja1' });
      await svc.registrarNaTransacao(db, { tenantId: t, tipo: 'teste', acao: 'loja2' });
      delete process.env.EDGE_MODE;
      await svc.registrarNaTransacao(db, { tenantId: t, tipo: 'teste', acao: 'nuvem1' });
      process.env.EDGE_MODE = 'true';
      await svc.registrarNaTransacao(db, { tenantId: t, tipo: 'teste', acao: 'loja3' });
      delete process.env.EDGE_MODE;

      const ls = await linhas(c, t);
      const daLoja = ls.filter((l) => l.cadeia !== CADEIA_DA_NUVEM);
      expect(new Set(daLoja.map((l) => l.cadeia)).size).toBe(1);
      expect(daLoja[0].cadeia.startsWith(PREFIXO_DA_LOJA)).toBe(true);
      expect(daLoja.map((l) => l.seq)).toEqual([1, 2, 3]);
      expect(ls.filter((l) => l.cadeia === CADEIA_DA_NUVEM).map((l) => l.seq)).toEqual([1]);
      // Só a corrente da nuvem tem cabeça.
      expect((await c.query(`select cadeia, seq from audit_cadeia_cabeca where tenant_id = $1`, [t])).rows).toEqual([
        { cadeia: CADEIA_DA_NUVEM, seq: '1' },
      ]);
      expect(await svc.verificarCadeia(t)).toEqual({ ok: true, total: 4, quebras: [] });
    });
  });

  it('as linhas de antes: duas correntes que começam no 1 e a linha de migration no fim conferem; o elo removido no meio aparece', async () => {
    delete process.env.EDGE_MODE;
    await emTransacao(async (c, db) => {
      const t = await novaEmpresa(c, 'teste auditoria corrente legado');
      const svc = new AuditoriaService(db);
      // Grava uma linha no formato de antes da 586 (sem corrente, sem o instante no resumo), como a 153 e as migrations.
      const antiga = async (seq: number, anterior: string, acao: string): Promise<string> => {
        const hash = resumo(anterior, canonico({ tenantId: t, seq, tipo: 'teste', acao, origem: 'web' }));
        await c.query(
          `insert into audit_log (tenant_id, tipo, acao, origem, seq, prev_hash, hash) values ($1, 'teste', $2, 'web', $3, $4, $5)`,
          [t, acao, seq, anterior, hash],
        );
        return hash;
      };
      // A nuvem (A) e uma instalação da loja (B), cada uma do 1, como estão hoje.
      const a1 = await antiga(1, '', 'nuvem-1');
      await antiga(2, a1, 'nuvem-2');
      const b1 = await antiga(1, '', 'loja-1');
      const b2 = await antiga(2, b1, 'loja-2');
      await antiga(3, b2, 'loja-3');
      // Depois da 586: a nuvem começa a corrente nova; uma migration que ainda grava como antes encadeia no maior número.
      await svc.registrarNaTransacao(db, { tenantId: t, tipo: 'teste', acao: 'nuvem-nova' });
      const maior = (
        await c.query(`select seq, hash from audit_log where tenant_id = $1 and seq is not null order by seq desc limit 1`, [t])
      ).rows[0];
      await antiga(Number(maior.seq) + 1, maior.hash, 'migracao');

      // A conferência de antes (uma corrente só por empresa) acusava o 1 repetido; agora cada elo confere.
      expect(await svc.verificarCadeia(t)).toEqual({ ok: true, total: 7, quebras: [] });

      // O elo do meio da corrente A some: o 2 aponta para um resumo que não existe mais.
      await c.query(`set local session_replication_role = replica`);
      await c.query(`delete from audit_log where tenant_id = $1 and hash = $2`, [t, a1]);
      const quebrada = await svc.verificarCadeia(t);
      expect(quebrada.ok).toBe(false);
      expect(quebrada.quebras).toEqual([{ seq: 2, motivo: 'prev_hash não encadeia — registro removido/reordenado' }]);
    });
  });

  it('gravações ao mesmo tempo na mesma empresa: a cabeça as enfileira, do 1 ao 12, sem número repetido', async () => {
    delete process.env.EDGE_MODE;
    // Esta grava de verdade (transações próprias): a empresa nova fica no banco de teste com as 12 linhas.
    const t = (await pool.query(`insert into empresa (nome) values ('teste auditoria corrente simultanea') returning id`)).rows[0].id;
    const svc = new AuditoriaService(drizzle(pool, { schema }) as any);
    await Promise.all(Array.from({ length: 12 }, (_, i) => svc.registrar({ tenantId: t, tipo: 'teste', acao: `junto${i}` })));
    const seqs = (await pool.query(`select seq from audit_log where tenant_id = $1 order by seq`, [t])).rows.map((r) => r.seq);
    expect(seqs).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(await svc.verificarCadeia(t)).toEqual({ ok: true, total: 12, quebras: [] });
    expect((await pool.query(`select seq from audit_cadeia_cabeca where tenant_id = $1`, [t])).rows).toEqual([{ seq: '12' }]);
  });
});
