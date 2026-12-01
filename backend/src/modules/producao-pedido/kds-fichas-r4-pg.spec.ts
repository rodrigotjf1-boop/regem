import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import * as destino from '../../common/impressao-destino';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, RODADA 4 (30/11/2026) — as fichas que o AVANÇO do KDS grava (Postgres real):
//  • IMP-R4-01: setor com duas telas, cada uma com a sua impressora; o "Pronto" gravava a 1ª ficha, a gravação da 2ª falhava
//    (só no log) e o avanço respondia "pronto" — o toque repetido recebia 409 ("O cartão já mudou de etapa") e a ficha que
//    faltava nunca saía. Agora as fichas vão NA MESMA TRANSAÇÃO do avanço: ou o cartão avança com todas, ou não avança (503,
//    "toque de novo") e o toque seguinte grava as duas — uma vez cada.
// Como servidor da loja (EDGE_MODE): a ficha vai para a fila local (`impressao_job`), como na loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-fichas-r4-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — as fichas do avanço gravadas com o avanço (IMP-R4-01, Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const SETOR = randomUUID();
  const [K1, K2, CHAPA, MONT] = Array.from({ length: 4 }, () => randomUUID());
  const [IMP1, IMP2] = Array.from({ length: 2 }, () => randomUUID());
  const ATOR = randomUUID();
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  const impressora = (id: string, nome: string) =>
    q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host) values ($1,$2,$3,$4,$5,'impressora',true,'10.0.0.9')`, [
      id, T, U, nome, 'tok-' + id,
    ]);
  const kds = (id: string, nome: string, imp: string | null, setor: string | null) =>
    q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, setor_id, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
       values ($1,$2,$3,$4,$5,'kds',true,'producao',$6,$7,'pronto',$8)`,
      [id, T, U, nome, 'tok-' + id, setor, !!imp, imp],
    );
  // Um cartão em preparo (com a venda fechada do balcão e um item).
  const cartao = async (o: { setor?: string | null; destino?: string | null } = {}) => {
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',77,'B') returning id`, [T, U]))[0].id;
    const id = (
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, comanda_id, setor_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo, numero)
         values ($1,$2,$3,$4,$5,'kds','balcao','preparo',77,'B',12) returning id`,
        [T, U, cmd, o.setor ?? null, o.destino ?? null],
      )
    )[0].id as string;
    await q(`insert into producao_pedido_item (tenant_id, pedido_id, descricao, quantidade) values ($1,$2,'Burger de teste',1)`, [T, id]);
    return { id, cmd };
  };
  const fichas = async (cartaoId: string) =>
    (await q(`select equipamento_id as imp from impressao_job where pedido_id = $1 and via = 'producao' order by equipamento_id`, [cartaoId])).map(
      (x: any) => x.imp,
    );
  const situacao = async (id: string) => (await q(`select status, destino_equipamento_id as destino from producao_pedido where id = $1`, [id]))[0];

  // A gravação da N-ésima ficha falha DE VERDADE no banco (insert sem conteúdo → 23502), uma vez só: a "falha transitória"
  // do auditor. As outras passam pela função real.
  const falharAGravacao = (qual: number) => {
    const real = destino.gravarOuEncaminharImpressao;
    let n = 0;
    return jest.spyOn(destino, 'gravarOuEncaminharImpressao').mockImplementation(async (dbx: any, job: any) => {
      n += 1;
      if (n === qual) return real(dbx, { ...job, conteudo: null as any });
      return real(dbx, job);
    });
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    const auditoria = { registrar: async () => undefined } as any;
    svc = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds fichas r4')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [SETOR, T, U]);
    await impressora(IMP1, 'Impressora da chapa');
    await impressora(IMP2, 'Impressora da montagem');
    // O setor com DUAS telas, cada uma com a sua impressora, as duas imprimindo no "Pronto".
    await kds(K1, 'Tela 1', IMP1, SETOR);
    await kds(K2, 'Tela 2', IMP2, SETOR);
    // Estações: a Chapa imprime no pronto dela e passa à Montagem.
    await kds(CHAPA, 'Chapa', IMP1, null);
    await kds(MONT, 'Montagem', null, null);
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [CHAPA, MONT]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('IMP-R4-01: a gravação da 2ª ficha falha — o cartão NÃO fica pronto com uma ficha só; o toque de novo grava as duas', async () => {
    const c = await cartao({ setor: SETOR });
    const espia = falharAGravacao(2);
    // Antes: { ok: true, status: 'pronto' } com 1 trabalho; o toque repetido → 409 e a 2ª ficha nunca saía.
    await expect(svc.avancar(T, ATOR, c.id, undefined, K1, 'preparo')).rejects.toMatchObject({
      status: 503,
      message: expect.stringMatching(/ficha da impressora não foi gravada.*não avançou.*toque de novo/i),
    });
    expect(espia).toHaveBeenCalledTimes(2);
    expect(await situacao(c.id)).toMatchObject({ status: 'preparo' }); // nada pela metade
    expect(await fichas(c.id)).toEqual([]); // a 1ª ficha não ficou sozinha
    // O toque de novo (a mesma etapa vista): avança e grava as DUAS — uma por impressora.
    await expect(svc.avancar(T, ATOR, c.id, undefined, K1, 'preparo')).resolves.toEqual({ ok: true, status: 'pronto' });
    expect(await situacao(c.id)).toMatchObject({ status: 'pronto' });
    expect(await fichas(c.id)).toEqual([IMP1, IMP2].sort());
    // E o terceiro toque (tela velha) não duplica nada.
    await expect(svc.avancar(T, ATOR, c.id, undefined, K1, 'preparo')).rejects.toMatchObject({ status: 409 });
    expect(await fichas(c.id)).toHaveLength(2);
  });

  it('IMP-R4-01: sem falha, um toque grava as duas fichas com o avanço (e a resposta é a de sempre)', async () => {
    const c = await cartao({ setor: SETOR });
    await expect(svc.avancar(T, ATOR, c.id, undefined, K1, 'preparo')).resolves.toEqual({ ok: true, status: 'pronto' });
    expect(await fichas(c.id)).toEqual([IMP1, IMP2].sort());
  });

  it('IMP-R4-01: a estação que passa o cartão adiante — a ficha do pronto dela falha: o cartão não passa; o toque de novo passa com a ficha', async () => {
    const c = await cartao({ destino: CHAPA });
    falharAGravacao(1);
    // Antes: passava à Montagem sem a ficha da Chapa, e o toque repetido recebia 409.
    await expect(svc.avancar(T, ATOR, c.id, undefined, CHAPA, 'preparo')).rejects.toMatchObject({ status: 503 });
    expect(await situacao(c.id)).toEqual({ status: 'preparo', destino: CHAPA });
    expect(await fichas(c.id)).toEqual([]);
    jest.restoreAllMocks();
    await expect(svc.avancar(T, ATOR, c.id, undefined, CHAPA, 'preparo')).resolves.toEqual({ ok: true, status: 'recebido', passouPara: MONT });
    expect(await situacao(c.id)).toEqual({ status: 'recebido', destino: MONT });
    expect(await fichas(c.id)).toEqual([IMP1]);
  });

  it('IMP-R4-01: a etapa sem impressão segue igual (nenhuma ficha, avança)', async () => {
    const c = await cartao({ setor: SETOR });
    await expect(svc.avancar(T, ATOR, c.id, undefined, K1, 'preparo')).resolves.toEqual({ ok: true, status: 'pronto' });
    await q(`delete from impressao_job where pedido_id = $1`, [c.id]);
    // pronto → entregue: nenhuma tela imprime nessa etapa
    await expect(svc.avancar(T, ATOR, c.id, undefined, K1, 'pronto')).resolves.toEqual({ ok: true, status: 'entregue' });
    expect(await fichas(c.id)).toEqual([]);
  });
});
