import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { FiscalService } from '../../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { VendasService } from '../../vendas/vendas.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { IfoodService } from './ifood.service';
import { IfoodPoller } from './ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES d8e23ffe (09/12/2026), frente do iFood — contra o Postgres real (TEST_PG_URL), com os serviços de
// verdade (o poller, o delivery, a produção, as vendas e o serviço do iFood); o iFood é de mentira: a lista de eventos, a
// confirmação de leitura e as respostas HTTP. O que se confere é o que SAI ao iFood e o que fica GRAVADO (V20).
//  · INT-R1-80 — a retirada a cobrar finalizada pelo iFood (CON) com o cartão da cozinha que não fecha: o CON era confirmado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-auditoria-d8e23ffe-pg.spec: sem TEST_PG_URL — PULADO');

const SENHA_GESTOR = 'Senha-Do-Gestor-1';

descrever('iFood — auditoria de Integrações d8e23ffe (Postgres real)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const emitidos: { nome: string; dado: any }[] = [];
  const eventos = { emit: (nome: string, dado: any) => (emitidos.push({ nome, dado }), true) } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const ifood = new IfoodService(db, eventos);
  const poller = new IfoodPoller(ifood, delivery);
  const edgeOriginal = process.env.EDGE_MODE;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let senha = 700;

  // O iFood de mentira: a lista de eventos da volta, o que foi confirmado, o detalhe dos pedidos e as chamadas HTTP que saem.
  let lote: any[] = [];
  const confirmados: string[] = [];
  let integracaoDaVolta: any = null;
  const detalhes = new Map<string, any>();
  const chamadas: { caminho: string; metodo: string; corpo: any }[] = [];
  let responder: (caminho: string, metodo: string) => Response = () => new Response(null, { status: 202 });
  /** Uma volta do poller com estes eventos; devolve os ids confirmados ao iFood. */
  const volta = async (ig: any, evs: any[]) => {
    integracaoDaVolta = ig;
    lote = evs;
    confirmados.length = 0;
    await poller.tick();
    return [...confirmados];
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM: é lá que o poller do iFood roda
    // O banco do CI é montado como o de uma loja e não tem as tabelas só-nuvem que o cartão consulta ao nascer (ERR-128).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(
          `create table if not exists ${t} (id uuid primary key default gen_random_uuid(),
             tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
        )
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    (ifood as any).integracoesAtivas = async () => (integracaoDaVolta ? [integracaoDaVolta] : []);
    (ifood as any).polling = async () => lote;
    (ifood as any).acknowledge = async (_ig: any, evs: any[]) => {
      confirmados.push(...evs.map((e) => e.id));
      return { confirmados: evs.length, pendentes: 0, falhas: [] };
    };
    (ifood as any).reconciliarCancels = async () => 0;
    (ifood as any).pedido = async (_ig: any, orderId: string) => detalhes.get(String(orderId)) ?? null;
    // Toda chamada HTTP ao iFood (confirmar, cancelar, motivos…) passa por aqui: nada sai para a rede.
    (ifood as any).req = async (_ig: any, caminho: string, init: any = {}) => {
      const metodo = String(init.method ?? 'GET').toUpperCase();
      let corpo: any = init.body;
      try {
        corpo = init.body ? JSON.parse(String(init.body)) : undefined;
      } catch {
        /* corpo que não é JSON: fica o texto */
      }
      chamadas.push({ caminho, metodo, corpo });
      return responder(caminho, metodo);
    };
  });
  beforeEach(() => {
    chamadas.length = 0;
    responder = () => new Response(null, { status: 202 });
    emitidos.length = 0;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['atendimento_chamado', 'pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'caixa_sessao', 'movimento_estoque', 'comanda_item_complemento', 'comanda_item', 'comanda', 'complemento_opcao', 'complemento_grupo', 'produto', 'item_estoque', 'integracao', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // ── a loja de teste: um lanche com código PDV, um gestor e a integração do iFood ──
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste iFood d8e23ffe') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]))[0].id as string;
    const produtoId = (await q(
      `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao, controla_estoque)
       values ($1,'XT1','Lanche de teste','20.00',true,false) returning id`,
      [t],
    ))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerente','gerente') returning id`, [t]))[0].id as string;
    const gestor = (await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1,'Gestora',$2,$3) returning id`, [t, funcao, await bcrypt.hash(SENHA_GESTOR, 4)]))[0].id as string;
    const igId = (await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, config)
       values ($1,$2,'ifood',true,'loja-ifood','app','segredo','{}'::jsonb) returning id`,
      [t, u],
    ))[0].id as string;
    const ig = { id: igId, tenantId: t, unidadeId: u, merchantId: 'loja-ifood', clientId: 'app', clientSecret: 'segredo', token: null, config: {} };
    return { t, u, produtoId, gestor, ig };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /** Pedido do iFood que chegou, ainda não aceito. */
  async function chegou(l: Loja, o: { tipo?: string } = {}) {
    senha++;
    const externalId = randomUUID();
    const [p] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, cliente_telefone,
         tipo, itens, total, forma_pagamento, status, pago)
       values ($1,$2,'ifood',$3,$4,'Cliente de teste','5500000000000',$5,$6::jsonb,'20.00','online','novo',true) returning id`,
      [l.t, l.u, externalId, String(senha), o.tipo ?? 'delivery', JSON.stringify([{ codigo: 'XT1', descricao: 'Lanche de teste', quantidade: 1, precoUnitario: 20 }])],
    );
    return { id: p.id as string, externalId };
  }
  /** Pedido aceito pelo painel: a venda e o cartão na cozinha. */
  async function aceito(l: Loja, o: { tipo?: string } = {}) {
    const p = await chegou(l, o);
    const r: any = await delivery.aceitar(l.t, l.gestor, p.id);
    const comandaId = r.comandaId as string;
    if (!(await cartoes(comandaId)).length)
      await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, senha, status, origem, numero) values ($1,$2,$3,$4,'recebido','delivery',$4)`, [l.t, l.u, comandaId, senha]);
    emitidos.length = 0;
    return { ...p, comandaId };
  }
  const cartoes = async (comandaId: string) => (await q(`select status from producao_pedido where comanda_id = $1 order by criado_em, id`, [comandaId])).map((c) => c.status);
  const pedido = async (id: string) => (await q(`select status, pago, status_pagamento from pedido_externo where id = $1`, [id]))[0];
  const evento = (code: string, orderId: string, id = `${code}-${orderId.slice(0, 8)}`, metadata: any = undefined) => ({
    id,
    code,
    fullCode: code,
    orderId,
    createdAt: '2026-12-09T20:00:00.000Z',
    ...(metadata ? { metadata } : {}),
  });

  // ══════════════════════════════════════════════════════════════════════════════════════════
  // INT-R1-80: retirada do iFood A COBRAR, pedido e cartão em "pronto"; o iFood manda o CON (o cliente levou). O reflexo deixa o
  // pedido "pronto" (a cobrança fica no balcão) e fecha o cartão — mas a falha ao fechar ficava só no log e o CON era confirmado.
  describe('INT-R1-80 — a retirada a cobrar finalizada pelo iFood', () => {
    async function retiradaACobrarPronta(l: Loja) {
      const p = await aceito(l, { tipo: 'retirada' });
      await q(`update pedido_externo set pago = false, status_pagamento = 'na_entrega', status = 'pronto', pronto_em = now() where id = $1`, [p.id]);
      await q(`update producao_pedido set status = 'pronto' where comanda_id = $1`, [p.comandaId]);
      return p;
    }

    it('controle: o CON fecha o cartão, o pedido segue "pronto" e a cobrança fica no balcão; o evento é confirmado', async () => {
      const l = await loja();
      const p = await retiradaACobrarPronta(l);
      const con = evento('CON', p.externalId);
      expect(await volta(l.ig, [con])).toEqual([con.id]);
      expect(await cartoes(p.comandaId)).toEqual(['entregue']);
      expect(await pedido(p.id)).toMatchObject({ status: 'pronto', pago: false, status_pagamento: 'na_entrega' });
    });

    it('o cartão que NÃO fecha (falha passageira): o CON fica sem confirmação; a repetição fecha e confirma', async () => {
      const l = await loja();
      const p = await retiradaACobrarPronta(l);
      const con = evento('CON', p.externalId);
      const falha = jest.spyOn(producao, 'fecharCartoesEntregues').mockRejectedValueOnce(new Error('conexão perdida no meio da gravação'));
      // Antes: o CON entrava na confirmação com o cartão "pronto" na cozinha.
      expect(await volta(l.ig, [con])).toEqual([]);
      expect(falha).toHaveBeenCalledTimes(1);
      expect(await cartoes(p.comandaId)).toEqual(['pronto']);
      expect(await pedido(p.id)).toMatchObject({ status: 'pronto', pago: false });
      // O iFood repete o CON: agora o cartão fecha e o evento é confirmado; o pedido continua a cobrar no balcão.
      expect(await volta(l.ig, [con])).toEqual([con.id]);
      expect(await cartoes(p.comandaId)).toEqual(['entregue']);
      expect(await pedido(p.id)).toMatchObject({ status: 'pronto', pago: false, status_pagamento: 'na_entrega' });
      expect(emitidos.filter((e) => e.nome === 'producao.evento' && e.dado?.status === 'entregue')).toHaveLength(1);
    });
  });

  // ══════════════════════════════════════════════════════════════════════════════════════════
  // INT-R1-74: o combo de R$ 32 com a opção "Hambúrguer" e, dentro dela, "Bem passado" e 2× "Queijo extra" (código PDV). O
  // adaptador lia só `items[].options`: o item gravado só tinha o Hambúrguer — a cozinha não via o ponto da carne e o queijo
  // não ligava na venda. Pelo caminho de verdade: o PLC no poller → o detalhe → o ingest → o aceite → a venda e o cartão.
  describe('INT-R1-74 — as personalizações dentro da opção do combo', () => {
    async function comboNoCatalogo(l: Loja) {
      const combo = (await q(
        `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao, controla_estoque)
         values ($1,'CB1','Combo da casa','32.00',true,false) returning id`,
        [l.t],
      ))[0].id as string;
      const grupo = async (nome: string, ordem: number) =>
        (await q(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo, ordem) values ($1,$2,$3,'adicionar',$4) returning id`, [l.t, combo, nome, ordem]))[0].id as string;
      const lanche = await grupo('Lanche', 0);
      const adicionais = await grupo('Adicionais', 1);
      for (const [g, nome, codigo, preco] of [
        [lanche, 'Hambúrguer', 'HB1', '0'],
        [lanche, 'Batata', 'BT1', '0'],
        [adicionais, 'Queijo extra', 'QJ1', '3.50'],
      ])
        await q(`insert into complemento_opcao (tenant_id, grupo_id, nome, codigo_pdv, preco_delta) values ($1,$2,$3,$4,$5)`, [l.t, g, nome, codigo, preco]);
      return combo;
    }
    const detalheDoCombo = (orderId: string, campo: 'customizations' | 'customization') => ({
      id: orderId,
      displayId: '7401',
      orderType: 'DELIVERY',
      customer: { name: 'Cliente do combo', phone: { number: '0800 000 0000', localizer: '12345678' } },
      delivery: { deliveryAddress: { streetName: 'Rua de teste', streetNumber: '10', neighborhood: 'Centro', city: 'Cidade', state: 'SP' } },
      payments: { prepaid: 32, pending: 0, methods: [{ type: 'ONLINE', method: 'CREDIT', value: 32 }] },
      items: [
        {
          id: 'item-1',
          externalCode: 'CB1',
          name: 'Combo da casa',
          quantity: 1,
          unitPrice: 25,
          optionsPrice: 7,
          totalPrice: 32,
          options: [
            {
              id: 'op-1',
              externalCode: 'HB1',
              name: 'Hambúrguer',
              groupName: 'Lanche',
              quantity: 1,
              unitPrice: 0,
              price: 0,
              [campo]: [
                { id: 'cu-1', name: 'Bem passado', groupName: 'Ponto da carne', type: 'CUSTOMIZATION', quantity: 1, unitPrice: 0, addition: 0, price: 0 },
                { id: 'cu-2', externalCode: 'QJ1', name: 'Queijo extra', groupName: 'Adicionais', type: 'CUSTOMIZATION', quantity: 2, unitPrice: 3.5, addition: 0, price: 7 },
              ],
            },
            { id: 'op-2', externalCode: 'BT1', name: 'Batata', groupName: 'Lanche', quantity: 1, unitPrice: 0, price: 0 },
          ],
        },
      ],
      total: { subTotal: 32, deliveryFee: 0, benefits: 0, orderAmount: 32 },
    });

    it.each(['customizations', 'customization'] as const)(
      '`%s`: o item gravado, a venda e o cartão da cozinha levam o "Bem passado" e os 2 "Queijo extra"; o total fica R$ 32',
      async (campo) => {
        const l = await loja();
        await comboNoCatalogo(l);
        const orderId = randomUUID();
        detalhes.set(orderId, detalheDoCombo(orderId, campo));
        const plc = evento('PLC', orderId);
        expect(await volta(l.ig, [plc])).toEqual([plc.id]);

        // O item GRAVADO no pedido (ERR-1282: o teste confere o gravado, não só o normalizado).
        const [ped] = await q(`select id, status, total, itens from pedido_externo where tenant_id = $1 and external_id = $2`, [l.t, orderId]);
        expect(Number(ped.total)).toBe(32);
        const [item] = ped.itens as any[];
        expect(item.complementos).toBe('Hambúrguer (Bem passado, 2x Queijo extra) · Batata');
        expect(item.complementosItens).toEqual([
          { nome: 'Hambúrguer', codigo: 'HB1', quantidade: 1 },
          { nome: 'Bem passado', quantidade: 1, dentroDe: 'Hambúrguer' },
          { nome: 'Queijo extra', codigo: 'QJ1', quantidade: 2, dentroDe: 'Hambúrguer' },
          { nome: 'Batata', codigo: 'BT1', quantidade: 1 },
        ]);
        expect(Number(item.precoUnitario)).toBe(32);

        // O aceite: a venda liga o queijo pelo código (uma linha por vez, como no balcão) e o cartão mostra o ponto da carne.
        if (ped.status === 'novo') await delivery.aceitar(l.t, l.gestor, ped.id);
        const [ci] = await q(
          `select ci.id, ci.preco_unitario, ci.quantidade from comanda_item ci join comanda c on c.id = ci.comanda_id
            where c.tenant_id = $1 and ci.descricao = 'Combo da casa'`,
          [l.t],
        );
        expect(Number(ci.preco_unitario) * Number(ci.quantidade)).toBe(32);
        const compl = (await q(`select nome from comanda_item_complemento where comanda_item_id = $1 order by nome`, [ci.id])).map((r) => r.nome);
        expect(compl).toEqual(['Batata', 'Hambúrguer', 'Queijo extra', 'Queijo extra']);
        const [cartao] = await q(`select complementos_texto from producao_pedido_item where comanda_item_id = $1`, [ci.id]);
        expect(cartao.complementos_texto).toBe('Hambúrguer (Bem passado, 2x Queijo extra) · Batata');
      },
    );
  });
});
