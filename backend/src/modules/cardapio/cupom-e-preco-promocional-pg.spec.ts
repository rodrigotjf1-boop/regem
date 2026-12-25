import { randomUUID } from 'node:crypto';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ValidationPipe } from '@nestjs/common';
import * as schema from '../../db/schema';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { hojeISO, somarDias } from '../../common/data';
import { precoComPromocao, precoPromocionalDoPedido, promocaoQueVale, recusaDoParDePrecos } from '../../common/preco-promocional';
import { CampanhaService } from '../campanha/campanha.service';
import { lerCupomDaCampanha } from '../campanha/regras-da-campanha';
import { CashbackService } from '../cashback/cashback.service';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { CreateProdutoDto } from '../produto/dto/create-produto.dto';
import { UpdateProdutoDto } from '../produto/dto/update-produto.dto';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';
import { conferirCupomDoGestor, cupomForaDeVigor, descontoDoCupomCent, usoDoCupomNaoCabe } from './regras-do-cupom';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CUPONS E PREÇO PROMOCIONAL DO CARDÁPIO — auditoria de Promoções, rodada 1 (04/12/2026), frente A.
//
// · PROMO-R1-01 (V98/V118): dois fechamentos juntos levavam o ÚLTIMO uso do mesmo cupom — a cota era conferida antes de
//   gravar e o uso só era registrado depois do aceite (com a falha engolida). Agora o uso é reservado antes do aceite, com o
//   teto conferido na própria gravação; não coube = o pedido é desfeito; a gravação falhou = o pedido é desfeito também.
// · PROMO-R1-03 (V109): o preço promocional −5 passava e virava crédito no pedido.
// · PROMO-R1-04: baixar só o preço de venda deixava a promoção mais cara que ele ("de 15 por 20", e cobrava 20).
// · PROMO-R1-05 (V109): o cupom de −10% passava e aumentava o pedido.
// · PROMO-R1-06 (V74): a vitrine e a sugestão mostravam o cupom que só começa amanhã e o que esgotou.
// · PROMO-R1-22: R$ 10,35 com 50% dava R$ 5,17 de desconto (ponto flutuante); pelos centavos, R$ 5,18.
//
// As regras puras sem banco; o fechamento, a vitrine e o cadastro contra o Postgres (TEST_PG_URL), com os serviços de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cupom-e-preco-promocional-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validar = (dto: any, body: unknown) => pipe.transform(body, { type: 'body', metatype: dto });

describe('as regras do cupom do gestor (sem banco) — PROMO-R1-05', () => {
  it('percentual: maior que 0 e até 100; valor: maior que zero — o resto é recusado com o motivo', () => {
    for (const valor of [-10, 0, 101, 'abc', '', null]) {
      expect(() => conferirCupomDoGestor({ tipo: 'percentual', valor })).toThrow(/percentual do cupom tem de ser maior que 0 e até 100/);
    }
    for (const valor of [-5, 0, 'x']) {
      expect(() => conferirCupomDoGestor({ tipo: 'valor', valor })).toThrow(/valor do cupom tem de ser maior que zero/);
    }
    expect(() => conferirCupomDoGestor({ tipo: 'percentual', valor: 10.555 })).toThrow(/até 2 casas/);
    expect(() => conferirCupomDoGestor({ tipo: 'brinde', valor: 10 })).toThrow(/Escolha o tipo de desconto/);
  });

  it('teto, mínimo, limites e datas: negativos, fracionados e invertidos são recusados juntos, numa frase só', () => {
    let msg = '';
    try {
      conferirCupomDoGestor({
        tipo: 'percentual',
        valor: 10,
        tetoDesconto: -1,
        minimo: -3,
        maxUsos: 1.5,
        maxPorCliente: -2,
        validoDe: '2026-12-10',
        validade: '2026-12-01',
      });
    } catch (e: any) {
      msg = e.message;
    }
    expect(msg).toMatch(/teto do desconto tem de ser maior que zero/);
    expect(msg).toMatch(/pedido mínimo do cupom não pode ser negativo/);
    expect(msg).toMatch(/limite total de usos tem de ser um número inteiro/);
    expect(msg).toMatch(/máximo de usos por cliente tem de ser um número inteiro/);
    expect(msg).toMatch(/"Válido de" vem depois do "Válido até"/);
    expect(() => conferirCupomDoGestor({ tipo: 'percentual', valor: 10, validade: '31/12/2026' })).toThrow(/"Válido até" não é uma data/);
  });

  it('o que passa: vazio e 0 = sem a condição; o teto só no percentual; frete grátis sem valor', () => {
    expect(conferirCupomDoGestor({ valor: '10,5', tetoDesconto: '', minimo: 0, maxUsos: 0, maxPorCliente: '' })).toEqual({
      tipo: 'percentual',
      valor: '10.5',
      tetoDesconto: null,
      minimo: null,
      maxUsos: null,
      maxPorCliente: null,
      minDiasSemCompra: null,
      validoDe: null,
      validade: null,
    });
    expect(conferirCupomDoGestor({ tipo: 'valor', valor: 5, tetoDesconto: 99, minimo: 30, maxUsos: 100, validoDe: '2026-12-01', validade: '2026-12-31' })).toMatchObject({
      tipo: 'valor',
      valor: '5.00',
      tetoDesconto: null,
      minimo: '30.00',
      maxUsos: 100,
      validoDe: '2026-12-01',
      validade: '2026-12-31',
    });
    expect(conferirCupomDoGestor({ tipo: 'fretegratis' })).toMatchObject({ tipo: 'fretegratis', valor: '0' });
  });
});

describe('o cupom criado pela campanha (sem banco) — PROMO-R1-05', () => {
  // Desde a R1b (PROMO-R1-32/54) o cupom da campanha é lido e conferido em `lerCupomDaCampanha` (antes de qualquer gravação) e
  // gravado por `garantirCupom` dentro da transação do criar (o `tx`), depois de ler que nenhum cupom tem o código.
  const agora = new Date('2026-12-04T15:00:00Z');
  const montar = () => {
    const gravados: any[] = [];
    const tx = {
      execute: async () => ({ rows: [] }),
      insert: () => ({ values: (v: any) => ({ onConflictDoNothing: () => ({ returning: async () => (gravados.push(v), [{ id: 'novo' }]) }) }) }),
    };
    return { gravados, tx, campanhas: new CampanhaService({} as any, {} as any, {} as any, {} as any) as any };
  };
  const criar = async (m: ReturnType<typeof montar>, tipoCampanha: string, dto: any) => {
    const pedido = lerCupomDaCampanha(tipoCampanha, dto, agora);
    await m.campanhas.garantirCupom(m.tx, 't', null, pedido);
    return pedido?.codigo;
  };

  it('a mesma régua do cadastro: −10% e valor zero são recusados antes de gravar', async () => {
    const m = montar();
    await expect(criar(m, 'cupom', { cupomCodigo: 'volta', criarCupom: true, cupomTipo: 'percentual', cupomValor: -10 })).rejects.toThrow(
      /percentual do cupom tem de ser maior que 0 e até 100/,
    );
    await expect(criar(m, 'cupom', { cupomCodigo: 'volta', criarCupom: true, cupomTipo: 'valor', cupomValor: 0 })).rejects.toThrow(
      /valor do cupom tem de ser maior que zero/,
    );
    expect(m.gravados).toHaveLength(0);
  });

  it('o que vale grava conferido; frete grátis sem valor', async () => {
    const m = montar();
    const { gravados } = m;
    expect(await criar(m, 'cupom', { cupomCodigo: 'volta10', criarCupom: true, cupomTipo: 'percentual', cupomValor: '10', cupomMaxPorCliente: 1 })).toBe('VOLTA10');
    expect(await criar(m, 'frete_gratis', { cupomCodigo: 'frete', criarCupom: true })).toBe('FRETE');
    expect(gravados).toEqual([
      expect.objectContaining({ codigo: 'VOLTA10', tipo: 'percentual', valor: '10', maxPorCliente: 1 }),
      expect.objectContaining({ codigo: 'FRETE', tipo: 'fretegratis', valor: '0', maxPorCliente: null }),
    ]);
  });
});

describe('o desconto do cupom (sem banco) — PROMO-R1-05 e R1-22', () => {
  it('fica entre zero e o subtotal, também para o que já estava gravado errado', () => {
    expect(descontoDoCupomCent({ tipo: 'percentual', valor: '-10' }, 2000)).toBe(0);
    expect(descontoDoCupomCent({ tipo: 'percentual', valor: '150' }, 2000)).toBe(2000);
    expect(descontoDoCupomCent({ tipo: 'valor', valor: '-5' }, 2000)).toBe(0);
    expect(descontoDoCupomCent({ tipo: 'valor', valor: '50' }, 2000)).toBe(2000);
    expect(descontoDoCupomCent({ tipo: 'percentual', valor: '50', tetoDesconto: '-3' }, 2000)).toBe(0);
    expect(descontoDoCupomCent({ tipo: 'percentual', valor: '50', tetoDesconto: '4' }, 2000)).toBe(400);
    expect(descontoDoCupomCent({ tipo: 'fretegratis', valor: '0' }, 2000)).toBe(0);
  });

  it('o percentual sai pelos centavos: R$ 10,35 com 50% = R$ 5,18 (antes, R$ 5,17)', () => {
    expect(descontoDoCupomCent({ tipo: 'percentual', valor: '50' }, 1035)).toBe(518);
    expect(descontoDoCupomCent({ tipo: 'percentual', valor: '10' }, 1035)).toBe(104);
  });
});

describe('o cupom em vigor (sem banco) — PROMO-R1-06', () => {
  const hoje = '2026-12-04';
  it('começo, fim e limite total pela mesma regra; limite 0/nulo = sem limite', () => {
    expect(cupomForaDeVigor({}, 0, hoje)).toBeNull();
    expect(cupomForaDeVigor({ validoDe: '2026-12-05' }, 0, hoje)).toBe('Este cupom ainda não está disponível.');
    expect(cupomForaDeVigor({ validoDe: '2026-12-04', validade: '2026-12-04' }, 0, hoje)).toBeNull();
    expect(cupomForaDeVigor({ validade: '2026-12-03' }, 0, hoje)).toBe('Cupom expirado.');
    expect(cupomForaDeVigor({ validade: new Date('2026-12-03T00:00:00Z') }, 0, hoje)).toBe('Cupom expirado.');
    expect(cupomForaDeVigor({ maxUsos: 2 }, 1, hoje)).toBeNull();
    expect(cupomForaDeVigor({ maxUsos: 2 }, 2, hoje)).toBe('Este cupom esgotou.');
    expect(cupomForaDeVigor({ maxUsos: 0 }, 50, hoje)).toBeNull();
    expect(cupomForaDeVigor({ maxUsos: null }, 50, hoje)).toBeNull();
  });

  it('as frases quando a reserva do uso não cabe', () => {
    expect(usoDoCupomNaoCabe('esgotou', 'BEMVINDO')).toBe('O cupom BEMVINDO acabou de esgotar. Confira o total do carrinho e confirme de novo.');
    expect(usoDoCupomNaoCabe('por_cliente', 'BEMVINDO')).toMatch(/^Você já usou o cupom BEMVINDO o máximo de vezes\./);
    expect(usoDoCupomNaoCabe('indisponivel', null)).toMatch(/^O cupom não está mais disponível\./);
  });
});

describe('o preço promocional (sem banco) — PROMO-R1-03 e R1-04', () => {
  it('a promoção que vale: maior que zero e menor que o preço de venda', () => {
    expect(promocaoQueVale('30', '25')).toBe(25);
    expect(promocaoQueVale('30', '-5')).toBeNull();
    expect(promocaoQueVale('30', '0')).toBeNull();
    expect(promocaoQueVale('15', '20')).toBeNull();
    expect(promocaoQueVale('20', '20')).toBeNull();
    expect(promocaoQueVale('20', null)).toBeNull();
    expect(precoComPromocao('30', '25')).toEqual({ preco: 25, precoDe: 30 });
    expect(precoComPromocao('15', '20')).toEqual({ preco: 15, precoDe: null });
    expect(precoComPromocao('20', '-5')).toEqual({ preco: 20, precoDe: null });
  });

  it('o pedido de gravação: ausente mantém, vazio tira, o resto só maior que zero e com centavos', () => {
    expect(precoPromocionalDoPedido(undefined)).toBeUndefined();
    expect(precoPromocionalDoPedido(null)).toBeNull();
    expect(precoPromocionalDoPedido('  ')).toBeNull();
    expect(precoPromocionalDoPedido('19,9')).toBe('19.90');
    expect(() => precoPromocionalDoPedido(-5)).toThrow(/tem de ser maior que zero/);
    expect(() => precoPromocionalDoPedido(0)).toThrow(/tem de ser maior que zero/);
    expect(() => precoPromocionalDoPedido('abc')).toThrow(/Preço promocional inválido/);
    expect(() => precoPromocionalDoPedido(1.234)).toThrow(/mais de 2 casas/);
  });

  it('o par: a promoção tem de ser menor que o preço de venda, com o caminho para corrigir', () => {
    expect(recusaDoParDePrecos('30', '25')).toBeNull();
    expect(recusaDoParDePrecos('30', null)).toBeNull();
    expect(recusaDoParDePrecos('15', '20')).toBe(
      'O preço promocional (R$ 20,00) tem de ser menor que o preço de venda (R$ 15,00): mude o preço promocional em Cadastros › Cardápio, ou tire a promoção, e salve de novo.',
    );
    expect(recusaDoParDePrecos('20', '20')).toMatch(/tem de ser menor/);
  });

  it('a porta da API recusa o promocional que não é maior que zero (criar e editar)', async () => {
    const base = { nome: 'X-Teste', categoriaId: randomUUID(), precoVenda: 30 };
    for (const dto of [CreateProdutoDto, UpdateProdutoDto]) {
      await expect(validar(dto, { ...base, precoPromocional: -5 })).rejects.toBeTruthy();
      await expect(validar(dto, { ...base, precoPromocional: 0 })).rejects.toBeTruthy();
      await expect(validar(dto, { ...base, precoPromocional: 25 })).resolves.toMatchObject({ precoPromocional: 25 });
    }
  });
});

descrever('cupom e preço promocional no fechamento, na vitrine e no cadastro (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  // A barreira do teste da corrida: segura cada pedido na gravação até os N chegarem (os dois já passaram pela conferência
  // prévia do cupom), ou até o tempo de espera.
  let barreira: { esperados: number; chegaram: number; soltar: () => void; solta: Promise<void> } | null = null;
  const armarBarreira = (esperados: number) => {
    let soltar!: () => void;
    const solta = new Promise<void>((r) => (soltar = r));
    barreira = { esperados, chegaram: 0, soltar, solta };
    setTimeout(() => soltar(), 8_000).unref();
  };
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, _u: any, canal: string, n: any, x: any) => {
      if (barreira) {
        const b = barreira;
        b.chegaram += 1;
        if (b.chegaram >= b.esperados) b.soltar();
        await b.solta;
      }
      const [row] = await q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, status_pagamento, desconto)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'novo',$11,$12) returning *`,
        [tenantId, canal, x.clientRef ?? randomUUID(), codigoNovo(tenantId, n.displayId), n.cliente, n.clienteTelefone, n.tipo, JSON.stringify(n.itens), n.total, n.formaPagamento, x.statusPagamento, x.desconto ?? 0],
      );
      return { ...row, displayId: row.display_id };
    },
    aceitar: async () => undefined,
    aceitarSeAutomatico: async (_t: string, _u: any, ped: any) => ped,
  } as any;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
  const ator = { id: null, perfil: 'gerente' };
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
  afterEach(() => {
    barreira = null;
  });
  afterAll(async () => {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo], ['PIX_SIMULADO', antes.pix]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (empresas.length) {
      for (const t of ['cupom_uso', 'cupom', 'pedido_externo', 'cliente', 'cardapio_senha_seq', 'cardapio_config', 'produto', 'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja(precoLanche = 20) {
    const t = (await q(`insert into empresa (nome) values ('teste cupom e preço promocional') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
    const produtoNovo = async (nome: string, venda: number, promo: number | null = null) =>
      (await q(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, preco_promocional, vai_para_producao, controla_estoque)
         values ($1,$2,$3,$4,$5,false,false) returning id`,
        [t, nome, categoria, venda, promo],
      ))[0].id as string;
    const lanche = await produtoNovo('Lanche de teste', precoLanche);
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, pagamentos) values ($1,$2,$3,true,'retirada','["pix","cartao","entrega"]'::jsonb)`, [t, u, token]);
    return { t, u, token, lanche, produtoNovo };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const cupomNovo = async (
    l: Loja,
    c: { codigo: string; tipo?: string; valor: number; maxUsos?: number | null; maxPorCliente?: number | null; validoDe?: string | null; validade?: string | null; tetoDesconto?: number | null; minimo?: number | null },
  ) =>
    (await q(
      `insert into cupom (tenant_id, codigo, tipo, valor, max_usos, max_por_cliente, valido_de, validade, teto_desconto, minimo) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [l.t, c.codigo, c.tipo ?? 'valor', c.valor, c.maxUsos ?? null, c.maxPorCliente ?? null, c.validoDe ?? null, c.validade ?? null, c.tetoDesconto ?? null, c.minimo ?? null],
    ))[0].id as string;
  const telefone = () => `55219${Math.floor(10000000 + Math.random() * 89999999)}`;
  const pedir = (l: Loja, e: { cupom?: string; tel?: string; itens?: { produtoId: string; quantidade: number }[] } = {}) =>
    cardapio.receberPedido(l.token, {
      tipo: 'retirada',
      cliente: 'Cliente de teste',
      telefone: e.tel ?? telefone(),
      formaPagamento: 'entrega',
      confirmarRepetido: true,
      cupom: e.cupom,
      itens: e.itens ?? [{ produtoId: l.lanche, quantidade: 1 }],
    } as any);
  const usos = async (cupomId: string) => (await q(`select pedido_id, telefone from cupom_uso where cupom_id = $1`, [cupomId]));
  const pedidos = (t: string) => q(`select id, status, client_ref, total::float as total, desconto::float as desconto, motivo_cancelamento from pedido_externo where tenant_id = $1 order by criado_em`, [t]);

  describe('PROMO-R1-01: o último uso do cupom vai para um pedido só', () => {
    it('dois fechamentos juntos no cupom de uso único: um leva o desconto, o outro é recusado e desfeito', async () => {
      const l = await loja();
      const cupomId = await cupomNovo(l, { codigo: 'ULTIMO', valor: 5, maxUsos: 1 });
      armarBarreira(2);
      const r = await Promise.allSettled([pedir(l, { cupom: 'ULTIMO' }), pedir(l, { cupom: 'ULTIMO' })]);
      const ok = r.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[];
      const recusa = r.filter((x) => x.status === 'rejected') as PromiseRejectedResult[];
      expect(ok).toHaveLength(1);
      expect(ok[0].value).toMatchObject({ ok: true, desconto: 5, total: 15 });
      expect(recusa).toHaveLength(1);
      expect(String(recusa[0].reason?.message)).toBe('O cupom ULTIMO acabou de esgotar. Confira o total do carrinho e confirme de novo.');
      expect(await usos(cupomId)).toEqual([{ pedido_id: ok[0].value.pedidoId, telefone: expect.any(String) }]);
      const ps = await pedidos(l.t);
      expect(ps).toHaveLength(2);
      const desfeito = ps.find((p: any) => p.id !== ok[0].value.pedidoId);
      expect(desfeito).toMatchObject({ status: 'cancelado', client_ref: null, motivo_cancelamento: 'O cupom não tinha mais uso no mesmo instante' });
    });

    it('o limite POR CLIENTE também: o mesmo telefone em dois fechamentos juntos leva um uso só', async () => {
      const l = await loja();
      const cupomId = await cupomNovo(l, { codigo: 'UMPORCLIENTE', valor: 5, maxPorCliente: 1 });
      const tel = telefone();
      armarBarreira(2);
      const r = await Promise.allSettled([pedir(l, { cupom: 'UMPORCLIENTE', tel }), pedir(l, { cupom: 'UMPORCLIENTE', tel })]);
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const recusa = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
      expect(String(recusa?.reason?.message)).toMatch(/^Você já usou o cupom UMPORCLIENTE o máximo de vezes\./);
      expect(await usos(cupomId)).toHaveLength(1);
      // Outro cliente ainda usa (o limite é por cliente, não total).
      await expect(pedir(l, { cupom: 'UMPORCLIENTE' })).resolves.toMatchObject({ ok: true, desconto: 5 });
      expect(await usos(cupomId)).toHaveLength(2);
    });

    it('a gravação do uso falhou: o pedido não fica com o desconto sem gastar a cota (V118)', async () => {
      const l = await loja();
      const cupomId = await cupomNovo(l, { codigo: 'FALHA', valor: 5, maxUsos: 10 });
      const original = (Client.prototype as any).query;
      (Client.prototype as any).query = function (this: any, ...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : args[0]?.text;
        if (/insert\s+into\s+"?cupom_uso"?\s*\(/i.test(String(texto ?? ''))) {
          const erro = Object.assign(new Error('falha simulada na gravação do uso do cupom'), { code: '57014' });
          const cb = args.find((a) => typeof a === 'function');
          if (cb) {
            process.nextTick(() => cb(erro));
            return undefined;
          }
          return Promise.reject(erro);
        }
        return original.apply(this, args);
      };
      try {
        await expect(pedir(l, { cupom: 'FALHA' })).rejects.toThrow();
      } finally {
        (Client.prototype as any).query = original;
      }
      expect(await usos(cupomId)).toHaveLength(0);
      const ps = await pedidos(l.t);
      expect(ps).toHaveLength(1);
      expect(ps[0]).toMatchObject({ status: 'cancelado', client_ref: null, motivo_cancelamento: 'Não foi possível registrar o benefício do pedido' });
      // Sem a falha, o mesmo cupom fecha normal.
      await expect(pedir(l, { cupom: 'FALHA' })).resolves.toMatchObject({ ok: true, desconto: 5 });
      expect(await usos(cupomId)).toHaveLength(1);
    });
  });

  describe('PROMO-R1-26: dois pedidos juntos do telefone novo', () => {
    it('os dois dão certo, ligados ao MESMO cadastro, e existe um cadastro só (antes, o segundo dava 23505 depois do aceite)', async () => {
      const l = await loja();
      const tel = telefone();
      armarBarreira(2);
      // Segura as duas gravações do cadastro até chegarem as duas (as duas leram "não existe"), ou até o tempo de espera.
      const original = (Client.prototype as any).query;
      let chegaram = 0;
      let soltar!: () => void;
      const solta = new Promise<void>((r) => (soltar = r));
      const tempo = setTimeout(() => soltar(), 5_000);
      (Client.prototype as any).query = function (this: any, ...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : args[0]?.text;
        if (/insert\s+into\s+"?cliente"?\s*\(/i.test(String(texto ?? ''))) {
          chegaram += 1;
          if (chegaram >= 2) soltar();
          const cb = args.find((a) => typeof a === 'function');
          if (cb) {
            solta.then(() => original.apply(this, args));
            return undefined;
          }
          return solta.then(() => original.apply(this, args));
        }
        return original.apply(this, args);
      };
      let r: PromiseSettledResult<any>[];
      try {
        r = await Promise.allSettled([pedir(l, { tel }), pedir(l, { tel })]);
      } finally {
        clearTimeout(tempo);
        (Client.prototype as any).query = original;
      }
      expect(r.map((x) => (x.status === 'rejected' ? String(x.reason?.message) : 'ok'))).toEqual(['ok', 'ok']);
      expect(chegaram).toBe(2);
      const cadastros = await q(`select id from cliente where tenant_id = $1`, [l.t]);
      expect(cadastros).toHaveLength(1);
      const ligados = await q(`select cliente_id from pedido_externo where tenant_id = $1 and status <> 'cancelado'`, [l.t]);
      expect(ligados.map((p: any) => p.cliente_id)).toEqual([cadastros[0].id, cadastros[0].id]);
    });
  });

  describe('PROMO-R1-03: o preço promocional negativo', () => {
    it('o gravado antes da conferência não vira crédito no pedido (antes: 30 + (−5) = 25)', async () => {
      const l = await loja(30);
      const promo = await l.produtoNovo('Refri em promoção errada', 20, -5);
      const r: any = await pedir(l, { itens: [{ produtoId: l.lanche, quantidade: 1 }, { produtoId: promo, quantidade: 1 }] });
      expect(r).toMatchObject({ ok: true, total: 50 });
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((p: any) => p.id === promo)).toMatchObject({ precoVenda: 20, precoDe: null });
    });

    it('o cadastro recusa −5 e 0 (criar e editar); vazio tira a promoção', async () => {
      const l = await loja(30);
      const cat = (await q(`select categoria_id from produto where id = $1`, [l.lanche]))[0].categoria_id as string;
      await expect(
        produtos.criar(l.t, randomUUID(), 'gerente', { nome: 'Promo negativa', categoriaId: cat, precoVenda: 30, precoPromocional: -5 } as any),
      ).rejects.toThrow(/tem de ser maior que zero/);
      await expect(produtos.atualizar(l.t, l.lanche, { precoPromocional: -5 } as any)).rejects.toThrow(/tem de ser maior que zero/);
      await expect(produtos.atualizar(l.t, l.lanche, { precoPromocional: 0 } as any)).rejects.toThrow(/tem de ser maior que zero/);
      expect((await q(`select preco_promocional from produto where id = $1`, [l.lanche]))[0].preco_promocional).toBeNull();
      await produtos.atualizar(l.t, l.lanche, { precoPromocional: 25 } as any);
      expect((await q(`select preco_promocional::text as p from produto where id = $1`, [l.lanche]))[0].p).toBe('25.00');
      await produtos.atualizar(l.t, l.lanche, { precoPromocional: null } as any);
      expect((await q(`select preco_promocional from produto where id = $1`, [l.lanche]))[0].preco_promocional).toBeNull();
    });
  });

  describe('PROMO-R1-04: a promoção nunca fica mais cara que o preço de venda', () => {
    it('baixar o preço do Regem abaixo da promoção é recusado com o motivo, e nada muda', async () => {
      const l = await loja(30);
      await q(`update produto set preco_promocional = 20 where id = $1`, [l.lanche]);
      await expect(produtos.precoDoCanal(l.t, l.lanche, 'regem', 15, ator)).rejects.toThrow(
        'O preço promocional (R$ 20,00) tem de ser menor que o preço de venda (R$ 15,00)',
      );
      await expect(produtos.atualizar(l.t, l.lanche, { precoVenda: 15 } as any)).rejects.toThrow(/tem de ser menor que o preço de venda/);
      await expect(produtos.atualizar(l.t, l.lanche, { precoPromocional: 35 } as any)).rejects.toThrow(/tem de ser menor que o preço de venda/);
      expect((await q(`select preco_venda::float as v, preco_promocional::float as p from produto where id = $1`, [l.lanche]))[0]).toEqual({ v: 30, p: 20 });
      // Acima da promoção, passa; os dois juntos (baixar o de venda e tirar a promoção), também.
      await expect(produtos.precoDoCanal(l.t, l.lanche, 'regem', 25, ator)).resolves.toMatchObject({ mudou: true });
      await produtos.atualizar(l.t, l.lanche, { precoVenda: 15, precoPromocional: null } as any);
      expect((await q(`select preco_venda::float as v, preco_promocional as p from produto where id = $1`, [l.lanche]))[0]).toEqual({ v: 15, p: null });
    });

    it('o par inválido já gravado: a vitrine mostra o preço de venda sem "de" e o fechamento cobra ele', async () => {
      const l = await loja(15);
      await q(`update produto set preco_promocional = 20 where id = $1`, [l.lanche]);
      const menu: any = await cardapio.menu(l.token);
      expect(menu.produtos.find((p: any) => p.id === l.lanche)).toMatchObject({ precoVenda: 15, precoDe: null });
      await expect(pedir(l)).resolves.toMatchObject({ ok: true, total: 15 });
    });
  });

  describe('PROMO-R1-05: o cupom de percentual negativo', () => {
    it('o cadastro recusa −10% (criar e editar pelo mesmo código)', async () => {
      const l = await loja();
      await expect(cardapio.criarCupom(l.t, null, { codigo: 'MENOS', tipo: 'percentual', valor: -10 })).rejects.toThrow(
        /percentual do cupom tem de ser maior que 0 e até 100/,
      );
      await cardapio.criarCupom(l.t, null, { codigo: 'DEZ', tipo: 'percentual', valor: 10 });
      await expect(cardapio.criarCupom(l.t, null, { codigo: 'DEZ', tipo: 'percentual', valor: -10 })).rejects.toThrow(/maior que 0/);
      expect((await q(`select valor::float as v from cupom where tenant_id = $1 and codigo = 'DEZ'`, [l.t]))[0].v).toBe(10);
      expect(await q(`select 1 from cupom where tenant_id = $1 and codigo = 'MENOS'`, [l.t])).toHaveLength(0);
    });

    it('o −10% já gravado não aumenta o pedido (antes: R$ 20 virava R$ 22) nem gasta um uso', async () => {
      const l = await loja(20);
      const cupomId = await cupomNovo(l, { codigo: 'NEGATIVO', tipo: 'percentual', valor: -10 });
      await expect(pedir(l, { cupom: 'NEGATIVO' })).resolves.toMatchObject({ ok: true, total: 20, desconto: 0 });
      expect(await usos(cupomId)).toHaveLength(0);
    });
  });

  describe('PROMO-R1-06: a vitrine e a sugestão só mostram o cupom que o fechamento aceita', () => {
    it('o que começa amanhã e o que esgotou ficam de fora das duas listas', async () => {
      const l = await loja();
      await cupomNovo(l, { codigo: 'VALE', valor: 5 });
      await cupomNovo(l, { codigo: 'AMANHA', valor: 5, validoDe: somarDias(hojeISO(), 1) });
      const esgotado = await cupomNovo(l, { codigo: 'ESGOTADO', valor: 5, maxUsos: 1 });
      await q(`insert into cupom_uso (tenant_id, cupom_id, telefone) values ($1,$2,'21999990000')`, [l.t, esgotado]);
      const sugestao: any[] = await cardapio.cuponsDisponiveis(l.token, undefined, 50);
      expect(sugestao.map((c) => c.codigo).sort()).toEqual(['VALE']);
      const vitrine: any = await cardapio.promosPublico(l.token);
      expect(vitrine.cupons.map((c: any) => c.codigo).sort()).toEqual(['VALE']);
      expect(Object.keys(vitrine.cupons[0]).sort()).toEqual(['codigo', 'minimo', 'tetoDesconto', 'tipo', 'validade', 'valor']);
      // E o fechamento recusa os dois com a mesma regra.
      await expect(pedir(l, { cupom: 'AMANHA' })).resolves.toMatchObject({ desconto: 0, total: 20 });
      await expect(pedir(l, { cupom: 'ESGOTADO' })).resolves.toMatchObject({ desconto: 0, total: 20 });
    });
  });

  // ───── auditoria de Promoções R1b (06/12/2026), frente C ─────
  describe('PROMO-R1-50: a vitrine leva o teto do percentual, como a sugestão do fechamento', () => {
    it('50% limitado a R$ 5,00: a vitrine e a sugestão mandam o teto; o fechamento de R$ 100 abate R$ 5,00', async () => {
      const l = await loja(100);
      await cupomNovo(l, { codigo: 'METADETETO', tipo: 'percentual', valor: 50, tetoDesconto: 5 });
      await cupomNovo(l, { codigo: 'SEMTETO', tipo: 'percentual', valor: 10 });
      const vitrine: any = await cardapio.promosPublico(l.token);
      const daVitrine = Object.fromEntries(vitrine.cupons.map((c: any) => [c.codigo, c.tetoDesconto]));
      // Antes: o campo não vinha e a vitrine dizia só "50% off".
      expect(daVitrine).toEqual({ METADETETO: 5, SEMTETO: null });
      const sugestao: any[] = await cardapio.cuponsDisponiveis(l.token, undefined, 100);
      expect(Object.fromEntries(sugestao.map((c) => [c.codigo, c.tetoDesconto]))).toEqual(daVitrine);
      await expect(pedir(l, { cupom: 'METADETETO' })).resolves.toMatchObject({ ok: true, desconto: 5, total: 95 });
    });
  });

  describe('PROMO-R1-42: a validade da vitrine é a data civil gravada', () => {
    it('31/12 volta "2026-12-31" (sem hora nem fuso — a tela formata sem `Date`), na sessão do banco em UTC também', async () => {
      const l = await loja();
      await cupomNovo(l, { codigo: 'ATEFIM', valor: 5, validade: '2099-12-31' });
      const c = await pool.connect();
      try {
        await c.query(`set timezone = 'UTC'`);
        const dbUtc = drizzle(c as any, { schema }) as any;
        const cardapioUtc = new CardapioService(dbUtc, vendas, delivery, {} as any, new FidelidadeService(dbUtc), new CashbackService(dbUtc), eventos, {} as any, auditoria);
        for (const s of [cardapio, cardapioUtc]) {
          const vitrine: any = await s.promosPublico(l.token);
          expect(vitrine.cupons.find((x: any) => x.codigo === 'ATEFIM').validade).toBe('2099-12-31');
        }
      } finally {
        await c.query('reset timezone').catch(() => {});
        c.release();
      }
    });
  });

  describe('PROMO-R1-41: o cupom abaixo do mínimo diz o mínimo (a tela o guarda e confere de novo)', () => {
    it('R$ 10 com mínimo de R$ 50: com a sacola vazia volta "não vale" com o mínimo; aos R$ 60, vale — e o pedido de R$ 60 leva o desconto', async () => {
      const l = await loja(30);
      await cupomNovo(l, { codigo: 'BANNER10', valor: 10, minimo: 50 });
      expect(await cardapio.validarCupomPublico(l.token, 'BANNER10', 0)).toMatchObject({ valido: false, desconto: 0, minimo: 50 });
      expect(await cardapio.validarCupomPublico(l.token, 'banner10', 60)).toMatchObject({ valido: true, desconto: 10 });
      await expect(pedir(l, { cupom: 'BANNER10', itens: [{ produtoId: l.lanche, quantidade: 2 }] })).resolves.toMatchObject({ ok: true, desconto: 10, total: 50 });
      // Os outros motivos não mandam `minimo` (a tela só diz "faltam R$ X" no do mínimo).
      expect((await cardapio.validarCupomPublico(l.token, 'NAOEXISTE', 60)).minimo).toBeUndefined();
    });
  });

  describe('PROMO-R1-22: o percentual pelos centavos', () => {
    it('R$ 10,35 com 50%: desconto R$ 5,18 e total R$ 5,17 (antes, 5,17 e 5,18)', async () => {
      const l = await loja(10.35);
      await cupomNovo(l, { codigo: 'METADE', tipo: 'percentual', valor: 50 });
      await expect(pedir(l, { cupom: 'METADE' })).resolves.toMatchObject({ ok: true, desconto: 5.18, total: 5.17 });
    });
  });
});
