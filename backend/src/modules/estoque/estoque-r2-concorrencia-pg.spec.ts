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
  // Os avisos do recálculo ficam guardados: o EST-R2-08 os põe no `expect`, e a falha mostra o MOTIVO no diff (no CI de 01/12
  // só se via `[false, true]` — o logger era mudo).
  const avisos: string[] = [];
  const log = { warn: (m: any) => avisos.push(String(m)), log: () => undefined, error: (m: any) => avisos.push(String(m)), debug: () => undefined };
  const sfx = randomUUID().replace(/-/g, '').slice(0, 10);
  const gatilhos: { tabela: string; nome: string }[] = [];
  const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const edgeAntes = process.env.EDGE_MODE;
  const ttlAntes = process.env.CARDAPIO_ESTOQUE_TTL_MS;

  /** Um gatilho BEFORE INSERT só da empresa `t`: `corpo` é o PL/pgSQL que roda quando `quando` vale. */
  async function gatilho(tabela: string, t: string, quando: string, corpo: string) {
    const nome = `teste_estb_${tabela}_${sfx}_${gatilhos.length}`.slice(0, 63); // um por chamada: a mesma tabela pode ter dois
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

  // Conferência da R2 (30/11/2026): faltava CONFERIR A VERSÃO — a 2ª edição esperava a 1ª e gravava por cima sem avisar.
  it('EST-R2-05: duas edições do combo a partir da MESMA leitura — a 2ª recebe 409 e fica a composição da 1ª', async () => {
    const t = await empresa('teste combo versao');
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Combos' });
    const lata = await inserir('produto', { tenant_id: t, nome: 'Lata', categoria_id: cat, preco_venda: '6' });
    const outro = await inserir('produto', { tenant_id: t, nome: 'Batata', categoria_id: cat, preco_venda: '9' });
    const combo = await inserir('produto', { tenant_id: t, nome: 'Combo', categoria_id: cat, preco_venda: '20', tipo: 'combo' });
    await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade) values ($1, $2, $3, 1)`, [t, combo, lata]);
    const produtos = new (ProdutoService as any)(db, auditoria, flash, new FichasService(db)) as ProdutoService;
    // As duas telas leram o produto ANTES de qualquer uma salvar: a mesma versão (o `updatedAt` em JSON, como a tela recebe).
    const versao = JSON.parse(JSON.stringify((await q(`select updated_at from produto where id = $1`, [combo]))[0].updated_at));
    await gatilho('produto_combo_item', t, 'new.quantidade = 2', 'perform pg_sleep(1.2);');
    const vivos = async () =>
      (await q(`select componente_produto_id::text as c, quantidade::int as q from produto_combo_item
                 where combo_produto_id = $1 and deleted_at is null order by quantidade`, [combo])) as { c: string; q: number }[];
    const a = produtos.atualizar(t, combo, { combo: [{ componenteProdutoId: lata, quantidade: 2 }], versao } as any);
    await dormir(400);
    const b = produtos.atualizar(t, combo, { combo: [{ componenteProdutoId: outro, quantidade: 4 }], versao } as any);
    const [ra, rb] = await Promise.allSettled([a, b]);
    expect(ra.status).toBe('fulfilled');
    expect(rb.status).toBe('rejected'); // antes: as duas "salvas" e ficava a da 2ª, sem aviso para a 1ª pessoa
    expect((rb as PromiseRejectedResult).reason?.status).toBe(409);
    expect(await vivos()).toEqual([{ c: lata, q: 2 }]);
    // Quem leu DEPOIS (a versão nova) salva normalmente.
    const nova = JSON.parse(JSON.stringify((await q(`select updated_at from produto where id = $1`, [combo]))[0].updated_at));
    await produtos.atualizar(t, combo, { combo: [{ componenteProdutoId: outro, quantidade: 3 }], versao: nova } as any);
    expect(await vivos()).toEqual([{ c: outro, q: 3 }]);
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

  // DP-01 da conferência da R2 (30/11/2026): a conclusão MANUAL (painel, entregador, KDS do despacho, "Receber") não segura a
  // entrega por causa do estoque e deixava a falha da baixa só no log — nada a refazia, e o "concluído" do canal que chegava
  // depois era "já concluído".
  async function concluidoSemBaixa(nome: string, canal = 'ifood') {
    const { t, lata } = await revenda(nome, 10);
    const ext = `${canal}-` + randomUUID();
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, total, itens)
       values ($1, $4, $2, 'entrega', 'novo', 15, $3::jsonb) returning id`,
      [t, ext, JSON.stringify([{ descricao: `Refri ${nome}`, quantidade: 3, precoUnitario: 5 }]), canal],
    );
    const s = delivery('antes'); // a 1ª baixa cai
    await s.aceitar(t, null, id);
    const [{ comanda_id: comanda }] = await q(`select comanda_id::text from pedido_externo where id = $1`, [id]);
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [id]);
    await s.avancar(t, id); // o painel conclui: a entrega não espera o estoque
    const saidas = async () =>
      Number((await q(`select coalesce(sum(quantidade), 0)::numeric as q from movimento_estoque where tenant_id = $1 and item_id = $2 and ref_tipo = 'venda' and ref_id = $3`, [t, lata, comanda]))[0].q);
    expect((await q(`select status from pedido_externo where id = $1`, [id]))[0].status).toBe('concluido');
    expect(await saidas()).toBe(0);
    return { t, id, ext, s, saidas };
  }

  it('DP-01: a baixa que falhou na conclusão pelo painel é refeita pela rotina — uma saída só, e a volta seguinte não baixa de novo', async () => {
    const { t, id, s, saidas } = await concluidoSemBaixa('dp01 rotina');
    // Carregada aqui (não no topo): a prova contra o código de antes compila o resto da spec sem a rotina nova.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { BaixaDoConcluidoProcessor } = require('../delivery/baixa-do-concluido.processor');
    const rotina = new BaixaDoConcluidoProcessor(db, s);
    (rotina as any).logger = log;
    expect(await rotina.processar([t])).toBe(0); // concluído agora: a baixa da própria conclusão ainda pode estar rodando
    await q(`update pedido_externo set concluido_em = now() - interval '10 minutes' where id = $1`, [id]);
    expect(await rotina.processar([t])).toBe(1);
    expect(await saidas()).toBe(3);
    expect(await rotina.processar([t])).toBe(0);
    expect(await saidas()).toBe(3);
  });

  // EST-R2-06 (reteste da rodada 3): o caminho do auditor — o pedido do CARDÁPIO (canal próprio: nenhum aviso do canal chega
  // depois) concluído pelo painel com a baixa falhando. A rotina cobre: a saída entra uma vez, e o painel nunca segurou a entrega.
  it('EST-R2-06 (R3): o pedido do CARDÁPIO concluído pelo painel com a baixa falhada — a rotina refaz a saída (uma vez)', async () => {
    const { t, id, s, saidas } = await concluidoSemBaixa('r3 cardapio', 'cardapio');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { BaixaDoConcluidoProcessor } = require('../delivery/baixa-do-concluido.processor');
    const rotina = new BaixaDoConcluidoProcessor(db, s);
    (rotina as any).logger = log;
    await q(`update pedido_externo set concluido_em = now() - interval '10 minutes' where id = $1`, [id]);
    expect(await rotina.processar([t])).toBe(1);
    expect(await saidas()).toBe(3);
    expect(await rotina.processar([t])).toBe(0);
    expect(await saidas()).toBe(3);
  });

  it('DP-01: o "concluído" do canal depois da conclusão pelo painel com a baixa falhada refaz a baixa (uma saída)', async () => {
    const { t, ext, s, saidas } = await concluidoSemBaixa('dp01 canal');
    expect(await s.refletirStatusExterno(t, 'ifood', ext, 'concluido')).toBe('ignorado');
    expect(await saidas()).toBe(3); // antes: 0 para sempre
    expect(await s.refletirStatusExterno(t, 'ifood', ext, 'concluido')).toBe('ignorado');
    expect(await saidas()).toBe(3);
  });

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

  // Conferência da R2 (30/11/2026): "retestar a segunda loja" — o teste acima monta uma loja só.
  it('EST-R2-07: com DUAS lojas, o produto que esgotou na loja A é recusado em A e fecha em B; com o servidor de A ligado, quem decide é ele', async () => {
    const t = await empresa('checkout duas lojas');
    const a = await inserir('unidade', { tenant_id: t, nome: 'Loja A' });
    const b = await inserir('unidade', { tenant_id: t, nome: 'Loja B' });
    const eventos = new EventEmitter2();
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const lata = ((await estoque.createItem(t, { nome: 'Lata duas lojas', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas' });
    const prod = await inserir('produto', { tenant_id: t, nome: 'Refri duas lojas', categoria_id: cat, preco_venda: '6', item_id: lata, item_fator: '1', controla_estoque: true });
    for (const loja of [a, b]) await estoque.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 1 } as any, loja, ator);
    const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
    (cardapio as any).logger = log;
    const fechar = (loja: string) => cardapio.conferirProdutosDoPedido({ tenantId: t, unidadeId: loja }, [{ produtoId: prod }]);
    await expect(fechar(a)).resolves.toBeTruthy();
    await expect(fechar(b)).resolves.toBeTruthy();
    // A última lata da loja A sai; o recálculo da pausa ainda não rodou.
    await estoque.createMovimento(t, { itemId: lata, tipo: 'saida', quantidade: 1 } as any, a, ator);
    await expect(fechar(a)).rejects.toThrow(/sem estoque/);
    await expect(fechar(b)).resolves.toBeTruthy(); // a loja B ainda tem a dela
    // A loja A com o servidor ligado: o ledger daqui pode estar atrasado — quem decide é a pausa que o servidor grava.
    // A tabela de verdade (outra spec pode tê-la criado no banco dividido do CI) tem `equipamento_id`; a desta spec, não.
    const comEquipamento =
      (await q(`select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'edge_status' and column_name = 'equipamento_id'`)).length > 0;
    await q(
      comEquipamento
        ? `insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values (gen_random_uuid(), $1, $2, now())`
        : `insert into edge_status (tenant_id, unidade_id, recebido_em) values ($1, $2, now())`,
      [t, a],
    );
    await expect(fechar(a)).resolves.toBeTruthy();
  });

  it('EST-R2-07: no servidor da loja o recálculo da pausa espera menos depois de uma baixa (a janela do fechamento na nuvem encurta)', async () => {
    const { t, cardapio } = await revenda('espera no servidor', 1);
    const c: any = cardapio;
    const chamadas: number[] = [];
    const inicio = Date.now();
    c.recalcularPausa = async () => {
      chamadas.push(Date.now() - inicio);
      return true;
    };
    const antes = process.env.EDGE_MODE;
    process.env.EDGE_MODE = 'true';
    try {
      c.onEstoqueBaixado({ tenantId: t });
    } finally {
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
    const espera = Number((CardapioService as any).ESPERA_NO_SERVIDOR_DA_LOJA_MS ?? 300);
    await dormir(espera + 300);
    expect(chamadas.length).toBe(1); // na nuvem seriam 1,5 s
    expect(espera).toBeLessThan(CardapioService.ESPERA_DO_RECALCULO_MS);
  });

  it('EST-R2-08: o recálculo antigo, terminando por último, não pausa de novo o produto já reposto', async () => {
    avisos.length = 0;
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
    // Com os avisos junto: se um recálculo cair, o diff diz por quê.
    expect({ resultado: await Promise.all([a, b]), avisos }).toEqual({ resultado: [true, true], avisos: expect.any(Array) });
    expect(await pausado()).toBe(false); // antes: pausado com 5 latas no estoque
  });

  // 01/12/2026: o EST-R2-08 caiu no CI com `[false, true]` — o recálculo A derrubado. O banco do CI é dividido e outras specs
  // reaplicam migrations: quem trava as mesmas tabelas na ordem contrária fecha um IMPASSE, e o Postgres derruba uma das
  // transações (40P01). Aqui o impasse é montado só com travas da empresa do teste (nada da tabela inteira): outra conexão trava
  // o alerta aberto da loja ANTES; o recálculo lê, grava a pausa e para no alerta, esperando a outra; a outra pede a vez da
  // empresa (que o recálculo segura) e fecha o ciclo. Quem esperou primeiro — o recálculo — é derrubado. Antes: `false`, e a
  // nova tentativa só em 30 s (a loja ficava esse tempo vendendo o produto esgotado); agora repete na hora (V93).
  it('EST-R2-08: o recálculo derrubado num impasse repete na hora, sem esperar a nova tentativa de 30 s', async () => {
    avisos.length = 0;
    const { t, loja, estoque, lata, cardapio, pausado } = await revenda('recalculo impasse', 1);
    await cardapio.sincronizarEsgotados(t);
    await estoque.createMovimento(t, { itemId: lata, tipo: 'saida', quantidade: 1 } as any, loja, ator); // saldo 0
    await inserir('alerta_estoque', { tenant_id: t, unidade_id: loja, tipo: 'produto_esgotado', titulo: 'aberto antes', prioridade: 'alta' });
    const outra = await pool.connect();
    try {
      await outra.query('begin');
      const pidOutra = (await outra.query('select pg_backend_pid() as p')).rows[0].p;
      await outra.query(`select id from alerta_estoque where tenant_id = $1 and tipo = 'produto_esgotado' for update`, [t]);
      const a = cardapio.recalcularPausa(t);
      // Fecha o ciclo só com o recálculo JÁ preso atrás da outra (V72): ele esperou primeiro, a checagem dele roda primeiro e
      // é ele quem cai — e bem antes de 1 s (o `deadlock_timeout`), senão a checagem dele passa sem ciclo e cai a outra.
      let preso = false;
      for (let i = 0; i < 100 && !preso; i++) {
        preso = (await q(`select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pidOutra])).length > 0;
        if (!preso) await dormir(20);
      }
      expect(preso).toBe(true);
      await outra.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`pausa-estoque:${t}`]);
      await outra.query('commit');
      expect({ resultado: await a, avisos }).toEqual({ resultado: true, avisos: [expect.stringContaining('impasse na tentativa 1')] });
    } finally {
      await outra.query('rollback').catch(() => undefined);
      outra.release();
    }
    expect(await pausado()).toBe(true); // o saldo é 0: a pausa gravada pela tentativa que repetiu
  });

  // DP-07 da conferência da R2 (30/11/2026): a transação do recálculo segura uma conexão enquanto espera a vez e lia as lojas, o
  // servidor da loja e o saldo por OUTRAS conexões do pool — com recálculos juntos em número igual ao do pool, todos esperavam
  // uma conexão que nenhum soltava e a API parava.
  it('DP-07: o recálculo da pausa usa só a conexão da transação — três empresas juntas num pool de 2 conexões terminam', async () => {
    const nomeApp = `dp07-${sfx}`;
    const poolPequeno = new Pool({ connectionString: URL_PG, max: 2, application_name: nomeApp });
    // O `finally` derruba as conexões deste pool (no código antigo elas ficam presas): a conexão OCIOSA derrubada vira um evento
    // 'error' do pool — sem ouvinte, o jest o acusava como "Unhandled error" (57P01) no teste SEGUINTE, por temporização.
    poolPequeno.on('error', () => undefined);
    const dbPequeno = drizzle(poolPequeno, { schema }) as any;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    try {
      const casos = await Promise.all(['dp07 a', 'dp07 b', 'dp07 c'].map((n) => revenda(n, 0)));
      const recalculos = casos.map((c) => {
        const s = new CardapioService(dbPequeno, u, u, u, u, u, new EventEmitter2(), flash);
        (s as any).logger = log;
        return s.sincronizarEsgotados(c.t);
      });
      const travou = new Promise((_, rej) => {
        prazo = setTimeout(() => rej(new Error('o pool travou: os recálculos esperam conexão')), 15_000);
      });
      await Promise.race([Promise.all(recalculos), travou]);
      for (const c of casos) expect(await c.pausado()).toBe(true);
    } finally {
      if (prazo) clearTimeout(prazo);
      // No código antigo as conexões ficam presas: derruba as deste pool para ele poder fechar.
      await q(`select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1`, [nomeApp]).catch(() => undefined);
      await poolPequeno.end().catch(() => undefined);
    }
  });

  it('DP-07: o recálculo não lê o cache — o saldo velho que volta ao cache depois da limpeza não pausa o produto reposto', async () => {
    const { t, loja, estoque, lata, cardapio, pausado } = await revenda('cache velho', 1);
    await estoque.createMovimento(t, { itemId: lata, tipo: 'saida', quantidade: 1 } as any, loja, ator); // saldo 0
    await (cardapio as any).mapasEstoque(t, loja); // o cache guarda o saldo 0
    await estoque.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 5 } as any, loja, ator); // saldo 5
    // Uma leitura começada antes da limpeza devolve o saldo velho ao cache logo depois dela: aqui, a limpeza não limpa.
    (cardapio as any).invalidarEstoque = () => undefined;
    await cardapio.sincronizarEsgotados(t);
    expect(await pausado()).toBe(false); // antes: pausado com 5 latas, pelo saldo 0 do cache
  });

  it('DP-07: a leitura do cache começada ANTES da limpeza não o repovoa com o saldo velho', async () => {
    const { t, loja, cardapio } = await revenda('geracao do cache', 1);
    const c: any = cardapio;
    const dbReal = c.db;
    let soltar!: () => void;
    const portao = new Promise<void>((r) => (soltar = r));
    c.db = { execute: async (...a: any[]) => { await portao; return dbReal.execute(...a); } };
    const leitura = c.mapasEstoque(t, loja); // começou a ler...
    c.invalidarEstoque(t); // ...a reposição limpou o cache no meio...
    soltar();
    await leitura; // ...e a leitura velha termina depois
    c.db = dbReal;
    expect(c.cacheEstoque.has(`${t}|${loja}`)).toBe(false); // antes: o saldo velho voltava ao cache por 30 s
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

  // Conferência da R2 (30/11/2026): a trava já valia na criação e na edição, mas só o acréscimo tinha teste de corrida. A tela
  // de ficha salva pela EDIÇÃO (`PATCH /fichas/:id`, os ingredientes trocados por inteiro) — é o cenário do relatório.
  async function fichasDeTeste(nome: string) {
    const t = await empresa(nome);
    const fichas = new FichasService(db);
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha de teste', 'kg', 5) returning id`, [t]);
    const deItem = [{ insumoNome: 'Farinha de teste', itemId: item, quantidade: 1, unidade: 'kg', custoUnitario: 5 }];
    const sub = (nome: string, id: string) => [{ insumoNome: nome, subFichaId: id, quantidade: 1, unidade: 'porção' }];
    const criar = async (nome: string, subDe?: string) =>
      (await fichas.create(t, { nome, rendimento: 1, rendimentoUnidade: 'porção', ingredientes: subDe ? sub(nome, subDe) : deItem } as any)) as any;
    const niveis = async () =>
      (
        await q(
          `with recursive cadeia(ficha, nivel) as (
             select ft.id, 1 from ficha_tecnica ft where ft.tenant_id = $1 and ft.deleted_at is null
             union all
             select fi.sub_ficha_id, cadeia.nivel + 1 from cadeia
               join ficha_ingrediente fi on fi.ficha_id = cadeia.ficha and fi.sub_ficha_id is not null and fi.deleted_at is null
              where cadeia.nivel < 10)
           select max(nivel)::int as n from cadeia`,
          [t],
        )
      )[0].n as number;
    return { t, fichas, item, sub, criar, niveis };
  }

  it('EST-R2-16: duas EDIÇÕES de ficha ao mesmo tempo (PATCH, os ingredientes trocados) — a segunda confere com a primeira e é recusada', async () => {
    const { t, fichas, sub, criar, niveis } = await fichasDeTeste('teste ficha edicao concorrente');
    const d = await criar('D');
    const c = await criar('C');
    const b = await criar('B');
    await criar('A', b.id); // A → B
    // A edição de B (passa a usar C) grava devagar; a edição de C (passa a usar D) chega no meio. Sozinha, cada uma cabe.
    await gatilho('ficha_ingrediente', t, `new.sub_ficha_id = '${c.id}'::uuid`, 'perform pg_sleep(1.2);');
    const bc = fichas.update(t, b.id, { ingredientes: sub('C', c.id) } as any);
    await dormir(400);
    const cd = fichas.update(t, c.id, { ingredientes: sub('D', d.id) } as any);
    const [r1, r2] = await Promise.allSettled([bc, cd]);
    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected');
    expect(String((r2 as PromiseRejectedResult).reason?.message)).toMatch(/até 3 níveis/);
    expect(await niveis()).toBeLessThanOrEqual(3);
  });

  it('EST-R2-16: a CRIAÇÃO de ficha com sub-receita ao mesmo tempo que outra ligação aprofunda a cadeia — a segunda é recusada', async () => {
    const { t, fichas, sub, criar, niveis } = await fichasDeTeste('teste ficha criacao concorrente');
    const c = await criar('C');
    const b = await criar('B');
    const a = await criar('A', b.id); // A → B
    // A criação de X (X → A → B) grava devagar; a ligação B → C (A → B → C) chega no meio. Juntas: X → A → B → C.
    await gatilho('ficha_ingrediente', t, `new.sub_ficha_id = '${a.id}'::uuid`, 'perform pg_sleep(1.2);');
    const x = fichas.create(t, { nome: 'X', rendimento: 1, rendimentoUnidade: 'porção', ingredientes: sub('A', a.id) } as any);
    await dormir(400);
    const bc = fichas.addIngrediente(t, b.id, { insumoNome: 'C', subFichaId: c.id, quantidade: 1, unidade: 'porção' } as any);
    const [r1, r2] = await Promise.allSettled([x, bc]);
    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected');
    expect(String((r2 as PromiseRejectedResult).reason?.message)).toMatch(/até 3 níveis/);
    expect(await niveis()).toBeLessThanOrEqual(3);
  });

  // DP-08 da conferência da R2: ligar o produto à ficha que o FAZ ("feito na loja") conferia o ciclo sem a trava das fichas.
  it('DP-08: pôr o "Molho" na ficha F enquanto outra pessoa liga o Molho a ser feito por F — a segunda é recusada (sem ciclo)', async () => {
    const { t, fichas, item } = await fichasDeTeste('teste ficha feito na loja');
    const [{ id: molho }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Molho de teste', 'kg', 8) returning id`, [t]);
    const f = (await fichas.create(t, {
      nome: 'F',
      rendimento: 1,
      rendimentoUnidade: 'kg',
      ingredientes: [{ insumoNome: 'Farinha de teste', itemId: item, quantidade: 1, unidade: 'kg', custoUnitario: 5 }],
    } as any)) as any;
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    // A edição de F (passa a usar o Molho) grava devagar; a ligação "o Molho é feito por F" chega no meio.
    await gatilho('ficha_ingrediente', t, `new.item_id = '${molho}'::uuid`, 'perform pg_sleep(1.2);');
    const usar = fichas.update(t, f.id, { ingredientes: [{ insumoNome: 'Molho de teste', itemId: molho, quantidade: 1, unidade: 'kg', custoUnitario: 8 }] } as any);
    await dormir(400);
    const ligar = estoque.updateItem(t, molho, { fichaId: f.id } as any, null, ator);
    const [r1, r2] = await Promise.allSettled([usar, ligar]);
    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected'); // antes: as duas passavam e o ciclo F → Molho → F ficava gravado
    expect(String((r2 as PromiseRejectedResult).reason?.message)).toMatch(/feito dele mesmo/);
    const [{ ficha_id }] = await q(`select ficha_id from item_estoque where id = $1`, [molho]);
    expect(ficha_id).toBeNull();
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

  // ── Auditoria do Estoque, RODADA 3 (30/11/2026) ──────────────────────────────────────────────────────────────────────────
  function vendasDeTeste() {
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    return new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  }
  /** O combo "Dupla" com dois ramos que usam o MESMO subcombo "Kit" (3 latas); 12 latas e 16 sucos no estoque. */
  async function comboDeDoisRamos(nome: string) {
    const t = await empresa(nome);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    const itemLata = ((await estoque.createItem(t, { nome: 'Lata R3', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const itemSuco = ((await estoque.createItem(t, { nome: 'Suco R3', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: itemLata, tipo: 'entrada', quantidade: 12 } as any, loja, ator);
    await estoque.createMovimento(t, { itemId: itemSuco, tipo: 'entrada', quantidade: 16 } as any, loja, ator);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Combos' });
    const lata = await inserir('produto', { tenant_id: t, nome: 'Lata', categoria_id: cat, preco_venda: '6', item_id: itemLata, item_fator: '1', controla_estoque: true });
    const suco = await inserir('produto', { tenant_id: t, nome: 'Suco', categoria_id: cat, preco_venda: '6', item_id: itemSuco, item_fator: '1', controla_estoque: true });
    const kit = await inserir('produto', { tenant_id: t, nome: 'Kit', categoria_id: cat, preco_venda: '15', tipo: 'combo', controla_estoque: true });
    const meio = await inserir('produto', { tenant_id: t, nome: 'Meio', categoria_id: cat, preco_venda: '15', tipo: 'combo', controla_estoque: true });
    const dupla = await inserir('produto', { tenant_id: t, nome: 'Dupla', categoria_id: cat, preco_venda: '30', tipo: 'combo', controla_estoque: true });
    const kitLatas = await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kit, componente_produto_id: lata, quantidade: 3 });
    // Dois ramos: o Kit direto e o Kit dentro do "Meio" — a mesma composição nas duas ocorrências.
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: meio, componente_produto_id: kit, quantidade: 1 });
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: dupla, componente_produto_id: kit, quantidade: 1 });
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: dupla, componente_produto_id: meio, quantidade: 1 });
    return { t, loja, lata, suco, kit, dupla, kitLatas, itemLata, itemSuco };
  }

  it('EST-R2-05 (R3): a DISPONIBILIDADE do combo lida durante a troca do subcombo (3 latas → 4 sucos) é a de um retrato só: 2', async () => {
    const { t, suco, kit, dupla, kitLatas } = await comboDeDoisRamos('disponibilidade combo');
    const vendas = vendasDeTeste();
    expect((await vendas.disponibilidadeProduto(t, dupla)).disponivel).toBe(2); // 12 latas / 6
    // A troca do Kit (3 latas → 4 sucos) confirma NO MEIO da leitura da árvore: depois que a 1ª ocorrência do Kit foi lida.
    const acumular = (vendas as any).acumularProduto.bind(vendas);
    let kitsLidos = 0;
    (vendas as any).acumularProduto = async (tx: any, tenantId: string, p: any, ...resto: any[]) => {
      const r = await acumular(tx, tenantId, p, ...resto);
      if (p.id === kit && ++kitsLidos === 1) {
        await q(`update produto_combo_item set deleted_at = now() where id = $1`, [kitLatas]);
        await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kit, componente_produto_id: suco, quantidade: 4 });
      }
      return r;
    };
    expect((await vendas.disponibilidadeProduto(t, dupla)).disponivel).toBe(2); // antes: 4 (3 latas de um ramo + 4 sucos do outro)
    (vendas as any).acumularProduto = acumular;
    expect((await vendas.disponibilidadeProduto(t, dupla)).disponivel).toBe(2); // depois da troca: 16 sucos / 8
  });

  it('EST-R3-02: o cancelamento com 1 de 2 combos perdido lança o que a VENDA baixou (3 latas), não a composição de agora (4 sucos)', async () => {
    const { t, loja, lata, suco, kit, kitLatas, itemLata, itemSuco } = await comboDeDoisRamos('perda pelo registrado');
    const comanda = await inserir('comanda', { tenant_id: t, unidade_id: loja, status: 'fechada' });
    const item = await inserir('comanda_item', { tenant_id: t, comanda_id: comanda, produto_id: kit, descricao: 'Kit', quantidade: 2, preco_unitario: 15 });
    // A venda baixou 6 latas (2 kits × 3) — a saída registrada.
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, ref_tipo, ref_id, data)
             values ($1, $2, $3, 'saida', 6, 'venda', 'venda', $4, current_date)`, [t, loja, itemLata, comanda]);
    // Depois o Kit passou a ter 4 sucos.
    await q(`update produto_combo_item set deleted_at = now() where id = $1`, [kitLatas]);
    await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kit, componente_produto_id: suco, quantidade: 4 });
    void lata;
    const vendas = vendasDeTeste();
    const { SO_INGREDIENTES } = await import('../../common/embalagem-da-ficha');
    const r = await vendas.registrarPerda(t, comanda, [{ comandaItemId: item, quantidade: 1 }] as any, { venda: SO_INGREDIENTES, atorId: null, rotulo: 'Venda do balcão' });
    expect(r.itens).toBe(1);
    const perdas = await q(
      `select item_id::text as item, sum(quantidade)::float8 as q from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' group by item_id`,
      [t],
    );
    expect(perdas).toEqual([{ item: itemLata, q: 3 }]); // antes: 4 sucos
    expect(perdas.some((p: any) => p.item === itemSuco)).toBe(false);
  });

  it('EST-R3-02 (controle): sem saída registrada (cancelado ainda na cozinha), a perda segue a composição de agora', async () => {
    const { t, loja, kit, itemLata } = await comboDeDoisRamos('perda sem registro');
    const comanda = await inserir('comanda', { tenant_id: t, unidade_id: loja, status: 'fechada' });
    const item = await inserir('comanda_item', { tenant_id: t, comanda_id: comanda, produto_id: kit, descricao: 'Kit', quantidade: 2, preco_unitario: 15 });
    const { SO_INGREDIENTES } = await import('../../common/embalagem-da-ficha');
    await vendasDeTeste().registrarPerda(t, comanda, [{ comandaItemId: item, quantidade: 1 }] as any, { venda: SO_INGREDIENTES, atorId: null, rotulo: 'x' });
    const perdas = await q(`select item_id::text as item, sum(quantidade)::float8 as q from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' group by item_id`, [t]);
    expect(perdas).toEqual([{ item: itemLata, q: 3 }]);
  });

  it('EST-R2-07 (R3): a ficha editada (o insumo com saldo 3 trocado por um com saldo 0) é recusada no fechamento mesmo com o mapa no cache', async () => {
    const t = await empresa('ficha editada cache');
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const eventos = new EventEmitter2();
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const comSaldo = ((await estoque.createItem(t, { nome: 'Molho com saldo', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const semSaldo = ((await estoque.createItem(t, { nome: 'Molho sem saldo', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: comSaldo, tipo: 'entrada', quantidade: 3 } as any, loja, ator);
    const ficha = await inserir('ficha_tecnica', { tenant_id: t, nome: 'Lanche' });
    const ing = await inserir('ficha_ingrediente', { tenant_id: t, ficha_id: ficha, item_id: comSaldo, insumo_nome: 'Molho com saldo', quantidade: 1 });
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Lanches' });
    const prod = await inserir('produto', { tenant_id: t, nome: 'Lanche da casa', categoria_id: cat, preco_venda: '20', ficha_id: ficha, controla_estoque: true });
    const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
    (cardapio as any).logger = log;
    const fechar = () => cardapio.conferirProdutosDoPedido({ tenantId: t, unidadeId: loja }, [{ produtoId: prod }]);
    await expect(fechar()).resolves.toBeTruthy(); // o mapa da ficha (com o molho de saldo 3) vai ao cache de 30 s
    await (cardapio as any).mapasEstoque(t, loja); // e o cache do menu também
    // A ficha é editada (sem passar pelo cardápio, como a edição em outra instância): o molho vira o de saldo 0.
    await q(`update ficha_ingrediente set deleted_at = now() where id = $1`, [ing]);
    await inserir('ficha_ingrediente', { tenant_id: t, ficha_id: ficha, item_id: semSaldo, insumo_nome: 'Molho sem saldo', quantidade: 1 });
    await expect(fechar()).rejects.toThrow(/sem estoque/); // antes: aceitava enquanto o mapa estava no cache
  });

  it('EST-R3-03: cardápio da REDE (sem loja) — A com −10 e B com 9: fecha (B tem); A 0 e B 0: recusa; A −10 e B 0: recusa', async () => {
    const t = await empresa('rede negativo');
    const a = await inserir('unidade', { tenant_id: t, nome: 'Loja A' });
    const b = await inserir('unidade', { tenant_id: t, nome: 'Loja B' });
    const eventos = new EventEmitter2();
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const item = ((await estoque.createItem(t, { nome: 'Lata da rede', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas' });
    const prod = await inserir('produto', { tenant_id: t, nome: 'Refri da rede', categoria_id: cat, preco_venda: '6', item_id: item, item_fator: '1', controla_estoque: true });
    const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
    (cardapio as any).logger = log;
    const saldoEm = async (loja: string, alvo: number) => {
      const [{ s }] = await q(
        `select coalesce(sum(case tipo when 'saida' then -quantidade else quantidade end), 0)::float8 s from movimento_estoque where item_id = $1 and unidade_id = $2`,
        [item, loja],
      );
      if (alvo !== s)
        await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', $4, 'teste', current_date)`, [t, loja, item, alvo - s]);
    };
    const fecharNaRede = () => cardapio.conferirProdutosDoPedido({ tenantId: t, unidadeId: null }, [{ produtoId: prod }]);
    await saldoEm(a, -10);
    await saldoEm(b, 9);
    await expect(fecharNaRede()).resolves.toBeTruthy(); // antes: −10 + 9 = −1 → "sem estoque"
    await saldoEm(a, 0);
    await saldoEm(b, 0);
    await expect(fecharNaRede()).rejects.toThrow(/sem estoque/);
    await saldoEm(a, -10);
    await expect(fecharNaRede()).rejects.toThrow(/sem estoque/);
    await saldoEm(b, 1);
    await expect(fecharNaRede()).resolves.toBeTruthy();
  });
});
