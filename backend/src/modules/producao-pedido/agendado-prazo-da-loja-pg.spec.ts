import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// KDS-R1-15 (auditoria do KDS, rodadas 1 e 2): o começo do preparo do pedido AGENDADO no cartão da cozinha usa o tempo de
// retirada/entrega do cardápio. A leitura escolhia "a config desta loja, senão a da rede, senão... a PRIMEIRA de qualquer
// loja": o prazo de 90 min cadastrado SÓ na filial B adiantava o preparo da filial A (19h20 virava 18h30). A herança é
// loja → empresa (a config sem loja) → padrão (V59); a de outra filial nunca vale.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('agendado-prazo-da-loja-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('KDS-R1-15: o prazo do agendado vem da própria loja, da rede ou do padrão — nunca de outra filial', () => {
  let pool: Pool;
  let svc: ProducaoPedidoService;
  const T = randomUUID();
  const [A, B] = [randomUUID(), randomUUID()];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const PARA = '2026-12-05T23:00:00.000Z'; // 20h em São Paulo

  async function pedidoAgendado(loja: string): Promise<string> {
    const [c] = await q(`insert into comanda (tenant_id, unidade_id, status, total) values ($1,$2,'aberta',10) returning id`, [T, loja]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, itens, total, agendamento, retirada_tipo, comanda_id)
       values ($1,$2,'proprio',$3,'retirada','confirmado','[]'::jsonb,10,$4::timestamptz,'agendado',$5)`,
      [T, loja, `agendado-${randomUUID()}`, PARA, c.id],
    );
    return c.id as string;
  }
  const comeca = async (comanda: string) => (await (svc as any).encomendaDasComandas(T, [comanda])).get(comanda)?.comeca;
  const config = (loja: string | null, retiradaMin: number) =>
    q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, tempo_retirada_min) values ($1,$2,$3,true,$4)`, [T, loja, `tok-${randomUUID()}`, retiradaMin]);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = Object.create(ProducaoPedidoService.prototype);
    (svc as any).db = drizzle(pool, { schema });
    await q(`insert into empresa (id, nome) values ($1,'prazo do agendado')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Filial A'), ($2,$3,'Filial B')`, [A, B, T]);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of ['pedido_externo', 'comanda', 'cardapio_config', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('só a filial B tem prazo: o agendado da A usa o padrão (20 min de retirada), não os 90 min da B', async () => {
    await config(B, 90);
    const daA = await pedidoAgendado(A);
    expect(await comeca(daA)).toBe('2026-12-05T22:40:00.000Z'); // 20h − 20 min
    const daB = await pedidoAgendado(B);
    expect(await comeca(daB)).toBe('2026-12-05T21:30:00.000Z'); // 20h − 90 min (a dela)
  });

  it('com a config da rede, a A usa a da rede; com a dela, a dela', async () => {
    await config(null, 45);
    const daA = await pedidoAgendado(A);
    expect(await comeca(daA)).toBe('2026-12-05T22:15:00.000Z'); // 20h − 45 min (rede)
    await config(A, 18);
    expect(await comeca(daA)).toBe('2026-12-05T22:42:00.000Z'); // 20h − 18 min (a própria loja)
  });
});
