import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { Food99Service } from './food99.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-46 (auditoria de Integrações R1 refeita, 03/12/2026) — a 99 recebia SUCESSO quando o desvínculo não tinha sido gravado.
// O aviso `shopBindStatus` com `bindStatus: unbind` válido; a gravação da desativação falha uma vez (falha passageira do banco):
// antes a resposta era errno 0 / "ok" e a ligação seguia ATIVA no Regem — e a 99 não reenviava. Agora o efeito é gravado ANTES
// da resposta de sucesso; a falha responde errno≠0 (a resposta de nova tentativa dos avisos da 99) e o reenvio desliga. A prova
// mede o cadastro local, no Postgres real.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('food99-desvinculo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('INT-R1-46 — 99Food: o aviso de desvínculo só recebe sucesso com o desvínculo gravado (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const SEGREDO = 'segredo-de-teste-int-r1-46';

  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function ligacao() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste desvínculo 99')`, [t]);
    empresas.push(t);
    const loja99 = randomUUID();
    const [{ id }] = await q(`insert into integracao (tenant_id, canal, merchant_id, ativo, token) values ($1,'99food',$2,true,'tk') returning id`, [t, loja99]);
    return { id, loja99 };
  }
  const ativa = async (id: string) => (await q(`select ativo, token from integracao where id = $1`, [id]))[0];

  /** O serviço com o banco real; `falhasNaGravacao` = quantas gravações (`update`) caem antes de funcionar. */
  function servico(falhasNaGravacao = 0) {
    let falhas = falhasNaGravacao;
    const banco = new Proxy(db, {
      get(alvo: any, k: string | symbol) {
        if (k === 'update' && falhas > 0) {
          falhas--;
          return () => {
            throw new Error('Connection terminated unexpectedly');
          };
        }
        const v = alvo[k];
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
    const s: any = new Food99Service(banco, {} as any, { emit: () => true } as any);
    s.logger = log;
    jest.spyOn(s, 'appSecretEnv').mockReturnValue(SEGREDO);
    return s;
  }
  const aviso = (loja99: string) => JSON.stringify({ type: 'shopBindStatus', data: { bindStatus: 'unbind', appShopIDList: [loja99] } });
  const assinar = (raw: string) => createHash('md5').update(raw + SEGREDO).digest('hex');

  afterEach(() => jest.restoreAllMocks());

  it('o cenário do auditor: a gravação cai → errno≠0 e a ligação segue ativa (antes: errno 0 / "ok"); o reenvio da 99 desliga', async () => {
    const { id, loja99 } = await ligacao();
    const s = servico(1);
    const raw = aviso(loja99);
    const r1 = await s.processarWebhook(raw, assinar(raw));
    expect(r1.errno).not.toBe(0); // a 99 reenvia
    expect(await ativa(id)).toEqual({ ativo: true, token: 'tk' });
    const r2 = await s.processarWebhook(raw, assinar(raw)); // o reenvio
    expect(r2).toEqual({ errno: 0, errmsg: 'ok' });
    expect(await ativa(id)).toEqual({ ativo: false, token: null });
  });

  it('controle (a gravação funciona): errno 0 e a ligação desligada', async () => {
    const { id, loja99 } = await ligacao();
    const raw = aviso(loja99);
    expect(await servico(0).processarWebhook(raw, assinar(raw))).toEqual({ errno: 0, errmsg: 'ok' });
    expect(await ativa(id)).toEqual({ ativo: false, token: null });
  });

  it('sem assinatura e a 99 não responde à conferência agora: errno≠0 (a 99 reenvia), nada muda', async () => {
    const { id, loja99 } = await ligacao();
    const s = servico(0);
    jest.spyOn(s, 'consultarLojasAutorizadas').mockResolvedValue({ ok: false, lojas: [] });
    const r = await s.processarWebhook(aviso(loja99));
    expect(r.errno).not.toBe(0);
    expect((await ativa(id)).ativo).toBe(true);
  });

  it('os "ignora" definitivos continuam errno 0: aviso sem lista de lojas, e sem assinatura com a 99 dizendo que a loja segue autorizada', async () => {
    const { id, loja99 } = await ligacao();
    const s = servico(0);
    const semLista = JSON.stringify({ type: 'shopBindStatus', data: { bindStatus: 'unbind' } });
    expect(await s.processarWebhook(semLista, assinar(semLista))).toEqual({ errno: 0, errmsg: 'ok' });
    jest.spyOn(s, 'consultarLojasAutorizadas').mockResolvedValue({ ok: true, lojas: [{ appShopId: loja99, nome: null }] });
    expect(await s.processarWebhook(aviso(loja99))).toEqual({ errno: 0, errmsg: 'ok' });
    expect((await ativa(id)).ativo).toBe(true);
  });
});
