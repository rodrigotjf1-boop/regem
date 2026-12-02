import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { vistoCobreAlteracao } from '../../common/visto-do-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, RODADA 6 (relatório de 01/12/2026) — o tipo vigente e a retirada do PDV (Postgres real):
//  • KDS-R6-02: retirar a única linha de uma comanda aberta no PDV e cair no meio — a cozinha não fica com a linha viva e a
//    repetição não dá 404 (a linha sai da venda e do cartão na mesma transação);
//  • KDS-R6-03: a retirada com um cartão cancelado (16h00) e outro vivo (16h01) que vira entrega: a batata noutra estação nasce
//    "delivery" e o despacho diz "delivery" (pelo cartão em andamento, não pelo mais antigo); e a volta;
//  • KDS-R6-04: duas trocas de tipo com a criação e a aplicação em ordens diferentes — a faixa é a da ÚLTIMA aplicada.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-r6-tipo-pdv-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — rodada 6: tipo vigente e retirada do PDV (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  let vendas: VendasService;
  const eventos: { nome: string; dados: any }[] = [];
  const T = randomUUID();
  const U = randomUUID();
  const COZ = randomUUID();
  const [CHAPA, BAR, FRIT, DESP] = Array.from({ length: 4 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'execucao' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const p: Record<string, any> = {};

  const kds = (id: string, nome: string, escopo = 'producao') =>
    q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,$3,$4,$5,'kds',true,$6)`, [
      id, T, U, nome, 'tok-' + id, escopo,
    ]);
  const produto = async (nome: string, kdsId: string) => {
    const id = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,$3,true,$4)`, [id, T, nome, COZ]);
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, id, kdsId]);
    const [row] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
    return row;
  };
  let senhaSeq = 700;
  const vender = async (itens: any[], origem: 'balcao' | 'delivery') => {
    const senha = ++senhaSeq;
    const prefixo = origem === 'delivery' ? 'D' : 'B';
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,$4) returning id`, [T, U, senha, prefixo]))[0]
      .id as string;
    await db.transaction((tx: any) =>
      svc.criarPedidos(
        tx,
        { tenantId: T, unidadeId: U, comandaId: cmd, origem, senha, senhaPrefixo: prefixo, setorId: null },
        itens.map((prod) => ({ produto: prod, descricao: prod.nome, quantidade: 1, opcaoIds: [] }) as any),
      ),
    );
    const cartoes = await q(`select id, destino_equipamento_id as destino from producao_pedido where comanda_id = $1`, [cmd]);
    return { cmd, cartoes };
  };
  const cartao = (v: any, destino: string) => v.cartoes.find((c: any) => c.destino === destino).id as string;
  const alterar = (cmd: string, prod: any) =>
    db.transaction((tx: any) =>
      svc.aplicarAlteracaoNaCozinha(tx, {
        tenantId: T, unidadeId: U, comandaId: cmd, postos: [{ produto: prod, descricao: prod.nome, quantidade: 1 } as any], tirados: [], agora: new Date(),
      }),
    );
  const trocar = (cmd: string, tipo: 'entrega' | 'retirada') =>
    db.transaction((tx: any) => svc.trocarOrigemDaVenda(tx, { tenantId: T, comandaId: cmd, tipo, agora: new Date() }));
  const noDespacho = async (cmd: string, canal?: string) =>
    ((await svc.filaDespacho(T, DESP, { unidadeId: U, ...(canal ? { canal } : {}) })) as any).pedidos.find((x: any) => x.comandaId === cmd);
  /** O cartão cancelado às 16h00 (há 30 min) e o vivo às 16h01 (há 29 min), na ordem do auditor. */
  const cancelarOAntigo = async (cancelado: string, vivo: string) => {
    await q(`update producao_pedido set criado_em = now() - interval '30 minutes' where id = $1`, [cancelado]);
    await q(`update producao_pedido set criado_em = now() - interval '29 minutes' where id = $1`, [vivo]);
    await q(`update producao_pedido set status = 'cancelado', cancelado_em = now() - interval '5 minutes' where id = $1`, [cancelado]);
  };
  const origemDoNovo = async (cmd: string, destino: string) =>
    (await q(`select origem from producao_pedido where comanda_id = $1 and destino_equipamento_id = $2`, [cmd, destino]))[0]?.origem;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 8 });
    db = drizzle(pool, { schema });
    const auditoria = { registrar: async () => undefined } as any;
    const emissor = { emit: (nome: string, dados: any) => (eventos.push({ nome, dados }), true) } as any;
    svc = new ProducaoPedidoService(db, auditoria, emissor);
    vendas = new VendasService(db, auditoria, emissor, svc, {} as any, {} as any);
    await q(`insert into empresa (id, nome) values ($1,'kds r6 tipo pdv')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [COZ, T, U]);
    await kds(CHAPA, 'Chapa');
    await kds(BAR, 'Bar');
    await kds(FRIT, 'Fritadeira');
    await kds(DESP, 'Despacho', 'despacho');
    for (const k of [CHAPA, BAR, FRIT]) await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [k, DESP]);
    p.burger = await produto('Burger', CHAPA);
    p.suco = await produto('Suco', BAR);
    p.batata = await produto('Batata', FRIT);
  });

  afterEach(() => {
    eventos.length = 0;
  });

  afterAll(async () => {
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of ['impressao_job', 'pedido_alteracao', 'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item_complemento',
      'comanda_item', 'comanda', 'produto_destino_producao', 'produto', 'kds_cor_config', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ── KDS-R6-03 ──
  it('KDS-R6-03: retirada (cancelado 16h00, vivo 16h01) vira entrega — a batata noutra estação nasce "delivery" e o despacho diz "delivery"', async () => {
    const v = await vender([p.suco, p.burger], 'balcao');
    await cancelarOAntigo(cartao(v, BAR), cartao(v, CHAPA));
    const ida = await trocar(v.cmd, 'entrega');
    expect(ida.cartoes).toEqual([cartao(v, CHAPA)]); // o vivo passou a delivery; o cancelado guarda o histórico
    expect((await q(`select origem from producao_pedido where id = $1`, [cartao(v, BAR)]))[0].origem).toBe('balcao');
    await alterar(v.cmd, p.batata); // a batata precisa de um cartão novo na Fritadeira
    expect(await origemDoNovo(v.cmd, FRIT)).toBe('delivery'); // antes: 'balcao' (o cabeçalho do cancelado)
    expect((await noDespacho(v.cmd)).origem).toBe('delivery'); // antes: 'balcao' — "Pronto: chame a senha no balcão"
    // o canal do despacho pela mesma regra: a entrega não aparece no despacho do balcão
    expect(await noDespacho(v.cmd, 'delivery')).toBeTruthy();
    expect(await noDespacho(v.cmd, 'balcao')).toBeUndefined();
  });

  it('KDS-R6-03: a volta — entrega (cancelado 16h00, vivo 16h01) vira retirada: o cartão novo e o despacho são do balcão', async () => {
    const v = await vender([p.suco, p.burger], 'delivery');
    await cancelarOAntigo(cartao(v, BAR), cartao(v, CHAPA));
    await trocar(v.cmd, 'retirada');
    await alterar(v.cmd, p.batata);
    expect(await origemDoNovo(v.cmd, FRIT)).toBe('balcao'); // antes: 'delivery'
    expect((await noDespacho(v.cmd)).origem).toBe('balcao');
    expect(await noDespacho(v.cmd, 'balcao')).toBeTruthy();
    expect(await noDespacho(v.cmd, 'delivery')).toBeUndefined();
  });

  it('KDS-R6-03: controle — o vivo é o mais antigo (nada cancelado antes): o adicional e o despacho seguem a troca, como antes', async () => {
    const v = await vender([p.burger], 'balcao');
    await trocar(v.cmd, 'entrega');
    await alterar(v.cmd, p.batata);
    expect(await origemDoNovo(v.cmd, FRIT)).toBe('delivery');
    expect((await noDespacho(v.cmd)).origem).toBe('delivery');
  });

  it('KDS-R6-03: sem cartão em andamento (todos cancelados), o cartão novo pega a origem pelo tipo do pedido de agora', async () => {
    const v = await vender([p.burger], 'balcao');
    await q(`update producao_pedido set status = 'cancelado', cancelado_em = now() where comanda_id = $1`, [v.cmd]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, comanda_id) values ($1,$2,'cardapio','entrega','confirmado',10,$3)`,
      [T, U, v.cmd],
    );
    await alterar(v.cmd, p.batata);
    expect(await origemDoNovo(v.cmd, FRIT)).toBe('delivery');
  });

  // ── KDS-R6-04 ──
  it('KDS-R6-04: entrega aplicada às 19h17 (criada 19h22 pela nuvem) e retirada às 19h18 — a faixa é a da retirada, com e sem o Visto da anterior', async () => {
    const v = await vender([p.burger], 'balcao');
    const id = cartao(v, CHAPA);
    const t = (min: number) => new Date(Date.now() - 20 * 60_000 + min * 60_000); // "19h00" + min, dentro da janela
    const [h17, h18, h22] = [t(17), t(18), t(22)];
    // o cartão como a 2ª troca o deixou: retirada (balcão), alterado na revisão dela (19h18)
    await q(`update producao_pedido set origem = 'balcao', obs = 'ALTERADO', alterado_em = $2 where id = $1`, [id, h18]);
    const pedido = randomUUID();
    const troca = (para: string, em: Date | null, criada: Date, idTroca = randomUUID()) =>
      q(
        `insert into pedido_alteracao (id, tenant_id, unidade_id, pedido_id, comanda_id, situacao, mudanca, created_at)
         values ($1,$2,$3,$4,$5,'aplicada',$6::jsonb,$7)`,
        [idTroca, T, U, pedido, v.cmd, JSON.stringify({ tipo: { de: para === 'entrega' ? 'retirada' : 'entrega', para, ...(em ? { em: em.toISOString() } : {}) } }), criada],
      );
    await troca('entrega', h17, h22); // a "pedida" pela nuvem: criada 19h22, aplicada na loja 19h17
    await troca('retirada', h18, h18); // aplicada aqui às 19h18
    const fila = async () =>
      ((await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA, canal: 'todos' })) as any).pedidos.find((c: any) => c.id === id);
    let c = await fila();
    expect(c.tipoMudou).toEqual({ para: 'retirada', em: h18.toISOString() }); // antes: { para: 'entrega', em: 19h17 }
    expect(c.alteracaoNaoVista).toBe(true);
    expect(vistoCobreAlteracao(c, c.tipoMudou.em)).toBe(false); // sem Visto: a faixa diz "AGORA É RETIRADA"
    // com o Visto da revisão anterior (19h17): a faixa da retirada continua (antes ficava vazia)
    await q(`update producao_pedido set visto_em = $2, visto_evento = 'alteracao', visto_revisao = $3 where id = $1`, [id, h17, h17]);
    c = await fila();
    expect(c.tipoMudou.para).toBe('retirada');
    expect(c.alteracaoNaoVista).toBe(true);
    expect(vistoCobreAlteracao(c, c.tipoMudou.em)).toBe(false);
    // o Visto DESTA troca (19h18) cobre — a faixa sai
    await q(`update producao_pedido set visto_em = $2, visto_evento = 'alteracao', visto_revisao = $2 where id = $1`, [id, h18]);
    c = await fila();
    expect(vistoCobreAlteracao(c, c.tipoMudou.em)).toBe(true);
  });

  it('KDS-R6-04: controle (criação e aplicação na mesma ordem) e o legado sem revisão — a ordem é a mesma em toda leitura', async () => {
    const v = await vender([p.burger], 'balcao');
    const id = cartao(v, CHAPA);
    const t = (min: number) => new Date(Date.now() - 20 * 60_000 + min * 60_000);
    const pedido = randomUUID();
    const ins = (idTroca: string, para: string, em: Date | null, criada: Date) =>
      q(
        `insert into pedido_alteracao (id, tenant_id, unidade_id, pedido_id, comanda_id, situacao, mudanca, created_at)
         values ($1,$2,$3,$4,$5,'aplicada',$6::jsonb,$7)`,
        [idTroca, T, U, pedido, v.cmd, JSON.stringify({ tipo: { para, ...(em ? { em: em.toISOString() } : {}) } }), criada],
      );
    await ins(randomUUID(), 'entrega', t(17), t(17));
    await ins(randomUUID(), 'retirada', t(18), t(18));
    const fila = async () =>
      ((await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA, canal: 'todos' })) as any).pedidos.find((c: any) => c.id === id);
    expect((await fila()).tipoMudou.para).toBe('retirada');
    // o legado (sem a revisão): vale a criação; no empate da criação, o id — sempre a mesma
    const v2 = await vender([p.burger], 'balcao');
    const id2 = cartao(v2, CHAPA);
    const [a, b] = [randomUUID(), randomUUID()]; // a = entrega, b = retirada, com a MESMA criação
    const mesma = t(10);
    await q(
      `insert into pedido_alteracao (id, tenant_id, unidade_id, pedido_id, comanda_id, situacao, mudanca, created_at)
       values ($1,$3,$4,$5,$6,'aplicada','{"tipo":{"para":"entrega"}}'::jsonb,$7), ($2,$3,$4,$5,$6,'aplicada','{"tipo":{"para":"retirada"}}'::jsonb,$7)`,
      [a, b, T, U, randomUUID(), v2.cmd, mesma],
    );
    const leituras = new Set<string>();
    for (let i = 0; i < 3; i++)
      leituras.add(((await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA, canal: 'todos' })) as any).pedidos.find((c: any) => c.id === id2).tipoMudou.para);
    expect([...leituras]).toEqual([a > b ? 'entrega' : 'retirada']); // o maior id, em toda leitura
  });

  // ── KDS-R6-02 ──
  it('KDS-R6-02: o gerente tira a única linha da comanda aberta e cai antes do KDS — nada fica pela metade; repetir tira da venda e da cozinha', async () => {
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'aberta',801,'B') returning id`, [T, U]))[0].id as string;
    const item = (await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1,$2,'Burger',1,20) returning id`, [T, cmd]))[0]
      .id as string;
    await db.transaction((tx: any) =>
      svc.criarPedidos(tx, { tenantId: T, unidadeId: U, comandaId: cmd, origem: 'comanda', senha: 801, senhaPrefixo: 'B', setorId: null }, [
        { produto: p.burger, descricao: 'Burger', quantidade: 1, comandaItemId: item, opcaoIds: [] } as any,
      ]),
    );
    const [card] = await q(`select id from producao_pedido where comanda_id = $1`, [cmd]);
    await svc.avancar(T, ATOR.id, card.id, undefined, CHAPA, 'recebido'); // em preparo
    eventos.length = 0;
    const linhasNaVenda = async () => (await q(`select count(*)::int as n from comanda_item where comanda_id = $1`, [cmd]))[0].n;
    const vivasNaCozinha = async () =>
      (await q(`select count(*)::int as n from producao_pedido_item where pedido_id = $1 and status <> 'removido'`, [card.id]))[0].n;
    const situacao = async () => (await q(`select status from producao_pedido where id = $1`, [card.id]))[0].status;
    // a interrupção antes da atualização do KDS (a 1ª vez)
    const original = svc.removerItemComanda.bind(svc);
    (svc as any).removerItemComanda = async () => {
      (svc as any).removerItemComanda = original;
      throw new Error('queda antes do KDS (teste)');
    };
    try {
      await expect(vendas.removerItem(T, ATOR.id, 'gerente', item, 'cliente desistiu')).rejects.toThrow(/queda antes do KDS/);
    } finally {
      (svc as any).removerItemComanda = original;
    }
    // Antes: 0 linhas na venda, 1 viva na cozinha e o cartão em preparo — e a repetição dava 404.
    expect(await linhasNaVenda()).toBe(1);
    expect(await vivasNaCozinha()).toBe(1);
    expect(await situacao()).toBe('preparo');
    expect(eventos).toEqual([]); // nada avisado de uma gravação que não aconteceu
    // a repetição: tira da venda e da cozinha juntas; a comanda segue aberta
    await expect(vendas.removerItem(T, ATOR.id, 'gerente', item, 'cliente desistiu')).resolves.toEqual({ ok: true });
    expect(await linhasNaVenda()).toBe(0);
    expect(await vivasNaCozinha()).toBe(0);
    expect(await situacao()).toBe('cancelado');
    expect((await q(`select status from comanda where id = $1`, [cmd]))[0].status).toBe('aberta');
    expect(eventos.filter((e) => e.nome === 'producao.evento').map((e) => e.dados.tipo)).toEqual(['cancelado']); // depois do commit
    // controle: sobra item no cartão — o cartão fica, com o aviso de alterado
    const cmd2 = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'aberta',802,'B') returning id`, [T, U]))[0].id as string;
    const [i1, i2] = [
      (await q(`insert into comanda_item (tenant_id, comanda_id, descricao) values ($1,$2,'Burger') returning id`, [T, cmd2]))[0].id,
      (await q(`insert into comanda_item (tenant_id, comanda_id, descricao) values ($1,$2,'Burger 2') returning id`, [T, cmd2]))[0].id,
    ];
    await db.transaction((tx: any) =>
      svc.criarPedidos(tx, { tenantId: T, unidadeId: U, comandaId: cmd2, origem: 'comanda', senha: 802, senhaPrefixo: 'B', setorId: null }, [
        { produto: p.burger, descricao: 'Burger', quantidade: 1, comandaItemId: i1, opcaoIds: [] } as any,
        { produto: p.burger, descricao: 'Burger 2', quantidade: 1, comandaItemId: i2, opcaoIds: [] } as any,
      ]),
    );
    await vendas.removerItem(T, ATOR.id, 'gerente', i1, 'trocou');
    const [c2] = await q(`select status, obs from producao_pedido where comanda_id = $1`, [cmd2]);
    expect(c2).toEqual({ status: 'recebido', obs: 'ALTERADO' });
  });
});
