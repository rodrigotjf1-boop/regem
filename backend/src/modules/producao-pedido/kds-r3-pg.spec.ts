import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, RODADA 3 (relatório de 29/11/2026) — a produção:
//  • KDS-R3-01: o "Entregue" do despacho não confirma com o item novo que a alteração pôs no Bar depois da leitura;
//  • KDS-R2-03: o "Pronto" do despacho desligado entre a leitura e a gravação não deixa "pronto" o cartão que o desligar mandou
//    a outra estação (e o destino entra na gravação condicional);
//  • KDS-R3-03: dois gestores trocando juntos o destino do produto sem KDS — fica um destino só;
//  • KDS-R3-04: "Finalizar todos" diz o resultado de cada cartão (não conta etapas como pedidos);
//  • KDS-R1-04: a corrida entre o cartão gravado e o despacho da mesma comanda — a reconciliação fecha o cartão;
//  • KDS-R2-02: o KDS da rede numa empresa que voltou a ter uma loja só — a gaveta e Equipamentos tiram o "vai para" antigo;
//  • KDS-R2-09: a tela antiga da Rota (sem a leitura) só renomeia — não desfaz o "vai para" da outra aba.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-r3-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — rodada 3 da auditoria (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  let equip: EquipamentoService;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const COZ = randomUUID();
  const [CHAPA, DESP, BAR, MONT] = Array.from({ length: 4 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'execucao' };
  const empresas: string[] = [T];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const p: Record<string, any> = {};

  const kds = (id: string, nome: string, tenant = T, unidade: string | null = U, escopo: string | null = null) =>
    q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,$3,$4,$5,'kds',true,coalesce($6,'producao'))`, [
      id, tenant, unidade, nome, 'tok-' + id, escopo,
    ]);
  const produto = async (nome: string, kdsId: string | null) => {
    const id = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,$3,true,$4)`, [id, T, nome, COZ]);
    if (kdsId) await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, id, kdsId]);
    const [row] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
    return row;
  };
  let senhaSeq = 500;
  const vender = async (itens: any[]) => {
    const senha = ++senhaSeq;
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [T, U, senha]))[0].id;
    await db.transaction((tx: any) =>
      svc.criarPedidos(
        tx,
        { tenantId: T, unidadeId: U, comandaId: cmd, origem: 'delivery', senha, senhaPrefixo: 'D', setorId: null },
        itens.map((prod) => ({ produto: prod, descricao: prod.nome, quantidade: 1, opcaoIds: [] }) as any),
      ),
    );
    const cartoes = await q(`select id, destino_equipamento_id as destino, destino_tipo as tipo from producao_pedido where comanda_id = $1`, [cmd]);
    return { cmd, cartoes };
  };
  const cartao = (v: any, destino: string) => v.cartoes.find((c: any) => c.destino === destino).id as string;
  const ler = async (id: string) => (await q(`select destino_equipamento_id as destino, status from producao_pedido where id = $1`, [id]))[0];
  const daComanda = async (cmd: string) =>
    q(`select destino_equipamento_id as destino, status from producao_pedido where comanda_id = $1 and destino_tipo = 'kds' order by criado_em`, [cmd]);
  const terminar = async (id: string, kdsId: string) => {
    await svc.avancar(T, ATOR.id, id, 'entrega', kdsId);
    return svc.avancar(T, ATOR.id, id, 'entrega', kdsId);
  };
  /** As sessões presas atrás da conexão `c` do teste — direto ou atrás de quem está preso nela (V72: pelo pid dela). */
  const esperarPresos = async (c: any, quantos = 1) => {
    const pid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
    for (let i = 0; i < 400; i++) {
      const [{ n }] = await q(
        `with presos as (select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid)))
         select ((select count(*) from presos)
               + (select count(*) from pg_stat_activity a
                   where exists (select 1 from presos x where x.pid = any(pg_blocking_pids(a.pid)))))::int as n`,
        [pid],
      );
      if (n >= quantos) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('ninguém ficou preso atrás da conexão do teste');
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 12 });
    db = drizzle(pool, { schema });
    const auditoria = { registrar: async () => undefined } as any;
    svc = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    equip = new EquipamentoService(db, auditoria);
    await q(`insert into empresa (id, nome) values ($1,'kds r3')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [COZ, T, U]);
    await kds(CHAPA, 'Chapa');
    await kds(DESP, 'Despacho', T, U, 'despacho');
    await kds(BAR, 'Bar');
    await kds(MONT, 'Montagem');
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [CHAPA, DESP]);
    p.burger = await produto('Burger', CHAPA);
    p.suco = await produto('Suco de laranja', BAR);
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    for (const t of ['impressao_job', 'pedido_trava', 'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item', 'comanda',
      'produto_destino_producao', 'produto', 'kds_cor_config', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  // ── KDS-R3-01 ──
  const alterar = (tx: any, cmd: string) =>
    svc.aplicarAlteracaoNaCozinha(tx, {
      tenantId: T, unidadeId: U, comandaId: cmd, postos: [{ produto: p.suco, descricao: p.suco.nome, quantidade: 1 } as any], tirados: [], agora: new Date(),
    });

  it('KDS-R3-01: a alteração põe o suco no Bar DEPOIS da leitura do "Entregue" — nada é entregue, e diz o que falta', async () => {
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    await terminar(id, CHAPA); // no despacho
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto' });
    expect((await ler(id)).status).toBe('pronto');
    // a rotina real de alteração grava o cartão do suco entre a leitura do "Entregue" e a transação dele
    const original = (svc as any).situacaoDaVenda.bind(svc);
    (svc as any).situacaoDaVenda = async (...a: any[]) => {
      (svc as any).situacaoDaVenda = original;
      await db.transaction((tx: any) => alterar(tx, v.cmd));
      return original(...a);
    };
    try {
      await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'entregue' })).rejects.toThrow(/mudou enquanto você entregava\. Falta: Bar/);
    } finally {
      (svc as any).situacaoDaVenda = original;
    }
    expect((await daComanda(v.cmd)).map((c: any) => c.status)).toEqual(['pronto', 'recebido']); // antes: entregue + recebido
  });

  it('KDS-R3-01: a alteração ainda aberta quando o "Entregue" grava — ele espera a comanda e vê o suco (V72)', async () => {
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    await terminar(id, CHAPA);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto' });
    const c = await pool.connect();
    try {
      await c.query('begin');
      await alterar(drizzle(c as any, { schema }), v.cmd); // o cartão do suco gravado, sem confirmar
      const entregue = svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'entregue' }).then(
        () => 'entregou',
        (e: any) => e?.message,
      );
      await esperarPresos(c); // o "Entregue" preso atrás da alteração (a comanda travada)
      await c.query('commit');
      expect(await entregue).toMatch(/Falta: Bar/);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    expect((await daComanda(v.cmd)).map((x: any) => x.status)).toEqual(['pronto', 'recebido']);
    // controle: com o suco pronto no Bar, o "Entregue" entrega os dois
    const suco = (await q(`select id from producao_pedido where comanda_id = $1 and destino_equipamento_id = $2`, [v.cmd, BAR]))[0].id;
    await terminar(suco, BAR);
    expect(await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'entregue' })).toMatchObject({ ok: true, cartoes: 2 });
  });

  // ── KDS-R2-03 (variante da rodada 3) ──
  it('KDS-R2-03: o despacho DESLIGADO entre a leitura e a gravação não confirma "pronto" no cartão que foi a outra estação', async () => {
    const [CH2, D2] = [randomUUID(), randomUUID()];
    await kds(D2, 'Despacho 2', T, U, 'despacho');
    await kds(CH2, 'Chapa 2');
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [CH2, D2]);
    const burger2 = await produto('Burger 2', CH2);
    const v = await vender([burger2]);
    const id = cartao(v, CH2);
    await terminar(id, CH2); // no Despacho 2, "recebido"
    const original = (svc as any).exigirPedidoSemTrava.bind(svc);
    let primeira = true;
    (svc as any).exigirPedidoSemTrava = async (...a: any[]) => {
      if (primeira) {
        primeira = false;
        await equip.revogar(T, D2, null, 'presidente'); // o desligar real: o cartão vai à entrada da cozinha
      }
      return original(...a);
    };
    try {
      await expect(svc.acaoDespacho(T, ATOR as any, D2, { comandaId: v.cmd, acao: 'pronto' })).rejects.toThrow(/foi desligado agora/);
    } finally {
      (svc as any).exigirPedidoSemTrava = original;
    }
    expect(await ler(id)).toEqual({ destino: null, status: 'recebido' }); // antes: "pronto" fora do despacho
  });

  it('KDS-R2-03: o cartão que saiu do despacho entre a leitura e a gravação (outra estação) não fica "pronto" lá', async () => {
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    await terminar(id, CHAPA); // no Despacho, "recebido"
    const original = (svc as any).exigirPedidoSemTrava.bind(svc);
    let primeira = true;
    (svc as any).exigirPedidoSemTrava = async (...a: any[]) => {
      if (primeira) {
        primeira = false;
        await q(`update producao_pedido set destino_equipamento_id = $2 where id = $1`, [id, MONT]);
      }
      return original(...a);
    };
    try {
      await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto' })).rejects.toThrow(/mudou enquanto você despachava/);
    } finally {
      (svc as any).exigirPedidoSemTrava = original;
    }
    expect(await ler(id)).toEqual({ destino: MONT, status: 'recebido' });
  });

  // ── KDS-R3-03 ──
  it('KDS-R3-03: dois PRIMEIROS destinos ao mesmo tempo (só a Chapa × só a Montagem) — fica um, e a venda vai a uma estação', async () => {
    const semKds = await produto('Batata sem KDS', null);
    const c = await pool.connect();
    try {
      await c.query('begin');
      // As inclusões esperam aqui (a chave estrangeira dos KDS): as duas trocas ficam no meio ao mesmo tempo.
      await c.query(`select 1 from equipamento where id = any($1::uuid[]) for update`, [[CHAPA, MONT]]);
      const um = svc.setDestinosProduto(T, semKds.id, [CHAPA]);
      const dois = svc.setDestinosProduto(T, semKds.id, [MONT]);
      await esperarPresos(c, 2);
      await c.query('commit');
      await Promise.all([um, dois]);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    const destinos = await q(`select equipamento_id from produto_destino_producao where produto_id = $1`, [semKds.id]);
    expect(destinos).toHaveLength(1); // antes: a Chapa E a Montagem
    const v = await vender([semKds]);
    expect(v.cartoes.filter((x: any) => x.tipo === 'kds')).toHaveLength(1);
  });

  // ── KDS-R3-04 ──
  it('KDS-R3-04: "Finalizar todos" — um cartão que passou por 3 etapas é UM finalizado; o que a trava segurou fica, com o motivo', async () => {
    const card = async (status = 'recebido', cmd: string | null = null) =>
      (await q(`insert into producao_pedido (tenant_id, unidade_id, senha, senha_prefixo, status, origem, numero, comanda_id) values ($1,$2,$3,'B',$4,'balcao',$3,$5) returning id`, [
        T, U, ++senhaSeq, status, cmd,
      ]))[0].id as string;
    // sem trava: recebido → preparo → pronto → entregue (3 etapas, 1 cartão)
    const um = await card();
    const r1: any = await svc.limparFila(T, ATOR.id, { unidadeId: U, ids: [um] });
    expect(r1).toMatchObject({ avancados: 3, cartoes: 1, concluidos: 1, parados: 0, encaminhados: 0 });
    // com a trava do cliente: anda até "em preparo" e PARA — a resposta diz que ficou, e por quê
    const comTrava = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any, undefined, undefined, new PedidoTravaService(db));
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'B') returning id`, [T, U, ++senhaSeq]))[0].id;
    const pe = (await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
       values ($1,$2,'anotaai',$3,'1','Cliente de teste','entrega','confirmado','[]'::jsonb,20,$4) returning id`,
      [T, U, randomUUID(), cmd],
    ))[0].id;
    await q(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,'uma batata', now() + interval '10 minutes')`, [
      randomUUID(), T, U, pe,
    ]);
    const dois = await card('recebido', cmd);
    const r2: any = await comTrava.limparFila(T, ATOR.id, { unidadeId: U, ids: [dois] });
    expect(r2).toMatchObject({ avancados: 1, cartoes: 1, concluidos: 0, parados: 1 });
    expect(r2.resultados).toEqual([{ id: dois, situacao: 'parado', motivo: expect.stringMatching(/cliente está alterando/) }]);
    expect((await ler(dois)).status).toBe('preparo');
  });

  // ── KDS-R1-04 ──
  it('KDS-R1-04: a corrida do cartão com o despacho da mesma comanda (nas duas ordens) — a reconciliação fecha o cartão; o totem fica', async () => {
    const comanda = async () => (await q(`insert into comanda (tenant_id, unidade_id, status, senha_prefixo) values ($1,$2,'fechada','D') returning id`, [T, U]))[0].id as string;
    const pedidoSql = `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
                       values ($1,$2,$3,$4,'1','Cliente de teste','entrega',$5,'[]'::jsonb,20,$6) returning id`;
    const cartaoSql = `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, origem, status) values ($1,$2,$3,'kds','delivery',$4) returning id`;
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    const ids: string[] = [];
    try {
      for (const ordem of ['cartão primeiro', 'despacho primeiro']) {
        const cmd = await comanda();
        await c1.query('begin');
        await c2.query('begin');
        if (ordem === 'cartão primeiro') {
          ids.push((await c1.query(cartaoSql, [T, U, cmd, 'preparo'])).rows[0].id);
          await c2.query(pedidoSql, [T, U, 'anotaai', randomUUID(), 'despachado', cmd]);
        } else {
          await c2.query(pedidoSql, [T, U, 'anotaai', randomUUID(), 'despachado', cmd]);
          ids.push((await c1.query(cartaoSql, [T, U, cmd, 'preparo'])).rows[0].id);
        }
        await c2.query('commit'); // o despacho confirma primeiro
        await c1.query('commit'); // depois o cartão
        await q(`update pedido_externo set status = 'despachado' where comanda_id = $1`, [cmd]); // o despacho repetido
      }
    } finally {
      await c1.query('rollback').catch(() => undefined);
      await c2.query('rollback').catch(() => undefined);
      c1.release();
      c2.release();
    }
    // o estado do relatório: o pedido saiu e os cartões seguem em preparo (o gatilho não vê a gravação da outra)
    expect((await Promise.all(ids.map(ler))).map((x) => x.status)).toEqual(['preparo', 'preparo']);
    // o totem (pelos dois nomes) fica de fora, como nos gatilhos (V56)
    const cmdTotem = await comanda();
    const totem = (await q(cartaoSql, [T, U, cmdTotem, 'pronto']))[0].id;
    await q(pedidoSql, [T, U, 'gogem', randomUUID(), 'concluido', cmdTotem]);
    expect((await ler(totem)).status).toBe('pronto');
    expect(await (svc as any).fecharCartoesDePedidoQueSaiu([T])).toBe(2);
    expect((await Promise.all(ids.map(ler))).map((x) => x.status)).toEqual(['entregue', 'entregue']);
    expect((await ler(totem)).status).toBe('pronto');
    expect(await (svc as any).fecharCartoesDePedidoQueSaiu([T])).toBe(0); // nada mais a fechar
  });

  // ── KDS-R2-02 ──
  it('KDS-R2-02: a filial B desativada; A troca o destino do KDS da rede na gaveta — a rota e o avanço de A seguem o NOVO', async () => {
    const T2 = randomUUID();
    empresas.push(T2);
    const [A, B, REDE, DA, DA2, DB] = Array.from({ length: 6 }, () => randomUUID());
    await q(`insert into empresa (id, nome) values ($1,'kds r3 rede')`, [T2]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Filial A'), ($2,$3,'Filial B')`, [A, B, T2]);
    await kds(REDE, 'Chapa da rede', T2, null);
    await kds(DA, 'Despacho A', T2, A, 'despacho');
    await kds(DA2, 'Montagem A', T2, A);
    await kds(DB, 'Despacho B', T2, B, 'despacho');
    // com as duas lojas: a rede leva A ao despacho de A e B ao de B
    await svc.setFluxoDoKds(T2, REDE, { proximoKdsId: DA }, ATOR as any, A);
    await svc.setFluxoDoKds(T2, REDE, { proximoKdsId: DB }, ATOR as any, B);
    const prox = (loja: string) => (svc as any).proximoDaEstacao(T2, REDE, loja);
    expect([await prox(A), await prox(B)]).toEqual([DA, DB]);
    // B desativada; A escolhe outra estação dela na gaveta e salva
    await q(`update unidade set deleted_at = now() where id = $1`, [B]);
    expect(await svc.setFluxoDoKds(T2, REDE, { proximoKdsId: DA2 }, ATOR as any, A)).toMatchObject({ proximoKdsId: DA2, mudou: true });
    expect(await prox(A)).toBe(DA2); // antes: o destino antigo gravado por filial (DA) continuava valendo
    expect((await svc.rotaDaCozinha(T2, A)).kds.find((k: any) => k.id === REDE)?.proximoKdsId).toBe(DA2);
    // a mesma coisa por Configurações › Equipamentos (o cadastro do KDS da rede)
    await q(`update kds_cor_config set rota = jsonb_build_object($2::text, jsonb_build_object($3::text, $4::text)) where tenant_id = $1 and unidade_id is null`, [
      T2, `vai:${A}`, REDE, DA,
    ]);
    expect(await prox(A)).toBe(DA);
    await equip.setProximoKds(T2, REDE, DA2);
    expect(await prox(A)).toBe(DA2);
    // e escolher na gaveta o MESMO cadastro com um "vai para" antigo diferente também conta como mudança
    await q(`update kds_cor_config set rota = jsonb_build_object($2::text, jsonb_build_object($3::text, $4::text)) where tenant_id = $1 and unidade_id is null`, [
      T2, `vai:${A}`, REDE, DA,
    ]);
    expect(await svc.setFluxoDoKds(T2, REDE, { proximoKdsId: DA2 }, ATOR as any, A)).toMatchObject({ mudou: true });
    expect(await prox(A)).toBe(DA2);
  });

  // ── KDS-R2-09 ──
  it('KDS-R2-09: a tela antiga (sem a leitura) não desfaz o "vai para" da outra aba; só renomear passa', async () => {
    const T9 = randomUUID();
    empresas.push(T9);
    const [L9, CH9, MO9, DE9] = Array.from({ length: 4 }, () => randomUUID());
    await q(`insert into empresa (id, nome) values ($1,'kds r3 rota')`, [T9]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [L9, T9]);
    await kds(CH9, 'Chapa', T9, L9);
    await kds(MO9, 'Montagem', T9, L9);
    await kds(DE9, 'Despacho', T9, L9, 'despacho');
    const etapas = [{ nome: 'Chapa', kds: [CH9] }, { nome: 'Montagem', kds: [MO9] }, { nome: 'Saída', kds: [DE9] }];
    // a primeira configuração (nada guardado ainda) segue valendo sem a leitura
    await svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas, vai: { [CH9]: MO9, [MO9]: DE9 } });
    const proximo = async (id: string) => (await q(`select proximo_kds_id from equipamento where id = $1`, [id]))[0].proximo_kds_id;
    // a 1ª aba (tela de hoje, com a leitura) muda a Chapa: direto para a Saída
    const lida = await svc.rotaDaCozinha(T9, L9);
    const base = { etapas: lida.etapas, vai: Object.fromEntries(lida.kds.map((k: any) => [k.id, k.proximoKdsId ?? null])) };
    await svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: lida.etapas, vai: { [CH9]: DE9, [MO9]: DE9 }, base });
    expect(await proximo(CH9)).toBe(DE9);
    // a 2ª aba (tela ANTIGA, sem a leitura) só renomeia — mas manda o "vai para" velho: recusa, nada muda
    const renomeada = [{ ...etapas[0], nome: 'Fogo' }, ...etapas.slice(1)];
    await expect(svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: renomeada, vai: { [CH9]: MO9, [MO9]: DE9 } })).rejects.toMatchObject({ status: 409 });
    expect(await proximo(CH9)).toBe(DE9); // antes: voltava à Montagem
    // a tela antiga que só renomeia, com o "vai para" de agora: na rodada 3 passava; na rodada 4 (KDS-R2-09, duas abas antigas
    // renomeando etapas diferentes — a 2ª apagava o nome da 1ª) a rota JÁ guardada não aceita a tela sem a leitura: 409
    await expect(svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: renomeada, vai: { [CH9]: DE9, [MO9]: DE9 } })).rejects.toMatchObject({
      status: 409,
    });
    expect((await svc.rotaDaCozinha(T9, L9)).etapas[0].nome).toBe('Chapa');
    expect(await proximo(CH9)).toBe(DE9);
    // e a tela antiga que muda a ordem: pede a tela atualizada
    await expect(
      svc.salvarRotaDaCozinha(T9, ATOR as any, L9, { etapas: [{ nome: '', kds: [CH9, MO9] }, { nome: '', kds: [DE9] }], vai: { [CH9]: DE9, [MO9]: DE9 } }),
    ).rejects.toThrow(/recarregue a página/);
  });
});
