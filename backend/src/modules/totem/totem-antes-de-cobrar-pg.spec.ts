import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as edge from '../../common/edge-ativo';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import { DRIZZLE } from '../../db/drizzle.module';
import * as schema from '../../db/schema';
import { DeliveryService } from '../delivery/delivery.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { FichasService } from '../fichas/fichas.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { MARCA_MESA, MARCA_VIAGEM, ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasExternaController } from '../vendas/vendas-externa.controller';
import { VendasService } from '../vendas/vendas.service';
import * as foraDeVenda from './fora-de-venda-no-totem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TOTEM ANTES DE COBRAR, E O PEDIDO QUE NASCE ANTES DO PAGAMENTO — contra Postgres (TEST_PG_URL), com os serviços de
// verdade.
//
// Pedido do dono (24/12/2026): "não quero ter mais transtornos com clientes". O pior deles foi o de 21/12: o totem cobrou
// R$ 103,00 e só depois o Regem recusou a venda. Aqui se prova que:
//  • a conferência responde, sem gravar nada, o mesmo que a venda responderia;
//  • com o servidor da loja parado o totem não cobra: a venda entraria, e a cozinha só saberia dela na volta;
//  • a venda repetida depois de uma queda da API chega à cozinha com os adicionais, e a chave de um pagamento que não
//    passou nunca é respondida como venda;
//  • o pedido pago no caixa, repetido pela fila do totem, é o MESMO, com a senha que está no papel do cliente, e a cozinha
//    sabe se é para comer na loja ou levar;
//  • o GoGeM recebe, por HTTP, os códigos que ele lê.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('totem-antes-de-cobrar-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o totem antes de cobrar (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edgeOriginal = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM: é com ela que o totem fala
    for (const tabela of [
      `edge_status (equipamento_id uuid primary key, tenant_id uuid not null, unidade_id uuid, versao text, estado text,
         ultimo_sync timestamptz, disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
         recebido_em timestamptz not null default now())`,
      `edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid,
         recebido_em timestamptz not null default now())`,
    ])
      await pool.query(`create table if not exists ${tabela}`).catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'movimento_estoque', 'comanda',
        'caixa_sessao', 'produto_pausa_estoque', 'complemento_opcao', 'complemento_grupo', 'produto_complemento', 'complemento_item', 'complemento', 'opcao',
        'produto', 'categoria_produto', 'edge_status', 'equipamento', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // ── a loja de teste ─────────────────────────────────────────────────────────────────────────
  // Lanche LT1 (R$ 20) com os adicionais AD1 "Bacon" (R$ 3) e AD2 "Queijo" (R$ 2); suco SU1 (R$ 8). Os dois vão para a
  // cozinha, que tem uma impressora.
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste totem antes de cobrar') returning id`))[0].id as string;
    empresas.push(t);
    const unidade = async (nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [t, nome]))[0].id as string;
    const u = await unidade('Loja de teste');
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerente','gerente') returning id`, [t]))[0].id as string;
    const gestor = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [t, funcao]))[0].id as string;
    const totem = (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1,$2,'totem','Totem de teste',$3,true) returning id`, [t, u, randomUUID()]))[0].id as string;
    await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, faz_producao, padrao) values ($1,$2,'impressora','Cozinha de teste',$3,true,true,true)`, [t, u, randomUUID()]);
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [t]))[0].id as string;
    const produto = async (codigo: string, nome: string, preco: number) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque)
         values ($1,$2,$3,$4,$5,true,false) returning id`,
        [t, codigo, nome, categoria, preco],
      ))[0].id as string;
    const lanche = await produto('LT1', 'Lanche de teste', 20);
    const suco = await produto('SU1', 'Suco de teste', 8);
    const bacon: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Bacon de teste', codigoPdv: 'AD1' });
    const queijo: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Queijo de teste', codigoPdv: 'AD2' });
    const extras: any = await produtos.criarComplemento(t, {
      nome: 'Adicionais de teste',
      regra: 'varias_com_repeticao',
      itens: [{ opcaoId: bacon.id, preco: 3 }, { opcaoId: queijo.id, preco: 2 }],
    });
    await produtos.setProdutoComplementos(t, lanche, [extras.id]);
    return { t, u, unidade, gestor, totem, lanche, suco, bacon: bacon.id as string };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  const linha = (codigoPdv: string, quantidade = 1, observacao?: string) => ({ codigoPdv, quantidade, ...(observacao ? { observacao } : {}) });
  const ctx = (l: Loja) => ({ unidadeId: l.u, equipamentoId: l.totem });
  const conferir = (l: Loja, itens: any[], totalCentavos: number, taxaServicoPct?: number) =>
    vendas.conferirVendaTotem(l.t, ctx(l), { itens, totalCentavos, taxaServicoPct } as any);
  const vender = (l: Loja, itens: any[], centavos: number, extra: any = {}) =>
    vendas.venderTotem(l.t, ctx(l), {
      idempotencyKey: randomUUID(),
      itens,
      pagamentos: [{ forma: 'credito', valor: centavos / 100 }],
      plataforma: 'GoGeM Totem',
      ...extra,
    } as any) as Promise<any>;
  const antesDePagar = (l: Loja, o: { chave?: string; forma?: string; itens?: any[]; totalCentavos?: number; consumo?: string } = {}) =>
    delivery.criarPedidoTotemRetido(l.t, ctx(l), {
      idempotencyKey: o.chave ?? randomUUID(),
      formaPagamento: o.forma ?? 'dinheiro',
      itens: o.itens ?? [linha('LT1')],
      totalCentavos: o.totalCentavos,
      consumo: o.consumo,
    }) as Promise<any>;
  const recusaDe = (p: Promise<any>) =>
    p.then(
      () => {
        throw new Error('devia ter sido recusado');
      },
      (e: any) => ({ status: e?.getStatus?.(), corpo: e?.getResponse?.() }),
    );
  /** Tudo o que uma venda deixa no banco. */
  async function gravado(l: Loja) {
    const conta = async (tabela: string) => Number((await q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [l.t]))[0].n);
    return {
      vendas: await conta('comanda'),
      pedidos: await conta('pedido_externo'),
      senhas: await conta('senha_contador'),
      cozinha: await conta('producao_pedido'),
      impressos: await conta('impressao_job'),
      caixa: await conta('lancamento_caixa'),
      estoque: await conta('movimento_estoque'),
    };
  }
  const NADA = { vendas: 0, pedidos: 0, senhas: 0, cozinha: 0, impressos: 0, caixa: 0, estoque: 0 };
  /** O servidor da loja, com a última batida e desde quando o sincronismo dele falha (em minutos atrás). */
  async function servidor(l: Loja, s: { batidaHa: number; falhandoHa?: number; erro?: string; unidade?: string | null }) {
    const u = s.unidade === undefined ? l.u : s.unidade;
    const id = (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1,$2,'servidor_local','Servidor de teste',$3,true) returning id`, [l.t, u, randomUUID()]))[0].id as string;
    const falhando = s.falhandoHa == null ? null : new Date(Date.now() - s.falhandoHa * 60_000).toISOString();
    await q(
      `insert into edge_status (equipamento_id, tenant_id, unidade_id, saude, erro, recebido_em) values ($1,$2,$3,$4::jsonb,$5, now() - make_interval(secs => $6))`,
      [id, l.t, u, JSON.stringify({ syncFalhandoDesde: falhando }), s.erro ?? null, s.batidaHa * 60],
    );
    return {
      revogar: () => q(`update equipamento set ativo = false where id = $1`, [id]),
      batidaHa: (min: number) => q(`update edge_status set recebido_em = now() - make_interval(secs => $2) where equipamento_id = $1`, [id, min * 60]),
    };
  }
  /** O que a cozinha recebe de uma venda: o cartão do KDS, os itens dele e as vias impressas. */
  async function naCozinha(comandaId: string) {
    const cartoes = await q(`select id, consumo, senha, senha_prefixo as prefixo from producao_pedido where comanda_id = $1`, [comandaId]);
    const itens = await q(
      `select i.descricao, i.quantidade::float8 as quantidade, i.complementos_texto as adicionais, i.observacao
         from producao_pedido_item i join producao_pedido p on p.id = i.pedido_id
        where p.comanda_id = $1 order by i.descricao`,
      [comandaId],
    );
    const vias = await q(`select conteudo from impressao_job where comanda_id = $1 and via = 'producao' order by criado_em`, [comandaId]);
    return { cartoes, itens, vias: vias.map((v: any) => String(v.conteudo).split('\n')) };
  }

  // ── a conferência ───────────────────────────────────────────────────────────────────────────
  it('o carrinho que viraria venda confere, e nada é gravado', async () => {
    const l = await loja();
    expect(await conferir(l, [linha('LT1', 2), linha('AD1', 2)], 4600)).toEqual({ confere: true, totalCentavos: 4600, pausados: [] });
    expect(await gravado(l)).toEqual(NADA);
  });

  it('total que não é o do cadastro: diz os dois valores, antes de cobrar', async () => {
    const l = await loja();
    expect(await conferir(l, [linha('LT1', 2), linha('AD1', 2)], 4000)).toEqual({
      confere: false,
      code: 'TOTAL_DIFERENTE_DO_COBRADO',
      message: 'O totem cobraria R$ 40,00 e a venda dá R$ 46,00 pelo cadastro do Regem. Nada foi cobrado.',
    });
    expect(await gravado(l)).toEqual(NADA);
  });

  it('item que saiu do cadastro, ou sem código: diz qual', async () => {
    const l = await loja();
    expect(await conferir(l, [linha('LT1'), linha('ZZ9')], 2000)).toMatchObject({
      confere: false,
      code: 'CODIGO_NAO_ENCONTRADO',
      message: expect.stringContaining('ZZ9'),
    });
    expect(await conferir(l, [linha('  ')], 2000)).toMatchObject({ confere: false, code: 'ITEM_SEM_CODIGO' });
    await q(`update produto set deleted_at = now() where id = $1`, [l.suco]);
    expect(await conferir(l, [linha('SU1')], 800)).toMatchObject({ confere: false, code: 'CODIGO_NAO_ENCONTRADO' });
    expect(await gravado(l)).toEqual(NADA);
  });

  // A regra que sustenta tudo: conferiu, a venda entra; não conferiu, a venda seria recusada pelo mesmo motivo.
  it('a conferência e a venda respondem o mesmo em todo carrinho', async () => {
    const l = await loja();
    const carrinhos: [any[], number][] = [
      [[linha('LT1')], 2000],
      [[linha('LT1')], 1999],
      [[linha('LT1')], 2001],
      [[linha('LT1', 2), linha('AD1', 2)], 4600],
      [[linha('LT1', 2), linha('AD1', 2)], 4300],
      [[linha('LT1'), linha('AD1'), linha('AD1'), linha('AD2'), linha('SU1', 3)], 5200],
      [[linha('LT1', 0.5)], 1000],
      [[linha('AD1'), linha('LT1')], 2300], // o adicional antes do produto
      [[linha('SU1'), linha('AD1')], 1100], // adicional que não é deste produto
      [[linha('LT1'), linha('ZZ9')], 2000],
      [[linha('')], 2000],
    ];
    const respostas: boolean[] = [];
    for (const [itens, centavos] of carrinhos) {
      const conferido: any = await conferir(l, itens, centavos);
      const vendido = await vender(l, itens, centavos).then(
        (r) => ({ confere: true, total: Math.round(r.total * 100) }),
        (e) => ({ confere: false, code: e?.getResponse?.()?.code }),
      );
      expect(vendido).toEqual(
        conferido.confere ? { confere: true, total: conferido.totalCentavos } : { confere: false, code: conferido.code },
      );
      respostas.push(conferido.confere);
    }
    expect(respostas).toEqual([true, false, false, true, false, true, true, false, false, false, false]);
  });

  it('com taxa de serviço, a conta é a da venda', async () => {
    const l = await loja();
    expect(await conferir(l, [linha('LT1')], 2200, 10)).toMatchObject({ confere: true });
    expect(await conferir(l, [linha('LT1')], 2000, 10)).toMatchObject({ confere: false, code: 'TOTAL_DIFERENTE_DO_COBRADO' });
    expect((await vender(l, [linha('LT1')], 2200, { taxaServicoPct: 10 })).total).toBe(22);
  });

  it('o que a loja tirou do totem agora vai em `pausados`: é aviso, e a venda não é recusada por isso', async () => {
    const l = await loja();
    const carrinho = [linha('LT1'), linha('AD1'), linha('SU1')];
    const pausados = async () => {
      const r: any = await conferir(l, carrinho, 3100);
      expect(r.confere).toBe(true);
      return r.pausados.sort();
    };
    const pausar = (canais: string[]) => q(`update produto set canais_pausados = $2::jsonb where id = $1`, [l.lanche, JSON.stringify(canais)]);
    const semEstoque = (unidadeId: string, pausado: boolean) =>
      q(
        `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado) values ($1,$2,$3,$4,$5)
         on conflict (produto_id, unidade_id) do update set pausado = excluded.pausado`,
        [randomUUID(), l.t, l.suco, unidadeId, pausado],
      );

    expect(await pausados()).toEqual([]);
    await pausar(['ifood', '99food']); // pausado em outro canal: no totem continua
    expect(await pausados()).toEqual([]);
    await pausar(['ifood', 'gogem']);
    expect(await pausados()).toEqual(['LT1']);
    await pausar([]);

    await semEstoque(await l.unidade('Outra loja'), true); // acabou na outra loja: nesta, não
    expect(await pausados()).toEqual([]);
    await semEstoque(l.u, true);
    expect(await pausados()).toEqual(['SU1']);
    await semEstoque(l.u, false);

    await q(`update opcao set esgotado = true where id = $1`, [l.bacon]);
    expect(await pausados()).toEqual(['AD1']);
    await q(`update produto set disponivel_cardapio = false where id = $1`, [l.lanche]);
    expect(await pausados()).toEqual(['AD1', 'LT1']);

    // Quem já pagou recebe o que comprou.
    expect((await vender(l, carrinho, 3100)).total).toBe(31);
  });

  it('falha nossa não vira recusa: sem ler os pausados, confere; sem ler o cadastro, a falha sobe', async () => {
    const l = await loja();
    jest.spyOn(foraDeVenda, 'foraDeVendaNoTotem').mockRejectedValueOnce(new Error('banco fora'));
    expect(await conferir(l, [linha('LT1')], 2000)).toEqual({ confere: true, totalCentavos: 2000, pausados: [] });
    jest.spyOn(vendas, 'itensDoTotem').mockRejectedValueOnce(new Error('banco fora'));
    await expect(conferir(l, [linha('LT1')], 2000)).rejects.toThrow('banco fora');
  });

  // ── o servidor da loja parado ───────────────────────────────────────────────────────────────
  // Em 40 dias, ele ficou mais de 10 minutos sem sinal ao menos seis vezes no horário de venda, três delas por mais de uma hora.
  // A venda entra na nuvem do mesmo jeito, e o papel da cozinha só sai quando ele volta: o cliente paga e fica esperando.
  const LT1 = [linha('LT1')];
  const confere = { confere: true, totalCentavos: 2000, pausados: [] };

  it('com o servidor da loja parado, não cobra: 503 com o motivo, e nada é gravado', async () => {
    const l = await loja();
    const s = await servidor(l, { batidaHa: 12 });
    expect(await recusaDe(conferir(l, LT1, 2000))).toEqual({
      status: 503,
      corpo: {
        statusCode: 503,
        error: 'Service Unavailable',
        message:
          'O servidor da loja não recebe há 12 min: o pedido pago agora só chegaria à cozinha quando ele voltasse. Nada foi cobrado. Se a loja já trabalha sem ele, use "Revogar" em Configurações › Equipamentos.',
      },
    });
    expect(await gravado(l)).toEqual(NADA);

    // Quem já pagou não é recusado; e o carrinho que nunca entraria diz por quê, em vez de "tente de novo".
    expect((await vender(l, LT1, 2000)).total).toBe(20);
    expect(await conferir(l, LT1, 1900)).toMatchObject({ confere: false, code: 'TOTAL_DIFERENTE_DO_COBRADO' });

    await s.batidaHa(0);
    expect(await conferir(l, LT1, 2000)).toEqual(confere);
  });

  const HORA = 60;
  const DIA = 24 * HORA;
  it.each([
    ['bate a cada minuto', { batidaHa: 1 }, null],
    ['uma volta falhou', { batidaHa: 4 }, null],
    ['duas voltas falharam', { batidaHa: 6 }, 6],
    ['desligado desde ontem', { batidaHa: 25 * HORA }, 25 * HORA],
    ['a loja deixou de usar', { batidaHa: 8 * DIA }, null],
    ['de toda a empresa (sem loja)', { batidaHa: 12, unidade: null }, 12],
    ['bate, mas não recebe há 20 min', { batidaHa: 1, falhandoHa: 20, erro: 'pull HTTP 500: falhou' }, 20],
    ['bate, e a falha começou agora', { batidaHa: 1, falhandoHa: 3, erro: 'fetch failed' }, null],
    ['bate e recebe: o que falha é o envio', { batidaHa: 1, falhandoHa: 200, erro: 'push HTTP 502: falhou' }, null],
    ['bate e recebe: o envio está adiado', { batidaHa: 1, falhandoHa: 200, erro: 'envio adiado 30 ciclos seguidos — comanda: em curso' }, null],
    ['o envio falhava e o servidor parou', { batidaHa: 12, falhandoHa: 200, erro: 'push HTTP 502: falhou' }, 12],
  ])('servidor da loja: %s', async (_caso, situacao, paradoHa) => {
    const l = await loja();
    await servidor(l, situacao);
    expect(await edge.servidorDaLojaParadoHa(db, l.t, l.u)).toBe(paradoHa);
    if (paradoHa == null) expect(await conferir(l, LT1, 2000)).toEqual(confere);
    else expect((await recusaDe(conferir(l, LT1, 2000))).status).toBe(503);
  });

  it('o servidor de outra loja e o revogado não contam; com dois, basta um recebendo', async () => {
    const l = await loja();
    await servidor(l, { batidaHa: 12, unidade: await l.unidade('Outra loja') });
    expect(await conferir(l, LT1, 2000)).toEqual(confere);

    const antigo = await servidor(l, { batidaHa: 12 });
    expect((await recusaDe(conferir(l, LT1, 2000))).status).toBe(503);
    const novo = await servidor(l, { batidaHa: 1 });
    expect(await conferir(l, LT1, 2000)).toEqual(confere);

    await novo.batidaHa(7); // os dois parados: vale o que recebeu por último
    expect(await edge.servidorDaLojaParadoHa(db, l.t, l.u)).toBe(7);
    await novo.revogar();
    expect(await edge.servidorDaLojaParadoHa(db, l.t, l.u)).toBe(12);
    await antigo.revogar();
    expect(await conferir(l, LT1, 2000)).toEqual(confere);
  });

  it('sem conseguir ler a situação do servidor, confere: falha nossa não segura a venda', async () => {
    const l = await loja();
    await servidor(l, { batidaHa: 12 });
    jest.spyOn(edge, 'servidorDaLojaParadoHa').mockRejectedValueOnce(new Error('banco fora'));
    expect(await conferir(l, LT1, 2000)).toEqual(confere);
  });

  // ── a venda repetida ────────────────────────────────────────────────────────────────────────
  it('a API caiu entre a venda e a cozinha: a repetição refaz o pedido da cozinha com os adicionais que o cliente pagou', async () => {
    const l = await loja();
    const chave = randomUUID();
    const pedir = () =>
      vender(l, [linha('LT1', 1, 'sem cebola'), linha('AD1'), linha('AD1'), linha('SU1', 2)], 4200, { idempotencyKey: chave, consumo: 'viagem' });
    const r1 = await pedir();
    const pronto = await naCozinha(r1.comandaId);
    expect(pronto.itens).toEqual([
      { descricao: 'Lanche de teste', quantidade: 1, adicionais: '+ 2x Bacon de teste', observacao: 'sem cebola' },
      { descricao: 'Suco de teste', quantidade: 2, adicionais: null, observacao: null },
    ]);
    // A venda gravou e o processo caiu antes de a cozinha receber.
    await q('delete from impressao_job where comanda_id = $1', [r1.comandaId]);
    await q('delete from producao_pedido where comanda_id = $1', [r1.comandaId]);

    const r2 = await pedir();
    expect(r2).toMatchObject({ comandaId: r1.comandaId, senha: r1.senha, senhaPrefixo: 'T', idempotente: true });
    const refeito = await naCozinha(r1.comandaId);
    expect(refeito.itens).toEqual(pronto.itens);
    expect(refeito.cartoes).toHaveLength(1);
    expect(refeito.cartoes[0]).toMatchObject({ consumo: 'viagem', senha: r1.senha, prefixo: 'T' });
    expect(refeito.vias).toHaveLength(1);
    expect(refeito.vias[0]).toEqual(expect.arrayContaining([MARCA_VIAGEM, '1x Lanche de teste', '@B   + 2X BACON DE TESTE', '  ** OBS: SEM CEBOLA', '2x Suco de teste']));
  });

  it('a chave de um pagamento que não passou nunca volta como venda: 409 com o código, e a cozinha não recebe', async () => {
    const l = await loja();
    const chave = randomUUID();
    await vendas.registrarFalhaTotem(l.t, ctx(l), { idempotencyKey: chave, itens: [linha('LT1')], motivo: 'Cartão recusado' } as any);
    const { status, corpo } = await recusaDe(vender(l, [linha('LT1')], 2000, { idempotencyKey: chave }));
    expect(status).toBe(409);
    expect(corpo).toMatchObject({ code: 'PAGAMENTO_REGISTRADO_COMO_FALHA', message: expect.stringContaining('Cartão recusado') });
    expect(await q(`select status from comanda where tenant_id = $1`, [l.t])).toEqual([{ status: 'falha' }]);
    expect(await gravado(l)).toMatchObject({ vendas: 1, cozinha: 0, impressos: 0, caixa: 0 });
  });

  // ── o pedido que nasce antes do pagamento ───────────────────────────────────────────────────
  it('a fila do totem repete o pedido pago no caixa: é o mesmo, com a senha do papel do cliente', async () => {
    const l = await loja();
    const chave = randomUUID();
    const primeiro = await antesDePagar(l, { chave });
    expect(primeiro).toMatchObject({ senha: 1, senhaPrefixo: 'T' });
    for (let i = 0; i < 2; i++) expect(await antesDePagar(l, { chave })).toMatchObject({ id: primeiro.id, senha: 1, senhaPrefixo: 'T' });
    // O próximo cliente leva a senha 2: a repetição não gastou número.
    expect(await antesDePagar(l)).toMatchObject({ senha: 2, senhaPrefixo: 'T' });
    expect(await gravado(l)).toMatchObject({ pedidos: 2 });
  });

  it('as duas chamadas da mesma chave ao mesmo tempo: um pedido, e as duas respondem a senha gravada', async () => {
    const l = await loja();
    const chave = randomUUID();
    const [a, b] = await Promise.all([antesDePagar(l, { chave }), antesDePagar(l, { chave })]);
    expect(b.id).toBe(a.id);
    expect(b.senha).toBe(a.senha);
    const [gravada] = await q(`select display_id from pedido_externo where tenant_id = $1`, [l.t]);
    expect(String(a.senha)).toBe(gravada.display_id);
    expect(await gravado(l)).toMatchObject({ pedidos: 1 });
  });

  it('no cartão, o pedido encerrado não é cobrado de novo; o que ainda espera responde igual', async () => {
    const l = await loja();
    const abrir = (chave: string) => antesDePagar(l, { chave, forma: 'cartao', totalCentavos: 2000 });
    const [esperando, cancelado, vendido] = [randomUUID(), randomUUID(), randomUUID()];

    const p = await abrir(esperando);
    expect(await abrir(esperando)).toMatchObject({ id: p.id, senha: p.senha, senhaPrefixo: 'T' });

    await q(`update pedido_externo set status = 'cancelado' where id = $1`, [(await abrir(cancelado)).id]);
    await expect(abrir(cancelado)).rejects.toThrow('Este pedido foi cancelado — refaça o pedido no totem.');

    await delivery.liberarPagamentoTotem(l.t, ctx(l), (await abrir(vendido)).id, [{ forma: 'credito', valor: 20 }]);
    await expect(abrir(vendido)).rejects.toThrow('Este pedido já foi pago — não pague de novo, fale com um atendente.');

    // Pago e depois cancelado: o que vale é o fim, e o cliente refaz.
    await q(`update pedido_externo set status = 'cancelado' where tenant_id = $1 and external_id = $2`, [l.t, vendido]);
    await expect(abrir(vendido)).rejects.toThrow('Este pedido foi cancelado — refaça o pedido no totem.');
  });

  it('no cartão, total diferente do cadastro barra o pedido antes da senha e da cobrança', async () => {
    const l = await loja();
    const itens = [linha('LT1'), linha('AD1')];
    const { status, corpo } = await recusaDe(antesDePagar(l, { forma: 'cartao', itens, totalCentavos: 2000 }));
    expect(status).toBe(400);
    expect(corpo).toEqual({
      code: 'TOTAL_DIFERENTE_DO_COBRADO',
      message: 'O totem cobraria R$ 20,00 e a venda dá R$ 23,00 pelo cadastro do Regem. Nada foi cobrado.',
    });
    expect(await gravado(l)).toEqual(NADA);
    expect(await antesDePagar(l, { forma: 'pix', itens, totalCentavos: 2300 })).toMatchObject({ senha: 1, senhaPrefixo: 'T' });
    // Totem antigo, que não manda o total: segue como antes, com o total do cadastro.
    expect(Number((await antesDePagar(l, { forma: 'cartao', itens })).total)).toBe(23);
  });

  it('no dinheiro, quem cobra é o caixa pelo cadastro: o total do totem não barra o pedido', async () => {
    const l = await loja();
    const p = await antesDePagar(l, { itens: [linha('LT1'), linha('AD1')], totalCentavos: 2000 });
    expect(Number(p.total)).toBe(23);
    expect(p).toMatchObject({ senha: 1, senhaPrefixo: 'T' });
  });

  it.each([
    ['viagem', MARCA_VIAGEM],
    ['local', MARCA_MESA],
  ])('pago no caixa ou na maquininha, "%s" chega à venda, ao cartão do KDS e ao alto da via da cozinha', async (consumo, marca) => {
    const l = await loja();
    const itens = [linha('LT1', 1, 'sem cebola'), linha('AD1')];
    const noCaixa = await antesDePagar(l, { consumo, itens });
    const [atual] = await q(`select comanda_id from pedido_externo where id = $1`, [noCaixa.id]);
    const doCaixa = atual.comanda_id ?? ((await delivery.aceitar(l.t, l.gestor, noCaixa.id)) as any).comandaId;
    const retido = await antesDePagar(l, { consumo, itens, forma: 'cartao', totalCentavos: 2300 });
    const doCartao = (await delivery.liberarPagamentoTotem(l.t, ctx(l), retido.id, [{ forma: 'credito', valor: 23 }]) as any).comandaId;

    for (const [comandaId, senha] of [[doCaixa, noCaixa.senha], [doCartao, retido.senha]]) {
      expect(await q(`select consumo, senha, senha_prefixo as prefixo from comanda where id = $1`, [comandaId])).toEqual([{ consumo, senha, prefixo: 'T' }]);
      const { cartoes, itens: doCartaoDoKds, vias } = await naCozinha(comandaId);
      expect(cartoes).toEqual([expect.objectContaining({ consumo, senha, prefixo: 'T' })]);
      expect(doCartaoDoKds).toEqual([{ descricao: 'Lanche de teste', quantidade: 1, adicionais: '+ Bacon de teste', observacao: 'sem cebola' }]);
      expect(vias).toHaveLength(1);
      expect(vias[0].slice(0, 2)).toEqual(['*** PRODUCAO ***', marca]);
    }
  });

  it('sem a escolha no totem, a via da cozinha sai sem a linha', async () => {
    const l = await loja();
    const p = await antesDePagar(l, { forma: 'cartao', totalCentavos: 2000 });
    const venda: any = await delivery.liberarPagamentoTotem(l.t, ctx(l), p.id, [{ forma: 'credito', valor: 20 }]);
    const { cartoes, vias } = await naCozinha(venda.comandaId);
    expect(cartoes[0].consumo).toBeNull();
    expect(vias[0]).not.toContain(MARCA_MESA);
    expect(vias[0]).not.toContain(MARCA_VIAGEM);
  });

  it('na Retirada, o pedido do totem ainda não pago mostra a senha que está no papel do cliente', async () => {
    const l = await loja();
    const p = await antesDePagar(l, { forma: 'cartao', totalCentavos: 2000 });
    const { pedidos } = (await delivery.listarRetirada(l.t, l.u)) as any;
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]).toMatchObject({ id: p.id, comandaId: null, pago: false, senha: p.senha, senhaPrefixo: 'T' });
  });

  // ── por HTTP, como o GoGeM chama ────────────────────────────────────────────────────────────
  describe('por HTTP, com o guard, a validação e o filtro de erro da API', () => {
    let app: INestApplication;
    let l: Loja;
    let base = '';

    beforeAll(async () => {
      l = await loja();
      const equipamentos = {
        validarToken: async (token: string) =>
          token === 'credencial-do-gogem' ? { id: l.totem, tenantId: l.t, unidadeId: l.u, tipo: 'servidor_local', ativo: true, integrador: 'gogem' } : null,
        notarIntegrador: async () => undefined,
      };
      class ModuloDeTeste {}
      app = await NestFactory.create(
        {
          module: ModuloDeTeste,
          controllers: [VendasExternaController],
          providers: [
            { provide: VendasService, useValue: vendas },
            { provide: EquipamentoService, useValue: equipamentos },
            { provide: DRIZZLE, useValue: db },
          ],
        },
        { logger: false, abortOnError: false },
      );
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
      app.useGlobalFilters(new TelemetriaExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
      await app.listen(0, '127.0.0.1');
      base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/vendas`;
    });
    afterAll(async () => {
      await app?.close();
    });

    const chamar = async (rota: string, corpo: unknown, token: string | null = 'credencial-do-gogem') => {
      const r = await fetch(`${base}/${rota}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-integrador': 'gogem', ...(token ? { 'x-sync-token': token } : {}) },
        body: JSON.stringify(corpo),
      });
      return { status: r.status, corpo: (await r.json()) as any };
    };

    it('a conferência responde 200, tanto o sim quanto o não', async () => {
      expect(await chamar('externa-pdv/conferir', { itens: [linha('LT1'), linha('AD1')], totalCentavos: 2300 })).toEqual({
        status: 200,
        corpo: { confere: true, totalCentavos: 2300, pausados: [] },
      });
      const nao = await chamar('externa-pdv/conferir', { itens: [linha('LT1'), linha('AD1')], totalCentavos: 2000 });
      expect(nao.status).toBe(200);
      expect(nao.corpo).toEqual({ confere: false, code: 'TOTAL_DIFERENTE_DO_COBRADO', message: expect.stringContaining('R$ 23,00') });
    });

    it('servidor da loja parado: 503 no formato que o GoGeM lê como "o Regem não atende agora"', async () => {
      const s = await servidor(l, { batidaHa: 3 * HORA + 40 });
      expect(await chamar('externa-pdv/conferir', { itens: [linha('LT1')], totalCentavos: 2000 })).toEqual({
        status: 503,
        corpo: expect.objectContaining({ statusCode: 503, message: expect.stringContaining('não recebe há 3 h:') }),
      });
      await s.revogar();
      expect((await chamar('externa-pdv/conferir', { itens: [linha('LT1')], totalCentavos: 2000 })).status).toBe(200);
    });

    it('sem a credencial, 401; corpo errado, 400', async () => {
      expect((await chamar('externa-pdv/conferir', { itens: [linha('LT1')], totalCentavos: 2000 }, null)).status).toBe(401);
      expect((await chamar('externa-pdv/conferir', { itens: [], totalCentavos: 2000 })).status).toBe(400);
      expect((await chamar('externa-pdv/conferir', { itens: [linha('LT1')] })).status).toBe(400);
    });

    it('as recusas da venda chegam com o código e o texto que o GoGeM lê', async () => {
      const corpo = (valor: number, idempotencyKey = randomUUID(), itens = [linha('LT1')]) => ({ idempotencyKey, itens, pagamentos: [{ forma: 'credito', valor }] });
      const recusa = (r: { status: number; corpo: any }) => [r.status, r.corpo.code, typeof r.corpo.message];
      expect(recusa(await chamar('externa-pdv', corpo(19)))).toEqual([400, 'TOTAL_DIFERENTE_DO_COBRADO', 'string']);
      expect(recusa(await chamar('externa-pdv', corpo(20, undefined, [linha('ZZ9')])))).toEqual([400, 'CODIGO_NAO_ENCONTRADO', 'string']);
      const chave = randomUUID();
      expect((await chamar('externa-pdv/falha', { idempotencyKey: chave, itens: [linha('LT1')], motivo: 'Cartão recusado' })).status).toBe(201);
      expect(recusa(await chamar('externa-pdv', corpo(20, chave)))).toEqual([409, 'PAGAMENTO_REGISTRADO_COMO_FALHA', 'string']);
      expect(await chamar('externa-pdv', corpo(20))).toMatchObject({ status: 201, corpo: { senha: 1, senhaPrefixo: 'T', total: 20 } });
    });
  });
});
