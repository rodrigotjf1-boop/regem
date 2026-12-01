import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService, alteracaoNaoVista } from './producao-pedido.service';
import { consolidarCopiasDaLinha } from './itens-do-despacho';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, RODADA 4 (30/11/2026) — o servidor do KDS:
//  • KDS-R1-02: o Visto grava o EVENTO e a REVISÃO que a tela confirmou — o Visto de uma alteração não cobre a alteração mais nova
//    nem o cancelamento, mesmo dado depois pelo relógio; o controle local (409) segue;
//  • KDS-R4-01: o despacho conta pela LINHA DA VENDA — o hambúrguer que vai a duas estações é 1×; duas linhas de verdade, 2×;
//  • KDS-R4-04: o "termina aqui" da filial vale no despacho da rede (a corrente da loja, não o cadastro);
//  • KDS-R4-05: o prato de 25 min acrescentado por alteração leva o prazo do cartão a 25 (e a retirada o devolve), pelo tempo
//    gravado no item — o catálogo mudado depois não conta;
//  • KDS-R1-04: a reconciliação fecha também o cartão de 80 h (nas duas ordens da corrida);
//  • KDS-R3-04: o cancelado no meio do "Finalizar todos" é contado à parte (e na auditoria);
//  • KDS-R2-09: duas abas antigas (sem a leitura) que só renomeiam etapas diferentes — com a rota já guardada, 409 com a gravada.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-r4-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — rodada 4 da auditoria (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const registros: any[] = [];
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const COZ = randomUUID();
  const [CHAPA, MONT, DESP] = Array.from({ length: 3 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'execucao' };
  const empresas: string[] = [T];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const p: Record<string, any> = {};

  const kds = (id: string, nome: string, tenant = T, unidade: string | null = U, escopo: string | null = null) =>
    q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,$3,$4,$5,'kds',true,coalesce($6,'producao'))`, [
      id, tenant, unidade, nome, 'tok-' + id, escopo,
    ]);
  const produto = async (nome: string, destinos: string[], tempo: number | null = null) => {
    const id = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id, tempo_preparo_min) values ($1,$2,$3,true,$4,$5)`, [id, T, nome, COZ, tempo]);
    for (const d of destinos) await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, id, d]);
    const [row] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
    return row;
  };
  const item = (prod: any) => ({ produto: prod, descricao: prod.nome, quantidade: 1, opcaoIds: [], comandaItemId: randomUUID() }) as any;
  let senhaSeq = 700;
  const vender = async (itens: any[]) => {
    const senha = ++senhaSeq;
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [T, U, senha]))[0].id;
    await db.transaction((tx: any) =>
      svc.criarPedidos(tx, { tenantId: T, unidadeId: U, comandaId: cmd, origem: 'delivery', senha, senhaPrefixo: 'D', setorId: null }, itens),
    );
    const cartoes = await q(`select id, destino_equipamento_id as destino, destino_tipo as tipo from producao_pedido where comanda_id = $1`, [cmd]);
    return { cmd, cartoes };
  };
  const cartaoSolto = async (campos: Record<string, unknown> = {}) => {
    const base: Record<string, unknown> = { status: 'preparo', destino_equipamento_id: CHAPA, ...campos };
    const ks = Object.keys(base);
    return (
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, destino_tipo, origem, numero, ${ks.join(', ')})
         values ($1, $2, 'kds', 'balcao', 1, ${ks.map((_, i) => `$${i + 3}`).join(', ')}) returning id`,
        [T, U, ...ks.map((k) => base[k])],
      )
    )[0].id as string;
  };
  const lerCartao = async (id: string) => (await db.select().from(schema.producaoPedido).where(eq(schema.producaoPedido.id, id)))[0];

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 12 });
    db = drizzle(pool, { schema });
    svc = new ProducaoPedidoService(db, { registrar: async (r: any) => void registros.push(r) } as any, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds r4')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [COZ, T, U]);
    await kds(CHAPA, 'Chapa');
    await kds(MONT, 'Montagem');
    await kds(DESP, 'Despacho', T, U, 'despacho');
    await q(`update equipamento set proximo_kds_id = $2 where id = any($1::uuid[])`, [[CHAPA, MONT], DESP]);
    p.burger = await produto('Burger', [CHAPA, MONT]);
    p.coca = await produto('Coca', [CHAPA]);
    p.cha = await produto('Chá', [CHAPA], 5);
    p.prato = await produto('Prato', [CHAPA], 25);
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item', 'comanda',
      'produto_destino_producao', 'produto', 'kds_cor_config', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  // ── KDS-R1-02 ──
  it('KDS-R1-02: o Visto da alteração grava o evento e a revisão; a alteração mais nova volta a pedir o Visto mesmo com o relógio atrás', async () => {
    const T1 = new Date(Date.now() - 10 * 60_000);
    const id = await cartaoSolto({ obs: 'ALTERADO', alterado_em: T1 });
    const r: any = await svc.marcarVisto(T, id, { nome: 'Ana' }, T1.toISOString());
    expect(r).toMatchObject({ ok: true, vistoPor: 'Ana' });
    const c = await lerCartao(id);
    expect(c).toMatchObject({ vistoEvento: 'alteracao' });
    expect(new Date(c.vistoRevisao).getTime()).toBe(T1.getTime());
    expect(alteracaoNaoVista(c)).toBe(false);
    // a alteração NOVA chega com a hora de quem a gravou — ANTES do Visto pelo relógio (o outro lado 1 min atrás)
    const T2 = new Date(new Date(c.vistoEm).getTime() - 60_000);
    await q(`update producao_pedido set alterado_em = $2 where id = $1`, [id, T2]);
    expect(alteracaoNaoVista(await lerCartao(id))).toBe(true); // antes: o Visto (mais tarde pelo relógio) cobria
    // o controle local: o Visto da tela que leu a alteração VELHA recusa (409); o da nova vale
    await expect(svc.marcarVisto(T, id, { nome: 'Ana' }, T1.toISOString())).rejects.toMatchObject({ status: 409 });
    await svc.marcarVisto(T, id, { nome: 'Bia' }, T2.toISOString());
    expect(alteracaoNaoVista(await lerCartao(id))).toBe(false);
  });

  it('KDS-R1-02: o Visto de uma alteração não tira da fila o cancelamento que chegou "antes" pelo relógio; o Ciente do cancelado tira', async () => {
    const T1 = new Date(Date.now() - 10 * 60_000);
    const id = await cartaoSolto({ obs: 'ALTERADO', alterado_em: T1 });
    await svc.marcarVisto(T, id, { nome: 'Ana' }, T1.toISOString());
    const visto = (await lerCartao(id)).vistoEm;
    // o cancelamento chega com a hora do outro lado: 1 min antes do Visto
    await q(`update producao_pedido set status = 'cancelado', cancelado_em = $2 where id = $1`, [id, new Date(new Date(visto).getTime() - 60_000)]);
    const naFila = async () => ((await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA })).pedidos as any[]).some((x) => x.id === id);
    expect(await naFila()).toBe(true); // antes: o Visto da alteração (mais tarde) tirava o cancelado da fila
    await svc.marcarVisto(T, id, { nome: 'Ana' }, 'cancelado');
    expect(await lerCartao(id)).toMatchObject({ vistoEvento: 'cancelado' });
    expect(await naFila()).toBe(false);
  });

  // ── KDS-R4-01 ──
  it('KDS-R4-01: o despacho conta pela linha da venda — o Burger em duas estações é 1×; duas Cocas distintas, 2×', async () => {
    const v = await vender([item(p.burger), item(p.coca), item(p.coca)]);
    expect(v.cartoes.filter((c: any) => c.tipo === 'kds')).toHaveLength(2); // um cartão por estação continua
    const { pedidos } = await svc.filaDespacho(T, DESP, { unidadeId: U });
    const pedido = (pedidos as any[]).find((x) => x.comandaId === v.cmd);
    const soma = (nome: string) => pedido.itens.filter((i: any) => i.descricao === nome).reduce((s: number, i: any) => s + Number(i.quantidade), 0);
    expect(soma('Burger')).toBe(1); // antes: 2 (uma cópia em cada cartão)
    expect(soma('Coca')).toBe(2);
  });

  it('KDS-R4-01: consolidar as cópias — item sem a linha da venda fica; entre as cópias, o "Tirar" vence', () => {
    const L = randomUUID();
    const r = consolidarCopiasDaLinha([
      { comandaItemId: L, descricao: 'Burger', quantidade: '1', status: 'ok' },
      { comandaItemId: L, descricao: 'Burger', quantidade: '1', status: 'removido' },
      { comandaItemId: null, descricao: 'Antigo', quantidade: '1', status: 'ok' },
      { comandaItemId: null, descricao: 'Antigo', quantidade: '1', status: 'ok' },
    ] as any[]);
    expect(r).toHaveLength(3);
    expect(r[0]).toMatchObject({ comandaItemId: L, status: 'removido', quantidade: '1' });
  });

  // ── KDS-R4-05 ──
  it('KDS-R4-05: o prato de 25 min acrescentado leva o prazo a 25 (como o que nasceu com ele); a retirada o devolve; o catálogo de depois não conta', async () => {
    const desdeOInicio = await vender([item(p.cha), item(p.prato)]);
    const v = await vender([item(p.cha)]);
    const cartao = v.cartoes[0].id;
    expect((await lerCartao(cartao)).tempoPreparoMin).toBe(5);
    const prato = item(p.prato);
    const alterar = (postos: any[], tirados: string[]) =>
      db.transaction((tx: any) => svc.aplicarAlteracaoNaCozinha(tx, { tenantId: T, unidadeId: U, comandaId: v.cmd, postos, tirados, agora: new Date() }));
    await alterar([prato], []);
    expect((await lerCartao(cartao)).tempoPreparoMin).toBe(25); // antes: 5 ("passou 5" aos 10 min)
    expect((await lerCartao(desdeOInicio.cartoes[0].id)).tempoPreparoMin).toBe(25);
    // o catálogo do prato muda depois (40 min): o prazo segue o tempo GRAVADO no item
    await q(`update produto set tempo_preparo_min = 40 where id = $1`, [p.prato.id]);
    await alterar([item(p.cha)], []);
    expect((await lerCartao(cartao)).tempoPreparoMin).toBe(25);
    // a retirada do prato devolve o prazo ao maior dos que ficaram
    await alterar([], [prato.comandaItemId]);
    expect((await lerCartao(cartao)).tempoPreparoMin).toBe(5);
    await q(`update produto set tempo_preparo_min = 25 where id = $1`, [p.prato.id]);
  });

  // ── KDS-R4-04 ──
  it('KDS-R4-04: a filial A escolhe "termina aqui" para o KDS da rede — o despacho da rede não lista a Chapa de A', async () => {
    const T4 = randomUUID();
    empresas.push(T4);
    const [A, B, REDE, DREDE] = Array.from({ length: 4 }, () => randomUUID());
    await q(`insert into empresa (id, nome) values ($1,'kds r4 rede')`, [T4]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Filial A'), ($2,$3,'Filial B')`, [A, B, T4]);
    await kds(REDE, 'Chapa da rede', T4, null);
    await kds(DREDE, 'Despacho da rede', T4, null, 'despacho');
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [REDE, DREDE]);
    // A escolhe "termina aqui"; B herda o cadastro (vai ao despacho)
    await svc.setFluxoDoKds(T4, REDE, { proximoKdsId: null }, ATOR as any, A);
    expect(await (svc as any).proximoDaEstacao(T4, REDE, A)).toBeNull();
    expect(await (svc as any).proximoDaEstacao(T4, REDE, B)).toBe(DREDE);
    for (const loja of [A, B]) {
      const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [T4, loja]))[0].id;
      await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, origem, status, destino_equipamento_id) values ($1,$2,$3,'kds','balcao','preparo',$4)`, [
        T4, loja, cmd, REDE,
      ]);
    }
    const n = async (unidadeId?: string) => ((await svc.filaDespacho(T4, DREDE, unidadeId ? { unidadeId } : {})).pedidos as any[]).length;
    expect(await n(A)).toBe(0); // antes: 1
    expect(await n(B)).toBe(1);
    expect(await n()).toBe(1); // o quadro da rede sem loja: só a de B (antes: 2)
  });

  // ── KDS-R1-04 ──
  it('KDS-R1-04: a corrida do cartão com o despacho (nas duas ordens) — a reconciliação fecha o de 70 h E o de 80 h', async () => {
    const comanda = async () => (await q(`insert into comanda (tenant_id, unidade_id, status, senha_prefixo) values ($1,$2,'fechada','D') returning id`, [T, U]))[0].id as string;
    const pedidoSql = `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
                       values ($1,$2,'anotaai',$3,'1','Cliente de teste','entrega','despachado','[]'::jsonb,20,$4)`;
    const cartaoSql = `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, origem, status, criado_em)
                       values ($1,$2,$3,'kds','delivery','preparo', now() - make_interval(hours => $4)) returning id`;
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    const ids: string[] = [];
    try {
      for (const horas of [70, 80])
        for (const ordem of ['cartão primeiro', 'despacho primeiro']) {
          const cmd = await comanda();
          await c1.query('begin');
          await c2.query('begin');
          if (ordem === 'cartão primeiro') {
            ids.push((await c1.query(cartaoSql, [T, U, cmd, horas])).rows[0].id);
            await c2.query(pedidoSql, [T, U, randomUUID(), cmd]);
          } else {
            await c2.query(pedidoSql, [T, U, randomUUID(), cmd]);
            ids.push((await c1.query(cartaoSql, [T, U, cmd, horas])).rows[0].id);
          }
          await c2.query('commit');
          await c1.query('commit');
        }
    } finally {
      await c1.query('rollback').catch(() => undefined);
      await c2.query('rollback').catch(() => undefined);
      c1.release();
      c2.release();
    }
    const situacoes = async () => (await q(`select status from producao_pedido where id = any($1::uuid[]) order by criado_em`, [ids])).map((x: any) => x.status);
    expect(await situacoes()).toEqual(['preparo', 'preparo', 'preparo', 'preparo']);
    expect(await (svc as any).fecharCartoesDePedidoQueSaiu([T])).toBe(4); // antes: 2 (os de 80 h ficavam em preparo)
    expect(await situacoes()).toEqual(['entregue', 'entregue', 'entregue', 'entregue']);
    expect(await (svc as any).fecharCartoesDePedidoQueSaiu([T])).toBe(0);
  });

  // ── KDS-R3-04 ──
  it('KDS-R3-04: o canal cancela antes do 1º avanço do lote — zero concluídos, um cancelado, e a auditoria conta o cancelado', async () => {
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'B') returning id`, [T, U, ++senhaSeq]))[0].id;
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
       values ($1,$2,'anotaai',$3,'1','Cliente de teste','entrega','cancelado','[]'::jsonb,20,$4)`,
      [T, U, randomUUID(), cmd],
    );
    const id = (await q(`insert into producao_pedido (tenant_id, unidade_id, senha, senha_prefixo, status, origem, numero, comanda_id) values ($1,$2,$3,'B','recebido','balcao',$3,$4) returning id`, [
      T, U, senhaSeq, cmd,
    ]))[0].id;
    registros.length = 0;
    const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, ids: [id] });
    expect(r).toMatchObject({ concluidos: 0, cancelados: 1, parados: 0 });
    expect(registros.find((x) => x.acao === 'limpou_fila_kds')?.detalhe).toMatchObject({ concluidos: 0, cancelados: 1 });
  });

  // ── KDS-R2-09 ──
  it('KDS-R2-09: duas abas antigas (sem a leitura) que só renomeiam etapas diferentes — 409 com a rota gravada; nada some', async () => {
    const T9 = randomUUID();
    empresas.push(T9);
    const [L9, CH9, DE9] = Array.from({ length: 3 }, () => randomUUID());
    await q(`insert into empresa (id, nome) values ($1,'kds r4 rota')`, [T9]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [L9, T9]);
    await kds(CH9, 'Chapa', T9, L9);
    await kds(DE9, 'Despacho', T9, L9, 'despacho');
    const vai = { [CH9]: DE9 };
    // a primeira configuração (nada guardado ainda) segue valendo sem a leitura
    await svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: 'Chapa', kds: [CH9] }, { nome: 'Final', kds: [DE9] }], vai });
    // aba 1 (antiga): Chapa → Grelha; aba 2 (antiga): Final → Expedição
    const aba1 = svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: 'Grelha', kds: [CH9] }, { nome: 'Final', kds: [DE9] }], vai });
    await expect(aba1).rejects.toMatchObject({ status: 409 });
    const aba2 = svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: 'Chapa', kds: [CH9] }, { nome: 'Expedição', kds: [DE9] }], vai });
    await expect(aba2).rejects.toMatchObject({ status: 409 });
    const e: any = await svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: 'Chapa', kds: [CH9] }, { nome: 'Expedição', kds: [DE9] }], vai }).catch((x) => x);
    expect(e.getResponse()).toMatchObject({ gravada: { etapas: [{ nome: 'Chapa' }, { nome: 'Final' }] } });
    // a tela de hoje (com a leitura) renomeia as duas, uma de cada vez: as duas mudanças ficam
    const lida = await svc.rotaDaCozinha(T9, L9);
    const base = { etapas: lida.etapas, vai: Object.fromEntries(lida.kds.map((k: any) => [k.id, k.proximoKdsId ?? null])) };
    await svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: 'Grelha', kds: [CH9] }, { nome: 'Final', kds: [DE9] }], vai, base });
    await expect(
      svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: 'Chapa', kds: [CH9] }, { nome: 'Expedição', kds: [DE9] }], vai, base }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await svc.rotaDaCozinha(T9, L9)).etapas.map((x: any) => x.nome)).toEqual(['Grelha', 'Final']);
  });
});
