import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA DO RECEBIMENTO DO PEDIDO NO FUSO DA LOJA (EST-R1-43, auditoria do Estoque, prompt único) — contra Postgres (TEST_PG_URL).
// O cenário do auditor: pedido concluído às 03h30 UTC de 01/12 (23h30 de 30/11 em Manaus); consultar novembro e dezembro. Visto:
// zero em novembro, um em dezembro, e a tela mostrava 01/12 (o dia de São Paulo). Agora o período filtra pelo dia civil da LOJA
// do pedido e a lista devolve esse dia (`diaRecebida`) para a tela. Rodar também com PGOPTIONS="-c timezone=UTC" (V46).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dia-do-recebimento-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const NOVEMBRO = { inicio: '2026-11-01', fim: '2026-11-30' };
const DEZEMBRO = { inicio: '2026-12-01', fim: '2026-12-31' };
const INSTANTE = '2026-12-01T03:30:00Z'; // Manaus 23h30 de 30/11 · São Paulo 00h30 de 01/12

descrever('o pedido recebido entra no período pelo dia da loja (EST-R1-43)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID(); // duas lojas: Manaus e Rio
  const T1 = randomUUID(); // uma loja só (Manaus): o pedido sem loja
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  let compras: ComprasService;
  let manaus: string;
  let rio: string;
  let quebrada: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    compras = new ComprasService(db, eventos, auditoria);
    await q(`insert into empresa (id, nome) values ($1, 'teste dia do pedido'), ($2, 'teste dia do pedido 1 loja')`, [T, T1]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: rio }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Rio', 'America/Sao_Paulo') returning id`, [T]);
    await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Única de Manaus', 'America/Manaus')`, [T1]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['compra_item', 'compra_lista', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, T1]]).catch(() => undefined);
    await q('delete from empresa where id = any($1::uuid[])', [[T, T1]]).catch(() => undefined);
    await pool.end();
  });

  const recebido = async (tenant: string, loja: string | null, nome: string) =>
    (await q(`insert into compra_lista (tenant_id, unidade_id, nome, status, recebida_em) values ($1, $2, $3, 'recebida', $4) returning id`, [tenant, loja, nome, INSTANTE]))[0].id as string;
  const ids = (l: any[]) => l.map((x) => x.id);
  // Sem o tipo da resposta: o teste roda (e reprova pelo comportamento) também no serviço antigo, que não tinha o `diaRecebida`.
  const listar = (tenant: string, loja: string | null, periodo: { inicio: string; fim: string }): Promise<any[]> =>
    compras.listListas(tenant, loja, periodo) as Promise<any[]>;

  it('Manaus, 03h30 UTC de 01/12 (23h30 de 30/11 lá): em novembro, fora de dezembro, e a tela recebe 30/11', async () => {
    const pedido = await recebido(T, manaus, 'Pedido de Manaus');
    const nov = await listar(T, manaus, NOVEMBRO);
    const dez = await listar(T, manaus, DEZEMBRO);
    expect(ids(nov)).toContain(pedido);
    expect(ids(dez)).not.toContain(pedido);
    expect(nov.find((x: any) => x.id === pedido)?.diaRecebida).toBe('2026-11-30');
  });

  it('o mesmo instante no Rio (00h30 de 01/12): em dezembro, com 01/12; a rede vê cada pedido no dia da loja dele', async () => {
    const pedido = await recebido(T, rio, 'Pedido do Rio');
    expect(ids(await listar(T, rio, NOVEMBRO))).not.toContain(pedido);
    const dez = await listar(T, rio, DEZEMBRO);
    expect(dez.find((x: any) => x.id === pedido)?.diaRecebida).toBe('2026-12-01');
    // A rede (sem loja escolhida): cada pedido pelo fuso da SUA loja.
    const redeNov = await listar(T, null, NOVEMBRO);
    const redeDez = await listar(T, null, DEZEMBRO);
    expect(redeNov.filter((x: any) => x.nome === 'Pedido de Manaus').map((x: any) => x.diaRecebida)).toEqual(['2026-11-30']);
    expect(ids(redeNov)).not.toContain(pedido);
    expect(redeDez.find((x: any) => x.id === pedido)?.diaRecebida).toBe('2026-12-01');
    expect(redeDez.some((x: any) => x.nome === 'Pedido de Manaus')).toBe(false);
  });

  it('o pedido SEM loja numa empresa de uma loja só (Manaus): o fuso dela', async () => {
    const pedido = await recebido(T1, null, 'Pedido sem loja');
    const nov = await listar(T1, null, NOVEMBRO);
    expect(nov.find((x: any) => x.id === pedido)?.diaRecebida).toBe('2026-11-30');
    expect(ids(await listar(T1, null, DEZEMBRO))).not.toContain(pedido);
  });

  it('o pedido que ainda aguarda não tem dia de recebimento e aparece em qualquer período; fuso inválido não derruba a lista', async () => {
    const [{ id: aguarda }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Aguardando') returning id`, [T, manaus]);
    const dez = await listar(T, manaus, DEZEMBRO);
    expect(dez.find((x: any) => x.id === aguarda)?.diaRecebida).toBeNull();
    [{ id: quebrada }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja com fuso quebrado', 'Fuso/Inexistente') returning id`, [T]);
    const pedido = await recebido(T, quebrada, 'Pedido da loja quebrada');
    // Cai na reserva (o da operação, São Paulo: 01/12) em vez de dar erro.
    const lista = await listar(T, null, DEZEMBRO);
    expect(lista.find((x: any) => x.id === pedido)?.diaRecebida).toBe('2026-12-01');
  });
});
