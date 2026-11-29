import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from '../cardapio/cardapio.service';
import { EstoqueService } from './estoque.service';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from '../produto/produto.service';
import { DeliveryService } from '../delivery/delivery.service';
import { VendasService } from '../vendas/vendas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { CashbackService } from '../cashback/cashback.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 2 (29/11/2026) — as corridas e as falhas no meio, contra o Postgres (TEST_PG_URL):
//  · EST-R2-05: duas edições do combo ao mesmo tempo misturavam as composições, e a venda no meio via o combo vazio;
//  · EST-R2-06: a baixa que falhava na conclusão do canal deixava o pedido concluído SEM a saída — e a repetição era "já
//    concluído";
//  · EST-R2-07: o fechamento do pedido aceitava o produto que tinha acabado de esgotar (a pausa espera 1,5 s);
//  · EST-R2-08: o recálculo da pausa mais antigo, terminando por último, pausava de novo o produto já reposto;
//  · EST-R2-16: duas ligações de ficha conferidas ao mesmo tempo passavam do limite de 3 níveis;
//  · EST-R2-17: a falha ao gravar o alerta deixava a pausa gravada e o painel sem o alerta, para sempre.
// Para forçar a ordem da corrida, um GATILHO DE TESTE atrasa (pg_sleep) ou derruba UMA gravação — só da empresa do teste
// (o banco do CI é dividido entre as specs); todos saem no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r2-concorrencia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('estoque, rodada 2: corridas e falhas no meio (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 12 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const u = undefined as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const sfx = randomUUID().replace(/-/g, '').slice(0, 10);
  const gatilhos: { tabela: string; nome: string }[] = [];
  const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const edgeAntes = process.env.EDGE_MODE;
  const ttlAntes = process.env.CARDAPIO_ESTOQUE_TTL_MS;

  /** Um gatilho BEFORE INSERT só da empresa `t`: `corpo` é o PL/pgSQL que roda quando `quando` vale. */
  async function gatilho(tabela: string, t: string, quando: string, corpo: string) {
    const nome = `teste_estb_${tabela}_${sfx}`.slice(0, 60);
    await q(`create or replace function ${nome}() returns trigger language plpgsql as $f$
      begin
        if new.tenant_id = '${t}'::uuid and (${quando}) then ${corpo} end if;
        return new;
      end $f$`);
    await q(`create trigger ${nome} before insert on ${tabela} for each row execute function ${nome}()`);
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
    delete process.env.CARDAPIO_ESTOQUE_TTL_MS; // o cache de 30 s de sempre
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
    await q(`drop sequence if exists teste_estb_falha_${sfx}`).catch(() => undefined);
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (ttlAntes !== undefined) process.env.CARDAPIO_ESTOQUE_TTL_MS = ttlAntes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  /** Empresa com uma loja, uma lata (item de estoque) e o produto de revenda dela; `saldo` = entradas iniciais. */
  async function revenda(nome: string, saldo: number) {
    const t = await empresa(nome);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja de teste' });
    const eventos = new EventEmitter2(); // sem ouvinte: nenhum recálculo automático — o teste decide quando
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const lata = ((await estoque.createItem(t, { nome: `Lata ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas' });
    const prod = await inserir('produto', { tenant_id: t, nome: `Refri ${nome}`, categoria_id: cat, preco_venda: '6', item_id: lata, item_fator: '1', controla_estoque: true });
    if (saldo > 0) await estoque.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: saldo } as any, loja, ator);
    const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
    (cardapio as any).logger = log;
    const pausado = async () =>
      (await q(`select pausado from produto_pausa_estoque where produto_id = $1 and unidade_id = $2 and deleted_at is null`, [prod, loja]))[0]?.pausado === true;
    return { t, loja, estoque, lata, cat, prod, cardapio, pausado };
  }

  it('EST-R2-05: duas edições do combo ao mesmo tempo — a venda no meio vê o combo inteiro e o fim é uma das duas, inteira', async () => {
    const t = await empresa('teste combo concorrente');
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Combos' });
    const lata = await inserir('produto', { tenant_id: t, nome: 'Lata', categoria_id: cat, preco_venda: '6' });
    const outro = await inserir('produto', { tenant_id: t, nome: 'Batata', categoria_id: cat, preco_venda: '9' });
    const combo = await inserir('produto', { tenant_id: t, nome: 'Combo', categoria_id: cat, preco_venda: '20', tipo: 'combo' });
    await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade) values ($1, $2, $3, 1)`, [t, combo, lata]);
    const produtos = new (ProdutoService as any)(db, auditoria, flash, new FichasService(db)) as ProdutoService;
    // A gravação da 1ª edição (2 latas) demora: a 2ª chega no meio dela.
    await gatilho('produto_combo_item', t, 'new.quantidade = 2', 'perform pg_sleep(1.2);');
    const vivos = async () =>
      (await q(`select componente_produto_id::text as c, quantidade::int as q from produto_combo_item
                 where combo_produto_id = $1 and deleted_at is null order by quantidade`, [combo])) as { c: string; q: number }[];
    const a = produtos.atualizar(t, combo, { combo: [{ componenteProdutoId: lata, quantidade: 2 }] } as any);
    await dormir(400);
    const noMeio = await vivos(); // o que a venda leria agora
    const b = produtos.atualizar(t, combo, { combo: [{ componenteProdutoId: outro, quantidade: 4 }] } as any);
    await Promise.all([a, b]);
    expect(noMeio).toEqual([{ c: lata, q: 1 }]); // antes: [] — o combo vazio, a venda não baixava nada
    expect(await vivos()).toEqual([{ c: outro, q: 4 }]); // antes: 2 latas + 4 batatas, que ninguém salvou
  });

  /** O Delivery real (como a spec do INT-C), com a baixa da conclusão podendo falhar. */
  function delivery(falha: 'antes' | 'depois' | null) {
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    let falhar = falha;
    const baixarReal = vendas.baixarEstoqueExterno.bind(vendas);
    (vendas as any).baixarEstoqueExterno = async (...a: any[]) => {
      if (falhar === 'antes') {
        falhar = null;
        throw new Error('a conexão caiu antes da saída (teste)');
      }
      const r = await (baixarReal as any)(...a);
      if (falhar === 'depois') {
        falhar = null;
        throw new Error('a conexão caiu depois da saída (teste)');
      }
      return r;
    };
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, eventos, flash,
      undefined, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi', 'reconciliarDinheiro'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  for (const falha of ['antes', 'depois'] as const) {
    it(`EST-R2-06: a baixa da conclusão do canal falha ${falha} da saída — o "concluído" não fica sem a baixa, e a repetição baixa uma vez`, async () => {
      const { t, lata } = await revenda(`conclusao ${falha}`, 10);
      const ext = 'ifood-' + randomUUID();
      const [{ id }] = await q(
        `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, total, itens)
         values ($1, 'ifood', $2, 'entrega', 'novo', 15, $3::jsonb) returning id`,
        [t, ext, JSON.stringify([{ descricao: `Refri conclusao ${falha}`, quantidade: 3, precoUnitario: 5 }])],
      );
      const s = delivery(falha);
      await s.aceitar(t, null, id);
      const [{ comanda_id: comanda }] = await q(`select comanda_id::text from pedido_externo where id = $1`, [id]);
      expect((await q(`select count(*)::int as n from comanda_item where comanda_id = $1 and produto_id is not null`, [comanda]))[0].n).toBe(1);
      await q(`update pedido_externo set status = 'despachado' where id = $1`, [id]);
      const saidas = async () =>
        (await q(`select coalesce(sum(quantidade), 0)::numeric as q from movimento_estoque where tenant_id = $1 and item_id = $2 and ref_tipo = 'venda' and ref_id = $3`, [t, lata, comanda]))[0].q;
      const status = async () => (await q(`select status from pedido_externo where id = $1`, [id]))[0].status;

      // 1º aviso de "concluído": a baixa cai — o pedido NÃO conclui e o aviso não é confirmado (o canal repete).
      await expect(s.refletirStatusExterno(t, 'ifood', ext, 'concluido')).rejects.toThrow(/não foi concluído/);
      expect({ status: await status(), saida: Number(await saidas()) }).toEqual({ status: 'despachado', saida: 0 });
      // A repetição do canal: conclui, com a saída — uma vez só.
      expect(await s.refletirStatusExterno(t, 'ifood', ext, 'concluido')).toBe('aplicado');
      expect({ status: await status(), saida: Number(await saidas()) }).toEqual({ status: 'concluido', saida: 3 });
      expect(await s.refletirStatusExterno(t, 'ifood', ext, 'concluido')).toBe('ignorado');
      expect(Number(await saidas())).toBe(3);
    });
  }

  it('EST-R2-07: o fechamento do pedido recusa o produto que acabou de esgotar, antes de a pausa ser gravada', async () => {
    const { t, loja, estoque, lata, cat, prod, cardapio } = await revenda('checkout esgotado', 1);
    const semControle = await inserir('produto', { tenant_id: t, nome: 'Água sem controle', categoria_id: cat, preco_venda: '3' });
    const cfg = { tenantId: t, unidadeId: loja };
    // Com saldo 1, fecha (e o cache de 30 s guarda o saldo 1).
    await expect(cardapio.conferirProdutosDoPedido(cfg, [{ produtoId: prod }])).resolves.toBeTruthy();
    // A última lata sai (venda no balcão) — o recálculo da pausa ainda não rodou (espera 1,5 s para juntar as baixas).
    await estoque.createMovimento(t, { itemId: lata, tipo: 'saida', quantidade: 1 } as any, loja, ator);
    await expect(cardapio.conferirProdutosDoPedido(cfg, [{ produtoId: prod }])).rejects.toThrow(/sem estoque/);
    // O produto que não controla estoque segue fechando.
    await expect(cardapio.conferirProdutosDoPedido(cfg, [{ produtoId: semControle }])).resolves.toBeTruthy();
  });

  it('EST-R2-08: o recálculo antigo, terminando por último, não pausa de novo o produto já reposto', async () => {
    const { t, loja, estoque, lata, cardapio, pausado } = await revenda('recalculo antigo', 1);
    await cardapio.sincronizarEsgotados(t);
    expect(await pausado()).toBe(false);
    await estoque.createMovimento(t, { itemId: lata, tipo: 'saida', quantidade: 1 } as any, loja, ator); // saldo 0
    // O recálculo A lê saldo 0 e a gravação da pausa dele demora; no meio, a reposição entra e o recálculo B roda.
    await gatilho('produto_pausa_estoque', t, 'new.pausado', 'perform pg_sleep(1.2);');
    const a = cardapio.recalcularPausa(t);
    await dormir(400);
    await estoque.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 5 } as any, loja, ator); // saldo 5
    const b = cardapio.recalcularPausa(t);
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(await pausado()).toBe(false); // antes: pausado com 5 latas no estoque
  });

  it('EST-R2-16: duas ligações de ficha ao mesmo tempo não passam do limite de 3 níveis — a segunda confere com a primeira', async () => {
    const t = await empresa('teste ficha concorrente');
    const fichas = new FichasService(db);
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha de teste', 'kg', 5) returning id`, [t]);
    const deItem = [{ insumoNome: 'Farinha de teste', itemId: item, quantidade: 1, unidade: 'kg', custoUnitario: 5 }];
    const criar = async (nome: string, sub?: string) =>
      (await fichas.create(t, {
        nome,
        rendimento: 1,
        rendimentoUnidade: 'porção',
        ingredientes: sub ? [{ insumoNome: nome, subFichaId: sub, quantidade: 1, unidade: 'porção' }] : deItem,
      } as any)) as any;
    const d = await criar('D');
    const c = await criar('C');
    const b = await criar('B');
    await criar('A', b.id); // A → B
    // A ligação C → D grava devagar; B → C chega no meio. Sozinha, cada uma cabe (A→B→C e C→D); juntas: A→B→C→D.
    await gatilho('ficha_ingrediente', t, `new.sub_ficha_id = '${d.id}'::uuid`, 'perform pg_sleep(1.2);');
    const cd = fichas.addIngrediente(t, c.id, { insumoNome: 'D', subFichaId: d.id, quantidade: 1, unidade: 'porção' } as any);
    await dormir(400);
    const bc = fichas.addIngrediente(t, b.id, { insumoNome: 'C', subFichaId: c.id, quantidade: 1, unidade: 'porção' } as any);
    const [r1, r2] = await Promise.allSettled([cd, bc]);
    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected'); // antes: as duas passavam
    expect(String((r2 as PromiseRejectedResult).reason?.message)).toMatch(/até 3 níveis/);
    const [{ n }] = await q(
      `with recursive cadeia(ficha, nivel) as (
         select ft.id, 1 from ficha_tecnica ft where ft.tenant_id = $1 and ft.deleted_at is null
         union all
         select fi.sub_ficha_id, cadeia.nivel + 1 from cadeia
           join ficha_ingrediente fi on fi.ficha_id = cadeia.ficha and fi.sub_ficha_id is not null and fi.deleted_at is null
          where cadeia.nivel < 10)
       select max(nivel)::int as n from cadeia`,
      [t],
    );
    expect(n).toBeLessThanOrEqual(3);
  });

  it('EST-R2-17: a falha ao gravar o alerta não deixa a pausa sem alerta — a nova tentativa grava as duas', async () => {
    const { t, cardapio, pausado } = await revenda('alerta falha', 0);
    // A 1ª gravação do alerta desta empresa cai (a sequência não volta no rollback: só a 1ª).
    await q(`create sequence if not exists teste_estb_falha_${sfx}`);
    await gatilho('alerta_estoque', t, `nextval('teste_estb_falha_${sfx}') = 1`, `raise exception 'falha de teste ao gravar o alerta';`);
    await expect(cardapio.sincronizarEsgotados(t)).rejects.toThrow(/falha de teste/);
    expect(await pausado()).toBe(false); // a pausa voltou junto com o alerta
    await cardapio.sincronizarEsgotados(t); // a nova tentativa
    expect(await pausado()).toBe(true);
    const [{ n }] = await q(`select count(*)::int as n from alerta_estoque where tenant_id = $1 and tipo = 'produto_esgotado' and resolvido_em is null`, [t]);
    expect(n).toBe(1); // antes: 0 — a pausa já estava gravada e a nova tentativa não via "virou esgotado"
  });
});
