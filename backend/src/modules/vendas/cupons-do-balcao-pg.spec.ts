import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { lerSenhaDigitada } from './cupons-do-balcao';
import { VendasController } from './vendas.controller';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CUPONS DO BALCÃO E OS DO DELIVERY, CADA UM NO SEU LUGAR (pedido do dono, 02/01/2027). Contra o Postgres (TEST_PG_URL): a lista e a
// busca do balcão só trazem balcão, mesa, totem e retirada; senha repetida traz todas; quem só tem "Delivery" cancela só a entrega; e a
// venda da entrega se cancela sem um caixa do balcão aberto.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cupons-do-balcao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

describe('a senha digitada', () => {
  it('só o número ou com a letra da série, com traço, espaço ou "#"', () => {
    expect(lerSenhaDigitada('42')).toEqual({ serie: null, numero: 42, digitos: '42' });
    expect(lerSenhaDigitada(42)).toEqual({ serie: null, numero: 42, digitos: '42' });
    for (const t of ['B42', 'b-42', ' B - 42 ', '#B42']) expect(lerSenhaDigitada(t)).toEqual({ serie: 'B', numero: 42, digitos: '42' });
    expect(lerSenhaDigitada('0042')).toEqual({ serie: null, numero: 42, digitos: '0042' });
  });
  it('o resto é recusado com o que digitar', () => {
    for (const t of ['', 'abc', '4 x', '-42x', 'BB42', '1234567890', null, undefined, { a: 1 }, ['42']])
      expect(() => lerSenhaDigitada(t)).toThrow('Digite a senha do cupom: só o número (42) ou com a letra (B-42).');
  });
});

descrever('os cupons do balcão (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  (vendas as any).imprimirViaCliente = async () => undefined;
  const controlador = new VendasController(vendas);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const edgeAntes = process.env.EDGE_MODE;

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // o servidor da loja
  });
  afterAll(async () => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['impressao_job', 'lancamento_caixa', 'movimento_estoque', 'pedido_externo', 'comanda', 'caixa_sessao', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste cupons do balcão') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]);
    const outra = await um(`insert into unidade (tenant_id, nome) values ($1,'Outra loja') returning id`, [t]);
    const funcao = await um(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerência','gerente') returning id`, [t]);
    const gerente = await um(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Gil',$2) returning id`, [t, funcao]);
    /** Uma venda fechada, com a senha, há tantos minutos. */
    const venda = (senha: number, serie: string, o: { min?: number; unidade?: string | null; mesa?: string; status?: string; total?: number } = {}) =>
      um(
        `insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo, mesa, total, forma, aberta_em, fechada_em)
         values ($1,$2,$3,$4,$5,$6,$7,'pix', now() - make_interval(mins => $8::int), now() - make_interval(mins => $8::int)) returning id`,
        [t, o.unidade === undefined ? u : o.unidade, o.status ?? 'fechada', senha, serie, o.mesa ?? null, o.total ?? 30, o.min ?? 0],
      );
    const pedido = (comandaId: string, canal: string, tipo: string, o: { status?: string; displayId?: string; pago?: boolean; gateway?: string; dias?: number; total?: number; numero?: number } = {}) =>
      um(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, itens, total, comanda_id, display_id, pago,
                                     status_pagamento, gateway_provider, gateway_payment_id, criado_em, numero)
         values ($1,$2,$3,$4,$5,$6,'[]'::jsonb,$7,$8,$9,$10, case when $11::text is null then 'na_entrega' else 'aprovado' end, $11, case when $11::text is null then null else 'pay-1' end,
                 now() - make_interval(days => $12::int), $13) returning id`,
        [t, u, canal, randomUUID(), o.status ?? 'concluido', tipo, o.total ?? 30, comandaId, o.displayId ?? null, o.pago ?? false, o.gateway ?? null, o.dias ?? 0, o.numero ?? null],
      );
    return { t, u, outra, gerente, venda, pedido };
  }

  it('a lista traz balcão, mesa, totem e retirada, da mais nova para a mais antiga; a entrega fica fora', async () => {
    const l = await loja();
    const balcao = await l.venda(1, 'B', { min: 1 });
    const mesa = await l.venda(2, 'B', { min: 2, mesa: '12' });
    const totem = await l.venda(3, 'T', { min: 3 });
    await l.pedido(totem, 'totem', 'entrega'); // o pedido do totem: o tipo gravado não o tira do balcão
    const retirada = await l.venda(4, 'D', { min: 4 });
    await l.pedido(retirada, 'ifood', 'retirada', { displayId: '#0731' });
    const daCasa = await l.venda(5, 'D', { min: 5 });
    await l.pedido(daCasa, 'cardapio', 'retirada', { displayId: '5', numero: 5 });
    for (const [canal, tipo] of [['ifood', 'entrega'], ['cardapio', 'entrega'], ['99food', 'ENTREGA'], ['anotaai', '']] as const)
      await l.pedido(await l.venda(6, 'D', { min: 0 }), canal, tipo);
    await l.venda(7, 'D', { min: 0, status: 'cancelada' }); // a sobra do pedido refeito: sem pedido nenhum
    await l.venda(8, 'B', { min: 0, status: 'aberta' }); // a comanda ainda aberta não é cupom

    const lista = await vendas.listarCupons(l.t, l.u);
    expect(lista.map((c) => [c.id, c.origem, c.canal, c.pedidoNumero])).toEqual([
      [balcao, 'balcao', null, null],
      [mesa, 'mesa', null, null],
      [totem, 'totem', null, null],
      [retirada, 'retirada', 'iFood', '0731'],
      [daCasa, 'retirada', 'Regem', null], // o número do pedido do Regem já é a senha
    ]);
    expect(lista[0]).toMatchObject({ senha: 1, senhaPrefixo: 'B', status: 'fechada', recente: true });
  });

  it('os itens do pedido na tela: o nome sem as escolhas e elas à parte, no cardápio (vêm na descrição) e no canal (vêm só no pedido)', async () => {
    const l = await loja();
    const item = (venda: string, descricao: string) =>
      um(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario, observacao) values ($1,$2,$3,2,27.5,'bem passado') returning id`, [l.t, venda, descricao]);
    // A leitura ordena as escolhas pelo id, que é sorteado: com os dois já em ordem, o teste não depende da sorte.
    const ids = [randomUUID(), randomUUID()].sort();
    const escolha = (itemId: string, tipo: string, nome: string) =>
      q('insert into comanda_item_complemento (id, tenant_id, comanda_item_id, tipo, nome) values ($1,$2,$3,$4,$5)', [ids.shift(), l.t, itemId, tipo, nome]);

    const daCasa = await l.venda(9, 'D');
    await l.pedido(daCasa, 'cardapio', 'entrega');
    const lanche = await item(daCasa, 'X-Salada (Blend 150gr, Cebola)');
    await escolha(lanche, 'adicionar', 'Blend 150gr');
    await escolha(lanche, 'remover', 'Cebola');
    const [daTela] = await vendas.itensDoPedidoNaTela(l.t, daCasa);
    expect(daTela).toEqual({
      id: lanche,
      descricao: 'X-Salada (Blend 150gr, Cebola)', // como está gravada
      nome: 'X-Salada',
      complementos: '+ Blend 150gr · sem Cebola',
      quantidade: 2,
      precoUnitario: 27.5,
      observacao: 'bem passado',
    });

    const doApp = await l.venda(10, 'D');
    const ped = await l.pedido(doApp, 'ifood', 'entrega');
    await q('update pedido_externo set itens = $2::jsonb where id = $1', [ped, JSON.stringify([{ descricao: 'X-Bacon', quantidade: 2, complementos: 'Queijo extra' }])]);
    await item(doApp, 'X-Bacon');
    expect(await vendas.itensDoPedidoNaTela(l.t, doApp)).toMatchObject([{ descricao: 'X-Bacon', nome: 'X-Bacon', complementos: 'Queijo extra' }]);

    const semEscolha = await l.venda(11, 'D');
    await l.pedido(semEscolha, 'cardapio', 'entrega');
    await item(semEscolha, 'Água (500 ml)');
    expect(await vendas.itensDoPedidoNaTela(l.t, semEscolha)).toMatchObject([{ nome: 'Água (500 ml)', complementos: null }]);
    expect(await vendas.itensDoPedidoNaTela((await loja()).t, daCasa)).toEqual([]); // outra empresa não lê
  });

  it('a lista é da loja em uso (a venda sem loja aparece); sem loja escolhida, a empresa toda — nunca a de outra empresa', async () => {
    const [l, vizinha] = [await loja(), await loja()];
    const minha = await l.venda(1, 'B', { min: 1 });
    const semLoja = await l.venda(2, 'B', { min: 2, unidade: null });
    const daOutra = await l.venda(3, 'B', { min: 3, unidade: l.outra });
    await vizinha.venda(1, 'B');
    expect((await vendas.listarCupons(l.t, l.u)).map((c) => c.id)).toEqual([minha, semLoja]);
    expect((await vendas.listarCupons(l.t)).map((c) => c.id)).toEqual([minha, semLoja, daOutra]);
    expect((await vendas.buscarCupons(l.t, l.u, '1')).map((c) => c.id)).toEqual([minha]);
  });

  it('senha repetida: a busca traz TODAS, a mais nova primeiro; a letra escolhe a série; a de dias atrás vem marcada', async () => {
    const l = await loja();
    const antiga = await l.venda(42, 'B', { min: 4 * 24 * 60 });
    const balcao = await l.venda(42, 'B', { min: 3 });
    const totem = await l.venda(42, 'T', { min: 2 });
    const retirada = await l.venda(42, 'D', { min: 1 });
    await l.pedido(retirada, 'cardapio', 'retirada', { displayId: '42' });
    await l.pedido(await l.venda(42, 'D'), 'ifood', 'entrega', { displayId: '9042' });

    expect((await vendas.buscarCupons(l.t, l.u, '42')).map((c) => [c.id, c.recente])).toEqual([
      [retirada, true], [totem, true], [balcao, true], [antiga, false],
    ]);
    expect((await vendas.buscarCupons(l.t, l.u, 'b-42')).map((c) => c.id)).toEqual([balcao, antiga]);
    expect((await vendas.buscarCupons(l.t, l.u, 'D42')).map((c) => c.id)).toEqual([retirada]);
    // A tela de antes da atualização recebe um cupom só: o mais novo, e nunca o da entrega.
    expect(await vendas.buscarCupomPorSenha(l.t, l.u, '42')).toMatchObject({ id: retirada });
  });

  it('a retirada também se acha pelo número que o cliente recebeu do aplicativo, com o zero da frente', async () => {
    const l = await loja();
    const retirada = await l.venda(9, 'D');
    await l.pedido(retirada, 'ifood', 'retirada', { displayId: '#0731' });
    expect((await vendas.buscarCupons(l.t, l.u, '0731')).map((c) => c.id)).toEqual([retirada]);
    await expect(vendas.buscarCupons(l.t, l.u, 'B0731')).rejects.toThrow('Nenhum cupom do balcão com essa senha.');
  });

  it('a senha que só existe na entrega aponta Delivery › Cupons; a digitação errada diz como escrever', async () => {
    const l = await loja();
    await l.pedido(await l.venda(50, 'D'), 'ifood', 'entrega');
    await expect(vendas.buscarCupons(l.t, l.u, '50')).rejects.toThrow('Se for pedido de entrega, procure em Delivery › Cupons.');
    await expect(vendas.buscarCupons(l.t, l.u, 'quarenta')).rejects.toThrow('Digite a senha do cupom');
  });

  it('o cupom diz quanto volta no Pix e, no pago pelo aplicativo, de qual pedido é', async () => {
    const l = await loja();
    const noPix = await l.venda(1, 'D');
    await l.pedido(noPix, 'cardapio', 'entrega', { displayId: '1', pago: true, gateway: 'mercadopago', total: 45.5 });
    expect(await vendas.getCupom(l.t, noPix)).toMatchObject({ origem: 'delivery', pedidoDelivery: null, voltaNoPix: 45.5, pagoNoApp: null });
    const noApp = await l.venda(2, 'D');
    await l.pedido(noApp, 'ifood', 'entrega', { displayId: '0731', pago: true });
    expect(await vendas.getCupom(l.t, noApp)).toMatchObject({ voltaNoPix: null, pagoNoApp: '#0731 (iFood)' });
    const emRota = await l.venda(3, 'D');
    await l.pedido(emRota, 'ifood', 'retirada', { displayId: '0800', status: 'pronto' });
    expect((await vendas.getCupom(l.t, emRota)).pedidoDelivery).toMatchObject({ tipo: 'retirada', rotulo: '#0800 (iFood)' });
    expect(await vendas.getCupom(l.t, await l.venda(4, 'B'))).toMatchObject({ pedidoDelivery: null, voltaNoPix: null, pagoNoApp: null });
  });

  it('a retirada em andamento se cancela na tela dela, e não no painel da entrega', async () => {
    const l = await loja();
    const v = await l.venda(1, 'D');
    await l.pedido(v, 'cardapio', 'retirada', { status: 'pronto' });
    await expect(vendas.cancelar(l.t, l.gerente, 'gerente', v, { motivo: 'x' })).rejects.toThrow('PDV · Balcão › Retirada / Encomendas');
  });

  it('a venda da ENTREGA concluída se cancela sem caixa do balcão aberto; a do balcão continua pedindo', async () => {
    const l = await loja();
    const entrega = await l.venda(1, 'D');
    await l.pedido(entrega, 'cardapio', 'entrega', { pago: true, gateway: 'mercadopago' });
    // A entrada do Pix online fica fora de caixa; a do entregador, no caixa do delivery. O estorno volta ao mesmo lugar de cada uma.
    const caixa = await um(`insert into caixa_sessao (tenant_id, unidade_id, origem, status, valor_abertura, aberta_por_id) values ($1,$2,'delivery','aberta',0,$3) returning id`, [l.t, l.u, l.gerente]);
    for (const [sessao, valor, forma] of [[null, 20, 'pix'], [caixa, 10, 'dinheiro']])
      await q(
        `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, comanda_id, tipo, valor, data, categoria, forma, descricao) values ($1,$2,$3,$4,'entrada',$5,current_date,'venda',$6,'teste')`,
        [l.t, l.u, sessao, entrega, valor, forma],
      );
    expect(await vendas.cancelar(l.t, l.gerente, 'gerente', entrega, { motivo: 'Veio errado' })).toMatchObject({ ok: true });
    expect(
      await q(`select sessao_id as sessao, valor::float8 as valor, forma from lancamento_caixa where comanda_id = $1 and categoria = 'estorno' order by valor`, [entrega]),
    ).toEqual([{ sessao: caixa, valor: 10, forma: 'dinheiro' }, { sessao: null, valor: 20, forma: 'pix' }]);
    await expect(vendas.cancelar(l.t, l.gerente, 'gerente', await l.venda(2, 'B'), { motivo: 'x' })).rejects.toThrow('Abra o caixa para cancelar a venda.');
  });

  it('pago no Pix há mais de 89 dias: o cancelamento é recusado antes de mexer em nada (o Pix não volta mais)', async () => {
    const l = await loja();
    const v = await l.venda(1, 'D');
    await l.pedido(v, 'cardapio', 'entrega', { pago: true, gateway: 'mercadopago', dias: 90 });
    await expect(vendas.cancelar(l.t, l.gerente, 'gerente', v, { motivo: 'x' })).rejects.toThrow(/89 dias|90 dias/);
    expect((await q(`select status from comanda where id = $1`, [v]))[0].status).toBe('fechada');
  });

  it('quem só tem "Delivery" cancela, pede e desiste só na venda de ENTREGA; com uma das áreas do balcão, nas duas', async () => {
    const l = await loja();
    const pessoa = (permissoes: any, categoria = 'gerente') => ({ tenantId: l.t, colaboradorId: l.gerente, categoria, permissoes }) as any;
    const soDelivery = pessoa({ delivery: true });
    const balcao = await l.venda(1, 'B');
    const retirada = await l.venda(2, 'D');
    await l.pedido(retirada, 'ifood', 'retirada');
    for (const id of [balcao, retirada, randomUUID()]) {
      await expect(controlador.cancelar(soDelivery, null, id, { motivo: 'x' })).rejects.toThrow('Seu perfil de acesso cancela só venda de pedido de entrega.');
      await expect(controlador.pedirCancelamento(soDelivery, l.u, id, { motivo: 'veio errado' })).rejects.toThrow('só venda de pedido de entrega');
      await expect(controlador.tirarPedidoDeCancelamento(soDelivery, l.u, id)).rejects.toThrow('só venda de pedido de entrega');
    }
    const entrega = await l.venda(3, 'D');
    await l.pedido(entrega, 'ifood', 'entrega');
    expect(await controlador.pedirCancelamento(soDelivery, l.u, entrega, { motivo: 'veio errado' })).toMatchObject({ ok: true });
    // Quem autoriza vê, em Cupons, que o pedido é de uma entrega.
    expect(await vendas.pedidosDeCancelamento(l.t, l.u)).toEqual([expect.objectContaining({ id: entrega, origem: 'delivery', motivo: 'veio errado' })]);
    expect(await controlador.cancelar(soDelivery, null, entrega, {})).toMatchObject({ ok: true });
    // Com "Cupons", a venda do balcão segue a regra de sempre (pede o caixa aberto), sem a recusa do perfil.
    for (const u of [pessoa({ delivery: true, cupons: true }), pessoa({}, 'presidente')])
      await expect(controlador.cancelar(u, null, balcao, { motivo: 'x' })).rejects.toThrow('Abra o caixa para cancelar a venda.');
  });
});
