import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { EVENTO_TRAVA_DO_PEDIDO, PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { DeliveryService } from '../delivery/delivery.service';
import { querPagarNoPix } from '../../common/pagamento-pelo-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, rodada 2 (29/11/2026) — a fila, o avanço e o despacho (o relatório da rodada 1 não tinha chegado: os
// itens R1 vieram no reteste da R2):
//  • KDS-R1-01: o cartão do balcão (sem setor nem destino, modo comum) aparece na Chapa que tem setor;
//  • KDS-R1-02: o "Visto" confirma só o evento que a tela viu e o primeiro autor fica;
//  • KDS-R1-05: desligar um KDS leva os cartões em andamento ao próximo da corrente;
//  • KDS-R1-06/07: a conferência do despacho leva o pedido inteiro (o pronto de outra estação e o item só de papel);
//  • KDS-R1-08: o primeiro item de cozinha de uma retirada manual nasce com a origem e a senha da venda;
//  • KDS-R1-19: o toque atrasado da estação anterior não mexe no cartão que já passou para a próxima;
//  • KDS-R2-03: o despacho não confirma "pronto" com um cartão novo da comanda que entrou depois da leitura;
//  • KDS-R2-05: o "Pronto" não passa por uma trava do cliente criada entre a conferência e a gravação.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-r2-fila-despacho-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

descrever('KDS — fila, avanço e despacho (auditoria rodada 2, Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  let equip: EquipamentoService;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID(); // modo estações
  const T2 = randomUUID(); // modo comum (sem estações)
  const U = randomUUID();
  const U2 = randomUUID();
  const COZ = randomUUID();
  const COZ2 = randomUUID();
  const [CHAPA, DESP, BAR, FORNO, FINAL, IMP, K2] = Array.from({ length: 7 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'execucao' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const p: Record<string, any> = {};

  const produto = async (tenant: string, nome: string, kds: string | null, setor: string) => {
    const id = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,$3,true,$4)`, [id, tenant, nome, setor]);
    if (kds) await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [tenant, id, kds]);
    const [row] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
    return row;
  };
  let senhaSeq = 300;
  const vender = async (itens: any[], o: { tenant?: string; unidade?: string; origem?: string; setorId?: string | null } = {}) => {
    const tenant = o.tenant ?? T;
    const unidade = o.unidade ?? U;
    const senha = ++senhaSeq;
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [tenant, unidade, senha]))[0].id;
    await db.transaction((tx: any) =>
      svc.criarPedidos(
        tx,
        { tenantId: tenant, unidadeId: unidade, comandaId: cmd, origem: o.origem ?? 'delivery', senha, senhaPrefixo: 'D', setorId: o.setorId ?? null },
        itens.map((prod) => ({ produto: prod, descricao: prod.nome, quantidade: 1, opcaoIds: [] }) as any),
      ),
    );
    const cartoes = await q(`select id, destino_equipamento_id as destino, destino_tipo as tipo from producao_pedido where comanda_id = $1`, [cmd]);
    return { cmd, cartoes };
  };
  const cartao = (v: any, destino: string) => v.cartoes.find((c: any) => c.destino === destino).id as string;
  const ler = async (id: string) =>
    (await q(`select destino_equipamento_id as destino, status, origem, senha, senha_prefixo, visto_por from producao_pedido where id = $1`, [id]))[0];
  const naFila = async (kds: string, cmd: string, tenant = T, unidade = U) =>
    ((await svc.filaKds(tenant, { unidadeId: unidade, equipamentoId: kds })) as any).pedidos.filter((c: any) => c.comandaId === cmd).map((c: any) => c.id);
  const terminar = async (id: string, kds: string) => {
    await svc.avancar(T, ATOR.id, id, 'entrega', kds);
    return svc.avancar(T, ATOR.id, id, 'entrega', kds);
  };
  /** Espera uma sessão ficar presa ATRÁS da conexão `c` do teste (V72: pelo `pg_backend_pid()` dela — no CI o banco é dividido). */
  const esperarPresoAtras = async (c: any) => {
    const pid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
    for (let i = 0; i < 400; i++) {
      const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
      if (n > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('ninguém ficou preso atrás da conexão do teste');
  };
  const pedidoDoCanal = async (cmd: string, status = 'confirmado') =>
    (await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
       values ($1,$2,'manual',$3,'1','Cliente de teste','entrega',$4,'[]'::jsonb,20,$5) returning id`,
      [T, U, randomUUID(), status, cmd],
    ))[0].id as string;
  const statusDoPedido = async (id: string) => (await q(`select status from pedido_externo where id = $1`, [id]))[0].status;

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // as vias são gravadas aqui (caminho do servidor local)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    const auditoria = { registrar: async () => undefined } as any;
    svc = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    equip = new EquipamentoService(db, auditoria);
    await q(`insert into empresa (id, nome) values ($1,'kds r2 estações'), ($2,'kds r2 comum')`, [T, T2]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja'), ($3,$4,'Loja comum')`, [U, T, U2, T2]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha'), ($4,$5,$6,'Cozinha 2')`, [COZ, T, U, COZ2, T2, U2]);
    const kds = (id: string, nome: string, tenant = T, unidade = U, setor: string | null = null) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, setor_id) values ($1,$2,$3,$4,$5,'kds',true,$6)`, [
        id, tenant, unidade, nome, 'tok-' + id, setor,
      ]);
    await kds(CHAPA, 'Chapa');
    await kds(DESP, 'Despacho');
    await kds(BAR, 'Bar');
    await kds(FORNO, 'Forno');
    await kds(FINAL, 'Finalização');
    await kds(K2, 'Chapa com setor', T2, U2, COZ2);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, conexao, host, faz_producao, padrao, ativo)
             values ($1,$2,$3,'Expedição','tok-imp-r2','impressora','rede','10.0.0.19',false,false,true)`, [IMP, T, U]);
    // Chapa → Despacho; Forno → Finalização; o Bar termina ali. O despacho imprime o pedido inteiro ao ficar pronto.
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [CHAPA, DESP]);
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [FORNO, FINAL]);
    await q(`update equipamento set escopo = 'despacho', imprime_ao_avancar = true, imprime_no_status = 'pronto', impressora_destino_id = $2 where id = $1`, [
      DESP, IMP,
    ]);
    p.burger = await produto(T, 'Burger', CHAPA, COZ);
    p.suco = await produto(T, 'Suco de laranja', BAR, COZ);
    p.pizza = await produto(T, 'Pizza', FORNO, COZ);
    p.sobremesa = await produto(T, 'Petit gateau', null, COZ); // nenhum KDS marcou: só a via em papel
    p.comum = await produto(T2, 'X-salada', null, COZ2);
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    for (const t of ['impressao_job', 'pedido_trava', 'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item', 'comanda', 'produto_destino_producao', 'produto', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await pool.end();
  });

  it('KDS-R1-01: o cartão do balcão sem setor nem destino (modo comum) aparece na Chapa que tem setor', async () => {
    const v = await vender([p.comum], { tenant: T2, unidade: U2, origem: 'balcao', setorId: null });
    expect(v.cartoes).toHaveLength(1);
    expect(await naFila(K2, v.cmd, T2, U2)).toEqual([v.cartoes[0].id]);
  });

  it('KDS-R1-19: o "Iniciar" atrasado da Chapa não põe em preparo o cartão que já passou ao despacho', async () => {
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    // Entre a leitura do toque e a gravação, a Chapa terminou o cartão por outra tela: ele passou ao despacho, "recebido".
    const original = (svc as any).situacaoDaVenda.bind(svc);
    (svc as any).situacaoDaVenda = async (...a: any[]) => {
      (svc as any).situacaoDaVenda = original;
      await q(`update producao_pedido set destino_equipamento_id = $2, status = 'recebido' where id = $1`, [id, DESP]);
      return original(...a);
    };
    await expect(svc.avancar(T, ATOR.id, id, 'entrega', CHAPA, 'recebido')).rejects.toThrow(/mudou de etapa/);
    expect(await ler(id)).toMatchObject({ destino: DESP, status: 'recebido' });
  });

  it('KDS-R1-02: o "Visto" vale só para o que a tela viu e o primeiro autor fica', async () => {
    // Cancelado DEPOIS de uma alteração: o "Visto" da alteração (que chegou atrasado) não tira o cancelado da fila.
    const a = await vender([p.burger]);
    const ca = cartao(a, CHAPA);
    const alteradoEm = new Date(Date.now() - 5 * 60_000);
    await q(`update producao_pedido set alterado_em = $2, status = 'cancelado', cancelado_em = now() where id = $1`, [ca, alteradoEm]);
    await expect((svc as any).marcarVisto(T, ca, { nome: 'Ana' }, alteradoEm.toISOString())).rejects.toThrow(/mudou/);
    expect(await naFila(CHAPA, a.cmd)).toEqual([ca]);
    // O "Visto" do cancelamento: o primeiro fica com o autor; o segundo toque responde o gravado.
    expect(await (svc as any).marcarVisto(T, ca, { nome: 'Ana' }, 'cancelado')).toMatchObject({ ok: true, vistoPor: 'Ana' });
    expect(await (svc as any).marcarVisto(T, ca, { nome: 'Bia' }, 'cancelado')).toMatchObject({ ok: true, vistoPor: 'Ana' });
    expect((await ler(ca)).visto_por).toBe('Ana');
    expect(await naFila(CHAPA, a.cmd)).toEqual([]);

    // Uma alteração mais nova que a vista pela tela continua pedindo "Visto".
    const b = await vender([p.burger]);
    const cb = cartao(b, CHAPA);
    const viu = new Date(Date.now() - 2 * 60_000);
    await q(`update producao_pedido set alterado_em = now() where id = $1`, [cb]);
    await expect((svc as any).marcarVisto(T, cb, { nome: 'Ana' }, viu.toISOString())).rejects.toThrow(/mudou/);
    const naTela = ((await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA })) as any).pedidos.find((c: any) => c.id === cb);
    expect(naTela.alteracaoNaoVista).toBe(true);
  });

  it('KDS-R1-06/07: a conferência do despacho leva o suco pronto no Bar e a sobremesa só de papel', async () => {
    const v = await vender([p.burger, p.suco, p.sobremesa]);
    expect(v.cartoes.some((c: any) => c.tipo === 'impressora')).toBe(true);
    await terminar(cartao(v, BAR), BAR); // o Bar termina ali: o suco fica pronto no Bar
    await terminar(cartao(v, CHAPA), CHAPA); // o burger passa ao despacho
    const noDespacho = ((await svc.filaDespacho(T, DESP, { unidadeId: U })) as any).pedidos.find((x: any) => x.comandaId === v.cmd);
    expect(noDespacho.itens.map((i: any) => i.descricao).sort()).toEqual(['Burger', 'Petit gateau', 'Suco de laranja']);
    const marca = (await q(`select now() as t`))[0].t;
    expect(await svc.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'pronto' })).toMatchObject({ ok: true });
    const jobs = await q(`select conteudo from impressao_job where tenant_id = $1 and equipamento_id = $2 and criado_em >= $3`, [T, IMP, marca]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].conteudo).toMatch(/Burger/i);
    expect(jobs[0].conteudo).toMatch(/Suco de laranja/i);
    expect(jobs[0].conteudo).toMatch(/Petit gateau/i);
  });

  it('KDS-R2-03: o despacho não confirma "pronto" com um cartão novo da comanda que entrou depois da leitura', async () => {
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    await terminar(id, CHAPA); // no despacho, esperando
    // A alteração confirmada põe a batata na Chapa ENTRE a leitura do despacho e a transação dele.
    const original = (svc as any).exigirPedidoSemTrava.bind(svc);
    let primeira = true;
    (svc as any).exigirPedidoSemTrava = async (...a: any[]) => {
      if (primeira) {
        primeira = false;
        await q(
          `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo)
           values ($1,$2,$3,$4,'kds','delivery','recebido',1,'D')`,
          [T, U, v.cmd, CHAPA],
        );
      }
      return original(...a);
    };
    try {
      await expect(svc.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'pronto' })).rejects.toThrow(/Falta: Chapa/);
    } finally {
      (svc as any).exigirPedidoSemTrava = original;
    }
    expect((await ler(id)).status).toBe('recebido'); // nada ficou pronto
  });

  it('KDS-R2-05: a trava do cliente criada no meio do "Pronto" segura o cartão', async () => {
    const comTrava = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any, undefined, undefined, new PedidoTravaService(db));
    const v = await vender([p.pizza]);
    const id = cartao(v, FORNO);
    await q(`update producao_pedido set destino_equipamento_id = $2, status = 'preparo' where id = $1`, [id, FINAL]); // na última estação
    const pe = (await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
       values ($1,$2,'anotaai',$3,'1','Cliente de teste','entrega','confirmado','[]'::jsonb,20,$4) returning id`,
      [T, U, randomUUID(), v.cmd],
    ))[0].id;
    // A conferência do cliente está sendo gravada (o pedido travado para gravar, como o `travar` faz) quando a cozinha toca.
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select 1 from pedido_externo where id = $1 for update`, [pe]);
      await c.query(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,'uma batata', now() + interval '10 minutes')`, [
        randomUUID(), T, U, pe,
      ]);
      const toque = comTrava.avancar(T, ATOR.id, id, 'entrega', FINAL, 'preparo');
      const resultado = toque.then(
        () => 'avancou',
        (e: any) => e?.response?.code ?? e?.message,
      );
      // O toque PRESO atrás desta conexão (V72), não um tempo fixo: com 400 ms o caso passava também no código antigo
      // quando o toque demorava mais que isso para chegar ao banco.
      await esperarPresoAtras(c);
      await c.query('commit');
      expect(await resultado).toBe('PEDIDO_EM_ALTERACAO');
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    expect((await ler(id)).status).toBe('preparo');
  });

  // TR-9 (pedido do dono, 31/12/2026): o cliente pagando no Pix segura só a SAÍDA — a comida é a mesma, e o "Pronto" segue.
  describe('TR-9: o cliente pagando no Pix', () => {
    // Os pedidos daqui não ficam para as varreduras dos testes seguintes (elas olham a empresa inteira).
    afterAll(() => q(`update pedido_externo set status = 'concluido' where tenant_id = $1`, [T]).then(() => undefined));
    const comTrava = () => new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any, undefined, undefined, new PedidoTravaService(db));
    const travarCom = async (pedido: string, quer: string) => {
      const id = randomUUID();
      await q(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,$5, now() + interval '10 minutes')`, [id, T, U, pedido, quer]);
      return id;
    };
    const semTrava = (id: string) => q(`update pedido_trava set situacao = 'confirmada' where id = $1`, [id]);
    const recusado = { response: { code: 'PEDIDO_EM_ALTERACAO', message: expect.stringContaining('O cliente está pagando este pedido no Pix agora') } };

    it('entrega: a estação dá o "Pronto"; o despacho não sai até a trava acabar', async () => {
      const s = comTrava();
      const v = await vender([p.burger]);
      const trava = await travarCom(await pedidoDoCanal(v.cmd), querPagarNoPix(30.5));
      const id = cartao(v, CHAPA);
      await s.avancar(T, ATOR.id, id, 'entrega', CHAPA);
      await s.avancar(T, ATOR.id, id, 'entrega', CHAPA); // pronto na Chapa: passou ao despacho
      expect((await ler(id)).destino).toBe(DESP);
      await expect(s.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'pronto' })).rejects.toMatchObject(recusado);
      expect((await ler(id)).status).toBe('recebido'); // nada saiu
      await semTrava(trava);
      expect(await s.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'pronto' })).toMatchObject({ ok: true });
    });

    it('a última estação também dá o "Pronto" com o pagamento; com a mudança do item, não (como sempre)', async () => {
      const s = comTrava();
      const naUltima = async (quer: string) => {
        const v = await vender([p.pizza]);
        const id = cartao(v, FORNO);
        await q(`update producao_pedido set destino_equipamento_id = $2, status = 'preparo' where id = $1`, [id, FINAL]);
        await travarCom(await pedidoDoCanal(v.cmd), quer);
        return id;
      };
      const pagando = await naUltima(querPagarNoPix(20));
      await s.avancar(T, ATOR.id, pagando, 'entrega', FINAL, 'preparo');
      expect((await ler(pagando)).status).toBe('pronto');
      const mudando = await naUltima('➕ 1 Batata');
      await expect(s.avancar(T, ATOR.id, mudando, 'entrega', FINAL, 'preparo')).rejects.toMatchObject({ response: { code: 'PEDIDO_EM_ALTERACAO' } });
      expect((await ler(mudando)).status).toBe('preparo');
    });

    it('retirada: chama a senha, mas não entrega ao cliente; o pedido que já saiu não espera mais ninguém', async () => {
      const s = comTrava();
      const v = await vender([p.burger]);
      const pedido = await pedidoDoCanal(v.cmd);
      await q(`update pedido_externo set tipo = 'retirada' where id = $1`, [pedido]);
      await travarCom(pedido, querPagarNoPix(20));
      const id = cartao(v, CHAPA);
      await terminar(id, CHAPA);
      expect(await s.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'pronto' })).toMatchObject({ ok: true });
      await expect(s.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'entregue' })).rejects.toMatchObject(recusado);
      expect((await ler(id)).status).toBe('pronto');
      // Saiu por outra tela (o Painel, com a trava liberada na nuvem e ainda não aqui): o cartão fecha.
      await q(`update pedido_externo set status = 'despachado' where id = $1`, [pedido]);
      const depois = await ler(id);
      if (depois.status === 'pronto') expect(await s.acaoDespacho(T, ATOR, DESP, { comandaId: v.cmd, acao: 'entregue' })).toMatchObject({ ok: true });
      expect((await ler(id)).status).toBe('entregue');
    });
  });

  // O REFLEXO DO "PRONTO" NO PEDIDO (KDS-R2-05 na outra ordem e o de passagem DP-K2): o `DeliveryService` de verdade, com a
  // trava de verdade; o fim da trava chega ao ouvinte como o EventEmitter da API entrega.
  const montarDelivery = () => {
    const fins: Promise<unknown>[] = [];
    let delivery: DeliveryService;
    const travas = new PedidoTravaService(db, undefined, {
      emit: (nome: string, dado: any) => {
        if (nome === EVENTO_TRAVA_DO_PEDIDO) fins.push((delivery as any).aoMudarATrava(dado));
        return true;
      },
    } as any);
    delivery = new DeliveryService(
      db, {} as any, svc, {} as any, {} as any, { emit: () => true } as any, { flashPedidos: () => undefined } as any,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, travas,
    );
    return { delivery, travas, fins };
  };

  it('DP-K2: o reflexo do "pronto" espera a alteração que grava o cartão novo e não sobe o pedido com a batata na Chapa', async () => {
    const { delivery } = montarDelivery();
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    await q(`update producao_pedido set status = 'pronto' where id = $1`, [id]); // o despacho confirmou "pronto"
    const pe = await pedidoDoCanal(v.cmd);
    // A alteração do cliente: o pedido preso para gravar (`for update`, como o `alterar`) e a batata já inserida, sem commit.
    const c = await pool.connect();
    let batata = '';
    try {
      await c.query('begin');
      await c.query(`select 1 from pedido_externo where id = $1 for update`, [pe]);
      batata = (await c.query(
        `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo)
         values ($1,$2,$3,$4,'kds','delivery','recebido',1,'D') returning id`,
        [T, U, v.cmd, CHAPA],
      )).rows[0].id;
      const reflexo = delivery.aoProducaoPronto({ tenantId: T, comandaId: v.cmd });
      await esperarPresoAtras(c); // o reflexo esperando a alteração
      await c.query('commit');
      await reflexo;
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    expect(await statusDoPedido(pe)).toBe('confirmado'); // a batata ainda está na Chapa
    // A batata fica pronta: aí sim o pedido sobe.
    await q(`update producao_pedido set status = 'pronto' where id = $1`, [batata]);
    await delivery.aoProducaoPronto({ tenantId: T, comandaId: v.cmd });
    expect(await statusDoPedido(pe)).toBe('pronto');
  });

  it('KDS-R2-05 (a outra ordem): o "Pronto" primeiro e a trava logo depois — o pedido espera a trava e sobe quando ela acaba', async () => {
    const { delivery, travas, fins } = montarDelivery();
    const v = await vender([p.pizza]);
    const id = cartao(v, FORNO);
    await q(`update producao_pedido set destino_equipamento_id = $2, status = 'pronto' where id = $1`, [id, FINAL]); // o KDS gravou "Pronto"
    const pe = await pedidoDoCanal(v.cmd);
    // A trava do cliente entra ANTES de o reflexo rodar (o `avancar` do KDS ainda imprimia a via).
    const trava = await travas.travar({ id: randomUUID(), tenantId: T, unidadeId: U, pedidoId: pe, quer: 'uma batata' });
    expect(trava).not.toBeNull();
    await delivery.aoProducaoPronto({ tenantId: T, comandaId: v.cmd });
    expect(await statusDoPedido(pe)).toBe('confirmado'); // com a trava valendo, não fica pronto
    // O cliente desistiu: a trava acaba e o pronto que ela segurou sobe (antes: "em produção" para sempre).
    await travas.encerrar(T, trava!.id, 'desistiu');
    await Promise.all(fins);
    expect(await statusDoPedido(pe)).toBe('pronto');
  });

  it('KDS-R2-05: a trava que acaba sem aviso aqui (venceu, mudança decidida no servidor da loja) — a varredura sobe o pronto', async () => {
    const { delivery } = montarDelivery();
    const v = await vender([p.pizza]);
    const id = cartao(v, FORNO);
    await q(`update producao_pedido set destino_equipamento_id = $2, status = 'pronto' where id = $1`, [id, FINAL]);
    const pe = await pedidoDoCanal(v.cmd);
    const trava = randomUUID();
    await q(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,'uma batata', now() + interval '10 minutes')`, [
      trava, T, U, pe,
    ]);
    await delivery.aoProducaoPronto({ tenantId: T, comandaId: v.cmd });
    expect(await statusDoPedido(pe)).toBe('confirmado');
    // Ainda valendo: a varredura não mexe.
    expect(await (delivery as any).prontosDepoisDaTrava({ soEmpresas: [T] })).toBe(0);
    // Venceu pelo relógio (sem `encerrar` — nenhum evento aqui): a varredura sobe.
    await q(`update pedido_trava set ate = now() - interval '1 second' where id = $1`, [trava]);
    // O pedido SEM cozinha pronta (só cancelado) e com a trava vencida fica como está.
    const v2 = await vender([p.pizza]);
    await q(`update producao_pedido set status = 'cancelado' where comanda_id = $1`, [v2.cmd]);
    const pe2 = await pedidoDoCanal(v2.cmd);
    await q(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,'x', now() - interval '1 second')`, [
      randomUUID(), T, U, pe2,
    ]);
    expect(await (delivery as any).prontosDepoisDaTrava({ soEmpresas: [T] })).toBe(1);
    expect(await statusDoPedido(pe)).toBe('pronto');
    expect(await statusDoPedido(pe2)).toBe('confirmado');
  });

  it('KDS-R2-05: na NUVEM, a varredura deixa ao servidor da loja o pedido da loja com ele ligado (V53) e sobe o da loja sem', async () => {
    // "como nuvem": as tabelas só da nuvem que o `edgeAtivo` lê (o banco do CI é de loja), no formato das outras specs
    await q(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`);
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    const { delivery } = montarDelivery();
    const prontoComTravaVencida = async () => {
      const v = await vender([p.pizza]);
      await q(`update producao_pedido set status = 'pronto' where comanda_id = $1`, [v.cmd]);
      const pe = await pedidoDoCanal(v.cmd);
      await q(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,'x', now() - interval '1 second')`, [
        randomUUID(), T, U, pe,
      ]);
      return pe;
    };
    const pe = await prontoComTravaVencida(); // a venda como no servidor da loja (as vias), o resto "como nuvem"
    delete process.env.EDGE_MODE; // a nuvem
    try {
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, recebido_em) values ($1, $2, now())`, [T, U]);
      expect(await (delivery as any).prontosDepoisDaTrava({ soEmpresas: [T] })).toBe(0); // o servidor da loja está ligado: é dele
      expect(await statusDoPedido(pe)).toBe('confirmado');
      await q(`delete from edge_heartbeat where tenant_id = $1`, [T]);
      expect(await (delivery as any).prontosDepoisDaTrava({ soEmpresas: [T] })).toBe(1); // sem servidor ligado, a nuvem sobe
      expect(await statusDoPedido(pe)).toBe('pronto');
    } finally {
      process.env.EDGE_MODE = 'true';
      await q(`delete from edge_heartbeat where tenant_id = $1`, [T]).catch(() => undefined);
    }
  });

  it('KDS-R1-08: o primeiro item de cozinha numa retirada manual nasce com a origem e a senha da venda', async () => {
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',17,'D') returning id`, [T, U]))[0].id;
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
       values ($1,$2,'manual',$3,'17','Cliente de teste','retirada','confirmado','[]'::jsonb,20,$4)`,
      [T, U, randomUUID(), cmd],
    );
    await db.transaction((tx: any) =>
      svc.aplicarAlteracaoNaCozinha(tx, {
        tenantId: T,
        unidadeId: U,
        comandaId: cmd,
        postos: [{ produto: p.burger, descricao: 'Burger', quantidade: 1, opcaoIds: [] } as any],
        tirados: [],
        agora: new Date(),
      }),
    );
    const [novo] = await q(`select origem, senha, senha_prefixo from producao_pedido where comanda_id = $1`, [cmd]);
    expect(novo).toEqual({ origem: 'balcao', senha: 17, senha_prefixo: 'D' });
  });

  it('KDS-R1-05: desligar o Forno leva o cartão em preparo à Finalização', async () => {
    const v = await vender([p.pizza]);
    const id = cartao(v, FORNO);
    await svc.avancar(T, ATOR.id, id, 'entrega', FORNO); // em preparo no Forno
    await equip.revogar(T, FORNO, null, 'presidente');
    expect(await ler(id)).toMatchObject({ destino: FINAL, status: 'preparo' });
    expect(await naFila(FINAL, v.cmd)).toEqual([id]);
  });

  it('DP-K1: o "Visto" do cancelamento gravado com o relógio da outra máquina 1 min à frente tira o cartão (e o 2º toque não troca o autor)', async () => {
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    // o cancelamento veio da nuvem pelo sync, com a hora dela (1 min adiantada)
    await q(`update producao_pedido set status = 'cancelado', cancelado_em = now() + interval '1 minute' where id = $1`, [id]);
    expect(await naFila(CHAPA, v.cmd)).toEqual([id]);
    await svc.marcarVisto(T, id, { nome: 'Ana' }, 'cancelado');
    expect(await naFila(CHAPA, v.cmd)).toEqual([]); // antes: o "Visto" ficava "antes" do cancelamento e o cartão voltava
    const r: any = await svc.marcarVisto(T, id, { nome: 'Bia' }, 'cancelado');
    expect(r.vistoPor).toBe('Ana');
    expect((await ler(id)).visto_por).toBe('Ana');
  });

  it('DP-K3: o "Pronto" que calculou o próximo KDS antes de ele ser desligado não grava o cartão no KDS desligado', async () => {
    const [KA, KB, KC] = [randomUUID(), randomUUID(), randomUUID()];
    for (const [id, nome, prox] of [[KC, 'Embalagem', null], [KB, 'Grelha 2', KC], [KA, 'Corte', KB]] as const)
      await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, proximo_kds_id) values ($1,$2,$3,$4,$5,'kds',true,$6)`, [
        id, T, U, nome, 'tok-' + id, prox,
      ]);
    const v = await vender([p.burger]);
    const id = cartao(v, CHAPA);
    await q(`update producao_pedido set destino_equipamento_id = $2, status = 'preparo' where id = $1`, [id, KA]);
    // o "Pronto" do Corte calcula a Grelha 2 e, ANTES de gravar, alguém a desliga (revoga)
    const original = (svc as any).proximoDaEstacao.bind(svc);
    let primeira = true;
    (svc as any).proximoDaEstacao = async (...a: any[]) => {
      const r = await original(...a);
      if (primeira) {
        primeira = false;
        await equip.revogar(T, KB, null, 'presidente');
      }
      return r;
    };
    try {
      await svc.avancar(T, ATOR.id, id, 'entrega', KA);
    } finally {
      (svc as any).proximoDaEstacao = original;
    }
    expect(await ler(id)).toMatchObject({ destino: KC, status: 'recebido' }); // na Embalagem, não na Grelha desligada
  });
});
