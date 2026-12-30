import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../db/schema';
import { FinanceiroController } from '../modules/financeiro/financeiro.controller';
import { FinanceiroService } from '../modules/financeiro/financeiro.service';
import { repetirNaCorridaDeCatalogo } from './corrida-de-catalogo';
import { resumoDasVendasDosTurnos } from './vendas-do-turno';
import { vendasQueContam } from './vendas-que-contam';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS VENDAS DO TURNO (pedido do dono, 29/12/2026), contra Postgres (TEST_PG_URL): o faturamento e a lista das vendas de cada turno, só
// para o presidente. Cada venda num turno só — a soma dos turnos é a mesma dos Relatórios de vendas.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vendas-do-turno-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('as vendas de cada turno (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  const financeiro = new FinanceiroService(db, { registrar: async () => undefined } as any, {} as any);
  const T = randomUUID();
  const OUTRA = randomUUID();
  let loja: string;
  let filial: string;
  // A noite: o PDV 1 das 19h às 2h, o PDV 2 das 20h à 1h e o caixa do delivery das 19h30 à 1h30 (de Brasília).
  let pdv1: string;
  let pdv2: string;
  let entregas: string;
  let daFilial: string;
  const as = (hora: string) => new Date(`2026-12-${Number(hora.slice(0, 2)) < 12 ? '06' : '05'}T${hora}:00-03:00`);

  const turno = async (origem: 'pdv' | 'delivery', de: string, ate: string, onde: string | null, tenant = T) =>
    (await q(
      `insert into caixa_sessao (tenant_id, unidade_id, origem, status, turno_numero, valor_abertura, aberta_em, fechada_em)
       values ($1, $2, $3, 'fechada', 1, 0, $4, $5) returning id`,
      [tenant, onde, origem, as(de), as(ate)],
    ))[0].id as string;
  const comanda = async (hora: string, total: number, mais: Record<string, unknown> = {}) => {
    const c: Record<string, unknown> = { tenant_id: T, unidade_id: loja, status: 'fechada', total, aberta_em: as(hora), fechada_em: as(hora), ...mais };
    const nomes = Object.keys(c);
    return (await q(`insert into comanda (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, Object.values(c)))[0].id as string;
  };
  const recebeu = async (c: string, hora: string, valor: number, forma: string, sessao: string | null, estornoDe: string | null = null) =>
    (await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, comanda_id, sessao_id, tipo, categoria, valor, forma, data, created_at, estorno_de)
       values ($1, $2, $3, $4, $5, 'venda', $6, $7, $8::timestamptz::date, $8, $9) returning id`,
      [T, loja, c, sessao, estornoDe ? 'saida' : 'entrada', valor, forma, as(hora), estornoDe],
    ))[0].id as string;
  const pedido = async (hora: string, numero: number, total: number, tipo: 'entrega' | 'retirada', mais: Record<string, unknown> = {}) => {
    const p: Record<string, unknown> = {
      tenant_id: T, unidade_id: loja, canal: 'cardapio', external_id: randomUUID(), numero, tipo, total, status: 'concluido', pago: true, forma_pagamento: 'pix', criado_em: as(hora), ...mais,
    };
    const nomes = Object.keys(p);
    await q(`insert into pedido_externo (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(p));
  };
  const dosTurnos = async (...ids: string[]) => resumoDasVendasDosTurnos(db, T, ids);
  const nada = { vendas: 0, valor: 0 };
  const partes = (r: any) => ({ total: r.total, noCaixa: r.noCaixa, online: r.online, noTotem: r.noTotem, pixTransferido: r.pixTransferido, aReceber: r.aReceber, semRegistro: r.semRegistro });

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste vendas do turno'), ($2, 'teste outra empresa')`, [T, OUTRA]);
    const nova = async (nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [T, nome]))[0].id as string;
    loja = await nova('Loja Centro');
    filial = await nova('Loja Praia');
    pdv1 = await turno('pdv', '19:00', '02:00', loja);
    pdv2 = await turno('pdv', '20:00', '01:00', loja);
    entregas = await turno('delivery', '19:30', '01:30', null);
    daFilial = await turno('pdv', '18:00', '02:00', filial);

    // Balcão: recebida no PDV 2 em duas formas, com 10% de serviço (R$ 55 na gaveta, R$ 50 de venda).
    const dividida = await comanda('21:00', 55, { taxa_servico_pct: 10, senha: 12, senha_prefixo: 'B' });
    await recebeu(dividida, '21:00', 30, 'Dinheiro', pdv2);
    await recebeu(dividida, '21:00', 25, 'Cartão de crédito', pdv2);
    // Recebida no PDV 2, desfeita, e recebida de novo no PDV 1: é do PDV 1.
    const refeita = await comanda('21:30', 40, { senha: 13, senha_prefixo: 'B' });
    const primeira = await recebeu(refeita, '21:30', 40, 'dinheiro', pdv2);
    await recebeu(refeita, '21:31', 40, 'dinheiro', pdv2, primeira);
    await recebeu(refeita, '21:35', 40, 'pix', pdv1);
    // Cancelada depois de paga: não é venda de turno nenhum.
    const cancelada = await comanda('21:40', 99, { status: 'cancelada', cancelada_em: as('21:50') });
    await recebeu(cancelada, '21:40', 99, 'pix', pdv1);
    // Totem: o cartão é pago no próprio totem, sem passar por caixa. Vai para o PDV que abriu primeiro.
    const totem = await comanda('22:00', 28, { senha: 4, senha_prefixo: 'T' });
    await recebeu(totem, '22:00', 28, 'credito', null);

    // Entrega recebida pelo caixa do delivery (dinheiro na porta) e entrega paga no Pix do cardápio (sem caixa).
    const naPorta = await comanda('22:10', 60);
    await recebeu(naPorta, '23:00', 60, 'dinheiro', entregas);
    await pedido('22:10', 101, 60, 'entrega', { comanda_id: naPorta, forma_pagamento: 'dinheiro' });
    const online = await comanda('22:20', 70);
    await recebeu(online, '22:20', 70, 'pix', null);
    await pedido('22:20', 102, 70, 'entrega', { comanda_id: online });
    // Entrega do iFood que ainda não virou comanda, e outra que chegou 20 minutos antes de o caixa do delivery abrir.
    await pedido('22:30', 103, 35, 'entrega', { canal: 'ifood', forma_pagamento: 'online' });
    await pedido('19:10', 104, 45, 'entrega');
    // Retirada paga no Pix do cardápio: é do balcão. A que ainda vai pagar no balcão fica "a receber".
    await pedido('22:40', 105, 25, 'retirada');
    await pedido('23:30', 106, 33, 'entrega', { status: 'despachado', pago: false, forma_pagamento: 'dinheiro' });
    // O pedido que ninguém aceitou e o cancelado não contam.
    await pedido('23:00', 107, 500, 'entrega', { status: 'novo', pago: false });
    await pedido('23:00', 108, 500, 'entrega', { status: 'cancelado' });
    // Outra loja, no mesmo horário: a venda sem caixa é do turno dela.
    const praia = await comanda('22:00', 17, { unidade_id: filial, senha: 5, senha_prefixo: 'T' });
    await recebeu(praia, '22:00', 17, 'pix', null);
  });
  afterAll(async () => {
    for (const t of ['pedido_externo', 'lancamento_caixa', 'comanda', 'caixa_sessao', 'unidade'])
      await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  it('separa o que passou pelo caixa, o pagamento online, o do totem e o que falta receber', async () => {
    const [um, dois, delivery, praia] = await dosTurnos(pdv1, pdv2, entregas, daFilial);
    expect(partes(um)).toEqual({
      total: { vendas: 3, valor: 93 }, noCaixa: { vendas: 1, valor: 40 }, online: { vendas: 1, valor: 25 }, noTotem: { vendas: 1, valor: 28 },
      pixTransferido: nada, aReceber: nada, semRegistro: nada,
    });
    // R$ 55 na gaveta, R$ 50 de venda: os 10% são da equipe.
    expect(partes(dois)).toEqual({
      total: { vendas: 1, valor: 50 }, noCaixa: { vendas: 1, valor: 50 }, online: nada, noTotem: nada, pixTransferido: nada, aReceber: nada, semRegistro: nada,
    });
    expect(dois.gorjeta).toBe(5);
    expect(partes(delivery)).toEqual({
      total: { vendas: 5, valor: 243 }, noCaixa: { vendas: 1, valor: 60 }, online: { vendas: 3, valor: 150 }, noTotem: nada,
      pixTransferido: nada, aReceber: { vendas: 1, valor: 33 }, semRegistro: nada,
    });
    expect(praia.total).toEqual({ vendas: 1, valor: 17 });
    // A tela aberta desde antes desta versão ainda lê o nome antigo: a soma do que não passou pelo caixa.
    expect([um.foraDoCaixa, delivery.foraDoCaixa]).toEqual([{ vendas: 2, valor: 53 }, { vendas: 3, valor: 150 }]);
  });

  // Na noite de 28/12, o "Recebido neste caixa" vinha maior do que o que entrou na gaveta e na maquininha.
  it('a parte que o aplicativo paga, a paga antes e o Pix transferido não são "recebido neste caixa"', async () => {
    const outro = await turno('delivery', '12:00', '16:00', loja);
    const entrega = async (hora: string, numero: number, recebido: number, forma: string, mais: Record<string, unknown>) => {
      const c = await comanda(hora, recebido);
      await recebeu(c, hora, recebido, forma, outro);
      await pedido(hora, numero, recebido, 'entrega', { comanda_id: c, taxa_entrega_dono: 'loja', forma_pagamento: 'dinheiro', ...mais });
    };
    const frete = (valor: number, quemBanca: string) => JSON.stringify([{ alvo: 'DELIVERY_FEE', valor, quemBanca }]);
    // iFood: 42 − 10 de desconto da loja + 7 de entrega, que o iFood banca. O cliente paga 32,99 na porta, com 0,99 de taxa do iFood.
    await entrega('13:00', 201, 32.99, 'dinheiro', {
      canal: 'ifood', valor_bruto: 42, taxa_entrega: 7, desconto_loja: 10,
      descontos: JSON.stringify([{ alvo: 'ITEM', valor: 10, quemBanca: 'loja' }, { alvo: 'DELIVERY_FEE', valor: 7, quemBanca: 'marketplace' }]),
      taxas_extras_detalhe: JSON.stringify([{ tipo: 'SERVICO', valor: 0.99, dono: 'plataforma' }]),
    });
    // Anota AI com o frete grátis da loja: o cliente pagou 46, e a venda é 46 (contava 52 — ERR-2087).
    await entrega('13:10', 202, 46, 'dinheiro', { canal: 'anotaai', valor_bruto: 46, taxa_entrega: 6, descontos: frete(6, 'loja') });
    // Metade paga antes no Pix, metade na porta: só a segunda passou pelo caixa.
    const dupla = await comanda('13:20', 100);
    await recebeu(dupla, '13:20', 40, 'Cartão de crédito', outro);
    await pedido('13:20', 203, 100, 'entrega', { comanda_id: dupla, pagamentos: JSON.stringify([{ rotulo: 'Pix', valor: 60, prepago: true }, { rotulo: 'Cartão', valor: 40, prepago: false }]) });
    // A maquininha travou: o cliente mandou o Pix para o dono.
    await entrega('13:30', 204, 30, 'Pix transferido', { canal: 'cardapio' });
    const [r] = await dosTurnos(outro);
    expect(partes(r)).toEqual({
      total: { vendas: 4, valor: 215 }, noCaixa: { vendas: 3, valor: 118.99 }, online: { vendas: 0, valor: 66.01 }, noTotem: nada,
      pixTransferido: { vendas: 1, valor: 30 }, aReceber: nada, semRegistro: nada,
    });
    expect(r.onlineDasDoCaixa).toBe(66.01);
    const { vendas } = await financeiro.vendasDoTurno(T, outro, null);
    expect(vendas.map((v) => [v.numero, v.paga, v.valor, v.online])).toEqual([
      ['#204', 'pix_transferido', 30, 0], ['#203', 'caixa', 100, 60], ['#202', 'caixa', 46, 0], ['#201', 'caixa', 39, 6.01],
    ]);
  });

  // Até 30/12/2026, o aplicativo fechava o pedido em dinheiro antes da loja, e ele aparecia aqui como "pagamento online" (ERR-2110).
  it('o concluído sem ninguém registrar o pagamento fica à parte — e só ele', async () => {
    const outro = await turno('delivery', '16:10', '17:50', loja);
    const semPagar = (hora: string, numero: number, total: number, mais: Record<string, unknown>) =>
      pedido(hora, numero, total, 'entrega', { canal: 'ifood', pago: false, forma_pagamento: 'dinheiro', taxa_entrega_dono: 'loja', ...mais });
    // O cliente pagou 32,99 em dinheiro ao entregador da loja; os outros 6,01 da venda são a parte que o iFood banca.
    await semPagar('16:20', 301, 32.99, {
      valor_bruto: 42, taxa_entrega: 7, desconto_loja: 10,
      descontos: JSON.stringify([{ alvo: 'ITEM', valor: 10, quemBanca: 'loja' }, { alvo: 'DELIVERY_FEE', valor: 7, quemBanca: 'marketplace' }]),
      taxas_extras_detalhe: JSON.stringify([{ tipo: 'SERVICO', valor: 0.99, dono: 'plataforma' }]),
    });
    // Quem levou foi o entregador do iFood, que recebe por ele: segue online.
    await semPagar('16:30', 302, 50, { raw: JSON.stringify({ delivery: { deliveredBy: 'IFOOD' } }) });
    // O canal diz que foi tudo pago antes, sem marcar o pedido como pago: nada ficou sem registro.
    await semPagar('16:40', 303, 45, { canal: 'anotaai', pagamentos: JSON.stringify([{ rotulo: 'Pix', valor: 45, prepago: true }]) });
    // Ainda na rua: é "a receber", não "sem registro".
    await semPagar('16:50', 304, 20, { status: 'entregue' });
    const [r] = await dosTurnos(outro);
    expect(partes(r)).toEqual({
      total: { vendas: 4, valor: 154 }, noCaixa: nada, online: { vendas: 2, valor: 101.01 }, noTotem: nada, pixTransferido: nada,
      aReceber: { vendas: 1, valor: 20 }, semRegistro: { vendas: 1, valor: 32.99 },
    });
    // O cupom do aplicativo aqui não é de uma venda "recebida neste caixa"; e a tela antiga soma tudo o que não passou por ele.
    expect([r.onlineDasDoCaixa, r.foraDoCaixa]).toEqual([0, { vendas: 3, valor: 134 }]);
    const { vendas } = await financeiro.vendasDoTurno(T, outro, null);
    expect(vendas.map((v) => [v.numero, v.paga, v.valor, v.online])).toEqual([
      ['#304', 'a_receber', 20, 0], ['#303', 'online', 45, 45], ['#302', 'online', 50, 50], ['#301', 'sem_registro', 39, 6.01],
    ]);
  });

  it('a soma dos turnos é a dos Relatórios de vendas, e um turno sozinho dá o mesmo que junto', async () => {
    const todos = await dosTurnos(pdv1, pdv2, entregas, daFilial);
    const r = await db.execute(sql`select count(*)::int as n, sum(v.fat)::float8 as fat
      from (${vendasQueContam({ tenantId: T, unidade: null, periodo: (c) => sql`${sql.raw(c)} >= ${as('18:00').toISOString()}::timestamptz` })}) v`);
    expect({ n: todos.reduce((s, t) => s + t.total.vendas, 0), fat: todos.reduce((s, t) => s + t.total.valor, 0) }).toEqual(r.rows[0]);
    for (const t of todos) expect(await dosTurnos(t.sessaoId)).toEqual([t]);
  });

  it('a lista traz cada venda com o número, por onde veio e a forma como o caixa a conhece', async () => {
    const { vendas } = await financeiro.vendasDoTurno(T, entregas, null);
    expect(vendas.map((v) => [v.numero, v.onde, v.plataforma, v.valor, v.formas, v.paga])).toEqual([
      ['#106', 'entrega', 'cardapio', 33, ['Dinheiro'], 'a_receber'],
      ['#103', 'entrega', 'ifood', 35, ['Pago online'], 'online'],
      ['#102', 'entrega', 'cardapio', 70, ['Pix'], 'online'],
      ['#101', 'entrega', 'cardapio', 60, ['Dinheiro'], 'caixa'],
      ['#104', 'entrega', 'cardapio', 45, ['Pix'], 'online'],
    ]);
    const balcao = await financeiro.vendasDoTurno(T, pdv2, null);
    expect(balcao.vendas.map((v) => [v.numero, v.onde, v.valor, v.formas])).toEqual([['B-12', 'balcao', 50, ['Cartão', 'Dinheiro']]]);
    const primeiro = await financeiro.vendasDoTurno(T, pdv1, null);
    expect(primeiro.vendas.map((v) => [v.numero, v.onde, v.paga])).toEqual([
      ['#105', 'retirada', 'online'], ['T-4', 'totem', 'totem'], ['B-13', 'balcao', 'caixa'],
    ]);
  });

  it('só o presidente recebe: o gerente fica sem o campo na lista e sem a rota das vendas', async () => {
    const pedir = (categoria: string) =>
      new FinanceiroController(financeiro).fechamentos({ tenantId: T, colaboradorId: randomUUID(), categoria } as any, null) as Promise<any[]>;
    const doPresidente = await pedir('presidente');
    expect(doPresidente.find((f) => f.id === entregas).vendasDoTurno.total).toEqual({ vendas: 5, valor: 243 });
    const doGerente = await pedir('gerente');
    expect(doGerente).toHaveLength(doPresidente.length);
    expect(doGerente.some((f) => 'vendasDoTurno' in f)).toBe(false);
    expect(Reflect.getMetadata('roles', FinanceiroController.prototype.vendasDoTurno)).toEqual(['presidente']);
  });

  it('o turno de outra empresa, o que não existe e o texto solto no endereço são "não encontrado"', async () => {
    const alheio = await turno('pdv', '19:00', '02:00', null, OUTRA);
    for (const id of [alheio, randomUUID(), 'fechamentos'])
      await expect(financeiro.vendasDoTurno(T, id, null)).rejects.toMatchObject({ status: 404 });
    expect(await dosTurnos()).toEqual([]);
  });
});
