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
      undefined, undefined, undefined, undefined, undefined, auditoria,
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

  const pendencia = async (comanda: string) =>
    (await q(`select status, tentativas from estoque_baixa_pendente where comanda_id = $1`, [comanda]))[0] ?? null;
  /** O relógio andou: o pedido foi concluído há 49 h, e a espera da pendência já passou. */
  const passaram49h = async (id: string, comanda: string) => {
    await q(`update pedido_externo set concluido_em = now() - interval '49 hours' where id = $1`, [id]);
    await q(`update estoque_baixa_pendente set proxima_tentativa_em = now() - interval '1 minute' where comanda_id = $1`, [comanda]);
  };

  it('EST-R2-06: a baixa que caiu na conclusão pelo painel fica PENDENTE e a rotina refaz aos 49 h, num processo novo (o servidor religou)', async () => {
    const { t, id, comanda, s, saidasDaVenda, saldo } = await comboConcluidoSemBaixa('r2-06 49h');
    expect(await pendencia(comanda)).toEqual({ status: 'pendente', tentativas: 1 });
    await passaram49h(id, comanda);
    const rotina = rotinaDe(s); // processo novo: nada na memória
    expect(await rotina.processar([t])).toBe(1); // antes: 0 — fora das 48 h, o pedido ficava sem a saída para sempre
    expect({ venda: await saidasDaVenda(), saldo: await saldo() }).toEqual({ venda: 3, saldo: 7 });
    expect((await pendencia(comanda)).status).toBe('feita');
    expect(await rotinaDe(s).processar([t])).toBe(0);
    expect(await saidasDaVenda()).toBe(3);
  });

  it('EST-R2-06: a baixa que continua caindo na rotina soma as tentativas e segue pendente depois das 48 h; quando volta, baixa uma vez', async () => {
    const { t, id, comanda, s, saidasDaVenda } = await comboConcluidoSemBaixa('r2-06 cai sempre');
    const quebrada = Object.create(s);
    quebrada.refazerBaixaDoConcluido = async () => {
      throw new Error('a ficha não fecha (teste)');
    };
    await q(`update estoque_baixa_pendente set proxima_tentativa_em = now() - interval '1 minute' where comanda_id = $1`, [comanda]);
    expect(await rotinaDe(quebrada).processar([t])).toBe(0);
    expect(await pendencia(comanda)).toEqual({ status: 'pendente', tentativas: 2 });
    await passaram49h(id, comanda);
    expect(await rotinaDe(s).processar([t])).toBe(1);
    expect(await saidasDaVenda()).toBe(3);
    expect((await pendencia(comanda)).status).toBe('feita');
  });

  it('EST-R2-06: a pendência do cupom cancelado depois das 48 h fecha como "desfeita", sem baixar', async () => {
    const { t, id, comanda, s, saidasDaVenda, saldo, cancelar } = await comboConcluidoSemBaixa('r2-06 cancelado');
    await cancelar(true);
    await passaram49h(id, comanda);
    expect(await rotinaDe(s).processar([t])).toBe(0);
    expect((await pendencia(comanda)).status).toBe('desfeita');
    expect({ venda: await saidasDaVenda(), saldo: await saldo() }).toEqual({ venda: 0, saldo: 10 });
  });

  /**
   * O cenário do auditor da PERDA AMBÍGUA: cupom de balcão com UM combo (Kit: 3 latas) e UMA lata avulsa — a venda baixou 4
   * latas; 20 latas e 10 sucos no estoque antes; o caixa aberto pelo gerente que vai cancelar.
   */
  async function comboMaisLata(nome: string) {
    const t = await empresa(nome);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    const itemLata = ((await estoque.createItem(t, { nome: `Lata ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const itemSuco = ((await estoque.createItem(t, { nome: `Suco ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: itemLata, tipo: 'entrada', quantidade: 20 } as any, loja, ator);
    await estoque.createMovimento(t, { itemId: itemSuco, tipo: 'entrada', quantidade: 10 } as any, loja, ator);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Combos' });
    const lata = await inserir('produto', { tenant_id: t, nome: 'Lata', categoria_id: cat, preco_venda: '6', item_id: itemLata, item_fator: '1', controla_estoque: true });
    const suco = await inserir('produto', { tenant_id: t, nome: 'Suco', categoria_id: cat, preco_venda: '6', item_id: itemSuco, item_fator: '1', controla_estoque: true });
    const kit = await inserir('produto', { tenant_id: t, nome: 'Kit', categoria_id: cat, preco_venda: '15', tipo: 'combo', controla_estoque: true });
    const kitLatas = await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kit, componente_produto_id: lata, quantidade: 3 });
    const comanda = await inserir('comanda', { tenant_id: t, unidade_id: loja, status: 'fechada' });
    const itemKit = await inserir('comanda_item', { tenant_id: t, comanda_id: comanda, produto_id: kit, descricao: 'Kit', quantidade: 1, preco_unitario: 15 });
    const itemAvulsa = await inserir('comanda_item', { tenant_id: t, comanda_id: comanda, produto_id: lata, descricao: 'Lata', quantidade: 1, preco_unitario: 6 });
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, ref_tipo, ref_id, data)
             values ($1, $2, $3, 'saida', 4, 'venda', 'venda', $4, current_date)`, [t, loja, itemLata, comanda]);
    const gerente = await inserir('colaborador', { tenant_id: t, nome: 'Gerente' });
    await inserir('caixa_sessao', { tenant_id: t, unidade_id: loja, status: 'aberta', origem: 'pdv', aberta_por_id: gerente, valor_abertura: '0' });
    const vendas = vendasDeTeste();
    const cancelarComPerda = (perdaItens: { comandaItemId: string }[]) =>
      vendas.cancelar(t, gerente, 'presidente', comanda, { motivo: 'derrubou', reaproveitado: false, perdaItens });
    const perdas = async () =>
      (await q(
        `select item_id::text as item, sum(quantidade)::float8 as q from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' group by item_id order by 1`,
        [t],
      )) as { item: string; q: number }[];
    const saldo = async (item: string) =>
      Number(
        (await q(
          `select coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0)::numeric as s from movimento_estoque where tenant_id = $1 and item_id = $2`,
          [t, item],
        ))[0].s,
      );
    return { t, comanda, itemLata, itemSuco, lata, suco, kit, kitLatas, itemKit, itemAvulsa, cancelarComPerda, perdas, saldo };
  }

  it('EST-R3-02: combo (3 latas) + 1 lata avulsa; o combo passou a 4 sucos; perder SÓ o combo lança 3 latas, não zero', async () => {
    const { t, comanda, itemLata, itemSuco, suco, kit, kitLatas, itemKit, cancelarComPerda, perdas, saldo } = await comboMaisLata('r3-02 ambigua');
    await q(`update produto_combo_item set deleted_at = now() where id = $1`, [kitLatas]);
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kit, componente_produto_id: suco, quantidade: 4 });
    const r: any = await cancelarComPerda([{ comandaItemId: itemKit }]);
    expect(r.perda).toMatchObject({ itens: 1 });
    expect(await perdas()).toEqual([{ item: itemLata, q: 3 }]); // antes: nenhuma linha (as 4 latas iam à lata avulsa, que não se perdeu)
    expect({ lata: await saldo(itemLata), suco: await saldo(itemSuco) }).toEqual({ lata: 17, suco: 10 }); // 20 − 4 + 4 − 3
    expect((await q(`select status from comanda where id = $1`, [comanda]))[0].status).toBe('cancelada');
  });

  it('EST-R3-02: composição ambígua (o Kit passou de 3 para 2 latas) — perder só o Kit é 409 e nada muda; a venda inteira perdida vale', async () => {
    const { t, comanda, itemLata, lata, kit, kitLatas, itemKit, itemAvulsa, cancelarComPerda, perdas, saldo } = await comboMaisLata('r3-02 incerta');
    await q(`update produto_combo_item set deleted_at = now() where id = $1`, [kitLatas]);
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kit, componente_produto_id: lata, quantidade: 2 });
    const erro: any = await cancelarComPerda([{ comandaItemId: itemKit }]).catch((e) => e);
    expect(erro?.status).toBe(409);
    expect(erro?.response?.code).toBe('PERDA_AMBIGUA');
    expect((await q(`select status from comanda where id = $1`, [comanda]))[0].status).toBe('fechada'); // nada mudou
    expect({ perdas: await perdas(), lata: await saldo(itemLata) }).toEqual({ perdas: [], lata: 16 });
    await cancelarComPerda([{ comandaItemId: itemKit }, { comandaItemId: itemAvulsa }]);
    expect(await perdas()).toEqual([{ item: itemLata, q: 4 }]); // a venda inteira: o que ela baixou
    expect(await saldo(itemLata)).toBe(16);
  });

  /**
   * O cenário do auditor no ATACADO: 6 pães na loja; dois sanduíches de fichas DIFERENTES que usam 1 pão cada, de atacado,
   * R$ 4 cada; o caixa aberto (sem terminal) pelo presidente. `ordens` = as ordens de produção que a venda pediu.
   */
  async function atacadoDoisSanduiches(nome: string) {
    const t = await empresa(nome);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const funcao = await inserir('funcao', { tenant_id: t, nome: 'Presidente', categoria: 'presidente' });
    const pessoa = await inserir('colaborador', { tenant_id: t, nome: 'Ana', funcao_id: funcao });
    await inserir('caixa_sessao', { tenant_id: t, unidade_id: loja, status: 'aberta', origem: 'pdv', aberta_por_id: pessoa, valor_abertura: '0' });
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    const pao = ((await estoque.createItem(t, { nome: `Pão ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: pao, tipo: 'entrada', quantidade: 6 } as any, loja, ator);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Lanches' });
    const sanduiche = async (n: string) => {
      const ficha = await inserir('ficha_tecnica', { tenant_id: t, nome: n });
      await inserir('ficha_ingrediente', { tenant_id: t, ficha_id: ficha, item_id: pao, insumo_nome: 'Pão', quantidade: 1 });
      const prod = await inserir('produto', {
        tenant_id: t, nome: n, categoria_id: cat, preco_venda: '4', ficha_id: ficha, controla_estoque: true, atacado_ativo: true,
      });
      return { ficha, prod };
    };
    const a = await sanduiche('Sanduíche de queijo');
    const b = await sanduiche('Sanduíche de presunto');
    const ordens: any[] = [];
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const ordemProducao = { criar: async (_t: string, _a: string, d: any) => { ordens.push(d); return { id: randomUUID() }; } } as any;
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), ordemProducao);
    (vendas as any).imprimirViaCliente = async () => undefined;
    const saldoPao = async () =>
      Number(
        (await q(
          `select coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0)::numeric as s from movimento_estoque where tenant_id = $1 and item_id = $2`,
          [t, pao],
        ))[0].s,
      );
    const vender = (itens: { produtoId: string; quantidade: number }[], extra: Record<string, unknown> = {}) =>
      vendas.vendaBalcao(t, pessoa, 'presidente', { itens, forma: 'dinheiro', unidadeId: loja, encomendaDataEntrega: '2026-12-05', ...extra } as any, null);
    const linhas = async (comandaId: string) =>
      (await q(`select produto_id::text as p, quantidade::float8 as q from comanda_item where comanda_id = $1 order by created_at, id`, [comandaId])) as {
        p: string;
        q: number;
      }[];
    return { t, loja, pao, a, b, vendas, ordens, saldoPao, vender, linhas };
  }

  it('EST-R4-03: a PRÉVIA do atacado desconta o pão que a 1ª linha já leva — 5 agora no 1º, 1 agora e 4 encomenda no 2º', async () => {
    const { t, loja, a, b, vendas } = await atacadoDoisSanduiches('r4-03 previa');
    const r = await vendas.preverEncomendaAtacado(t, [{ produtoId: a.prod, quantidade: 5 }, { produtoId: b.prod, quantidade: 5 }], loja);
    expect(r.map((x: any) => ({ imediato: x.imediato, encomenda: x.encomenda, podeEncomendar: x.podeEncomendar }))).toEqual([
      { imediato: 5, encomenda: 0, podeEncomendar: false },
      { imediato: 1, encomenda: 4, podeEncomendar: true }, // antes: 5 e 0 nas duas
    ]);
  });

  it('EST-R4-03: a VENDA confirma 6 (R$ 24) e a ordem de produção das 4 que faltam; o saldo do pão fica em 0, não −4', async () => {
    const { a, b, ordens, saldoPao, vender, linhas } = await atacadoDoisSanduiches('r4-03 venda');
    const r: any = await vender([{ produtoId: a.prod, quantidade: 5 }, { produtoId: b.prod, quantidade: 5 }]);
    const porProduto = Object.fromEntries((await linhas(r.comandaId)).map((l) => [l.p, l.q])); // o mesmo instante: a ordem não conta
    expect(porProduto).toEqual({ [a.prod]: 5, [b.prod]: 1 }); // antes: 5 e 5
    expect(r.total).toBe(24); // antes: R$ 40
    expect(ordens.map((o) => ({ ficha: o.fichaId, q: o.quantidadePlanejada }))).toEqual([{ ficha: b.ficha, q: 4 }]); // antes: nenhuma
    expect(await saldoPao()).toBe(0); // antes: −4
  });

  it('EST-R1-82 (integração): a ordem do excedente vai em FICHAS ("unidade"), também para o produto vendido em kg', async () => {
    // A ordem passou a converter a quantidade pela unidade escolhida (EST-R1-82). A encomenda manda a quantidade em fichas; com a
    // unidade do produto ("kg"), a ordem leria as 4 fichas como 4 kg — ou recusaria, e a venda engole o erro sem a ordem.
    const { t, a, b, ordens, vender } = await atacadoDoisSanduiches('r1-82 encomenda kg');
    await q(`update produto set unidade_medida = 'kg' where tenant_id = $1 and id = $2`, [t, b.prod]);
    await vender([{ produtoId: a.prod, quantidade: 5 }, { produtoId: b.prod, quantidade: 5 }]);
    expect(ordens.map((o) => ({ ficha: o.fichaId, q: o.quantidadePlanejada, u: o.unidade }))).toEqual([{ ficha: b.ficha, q: 4, u: 'unidade' }]); // antes: u 'kg'
  });

  it('EST-R4-03: duas vendas de atacado JUNTAS do mesmo sanduíche (6 pães, 5 cada) — a 2ª vê o pão que a 1ª levou: 5 + 1 agora, 4 encomenda', async () => {
    const { t, a, ordens, saldoPao, vender, linhas } = await atacadoDoisSanduiches('r4-03 corrida');
    // A 1ª venda demora a gravar a saída (o gatilho de teste); a 2ª chega no meio. Mesa: sem a senha do balcão (que já põe as
    // duas em fila por outro motivo).
    await gatilho('movimento_estoque', t, `new.ref_tipo = 'venda'`, 'perform pg_sleep(1.2);');
    const v1 = vender([{ produtoId: a.prod, quantidade: 5 }], { mesa: '1' });
    await dormir(400);
    const v2 = vender([{ produtoId: a.prod, quantidade: 5 }], { mesa: '2' });
    const [r1, r2]: any[] = await Promise.all([v1, v2]);
    const agora = [...(await linhas(r1.comandaId)), ...(await linhas(r2.comandaId))].reduce((s, l) => s + l.q, 0);
    expect(agora).toBe(6); // antes: 10
    expect(ordens.reduce((s, o) => s + Number(o.quantidadePlanejada), 0)).toBe(4);
    expect(await saldoPao()).toBe(0);
  });
});
