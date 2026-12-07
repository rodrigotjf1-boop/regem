import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SAIRAM_JUNTOS_MIN, estaNaVez, pedidosForaDaVez } from './vez-do-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VEZ DO CLIENTE NA ENTREGA (pedido do dono, 07/12/2026: "o cliente não deve ficar ciente de paradas… ideal é só conseguir
// acompanhar o entregador quando ele estiver indo na direção do pedido do cliente") — a regra de `vez-do-cliente.ts` contra o
// Postgres real. Só lê `pedido_externo` (existe na loja e na nuvem): o registro e os avisos, que moram na nuvem (mig 568), estão
// no `avisos-status-oficial-pg.spec` (ERR-451); a página do rastreio, no `rastreio-ponto-da-loja-pg.spec`.
//   • na mesma saída do app: a vez é da parada de número menor ainda na rua;
//   • fora dela (painel, QR): o pedido do mesmo entregador despachado antes, só se saiu até SAIRAM_JUNTOS_MIN minutos antes;
//   • outro entregador, outra empresa, sem entregador, pedido fora da rua ou o de antes já entregue/cancelado: não segura.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vez-do-cliente-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a vez do cliente na entrega (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const empresas: string[] = [];

  afterAll(async () => {
    if (empresas.length) {
      await q('delete from pedido_externo where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await q('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa(): Promise<string> {
    const t = (await q(`insert into empresa (nome) values ('teste vez do cliente') returning id::text as id`))[0].id as string;
    empresas.push(t);
    return t;
  }
  /** Um pedido de entrega do Cardápio Regem; `minutosAtras` = quando foi despachado (null = sem a hora). */
  async function pedido(
    t: string,
    o: { entregador: string | null; status?: string; saida?: string | null; ordem?: number | null; minutosAtras?: number | null },
  ): Promise<string> {
    const r = await q(
      `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento,
         status, entregador_id, saida_id, ordem_parada, despachado_em)
       values ($1,'cardapio',$2,'1','Cliente','21987654321','entrega','[]'::jsonb,30,'entrega',$3,$4,$5,$6,
         case when $7::int is null then null else now() - make_interval(mins => $7::int) end)
       returning id::text as id`,
      [
        t,
        `ref-${randomUUID()}`,
        o.status ?? 'despachado',
        o.entregador,
        o.saida ?? null,
        o.ordem ?? null,
        o.minutosAtras === undefined ? 5 : o.minutosAtras,
      ],
    );
    return r[0].id as string;
  }
  const status = (id: string, s: string) => q(`update pedido_externo set status = $2 where id = $1`, [id, s]);

  it('na mesma saída: a vez é da parada de número menor ainda na rua; entregue, cancelada ou concluída, passa à seguinte', async () => {
    const t = await empresa();
    const E = randomUUID();
    const S = randomUUID();
    const p1 = await pedido(t, { entregador: E, saida: S, ordem: 1 });
    const p2 = await pedido(t, { entregador: E, saida: S, ordem: 2 });
    const p3 = await pedido(t, { entregador: E, saida: S, ordem: 3 });
    const p4 = await pedido(t, { entregador: E, saida: S, ordem: 4 });
    expect(await pedidosForaDaVez(db, t, [p1, p2, p3, p4])).toEqual(new Set([p2, p3, p4]));
    expect(await estaNaVez(db, t, p1)).toBe(true);
    expect(await estaNaVez(db, t, p2)).toBe(false);
    await status(p1, 'entregue');
    expect(await pedidosForaDaVez(db, t, [p1, p2, p3, p4])).toEqual(new Set([p3, p4]));
    await status(p2, 'cancelado');
    expect(await pedidosForaDaVez(db, t, [p1, p2, p3, p4])).toEqual(new Set([p4]));
    await status(p3, 'concluido');
    expect(await pedidosForaDaVez(db, t, [p1, p2, p3, p4])).toEqual(new Set());
    expect(await estaNaVez(db, t, p4)).toBe(true);
  });

  it('a mesma parada repetida na saída: o desempate é pelo id — só um dos dois é a vez', async () => {
    const t = await empresa();
    const E = randomUUID();
    const S = randomUUID();
    const [menor, maior] = [await pedido(t, { entregador: E, saida: S, ordem: 1 }), await pedido(t, { entregador: E, saida: S, ordem: 1 })].sort();
    expect(await pedidosForaDaVez(db, t, [menor, maior])).toEqual(new Set([maior]));
  });

  it(`fora da saída (painel, QR): o pedido do mesmo entregador despachado até ${SAIRAM_JUNTOS_MIN} min antes segura a vez; mais cedo, é outra viagem`, async () => {
    const t = await empresa();
    // 19 min de diferença: a mesma viagem.
    const E1 = randomUUID();
    const antes1 = await pedido(t, { entregador: E1, minutosAtras: 20 });
    const depois1 = await pedido(t, { entregador: E1, minutosAtras: 1 });
    // 21 min de diferença: o de antes é de outra viagem (esquecido na rua sem "entregue") — não segura quem saiu agora.
    const E2 = randomUUID();
    const antes2 = await pedido(t, { entregador: E2, minutosAtras: 22 });
    const depois2 = await pedido(t, { entregador: E2, minutosAtras: 1 });
    expect(await pedidosForaDaVez(db, t, [antes1, depois1, antes2, depois2])).toEqual(new Set([depois1]));
    // Sem a hora do despacho (de um lado ou do outro), não há como saber a viagem: não segura.
    const E3 = randomUUID();
    await pedido(t, { entregador: E3, minutosAtras: null });
    const depois3 = await pedido(t, { entregador: E3, minutosAtras: 1 });
    expect(await estaNaVez(db, t, depois3)).toBe(true);
  });

  it('o pedido da saída também espera a entrega do mesmo entregador despachada pouco antes pelo painel', async () => {
    const t = await empresa();
    const E = randomUUID();
    const S = randomUUID();
    const peloPainel = await pedido(t, { entregador: E, minutosAtras: 10 });
    const parada1 = await pedido(t, { entregador: E, saida: S, ordem: 1, minutosAtras: 5 });
    const parada2 = await pedido(t, { entregador: E, saida: S, ordem: 2, minutosAtras: 5 });
    expect(await pedidosForaDaVez(db, t, [peloPainel, parada1, parada2])).toEqual(new Set([parada1, parada2]));
    await status(peloPainel, 'entregue');
    expect(await pedidosForaDaVez(db, t, [peloPainel, parada1, parada2])).toEqual(new Set([parada2]));
  });

  it('não segura a vez: outro entregador, outra empresa com o mesmo id de entregador, pedido sem entregador, pedido fora da rua', async () => {
    const t = await empresa();
    const outra = await empresa();
    const E = randomUUID();
    // De outro entregador, despachado antes.
    await pedido(t, { entregador: randomUUID(), minutosAtras: 8 });
    // De outra empresa com o mesmo id de entregador, despachado antes (a regra nunca cruza empresas).
    await pedido(outra, { entregador: E, minutosAtras: 8 });
    // Sem entregador (a plataforma leva, ou ninguém foi escolhido), despachado antes.
    await pedido(t, { entregador: null, minutosAtras: 8 });
    // Do mesmo entregador, ainda não saiu (pronto) — e um já entregue.
    await pedido(t, { entregador: E, status: 'pronto', minutosAtras: 8 });
    await pedido(t, { entregador: E, status: 'entregue', minutosAtras: 8 });
    const meu = await pedido(t, { entregador: E, minutosAtras: 2 });
    expect(await estaNaVez(db, t, meu)).toBe(true);
    // O pedido sem entregador nunca espera a vez (não há fila conhecida), nem com outro antes dele.
    await pedido(t, { entregador: null, minutosAtras: 9 });
    const semEntregador = await pedido(t, { entregador: null, minutosAtras: 1 });
    expect(await estaNaVez(db, t, semEntregador)).toBe(true);
    // Fora da rua (antes de sair, depois de entregue): é a vez — o mapa não mostra o entregador de qualquer jeito.
    const E2 = randomUUID();
    await pedido(t, { entregador: E2, minutosAtras: 6 });
    const pronto = await pedido(t, { entregador: E2, status: 'pronto', minutosAtras: 2 });
    expect(await estaNaVez(db, t, pronto)).toBe(true);
  });

  it('a consulta só olha a empresa pedida e só os ids válidos (uma consulta para a lista inteira)', async () => {
    const t = await empresa();
    const outra = await empresa();
    const E = randomUUID();
    const S = randomUUID();
    await pedido(t, { entregador: E, saida: S, ordem: 1 });
    const p2 = await pedido(t, { entregador: E, saida: S, ordem: 2 });
    // A empresa errada não enxerga o pedido; id inválido, vazio, nulo e repetido não quebram; maiúsculas valem.
    expect(await pedidosForaDaVez(db, outra, [p2])).toEqual(new Set());
    expect(await pedidosForaDaVez(db, 'nao-e-uuid', [p2])).toEqual(new Set());
    expect(await pedidosForaDaVez(db, t, ['', null, undefined, 'x; drop table empresa', p2, p2.toUpperCase()])).toEqual(new Set([p2]));
    expect(await pedidosForaDaVez(db, t, [])).toEqual(new Set());
    expect(await estaNaVez(db, t, p2.toUpperCase())).toBe(false);
    expect(await estaNaVez(db, t, 'nao-e-uuid')).toBe(true);
  });
});
