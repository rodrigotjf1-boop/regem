import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { CardapioWebController } from './cardapio-web.controller';
import { CardapioWebService } from './cardapio-web.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 2 (04/12/2026) — salvar o cartão do Cardápio Web (modo chave), contra o Postgres
// (TEST_PG_URL), pelo método da rota (`CardapioWebController.salvarChave`, com a loja do topo) e o serviço de verdade:
//  · INT-R1-64: com o canal ligado à loja A e a sessão na B, salvar sem a loja (a lista de lojas da tela ainda não tinha
//    chegado, ou falhou) gravava a B — a entrada dos pedidos mudava de loja. Agora a ausente mantém a ligada (V16);
//  · INT-R1-61: sem `ambiente`, a ligação de testes (sandbox) segue em sandbox e o cursor fica; só a escolha EXPRESSA de
//    outro ambiente reinicia a configuração.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-web-salvar-chave-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('Cardápio Web — salvar o cartão não muda a loja nem o ambiente sem a escolha expressa (INT-R1-64, INT-R1-61)', () => {
  let pool: Pool;
  let svc: CardapioWebService;
  let ctrl: CardapioWebController;
  const T = randomUUID();
  const T2 = randomUUID();
  let A = '';
  let B = '';
  let deFora = '';
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const usuario = (t: string) => ({ tenantId: t, colaboradorId: randomUUID(), categoria: 'gerente' }) as any;
  const integracao = async (t: string) =>
    (await q(`select unidade_id, token, merchant_id, config from integracao where tenant_id = $1 and canal = 'cardapio_web'`, [t]))[0];
  const CURSOR = '2026-12-04T10:00:00.000Z';

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    const db = drizzle(pool, { schema }) as any;
    await q(`insert into empresa (id, nome) values ($1, 'teste salvar Cardápio Web'), ($2, 'outra empresa')`, [T, T2]);
    [{ id: A }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: B }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: deFora }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja de fora') returning id`, [T2]);
    svc = new CardapioWebService(db, {} as any, { emit: () => undefined } as any);
    (svc as any).logger = { log() {}, warn() {}, error() {}, debug() {} };
    ctrl = new CardapioWebController(svc);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of [T, T2]) {
      await q(`delete from integracao where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from unidade where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  beforeEach(async () => {
    await q(`delete from integracao where tenant_id = $1`, [T]);
    // A ligação de TESTES (sandbox), na loja A, com o cursor da consulta guardado.
    await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, token, merchant_id, config)
       values ($1, $2, 'cardapio_web', true, 'tk-antigo', '59412', $3::jsonb)`,
      [T, A, JSON.stringify({ env: 'sandbox', lastPollAt: CURSOR })],
    );
  });

  it('INT-R1-64: sessão na loja B, salvar sem a loja (a lista da tela não chegou ou falhou) — os pedidos seguem na A', async () => {
    await ctrl.salvarChave(usuario(T), B, { apiKey: '', codigoLoja: '59412' });
    expect((await integracao(T)).unidade_id).toBe(A); // antes: B
    // com a chave nova também
    await ctrl.salvarChave(usuario(T), B, { apiKey: 'tk-novo', codigoLoja: '59412' });
    expect(await integracao(T)).toMatchObject({ unidade_id: A, token: 'tk-novo' });
  });

  it('INT-R1-64: a escolha EXPRESSA muda a loja (conferida na empresa); a de outra empresa e o id torto recusam sem gravar', async () => {
    await ctrl.salvarChave(usuario(T), A, { apiKey: '', codigoLoja: '59412', unidadeId: B });
    expect((await integracao(T)).unidade_id).toBe(B);
    await expect(ctrl.salvarChave(usuario(T), A, { apiKey: '', codigoLoja: '59412', unidadeId: deFora })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.salvarChave(usuario(T), A, { apiKey: '', codigoLoja: '59412', unidadeId: 'nao-e-uuid' })).rejects.toMatchObject({ status: 400 });
    expect((await integracao(T)).unidade_id).toBe(B);
  });

  it('INT-R1-64: ligação NOVA sem a loja — a do topo (como antes)', async () => {
    await q(`delete from integracao where tenant_id = $1`, [T]);
    await ctrl.salvarChave(usuario(T), B, { apiKey: 'tk', codigoLoja: '777', ambiente: 'producao' });
    expect(await integracao(T)).toMatchObject({ unidade_id: B, merchant_id: '777' });
    expect((await integracao(T)).config).toMatchObject({ env: 'producao' });
  });

  it('INT-R1-61: sem `ambiente`, a ligação de testes segue em sandbox e o cursor fica; a escolha expressa de produção reinicia', async () => {
    await ctrl.salvarChave(usuario(T), A, { apiKey: '', codigoLoja: '59412' });
    expect((await integracao(T)).config).toMatchObject({ env: 'sandbox', lastPollAt: CURSOR });
    // o mesmo ambiente dito: preserva
    await ctrl.salvarChave(usuario(T), A, { apiKey: '', codigoLoja: '59412', ambiente: 'sandbox' });
    expect((await integracao(T)).config).toMatchObject({ env: 'sandbox', lastPollAt: CURSOR });
    // a troca expressa: produção, sem o cursor do outro ambiente
    await ctrl.salvarChave(usuario(T), A, { apiKey: '', codigoLoja: '59412', ambiente: 'producao' });
    const c = (await integracao(T)).config;
    expect(c.env).toBe('producao');
    expect(c.lastPollAt).toBeUndefined();
  });
});
