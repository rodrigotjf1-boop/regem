import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { IfoodAvaliacoesPoller } from './ifood-avaliacoes.poller';
import { reservarNoConfigDaIntegracao } from '../config-da-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AVALIAÇÕES DO iFOOD com mais de uma instância da nuvem, contra o Postgres real (auditoria de Integrações, rodada 3):
//  • INT-R2-08: duas instâncias com a mesma marca vencida gravavam as duas a marca e consultavam as duas o iFood no mesmo
//    minuto — a trava (`rodando`) é só do processo e a gravação não conferia a marca lida. Agora a marca é RESERVA por
//    gravação condicional: uma grava, a outra não lê; a marca vale 30 min (quem caiu no meio libera a loja depois).
// Cada instância tem o SEU banco (duas conexões) e um iFood de mentira que conta as consultas. A integração é só desta
// empresa: o CI divide o banco entre as specs (nada de varrer as integrações das outras).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-avaliacoes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIN = 60_000;

/** Uma barreira de `n`: cada um espera os `n` chegarem — força as instâncias a lerem a MESMA marca antes de gravar (V98). */
function barreiraDe(n: number): () => Promise<void> {
  let chegaram = 0;
  let soltar!: () => void;
  const todos = new Promise<void>((r) => (soltar = r));
  return async () => {
    if (++chegaram >= n) soltar();
    await todos;
  };
}

descrever('avaliações do iFood: duas instâncias da nuvem (INT-R2-08, Postgres)', () => {
  let poolA: Pool;
  let poolB: Pool;
  let dbA: any;
  let dbB: any;
  const T = randomUUID();
  let igId = '';
  const avisos: string[] = [];
  const edge = process.env.EDGE_MODE;

  const config = async () => (await poolA.query(`select config from integracao where id = $1`, [igId])).rows[0].config;
  const porConfig = async (c: Record<string, unknown>) => poolA.query(`update integracao set config = $2::jsonb where id = $1`, [igId, JSON.stringify(c)]);

  /** Uma instância: o poller com o seu banco; o iFood lê a integração desta empresa do banco (como o real lê todas). */
  function instancia(pool: Pool, db: any, antesDeSeguir?: () => Promise<void>, ler?: () => Promise<any>) {
    const consultas: number[] = [];
    const ifood: any = {
      integracoesAtivas: async () => {
        const [l] = (await pool.query(`select id, tenant_id, unidade_id, merchant_id, config from integracao where id = $1`, [igId])).rows;
        await antesDeSeguir?.();
        return [{ id: l.id, tenantId: l.tenant_id, unidadeId: l.unidade_id, merchantId: l.merchant_id, clientId: '', clientSecret: '', token: null, config: l.config ?? {} }];
      },
      avaliacoes: async () => {
        consultas.push(Date.now());
        return ler ? ler() : { ok: true, status: 200, itens: [] };
      },
    };
    return { poller: new IfoodAvaliacoesPoller(db, ifood), consultas };
  }

  beforeAll(async () => {
    poolA = new Pool({ connectionString: URL_PG, max: 2 });
    poolB = new Pool({ connectionString: URL_PG, max: 2 });
    dbA = drizzle(poolA, { schema });
    dbB = drizzle(poolB, { schema });
    await poolA.query(`insert into empresa (id, nome) values ($1, 'teste avaliações iFood R2-08')`, [T]);
    const [l] = (
      await poolA.query(
        `insert into integracao (tenant_id, canal, ativo, merchant_id, client_id, client_secret, config)
         values ($1, 'ifood', true, 'm-r208', 'cli', 'seg', '{}'::jsonb) returning id`,
        [T],
      )
    ).rows;
    igId = l.id;
  });
  afterAll(async () => {
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
    if (!poolA) return;
    await poolA.query(`delete from integracao where tenant_id = $1`, [T]).catch(() => {});
    await poolA.query(`delete from empresa where id = $1`, [T]).catch(() => {});
    await poolA.end();
    await poolB.end();
  });
  beforeEach(() => {
    delete process.env.EDGE_MODE; // a rotina é da nuvem
    avisos.length = 0;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
  });
  afterEach(() => jest.restoreAllMocks());

  it('duas instâncias com a MESMA marca vencida: só uma reserva a volta e consulta o iFood (antes, as duas)', async () => {
    const T0 = Date.parse('2026-12-01T12:00:00Z');
    const vencida = new Date(T0 - 31 * MIN).toISOString();
    await porConfig({ atendimentoIfood: { avaliacoes: true }, avaliacoesUltimaVolta: vencida });
    const juntas = barreiraDe(2);
    const a = instancia(poolA, dbA, juntas);
    const b = instancia(poolB, dbB, juntas);
    // As duas leem a marca vencida (a barreira segura até as duas terem lido) e gravam ao mesmo tempo.
    await Promise.all([a.poller.tick(T0), b.poller.tick(T0 + 1000)]);
    expect(a.consultas.length + b.consultas.length).toBe(1);
    // A marca gravada é a de quem consultou; a outra chave do config ficou (V82).
    const c = await config();
    expect(c.avaliacoesUltimaVolta).toBe(new Date(a.consultas.length ? T0 : T0 + 1000).toISOString());
    expect(c.atendimentoIfood).toEqual({ avaliacoes: true });
    expect(avisos).toEqual([]);
  });

  it('a reserva vale 30 min: quem reservou e caiu no meio não trava a loja — aos 10 min ninguém lê, aos 30 min uma lê', async () => {
    const T0 = Date.parse('2026-12-01T13:00:00Z');
    await porConfig({ atendimentoIfood: { avaliacoes: true }, avaliacoesUltimaVolta: new Date(T0 - 40 * MIN).toISOString() });
    // A instância A reserva e "cai" no meio da leitura (o iFood nunca responde a ela).
    const caiu = instancia(poolA, dbA, undefined, () => new Promise(() => undefined));
    void caiu.poller.tick(T0);
    for (let i = 0; i < 50 && (await config()).avaliacoesUltimaVolta !== new Date(T0).toISOString(); i++) await new Promise((r) => setTimeout(r, 20));
    expect((await config()).avaliacoesUltimaVolta).toBe(new Date(T0).toISOString());
    // A B (outro processo) aos 10 min: a marca da A ainda vale — não lê.
    const b = instancia(poolB, dbB);
    await b.poller.tick(T0 + 10 * MIN);
    expect(b.consultas).toHaveLength(0);
    // Aos 30 min a reserva venceu: a B lê (uma vez) e a marca passa a ser dela.
    await b.poller.tick(T0 + 30 * MIN);
    expect(b.consultas).toHaveLength(1);
    expect((await config()).avaliacoesUltimaVolta).toBe(new Date(T0 + 30 * MIN).toISOString());
  });

  it('a reserva condicional: compara o valor lido (ausente = sem a chave ou `null`), mescla só as suas chaves e tira as pedidas', async () => {
    await porConfig({ outro: 1, velho: true, marca: null });
    // `null` no JSON vale ausente.
    expect(await reservarNoConfigDaIntegracao(dbA, igId, { chave: 'marca', esperado: null }, { marca: 'm1' }, { tirar: ['velho'] })).toEqual({ outro: 1, marca: 'm1' });
    // Quem leu "ausente" antes perde: a chave agora vale 'm1'.
    expect(await reservarNoConfigDaIntegracao(dbB, igId, { chave: 'marca', esperado: undefined }, { marca: 'm2' })).toBeNull();
    // Quem leu 'm1' grava; outra chave gravada no meio por outro escritor fica.
    await poolB.query(`update integracao set config = config || '{"daTela": "x"}'::jsonb where id = $1`, [igId]);
    expect(await reservarNoConfigDaIntegracao(dbB, igId, { chave: 'marca', esperado: 'm1' }, { marca: 'm2' })).toEqual({ outro: 1, marca: 'm2', daTela: 'x' });
    // A integração que não existe: `null`.
    expect(await reservarNoConfigDaIntegracao(dbA, randomUUID(), { chave: 'marca', esperado: null }, { marca: 'm3' })).toBeNull();
  });
});
