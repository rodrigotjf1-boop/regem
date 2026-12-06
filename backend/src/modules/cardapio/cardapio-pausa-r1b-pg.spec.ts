import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { gravarEntitlement } from '../../common/gravar-entitlement';
import { CashbackService } from '../cashback/cashback.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { EstoqueService } from '../estoque/estoque.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 1 (2º PDF, 04/12/2026) — a pausa por estoque no cardápio, contra o Postgres (TEST_PG_URL):
//  · EST-R1-66: o recálculo da pausa que já estava NA FILA (esperando a vez da empresa) entrava depois de o gestor DESLIGAR a pausa
//    automática e pausava de novo o produto — e nada mais a tirava (com a pausa desligada, nenhum recálculo roda);
//  · "para a área dona" (V74): a vitrine (`menu`) marcava "Esgotado" por outra conta que o fechamento (`conferirProdutosDoPedido`):
//    com a pausa DESLIGADA, na loja com servidor ligado, no cardápio da rede (soma das lojas) e sem o item da revenda.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-pausa-r1b-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('cardápio, Estoque R1b: a pausa desligada vence o recálculo na fila; a vitrine e o fechamento pela mesma regra (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const edgeAntes = process.env.EDGE_MODE;

  /** O batimento do servidor da loja agora: no banco de loja do CI a tabela é a da nuvem (com `equipamento_id`) ou a mínima. */
  let edgeTemEquipamento = false;
  const batida = (t: string, loja: string) =>
    edgeTemEquipamento
      ? q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values (gen_random_uuid(), $1, $2, now())`, [t, loja])
      : q(`insert into edge_status (tenant_id, unidade_id, recebido_em) values ($1, $2, now())`, [t, loja]);

  async function inserir(tabela: string, valores: Record<string, unknown>): Promise<string> {
    const ks = Object.keys(valores);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k]));
    return r[0].id;
  }

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a nuvem (o jest do CI roda sem EDGE_MODE — V44)
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    edgeTemEquipamento =
      (await q(`select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'edge_status' and column_name = 'equipamento_id'`))
        .length > 0;
  });
  afterAll(async () => {
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      await pool.query('delete from edge_status where tenant_id = any($1::uuid[])', [empresas]).catch(() => undefined);
      await pool.query('delete from cardapio_config where tenant_id = any($1::uuid[])', [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  /** Empresa com as lojas A e B, a lata e o refri dela (revenda que controla o estoque) e um cardápio por loja e um da rede. */
  async function rede(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const a = await inserir('unidade', { tenant_id: t, nome: 'Loja A' });
    const b = await inserir('unidade', { tenant_id: t, nome: 'Loja B' });
    const eventos = new EventEmitter2(); // sem ouvinte: nenhum recálculo automático — o teste decide quando
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const lata = ((await estoque.createItem(t, { nome: `Lata ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas' });
    const prod = await inserir('produto', { tenant_id: t, nome: `Refri ${nome}`, categoria_id: cat, preco_venda: '6', item_id: lata, item_fator: '1', controla_estoque: true });
    // E um produto com FICHA (o caminho que a vitrine antiga já calculava): o suco leva a lata.
    const ficha = await inserir('ficha_tecnica', { tenant_id: t, nome: `Suco ${nome}` });
    await q(`insert into ficha_ingrediente (tenant_id, ficha_id, item_id, insumo_nome) values ($1, $2, $3, 'Lata')`, [t, ficha, lata]);
    const suco = await inserir('produto', { tenant_id: t, nome: `Suco ${nome}`, categoria_id: cat, preco_venda: '8', ficha_id: ficha, controla_estoque: true });
    const fiscal = new FiscalService(db, auditoria);
    const producao = new ProducaoPedidoService(db, auditoria, eventos as any);
    const vendas = new VendasService(db, auditoria, eventos as any, producao, fiscal, {} as any);
    const cardapio = new CardapioService(db, vendas, {} as any, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, flash, auditoria);
    (cardapio as any).logger = log;
    const token: Record<string, string> = {};
    for (const [qual, loja] of [['a', a], ['b', b], ['rede', null]] as const) {
      token[qual] = `tk-r1b66-${randomUUID()}`;
      await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1, $2, $3, true, 'retirada')`, [t, loja, token[qual]]);
    }
    const mover = (loja: string, tipo: 'entrada' | 'saida', quantidade: number) =>
      estoque.createMovimento(t, { itemId: lata, tipo, quantidade } as any, loja, ator);
    const pausadoEm = async (loja: string) =>
      (await q(`select pausado from produto_pausa_estoque where produto_id = $1 and unidade_id = $2 and deleted_at is null`, [prod, loja]))[0]?.pausado === true;
    const fechar = (loja: string | null, produtoId = prod) => cardapio.conferirProdutosDoPedido({ tenantId: t, unidadeId: loja }, [{ produtoId }]);
    /** O "Esgotado" do produto na vitrine do cardápio `qual` (a loja A, a B ou o da rede). */
    const naVitrine = async (qual: 'a' | 'b' | 'rede', produtoId = prod) =>
      ((await cardapio.menu(token[qual])) as any).produtos.find((p: any) => p.id === produtoId)?.esgotado;
    /** A vitrine e o fechamento juntos: `{ vitrine: esgotado?, fecha: aceitou? }`. */
    const asDuasPontas = async (qual: 'a' | 'b' | 'rede', produtoId = prod) => ({
      vitrine: await naVitrine(qual, produtoId),
      fecha: await fechar(qual === 'a' ? a : qual === 'b' ? b : null, produtoId).then(
        () => true,
        () => false,
      ),
    });
    return { t, a, b, lata, prod, suco, cardapio, mover, pausadoEm, fechar, asDuasPontas };
  }

  /** A VEZ da empresa segura numa conexão à parte (a mesma trava do recálculo e do `setAutoPausa`), sem commit. */
  async function vezSegura(t: string) {
    const c = await pool.connect();
    await c.query('begin');
    await c.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`pausa-estoque:${t}`]);
    const pid = (await c.query('select pg_backend_pid() as p')).rows[0].p as number;
    return {
      pid,
      tx: drizzle(c as any, { schema }) as any,
      soltar: async () => {
        await c.query('commit');
        c.release();
      },
    };
  }
  /** Espera a sessão presa ATRÁS da conexão `pid` (V72) — ou a promessa terminar sem esperar —, até `ms`. */
  async function esperarAtrasDe(pid: number, promessa: Promise<unknown>, ms = 10_000): Promise<boolean> {
    let fim = false;
    promessa.then(
      () => (fim = true),
      () => (fim = true),
    );
    const limite = Date.now() + ms;
    while (!fim && Date.now() < limite) {
      const [r] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
      if (r.n > 0) return true;
      await new Promise((res) => setTimeout(res, 40));
    }
    return false;
  }
  const alertasAbertos = async (t: string) =>
    Number((await q(`select count(*)::int as n from alerta_estoque where tenant_id = $1 and tipo = 'produto_esgotado' and resolvido_em is null`, [t]))[0].n);

  it('EST-R1-66 (o cenário do PDF): o recálculo NA FILA quando o gestor desliga a pausa automática não pausa de novo o produto', async () => {
    const { t, b, prod, cardapio, mover, pausadoEm, fechar } = await rede('desliga com recalculo na fila');
    await mover(b, 'entrada', 1);
    await mover(b, 'saida', 1); // B em zero: o recálculo pausaria o refri em B
    // O gestor desligando (a transação do `setAutoPausa(false)`: a vez da empresa + o ajuste gravado) com o recálculo já na fila.
    const gestor = await vezSegura(t);
    const recalculo = cardapio.sincronizarEsgotados(t); // passa pela conferência de fora (ligada) e espera a vez
    recalculo.catch(() => undefined);
    expect(await esperarAtrasDe(gestor.pid, recalculo)).toBe(true);
    await gravarEntitlement(gestor.tx, t, 'cardapio_auto_pausa', false);
    await gestor.soltar();
    await recalculo;
    expect(await pausadoEm(b)).toBe(false); // antes: pausado em B depois do "desligar" — e nenhum recálculo o tiraria
    expect((await q(`select pausado_estoque from produto where id = $1`, [prod]))[0].pausado_estoque).toBe(false);
    expect(await alertasAbertos(t)).toBe(0);
    await expect(fechar(b)).resolves.toBeTruthy(); // a pausa desligada: o fechamento aceita
  });

  it('EST-R1-66 (controle): com a pausa LIGADA, o recálculo que esperou a vez pausa o produto em zero normalmente', async () => {
    const { t, b, cardapio, mover, pausadoEm } = await rede('recalculo na fila ligada');
    await mover(b, 'entrada', 1);
    await mover(b, 'saida', 1);
    const outro = await vezSegura(t);
    const recalculo = cardapio.sincronizarEsgotados(t);
    recalculo.catch(() => undefined);
    expect(await esperarAtrasDe(outro.pid, recalculo)).toBe(true);
    await outro.soltar();
    await recalculo;
    expect(await pausadoEm(b)).toBe(true);
  });

  it('EST-R1-66, vitrine × fechamento (V74): com a pausa DESLIGADA e B em zero, nenhuma das pontas diz "Esgotado" (o ajuste diz que não pausa)', async () => {
    const { t, b, suco, cardapio, mover, asDuasPontas } = await rede('desligada em zero');
    await cardapio.setAutoPausa(t, false);
    await mover(b, 'entrada', 1);
    await mover(b, 'saida', 1);
    expect(await asDuasPontas('b', suco)).toEqual({ vitrine: false, fecha: true }); // antes: a vitrine "Esgotado" e o fechamento aceitava
    expect(await asDuasPontas('b')).toEqual({ vitrine: false, fecha: true }); // a revenda também
  });

  it('EST-R1-66, vitrine × fechamento: a REVENDA em zero com a pausa ligada — no intervalo do recálculo só o fechamento recusa; limpo o cache, as duas', async () => {
    const { t, b, cardapio, mover, asDuasPontas } = await rede('revenda em zero');
    await mover(b, 'entrada', 2);
    expect(await asDuasPontas('b')).toEqual({ vitrine: false, fecha: true }); // a vitrine guarda o saldo 2 no cache de 30 s
    await mover(b, 'saida', 2); // a pausa ainda não foi gravada (o recálculo espera 1,5 s para juntar as baixas)
    // O intervalo do recálculo (a diferença que fica, explicada no serviço): a vitrine pelo cache ainda mostra à venda; o
    // fechamento lê o saldo de agora e recusa — quem decide é ele.
    expect(await asDuasPontas('b')).toEqual({ vitrine: false, fecha: false });
    (cardapio as any).invalidarEstoque(t); // o que o recálculo faz na vez
    expect(await asDuasPontas('b')).toEqual({ vitrine: true, fecha: false }); // antes: a vitrine nunca esgotava a lata (sem o item)
  });

  it('EST-R1-66, vitrine × fechamento: o cardápio da REDE com A em −10 e B com 9 vende (B tem) — antes a vitrine somava e dizia "Esgotado"', async () => {
    const { t, a, b, lata, suco, mover, asDuasPontas } = await rede('rede soma');
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo) values ($1, $2, $3, 'saida', 10, 'teste')`, [t, a, lata]);
    await mover(b, 'entrada', 9);
    expect(await asDuasPontas('rede', suco)).toEqual({ vitrine: false, fecha: true }); // antes: { vitrine: true, fecha: true }
    expect(await asDuasPontas('rede')).toEqual({ vitrine: false, fecha: true });
  });

  it('EST-R1-66, vitrine × fechamento: a loja com SERVIDOR ligado vale pela pausa que ele publicou, não pelo ledger da nuvem', async () => {
    const { t, a, suco, mover, asDuasPontas } = await rede('loja com servidor');
    await batida(t, a);
    await mover(a, 'entrada', 1);
    await mover(a, 'saida', 1); // o ledger da NUVEM de A em zero — o servidor de A ainda não publicou pausa
    expect(await asDuasPontas('a', suco)).toEqual({ vitrine: false, fecha: true }); // antes: a vitrine "Esgotado" pelo ledger da nuvem
    await q(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo)
       values (md5($2::uuid::text || $3::uuid::text)::uuid, $1, $2::uuid, $3::uuid, true, 'Estoque do insumo esgotado')`,
      [t, suco, a],
    );
    expect(await asDuasPontas('a', suco)).toEqual({ vitrine: true, fecha: false }); // a pausa publicada vale nas duas
  });
});
