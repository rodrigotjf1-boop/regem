import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { CashbackService } from '../cashback/cashback.service';
import { cashbackDoPedido } from '../cashback/vales-do-pedido';
import { FiscalService } from '../fiscal/fiscal.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { precoAnunciado } from '../../common/preco-promocional';
import { CardapioService } from './cardapio.service';
import { cupomDeFreteSemEfeito, freteDaConsulta } from './regras-do-cupom';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MOTOR DE BENEFÍCIOS DO FECHAMENTO — auditoria de Promoções R1b (06/12/2026), frente B.
//
// · PROMO-R1-28: vales de R$ 10 e R$ 20 numa compra de R$ 10 — o motor oferecia R$ 30, o total abatia R$ 10 e os DOIS vales
//   ficavam usados; com um cupom que já cobria a compra inteira, o vale de R$ 12 também era gasto. Agora só os vales necessários
//   entram, com quanto cada um abate, e o consumo marca exatamente esses.
// · PROMO-R1-44: pedido de R$ 20, cupom de R$ 15, saldo de R$ 10 e limite de combinação de R$ 8 — o motor recusava o cupom
//   comparando o saldo INTEIRO (R$ 10) com o limite; com o cupom, o pedido usaria só R$ 5. Agora compara o que seria usado.
// · PROMO-R1-45: a retirada com o cupom de frete grátis de uso único gastava o uso sem dar nada — a entrega seguinte ouvia
//   "Este cupom esgotou". Agora o uso só é reservado quando o cupom tira uma taxa de entrega que existe; a prévia e a
//   sugestão seguem a mesma régua.
// · PROMO-R1-33: preço de R$ 30, promocional de R$ 20 e uma variação obrigatória de R$ 35 — o cardápio anunciava "de R$ 30 por
//   R$ 20" e o fechamento cobrava R$ 35 (a promoção do produto não vale na variação). Agora o anúncio sai das variações: o
//   menor preço delas, sem "de" — o mesmo que se cobra.
//
// As regras puras sem banco; o fechamento contra o Postgres (TEST_PG_URL), com os serviços de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('beneficios-do-fechamento-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

describe('os vales que entram no pedido (sem banco) — PROMO-R1-28', () => {
  const vale = (id: string, valor: number, criadoEm = '2026-11-01T12:00:00Z') => ({ id, descricao: `Vale ${id}`, valor: String(valor), criadoEm });

  it('compra de R$ 10 com vales de R$ 10 e R$ 20: só o de R$ 10 entra (antes, os dois, com R$ 30 oferecidos)', () => {
    const r = cashbackDoPedido(1000, [vale('a', 20), vale('b', 10)], 0);
    expect(r).toEqual({ saldoUsado: 0, vales: [{ id: 'b', descricao: 'Vale b', valor: 10, abatido: 10 }], desconto: 10 });
  });

  it('o cupom já cobriu a compra (base zero): nenhum vale entra', () => {
    expect(cashbackDoPedido(0, [vale('a', 12)], 5000)).toEqual({ saldoUsado: 0, vales: [], desconto: 0 });
  });

  it('o vale que cabe inteiro primeiro, depois o saldo em R$; o vale maior que o resto fica com o cliente', () => {
    const r = cashbackDoPedido(1500, [vale('a', 20), vale('b', 10)], 5000);
    expect(r).toEqual({ saldoUsado: 5, vales: [{ id: 'b', descricao: 'Vale b', valor: 10, abatido: 10 }], desconto: 15 });
  });

  it('sem saldo para o resto: o MENOR vale que sobrou abate só o que falta', () => {
    const r = cashbackDoPedido(1500, [vale('a', 30), vale('b', 10), vale('c', 20)], 0);
    expect(r.vales).toEqual([
      { id: 'b', descricao: 'Vale b', valor: 10, abatido: 10 },
      { id: 'c', descricao: 'Vale c', valor: 20, abatido: 5 },
    ]);
    expect(r.desconto).toBe(15);
  });

  it('do maior para o menor enquanto cabem inteiros; empate pelo mais antigo e depois pelo id (ordem total)', () => {
    const r = cashbackDoPedido(2500, [vale('z', 10, '2026-11-02T00:00:00Z'), vale('y', 10, '2026-11-01T00:00:00Z'), vale('x', 15)], 0);
    expect(r.vales.map((v) => [v.id, v.abatido])).toEqual([
      ['x', 15],
      ['y', 10],
    ]);
    const empate = cashbackDoPedido(1000, [vale('q', 10), vale('p', 10)], 0);
    expect(empate.vales.map((v) => v.id)).toEqual(['p']);
  });

  it('vale de valor zero ou negativo (dado antigo) nunca entra; o desconto nunca passa da base', () => {
    const r = cashbackDoPedido(800, [vale('a', 0), vale('b', -5), vale('c', 3), vale('d', 4)], 300);
    expect(r.vales.map((v) => v.id)).toEqual(['d', 'c']);
    expect(r.saldoUsado).toBe(1);
    expect(r.desconto).toBe(8);
    expect(cashbackDoPedido(1000, [], 999_999).desconto).toBe(10);
  });
});

describe('o cupom de frete sem efeito (sem banco) — PROMO-R1-45', () => {
  it('na retirada não vale; na entrega, só com taxa maior que zero; sem saber o tipo ou a taxa, segue valendo', () => {
    expect(cupomDeFreteSemEfeito('retirada', null)).toBe('Este cupom é de frete grátis: vale só na entrega.');
    expect(cupomDeFreteSemEfeito('entrega', 0)).toBe('A entrega deste pedido já sai sem taxa: o cupom de frete grátis fica para outro pedido.');
    expect(cupomDeFreteSemEfeito('entrega', 7)).toBeNull();
    expect(cupomDeFreteSemEfeito('entrega', null)).toBeNull();
    expect(cupomDeFreteSemEfeito(null, 0)).toBeNull();
  });

  it('o que a tela manda: tipo e taxa certos; o resto vira "não se sabe" (a tela antiga segue como antes)', () => {
    expect(freteDaConsulta('retirada', '7')).toEqual({ tipo: 'retirada', taxa: null });
    expect(freteDaConsulta('entrega', '7,5')).toEqual({ tipo: 'entrega', taxa: 7.5 });
    expect(freteDaConsulta('entrega', 0)).toEqual({ tipo: 'entrega', taxa: 0 });
    expect(freteDaConsulta('entrega', '-1')).toEqual({ tipo: 'entrega', taxa: null });
    expect(freteDaConsulta('entrega', 'abc')).toEqual({ tipo: 'entrega', taxa: null });
    expect(freteDaConsulta(undefined, undefined)).toEqual({ tipo: null, taxa: null });
    expect(freteDaConsulta('mesa', '5')).toEqual({ tipo: null, taxa: null });
  });
});

describe('o preço anunciado (sem banco) — PROMO-R1-33', () => {
  it('com variação ativa: o menor preço dela, sem "de" (a promoção do produto não vale na variação)', () => {
    expect(precoAnunciado('30', '20', ['35'])).toEqual({ preco: 35, precoDe: null });
    expect(precoAnunciado('30', '20', ['40', '32.5', 'x'])).toEqual({ preco: 32.5, precoDe: null });
  });
  it('sem variação: a promoção que vale, como antes', () => {
    expect(precoAnunciado('30', '20')).toEqual({ preco: 20, precoDe: 30 });
    expect(precoAnunciado('30', '20', [])).toEqual({ preco: 20, precoDe: 30 });
    expect(precoAnunciado('15', '20', [])).toEqual({ preco: 15, precoDe: null });
  });
});

descrever('o motor de benefícios no fechamento (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, _u: any, canal: string, n: any, x: any) => {
      const [row] = await q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status,
                                     status_pagamento, desconto, taxa_entrega, cupom)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'novo',$11,$12,$13,$14) returning *`,
        [
          tenantId, canal, x.clientRef ?? randomUUID(), codigoNovo(tenantId, n.displayId), n.cliente, n.clienteTelefone, n.tipo, JSON.stringify(n.itens), n.total,
          n.formaPagamento, x.statusPagamento, x.desconto ?? 0, x.taxaEntrega ?? 0, x.cupom ?? null,
        ],
      );
      return { ...row, displayId: row.display_id };
    },
    aceitar: async () => undefined,
    aceitarSeAutomatico: async (_t: string, _u: any, ped: any) => ped,
  } as any;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const empresas: string[] = [];
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    delete process.env.PIX_SIMULADO;
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo], ['PIX_SIMULADO', antes.pix]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (empresas.length) {
      for (const t of [
        'cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cupom_uso', 'cupom', 'pedido_externo', 'cliente', 'cardapio_bairro',
        'cardapio_senha_seq', 'cardapio_config', 'produto_sugestao', 'produto_variacao', 'produto', 'categoria_produto', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja(o: { preco?: number; limiteCashbackCent?: number | null; freteGratisAcima?: number | null } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste motor de benefícios') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
    const lanche = (await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque) values ($1,'Lanche de teste',$2,$3,false,false) returning id`,
      [t, categoria, o.preco ?? 20],
    ))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, area_modo, pagamentos, cupom_max_cashback_cent, frete_gratis_acima)
       values ($1,$2,$3,true,'retirada','bairro','["pix","cartao","entrega"]'::jsonb,$4,$5)`,
      [t, u, token, o.limiteCashbackCent ?? null, o.freteGratisAcima ?? null],
    );
    const bairro = (await q(`insert into cardapio_bairro (tenant_id, nome, taxa) values ($1,'Bairro de teste',7) returning id`, [t]))[0].id as string;
    return { t, u, token, lanche, bairro };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  // Na forma do cadastro (sem o 55): é nela que o saldo e os vales moram (ERR-1916).
  const telefone = () => `219${Math.floor(10000000 + Math.random() * 89999999)}`;
  const cupomNovo = async (l: Loja, c: { codigo: string; tipo?: string; valor: number; maxUsos?: number | null }) =>
    (await q(`insert into cupom (tenant_id, codigo, tipo, valor, max_usos) values ($1,$2,$3,$4,$5) returning id`, [l.t, c.codigo, c.tipo ?? 'valor', c.valor, c.maxUsos ?? null]))[0]
      .id as string;
  const valeNovo = async (l: Loja, tel: string, valor: number, criadoEm: string) =>
    (await q(`insert into cashback_vale (tenant_id, telefone, descricao, valor, criado_em) values ($1,$2,$3,$4,$5) returning id`, [l.t, tel, `Vale de R$ ${valor}`, valor, criadoEm]))[0]
      .id as string;
  const creditar = (l: Loja, tel: string, valor: number) =>
    q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem) values ($1,$2,'valor',$3,'teste')`, [l.t, tel, valor]);
  const saldo = async (l: Loja, tel: string) =>
    Number((await q(`select coalesce(sum(saldo),0)::float8 as s from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [l.t, tel]))[0].s);
  const vales = (l: Loja, tel: string) => q(`select id, status, pedido_id from cashback_vale where tenant_id = $1 and telefone = $2`, [l.t, tel]);
  const usos = (cupomId: string) => q(`select pedido_id from cupom_uso where cupom_id = $1`, [cupomId]);
  // O pedido pelo número da conversa do robô (o WhatsApp prova o número — o saldo e os vales são dele).
  const pedir = (l: Loja, e: { tel: string; cupom?: string; tipo?: 'entrega' | 'retirada'; quantidade?: number }) =>
    cardapio.receberPedido(
      l.token,
      {
        tipo: e.tipo ?? 'retirada',
        cliente: 'Cliente de teste',
        telefone: e.tel,
        formaPagamento: 'entrega',
        confirmarRepetido: true,
        cupom: e.cupom,
        ...(e.tipo === 'entrega' ? { bairroId: l.bairro, rua: 'Rua de teste', numero: '10' } : {}),
        itens: [{ produtoId: l.lanche, quantidade: e.quantidade ?? 1 }],
      } as any,
      { telefoneVerificado: true },
    ) as Promise<any>;

  describe('PROMO-R1-28: só os vales necessários são usados', () => {
    it('vales de R$ 10 e R$ 20 numa compra de R$ 10: abate R$ 10 e só o de R$ 10 fica usado (antes, os dois)', async () => {
      const l = await loja({ preco: 10 });
      const tel = telefone();
      const de20 = await valeNovo(l, tel, 20, '2026-11-01T10:00:00Z');
      const de10 = await valeNovo(l, tel, 10, '2026-11-02T10:00:00Z');
      const r = await pedir(l, { tel });
      expect(r).toMatchObject({ ok: true, desconto: 10, total: 0 });
      const vs = await vales(l, tel);
      expect(vs.find((v: any) => v.id === de10)).toMatchObject({ status: 'usado', pedido_id: r.pedidoId });
      expect(vs.find((v: any) => v.id === de20)).toMatchObject({ status: 'disponivel', pedido_id: null });
    });

    it('o cupom já cobre a compra de R$ 15: o vale de R$ 12 não abate nada e continua com o cliente (antes, usado)', async () => {
      const l = await loja({ preco: 15 });
      const tel = telefone();
      await cupomNovo(l, { codigo: 'TUDO', valor: 15 });
      const de12 = await valeNovo(l, tel, 12, '2026-11-01T10:00:00Z');
      await expect(pedir(l, { tel, cupom: 'TUDO' })).resolves.toMatchObject({ ok: true, desconto: 15, total: 0 });
      expect(await vales(l, tel)).toEqual([{ id: de12, status: 'disponivel', pedido_id: null }]);
    });

    it('a prévia do robô e o fechamento dão os MESMOS vales (V74)', async () => {
      const l = await loja({ preco: 10 });
      const tel = telefone();
      await valeNovo(l, tel, 20, '2026-11-01T10:00:00Z');
      const de10 = await valeNovo(l, tel, 10, '2026-11-02T10:00:00Z');
      const cfg = await cardapio.resolver(l.token);
      const previa: any = await cardapio.descontosDoPedido(cfg, { telefone: tel, telefoneVerificado: true, tipo: 'retirada', itensOut: [], totalCent: 1000 });
      expect(previa.cb.vales.map((v: any) => [v.id, v.abatido])).toEqual([[de10, 10]]);
      expect(previa.descontoCent).toBe(1000);
      const r = await pedir(l, { tel });
      expect((await vales(l, tel)).filter((v: any) => v.status === 'usado').map((v: any) => v.id)).toEqual([de10]);
      expect(r).toMatchObject({ desconto: 10 });
    });
  });

  describe('PROMO-R1-44: o limite de cashback com cupom compara o que o pedido usaria', () => {
    it('R$ 20 com cupom de R$ 15, saldo de R$ 10 e limite de R$ 8: o cupom passa e usa só R$ 5 do saldo (antes, recusado)', async () => {
      const l = await loja({ preco: 20, limiteCashbackCent: 800 });
      const tel = telefone();
      const cupomId = await cupomNovo(l, { codigo: 'QUINZE', valor: 15 });
      await creditar(l, tel, 10);
      const r = await pedir(l, { tel, cupom: 'QUINZE' });
      expect(r).toMatchObject({ ok: true, desconto: 20, total: 0 });
      expect(await usos(cupomId)).toEqual([{ pedido_id: r.pedidoId }]);
      expect(await saldo(l, tel)).toBe(5);
    });

    it('o que passa do limite continua recusado: limite de R$ 4 com R$ 5 a usar — vai só o cashback, sem gastar o cupom', async () => {
      const l = await loja({ preco: 20, limiteCashbackCent: 400 });
      const tel = telefone();
      const cupomId = await cupomNovo(l, { codigo: 'QUINZE', valor: 15 });
      await creditar(l, tel, 10);
      const cfg = await cardapio.resolver(l.token);
      const previa: any = await cardapio.descontosDoPedido(cfg, { telefone: tel, telefoneVerificado: true, cupom: 'QUINZE', tipo: 'retirada', itensOut: [], totalCent: 2000 });
      expect(previa.cup.valido).toBe(false);
      expect(previa.avisos).toEqual(['Cupom não permitido: o cashback usado (R$ 5.00) passa do limite de R$ 4.00 definido pela loja.']);
      expect(previa.descontoCent).toBe(1000);
      await expect(pedir(l, { tel, cupom: 'QUINZE' })).resolves.toMatchObject({ ok: true, desconto: 10, total: 10 });
      expect(await usos(cupomId)).toEqual([]);
      expect(await saldo(l, tel)).toBe(0);
    });
  });

  describe('PROMO-R1-45: o cupom de frete só gasta o uso quando tira uma taxa', () => {
    it('retirada de R$ 20 com o frete grátis de uso único: nada gasto; a entrega seguinte usa o cupom (antes, "esgotou")', async () => {
      const l = await loja({ preco: 20 });
      const cupomId = await cupomNovo(l, { codigo: 'FRETE', tipo: 'fretegratis', valor: 0, maxUsos: 1 });
      const retirada = await pedir(l, { tel: telefone(), cupom: 'FRETE' });
      expect(retirada).toMatchObject({ ok: true, desconto: 0, total: 20 });
      expect(await usos(cupomId)).toEqual([]);
      expect((await q(`select cupom from pedido_externo where id = $1`, [retirada.pedidoId]))[0].cupom).toBeNull();
      const entrega = await pedir(l, { tel: telefone(), cupom: 'FRETE', tipo: 'entrega' });
      expect(entrega).toMatchObject({ ok: true, total: 20 });
      expect((await q(`select taxa_entrega::float8 as taxa, cupom from pedido_externo where id = $1`, [entrega.pedidoId]))[0]).toEqual({ taxa: 0, cupom: 'FRETE' });
      expect(await usos(cupomId)).toEqual([{ pedido_id: entrega.pedidoId }]);
    });

    it('a entrega que já sai sem taxa ("frete grátis acima de"): o cupom de frete não gasta o uso', async () => {
      const l = await loja({ preco: 30, freteGratisAcima: 25 });
      const cupomId = await cupomNovo(l, { codigo: 'FRETE', tipo: 'fretegratis', valor: 0, maxUsos: 1 });
      const r = await pedir(l, { tel: telefone(), cupom: 'FRETE', tipo: 'entrega' });
      expect(r).toMatchObject({ ok: true, total: 30 });
      expect(await usos(cupomId)).toEqual([]);
    });

    it('a prévia e a sugestão seguem a mesma régua (sem o tipo, como antes)', async () => {
      const l = await loja({ preco: 20 });
      await cupomNovo(l, { codigo: 'FRETE', tipo: 'fretegratis', valor: 0 });
      await cupomNovo(l, { codigo: 'CINCO', valor: 5 });
      const previa = (frete?: any) => (cardapio as any).validarCupomPublico(l.token, 'FRETE', 20, undefined, {}, frete);
      expect(await previa({ tipo: 'retirada', taxa: null })).toEqual({ valido: false, desconto: 0, freteGratis: false, motivo: 'Este cupom é de frete grátis: vale só na entrega.' });
      expect(await previa({ tipo: 'entrega', taxa: 0 })).toMatchObject({ valido: false, motivo: /já sai sem taxa/ });
      expect(await previa({ tipo: 'entrega', taxa: 7 })).toMatchObject({ valido: true, freteGratis: true });
      expect(await previa()).toMatchObject({ valido: true, freteGratis: true });
      const sugestao = async (frete?: any) => ((await (cardapio as any).cuponsDisponiveis(l.token, undefined, 20, frete)) as any[]).map((c) => c.codigo).sort();
      expect(await sugestao({ tipo: 'retirada', taxa: null })).toEqual(['CINCO']);
      expect(await sugestao({ tipo: 'entrega', taxa: 0 })).toEqual(['CINCO']);
      expect(await sugestao({ tipo: 'entrega', taxa: 7 })).toEqual(['CINCO', 'FRETE']);
      expect(await sugestao()).toEqual(['CINCO', 'FRETE']);
      // A prévia do robô sem o tipo escolhido: o cupom de frete segue valendo até se saber.
      const cfg = await cardapio.resolver(l.token);
      const robo: any = await (cardapio as any).descontosDoPedido(cfg, { cupom: 'FRETE', tipo: 'retirada', itensOut: [], totalCent: 2000, frete: { tipo: null, taxa: null } });
      expect(robo.cup).toMatchObject({ valido: true, freteGratis: true });
      const naRetirada: any = await cardapio.descontosDoPedido(cfg, { cupom: 'FRETE', tipo: 'retirada', itensOut: [], totalCent: 2000 });
      expect(naRetirada.cup).toMatchObject({ valido: false, motivo: 'Este cupom é de frete grátis: vale só na entrega.' });
    });
  });

  describe('PROMO-R1-33: a oferta anunciada é a que se cobra', () => {
    it('R$ 30, promocional R$ 20 e uma variação obrigatória de R$ 35: o cardápio anuncia R$ 35 sem "de" e o fechamento cobra R$ 35', async () => {
      const l = await loja({ preco: 30 });
      await q(`update produto set preco_promocional = 20 where id = $1`, [l.lanche]);
      const variacao = (await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda) values ($1,$2,'Única',35) returning id`, [l.t, l.lanche]))[0]
        .id as string;
      const cat = (await q(`select categoria_id from produto where id = $1`, [l.lanche]))[0].categoria_id as string;
      const semVariacao = (await q(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, preco_promocional, vai_para_producao, controla_estoque)
         values ($1,'Refri em promoção',$2,30,20,false,false) returning id`,
        [l.t, cat],
      ))[0].id as string;
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((p: any) => p.id === l.lanche)).toMatchObject({ precoVenda: 35, precoDe: null, variacoes: [expect.objectContaining({ id: variacao, precoVenda: 35 })] });
      // O controle sem variação segue "de R$ 30 por R$ 20".
      expect(menu.produtos.find((p: any) => p.id === semVariacao)).toMatchObject({ precoVenda: 20, precoDe: 30 });
      const r: any = await cardapio.receberPedido(
        l.token,
        {
          tipo: 'retirada', cliente: 'Cliente de teste', telefone: telefone(), formaPagamento: 'entrega', confirmarRepetido: true,
          itens: [{ produtoId: l.lanche, variacaoId: variacao, quantidade: 1 }],
        } as any,
      );
      expect(r).toMatchObject({ ok: true, total: 35 });
      // O "Peça também" anuncia com a mesma régua.
      const outroCarrinho = (await q(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque) values ($1,'Batata',$2,10,false,false) returning id`,
        [l.t, cat],
      ))[0].id as string;
      await q(`insert into produto_sugestao (tenant_id, produto_id, sugerido_id, ordem) values ($1,$2,$3,0), ($1,$2,$4,1)`, [l.t, outroCarrinho, l.lanche, semVariacao]);
      const sugeridos: any[] = await cardapio.pecaTambem(l.token, outroCarrinho);
      expect(sugeridos.find((p) => p.id === l.lanche)).toMatchObject({ preco: 35, precoDe: null });
      expect(sugeridos.find((p) => p.id === semVariacao)).toMatchObject({ preco: 20, precoDe: 30 });
    });

    it('a variação inativa não entra no anúncio: sem nenhuma ativa, vale a promoção do produto', async () => {
      const l = await loja({ preco: 30 });
      await q(`update produto set preco_promocional = 20 where id = $1`, [l.lanche]);
      await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, ativo) values ($1,$2,'Grande',35,false)`, [l.t, l.lanche]);
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((p: any) => p.id === l.lanche)).toMatchObject({ precoVenda: 20, precoDe: 30, variacoes: [] });
      await expect(cardapio.receberPedido(l.token, { tipo: 'retirada', cliente: 'Cliente', telefone: telefone(), formaPagamento: 'entrega', confirmarRepetido: true, itens: [{ produtoId: l.lanche, quantidade: 1 }] } as any)).resolves.toMatchObject({ total: 20 });
    });
  });

  // Pendências do dono (07/12/2026, "corrigir agora"): achadas fora do PDF na Promoções R1b.
  describe('a variação é escolha obrigatória também no servidor', () => {
    const pedirItem = (l: Loja, item: any, extra: any = {}) =>
      cardapio.receberPedido(
        l.token,
        { tipo: 'retirada', cliente: 'Cliente de teste', telefone: telefone(), formaPagamento: 'entrega', confirmarRepetido: true, itens: [item], ...extra } as any,
      ) as Promise<any>;

    it('produto com variação ativa e o pedido sem ela: recusa com o nome do produto (antes, fechava pelo preço do produto)', async () => {
      const l = await loja({ preco: 30 });
      const grande = (await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda) values ($1,$2,'Grande',35) returning id`, [l.t, l.lanche]))[0]
        .id as string;
      await expect(pedirItem(l, { produtoId: l.lanche, quantidade: 1 })).rejects.toThrow('Escolha uma opção de Lanche de teste.');
      expect(await q(`select id from pedido_externo where tenant_id = $1`, [l.t])).toEqual([]);
      // com a variação: o preço dela
      await expect(pedirItem(l, { produtoId: l.lanche, variacaoId: grande, quantidade: 1 })).resolves.toMatchObject({ ok: true, total: 35 });
    });

    it('variação inativa ou excluída não obriga; a ocorrência da encomenda recorrente não é recusada', async () => {
      const l = await loja({ preco: 30 });
      await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, ativo) values ($1,$2,'Grande',35,false)`, [l.t, l.lanche]);
      await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, deleted_at) values ($1,$2,'Média',33,now())`, [l.t, l.lanche]);
      await expect(pedirItem(l, { produtoId: l.lanche, quantidade: 1 })).resolves.toMatchObject({ ok: true, total: 30 });
      // agora com uma ativa: a ocorrência gerada pela rotina (`_sistema`) repete o combinado antes da variação existir
      await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda) values ($1,$2,'Pequena',28)`, [l.t, l.lanche]);
      await expect(pedirItem(l, { produtoId: l.lanche, quantidade: 1 })).rejects.toThrow('Escolha uma opção de Lanche de teste.');
      await expect(pedirItem(l, { produtoId: l.lanche, quantidade: 1 }, { _sistema: true })).resolves.toMatchObject({ ok: true, total: 30 });
    });
  });

  describe('o cupom desligado no meio do fechamento não gasta o uso', () => {
    it('a reserva confere o cupom ativo sob a trava: desligado depois da leitura = "indisponível" e nada gravado', async () => {
      const l = await loja({ preco: 20 });
      const cupomId = await cupomNovo(l, { codigo: 'DEZ', valor: 10 });
      const reservar = (pedidoId: string) =>
        db.transaction((tx: any) => (cardapio as any).reservarUsoDoCupom(tx, { tenantId: l.t, cupomId, pedidoId, telefone: telefone(), clienteId: null }));
      await q(`update cupom set ativo = false where id = $1`, [cupomId]);
      await expect(reservar(randomUUID())).resolves.toBe('indisponivel'); // antes: null (o uso era gravado)
      expect(await usos(cupomId)).toEqual([]);
      await q(`update cupom set ativo = true where id = $1`, [cupomId]);
      const p = randomUUID();
      await expect(reservar(p)).resolves.toBeNull();
      expect(await usos(cupomId)).toEqual([{ pedido_id: p }]);
    });
  });
});
