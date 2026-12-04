import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { CARTAO_ALTERADO } from './revisao-do-cartao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, PROMPT ÚNICO, rodada 1 (03/12/2026) — frente A, o servidor (Postgres real):
//  • KDS-R1-43 (ALTA): a tela A filtrada em "A iniciar" manda o lote; antes de ele chegar, a tela B inicia um dos cartões. O
//    lote levava esse cartão a "entregue" (dois avanços, um concluído, zero parados). Agora: parado por mudança de etapa e
//    ZERO conclusões para aquele ID — também quando ele passou à estação seguinte, foi alterado ou concluído no meio;
//  • KDS-R1-44: o cartão que estava "em preparo" quando a loja desligou a etapa sai para "pronto" (antes: "Pedido já
//    concluído." e preso até religar);
//  • KDS-R1-50: o simulador da Rota mostra a estação que a OPÇÃO do produto acrescenta — o mesmo roteamento da venda;
//  • KDS-R1-52: o aviso "Produto em dois KDS sai nos dois" conta só os KDS ligados (o desligado vem à parte), como a venda.
// Como servidor da loja (EDGE_MODE): o banco do CI é o de uma loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-pu1-avanco-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — prompt único, rodada 1, frente A (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const COZ = randomUUID();
  const [UNICO, CHAPA, MONT, BAR, BAR_OFF] = Array.from({ length: 5 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'execucao' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  const kds = (id: string, nome: string, o: { proximo?: string | null; ativo?: boolean } = {}) =>
    q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, proximo_kds_id)
       values ($1,$2,$3,$4,$5,'kds',$6,'producao',$7)`,
      [id, T, U, nome, 'tok-' + id, o.ativo ?? true, o.proximo ?? null],
    );
  let numero = 900;
  const cartaoSolto = async (campos: Record<string, unknown>) => {
    const base: Record<string, unknown> = { status: 'recebido', ...campos };
    const ks = Object.keys(base);
    return (
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, destino_tipo, origem, numero, ${ks.join(', ')})
         values ($1, $2, 'kds', 'balcao', $3, ${ks.map((_, i) => `$${i + 4}`).join(', ')}) returning id`,
        [T, U, ++numero, ...ks.map((k) => base[k])],
      )
    )[0].id as string;
  };
  const lerCartao = async (id: string) => (await db.select().from(schema.producaoPedido).where(eq(schema.producaoPedido.id, id)))[0];
  // O que a tela mostra de cada cartão (a mesma conta de `cartaoVistoNoFinalizar` da tela).
  const comoATelaVe = (c: any) => ({
    id: c.id,
    de: c.status,
    destino: c.destinoEquipamentoId ?? null,
    revisao: c.alteradoEm ? new Date(c.alteradoEm).toISOString() : null,
  });
  const lerFila = async (o: { equipamentoId?: string } = {}) =>
    ((await svc.filaKds(T, { unidadeId: U, canal: 'todos', ...o })) as any).pedidos as any[];

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 10 });
    db = drizzle(pool, { schema });
    svc = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds pu1 a')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [COZ, T, U]);
    await kds(UNICO, 'Balcão');
    await kds(MONT, 'Montagem');
    await kds(CHAPA, 'Chapa', { proximo: MONT });
    await kds(BAR, 'Bar');
    await kds(BAR_OFF, 'Bar antigo', { ativo: false });
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of [
      'impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda_item', 'comanda', 'complemento_opcao', 'complemento_grupo',
      'opcao_destino_producao', 'opcao', 'produto_destino_producao', 'produto', 'kds_cor_config', 'equipamento', 'setor', 'unidade',
    ])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ── KDS-R1-43 ──
  it('KDS-R1-43 (aceite): a tela B inicia o cartão antes do lote da tela A — ele fica PARADO por mudança de etapa e ZERO conclusões para aquele ID', async () => {
    const visto = await cartaoSolto({ destino_equipamento_id: UNICO });
    const controle = await cartaoSolto({ destino_equipamento_id: UNICO });
    // A tela A, filtrada em "A iniciar", lê a fila: os dois recebidos.
    const daTelaA = (await lerFila({ equipamentoId: UNICO })).filter((c) => [visto, controle].includes(c.id) && c.status === 'recebido');
    expect(daTelaA).toHaveLength(2);
    const cartoes = daTelaA.map(comoATelaVe);
    // A tela B inicia o preparo do primeiro (o toque com a etapa que ELA viu).
    await svc.avancar(T, ATOR.id, visto, undefined, UNICO, 'recebido', null);
    // O toque individual de A com a etapa vista recebe 409 (o controle do PDF)…
    await expect(svc.avancar(T, ATOR.id, visto, undefined, UNICO, 'recebido', null)).rejects.toMatchObject({ status: 409 });
    // …e o lote de A, com o mesmo ID ainda visível, também não mexe nele.
    const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, equipamentoId: UNICO, ids: cartoes.map((c) => c.id), vistos: cartoes });
    expect(r.resultados.find((x: any) => x.id === visto)).toEqual({ id: visto, situacao: 'parado', motivo: 'O cartão já mudou de etapa.' });
    expect(r.resultados.find((x: any) => x.id === controle)).toEqual({ id: controle, situacao: 'concluido' });
    expect(r).toMatchObject({ concluidos: 1, parados: 1, cancelados: 0, encaminhados: 0, cartoes: 2 });
    const depois = await lerCartao(visto);
    expect(depois.status).toBe('preparo'); // na etapa em que a tela B o deixou
    expect(depois.prontoEm).toBeNull();
    expect(depois.entregueEm).toBeNull(); // antes: preparo → pronto → entregue pelo lote
    expect((await lerCartao(controle)).status).toBe('entregue');
  });

  it('KDS-R1-43: a tela sem "Este KDS" — o cartão que a outra tela passou à estação seguinte (de novo "recebido") não é concluído lá', async () => {
    const id = await cartaoSolto({ destino_equipamento_id: CHAPA });
    // A tela da loja inteira (sem KDS escolhido) o vê "recebido" na Chapa.
    const [visto] = (await lerFila()).filter((c) => c.id === id).map(comoATelaVe);
    expect(visto).toMatchObject({ de: 'recebido', destino: CHAPA });
    // A Chapa inicia e marca pronto: ele passa à Montagem e começa lá "recebido" (a mesma etapa que a tela viu).
    await svc.avancar(T, ATOR.id, id, undefined, CHAPA, 'recebido', null);
    await svc.avancar(T, ATOR.id, id, undefined, CHAPA, 'preparo', null);
    expect(await lerCartao(id)).toMatchObject({ status: 'recebido', destinoEquipamentoId: MONT });
    const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, ids: [id], vistos: [visto] });
    expect(r.resultados).toEqual([{ id, situacao: 'parado', motivo: 'Este cartão já passou para outro KDS.' }]);
    expect(r.concluidos).toBe(0);
    expect(await lerCartao(id)).toMatchObject({ status: 'recebido', destinoEquipamentoId: MONT, entregueEm: null });
  });

  it('KDS-R1-43: o cartão ALTERADO depois da leitura (mesma etapa, mesma estação) fica, com o motivo da alteração', async () => {
    const id = await cartaoSolto({ destino_equipamento_id: UNICO });
    const [visto] = (await lerFila({ equipamentoId: UNICO })).filter((c) => c.id === id).map(comoATelaVe);
    expect(visto.revisao).toBeNull();
    // A alteração do pedido pôs um item no mesmo cartão (a revisão do conteúdo é o `alterado_em`).
    await q(`update producao_pedido set alterado_em = clock_timestamp() where id = $1`, [id]);
    const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, equipamentoId: UNICO, ids: [id], vistos: [visto] });
    expect(r.resultados).toEqual([{ id, situacao: 'parado', motivo: CARTAO_ALTERADO }]);
    expect((await lerCartao(id)).status).toBe('recebido');
  });

  it('KDS-R1-43: o cartão que a outra tela CONCLUIU no meio tem resultado (nunca some) e não conta como finalizado pelo lote', async () => {
    const id = await cartaoSolto({ destino_equipamento_id: UNICO });
    const [visto] = (await lerFila({ equipamentoId: UNICO })).filter((c) => c.id === id).map(comoATelaVe);
    for (const de of ['recebido', 'preparo', 'pronto']) await svc.avancar(T, ATOR.id, id, undefined, UNICO, de, null);
    expect((await lerCartao(id)).status).toBe('entregue');
    const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, equipamentoId: UNICO, ids: [id], vistos: [visto] });
    expect(r.resultados).toEqual([{ id, situacao: 'parado', motivo: 'O pedido já foi concluído em outra tela.' }]);
    expect(r).toMatchObject({ concluidos: 0, parados: 1 });
  });

  it('KDS-R1-43: sem a outra tela no meio, o lote com o que a tela viu conclui como antes; o Mister (sem lista) limpa a fila inteira', async () => {
    const a = await cartaoSolto({ destino_equipamento_id: UNICO });
    const b = await cartaoSolto({ destino_equipamento_id: UNICO, status: 'preparo' });
    const vistos = (await lerFila({ equipamentoId: UNICO })).filter((c) => [a, b].includes(c.id)).map(comoATelaVe);
    const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, equipamentoId: UNICO, ids: [a, b], vistos });
    expect(r).toMatchObject({ concluidos: 2, parados: 0, cartoes: 2 });
    const c = await cartaoSolto({ destino_equipamento_id: UNICO });
    const tudo: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, equipamentoId: UNICO });
    expect(tudo.resultados).toContainEqual({ id: c, situacao: 'concluido' });
  });

  // ── KDS-R1-50 ──
  it('KDS-R1-50: o simulador mostra a estação que a OPÇÃO acrescenta — a mesma que a venda com a opção', async () => {
    const LANCHE = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,'Lanche',true,$3)`, [LANCHE, T, COZ]);
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, LANCHE, CHAPA]);
    // A opção do catálogo "Gelo e limão" vai ao Bar; materializada no grupo do Lanche.
    const OPC = randomUUID();
    const GRUPO = randomUUID();
    const COMP_OPC = randomUUID();
    const SEM_DESTINO = randomUUID();
    await q(`insert into opcao (id, tenant_id, nome) values ($1,$2,'Gelo e limão')`, [OPC, T]);
    await q(`insert into opcao_destino_producao (tenant_id, opcao_id, equipamento_id) values ($1,$2,$3)`, [T, OPC, BAR]);
    await q(`insert into complemento_grupo (id, tenant_id, produto_id, nome, tipo) values ($1,$2,$3,'Bebida','adicionar')`, [GRUPO, T, LANCHE]);
    await q(`insert into complemento_opcao (id, tenant_id, grupo_id, nome, origem_opcao_id) values ($1,$2,$3,'Gelo e limão',$4), ($5,$2,$3,'Sem gelo',null)`, [
      COMP_OPC, T, GRUPO, OPC, SEM_DESTINO,
    ]);
    const sim: any = await svc.simularRotaDoProduto(T, U, LANCHE);
    expect(sim.estacoes).toBe(true);
    expect(sim.caminhos).toEqual([{ inicio: CHAPA, passos: [CHAPA, MONT] }]);
    // Antes: só a Chapa — o Bar da opção não aparecia. A opção sem destino não muda nada (não vem).
    expect(sim.porOpcao).toEqual([
      { opcao: { id: COMP_OPC, nome: 'Gelo e limão', grupo: 'Bebida' }, caminhos: [{ inicio: BAR, passos: [BAR] }], impressoras: [] },
    ]);
    expect(sim.opcoesDeFora).toBe(0);
    // A venda com a opção: um cartão na Chapa e um no Bar — o produto-base + o que a opção acrescenta.
    const lanche = (await db.select().from(schema.produto).where(eq(schema.produto.id, LANCHE)))[0];
    const vender = async (opcaoIds: string[]) => {
      const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'B') returning id`, [T, U, ++numero]))[0].id;
      await db.transaction((tx: any) =>
        svc.criarPedidos(tx, { tenantId: T, unidadeId: U, comandaId: cmd, origem: 'balcao', senha: numero, senhaPrefixo: 'B', setorId: null } as any, [
          { produto: lanche, descricao: 'Lanche', quantidade: 1, opcaoIds, comandaItemId: randomUUID() } as any,
        ]),
      );
      return (await q(`select destino_equipamento_id as d from producao_pedido where comanda_id = $1 and destino_tipo = 'kds'`, [cmd])).map((x: any) => x.d).sort();
    };
    expect(await vender([COMP_OPC])).toEqual([...new Set([...sim.caminhos.map((c: any) => c.inicio), ...sim.porOpcao[0].caminhos.map((c: any) => c.inicio)])].sort());
    expect(await vender([])).toEqual([CHAPA]);
  });

  // ── KDS-R1-52 ──
  it('KDS-R1-52: produto na Chapa ligada e no Bar desligado — o mapa não anuncia "sai nos dois" (a venda acha um); o desligado vem à parte', async () => {
    const BATATA = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,'Batata',true,$3)`, [BATATA, T, COZ]);
    for (const k of [CHAPA, BAR_OFF]) await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, BATATA, k]);
    const daBatata = async () => (await svc.rotaDaCozinha(T, U)).duplicados.find((d: any) => d.produto === 'Batata');
    expect(await daBatata()).toBeUndefined(); // antes: { kds: [Chapa, Bar antigo] } — "sai nos dois"
    // O motor da venda acha UM destino (o desligado não recebe).
    const sim: any = await svc.simularRotaDoProduto(T, U, BATATA);
    expect(sim.caminhos.map((c: any) => c.inicio)).toEqual([CHAPA]);
    // Com o Bar ligado, as duas contagens coincidem em dois.
    await q(`update equipamento set ativo = true where id = $1`, [BAR_OFF]);
    try {
      const ligado: any = await daBatata();
      expect(ligado).toMatchObject({ desligados: [] });
      expect([...ligado.kds].sort()).toEqual([CHAPA, BAR_OFF].sort());
      expect((await svc.simularRotaDoProduto(T, U, BATATA)).caminhos.map((c: any) => c.inicio).sort()).toEqual([CHAPA, BAR_OFF].sort());
    } finally {
      await q(`update equipamento set ativo = false where id = $1`, [BAR_OFF]);
    }
    // Em dois ligados E um desligado: o aviso conta os dois ligados e traz o desligado à parte.
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, BATATA, BAR]);
    const tres: any = await daBatata();
    expect([...tres.kds].sort()).toEqual([CHAPA, BAR].sort());
    expect(tres.desligados).toEqual([BAR_OFF]);
  });

  // ── KDS-R1-44 (por último: muda as etapas da loja) ──
  it('KDS-R1-44: desligar "Em preparo" não prende o cartão que já estava nela — ele sai para "pronto"; o recebido vai direto a pronto', async () => {
    const emPreparo = await cartaoSolto({ destino_equipamento_id: UNICO, status: 'preparo' });
    const recebido = await cartaoSolto({ destino_equipamento_id: UNICO });
    const noLote = await cartaoSolto({ destino_equipamento_id: UNICO, status: 'preparo' });
    await svc.setCores(T, U, { usaPreparo: false });
    try {
      // Antes: BadRequest "Pedido já concluído." e o cartão preso em preparo até religar a etapa.
      await expect(svc.avancar(T, ATOR.id, emPreparo, undefined, UNICO, 'preparo', null)).resolves.toMatchObject({ status: 'pronto' });
      await expect(svc.avancar(T, ATOR.id, recebido, undefined, UNICO, 'recebido', null)).resolves.toMatchObject({ status: 'pronto' });
      // O "Finalizar todos" também o leva até o fim (antes: parado com "Pedido já concluído.").
      const [visto] = (await lerFila({ equipamentoId: UNICO })).filter((c) => c.id === noLote).map(comoATelaVe);
      const r: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, equipamentoId: UNICO, ids: [noLote], vistos: [visto] });
      expect(r.resultados).toEqual([{ id: noLote, situacao: 'concluido' }]);
      // Sem "Entregue", o pronto é o fim de verdade — aí sim, "Pedido já concluído.".
      await svc.setCores(T, U, { usaPreparo: false, usaEntregue: false });
      await expect(svc.avancar(T, ATOR.id, emPreparo, undefined, UNICO, 'pronto', null)).rejects.toThrow('Pedido já concluído.');
    } finally {
      await svc.setCores(T, U, { usaPreparo: true, usaEntregue: true });
    }
  });
});
