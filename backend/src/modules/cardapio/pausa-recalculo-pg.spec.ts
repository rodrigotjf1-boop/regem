import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from '../compras/compras.service';
import { EstoqueService } from '../estoque/estoque.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PAUSA POR ESTOQUE SAI QUANDO O INSUMO VOLTA (EST-R1-02 e EST-R1-07 da auditoria do Estoque, 28/11/2026) — contra Postgres.
// (1) Só a venda e o recebimento avulso avisavam "o saldo mudou": a compra recebida por Estoque › Pedidos, o movimento manual, a
// contagem, a perda, a planilha e a produção não — o produto ficava "esgotado" no cardápio (que soma a pausa gravada) até outro
// movimento. (2) Mesmo avisado, o recálculo lia o saldo do cache de 30 s e não via a reposição recém-gravada. (3) A falha do
// recálculo era engolida, sem log e sem nova tentativa.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pausa-recalculo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('a pausa por estoque acompanha a reposição, e a falha do recálculo vai ao log (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined } as any;
  const u = undefined as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const cardapios: CardapioService[] = [];
  // O cardápio de verdade ouvindo o aviso, como no app (`@OnEvent('estoque.baixado')`).
  const montar = () => {
    const eventos = new EventEmitter2();
    const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
    eventos.on('estoque.baixado', (p: any) => cardapio.onEstoqueBaixado(p));
    cardapios.push(cardapio);
    return { eventos, cardapio };
  };
  const esperar = async (cond: () => Promise<boolean>, ms = 8000) => {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return cond();
  };
  const ttlAntes = process.env.CARDAPIO_ESTOQUE_TTL_MS;

  // Insere preenchendo as colunas obrigatórias sem padrão (o molde do custo-do-combo-pg.spec).
  async function inserir(tabela: string, valores: Record<string, unknown>): Promise<string> {
    const cols = await q(
      `select column_name, data_type from information_schema.columns
        where table_schema = current_schema() and table_name = $1 and is_nullable = 'NO' and column_default is null`,
      [tabela],
    );
    const v: Record<string, unknown> = { ...valores };
    for (const c of cols) {
      if (c.column_name in v) continue;
      const t = String(c.data_type);
      v[c.column_name] = t.includes('uuid') ? randomUUID() : t.includes('int') || t === 'numeric' ? 0 : t === 'boolean' ? false : t.includes('json') ? '{}' : t.includes('timestamp') ? new Date() : 'x';
    }
    const ks = Object.keys(v);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => v[k]));
    return r[0].id;
  }

  beforeAll(async () => {
    delete process.env.CARDAPIO_ESTOQUE_TTL_MS; // o cache de 30 s de sempre: é ele que escondia a reposição
    // Tabelas só da nuvem que o `edgeAtivo` lê (o banco do CI é de loja) — o mesmo dos outros specs do cardápio.
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    for (const c of cardapios) for (const vez of ((c as any).recalculoMarcado ?? new Map()).values()) clearTimeout(vez);
    if (ttlAntes !== undefined) process.env.CARDAPIO_ESTOQUE_TTL_MS = ttlAntes;
    if (empresas.length) {
      for (const t of ['alerta_estoque', 'produto_pausa_estoque', 'produto', 'categoria_produto', 'titulo_financeiro', 'lote', 'movimento_estoque', 'compra_item', 'compra_lista', 'item_estoque_unidade', 'item_estoque', 'fornecedor', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // Empresa com uma loja e um produto de revenda (a lata) sem saldo: o recálculo o pausa na loja.
  async function cenario() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste pausa por estoque')`, [t]);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja de teste') returning id`, [t]))[0].id as string;
    const { eventos, cardapio } = montar();
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const lata = ((await estoque.createItem(t, { nome: 'Lata de teste', unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas' });
    const produto = await inserir('produto', { tenant_id: t, nome: 'Refri lata', categoria_id: cat, preco_venda: '6', item_id: lata, item_fator: '1', controla_estoque: true });
    await cardapio.sincronizarEsgotados(t); // saldo 0 → pausado na loja (e o saldo 0 fica no cache)
    const pausado = async () =>
      (await q(`select pausado from produto_pausa_estoque where produto_id = $1 and unidade_id = $2 and deleted_at is null`, [produto, loja]))[0]?.pausado === true;
    expect(await pausado()).toBe(true);
    return { t, loja, eventos, cardapio, estoque, lata, pausado };
  }

  it('a entrada manual de estoque despausa o produto (o aviso sai e o recálculo lê o saldo de agora, não o cache)', async () => {
    const { t, loja, estoque, lata, pausado } = await cenario();
    await estoque.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 5 } as any, loja, ator);
    expect(await esperar(async () => !(await pausado()))).toBe(true);
  });

  it('a compra recebida por Estoque › Pedidos despausa o produto', async () => {
    const { t, loja, eventos, lata, pausado } = await cenario();
    const compras = new (ComprasService as any)(db, eventos, auditoria) as ComprasService;
    const f = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor de teste') returning id`, [t]))[0].id as string;
    const lista: any = await compras.createLista(t, { nome: 'Reposição', fornecedorId: f, itens: [{ itemId: lata, quantidade: 12, custoUnitario: 3 }] } as any, loja);
    const [{ id: linha }] = await q(`select id from compra_item where lista_id = $1`, [lista.id]);
    await compras.receber(t, lista.id, null, { itens: [{ compraItemId: linha, qtdRecebida: 12, validadeIndefinida: true }] } as any, loja);
    expect(await esperar(async () => !(await pausado()))).toBe(true);
  });

  it('a falha do recálculo vai ao log com a empresa e marca uma nova tentativa (antes era engolida)', async () => {
    const { cardapio } = montar();
    const t = randomUUID();
    (cardapio as any).sincronizarEsgotados = async () => {
      throw new Error('banco fora do ar (teste)');
    };
    const avisos: string[] = [];
    (cardapio as any).logger = { warn: (m: string) => avisos.push(m), error: (m: string) => avisos.push(m), log: () => undefined };
    cardapio.onEstoqueBaixado({ tenantId: t });
    expect(await esperar(async () => avisos.length > 0, 5000)).toBe(true);
    expect(avisos[0]).toContain(t);
    expect(avisos[0]).toContain('banco fora do ar (teste)');
    expect((cardapio as any).recalculoMarcado?.has(t)).toBe(true); // a segunda tentativa já está marcada
  });
});
