import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EstoqueService } from './estoque.service';
import { DeliveryService } from '../delivery/delivery.service';
import { VendasService } from '../vendas/vendas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { CashbackService } from '../cashback/cashback.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 4 (30/11/2026) — frente A (venda, baixa, cardápio e produção), contra o Postgres (TEST_PG_URL):
//  · EST-R4-02: a rotina que refaz a baixa do pedido concluído baixava a venda DEPOIS de o gerente cancelar o cupom;
//  · EST-R2-06: a baixa que falhou na conclusão sumia da rotina depois de 48 h (ou de um reinício);
//  · EST-R3-02: a perda do cancelamento com a composição ambígua (combo + lata avulsa) saía "sucesso" com zero.
// Para forçar a ordem da corrida, um GATILHO DE TESTE atrasa UMA gravação — só da empresa do teste (o banco do CI é dividido
// entre as specs); todos saem no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r4-venda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('estoque, rodada 4, frente A: venda, baixa e cancelamento (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 12 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const sfx = randomUUID().replace(/-/g, '').slice(0, 10);
  const gatilhos: { tabela: string; nome: string }[] = [];
  const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const edgeAntes = process.env.EDGE_MODE;

  /** Um gatilho BEFORE `evento` só da empresa `t`: `corpo` é o PL/pgSQL que roda quando `quando` vale. */
  async function gatilho(tabela: string, t: string, quando: string, corpo: string, evento: 'insert' | 'update' = 'insert') {
    const nome = `teste_r4a_${tabela}_${sfx}_${gatilhos.length}`.slice(0, 63);
    await q(`create or replace function ${nome}() returns trigger language plpgsql as $f$
      begin
        if new.tenant_id = '${t}'::uuid and (${quando}) then ${corpo} end if;
        return new;
      end $f$`);
    await q(`create trigger ${nome} before ${evento} on ${tabela} for each row execute function ${nome}()`);
    gatilhos.push({ tabela, nome });
  }

  async function inserir(tabela: string, valores: Record<string, unknown>): Promise<string> {
    const ks = Object.keys(valores);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k]));
    return r[0].id;
  }

  async function empresa(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    empresas.push(t);
    return t;
  }

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a nuvem, loja sem servidor local
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    for (const g of gatilhos) {
      await q(`drop trigger if exists ${g.nome} on ${g.tabela}`).catch(() => undefined);
      await q(`drop function if exists ${g.nome}()`).catch(() => undefined);
    }
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  function vendasDeTeste() {
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const v = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    (v as any).imprimirComprovanteCancelamento = async () => ({ enfileirados: 0, aviso: null });
    return v;
  }

  /** O Delivery real, com a 1ª baixa da conclusão caindo (`falhar`), sobre o `vendas` dado. */
  function delivery(vendas: VendasService, falhar = true) {
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    let cair = falhar;
    const baixarReal = vendas.baixarEstoqueExterno.bind(vendas);
    const comFalha = Object.create(vendas);
    comFalha.baixarEstoqueExterno = async (...a: any[]) => {
      if (cair) {
        cair = false;
        throw new Error('a conexão caiu antes da saída (teste)');
      }
      return (baixarReal as any)(...a);
    };
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const s = new (DeliveryService as any)(
      db, comFalha, producao, cashback, beneficio, eventos, flash,
      undefined, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi', 'reconciliarDinheiro'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  function rotinaDe(s: DeliveryService) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { BaixaDoConcluidoProcessor } = require('../delivery/baixa-do-concluido.processor');
    const rotina = new BaixaDoConcluidoProcessor(db, s);
    (rotina as any).logger = log;
    return rotina;
  }

  /**
   * O cenário do auditor: pedido PRÓPRIO (cardápio) de UM combo de 3 latas, concluído pelo painel com a baixa caindo; o caixa
   * aberto pelo gerente que vai cancelar o cupom. Saldo inicial: 10 latas.
   */
  async function comboConcluidoSemBaixa(nome: string) {
    const t = await empresa(nome);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    const lata = ((await estoque.createItem(t, { nome: `Lata ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 10 } as any, loja, ator);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Combos' });
    const refri = await inserir('produto', { tenant_id: t, nome: `Refri ${nome}`, categoria_id: cat, preco_venda: '6', item_id: lata, item_fator: '1', controla_estoque: true });
    const combo = await inserir('produto', { tenant_id: t, nome: `Combo ${nome}`, categoria_id: cat, preco_venda: '15', tipo: 'combo', controla_estoque: true });
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: combo, componente_produto_id: refri, quantidade: 3 });
    const gerente = await inserir('colaborador', { tenant_id: t, nome: 'Gerente' });
    await inserir('caixa_sessao', { tenant_id: t, unidade_id: loja, status: 'aberta', origem: 'pdv', aberta_por_id: gerente, valor_abertura: '0' });
    const vendas = vendasDeTeste();
    const s = delivery(vendas);
    const ext = 'cardapio-' + randomUUID();
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, total, itens)
       values ($1, $2, 'cardapio', $3, 'retirada', 'novo', 15, $4::jsonb) returning id`,
      [t, loja, ext, JSON.stringify([{ descricao: `Combo ${nome}`, quantidade: 1, precoUnitario: 15 }])],
    );
    await s.aceitar(t, null, id);
    const [{ comanda_id: comanda }] = await q(`select comanda_id::text from pedido_externo where id = $1`, [id]);
    expect((await q(`select count(*)::int as n from comanda_item where comanda_id = $1 and produto_id = $2`, [comanda, combo]))[0].n).toBe(1);
    await q(`update pedido_externo set status = 'pronto' where id = $1`, [id]);
    await s.avancar(t, id); // o painel conclui: a entrega não espera o estoque — e a baixa cai
    expect((await q(`select status from pedido_externo where id = $1`, [id]))[0].status).toBe('concluido');
    await q(`update pedido_externo set concluido_em = now() - interval '10 minutes' where id = $1`, [id]);
    const saidasDaVenda = async () =>
      Number((await q(`select coalesce(sum(quantidade), 0)::numeric as q from movimento_estoque where tenant_id = $1 and ref_tipo = 'venda' and ref_id = $2 and tipo = 'saida'`, [t, comanda]))[0].q);
    const saldo = async () =>
      Number(
        (await q(
          `select coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0)::numeric as s from movimento_estoque where tenant_id = $1 and item_id = $2`,
          [t, lata],
        ))[0].s,
      );
    const perdas = async () =>
      Number((await q(`select coalesce(sum(quantidade), 0)::numeric as q from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio'`, [t]))[0].q);
    expect(await saidasDaVenda()).toBe(0);
    expect(await saldo()).toBe(10);
    const cancelar = (reaproveitado: boolean) =>
      vendas.cancelar(t, gerente, 'presidente', comanda, { motivo: 'cliente desistiu', reaproveitado });
    return { t, id, comanda, s, vendas, saidasDaVenda, saldo, perdas, cancelar, rotina: rotinaDe(s) };
  }

  it('EST-R4-02: cupom cancelado (reaproveitado) ANTES da rotina — a rotina não baixa a venda desfeita, nem na 2ª volta', async () => {
    const { t, comanda, saidasDaVenda, saldo, cancelar, rotina } = await comboConcluidoSemBaixa('r4-02 cancela antes');
    await cancelar(true);
    expect((await q(`select status from comanda where id = $1`, [comanda]))[0].status).toBe('cancelada');
    expect(await rotina.processar([t])).toBe(0); // antes: 1 — 3 latas saíam como venda de um cupom cancelado
    expect(await rotina.processar([t])).toBe(0);
    expect({ venda: await saidasDaVenda(), saldo: await saldo() }).toEqual({ venda: 0, saldo: 10 });
  });

  it('EST-R4-02: cupom cancelado como PERDA antes da rotina — fica a perda (3 latas) e nenhuma saída de venda', async () => {
    const { t, saidasDaVenda, saldo, perdas, cancelar, rotina } = await comboConcluidoSemBaixa('r4-02 perda antes');
    await cancelar(false);
    expect(await perdas()).toBe(3); // sem saída registrada: a perda segue a composição (3 latas)
    expect(await rotina.processar([t])).toBe(0);
    expect({ venda: await saidasDaVenda(), perda: await perdas(), saldo: await saldo() }).toEqual({ venda: 0, perda: 3, saldo: 7 });
  });

  it('EST-R4-02: a rotina ANTES do cancelamento — baixa 3, e o cancelamento (reaproveitado) devolve as 3', async () => {
    const { t, saidasDaVenda, saldo, cancelar, rotina } = await comboConcluidoSemBaixa('r4-02 rotina antes');
    expect(await rotina.processar([t])).toBe(1);
    expect({ venda: await saidasDaVenda(), saldo: await saldo() }).toEqual({ venda: 3, saldo: 7 });
    await cancelar(true);
    expect(await saldo()).toBe(10);
    expect(await rotina.processar([t])).toBe(0);
    expect(await saldo()).toBe(10);
  });

  it('EST-R4-02: o cancelamento no meio (a comanda travada) — a rotina espera, relê "cancelada" e não baixa', async () => {
    const { t, comanda, saidasDaVenda, saldo, cancelar, rotina } = await comboConcluidoSemBaixa('r4-02 corrida');
    // O cancelamento trava a comanda, lê "nenhuma saída" e demora a gravar o "cancelada" (o gatilho de teste).
    await gatilho('comanda', t, `new.status = 'cancelada' and old.status <> 'cancelada'`, 'perform pg_sleep(1.5);', 'update');
    const c = cancelar(true);
    await dormir(400);
    const r = rotina.processar([t]);
    await Promise.all([c, r]);
    expect((await q(`select status from comanda where id = $1`, [comanda]))[0].status).toBe('cancelada');
    expect({ venda: await saidasDaVenda(), saldo: await saldo() }).toEqual({ venda: 0, saldo: 10 }); // antes: 3 latas fora
  });
});
