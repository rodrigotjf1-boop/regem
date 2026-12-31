import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { HistoricoDoClienteService } from './historico-do-cliente.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O HISTÓRICO DO CLIENTE NO CASO (pedido do dono de 31/12/2026), contra o Postgres real: quem é o cliente (o cadastro do pedido e o telefone de
// verdade, nunca o do iFood nem o da 99), o que conta como reclamação e o que o servidor da loja responde com e sem a nuvem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('historico-do-cliente-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const TELEFONE = '21987650001';
const DO_IFOOD = '08000000001'; // a central do iFood: o mesmo para todo mundo

descrever('o histórico do cliente no caso (Postgres)', () => {
  let pool: Pool;
  let svc: HistoricoDoClienteService;
  const T = randomUUID();
  const OUTRA = randomUUID();
  let lojaA: string;
  let lojaB: string;
  let ana: string;
  const ambiente = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const gerente = (tenantId = T) => ({ tenantId, colaboradorId: ana, categoria: 'gerente' }) as any;
  const atendente = () => ({ tenantId: T, colaboradorId: ana, categoria: 'execucao' }) as any;

  const cliente = async (telefone: string | null, extra: { tenant?: string; origem?: string; origemId?: string } = {}) =>
    (
      await q(`insert into cliente (tenant_id, nome, telefone, origem, origem_id) values ($1, 'Cliente', $2, $3, $4) returning id`, [
        extra.tenant ?? T,
        telefone,
        extra.origem ?? null,
        extra.origemId ?? null,
      ])
    )[0].id as string;
  let relogio = 0;
  /** Cada registro novo é mais antigo que o anterior: a ordem da lista fica provada. */
  const antes = () => new Date(Date.now() - ++relogio * 3_600_000);
  const pedido = async (clienteId: string | null, extra: Record<string, any> = {}) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id, cliente_id, cliente_telefone, criado_em, status_pagamento, pago)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [
          extra.tenant ?? T,
          extra.loja === undefined ? lojaA : extra.loja,
          extra.canal ?? 'cardapio',
          extra.tipo ?? 'entrega',
          JSON.stringify(extra.itens ?? [{ descricao: 'X-Salada', quantidade: 1, total: 20 }]),
          extra.total ?? 20,
          extra.status ?? 'concluido',
          extra.numero ?? null,
          clienteId,
          extra.telefone ?? null,
          extra.em ?? antes(),
          extra.statusPagamento ?? 'na_entrega',
          extra.pago ?? false,
        ],
      )
    )[0].id as string;
  const caso = async (extra: Record<string, any> = {}) =>
    (
      await q(
        `insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, telefone, pedido_id, mensagem, status, resolvido_em, criado_em, detalhe)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
        [
          extra.tenant ?? T,
          extra.loja === undefined ? lojaA : extra.loja,
          extra.tipo ?? 'humano',
          extra.canal === undefined ? 'whatsapp' : extra.canal,
          extra.telefone ?? null,
          extra.pedidoId ?? null,
          extra.mensagem ?? null,
          extra.status ?? 'aberto',
          extra.status === 'resolvido' ? new Date() : null,
          extra.em ?? antes(),
          extra.detalhe ? JSON.stringify(extra.detalhe) : null,
        ],
      )
    )[0].id as string;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    pool = new Pool({ connectionString: URL_PG });
    svc = new HistoricoDoClienteService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome, mirror_dias) values ($1, 'teste historico', 45), ($2, 'teste historico 2', 60)`, [T, OUTRA]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Ana') returning id`, [T]);
  });
  const limpar = async () => {
    for (const t of ['atendimento_chamado', 'pedido_externo', 'cliente']) await q(`delete from ${t} where tenant_id in ($1, $2)`, [T, OUTRA]);
  };
  beforeEach(limpar);
  afterEach(() => {
    for (const [k, v] of Object.entries(ambiente)) {
      if (v === undefined || k === 'EDGE_MODE') delete process.env[k];
      else process.env[k] = v;
    }
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    if (!pool) return;
    if (ambiente.EDGE_MODE !== undefined) process.env.EDGE_MODE = ambiente.EDGE_MODE;
    await limpar().catch(() => {});
    await q(`delete from colaborador where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from unidade where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id in ($1, $2)`, [T, OUTRA]).catch(() => {});
    await pool.end();
  });

  it('os outros pedidos do cliente, do mais novo ao mais antigo, sem o deste caso, sem o Pix que ninguém pagou e sem o de outra loja', async () => {
    const eu = await cliente(TELEFONE);
    const deste = await pedido(eu, { numero: '1041' });
    const novo = await pedido(eu, {
      numero: '#1038',
      total: 55.9,
      itens: [
        { descricao: 'X-Burger (180 g) (2x Bacon, Sem cebola)', quantidade: 2, opcaoIds: ['a'] },
        { nome: 'Queijo ralado (100 g)', quantidade: 0.5 },
      ],
    });
    const velho = await pedido(eu, { canal: 'anotaai', tipo: 'retirada', status: 'cancelado', numero: '77', total: 30 });
    await pedido(eu, { status: 'novo', statusPagamento: 'aguardando' }); // o Pix que ninguém pagou nunca chegou à loja
    const daB = await pedido(eu, { loja: lojaB, numero: '5' });
    await pedido(await cliente('21987650002'), { numero: '9' }); // outra pessoa
    const c = await caso({ telefone: `55${TELEFONE}`, pedidoId: deste });

    const h = await svc.ler(atendente(), lojaA, c);
    expect(h.pedidos.total).toBe(2);
    expect(h.pedidos.lista).toEqual([
      expect.objectContaining({ id: novo, numero: '1038', canal: 'cardapio', situacao: 'concluido', total: 55.9, itens: ['2× X-Burger (180 g)', '0,5× Queijo ralado (100 g)'] }),
      expect.objectContaining({ id: velho, numero: '77', canal: 'anotaai', tipo: 'retirada', situacao: 'cancelado', total: 30 }),
    ]);
    expect(h).toMatchObject({ reclamacoes: { total: 0, lista: [] }, outrosAtendimentos: 0, soDosUltimosDias: null });
    // o presidente em "todas as lojas" vê os da outra também
    expect((await svc.ler(gerente(), null, c)).pedidos.lista.map((p) => p.id)).toEqual([novo, velho, daB]);
  });

  it('a conversa sem pedido acha o cliente pelo telefone, com e sem o 55 e o nono dígito', async () => {
    const semNono = await cliente('2187650001'); // cadastro antigo, sem o nono dígito
    const com55 = await cliente(`55${TELEFONE}`); // o que o cardápio gravava antes
    const a = await pedido(semNono);
    const b = await pedido(com55);
    const c = await caso({ telefone: `55${TELEFONE}` });
    expect((await svc.ler(gerente(), lojaA, c)).pedidos.lista.map((p) => p.id)).toEqual([a, b]);
    // telefone curto demais não identifica ninguém
    await pedido(await cliente('0001'));
    expect((await svc.ler(gerente(), lojaA, await caso({ telefone: '0001' }))).pedidos.total).toBe(0);
  });

  it('no iFood e na 99, quem diz quem é o cliente é o pedido: o telefone deles nunca junta pessoas', async () => {
    const um = await cliente(DO_IFOOD, { origem: 'ifood', origemId: 'um' });
    const outro = await cliente(null, { origem: 'ifood', origemId: 'outro' });
    const deste = await pedido(um, { canal: 'ifood', numero: '4521', telefone: DO_IFOOD });
    const dele = await pedido(um, { canal: 'ifood', numero: '4100', telefone: DO_IFOOD });
    const deOutro = await pedido(outro, { canal: 'ifood', numero: '4200', telefone: DO_IFOOD });
    await caso({ canal: 'ifood', telefone: DO_IFOOD, pedidoId: deOutro, tipo: 'erro', mensagem: 'de outra pessoa' });
    const reclamou = await caso({ canal: 'ifood', telefone: DO_IFOOD, pedidoId: dele, tipo: 'erro', mensagem: 'faltou o refrigerante' });
    const c = await caso({ canal: 'ifood', telefone: DO_IFOOD, pedidoId: deste, tipo: 'chat' });
    const h = await svc.ler(gerente(), lojaA, c);
    expect(h.pedidos.lista.map((p) => p.numero)).toEqual(['4100']);
    expect(h.reclamacoes.lista.map((r) => r.id)).toEqual([reclamou]);
    // sem pedido ligado, a conversa do iFood não sabe quem é: nada, e nunca o de outra pessoa
    expect(await svc.ler(gerente(), lojaA, await caso({ canal: 'ifood', telefone: DO_IFOOD }))).toEqual({
      pedidos: { total: 0, lista: [] },
      reclamacoes: { total: 0, lista: [] },
      outrosAtendimentos: 0,
      soDosUltimosDias: null,
    });
  });

  it('reclamação é a que tem motivo ou é de um tipo que já é problema; o resto conta como outro atendimento', async () => {
    const eu = await cliente(TELEFONE);
    const p = await pedido(eu, { numero: '#950', canal: 'anotaai' });
    const c = await caso({ telefone: TELEFONE });
    const marcada = await caso({
      telefone: `55${TELEFONE}`, // o robô guarda com o 55
      tipo: 'humano',
      status: 'resolvido',
      mensagem: `  o lanche veio\n sem o molho ${'a'.repeat(300)}`,
      detalhe: { classificacao: { motivo: 'faltou', produtos: ['Molho da casa'] } },
    });
    const doPedido = await caso({ pedidoId: p, canal: null, tipo: 'cancelamento', mensagem: 'demorou' });
    await caso({ telefone: TELEFONE, tipo: 'erro', detalhe: { classificacao: { motivo: 'nao', produtos: [] } } }); // a equipe disse que não foi
    await caso({ telefone: TELEFONE, tipo: 'humano' }); // ninguém marcou
    await caso({ telefone: TELEFONE, tipo: 'mudanca' });
    const h = await svc.ler(gerente(), lojaA, c);
    expect(h.outrosAtendimentos).toBe(3);
    expect(h.reclamacoes.total).toBe(2);
    const [a, b] = h.reclamacoes.lista;
    expect(a).toMatchObject({ id: marcada, motivo: 'Faltou item', produtos: ['Molho da casa'], situacao: 'resolvida', resolvidaEm: expect.any(String), numero: null, canal: 'whatsapp' });
    expect(a.texto).toMatch(/^o lanche veio sem o molho a+…$/);
    expect(a.texto).toHaveLength(200);
    expect(b).toMatchObject({ id: doPedido, tipo: 'cancelamento', motivo: null, produtos: [], situacao: 'aberta', resolvidaEm: null, numero: '950', canal: 'anotaai' });
  });

  it('o recado que é só do responsável não aparece para quem não é da gestão, nem o caso', async () => {
    await cliente(TELEFONE);
    const recado = await caso({ telefone: TELEFONE, tipo: 'fornecedor', detalhe: { responsavel: { assunto: 'fornecedor', em: '2026-12-30T10:00:00Z' } } });
    const c = await caso({ telefone: TELEFONE });
    expect((await svc.ler(gerente(), lojaA, c)).outrosAtendimentos).toBe(1);
    expect((await svc.ler(atendente(), lojaA, c)).outrosAtendimentos).toBe(0);
    await expect(svc.ler(atendente(), lojaA, recado)).rejects.toThrow('Caso não encontrado.');
  });

  it('outra empresa, id que não existe e texto no lugar do id: a mesma recusa, e nada de outra empresa na lista', async () => {
    const la = await cliente(TELEFONE, { tenant: OUTRA });
    await pedido(la, { tenant: OUTRA, loja: null });
    await caso({ tenant: OUTRA, loja: null, telefone: TELEFONE, tipo: 'erro' });
    const c = await caso({ telefone: TELEFONE });
    expect(await svc.ler(gerente(), null, c)).toMatchObject({ pedidos: { total: 0 }, reclamacoes: { total: 0 }, outrosAtendimentos: 0 });
    await expect(svc.ler(gerente(OUTRA), null, c)).rejects.toThrow('Caso não encontrado.');
    await expect(svc.ler(gerente(), null, randomUUID())).rejects.toThrow('Caso não encontrado.');
    await expect(svc.ler(gerente(), null, 'abc')).rejects.toThrow('Caso não encontrado.');
  });

  it('no servidor da loja: a resposta é a da nuvem; sem ela, o que a loja guarda, com quantos dias', async () => {
    const eu = await cliente(TELEFONE);
    await pedido(eu);
    const c = await caso({ telefone: TELEFONE });
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = 'https://nuvem.exemplo/api/v1/';
    process.env.SYNC_TOKEN = 'token-de-teste';
    const daNuvem = { pedidos: { total: 12, lista: [] }, reclamacoes: { total: 1, lista: [] }, outrosAtendimentos: 0, soDosUltimosDias: null };
    const rede = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(daNuvem), { status: 200 }));
    expect(await svc.ler(atendente(), lojaA, c)).toEqual(daNuvem);
    const [endereco, opcoes] = rede.mock.calls[0] as [string, RequestInit];
    const u = new URL(endereco);
    expect(u.pathname).toBe('/api/v1/atendimento/historico-da-loja');
    expect(Object.fromEntries(u.searchParams)).toEqual({ chamado: c, gestao: '0', unidade: lojaA, colaborador: ana });
    expect(opcoes.headers).toEqual({ 'x-sync-token': 'token-de-teste' });

    for (const falha of [
      () => rede.mockResolvedValue(new Response('{"message":"Caso não encontrado."}', { status: 404 })), // o caso ainda não subiu
      () => rede.mockRejectedValue(new TypeError('fetch failed')),
      () => rede.mockResolvedValue(new Response('{}', { status: 200 })),
    ]) {
      falha();
      expect(await svc.ler(atendente(), lojaA, c)).toMatchObject({ pedidos: { total: 1 }, soDosUltimosDias: 45 });
    }
    // o caso que não existe continua recusado, sem inventar um histórico vazio
    await expect(svc.ler(atendente(), lojaA, randomUUID())).rejects.toThrow('Caso não encontrado.');
  });
});
