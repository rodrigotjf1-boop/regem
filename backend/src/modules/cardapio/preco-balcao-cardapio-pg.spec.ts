import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ValidationPipe } from '@nestjs/common';
import * as schema from '../../db/schema';
import {
  canalDoCardapio,
  canalDoPedidoDoDelivery,
  precoAnunciadoNoCanal,
  precoBaseDoCanal,
  precoCardapioDoPedido,
  precoDaLinhaNoCanal,
  recusaDaPromocaoNoCardapio,
  sqlPrecoDoCardapio,
} from '../../common/preco-do-canal';
import { CashbackService } from '../cashback/cashback.service';
import { DeliveryService } from '../delivery/delivery.service';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { resumoDoPreco } from '../mister/mister-acoes';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { CreateProdutoDto } from '../produto/dto/create-produto.dto';
import { UpdateProdutoDto } from '../produto/dto/update-produto.dto';
import { exigirCanalDePreco } from '../produto/produto-canais';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PREÇO NO BALCÃO × O PREÇO NO CARDÁPIO DIGITAL (mig 609; protótipo `mockups/regem-preco-balcao-cardapio.html`, decisões P-1 a
// P-11). Pedido do dono de 22/12/2026, o primeiro dia do Mister Burger só no Regem: "tem que ter um preço balcão e um preço do
// delivery, preço do cardápio digital" — antes havia um preço só, e mudar o do cardápio mudava o do PDV junto.
//
// Cada caso abaixo FALHA no código de antes (não havia `preco_cardapio`: o cardápio cobrava o `preco_venda`), e a vitrine é
// comparada com o que o fechamento grava (V74, ERR-1508).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('preco-balcao-cardapio-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validar = (dto: any, body: unknown) => pipe.transform(body, { type: 'body', metatype: dto });

describe('a regra do preço de cada lugar (sem banco)', () => {
  it('o cardápio usa o preço dele; vazio = o do balcão (P-3); o balcão nunca usa o do cardápio', () => {
    expect(precoBaseDoCanal('cardapio', '20', '25.00')).toBe(25);
    expect(precoBaseDoCanal('cardapio', '20', null)).toBe(20);
    expect(precoBaseDoCanal('balcao', '20', '25.00')).toBe(20);
    // O gravado fora da faixa (zero, de antes da restrição) nunca vira "de graça" na leitura: vale o do balcão.
    expect(precoBaseDoCanal('cardapio', '20', '0')).toBe(20);
  });

  it('a promoção vale só no cardápio e se mede contra o preço do cardápio (P-5)', () => {
    const p = { precoVenda: '20', precoCardapio: '25', precoPromocional: '22' };
    expect(precoDaLinhaNoCanal('cardapio', p)).toBe(22);
    expect(precoAnunciadoNoCanal('cardapio', p)).toEqual({ preco: 22, precoDe: 25 });
    // No balcão (o QR da mesa), o preço do balcão, sem "de".
    expect(precoDaLinhaNoCanal('balcao', p)).toBe(20);
    expect(precoAnunciadoNoCanal('balcao', p)).toEqual({ preco: 20, precoDe: null });
    // Com variação, o preço DELA no canal, sem promoção (PROMO-R1-33).
    expect(precoDaLinhaNoCanal('cardapio', p, { precoVenda: '30', precoCardapio: '34' })).toBe(34);
    expect(precoDaLinhaNoCanal('cardapio', p, { precoVenda: '30', precoCardapio: null })).toBe(30);
    expect(precoAnunciadoNoCanal('cardapio', p, [{ precoVenda: '30', precoCardapio: '34' }, { precoVenda: '40', precoCardapio: null }])).toEqual({
      preco: 34,
      precoDe: null,
    });
    expect(recusaDaPromocaoNoCardapio('20', '25', '22')).toBeNull();
    expect(recusaDaPromocaoNoCardapio('20', '21', '22')).toMatch(/menor que o preço no cardápio digital \(R\$ 21,00\)/);
    expect(recusaDaPromocaoNoCardapio('20', null, '22')).toMatch(/menor que o preço de venda \(R\$ 20,00\)/);
  });

  it('o canal: o QR da mesa é o balcão; o cardápio sem mesa, o atendente e a ENTREGA lançada à mão, o cardápio (P-1/P-2)', () => {
    expect(canalDoCardapio('mesa', '7')).toBe('balcao');
    expect(canalDoCardapio('mesa', '')).toBe('cardapio');
    expect(canalDoCardapio('mesa', undefined)).toBe('cardapio');
    expect(canalDoCardapio('retirada', '7')).toBe('cardapio');
    expect(canalDoPedidoDoDelivery('cardapio', 'retirada')).toBe('cardapio');
    expect(canalDoPedidoDoDelivery('manual', 'entrega')).toBe('cardapio');
    expect(canalDoPedidoDoDelivery('manual', 'retirada')).toBe('balcao');
    expect(canalDoPedidoDoDelivery('ifood', 'entrega')).toBe('balcao');
  });

  it('o preço do cardápio que chega (P-11): vazio limpa, ausente mantém, zero / negativo / teto / 3 casas recusados', () => {
    expect(precoCardapioDoPedido(undefined)).toBeUndefined();
    expect(precoCardapioDoPedido(null)).toBeNull();
    expect(precoCardapioDoPedido('  ')).toBeNull();
    expect(precoCardapioDoPedido('24,9')).toBe('24.90');
    expect(() => precoCardapioDoPedido(0)).toThrow(/sairia de graça/);
    expect(() => precoCardapioDoPedido(-3)).toThrow(/maior que zero/);
    expect(() => precoCardapioDoPedido(1_000_000)).toThrow(/999\.999,99/);
    expect(() => precoCardapioDoPedido(10.555)).toThrow(/2 casas/);
    expect(() => precoCardapioDoPedido('abc')).toThrow(/inválido/);
    expect(() => sqlPrecoDoCardapio('p; drop table x')).toThrow(/apelido inválido/);
  });

  it('o DTO (V100): o preço do cardápio passa o pipe; zero e negativo recusados; null limpa; o balcão negativo recusado', async () => {
    const base = { nome: 'X-Teste', categoriaId: randomUUID(), precoVenda: 20 };
    expect(await validar(CreateProdutoDto, { ...base, precoCardapio: 24.9 })).toMatchObject({ precoCardapio: 24.9 });
    expect(await validar(UpdateProdutoDto, { precoCardapio: null })).toMatchObject({ precoCardapio: null });
    await expect(validar(CreateProdutoDto, { ...base, precoCardapio: 0 })).rejects.toBeTruthy();
    await expect(validar(UpdateProdutoDto, { precoCardapio: -1 })).rejects.toBeTruthy();
    await expect(validar(UpdateProdutoDto, { precoVenda: -1 })).rejects.toBeTruthy();
    await expect(validar(UpdateProdutoDto, { variacoes: [{ nome: 'G', precoVenda: 30, precoCardapio: 0 }] })).rejects.toBeTruthy();
    expect(await validar(UpdateProdutoDto, { variacoes: [{ nome: 'G', precoVenda: 30, precoCardapio: 34 }] })).toMatchObject({
      variacoes: [{ nome: 'G', precoVenda: 30, precoCardapio: 34 }],
    });
  });

  it('a Gestão do catálogo ganha o canal "cardapio"', () => {
    expect(exigirCanalDePreco('cardapio')).toBe('cardapio');
    expect(() => exigirCanalDePreco('gogem')).toThrow(/regem.*cardapio.*ifood.*99food/);
  });

  it('o Mister (P-10): o "regem" muda o do balcão e avisa quando o cardápio tem preço próprio', () => {
    const m = { nome: 'X-Burger', para: 30, canais: [{ canal: 'regem' as const, de: 25 }], temPromocao: false, promocao: null, todasAsLojas: false };
    expect(resumoDoPreco(m)).not.toMatch(/preço próprio/);
    expect(resumoDoPreco({ ...m, temPrecoNoCardapio: true, precoNoCardapio: 32 })).toMatch(
      /O cardápio digital tem preço próprio \(R\$ 32,00\) e continua como está: ele muda em Cadastros › Cardápio ou em Delivery › Gestão do catálogo\./,
    );
  });
});

descrever('o preço do balcão e o do cardápio digital no pedido, na vitrine e no cadastro (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const registros: any[] = [];
  const auditoria = { registrar: async (r: any) => void registros.push(r) } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
  const cashback = new CashbackService(db);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };
  const ator = { id: null, perfil: 'gerente' };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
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
        'cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cashback_produto_valor', 'cashback_plano', 'pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'comanda_item_complemento',
        'comanda_item', 'pedido_externo', 'lancamento_caixa', 'comanda', 'mesa', 'cliente', 'cardapio_senha_seq', 'cardapio_config', 'produto_sugestao', 'produto_variacao',
        'produto', 'categoria_produto', 'colaborador', 'funcao', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // Lanche: R$ 20 no balcão e R$ 25 no cardápio digital. Refri: R$ 8 nos dois (cardápio em branco). Suco: variação Grande com
  // R$ 30 no balcão e R$ 34 no cardápio.
  async function loja(modo: 'retirada' | 'mesa' = 'retirada') {
    const t = (await q(`insert into empresa (nome) values ('teste preço balcão e cardápio') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerente','gerente') returning id`, [t]))[0].id as string;
    const gestor = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [t, funcao]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
    const produtoNovo = async (nome: string, venda: number, cardapioDigital: number | null, promo: number | null = null) =>
      (await q(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, preco_cardapio, preco_promocional, vai_para_producao, controla_estoque)
         values ($1,$2,$3,$4,$5,$6,false,false) returning id`,
        [t, nome, categoria, venda, cardapioDigital, promo],
      ))[0].id as string;
    const lanche = await produtoNovo('Lanche de teste', 20, 25);
    const refri = await produtoNovo('Refri de teste', 8, null);
    const suco = await produtoNovo('Suco de teste', 10, 12);
    const grande = (await q(
      `insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, preco_cardapio) values ($1,$2,'Grande',30,34) returning id`,
      [t, suco],
    ))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, pagamentos) values ($1,$2,$3,true,$4,'["pix","cartao","entrega"]'::jsonb)`, [
      t,
      u,
      token,
      modo,
    ]);
    return { t, u, gestor, categoria, token, lanche, refri, suco, grande, produtoNovo };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  // Na forma do cadastro (sem o 55): é nela que os pontos moram (ERR-1916).
  const telefone = () => `219${Math.floor(10000000 + Math.random() * 89999999)}`;
  const pedir = (l: Loja, itens: { produtoId: string; quantidade: number; variacaoId?: string }[], extra: Record<string, unknown> = {}) =>
    cardapio.receberPedido(l.token, {
      tipo: 'retirada',
      cliente: 'Cliente de teste',
      telefone: telefone(),
      formaPagamento: 'entrega',
      confirmarRepetido: true,
      itens,
      ...extra,
    } as any) as Promise<any>;
  const itensDoPedido = async (t: string) =>
    (await q(`select itens, total::float8 as total from pedido_externo where tenant_id = $1 order by criado_em desc limit 1`, [t]))[0];

  it('o cardápio digital cobra o preço do cardápio, e a vitrine anuncia o mesmo (antes: R$ 20, o do balcão)', async () => {
    const l = await loja();
    const menu: any = await cardapio.menu(l.token);
    const anunciado = menu.produtos.find((p: any) => p.id === l.lanche);
    expect(anunciado).toMatchObject({ precoVenda: 25, precoDe: null });
    const r = await pedir(l, [{ produtoId: l.lanche, quantidade: 2 }]);
    expect(r).toMatchObject({ ok: true, total: 50 });
    const gravado = await itensDoPedido(l.t);
    expect(gravado.itens[0]).toMatchObject({ precoUnitario: anunciado.precoVenda });
  });

  it('em branco, o cardápio cobra o do balcão (P-3)', async () => {
    const l = await loja();
    const menu: any = await cardapio.menu(l.token);
    expect(menu.produtos.find((p: any) => p.id === l.refri)).toMatchObject({ precoVenda: 8 });
    expect(await pedir(l, [{ produtoId: l.refri, quantidade: 1 }])).toMatchObject({ ok: true, total: 8 });
  });

  it('a variação: o preço dela no cardápio, na vitrine e no pedido (antes: R$ 30)', async () => {
    const l = await loja();
    const menu: any = await cardapio.menu(l.token);
    const suco = menu.produtos.find((p: any) => p.id === l.suco);
    expect(suco.variacoes).toEqual([expect.objectContaining({ id: l.grande, precoVenda: 34 })]);
    expect(suco).toMatchObject({ precoVenda: 34, precoDe: null });
    expect(await pedir(l, [{ produtoId: l.suco, variacaoId: l.grande, quantidade: 1 }])).toMatchObject({ ok: true, total: 34 });
  });

  it('a promoção se mede contra o preço do cardápio: a vitrine mostra "de 25 por 22" e o pedido cobra 22', async () => {
    const l = await loja();
    // 22 é maior que o balcão (20): antes a promoção não valia (o "por" tinha de ser menor que o preço de venda).
    const promo = await l.produtoNovo('Combo em promoção', 20, 25, 22);
    const menu: any = await cardapio.menu(l.token);
    expect(menu.produtos.find((p: any) => p.id === promo)).toMatchObject({ precoVenda: 22, precoDe: 25 });
    expect(await pedir(l, [{ produtoId: promo, quantidade: 1 }])).toMatchObject({ ok: true, total: 22 });
    // O "Peça também" usa a mesma régua (o produto e a variação).
    await q(`insert into produto_sugestao (tenant_id, produto_id, sugerido_id, ordem) values ($1,$2,$3,0), ($1,$2,$4,1)`, [l.t, l.refri, promo, l.suco]);
    const sugestoes: any[] = await cardapio.pecaTambem(l.token, l.refri);
    expect(sugestoes.find((s) => s.id === promo)).toMatchObject({ preco: 22, precoDe: 25 });
    expect(sugestoes.find((s) => s.id === l.suco)).toMatchObject({ preco: 34, precoDe: null });
  });

  it('o QR da MESA (a comanda, o preço do balcão): a vitrine com a mesa mostra o do balcão, sem promoção, e a comanda cobra o mesmo', async () => {
    const l = await loja('mesa');
    const promo = await l.produtoNovo('Combo em promoção', 30, null, 25);
    // Sem a mesa, o cardápio digital (com a promoção).
    const semMesa: any = await cardapio.menu(l.token);
    expect(semMesa.produtos.find((p: any) => p.id === promo)).toMatchObject({ precoVenda: 25, precoDe: 30 });
    expect(semMesa.produtos.find((p: any) => p.id === l.lanche)).toMatchObject({ precoVenda: 25 });
    // Com a mesa: o do balcão, sem "de" — antes mostrava "de 30 por 25" e a comanda cobrava 30 (o defeito do QR da mesa).
    const naMesa: any = await cardapio.menu(l.token, undefined, '7');
    expect(naMesa.produtos.find((p: any) => p.id === promo)).toMatchObject({ precoVenda: 30, precoDe: null });
    expect(naMesa.produtos.find((p: any) => p.id === l.lanche)).toMatchObject({ precoVenda: 20 });
    expect(naMesa.produtos.find((p: any) => p.id === l.suco).variacoes[0]).toMatchObject({ precoVenda: 30 });
    const r = await pedir(l, [{ produtoId: l.lanche, quantidade: 1 }, { produtoId: promo, quantidade: 1 }], { mesa: '7' });
    expect(r).toMatchObject({ ok: true, modo: 'mesa' });
    const naComanda = await q(
      `select ci.produto_id, ci.preco_unitario::float8 as preco from comanda_item ci join comanda c on c.id = ci.comanda_id where c.tenant_id = $1`,
      [l.t],
    );
    const preco = new Map(naComanda.map((i: any) => [i.produto_id, i.preco]));
    expect(preco.get(l.lanche)).toBe(naMesa.produtos.find((p: any) => p.id === l.lanche).precoVenda);
    expect(preco.get(promo)).toBe(naMesa.produtos.find((p: any) => p.id === promo).precoVenda);
  });

  it('o pedido lançado à mão: a ENTREGA cobra o do cardápio, a retirada o do balcão; o item acrescentado segue o pedido', async () => {
    const l = await loja();
    const entrega: any = await delivery.criarManual(l.t, l.u, {
      tipo: 'entrega',
      clienteNome: 'Cliente de teste',
      enderecoRua: 'Rua de teste',
      enderecoNumero: '10',
      enderecoBairro: 'Centro',
      itens: [{ produtoId: l.lanche, quantidade: 1 }, { produtoId: l.suco, variacaoId: l.grande, quantidade: 1 }],
    } as any);
    expect(Number(entrega.total)).toBe(25 + 34);
    const retirada: any = await delivery.criarManual(l.t, l.u, {
      tipo: 'retirada',
      clienteNome: 'Cliente de teste',
      itens: [{ produtoId: l.lanche, quantidade: 1 }, { produtoId: l.suco, variacaoId: l.grande, quantidade: 1 }],
    } as any);
    expect(Number(retirada.total)).toBe(20 + 30);

    const itensDaVenda = (comandaId: string) =>
      q(`select produto_id, preco_unitario::float8 as preco from comanda_item where comanda_id = $1 order by created_at, id`, [comandaId]);
    const aceiteEntrega: any = await delivery.aceitar(l.t, l.gestor, entrega.id);
    await delivery.alterar({ tenantId: l.t, colaboradorId: l.gestor }, entrega.id, { adicionar: [{ produtoId: l.lanche, quantidade: 1 }] } as any);
    expect((await itensDaVenda(aceiteEntrega.comandaId)).filter((i: any) => i.produto_id === l.lanche).map((i: any) => i.preco)).toEqual([25, 25]);
    const aceiteRetirada: any = await delivery.aceitar(l.t, l.gestor, retirada.id);
    await delivery.alterar({ tenantId: l.t, colaboradorId: l.gestor }, retirada.id, { adicionar: [{ produtoId: l.lanche, quantidade: 1 }] } as any);
    expect((await itensDaVenda(aceiteRetirada.comandaId)).filter((i: any) => i.produto_id === l.lanche).map((i: any) => i.preco)).toEqual([20, 20]);
  });

  it('o vale do cashback por pontos vale o preço do cardápio digital (P-9)', async () => {
    const l = await loja();
    const plano = (await q(`insert into cashback_plano (tenant_id, tipo, ativo) values ($1,'pontos',true) returning id`, [l.t]))[0].id as string;
    await q(`insert into cashback_produto_valor (tenant_id, plano_id, produto_id, pontos) values ($1,$2,$3,50), ($1,$2,$4,20)`, [l.t, plano, l.lanche, l.refri]);
    const [p] = (await cashback.planosPublicos(l.t)).filter((x: any) => x.id === plano);
    const preco = new Map(p.produtos.map((x: any) => [x.produtoId, x.precoVenda]));
    expect(preco.get(l.lanche)).toBe(25);
    expect(preco.get(l.refri)).toBe(8);
    // O RESGATE grava o vale com o mesmo valor que a vitrine mostrou (achado 9): o do cardápio digital; em branco, o do balcão.
    const tel = telefone();
    await q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id) values ($1, $2, 'pontos', 500, 'credito', $3)`, [l.t, tel, plano]);
    const vale = async (produtoId: string) => {
      const r: any = await cashback.resgatarProduto(l.t, tel, produtoId);
      return Number((await q(`select valor from cashback_vale where id = $1`, [r.valeId]))[0].valor);
    };
    expect(await vale(l.lanche)).toBe(25);
    expect(await vale(l.refri)).toBe(8);
  });

  describe('o cadastro (Cadastros › Cardápio e a Gestão do catálogo)', () => {
    it('criar com os dois preços; o zero no cardápio é recusado (P-11); a variação também', async () => {
      const l = await loja();
      const novo: any = await produtos.criar(l.t, randomUUID(), 'gerente', {
        nome: 'X-Novo',
        categoriaId: l.categoria,
        precoVenda: 18,
        precoCardapio: 21.5,
        variacoes: [{ nome: 'Duplo', precoVenda: 24, precoCardapio: 27 }],
      } as any);
      expect((await q(`select preco_venda::text as v, preco_cardapio::text as c from produto where id = $1`, [novo.id]))[0]).toEqual({ v: '18', c: '21.50' });
      expect(await q(`select nome, preco_cardapio::text as c from produto_variacao where produto_id = $1`, [novo.id])).toEqual([{ nome: 'Duplo', c: '27.00' }]);
      await expect(
        produtos.criar(l.t, randomUUID(), 'gerente', { nome: 'X-Zero', categoriaId: l.categoria, precoVenda: 18, precoCardapio: 0 } as any),
      ).rejects.toThrow(/sairia de graça/);
      await expect(
        produtos.criar(l.t, randomUUID(), 'gerente', {
          nome: 'X-Zero-Var',
          categoriaId: l.categoria,
          precoVenda: 18,
          variacoes: [{ nome: 'Duplo', precoVenda: 24, precoCardapio: 0 }],
        } as any),
      ).rejects.toThrow(/variação "Duplo".*sairia de graça/);
      await expect(produtos.criar(l.t, randomUUID(), 'gerente', { nome: 'X-Neg', categoriaId: l.categoria, precoVenda: -1 } as any)).rejects.toThrow(
        /não pode ser negativo/,
      );
      // A restrição do banco é a última trava (V109).
      await expect(q(`update produto set preco_cardapio = 0 where id = $1`, [novo.id])).rejects.toMatchObject({ code: '23514' });
    });

    it('editar: só o preço que veio muda, com a auditoria de → para (P-6); vazio volta ao do balcão', async () => {
      const l = await loja();
      registros.length = 0;
      await produtos.atualizar(l.t, l.lanche, { precoCardapio: 26.9 } as any, ator);
      expect((await q(`select preco_venda::text as v, preco_cardapio::text as c from produto where id = $1`, [l.lanche]))[0]).toEqual({ v: '20', c: '26.90' });
      expect(registros.filter((r) => r.acao === 'mudou_preco_do_canal').map((r) => r.detalhe)).toEqual([
        expect.objectContaining({ canal: 'cardapio', de: '25.00', para: '26.90' }),
      ]);
      registros.length = 0;
      await produtos.atualizar(l.t, l.lanche, { precoCardapio: null } as any, ator);
      expect((await q(`select preco_cardapio from produto where id = $1`, [l.lanche]))[0].preco_cardapio).toBeNull();
      expect(registros.map((r) => r.detalhe)).toEqual([expect.objectContaining({ canal: 'cardapio', de: '26.90', para: null })]);
      // O mesmo valor não audita.
      registros.length = 0;
      await produtos.atualizar(l.t, l.lanche, { precoVenda: 20 } as any, ator);
      expect(registros.filter((r) => r.acao === 'mudou_preco_do_canal')).toEqual([]);
      // A variação ganha o preço do cardápio pela troca das variações (quem tem "Ver valores em R$").
      await produtos.atualizar(l.t, l.suco, { variacoes: [{ nome: 'Grande', precoVenda: 31, precoCardapio: 35 }] } as any, ator, true);
      expect(await q(`select preco_venda::text as v, preco_cardapio::text as c from produto_variacao where produto_id = $1 and deleted_at is null`, [l.suco])).toEqual([
        { v: '31', c: '35.00' },
      ]);
    });

    it('a variação muda NO LUGAR (V171, achado 2): o id fica, o preço do cardápio que não veio fica; a que saiu é apagada; a nova nasce', async () => {
      const l = await loja();
      const vivas = () =>
        q(`select id, nome, preco_venda::text as v, preco_cardapio::text as c from produto_variacao where produto_id = $1 and deleted_at is null order by nome`, [l.suco]);
      const media = (await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda) values ($1,$2,'Média',20) returning id`, [l.t, l.suco]))[0]
        .id as string;
      // Pelo id: o nome muda e o id fica. O preço do cardápio AUSENTE mantém o de hoje (V16).
      await produtos.atualizar(l.t, l.suco, { variacoes: [{ id: l.grande, nome: 'Grande 700 ml', precoVenda: 30 }, { id: media, nome: 'Média', precoVenda: 20 }] } as any, ator, true);
      expect(await vivas()).toEqual([
        { id: l.grande, nome: 'Grande 700 ml', v: '30', c: '34.00' },
        { id: media, nome: 'Média', v: '20', c: null },
      ]);
      // Sem id (a tela antiga), pelo nome sem diferença de maiúsculas; a Média sai (soft-delete) e a Pequena nasce.
      await produtos.atualizar(l.t, l.suco, { variacoes: [{ nome: 'grande 700 ML', precoVenda: 30, precoCardapio: 34 }, { nome: 'Pequena', precoVenda: 7 }] } as any, ator, true);
      const depois = await vivas();
      expect(depois.find((v: any) => v.id === l.grande)).toMatchObject({ v: '30', c: '34.00' });
      expect(depois.map((v: any) => v.nome).sort()).toEqual(['Pequena', 'grande 700 ML']);
      expect((await q(`select deleted_at is not null as apagada from produto_variacao where id = $1`, [media]))[0].apagada).toBe(true);
    });

    it('sem "Ver valores em R$", o preço da variação não muda nem nasce variação (403, nada gravado); com ele, a auditoria de → para (achados 3 e 7)', async () => {
      const l = await loja();
      const variacao = () => q(`select preco_venda::text as v, preco_cardapio::text as c, nome from produto_variacao where id = $1`, [l.grande]).then((r) => r[0]);
      // Só a situação da resposta entra na comparação: se gravar (o código de antes), o produto devolvido não vai para a mensagem.
      const situacao = (p: Promise<unknown>) =>
        p.then(
          () => 'gravou',
          (e: any) => e?.status ?? String(e?.message ?? e).slice(0, 200),
        );
      // O cardápio digital da variação a R$ 1 por quem não vê valores: recusado e nada muda.
      expect(
        await situacao(produtos.atualizar(l.t, l.suco, { nome: 'Suco novo', variacoes: [{ id: l.grande, nome: 'Grande', precoVenda: 30, precoCardapio: 1 }] } as any, ator, false)),
      ).toBe(403);
      expect(await variacao()).toEqual({ v: '30', c: '34.00', nome: 'Grande' });
      expect((await q(`select nome from produto where id = $1`, [l.suco]))[0].nome).toBe('Suco de teste');
      // O do balcão também, e a variação nova (ela nasce com preço).
      expect(await situacao(produtos.atualizar(l.t, l.suco, { variacoes: [{ id: l.grande, nome: 'Grande', precoVenda: 1, precoCardapio: 34 }] } as any, ator, false))).toBe(403);
      expect(
        await situacao(
          produtos.atualizar(l.t, l.suco, { variacoes: [{ id: l.grande, nome: 'Grande', precoVenda: 30, precoCardapio: 34 }, { nome: 'Nova', precoVenda: 5 }] } as any, ator, false),
        ),
      ).toBe(403);
      // Salvar a lista inteira com os MESMOS preços (a tela manda tudo) passa — o nome da variação muda.
      registros.length = 0;
      await produtos.atualizar(l.t, l.suco, { variacoes: [{ id: l.grande, nome: 'Grande 700 ml', precoVenda: 30, precoCardapio: 34 }] } as any, ator, false);
      expect(await variacao()).toEqual({ v: '30', c: '34.00', nome: 'Grande 700 ml' });
      expect(registros.filter((r) => r.acao === 'mudou_preco_do_canal')).toEqual([]);
      // Com o direito: muda e audita cada preço da variação, de → para.
      await produtos.atualizar(l.t, l.suco, { variacoes: [{ id: l.grande, nome: 'Grande 700 ml', precoVenda: 31, precoCardapio: null }] } as any, ator, true);
      expect(registros.filter((r) => r.acao === 'mudou_preco_do_canal').map((r) => r.detalhe)).toEqual([
        expect.objectContaining({ variacao: 'Grande 700 ml', variacaoId: l.grande, canal: 'regem', de: '30.00', para: '31.00', origem: 'cadastros' }),
        expect.objectContaining({ variacao: 'Grande 700 ml', variacaoId: l.grande, canal: 'cardapio', de: '34.00', para: null, origem: 'cadastros' }),
      ]);
    });

    it('a promoção contra o preço do cardápio, no editar: o "por" tem de ser menor que ele', async () => {
      const l = await loja();
      // Lanche: balcão 20, cardápio 25 → a promoção de 22 vale.
      await produtos.atualizar(l.t, l.lanche, { precoPromocional: 22 } as any, ator);
      // Baixar o cardápio para 21 deixaria a promoção (22) mais cara: recusado, e nada muda.
      await expect(produtos.atualizar(l.t, l.lanche, { precoCardapio: 21 } as any, ator)).rejects.toThrow(/menor que o preço no cardápio digital/);
      expect((await q(`select preco_cardapio::text as c from produto where id = $1`, [l.lanche]))[0].c).toBe('25.00');
      // Mudar o do balcão não pesa na promoção quando o cardápio tem preço próprio.
      await produtos.atualizar(l.t, l.lanche, { precoVenda: 15 } as any, ator);
      expect((await q(`select preco_venda::text as v from produto where id = $1`, [l.lanche]))[0].v).toBe('15');
    });

    it('a Gestão do catálogo (`preco-canal`): o canal "cardapio" grava, limpa com vazio, recusa o zero e confere a promoção', async () => {
      const l = await loja();
      registros.length = 0;
      expect(await produtos.precoDoCanal(l.t, l.refri, 'cardapio', '9,50', ator)).toEqual({ canal: 'cardapio', valor: '9.50', mudou: true });
      expect(registros.map((r) => r.detalhe)).toEqual([expect.objectContaining({ canal: 'cardapio', de: null, para: '9.50' })]);
      // O balcão NÃO muda junto (o defeito do dono: mudar o preço na Gestão mudava o do PDV).
      expect((await q(`select preco_venda::text as v from produto where id = $1`, [l.refri]))[0].v).toBe('8');
      expect(await produtos.precoDoCanal(l.t, l.refri, 'cardapio', '', ator)).toEqual({ canal: 'cardapio', valor: null, mudou: true });
      expect((await q(`select preco_cardapio from produto where id = $1`, [l.refri]))[0].preco_cardapio).toBeNull();
      await expect(produtos.precoDoCanal(l.t, l.refri, 'cardapio', 0, ator)).rejects.toThrow(/sairia de graça/);
      await expect(produtos.precoDoCanal(l.t, l.refri, 'cardapio', undefined, ator)).rejects.toThrow(/Informe o preço no cardápio digital/);
      // Promoção de 22 com o cardápio a 25: baixar o cardápio para 20 é recusado; baixar o BALCÃO para 10 vale.
      await q(`update produto set preco_promocional = 22 where id = $1`, [l.lanche]);
      await expect(produtos.precoDoCanal(l.t, l.lanche, 'cardapio', 20, ator)).rejects.toThrow(/menor que o preço no cardápio digital \(R\$ 20,00\)/);
      expect(await produtos.precoDoCanal(l.t, l.lanche, 'regem', 10, ator)).toMatchObject({ mudou: true });
      expect((await q(`select preco_cardapio::text as c from produto where id = $1`, [l.lanche]))[0].c).toBe('25.00');
      // Em branco no cardápio, a promoção volta a se medir pelo balcão (10): limpar é recusado.
      await expect(produtos.precoDoCanal(l.t, l.lanche, 'cardapio', null, ator)).rejects.toThrow(/menor que o preço de venda \(R\$ 10,00\)/);
    });

    it('o "Duplicar" copia os dois preços, também os das variações; a lista traz o preço do cardápio', async () => {
      const l = await loja();
      const copia: any = await produtos.duplicar(l.t, l.suco);
      expect((await q(`select preco_venda::text as v, preco_cardapio::text as c from produto where id = $1`, [copia.id]))[0]).toEqual({ v: '10', c: '12.00' });
      expect(await q(`select preco_venda::text as v, preco_cardapio::text as c from produto_variacao where produto_id = $1`, [copia.id])).toEqual([
        { v: '30', c: '34.00' },
      ]);
      const lista: any[] = await produtos.listar(l.t, true, null);
      expect(lista.find((p) => p.id === l.lanche)).toMatchObject({ precoCardapio: '25.00' });
      expect(lista.find((p) => p.id === l.refri)).toMatchObject({ precoCardapio: null });
    });
  });
});
