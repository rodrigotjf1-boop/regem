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
import * as alterado from './ifood-alterado';
import { NaoEnviado } from '../../delivery/pedido-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES d8e23ffe (09/12/2026), frente do iFood — contra o Postgres real (TEST_PG_URL), com os serviços de
// verdade (o poller, o delivery, a produção, as vendas e o serviço do iFood); o iFood é de mentira: a lista de eventos, a
// confirmação de leitura e as respostas HTTP. O que se confere é o que SAI ao iFood e o que fica GRAVADO (V20).
//  · INT-R1-80 — a retirada a cobrar finalizada pelo iFood (CON) com o cartão da cozinha que não fecha: o CON era confirmado.
//  · INT-R1-74 — as personalizações dentro da opção do combo (o 3º nível do item) sumiam do pedido, da venda e da cozinha.
//  · INT-R1-82 — o código do motivo do cancelamento: sempre o 501, mesmo com o "Item indisponível" (503) oferecido; a leitura
//    dos motivos que falhava mandava o 501 assim mesmo; a lista vazia também.
//  · INT-R1-73 — o CARF (o iFood recusou o cancelamento) era confirmado como "só informativo": cancelado no Regem, ativo no iFood.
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

  // ── o cancelamento: os motivos que o iFood oferece (a lista da doc "Cancelamento"), os casos na central e os envios ──
  const MOTIVOS_DA_DOC = [
    { code: '501', description: 'PROBLEMAS DE SISTEMA' },
    { code: '502', description: 'PEDIDO EM DUPLICIDADE' },
    { code: '503', description: 'ITEM INDISPONÍVEL' },
    { code: '504', description: 'RESTAURANTE SEM MOTOBOY' },
    { code: '506', description: 'PEDIDO FORA DA ÁREA DE ENTREGA' },
    { code: '509', description: 'DIFICULDADES INTERNAS DO RESTAURANTE' },
  ];
  const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  /** O iFood de mentira do cancelamento: a resposta da consulta de motivos; o pedido de cancelar recebe o 202 da doc. */
  const iFoodDoCancelamento = (motivos: () => Response) => {
    responder = (caminho) => (caminho.endsWith('/cancellationReasons') ? motivos() : json(202, { status: 'ACCEPTED' }));
  };
  const pedidosDeCancelar = () => chamadas.filter((c) => c.caminho.endsWith('/requestCancellation'));
  const casos = async (t: string) =>
    q(`select tipo, canal, prioridade, status, mensagem, externo_id, pedido_id, detalhe from atendimento_chamado where tenant_id = $1 order by criado_em, id`, [t]);
  const envios = async (pedidoId: string) =>
    q(`select acao, resultado, motivo from pedido_envio where pedido_id = $1 order by criado_em, id`, [pedidoId]);
  const pendentes = async (igId: string) => (await q(`select config -> 'pendingCancels' as p from integracao where id = $1`, [igId]))[0]?.p ?? {};

  // ══════════════════════════════════════════════════════════════════════════════════════════
  // INT-R1-82: o código do motivo. O `cancelar` escolhia o 501 ("problemas de sistema") sempre que o iFood o oferecia — também
  // para o "Item indisponível" com o 503 na lista; a consulta de motivos que FALHAVA virava lista vazia e o POST saía com o 501
  // que o iFood não tinha oferecido; a lista VAZIA também.
  describe('INT-R1-82 — o motivo do cancelamento ao iFood', () => {
    it('"Item indisponível": o POST leva o 503 da lista deste pedido, e o texto sem o "(autorizado por …)"', async () => {
      const l = await loja();
      const p = await chegou(l);
      iFoodDoCancelamento(() => json(200, { reasons: MOTIVOS_DA_DOC }));
      expect(await ifood.cancelarComBlindagem(l.t, p.externalId, 'Item indisponível (autorizado por Gestora)')).toBe(true);
      expect(pedidosDeCancelar()).toEqual([
        { caminho: `/order/v1.0/orders/${p.externalId}/requestCancellation`, metodo: 'POST', corpo: { cancellationCode: '503', reason: 'Item indisponível' } },
      ]);
      expect(await pendentes(l.ig.id)).toEqual({});
    });

    it.each([
      ['acabou o pão', '503'],
      ['sem entregador agora', '504'],
      ['pedido repetido', '502'],
      ['endereço fora da área de entrega', '506'],
      ['cozinha sobrecarregada', '509'],
      // Nada que case: o 501 se o iFood o ofereceu (o de antes) — sempre de DENTRO da lista.
      ['cliente desistiu', '501'],
    ])('"%s" → %s', async (texto, codigo) => {
      const l = await loja();
      const p = await chegou(l);
      iFoodDoCancelamento(() => json(200, { reasons: MOTIVOS_DA_DOC }));
      expect(await ifood.cancelarComBlindagem(l.t, p.externalId, `${texto} (autorizado por Gestora)`)).toBe(true);
      expect(pedidosDeCancelar().map((c) => c.corpo)).toEqual([{ cancellationCode: codigo, reason: texto }]);
    });

    it('sem o 501 na lista e sem motivo que case: o primeiro da lista, nunca um código de fora', async () => {
      const l = await loja();
      const p = await chegou(l);
      iFoodDoCancelamento(() => json(200, { reasons: [{ code: '508', description: 'FORA DO HORÁRIO DO DELIVERY' }, { code: '509', description: 'DIFICULDADES INTERNAS DO RESTAURANTE' }] }));
      expect(await ifood.cancelarComBlindagem(l.t, p.externalId, 'cliente desistiu')).toBe(true);
      expect(pedidosDeCancelar().map((c) => c.corpo.cancellationCode)).toEqual(['508']);
    });

    it('a consulta de motivos que FALHA (503): nada de POST — o cancelamento fica pendente e a reconciliação tenta de novo', async () => {
      const l = await loja();
      const p = await chegou(l);
      iFoodDoCancelamento(() => json(503, { message: 'indisponível' }));
      expect(await ifood.cancelarComBlindagem(l.t, p.externalId, 'Item indisponível')).toBe(false);
      expect(pedidosDeCancelar()).toEqual([]);
      expect(await pendentes(l.ig.id)).toEqual({ [p.externalId]: { motivo: 'Item indisponível', attempts: 1 } });
      // A consulta volta: a reconciliação manda o código certo e tira o pendente.
      iFoodDoCancelamento(() => json(200, { reasons: MOTIVOS_DA_DOC }));
      const ig = await ifood.integracaoDoTenant(l.t);
      expect(await (IfoodService.prototype.reconciliarCancels as any).call(ifood, ig)).toBe(1);
      expect(pedidosDeCancelar().map((c) => c.corpo)).toEqual([{ cancellationCode: '503', reason: 'Item indisponível' }]);
      expect(await pendentes(l.ig.id)).toEqual({});
    });

    it('o corpo 200 sem a lista não é "sem motivo": é leitura que falhou (pendente, sem POST, sem caso)', async () => {
      const l = await loja();
      const p = await chegou(l);
      iFoodDoCancelamento(() => json(200, { mensagem: 'outra forma' }));
      expect(await ifood.cancelarComBlindagem(l.t, p.externalId, 'Item indisponível')).toBe(false);
      expect(pedidosDeCancelar()).toEqual([]);
      expect(Object.keys(await pendentes(l.ig.id))).toEqual([p.externalId]);
      expect(await casos(l.t)).toEqual([]);
    });

    it.each([
      ['204 (nenhuma política encontrada)', () => new Response(null, { status: 204 })],
      ['reasons: []', () => json(200, { reasons: [] })],
    ])('o iFood sem motivo para o pedido — %s: nada de POST nem pendente; o caso na central e o envio dizem por quê', async (_r, resposta) => {
      const l = await loja();
      const p = await chegou(l);
      await q(`update pedido_externo set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Item indisponível (autorizado por Gestora)' where id = $1`, [p.id]);
      iFoodDoCancelamento(resposta);
      (delivery as any).ifood = ifood;
      try {
        const r: any = await (delivery as any).statusBackIfood(l.t, { id: p.id, canal: 'ifood', externalId: p.externalId, motivoCancelamento: 'Item indisponível (autorizado por Gestora)' }, 'cancel');
        expect(r).toMatchObject({ resultado: 'nao_enviado' });
        expect(r.motivo).toMatch(/não ofereceu motivo de cancelamento/);
      } finally {
        (delivery as any).ifood = undefined;
      }
      expect(pedidosDeCancelar()).toEqual([]);
      expect(await pendentes(l.ig.id)).toEqual({});
      expect(await envios(p.id)).toEqual([{ acao: 'cancel', resultado: 'nao_enviado', motivo: expect.stringMatching(/não ofereceu motivo/) }]);
      const [caso, ...outros] = await casos(l.t);
      expect(outros).toEqual([]);
      expect(caso).toMatchObject({ tipo: 'mudanca', canal: 'ifood', prioridade: 'urgente', status: 'aberto', pedido_id: p.id });
      expect(caso.mensagem).toMatch(/não ofereceu nenhum motivo de cancelamento/);
      expect(caso.mensagem).toMatch(/No Regem o pedido está cancelado, mas no iFood ele continua ativo/);
      expect(caso.detalhe.cancelamentoNaoFeitoIfood).toMatchObject({ pedidoExterno: p.externalId, tipo: 'sem-motivo' });
      // O mesmo pedido de novo (o operador repete): o mesmo caso, nenhum outro.
      expect(await ifood.cancelarComBlindagem(l.t, p.externalId, 'Item indisponível')).toBeInstanceOf(NaoEnviado);
      expect(await casos(l.t)).toHaveLength(1);
    });

    it('a reconciliação: o pendente que o iFood passa a responder "sem motivo" sai com o caso; o que passa de 20 tentativas também (V147)', async () => {
      const l = await loja();
      const semMotivo = await chegou(l);
      const desistido = await chegou(l);
      await q(`update integracao set config = jsonb_build_object('pendingCancels', jsonb_build_object($2::text, '{"motivo":"x","attempts":3}'::jsonb, $3::text, '{"motivo":"y","attempts":20}'::jsonb)) where id = $1`, [
        l.ig.id,
        semMotivo.externalId,
        desistido.externalId,
      ]);
      iFoodDoCancelamento(() => new Response(null, { status: 204 }));
      const ig = await ifood.integracaoDoTenant(l.t);
      expect(await (IfoodService.prototype.reconciliarCancels as any).call(ifood, ig)).toBe(0);
      expect(pedidosDeCancelar()).toEqual([]);
      expect(await pendentes(l.ig.id)).toEqual({});
      const lista = await casos(l.t);
      expect(lista.map((c) => [c.pedido_id, c.detalhe.cancelamentoNaoFeitoIfood.tipo]).sort()).toEqual(
        [
          [semMotivo.id, 'sem-motivo'],
          [desistido.id, 'desistido'],
        ].sort(),
      );
      expect(lista.find((c) => c.pedido_id === desistido.id).mensagem).toMatch(/não chegou ao iFood depois de 20 tentativas/);
    });

    it('a desistência cujo caso NÃO grava: o pendente fica para o próximo ciclo (antes saía só com a linha de log)', async () => {
      const l = await loja();
      const p = await chegou(l);
      await q(`update integracao set config = jsonb_build_object('pendingCancels', jsonb_build_object($2::text, '{"attempts":20}'::jsonb)) where id = $1`, [l.ig.id, p.externalId]);
      jest.spyOn(alterado, 'abrirCaso').mockRejectedValueOnce(new Error('conexão perdida'));
      const ig = await ifood.integracaoDoTenant(l.t);
      await (IfoodService.prototype.reconciliarCancels as any).call(ifood, ig);
      expect(await pendentes(l.ig.id)).toEqual({ [p.externalId]: { attempts: 20 } });
      expect(await casos(l.t)).toEqual([]);
      await (IfoodService.prototype.reconciliarCancels as any).call(ifood, await ifood.integracaoDoTenant(l.t));
      expect(await pendentes(l.ig.id)).toEqual({});
      expect(await casos(l.t)).toHaveLength(1);
    });
  });

  // ══════════════════════════════════════════════════════════════════════════════════════════
  // INT-R1-73: o 202 do `requestCancellation` só diz que o pedido de cancelar chegou; o resultado vem por evento (CAN ou CARF).
  // O CARF ("Cancelamento rejeitado") era "só informativo" e confirmado — o pedido ficava cancelado no Regem e ativo no iFood.
  describe('INT-R1-73 — o iFood recusou o cancelamento (CARF)', () => {
    // O `metadata` do exemplo da doc "Order events".
    const carf = (orderId: string, pedidoDoCancelamento = 'evento-0010', id = `CARF-${orderId.slice(0, 8)}-${pedidoDoCancelamento}`) =>
      evento('CARF', orderId, id, {
        CANCEL_CODE: '503',
        TIMEOUT_EVENT: false,
        CANCELLATION_REQUESTED_EVENT_ID: pedidoDoCancelamento,
        CANCELLATION_REQUEST_FAILED_REASON: 'ACCOUNT_IS_NOT_LINKED_TO_THE_STORE',
      });
    async function canceladoNoRegem(l: Loja) {
      const p = await aceito(l);
      await q(`update pedido_externo set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Item indisponível (autorizado por Gestora)' where id = $1`, [p.id]);
      return p;
    }

    it('o CARF vira caso urgente na central ANTES da confirmação; repetido, não abre outro; o CAN de depois resolve o caso', async () => {
      const l = await loja();
      const p = await canceladoNoRegem(l);
      const ev = carf(p.externalId);
      expect(await volta(l.ig, [ev])).toEqual([ev.id]);
      const [caso, ...outros] = await casos(l.t);
      expect(outros).toEqual([]);
      expect(caso).toMatchObject({ tipo: 'mudanca', canal: 'ifood', prioridade: 'urgente', status: 'aberto', pedido_id: p.id });
      expect(caso.mensagem).toMatch(/O iFood recusou o cancelamento do pedido/);
      expect(caso.mensagem).toMatch(/ACCOUNT_IS_NOT_LINKED_TO_THE_STORE/);
      expect(caso.mensagem).toMatch(/No Regem o pedido está cancelado, mas no iFood ele continua ativo/);
      expect(caso.mensagem).toMatch(/Gestor de Pedidos do iFood/);
      expect(caso.detalhe.cancelamentoNaoFeitoIfood).toMatchObject({
        pedidoExterno: p.externalId,
        tipo: 'recusado',
        motivo: 'ACCOUNT_IS_NOT_LINKED_TO_THE_STORE',
        codigo: '503',
        porTempo: false,
        pedidoDoCancelamento: 'evento-0010',
      });
      expect(emitidos.filter((e) => e.nome === 'atendimento.novo')).toHaveLength(1);
      // A linha do tempo do pedido mostra a recusa (o 202 tinha ficado "enviado").
      expect(await envios(p.id)).toEqual(expect.arrayContaining([{ acao: 'cancel', resultado: 'falhou', motivo: 'o iFood recusou o cancelamento (ACCOUNT_IS_NOT_LINKED_TO_THE_STORE)' }]));
      // O iFood repete o mesmo CARF: confirmado, sem outro caso.
      expect(await volta(l.ig, [ev])).toEqual([ev.id]);
      expect(await casos(l.t)).toHaveLength(1);
      // A loja cancela pelo Gestor de Pedidos: o CAN chega e o caso sai da fila.
      const can = evento('CAN', p.externalId);
      expect(await volta(l.ig, [can])).toEqual([can.id]);
      expect((await casos(l.t)).map((c) => c.status)).toEqual(['resolvido']);
      expect(emitidos.filter((e) => e.nome === 'atendimento.mudou' && e.dado?.motivo === 'ifood_cancelou')).toHaveLength(1);
    });

    it('o caso que NÃO grava: o CARF fica sem confirmação e o iFood repete; a repetição grava e confirma', async () => {
      const l = await loja();
      const p = await canceladoNoRegem(l);
      const ev = carf(p.externalId);
      jest.spyOn(alterado, 'abrirCaso').mockRejectedValueOnce(new Error('conexão perdida no meio da gravação'));
      // Antes: o CARF entrava na confirmação sem nada gravado.
      expect(await volta(l.ig, [ev])).toEqual([]);
      expect(await casos(l.t)).toEqual([]);
      expect(await volta(l.ig, [ev])).toEqual([ev.id]);
      expect(await casos(l.t)).toHaveLength(1);
    });

    it('dois pedidos de cancelar recusados (o CARF de cada um): dois casos; o pedido que não está no Regem só é confirmado', async () => {
      const l = await loja();
      const p = await canceladoNoRegem(l);
      const a = carf(p.externalId, 'evento-A');
      const b = carf(p.externalId, 'evento-B');
      const fora = carf(randomUUID(), 'evento-C');
      expect(await volta(l.ig, [a, b, fora])).toEqual([a.id, b.id, fora.id]);
      expect((await casos(l.t)).map((c) => c.detalhe.cancelamentoNaoFeitoIfood.pedidoDoCancelamento).sort()).toEqual(['evento-A', 'evento-B']);
    });

    it('o pedido que voltou a valer no Regem (não está cancelado): o caso é "normal", sem dizer que está cancelado', async () => {
      const l = await loja();
      const p = await aceito(l);
      const ev = carf(p.externalId);
      expect(await volta(l.ig, [ev])).toEqual([ev.id]);
      const [caso] = await casos(l.t);
      expect(caso.prioridade).toBe('normal');
      expect(caso.mensagem).not.toMatch(/No Regem o pedido está cancelado/);
      expect(caso.mensagem).toMatch(/O pedido continua ativo no iFood/);
    });
  });
});
