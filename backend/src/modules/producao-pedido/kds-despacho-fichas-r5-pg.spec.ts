import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, RODADA 5 (01/12/2026) — IMP-R4-01 no DESPACHO (Postgres real):
// o KDS de despacho imprime ao despachar ("Pronto") ou ao entregar ("Entregue"). Um gatilho recusou a escrita na fila de
// impressão: a ação devolvia SUCESSO, o cartão ficava pronto/entregue e a fila tinha ZERO fichas; tirado o gatilho, repetir
// dava 409 (a etapa já tinha andado) e a ficha nunca saía. A R4 corrigiu o avanço comum do KDS e a passagem entre estações;
// o despacho ficou de fora. Agora a ficha do pedido inteiro vai NA MESMA TRANSAÇÃO da etapa do despacho: ou o pedido anda com
// a ficha, ou nada muda (503, "toque de novo") e o toque seguinte grava UMA ficha.
// Como servidor da loja (EDGE_MODE): a ficha vai para a fila local (`impressao_job`), como na loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-despacho-fichas-r5-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — a ficha do despacho gravada com a etapa (IMP-R4-01 na rodada 5, Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const eventos: { nome: string; dados: any }[] = [];
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  // Dois despachos: um imprime ao despachar ("Pronto"), o outro ao entregar ("Entregue") — cada KDS imprime numa etapa só.
  const [DESP_P, DESP_E, IMP] = Array.from({ length: 3 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  // O gatilho de teste só desta empresa (o CI divide o banco entre as specs): nome único por execução.
  const GATILHO = `teste_imp5a_${T.replace(/-/g, '').slice(0, 12)}`;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  const kdsDespacho = (id: string, nome: string, etapa: 'pronto' | 'entregue') =>
    q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
       values ($1,$2,$3,$4,$5,'kds',true,'despacho',true,$6,$7)`,
      [id, T, U, nome, 'tok-' + id, etapa, IMP],
    );
  let senhaSeq = 300;
  // Um pedido de delivery com um cartão no despacho (na situação pedida) e um item.
  const pedido = async (despacho: string, status: 'recebido' | 'pronto') => {
    const senha = ++senhaSeq;
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [T, U, senha]))[0]
      .id as string;
    const id = (
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo, numero, pronto_em)
         values ($1,$2,$3,$4,'kds','delivery',$5,$6,'D',$6, case when $5 = 'pronto' then now() end) returning id`,
        [T, U, cmd, despacho, status, senha],
      )
    )[0].id as string;
    await q(`insert into producao_pedido_item (tenant_id, pedido_id, descricao, quantidade) values ($1,$2,'Burger de teste',1)`, [T, id]);
    return { id, cmd };
  };
  const fichas = async (cmd: string) =>
    (await q(`select equipamento_id as imp from impressao_job where tenant_id = $1 and comanda_id = $2 and via = 'producao'`, [T, cmd])).map(
      (x: any) => x.imp,
    );
  const situacao = async (id: string) => (await q(`select status from producao_pedido where id = $1`, [id]))[0].status as string;
  // O cenário do auditor: um gatilho recusa a escrita na fila de impressão (só desta empresa).
  const recusarAFila = async () => {
    await q(`create or replace function ${GATILHO}() returns trigger language plpgsql as $f$
      begin if new.tenant_id = '${T}'::uuid then raise exception 'fila de impressão recusada (teste IMP-R4-01 R5)'; end if; return new; end $f$`);
    await q(`create trigger ${GATILHO} before insert on impressao_job for each row execute function ${GATILHO}()`);
  };
  const liberarAFila = async () => {
    await q(`drop trigger if exists ${GATILHO} on impressao_job`);
    await q(`drop function if exists ${GATILHO}()`);
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    const auditoria = { registrar: async () => undefined } as any;
    svc = new ProducaoPedidoService(db, auditoria, { emit: (nome: string, dados: any) => (eventos.push({ nome, dados }), true) } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds despacho fichas r5')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host) values ($1,$2,$3,'Impressora do despacho',$4,'impressora',true,'10.0.0.9')`, [
      IMP, T, U, 'tok-' + IMP,
    ]);
    await kdsDespacho(DESP_P, 'Despacho (imprime ao despachar)', 'pronto');
    await kdsDespacho(DESP_E, 'Despacho (imprime ao entregar)', 'entregue');
  });

  afterEach(async () => {
    await liberarAFila();
    eventos.length = 0;
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await liberarAFila().catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('IMP-R4-01 (R5): "Pronto" do despacho com a fila recusando — o pedido NÃO fica pronto sem a ficha; o toque de novo grava UMA', async () => {
    const v = await pedido(DESP_P, 'recebido');
    await recusarAFila();
    // Antes: { ok: true, situacao: 'pronto' }, o cartão pronto, ZERO fichas — e o toque repetido (sem o gatilho) recebia 409.
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_P, { comandaId: v.cmd, acao: 'pronto' }, U)).rejects.toMatchObject({
      status: 503,
      message: expect.stringMatching(/ficha da impressora não foi gravada.*toque de novo/i),
    });
    expect(await situacao(v.id)).toBe('recebido'); // nada pela metade
    expect(await fichas(v.cmd)).toEqual([]);
    expect(eventos.filter((e) => e.nome === 'producao.pronto')).toEqual([]); // o pronto do pedido não saiu ao canal
    await liberarAFila();
    // O toque de novo: despacha e grava a ficha (uma).
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_P, { comandaId: v.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({
      ok: true,
      situacao: 'pronto',
      cartoes: 1,
    });
    expect(await situacao(v.id)).toBe('pronto');
    expect(await fichas(v.cmd)).toEqual([IMP]);
    expect(eventos.filter((e) => e.nome === 'producao.pronto')).toHaveLength(1);
    // A tela velha toca de novo: 409, sem ficha nova.
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_P, { comandaId: v.cmd, acao: 'pronto' }, U)).rejects.toMatchObject({ status: 409 });
    expect(await fichas(v.cmd)).toHaveLength(1);
  });

  it('IMP-R4-01 (R5): "Entregue" do despacho com a fila recusando — o pedido NÃO sai sem a ficha; o toque de novo grava UMA', async () => {
    const v = await pedido(DESP_E, 'pronto');
    await recusarAFila();
    // Antes: { ok: true, situacao: 'entregue' }, o cartão entregue, ZERO fichas — e o toque repetido recebia 409.
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_E, { comandaId: v.cmd, acao: 'entregue' }, U)).rejects.toMatchObject({
      status: 503,
      message: expect.stringMatching(/ficha da impressora não foi gravada.*toque de novo/i),
    });
    expect(await situacao(v.id)).toBe('pronto');
    expect(await fichas(v.cmd)).toEqual([]);
    await liberarAFila();
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_E, { comandaId: v.cmd, acao: 'entregue' }, U)).resolves.toMatchObject({
      ok: true,
      situacao: 'entregue',
      cartoes: 1,
    });
    expect(await situacao(v.id)).toBe('entregue');
    expect(await fichas(v.cmd)).toEqual([IMP]);
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_E, { comandaId: v.cmd, acao: 'entregue' }, U)).rejects.toMatchObject({ status: 409 });
    expect(await fichas(v.cmd)).toHaveLength(1);
  });

  it('IMP-R4-01 (R5): o controle — sem falha, cada etapa do despacho grava 1 ficha; o despacho que não imprime na etapa anda sem ficha', async () => {
    const a = await pedido(DESP_P, 'recebido');
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_P, { comandaId: a.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({ ok: true });
    expect(await fichas(a.cmd)).toEqual([IMP]);
    // O DESP_P imprime só ao despachar: o "Entregue" dele anda sem ficha nova (e sem 503).
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_P, { comandaId: a.cmd, acao: 'entregue' }, U)).resolves.toMatchObject({ ok: true, situacao: 'entregue' });
    expect(await fichas(a.cmd)).toEqual([IMP]);
    const b = await pedido(DESP_E, 'recebido');
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_E, { comandaId: b.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({ ok: true });
    expect(await fichas(b.cmd)).toEqual([]); // o DESP_E imprime só ao entregar
    await expect(svc.acaoDespacho(T, ATOR as any, DESP_E, { comandaId: b.cmd, acao: 'entregue' }, U)).resolves.toMatchObject({ ok: true });
    expect(await fichas(b.cmd)).toEqual([IMP]);
  });
});
