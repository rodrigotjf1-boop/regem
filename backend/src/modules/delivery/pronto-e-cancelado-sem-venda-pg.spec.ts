import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';
import { VendasService } from '../vendas/vendas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { CashbackService } from '../cashback/cashback.service';
import { IfoodPoller } from '../integracoes/ifood/ifood.poller';
import { CloudFallbackProcessor } from './cloud-fallback.processor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PRONTO SEM VENDA E CANCELAMENTO SEM ESTORNO (INT-R1-02 e INT-R1-03 da auditoria de Integrações, 28/11/2026) — Postgres
// (TEST_PG_URL), na NUVEM (loja sem servidor local), com o serviço real do Delivery e uma falha PASSAGEIRA na 1ª tentativa.
//  · 02: o iFood avisa "pronto" e a venda falha → antes o pedido ia a "pronto" sem comanda, o evento era confirmado e a
//    repetição achava o pedido fora de "novo": pronto sem venda para sempre. Agora o evento só é confirmado com a venda.
//  · 03: o canal cancela e o estorno da venda falha depois de o "cancelado" ser gravado → antes a repetição era descartada
//    ("já cancelado") e a venda ficava de pé. Agora o aviso só é confirmado com a venda desfeita; a repetição desfaz; e na
//    loja só da nuvem, o resgate da nuvem desfaz o que sobrou (o servidor da loja já fazia isso nas lojas com servidor).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pronto-e-cancelado-sem-venda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o canal avança ou cancela e a venda acompanha (Postgres, loja só na nuvem)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditados: any[] = [];
  const auditoria = { registrar: async (a: any) => void auditados.push(a) } as any;
  const eventos = { emit: () => true } as any;
  const empresas: string[] = [];
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      // Em paralelo, quem perde a corrida do `create table if not exists` recebe 23505/42P07 — é "já existe" (ERR-128).
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** O serviço do Delivery real; `falhasVenda`/`falhasEstorno` = quantas vezes a venda/o estorno caem antes de funcionar. */
  function servico(o: { falhasVenda?: number; falhasEstorno?: number } = {}) {
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    let fv = o.falhasVenda ?? 0;
    let fe = o.falhasEstorno ?? 0;
    const venderReal = vendas.venderExterno.bind(vendas);
    (vendas as any).venderExterno = async (...a: any[]) => {
      if (fv-- > 0) throw new Error('a conexão caiu no meio da venda');
      return (venderReal as any)(...a);
    };
    const estornarReal = vendas.estornarVendaExterna.bind(vendas);
    (vendas as any).estornarVendaExterna = async (...a: any[]) => {
      if (fe-- > 0) throw new Error('a conexão caiu no meio do estorno');
      return (estornarReal as any)(...a);
    };
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, eventos, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  async function loja() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste pronto e cancelado sem venda')`, [t]);
    empresas.push(t);
    return t;
  }
  const pedido = async (t: string, canal: string, ext: string) =>
    (await q(`insert into pedido_externo (tenant_id, canal, external_id, tipo, status, total, itens)
              values ($1, $2, $3, 'entrega', 'novo', 30, $4::jsonb) returning id`,
      [t, canal, ext, JSON.stringify([{ descricao: 'X-Burger de teste', quantidade: 1, precoUnitario: 30 }])]))[0].id as string;
  const estado = async (id: string) =>
    (await q(`select pe.status, pe.comanda_id is not null as "temVenda", c.status as comanda, pe.auto_aceite_falhou as destaque
                from pedido_externo pe left join comanda c on c.id = pe.comanda_id where pe.id = $1`, [id]))[0];

  it('INT-R1-02: o "pronto" do iFood com a venda falhando não é confirmado; no ciclo seguinte a venda nasce e o pedido fica pronto', async () => {
    const t = await loja();
    const ext = 'ifood-' + randomUUID();
    const id = await pedido(t, 'ifood', ext);
    const acked: string[] = [];
    const ifood: any = {
      integracoesAtivas: async () => [{ id: 'ig', tenantId: t, unidadeId: null, merchantId: 'm1' }],
      polling: async () => (acked.includes('ev1') ? [] : [{ id: 'ev1', code: 'RTP', orderId: ext }]),
      acknowledge: async (_ig: any, evs: any[]) => void acked.push(...evs.map((e) => e.id)),
      reconciliarCancels: async () => 0,
    };
    const p = new IfoodPoller(ifood, servico({ falhasVenda: 1 }));
    (p as any).logger = log;
    await p.tick();
    expect({ acked, ...(await estado(id)) }).toEqual({ acked: [], status: 'novo', temVenda: false, comanda: null, destaque: true });
    await p.tick();
    expect({ acked, ...(await estado(id)) }).toEqual({ acked: ['ev1'], status: 'pronto', temVenda: true, comanda: 'fechada', destaque: false });
  });

  it('INT-R1-03: o cancelamento do canal com o estorno falhando não é confirmado; a repetição desfaz a venda', async () => {
    const t = await loja();
    // Antes pelo Open Delivery do Delivery Direto (removido em 04/12/2026); o caminho é o mesmo para o CAN do iFood.
    const ext = 'ifood-' + randomUUID();
    const id = await pedido(t, 'ifood', ext);
    const s = servico({ falhasEstorno: 1 });
    await s.aceitar(t, null, id);
    const acked: string[] = [];
    const ifood: any = {
      integracoesAtivas: async () => [{ id: 'ig', tenantId: t, unidadeId: null, merchantId: 'm1' }],
      polling: async () => (acked.includes('e1') ? [] : [{ id: 'e1', code: 'CAN', orderId: ext }]),
      acknowledge: async (_ig: any, evs: any[]) => void acked.push(...evs.map((e) => e.id)),
      reconciliarCancels: async () => 0,
      // O CAN resolve o caso do cancelamento que o iFood tinha recusado (INT-R1-73), como o serviço real sem caso aberto.
      resolverCancelamentoNaoFeito: async () => 0,
    };
    const p = new IfoodPoller(ifood, s);
    (p as any).logger = log;
    await p.tick();
    expect({ acked, ...(await estado(id)) }).toMatchObject({ acked: [], status: 'cancelado', comanda: 'fechada' });
    await p.tick();
    expect({ acked, ...(await estado(id)) }).toMatchObject({ acked: ['e1'], status: 'cancelado', comanda: 'cancelada' });
  });

  it('INT-R1-03: o segundo estorno da mesma venda (o canal repetindo o cancelamento) não refaz a auditoria nem o aviso', async () => {
    const t = await loja();
    const id = await pedido(t, 'ifood', 'ifood-' + randomUUID());
    const s = servico();
    await s.aceitar(t, null, id);
    const [{ comanda_id: comandaId }] = await q(`select comanda_id::text from pedido_externo where id = $1`, [id]);
    const vendas = (s as any).vendas;
    await vendas.estornarVendaExterna(t, null, 'servico', comandaId, 'Cancelado pelo ifood', true);
    const segundo = await vendas.estornarVendaExterna(t, null, 'servico', comandaId, 'Cancelado pelo ifood', true);
    expect(auditados.filter((a) => a.acao === 'cancelou_delivery' && a.entidadeId === comandaId)).toHaveLength(1);
    expect(segundo).toMatchObject({ ok: true, jaEstavaCancelada: true });
  });

  it('INT-R1-03: cancelado com a venda de pé numa loja só da nuvem → o resgate da nuvem desfaz a venda', async () => {
    const t = await loja();
    const id = await pedido(t, 'cardapio_web', 'cw-' + randomUUID());
    const s = servico();
    await s.aceitar(t, null, id);
    // O canal cancelou há 5 min e o estorno daquela hora caiu: o pedido ficou cancelado e a comanda fechada.
    await q(`update pedido_externo set status = 'cancelado', cancelado_em = now() - interval '5 minutes' where id = $1`, [id]);
    const proc = new CloudFallbackProcessor(db, s);
    (proc as any).logger = log;
    await proc.processar([t]);
    expect(await estado(id)).toMatchObject({ status: 'cancelado', comanda: 'cancelada' });
  });
});
