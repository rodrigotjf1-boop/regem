import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { PEDIR_DOCUMENTO } from '../../common/bebida-pela-internet';
import * as edgeAtivo from '../../common/edge-ativo';
import { noPapel } from '../../common/papel-da-impressora.teste-spec';
import { pedidoExterno } from '../../db/schema';
import { abrirOCardapio } from '../cardapio/avisos-do-cardapio.teste-spec';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CUPOM_PERFIS_PADRAO } from './cupom-perfis';
import { DeliveryService } from './delivery.service';
import { documentoDaVia, pedeDocumentoNaVia } from './documento-da-via';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "PEDIR DOCUMENTO COM FOTO" NO PAPEL (AP4), contra o Postgres real: o que sai é lido do trabalho gravado na fila de impressão, nos quatro caminhos
// que imprimem a via do delivery (o aceite, a reimpressão, o "PEDIDO ALTERADO" e a comanda do entregador), na nuvem e no servidor da loja. O pedido
// sem bebida alcoólica sai byte a byte como antes.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('documento-da-via-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

it('o ajuste nasce ligado: só o "desligado" gravado apaga', () => {
  for (const layout of [undefined, null, {}, { pedirDocumento: true }, { pedirDocumento: null }, { cabecalho: 'Loja' }]) expect(pedeDocumentoNaVia(layout)).toBe(true);
  expect(pedeDocumentoNaVia({ pedirDocumento: false })).toBe(false);
});

descrever('"pedir documento" na via do pedido (Postgres)', () => {
  const c = abrirOCardapio(URL_PG!);
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(c.db, c.auditoria, eventos);
  const vendas = new VendasService(c.db, c.auditoria, eventos, producao, new FiscalService(c.db, c.auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(c.db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const modoAntes = process.env.EDGE_MODE;
  // Na nuvem, a loja daqui não tem servidor ligado: quem imprime é ela.
  const semServidor = jest.spyOn(edgeAtivo, 'edgeAtivo').mockResolvedValue(false);

  let e: Awaited<ReturnType<typeof c.empresa>>;
  let loja: string;
  let caixa: string;
  let p: Record<string, string>;
  beforeAll(async () => {
    c.agora('2027-01-19 10:40');
    e = await c.empresa([{ nome: 'Loja de teste', uf: 'SP' }]);
    [loja] = e.lojas;
    caixa = await c.id(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom) values ($1, $2, 'impressora', 'Caixa delivery', $3, 'local', 'cx', true) returning id`,
      [e.t, loja, `tok-${randomUUID()}`],
    );
    const cerveja = await e.prato('Cerveja long neck', { alcool: 'sim' });
    const xburger = await e.prato('X-burger');
    p = {
      cerveja,
      xburger,
      suco: await e.prato('Suco de laranja'),
      frango: await e.prato('Frango na cerveja', { alcool: 'sim' }),
      vinho: await e.prato('Vinho da casa'),
      semAlcool: await e.prato('Cerveja sem álcool', { alcool: 'nao' }),
      combo: await e.prato('Combo do happy hour', { leva: [xburger, cerveja] }),
    };
  });
  afterEach(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    await c.q(`delete from delivery_config where tenant_id = $1`, [e.t]);
  });
  afterAll(async () => {
    semServidor.mockRestore();
    await c.fechar();
  });

  interface Item {
    produto?: string | null;
    nome: string;
    escolhas?: { tipo: string; nome: string; produto?: string }[];
  }
  async function pedido(itens: Item[], o: { tipo?: string; canal?: string; semVenda?: boolean } = {}) {
    const comanda = o.semVenda ? null : await c.id(`insert into comanda (tenant_id, unidade_id, status, total, forma, senha) values ($1, $2, 'fechada', 60, 'pix', 30) returning id`, [e.t, loja]);
    for (const i of comanda ? itens : []) {
      const item = await c.id(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, $4, 1, 30) returning id`, [e.t, comanda, i.produto ?? null, i.nome]);
      for (const x of i.escolhas ?? [])
        await c.q(`insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, produto_ref_id) values ($1, $2, $3, $4, $5)`, [e.t, item, x.tipo, x.nome, x.produto ?? null]);
    }
    const id = await c.id(
      `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, numero, tipo, status, total, itens, comanda_id, cliente_nome, endereco, forma_pagamento, pago, criado_em)
       values ($1, $2, $3, '6214', 4830, $4, 'em_producao', 60, $5::jsonb, $6, 'Cliente de teste', 'Rua das Flores, 10', 'pix', true, '2027-01-19T13:30:00Z') returning id`,
      [e.t, loja, o.canal ?? 'cardapio', o.tipo ?? 'entrega', JSON.stringify(itens.map((i) => ({ produtoId: i.produto ?? null, descricao: i.nome, quantidade: 1, precoUnitario: 30 }))), comanda],
    );
    const [ped] = await c.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, id));
    return { id, comanda, ped };
  }
  type Pedido = Awaited<ReturnType<typeof pedido>>;

  const papel = async (): Promise<string> => {
    const linhas = await c.q(`select conteudo from impressao_job where tenant_id = $1`, [e.t]);
    await c.q(`delete from impressao_job where tenant_id = $1`, [e.t]);
    expect(linhas).toHaveLength(1);
    return linhas[0].conteudo;
  };
  /** As quatro vias do pedido, na ordem em que uma loja as imprime. */
  const asQuatro = async (x: Pedido): Promise<string[]> => {
    const vias: string[] = [];
    for (const imprimir of [
      () => (delivery as any).imprimirCupomCaixaExterno(e.t, x.ped),
      () => delivery.reimprimir(e.t, e.marina.colaboradorId, x.id, caixa),
      () =>
        (delivery as any).imprimirViasDaAlteracao(
          e.t, x.ped, { itens: [], endereco: { de: 'Rua das Flores, 10', para: 'Rua do Sol, 20', referencia: null }, taxa: null, troco: null }, new Set(), new Date('2027-01-19T13:40:00Z'), false,
        ),
      () => delivery.imprimirCupomEntregador(e.t, loja, x.id),
    ]) {
      await imprimir();
      vias.push(await papel());
    }
    return vias;
  };
  const semMarcas = (conteudo: string) => conteudo.split('\n').map((l) => l.replace(/^@[A-Z]+\d? ?/, '').trim());
  const pede = (conteudo: string) => semMarcas(conteudo).filter((l) => (PEDIR_DOCUMENTO as readonly string[]).includes(l));
  const nosDois = async (fazer: () => Promise<void>) => {
    for (const modo of ['nuvem', 'loja']) {
      if (modo === 'loja') process.env.EDGE_MODE = 'true';
      else delete process.env.EDGE_MODE;
      await fazer();
    }
  };

  it('com a cerveja, as quatro vias pedem o documento, na nuvem e no servidor da loja, em qualquer canal; cabe em 58 e em 80 mm', async () => {
    await nosDois(async () => {
      for (const canal of ['cardapio', 'ifood', '99food']) {
        const vias = await asQuatro(await pedido([{ produto: p.xburger, nome: 'X-burger' }, { produto: p.cerveja, nome: 'Cerveja long neck' }], { canal }));
        for (const via of vias) expect(pede(via)).toEqual([...PEDIR_DOCUMENTO]);
        for (const largura of [58, 80] as const) expect(noPapel(vias.map((conteudo) => ({ conteudo, largura })))).toHaveLength(4);
      }
    });
  });

  it('sem bebida alcoólica, a via sai byte a byte como antes: a comida com álcool, a cerveja sem álcool e a que ninguém marcou não pedem nada', async () => {
    const deAntes = { ...CUPOM_PERFIS_PADRAO.entregador, campos: CUPOM_PERFIS_PADRAO.entregador.campos.filter((x) => x.key !== 'documento') };
    expect(deAntes.campos).toHaveLength(CUPOM_PERFIS_PADRAO.entregador.campos.length - 1);
    await nosDois(async () => {
      for (const itens of [
        [{ produto: p.xburger, nome: 'X-burger' }, { produto: p.suco, nome: 'Suco de laranja' }],
        [{ produto: p.frango, nome: 'Frango na cerveja' }, { produto: p.semAlcool, nome: 'Cerveja sem álcool' }],
        [{ produto: p.vinho, nome: 'Vinho da casa' }, { produto: null, nome: 'Item sem produto' }],
        [{ produto: p.xburger, nome: 'X-burger', escolhas: [{ tipo: 'remover', nome: 'Cerveja long neck', produto: p.cerveja }] }],
      ]) {
        const x = await pedido(itens);
        const agora = await asQuatro(x);
        const comOModeloDeAntes = jest.replaceProperty(CUPOM_PERFIS_PADRAO, 'entregador', deAntes);
        const antes = await asQuatro(x);
        comOModeloDeAntes.restore();
        expect(agora).toEqual(antes);
        expect(agora.flatMap(pede)).toEqual([]);
      }
    });
  });

  it('o combo que leva a cerveja e a bebida escolhida na etapa também pedem; e o que a pessoa respondeu vence', async () => {
    const vias = async (itens: Item[]) => (await asQuatro(await pedido(itens))).map((v) => pede(v).length);
    expect(await vias([{ produto: p.combo, nome: 'Combo do happy hour' }])).toEqual([2, 2, 2, 2]);
    expect(await vias([{ produto: p.xburger, nome: 'X-burger', escolhas: [{ tipo: 'adicionar', nome: 'Cerveja long neck', produto: p.cerveja }] }])).toEqual([2, 2, 2, 2]);
    await c.q(`update produto set bebida_alcoolica = true where id = $1`, [p.vinho]);
    expect(await vias([{ produto: p.vinho, nome: 'Vinho da casa' }])).toEqual([2, 2, 2, 2]);
    await c.q(`update produto set bebida_alcoolica = null where id = $1`, [p.vinho]);
  });

  it('a retirada do cardápio digital pede; a do iFood, não; e o pedido ainda sem venda é lido pelos itens dele', async () => {
    const itens = [{ produto: p.cerveja, nome: 'Cerveja long neck' }];
    const linhas = async (o: { tipo?: string; canal?: string; semVenda?: boolean }) => {
      const x = await pedido(itens, o);
      return documentoDaVia(c.db, { tenantId: e.t, pedido: x.ped, comandaId: x.comanda, cupomLayout: null });
    };
    expect(await linhas({ tipo: 'retirada' })).toEqual([...PEDIR_DOCUMENTO]);
    expect(await linhas({ tipo: 'retirada', canal: 'ifood' })).toEqual([]);
    expect(await linhas({ semVenda: true })).toEqual([...PEDIR_DOCUMENTO]);
    expect(await documentoDaVia(c.db, { tenantId: e.t, pedido: null, comandaId: null, cupomLayout: null })).toEqual([]);
  });

  it('desligada na loja, nenhuma via pede; o modelo da loja só muda o lugar e o tamanho, e não esconde a linha', async () => {
    const x = await pedido([{ produto: p.cerveja, nome: 'Cerveja long neck' }]);
    const gravar = (layout: unknown, perfis: unknown = {}) =>
      c.q(`insert into delivery_config (tenant_id, unidade_id, cupom_layout, cupom_perfis) values ($1, null, $2::jsonb, $3::jsonb)`, [e.t, JSON.stringify(layout), JSON.stringify(perfis)]);
    await gravar({ rodape: 'Volte sempre', pedirDocumento: false });
    expect((await asQuatro(x)).flatMap(pede)).toEqual([]);
    expect(await delivery.getCupomPerfis(e.t, loja)).toMatchObject({ documentoLigado: false });
    await c.q(`delete from delivery_config where tenant_id = $1`, [e.t]);
    await gravar({}, { entregador: { campos: [{ key: 'documento', visivel: false, alinhamento: 'esquerda' }, { key: 'itens' }, { key: 'avisoFiscal' }] } });
    for (const via of await asQuatro(x)) {
      const l = semMarcas(via);
      expect(pede(via)).toEqual([...PEDIR_DOCUMENTO]);
      expect(l.indexOf(PEDIR_DOCUMENTO[0])).toBeLessThan(l.findIndex((t) => t.includes('Cerveja long neck')));
    }
    expect(await delivery.getCupomPerfis(e.t, loja)).toMatchObject({ documentoLigado: true });
  });

  it('sem conseguir ler, a via sai assim mesmo, e a falha fica no log', async () => {
    const x = await pedido([{ produto: p.cerveja, nome: 'Cerveja long neck' }]);
    const erros = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const quebrado = { execute: () => Promise.reject(new Error('caiu')) } as any;
    expect(await documentoDaVia(quebrado, { tenantId: e.t, pedido: x.ped, comandaId: x.comanda, cupomLayout: null })).toEqual([]);
    expect(erros).toHaveBeenCalledWith(expect.stringContaining('a via sai sem o "pedir documento": caiu'));
    erros.mockRestore();
  });
});
