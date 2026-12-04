import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { VendasService } from '../../vendas/vendas.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { CashbackService } from '../../cashback/cashback.service';
import { IfoodService } from './ifood.service';
import { IfoodPoller } from './ifood.poller';
import * as aceiteAntes from './ifood-aceite-antes';

// Pelo módulo (e não pelo nome): no código antigo a função não existe e só o teste dela falha, não a suíte inteira (V137).
const textoDoAceiteGuardado = (r: any): string | null => (aceiteAntes as any).textoDoAceiteGuardado(r);

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-69 (auditoria de Integrações R1 do prompt único, 04/12/2026) — com o servidor da loja responsável pelo aceite, o CFM do
// iFood que chegava antes do detalhe do pedido fazia o PLC seguinte registrar "gravado e aceito no Regem", mas o pedido seguia
// "novo" e o aceite local era zero (quem aceita é o servidor da loja — V53). Agora o retorno separa o aceite feito aqui do aceite
// que fica com o servidor da loja, e o registro diz qual foi. Pelo poller de verdade, com o serviço do Delivery de verdade e o
// Postgres real (o servidor da loja ligado = uma batida recente na `edge_heartbeat`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-aceite-delegado-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pedidoIfood = (id: string) => ({
  id,
  displayId: '4500',
  orderType: 'DELIVERY',
  customer: { name: 'Cliente de teste', phone: { number: '0800' } },
  items: [{ id: 'i1', uniqueId: 'i1', name: 'X-Burger', quantity: 1, unitPrice: 30, totalPrice: 30 }],
  total: { subTotal: 30, deliveryFee: 0, orderAmount: 30 },
  payments: { prepaid: 30, pending: 0, methods: [{ value: 30, type: 'ONLINE', method: 'CREDIT' }] },
});

descrever('INT-R1-69 — iFood: o registro do aceite guardado diz se aceitou aqui ou se ficou com o servidor da loja (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const silencio = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // corrida do `create table if not exists` em paralelo (ERR-128)
    });
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    if (empresas.length) {
      await pool.query('delete from edge_heartbeat where tenant_id = any($1::uuid[])', [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  function delivery(): DeliveryService {
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, eventos, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = silencio;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }
  async function loja(comServidor: boolean) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste aceite delegado iFood')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    // Só as colunas que todas as specs criam (no banco dividido do CI, a 1ª spec que cria a `edge_heartbeat` decide a forma dela —
    // a `versao` não existe na versão mínima e o servidor ligado se lê pela batida recente, `recebido_em`).
    if (comServidor) await q(`insert into edge_heartbeat (tenant_id, unidade_id) values ($1,$2)`, [t, u]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, config) values ($1,$2,'ifood',true,'m-1','{}') returning id`,
      [t, u],
    );
    return { id, tenantId: t, unidadeId: u, merchantId: 'm-1', config: {} };
  }
  const situacao = async (t: string, ext: string) =>
    (await q(`select status, comanda_id is not null as "temVenda" from pedido_externo where tenant_id = $1 and canal = 'ifood' and external_id = $2`, [t, ext]))[0] ?? null;

  /** O poller com o iFood de mentira; `linhas` = o que o poller registrou (aviso e log). */
  function instancia(ig: any) {
    const ifood: any = new IfoodService(db, eventos);
    const linhas: string[] = [];
    let lote: any[] = [];
    let consultas = 0;
    ifood.integracoesAtivas = async () => [ig];
    ifood.polling = async () => lote;
    ifood.pedido = async (_ig: any, id: string) => (++consultas === 1 ? null : pedidoIfood(id)); // o detalhe falha na 1ª consulta
    ifood.acknowledge = async (_ig: any, evs: any[]) => ({ confirmados: evs.length, pendentes: 0, falhas: [] });
    ifood.reconciliarCancels = async () => 0;
    const p = new IfoodPoller(ifood, delivery());
    (p as any).logger = { ...silencio, warn: (m: any) => void linhas.push(String(m)), log: (m: any) => void linhas.push(String(m)) };
    return { linhas, volta: (evs: any[]) => ((lote = evs), p.tick()) };
  }

  it('o cenário do auditor (servidor da loja ligado): CFM antes do detalhe → o registro diz que o aceite ficou com a loja, nunca "aceito no Regem"; o pedido segue novo e sem venda', async () => {
    const ig = await loja(true);
    const ext = randomUUID();
    const c = instancia(ig);
    await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }, { id: 'c1', code: 'CFM', orderId: ext }]);
    await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }]);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'novo', temVenda: false });
    expect(c.linhas.some((l) => l.includes('gravado e aceito no Regem'))).toBe(false); // antes: dizia isso
    expect(c.linhas.some((l) => l.includes(ext.slice(0, 8)) && l.includes('o aceite fica com o servidor da loja'))).toBe(true);
  });

  it('controle (loja só na nuvem): o mesmo caminho aceita aqui — o registro diz "gravado e aceito no Regem" e há a venda', async () => {
    const ig = await loja(false);
    const ext = randomUUID();
    const c = instancia(ig);
    await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }, { id: 'c1', code: 'CFM', orderId: ext }]);
    await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }]);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(c.linhas.some((l) => l.includes(ext.slice(0, 8)) && l.includes('gravado e aceito no Regem'))).toBe(true);
  });

  it('o texto pelo resultado: aceito aqui × com o servidor da loja × nada a dizer', () => {
    expect(textoDoAceiteGuardado('aceito')).toContain('gravado e aceito no Regem');
    expect(textoDoAceiteGuardado('adiado')).toContain('o aceite fica com o servidor da loja');
    expect(textoDoAceiteGuardado('ignorado')).toBeNull();
    expect(textoDoAceiteGuardado(null)).toBeNull();
  });
});
