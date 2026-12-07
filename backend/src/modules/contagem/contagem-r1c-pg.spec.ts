import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 1 (3º PDF, "Regem_Estoque_R1_c5dbae1", 06/12/2026) — a contagem, contra o Postgres (TEST_PG_URL),
// com os números do auditor:
//  · decisão "Reenvio após exclusão de lista" (a recomendada): a chave de uma lista criada e depois excluída devolvia a lista
//    excluída como "criada" — agora 409 `LISTA_EXCLUIDA`, e nada é recriado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r1c-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('contagem, Estoque R1 (3º PDF): lista, histórico, abertura e lembrete (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** Empresa de UMA loja (fuso de São Paulo) com o Arroz (10 kg na loja) e o Feijão sem saldo. */
  async function empresa(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R1c ${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja A', 'America/Sao_Paulo') returning id`, [t]))[0].id as string;
    const arroz = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Arroz', 'kg') returning id`, [t]))[0].id as string;
    const feijao = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Feijão', 'kg') returning id`, [t]))[0].id as string;
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at)
       values ($1, $2, $3, 'entrada', 10, 'teste', now() - interval '2 hours')`,
      [t, loja, arroz],
    );
    const eventos = { emit: jest.fn() };
    const contagem = new (ContagemService as any)(db, eventos, auditoria) as ContagemService;
    return { t, quem, loja, arroz, feijao, contagem, eventos };
  }
  const erroDe = async (p: Promise<unknown>) => p.then((r) => ({ devolveu: r }), (e: any) => e.response ?? { erro: String(e?.message ?? e) });

  // ── Decisão do dono "Reenvio após exclusão de lista" (a recomendada) ─────────────────────────────────────────────────────────
  const listaDoArroz = (c: { arroz: string }, chave: string, extra: Record<string, unknown> = {}) =>
    ({ nome: 'Arroz semanal', recorrencia: 'semanal', diaSemana: 1, hora: '08:00', itemIds: [c.arroz], chave, ...extra }) as any;

  it('Reenvio após exclusão (o cenário do PDF): a chave da lista criada e depois excluída devolve 409 LISTA_EXCLUIDA e nada é recriado', async () => {
    const c = await empresa('reenvio excluida');
    const chave = `r1c-exc-${c.t.slice(0, 8)}`;
    const criada: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja);
    await c.contagem.removerLista(c.t, criada.id, c.loja);
    // antes: devolvia { ...a lista excluída, repetida: true } — a tela dizia "Lista de contagem criada" e a lista não aparecia
    expect(await erroDe(c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja))).toEqual({
      statusCode: 409,
      code: 'LISTA_EXCLUIDA',
      message: 'Esta lista foi criada e depois excluída. Para usar de novo, crie outra.',
    });
    expect(await q(`select id from contagem_lista where tenant_id = $1 and deleted_at is null`, [c.t])).toEqual([]);
    // Com OUTRO conteúdo também: nada dos dados da lista excluída volta para a gaveta (antes: `LISTA_JA_CRIADA` com a lista).
    expect(await erroDe(c.contagem.createLista(c.t, listaDoArroz(c, chave, { nome: 'Arroz de segunda' }), c.loja))).toMatchObject({
      code: 'LISTA_EXCLUIDA',
    });
    // A chave nova (a tela esqueceu a pendente) cria outra lista.
    const nova: any = await c.contagem.createLista(c.t, listaDoArroz(c, `${chave}-nova`), c.loja);
    expect(nova).toMatchObject({ itens: 1 });
    expect(nova.repetida).toBeUndefined();
    expect((await q(`select id::text as id from contagem_lista where tenant_id = $1 and deleted_at is null`, [c.t])).map((x) => x.id)).toEqual([nova.id]);
  });

  it('Reenvio após exclusão (controle): a lista que segue viva, repetida com a mesma chave, continua devolvendo a gravada', async () => {
    const c = await empresa('reenvio viva');
    const chave = `r1c-viva-${c.t.slice(0, 8)}`;
    const criada: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja);
    expect(await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja)).toMatchObject({ id: criada.id, repetida: true, itens: 1 });
  });
});
