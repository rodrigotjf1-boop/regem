import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { Food99Service, TETO_DE_DESPACHOS_ADIADOS_99 } from './food99.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-68 (auditoria de Integrações R1 do prompt único, 04/12/2026) — a 99 recebia "ok" para o pedido já CONCLUÍDO que o Regem
// deixava "novo". Com o servidor da loja responsável pelo aceite, o orderNew cujo detalhe já diz 600 (concluído) recebia o
// "adiado" do reflexo, o aviso respondia errno 0 e a conclusão não ficava guardada para depois do aceite — o pedido ficava "novo"
// para sempre. O orderFinish sozinho pedia reenvio (errno 1) até a loja aceitar, e a conclusão se perdia quando a 99 parava de
// reenviar. Agora a conclusão adiada é GUARDADA por pedido antes do "ok" (os dois avisos), e a rotina da nuvem a aplica depois do
// aceite. O serviço de pedidos é de mentira, mas decide pelo BANCO como o real: o pedido "novo" com o servidor da loja ligado →
// "adiado"; sem ele, o aceite e a conclusão acontecem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('food99-conclusao-adiada-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const LOJA = `loja-${randomUUID().slice(0, 8)}`;
const PEDIDO = '5764607801871631234';
const aviso = (tipo: string) => `{"app_id":123,"app_shop_id":"${LOJA}","type":"${tipo}","data":{"order_id":${PEDIDO}}}`;
const ok = { errno: 0, errmsg: 'ok' };

descrever('INT-R1-68 — 99: a conclusão que o servidor da loja ainda vai aceitar fica guardada antes do "ok" (Postgres)', () => {
  let pool: Pool;
  let food99: Food99Service;
  let igId: string;
  const T = randomUUID();
  let servidorDaLoja = true; // o servidor da loja ligado (quem aceita é ele)
  let detalhe: any = null;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const sign = process.env.FOOD99_REQUIRE_SIGN;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    const db: any = drizzle(pool, { schema });
    process.env.FOOD99_REQUIRE_SIGN = 'false';
    const lerPedido = async (id: string) => (await q(`select id, status from pedido_externo where tenant_id = $1 and canal = '99food' and external_id = $2`, [T, id]))[0];
    const delivery: any = {
      ingest: async (tenantId: string, unidadeId: string | null, canal: string, raw: any) => {
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, numero, status, total) values ($1,$2,$3,$4,1,'novo',30) on conflict do nothing`,
          [tenantId, unidadeId, canal, String(raw.order_id)],
        );
      },
      materializarSeNovoExterno: async (_t: string, _c: string, id: string) => {
        const p = await lerPedido(id);
        if (!p) return 'nao-encontrado';
        if (p.status !== 'novo') return 'ignorado';
        if (servidorDaLoja) return 'adiado';
        await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
        return 'aceito';
      },
      refletirStatusExterno: async (_t: string, _c: string, id: string, alvo: string) => {
        const p = await lerPedido(id);
        if (!p) return 'nao-encontrado';
        if (p.status === 'novo' && alvo !== 'cancelado' && servidorDaLoja) return 'adiado';
        if (p.status === 'cancelado' || p.status === 'concluido') return 'ignorado';
        await q(`update pedido_externo set status = $2 where id = $1`, [p.id, alvo]);
        return 'aplicado';
      },
    };
    food99 = new Food99Service(db, delivery, { emit: () => undefined } as any);
    (food99 as any).logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
    (food99 as any).pedido = async () => detalhe;
    await q(`insert into empresa (id, nome) values ($1, 'teste 99 conclusão adiada')`, [T]);
    const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [T]);
    [{ id: igId }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, config) values ($1,$2,'99food',true,$3,'app','segredo','{}') returning id`,
      [T, loja, LOJA],
    );
  });
  afterAll(async () => {
    if (sign === undefined) delete process.env.FOOD99_REQUIRE_SIGN;
    else process.env.FOOD99_REQUIRE_SIGN = sign;
    if (!pool) return;
    for (const t of ['pedido_externo', 'integracao', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    servidorDaLoja = true;
    delete process.env.EDGE_MODE;
    await q(`update integracao set config = config - 'conclusoesAdiadas99' where tenant_id = $1`, [T]);
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    detalhe = { order_id: PEDIDO, status: 600, order_items: [{ mdu_id: 'A1', name: 'Marmita', amount: 1 }], price: {} };
  });
  const status = async () => (await q(`select status from pedido_externo where tenant_id = $1`, [T]))[0]?.status;
  const guardadas = async () => (await q(`select config -> 'conclusoesAdiadas99' as g from integracao where id = $1`, [igId]))[0].g ?? {};
  const ig = async () => (food99 as any).integracaoDoTenant(T);
  const aceitarNaLoja = () => q(`update pedido_externo set status = 'confirmado' where tenant_id = $1 and status = 'novo'`, [T]);

  it('o cenário do auditor: orderNew com o detalhe 600 e o servidor da loja ligado → "ok" SÓ com a conclusão guardada; depois do aceite na loja, a rotina conclui', async () => {
    expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
    expect(await status()).toBe('novo');
    expect(Object.keys(await guardadas())).toEqual([PEDIDO]); // antes: nada guardado — o pedido ficava "novo" para sempre
    // Antes do aceite, a rotina espera.
    expect(await (food99 as any).retomarConclusoesAdiadas(await ig())).toBe(0);
    expect(await status()).toBe('novo');
    await aceitarNaLoja();
    expect(await (food99 as any).retomarConclusoesAdiadas(await ig())).toBe(1);
    expect(await status()).toBe('concluido');
    expect(await guardadas()).toEqual({});
  });

  it('o orderFinish de pedido "novo" com o servidor da loja ligado: "ok" com a conclusão guardada (antes: errno 1 até a loja aceitar); a repetição não duplica', async () => {
    detalhe = { ...detalhe, status: 100 };
    expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
    expect(await food99.processarWebhook(aviso('orderFinish'))).toEqual(ok);
    expect(await food99.processarWebhook(aviso('orderFinish'))).toEqual(ok);
    expect(await guardadas()).toMatchObject({ [PEDIDO]: { avisos: 2 } });
    await aceitarNaLoja();
    expect(await (food99 as any).retomarConclusoesAdiadas(await ig())).toBe(1);
    expect(await status()).toBe('concluido');
  });

  it('controle (loja só na nuvem): o orderNew com o detalhe 600 conclui na hora, sem guardar nada', async () => {
    servidorDaLoja = false;
    expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
    expect(await status()).toBe('concluido');
    expect(await guardadas()).toEqual({});
  });

  it('a conclusão que não cabe no teto não recebe "ok": a 99 reenvia', async () => {
    const cheio = Object.fromEntries(Array.from({ length: TETO_DE_DESPACHOS_ADIADOS_99 }, (_, i) => [`outro-${i}`, { desdeMs: Date.now(), avisos: 1 }]));
    await q(`update integracao set config = jsonb_set(config, '{conclusoesAdiadas99}', $2::jsonb) where id = $1`, [igId, JSON.stringify(cheio)]);
    expect((await food99.processarWebhook(aviso('orderNew'))).errno).not.toBe(0);
    expect((await guardadas())[PEDIDO]).toBeUndefined();
  });

  it('a rotina: o pedido cancelado no meio sai sem concluir; o "novo" que passou de 12 h sai com erro no log', async () => {
    expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
    await q(`update pedido_externo set status = 'cancelado' where tenant_id = $1`, [T]);
    expect(await (food99 as any).retomarConclusoesAdiadas(await ig())).toBe(0);
    expect(await guardadas()).toEqual({});
    expect(await status()).toBe('cancelado');
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
    expect(await (food99 as any).retomarConclusoesAdiadas(await ig(), Date.now() + 13 * 3_600_000)).toBe(0);
    expect(await guardadas()).toEqual({});
    expect(await status()).toBe('novo');
  });
});
