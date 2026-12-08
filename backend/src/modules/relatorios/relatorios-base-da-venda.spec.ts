import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { DashboardService } from '../dashboard/dashboard.service';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BASE DA VENDA NOS RELATÓRIOS — auditoria de Relatórios, rodada 1, frente A (REL-R1-01, 03, 07, 11, 12 e 13).
//
// A conta OFICIAL (`common/faturamento.ts`; Relatórios › Vendas, série por mês, Conferência de valores e Painel) já somava
// R$ 159,00 na Loja A: a comanda do pedido que vale entra pelo pedido (produto + entrega e serviço da loja) e o pedido aceito
// ainda sem comanda também é venda; o pedido que o canal cancelou fica fora, mesmo com a comanda "fechada". Os outros
// relatórios escolhiam as próprias comandas:
//   • 01 — a aba Delivery: 1 pedido e R$ 90,00 (a comanda, pela hora em que fechou) contra 2 pedidos e R$ 159,00;
//   • 03 — Curva ABC, ranking e atendentes somavam os R$ 91,00 das comandas dos pedidos cancelados pelo canal;
//   • 07 — o "Vendas hoje" do Painel contava 3 (toda comanda fechada), e o ticket de R$ 79,50 dividia pelas 2 vendas que valem;
//   • 11 — os atendentes se agrupavam pelo NOME: dois "Alex Silva" viravam uma linha de R$ 100,00;
//   • 12 — o ranking e os mais vendidos se agrupavam pela DESCRIÇÃO: o produto renomeado e outro com o nome antigo davam
//     R$ 65,00 e R$ 35,00 (a Curva ABC, pelo produto, R$ 70,00 e R$ 30,00);
//   • 13 — 37 produtos vendidos: a Curva ABC devolvia 37, o ranking 30 e os mais vendidos 20, e a tela dizia "de 30".
// Contra o Postgres real, com a sessão do banco em dois fusos (a venda das 22h40 de Brasília já é o dia seguinte em UTC).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe.each(['UTC', 'America/Sao_Paulo']) : describe.skip.each(['UTC']);
if (!URL_PG) console.warn('relatorios-base-da-venda.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// Datas FIXAS: sexta, 20/11/2026, no relógio de Brasília.
const DIA = '2026-11-20';
const br = (hora: string) => `${DIA} ${hora}-03`;

descrever('a base da venda nos relatórios (sessão do banco em %s)', (fuso) => {
  const pool = new Pool({ connectionString: URL_PG, options: `-c timezone=${fuso}` });
  const db = drizzle(pool) as any;
  const relatorios = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
  const painel = new DashboardService(db);
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  const empresa = async (nome: string) => {
    const [{ id }] = await q(`insert into empresa (nome) values ($1) returning id`, [nome]);
    empresas.push(id);
    return id as string;
  };
  const loja = async (t: string, nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
  const colaborador = async (t: string, nome: string) => (await q(`insert into colaborador (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nome]))[0].id as string;
  const produto = async (t: string, nome: string) => (await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, $2, 10) returning id::text as id`, [t, nome]))[0].id as string;
  /** Uma comanda FECHADA às `hora` (Brasília) com os itens [descrição, quantidade, preço, produto]. */
  const comanda = async (t: string, u: string, hora: string, itens: [string, number, number, string | null][], abertaPor: string | null = null) => {
    const total = itens.reduce((s, [, qtd, preco]) => s + qtd * preco, 0);
    const [{ id }] = await q(
      `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em, aberta_por_id)
       values ($1, $2, 'fechada', $3, 'dinheiro', $4::timestamptz - interval '15 minutes', $4::timestamptz, $5) returning id`,
      [t, u, total, br(hora), abertaPor],
    );
    for (const [descricao, qtd, preco, prod] of itens)
      await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario, produto_id) values ($1, $2, $3, $4, $5, $6)`, [t, id, descricao, qtd, preco, prod]);
    return id as string;
  };
  /** Um pedido de canal que CHEGOU às `hora` (Brasília). */
  const pedido = (t: string, u: string, hora: string, o: { canal: string; status: string; bruto: number; entregaLoja?: number; servicoLoja?: number; comanda?: string | null; bairro?: string }) =>
    q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, taxa_entrega, taxa_entrega_dono,
                                   taxas_extras_detalhe, comanda_id, endereco_bairro, criado_em, confirmado_em, cancelado_em)
       values ($1, $2, $3, $4, 'entrega', $5, $5, $6, 'loja', $7::jsonb, $8, $9, $10::timestamptz, $10::timestamptz,
               case when $4 = 'cancelado' then $10::timestamptz + interval '40 minutes' end)`,
      [
        t, u, o.canal, o.status, o.bruto, o.entregaLoja ?? 0,
        JSON.stringify(o.servicoLoja ? [{ tipo: 'SERVICE_FEE', rotulo: 'Serviço', valor: o.servicoLoja, dono: 'loja' }] : []),
        o.comanda ?? null, o.bairro ?? null, br(hora),
      ],
    );

  // ── 01, 03 e 07: a Loja A do PDF ──
  let tBase = '';
  let lojaA = '';
  let ana = '';
  let burger = '';
  // ── 11: dois "Alex Silva" ──
  let tHomonimos = '';
  let alex1 = '';
  let alex2 = '';
  // ── 12: o produto renomeado ──
  let tRenomeio = '';
  let lancheP = '';
  let lancheQ = '';
  // ── 13: 37 produtos ──
  let tTrintaESete = '';

  beforeAll(async () => {
    tBase = await empresa('Relatórios R1 — base da venda');
    lojaA = await loja(tBase, 'Loja A');
    const lojaB = await loja(tBase, 'Loja B');
    ana = await colaborador(tBase, 'Ana do caixa');
    burger = await produto(tBase, 'Burger');
    // P1: o pedido do iFood que vale, com a comanda de R$ 90,00, entrega da loja de R$ 12,00 e serviço da loja de R$ 5,00.
    const c1 = await comanda(tBase, lojaA, '19:10:00', [['Burger', 2, 45, burger]], ana);
    await pedido(tBase, lojaA, '19:00:00', { canal: 'ifood', status: 'confirmado', bruto: 90, entregaLoja: 12, servicoLoja: 5, comanda: c1, bairro: 'Centro' });
    // P2: o pedido do cardápio aceito, de R$ 52,00, ainda sem comanda — às 22h40 de Brasília (em UTC, já é o dia 21).
    await pedido(tBase, lojaA, '22:40:00', { canal: 'cardapio', status: 'confirmado', bruto: 52, bairro: 'Jardim' });
    // 03: duas comandas FECHADAS (R$ 80,00 e R$ 11,00) de pedidos que o canal cancelou — o cancelamento não mexe na comanda.
    const c3 = await comanda(tBase, lojaA, '20:00:00', [['Pizza cancelada', 1, 80, null]]);
    await pedido(tBase, lojaA, '19:55:00', { canal: 'ifood', status: 'cancelado', bruto: 80, comanda: c3, bairro: 'Centro' });
    const c4 = await comanda(tBase, lojaA, '20:30:00', [['Suco cancelado', 1, 11, null]]);
    await pedido(tBase, lojaA, '20:25:00', { canal: '99food', status: 'cancelado', bruto: 11, comanda: c4, bairro: 'Centro' });
    // Na Loja B, uma venda de balcão: não entra no recorte da Loja A.
    await comanda(tBase, lojaB, '12:00:00', [['Prato da Loja B', 1, 33, null]]);

    tHomonimos = await empresa('Relatórios R1 — homônimos');
    const lojaH = await loja(tHomonimos, 'Loja H');
    alex1 = await colaborador(tHomonimos, 'Alex Silva');
    alex2 = await colaborador(tHomonimos, 'Alex Silva');
    await comanda(tHomonimos, lojaH, '12:00:00', [['Prato', 1, 35, null]], alex1);
    await comanda(tHomonimos, lojaH, '13:00:00', [['Prato', 1, 65, null]], alex2);
    await comanda(tHomonimos, lojaH, '14:00:00', [['Café', 1, 10, null]]); // sem operador

    tRenomeio = await empresa('Relatórios R1 — renomeio');
    const lojaR = await loja(tRenomeio, 'Loja R');
    lancheP = await produto(tRenomeio, 'Lanche novo'); // vendido antes ("Lanche antigo") e depois ("Lanche novo") do renomeio
    lancheQ = await produto(tRenomeio, 'Lanche antigo'); // outro produto, com o nome antigo do primeiro
    await comanda(tRenomeio, lojaR, '11:00:00', [['Lanche antigo', 1, 35, lancheP]]);
    await comanda(tRenomeio, lojaR, '15:00:00', [['Lanche novo', 1, 35, lancheP]]);
    await comanda(tRenomeio, lojaR, '16:00:00', [['Lanche antigo', 1, 30, lancheQ]]);

    tTrintaESete = await empresa('Relatórios R1 — 37 produtos');
    const loja37 = await loja(tTrintaESete, 'Loja 37');
    // 36 produtos cadastrados (o de número k vende k unidades) e uma linha avulsa, sem produto, em duas comandas: 37 linhas.
    const itens: [string, number, number, string | null][] = [];
    for (let k = 1; k <= 36; k++) itens.push([`Produto ${String(k).padStart(2, '0')}`, k, 2, await produto(tTrintaESete, `Produto ${String(k).padStart(2, '0')}`)]);
    await comanda(tTrintaESete, loja37, '12:00:00', [...itens.slice(0, 18), ['Avulso sem cadastro', 20, 1, null]]);
    await comanda(tTrintaESete, loja37, '18:00:00', [...itens.slice(18), ['Avulso sem cadastro', 20, 1, null]]);
  });

  afterAll(async () => {
    for (const t of empresas) {
      for (const tabela of ['pedido_externo', 'comanda_item', 'comanda', 'produto', 'colaborador']) await q(`delete from ${tabela} where tenant_id = $1`, [t]);
      await q(`delete from unidade where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  it('a sessão do banco está no fuso pedido', async () => {
    expect((await q('show timezone'))[0].TimeZone).toBe(fuso);
  });

  it('a conta OFICIAL da Loja A é R$ 159,00 em 2 vendas: Vendas, série por mês, Conferência e Painel (a referência)', async () => {
    const v: any = await relatorios.vendasOficiais(tBase, DIA, DIA, true, lojaA);
    expect(v.resumo).toMatchObject({ vendas: 2, faturado: 159, ticketMedio: 79.5 });
    expect((await relatorios.faturamentoPeriodo(tBase, DIA, DIA, lojaA)).total).toBe(159);
    const conf: any = await relatorios.conferenciaValores(tBase, DIA, DIA, true, lojaA); // com "Ver valores em R$" (REL-R1-04 mudou a assinatura)
    expect(conf.total).toMatchObject({ pedidos: 2, faturamento: 159 });
    const p: any = await painel.resumo(tBase, DIA, true, lojaA);
    expect(p.comercial).toMatchObject({ faturado: 159, deliveryFaturado: 159, balcaoFaturado: 0, ticketMedio: 79.5 });
  });

  it('REL-R1-01: a aba Delivery tem os 2 pedidos e os R$ 159,00, pela hora em que o pedido chegou', async () => {
    const d: any = await relatorios.detalheCanal(tBase, 'delivery', DIA, DIA, true, lojaA);
    expect(d.resumo).toMatchObject({ vendas: 2, faturado: 159, ticketMedio: 79.5 });
    expect(d.porDia).toEqual([{ dia: DIA, qtd: 2, total: 159 }]);
    expect(d.porHora).toEqual([{ hora: 19, qtd: 1, total: 107 }, { hora: 22, qtd: 1, total: 52 }]);
    expect(d.porRegiao).toEqual([{ regiao: 'Centro', qtd: 1, total: 107 }, { regiao: 'Jardim', qtd: 1, total: 52 }]);
    expect(d.porPlataforma).toEqual([{ plataforma: 'ifood', qtd: 1, total: 107 }, { plataforma: 'cardapio', qtd: 1, total: 52 }]);
    // Os itens pela comanda do pedido que vale; o pedido sem comanda ainda não tem item a detalhar.
    expect(d.maisVendidos).toEqual([{ produtoId: burger, descricao: 'Burger', qtd: 2, faturamento: 90 }]);
    // Quem não vê valores recebe as quantidades.
    const sem: any = await relatorios.detalheCanal(tBase, 'delivery', DIA, DIA, false, lojaA);
    expect(sem.resumo).toMatchObject({ vendas: 2, faturado: null, ticketMedio: null });
    // O balcão da Loja A não tem venda: as comandas dos pedidos (que valem ou não) não são balcão.
    expect(((await relatorios.detalheCanal(tBase, 'balcao', DIA, DIA, true, lojaA)) as any).resumo).toMatchObject({ vendas: 0, faturado: 0 });
    // Todas as lojas: o balcão da Loja B aparece no balcão, não no delivery.
    const todas: any = await relatorios.detalheCanal(tBase, 'delivery', DIA, DIA, true, null);
    expect(todas.resumo).toMatchObject({ vendas: 2, faturado: 159 });
  });

  it('REL-R1-03: Curva ABC, ranking e atendentes ficam sem os R$ 91,00 das comandas dos pedidos cancelados pelo canal', async () => {
    const abc: any = await relatorios.produtos(tBase, DIA, DIA, true, lojaA);
    expect(abc.itens.map((i: any) => [i.descricao, i.qtd, i.faturamento])).toEqual([['Burger', 2, 90]]);
    expect(abc.total).toBe(90);
    const rk: any = await relatorios.rankingProdutos(tBase, DIA, DIA, true, lojaA);
    expect(rk.itens).toEqual([{ produtoId: burger, descricao: 'Burger', qtd: 2, faturamento: 90, qtdDelivery: 2, qtdBalcao: 0 }]);
    // Os atendentes somam as MESMAS vendas da conta oficial: a comanda do P1 (de Ana) vale pelo pedido, e o pedido ainda sem
    // comanda fica em "sem operador".
    const at: any = await relatorios.atendentes(tBase, DIA, DIA, true, lojaA);
    expect(at.atendentes).toEqual([
      { id: ana, nome: 'Ana do caixa', vendas: 1, total: 107, gorjeta: 0, ticketMedio: 107 },
      { id: null, nome: '—', vendas: 1, total: 52, gorjeta: 0, ticketMedio: 52 },
    ]);
    expect(at.atendentes.reduce((s: number, x: any) => s + x.total, 0)).toBe(159);
  });

  it('REL-R1-07: "Vendas hoje" do Painel conta as mesmas 2 vendas do ticket, com ou sem a permissão de valores', async () => {
    const com: any = await painel.resumo(tBase, DIA, true, lojaA);
    expect(com.vendas.total).toBe(2);
    expect(com.comercial.ticketMedio).toBe(Number((com.comercial.faturado / com.vendas.total).toFixed(2)));
    const sem: any = await painel.resumo(tBase, DIA, false, lojaA);
    expect(sem.vendas.total).toBe(2);
    expect(sem.comercial).toBeUndefined();
    // Todas as lojas: + o balcão da Loja B.
    expect(((await painel.resumo(tBase, DIA, false, null)) as any).vendas.total).toBe(3);
  });

  it('REL-R1-11: dois colaboradores com o mesmo nome ficam em linhas próprias; "sem operador" continua', async () => {
    const at: any = await relatorios.atendentes(tHomonimos, DIA, DIA, true, null);
    expect(at.atendentes).toEqual([
      { id: alex2, nome: 'Alex Silva', vendas: 1, total: 65, gorjeta: 0, ticketMedio: 65 },
      { id: alex1, nome: 'Alex Silva', vendas: 1, total: 35, gorjeta: 0, ticketMedio: 35 },
      { id: null, nome: '—', vendas: 1, total: 10, gorjeta: 0, ticketMedio: 10 },
    ]);
  });

  it('REL-R1-12: ranking e mais vendidos agrupam pelo PRODUTO, como a Curva ABC (R$ 70,00 e R$ 30,00)', async () => {
    const abc: any = await relatorios.produtos(tRenomeio, DIA, DIA, true, null);
    expect(abc.itens.map((i: any) => [i.qtd, i.faturamento])).toEqual([[2, 70], [1, 30]]);
    const rk: any = await relatorios.rankingProdutos(tRenomeio, DIA, DIA, true, null);
    expect(rk.itens.map((i: any) => [i.produtoId, i.descricao, i.qtd, i.faturamento])).toEqual([
      [lancheP, 'Lanche novo', 2, 70],
      [lancheQ, 'Lanche antigo', 1, 30],
    ]);
    const balcao: any = await relatorios.detalheCanal(tRenomeio, 'balcao', DIA, DIA, true, null);
    expect(balcao.maisVendidos.map((i: any) => [i.produtoId, i.descricao, i.qtd, i.faturamento])).toEqual([
      [lancheP, 'Lanche novo', 2, 70],
      [lancheQ, 'Lanche antigo', 1, 30],
    ]);
  });

  it('REL-R1-13: com 37 produtos vendidos, Curva ABC, ranking e mais vendidos devolvem os 37, na mesma ordem estável', async () => {
    const abc: any = await relatorios.produtos(tTrintaESete, DIA, DIA, true, null);
    const rk: any = await relatorios.rankingProdutos(tTrintaESete, DIA, DIA, true, null);
    const balcao: any = await relatorios.detalheCanal(tTrintaESete, 'balcao', DIA, DIA, true, null);
    expect(abc.itens).toHaveLength(37);
    expect(rk.itens).toHaveLength(37);
    expect(balcao.maisVendidos).toHaveLength(37);
    // Em quantidade: o 36 (36 un) primeiro… a linha avulsa (40 un, em duas comandas) na frente de todos; o 01 por último.
    const esperado = ['Avulso sem cadastro', ...Array.from({ length: 36 }, (_, i) => `Produto ${String(36 - i).padStart(2, '0')}`)];
    expect(rk.itens.map((i: any) => i.descricao)).toEqual(esperado);
    expect(balcao.maisVendidos.map((i: any) => i.descricao)).toEqual(esperado);
    // A linha sem produto cadastrado se identifica pela descrição (sem id); as outras pelo produto.
    expect(rk.itens[0]).toMatchObject({ produtoId: null, qtd: 40 });
    expect(rk.itens.slice(1).every((i: any) => typeof i.produtoId === 'string')).toBe(true);
    expect(new Set(rk.itens.map((i: any) => i.produtoId ?? `sem-produto:${i.descricao}`)).size).toBe(37);
  });
});
