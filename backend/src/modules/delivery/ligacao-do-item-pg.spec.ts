import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';
import { VendasService } from '../vendas/vendas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { CashbackService } from '../cashback/cashback.service';
import { ProdutoService } from '../produto/produto.service';
import { FichasService } from '../fichas/fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CÓDIGO PDV DO PRODUTO ANTES DO DA VARIAÇÃO (V57; INT-R1-07 da auditoria de Integrações, 28/11/2026) — contra Postgres
// (TEST_PG_URL). O aceite ligava o item primeiro pela VARIAÇÃO: o produto A no código PDV1 e uma variação do produto B também
// no PDV1 → o pedido com o código e o nome de A virava B na comanda (e no KDS, na ficha que baixa, no relatório). E o cadastro
// deixava a variação nascer com o código de um produto ou de outra variação.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ligacao-do-item-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a quem o item do canal se liga no aceite, e o cadastro que evita a colisão (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const empresas: string[] = [];

  beforeAll(async () => {
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local); o aceite pergunta se a loja tem servidor vivo.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      // Em paralelo, quem perde a corrida do `create table if not exists` recebe 23505/42P07 — é "já existe" (ERR-128).
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
  });

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['produto_variacao', 'produto', 'categoria_produto'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  function delivery() {
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, vendas, producao, new CashbackService(db), beneficio, eventos, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }
  const produtos = () =>
    new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;

  /** A: código PDV1. B: variação "Grande" no PDV1 e "Média" no VAR2. C: variação "Única" no VAR3, que B também tem. */
  async function catalogo() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste ligacao do item')`, [t]);
    empresas.push(t);
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Lanches') returning id`, [t]);
    const prod = async (nome: string, codigo: string | null) =>
      (await q(`insert into produto (tenant_id, nome, codigo, preco_venda, categoria_id) values ($1, $2, $3, 30, $4) returning id`, [t, nome, codigo, cat]))[0].id as string;
    const A = await prod('Produto A', 'PDV1');
    const B = await prod('Produto B', null);
    const C = await prod('Produto C', null);
    const varia = async (p: string, nome: string, codigo: string) =>
      (await q(`insert into produto_variacao (tenant_id, produto_id, nome, codigo, preco_venda) values ($1, $2, $3, $4, 30) returning id`, [t, p, nome, codigo]))[0].id as string;
    const bGrande = await varia(B, 'Grande', 'PDV1');
    const bMedia = await varia(B, 'Média', 'VAR2');
    await varia(B, 'Pequena', 'VAR3');
    await varia(C, 'Única', 'VAR3');
    return { t, cat: cat as string, A, B, C, bGrande, bMedia };
  }

  async function aceitarItem(t: string, item: { codigo: string; descricao: string }) {
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, canal, tipo, status, total, itens) values ($1, 'ifood', 'entrega', 'novo', 30, $2::jsonb) returning id`,
      [t, JSON.stringify([{ ...item, quantidade: 1, precoUnitario: 30 }])],
    );
    await delivery().aceitar(t, null, id);
    const [linha] = await q(
      `select ci.produto_id::text as produto, ci.variacao_id::text as variacao
         from comanda_item ci join pedido_externo pe on pe.comanda_id = ci.comanda_id where pe.id = $1`,
      [id],
    );
    return linha;
  }

  it('o código e o nome do produto A não viram a variação do produto B', async () => {
    const c = await catalogo();
    expect(await aceitarItem(c.t, { codigo: 'PDV1', descricao: 'Produto A' })).toEqual({ produto: c.A, variacao: null });
  });

  it('controle: o código só de UMA variação liga ao produto dela, com a variação', async () => {
    const c = await catalogo();
    expect(await aceitarItem(c.t, { codigo: 'VAR2', descricao: 'Média do B' })).toEqual({ produto: c.B, variacao: c.bMedia });
  });

  it('código em duas variações é ambíguo: não liga pelo código (o nome igual ainda liga)', async () => {
    const c = await catalogo();
    expect(await aceitarItem(c.t, { codigo: 'VAR3', descricao: 'Produto C' })).toEqual({ produto: c.C, variacao: null });
  });

  it('o cadastro recusa a variação com o código de um produto ou de outra variação, e o produto com o de uma variação', async () => {
    const c = await catalogo();
    const s = produtos();
    const base = { categoriaId: c.cat, precoVenda: 20, unidadeMedida: 'un' } as any;
    await expect(s.criar(c.t, null as any, 'gerente', { ...base, nome: 'Novo 1', variacoes: [{ nome: 'G', codigo: 'PDV1', precoVenda: 20 }] }))
      .rejects.toThrow(/já é o do produto "Produto A"/);
    await expect(s.criar(c.t, null as any, 'gerente', { ...base, nome: 'Novo 2', variacoes: [{ nome: 'G', codigo: 'VAR2', precoVenda: 20 }] }))
      .rejects.toThrow(/já está na variação "Média" de "Produto B"/);
    await expect(s.criar(c.t, null as any, 'gerente', { ...base, nome: 'Novo 3', codigo: 'VAR2' }))
      .rejects.toThrow(/já está na variação "Média"/);
    await expect(s.atualizar(c.t, c.C, { variacoes: [{ nome: 'Única', codigo: 'PDV1', precoVenda: 30 }] } as any))
      .rejects.toThrow(/já é o do produto "Produto A"/);
    await expect(s.criar(c.t, null as any, 'gerente', { ...base, nome: 'Novo 4', variacoes: [{ nome: 'G', codigo: 'X9', precoVenda: 20 }, { nome: 'M', codigo: 'X9', precoVenda: 20 }] }))
      .rejects.toThrow(/está nas variações "G" e "M"/);
    // Nada gravado pelas recusas; o controle com código livre grava.
    expect(await q(`select count(*)::int as n from produto where tenant_id = $1 and nome like 'Novo %'`, [c.t])).toEqual([{ n: 0 }]);
    const ok: any = await s.criar(c.t, null as any, 'gerente', { ...base, nome: 'Novo 5', variacoes: [{ nome: 'G', codigo: 'X10', precoVenda: 20 }] });
    expect(ok?.id).toBeTruthy();
    // Editar o B sem mexer nas variações dele (o PDV1 da Grande é antigo) não é barrado pelos códigos.
    await expect(s.atualizar(c.t, c.B, { nome: 'Produto B renomeado' } as any)).resolves.toBeTruthy();
  });
});
