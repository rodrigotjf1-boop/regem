import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { PEDIDO_EXTERNO } from '../../common/embalagem-da-ficha';
import { consumirLotes } from '../../common/lotes';
import { DeliveryService } from '../delivery/delivery.service';
import { FichasService } from '../fichas/fichas.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 1 (2º PDF), FRENTE "VENDAS E ENTREGA" — contra Postgres (TEST_PG_URL), com os serviços de verdade.
//
// EST-R1-51: a venda paga no totem baixa NA HORA (o pão e a embalagem do balcão); a entrega do mesmo pedido chamava a baixa do
// pedido externo de novo — a embalagem do DELIVERY (outro insumo) entrava como saída nova, e a ficha trocada no meio fazia sair o
// pão novo junto do antigo. A baixa que já aconteceu (a saída gravada, ou o consumo registrado em todas as linhas, também quando
// deu zero) decide; o pedido cobrado na entrega, que ainda não baixou nada, faz a primeira baixa.
//
// EST-R1-60: às 23h30 de 31/12 em Manaus (São Paulo já em 01/01) a baixa da venda entrava em 01/01/2027 — e o caixa da mesma
// venda em 31/12. Agora a baixa, a devolução do estorno e a perda do cancelamento usam o dia da loja da comanda.
//
// "A confirmar" do PDF (PVPS, V157): a saída de 0,9 kg em lotes de 0,3 e 0,6 fazia 0,9 − 0,3 = 0,6000000000000001 e o 3º lote
// ganhava uma linha de 1,1e-16 no rastreio. Agora a conta tira o ruído e o 3º lote fica intocado.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r1b-venda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('Estoque R1b — vendas e entrega (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fichas = new FichasService(db, auditoria);
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edgeOriginal = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    // O banco do CI é o de uma loja: faltam as tabelas só-nuvem que o card da cozinha consulta ao nascer.
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(
          `create table if not exists ${t} (id uuid primary key default gen_random_uuid(),
             tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
        )
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa',
        'movimento_lote', 'lote', 'desperdicio', 'movimento_estoque', 'comanda', 'caixa_sessao', 'produto', 'categoria_produto',
        'ficha_ingrediente', 'ficha_tecnica', 'item_estoque', 'equipamento', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // ── a loja de teste (valores inventados) ──────────────────────────────────────────────────────
  // Lanche LT1 (R$ 20): 1 pão + papel do BALCÃO + caixa do DELIVERY. Água AG1 (R$ 5): sem ficha.
  async function loja(fuso: string | null = null) {
    const t = (await q(`insert into empresa (nome) values ('teste estoque r1b vendas') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1,'Loja de teste',coalesce($2, 'America/Sao_Paulo')) returning id`, [t, fuso]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Presidente','presidente') returning id`, [t]))[0].id as string;
    const ator = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [t, funcao]))[0].id as string;
    await q(`insert into caixa_sessao (tenant_id, unidade_id, status, origem, aberta_por_id) values ($1,$2,'aberta','pdv',$3)`, [t, u, ator]);
    const totem = (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1,$2,'totem','Totem de teste',$3,true) returning id`, [t, u, randomUUID()]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [t]))[0].id as string;
    const item = async (nome: string, custo: number, saldo: number) => {
      const id = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1,$2,'unidade',$3) returning id`, [t, nome, custo]))[0].id as string;
      if (saldo > 0) await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, custo_unitario) values ($1,$2,'entrada',$3,$4)`, [t, id, saldo, custo]);
      return id;
    };
    const pao = await item('Pão de teste', 2, 100);
    const paoNovo = await item('Pão novo de teste', 2.5, 100);
    const papel = await item('Papel do balcão de teste', 0.3, 50);
    const caixa = await item('Caixa do delivery de teste', 1.5, 50);
    const ficha: any = await fichas.create(t, {
      nome: 'Lanche de teste',
      rendimento: 1,
      precoVenda: 20,
      ingredientes: [
        { insumoNome: 'Pão de teste', itemId: pao, quantidade: 1, unidade: 'unidade', custoUnitario: 2 },
        { insumoNome: 'Papel do balcão de teste', itemId: papel, quantidade: 1, unidade: 'unidade', custoUnitario: 0.3, somenteBalcao: true },
        { insumoNome: 'Caixa do delivery de teste', itemId: caixa, quantidade: 1, unidade: 'unidade', custoUnitario: 1.5, somenteDelivery: true },
      ],
    } as any);
    const produto = async (codigo: string, nome: string, preco: number, fichaId: string | null) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, ficha_id)
         values ($1,$2,$3,$4,$5,false,$6,$7) returning id`,
        [t, codigo, nome, categoria, preco, !!fichaId, fichaId],
      ))[0].id as string;
    const lanche = await produto('LT1', 'Lanche de teste', 20, ficha.id);
    const agua = await produto('AG1', 'Água de teste', 5, null);
    return { t, u, ator, totem, pao, paoNovo, papel, caixa, ficha: ficha.id as string, lanche, agua };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /** O que a comanda tirou do estoque, pelo nome do que saiu. */
  async function saiu(l: Loja, comandaId: string) {
    const linhas = await q(
      `select item_id, sum(quantidade)::float8 as quantidade from movimento_estoque
        where tenant_id = $1 and ref_tipo = 'venda' and ref_id = $2 and tipo = 'saida' group by item_id`,
      [l.t, comandaId],
    );
    const nome: Record<string, string> = {
      [l.pao]: 'pão', [l.paoNovo]: 'pão novo', [l.papel]: 'papel do balcão', [l.caixa]: 'caixa do delivery',
    };
    return Object.fromEntries(linhas.map((r: any) => [nome[r.item_id] ?? r.item_id, r.quantidade]).sort());
  }

  /** O pedido do totem retido no cartão e liberado pelo pagamento aprovado: a venda nasce paga e baixa na hora. */
  async function pagoNoTotem(l: Loja, codigo = 'LT1', preco = 20) {
    const ped: any = await delivery.criarPedidoTotemRetido(l.t, { unidadeId: l.u }, {
      idempotencyKey: randomUUID(), formaPagamento: 'cartao', itens: [{ codigoPdv: codigo, quantidade: 1 }],
    });
    const venda: any = await delivery.liberarPagamentoTotem(l.t, { unidadeId: l.u, equipamentoId: l.totem }, ped.id, [
      { forma: 'credito', valor: preco, nsu: '1', autorizacao: 'A' },
    ]);
    return { pedidoId: ped.id as string, comandaId: venda.comandaId as string };
  }

  // ── EST-R1-51 ─────────────────────────────────────────────────────────────────────────────────
  describe('EST-R1-51 — a entrega do pedido já pago no totem não baixa de novo', () => {
    it('o pagamento baixa o pão e o papel do balcão; a entrega não acrescenta a caixa do delivery', async () => {
      const l = await loja();
      const { pedidoId, comandaId } = await pagoNoTotem(l);
      expect(await saiu(l, comandaId)).toEqual({ 'papel do balcão': 1, pão: 1 });
      await delivery.entregarBalcao(l.t, l.ator, pedidoId, null);
      expect((await q(`select status from pedido_externo where id = $1`, [pedidoId]))[0].status).toBe('concluido');
      expect(await saiu(l, comandaId)).toEqual({ 'papel do balcão': 1, pão: 1 });
      // a baixa repetida (o "concluído" de novo, a rotina que refaz) diz que já estava feita
      expect(await vendas.baixarEstoqueExterno(l.t, comandaId)).toBe('ja_baixada');
      expect(await saiu(l, comandaId)).toEqual({ 'papel do balcão': 1, pão: 1 });
    });

    it('a ficha trocada de pão entre o pagamento e a entrega: sai só o pão do pagamento', async () => {
      const l = await loja();
      const { pedidoId, comandaId } = await pagoNoTotem(l);
      await fichas.update(l.t, l.ficha, {
        ingredientes: [
          { insumoNome: 'Pão novo de teste', itemId: l.paoNovo, quantidade: 1, unidade: 'unidade', custoUnitario: 2.5 },
          { insumoNome: 'Papel do balcão de teste', itemId: l.papel, quantidade: 1, unidade: 'unidade', custoUnitario: 0.3, somenteBalcao: true },
          { insumoNome: 'Caixa do delivery de teste', itemId: l.caixa, quantidade: 1, unidade: 'unidade', custoUnitario: 1.5, somenteDelivery: true },
        ],
      } as any);
      await delivery.entregarBalcao(l.t, l.ator, pedidoId, null);
      expect(await saiu(l, comandaId)).toEqual({ 'papel do balcão': 1, pão: 1 });
    });

    it('a venda que baixou ZERO (produto sem ficha) também conta como baixada: a ficha criada depois não sai na entrega', async () => {
      const l = await loja();
      const { pedidoId, comandaId } = await pagoNoTotem(l, 'AG1', 5);
      expect(await saiu(l, comandaId)).toEqual({});
      // a marca da baixa que deu zero: o consumo registrado (vazio) em cada linha
      expect((await q(`select consumo_registrado from comanda_item where comanda_id = $1`, [comandaId])).map((r: any) => r.consumo_registrado)).toEqual([{}]);
      // a água passa a ter ficha — só com a caixa do delivery — antes da entrega
      await q(`update produto set ficha_id = $2, controla_estoque = true where id = $1`, [l.agua, l.ficha]);
      await delivery.entregarBalcao(l.t, l.ator, pedidoId, null);
      expect(await saiu(l, comandaId)).toEqual({});
    });

    it('controle: a retirada cobrada na entrega, sem saída ainda, faz ali a primeira baixa (como pedido externo) — uma vez só', async () => {
      const l = await loja();
      const ped: any = await delivery.criarPedidoTotemRetido(l.t, { unidadeId: l.u }, {
        idempotencyKey: randomUUID(), formaPagamento: 'dinheiro', itens: [{ codigoPdv: 'LT1', quantidade: 1 }],
      });
      const [atual] = await q(`select comanda_id from pedido_externo where id = $1`, [ped.id]);
      const comandaId = atual.comanda_id ?? ((await delivery.aceitar(l.t, l.ator, ped.id)) as any).comandaId;
      expect(await saiu(l, comandaId)).toEqual({});
      await delivery.entregarBalcao(l.t, l.ator, ped.id, null, { forma: 'dinheiro' });
      expect(await saiu(l, comandaId)).toEqual({ 'caixa do delivery': 1, pão: 1 });
      expect(await vendas.baixarEstoqueExterno(l.t, comandaId)).toBe('ja_baixada');
      expect(await saiu(l, comandaId)).toEqual({ 'caixa do delivery': 1, pão: 1 });
    });
  });

  // ── EST-R1-60 ─────────────────────────────────────────────────────────────────────────────────
  describe('EST-R1-60 — a baixa da venda entra no dia da loja da comanda', () => {
    // Manaus, 23h30 de 31/12/2026 = 01/01/2027 03h30 UTC = 00h30 de 01/01 em São Paulo. Só o `Date` do Node é fixado.
    const VIRADA = '2027-01-01T03:30:00Z';
    const relogio = (iso: string) =>
      jest.useFakeTimers({
        now: new Date(iso),
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
      });
    afterEach(() => jest.useRealTimers());
    const dias = async (l: Loja, sqlDoFiltro: string, p: any[]) =>
      (await q(`select distinct to_char(data, 'YYYY-MM-DD') as d from movimento_estoque where tenant_id = $1 and ${sqlDoFiltro} order by 1`, [l.t, ...p])).map((r: any) => r.d);
    const externo = async (l: Loja) => {
      const venda: any = await vendas.venderExterno(l.t, null, {
        unidadeId: l.u, cliente: 'Cliente de teste', forma: 'online', origem: 'delivery', plataforma: 'Cardápio',
        itens: [{ produtoId: l.lanche, descricao: 'Lanche de teste', quantidade: 1, precoUnitario: 20 }],
      } as any);
      return (venda.comandaId ?? venda.comanda?.id ?? venda.id) as string;
    };

    it('o totem em Manaus às 23h30 de 31/12: a baixa fica em 31/12 (no Rio, à mesma hora, já é 01/01)', async () => {
      const manaus = await loja('America/Manaus');
      const rio = await loja('America/Sao_Paulo');
      relogio(VIRADA);
      const vender = (l: Loja) =>
        vendas.venderTotem(l.t, { unidadeId: l.u, equipamentoId: l.totem }, {
          idempotencyKey: randomUUID(), itens: [{ codigoPdv: 'LT1', quantidade: 1 }], pagamentos: [{ forma: 'credito', valor: 20 }], plataforma: 'GoGeM Totem',
        } as any) as Promise<any>;
      const vm = await vender(manaus);
      const vr = await vender(rio);
      expect(await dias(manaus, `ref_tipo = 'venda' and ref_id = $2`, [vm.comandaId])).toEqual(['2026-12-31']);
      expect(await dias(rio, `ref_tipo = 'venda' and ref_id = $2`, [vr.comandaId])).toEqual(['2027-01-01']);
    });

    it('o pedido de fora concluído em Manaus, o estorno dele e a perda do cancelamento: todos em 31/12', async () => {
      const l = await loja('America/Manaus');
      relogio(VIRADA);
      // a baixa da conclusão e a devolução do estorno (reaproveitado)
      const c1 = await externo(l);
      expect(await vendas.baixarEstoqueExterno(l.t, c1)).toBe('baixou');
      expect(await dias(l, `ref_tipo = 'venda' and ref_id = $2`, [c1])).toEqual(['2026-12-31']);
      await vendas.estornarVendaExterna(l.t, null, 'servico', c1, 'teste', true);
      expect(await dias(l, `ref_tipo = 'estorno' and ref_id = $2`, [c1])).toEqual(['2026-12-31']);
      // a perda do cancelamento: a linha de Desperdício e a saída dela
      const c2 = await externo(l);
      await db.transaction((tx: any) => vendas.registrarPerdaDosItens(tx, l.t, c2, 'todos', { venda: PEDIDO_EXTERNO, atorId: null, rotulo: 'Pedido de teste' }));
      const [d] = await q(`select id, to_char(data, 'YYYY-MM-DD') as d from desperdicio where tenant_id = $1 and descricao like '%Pedido de teste%'`, [l.t]);
      expect(d.d).toBe('2026-12-31');
      expect(await dias(l, `ref_tipo = 'desperdicio' and ref_id = $2`, [d.id])).toEqual(['2026-12-31']);
    });
  });

  // ── PVPS: a saída de 0,9 kg em lotes de 0,3 e 0,6 (o "a confirmar" do PDF) ──────────────────────
  describe('PVPS — a conta dos lotes sem o ruído do binário (V157)', () => {
    it('0,9 kg em lotes de 0,3 e 0,6 kg: o 3º lote fica intocado e os dois primeiros esgotam exatos', async () => {
      const l = await loja();
      const queijo = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1,'Queijo de teste','kg',40) returning id`, [l.t]))[0].id as string;
      const lote = async (quantidade: string, validade: string) =>
        (await q(`insert into lote (tenant_id, item_id, unidade_id, quantidade, validade) values ($1,$2,$3,$4,$5) returning id`, [l.t, queijo, l.u, quantidade, validade]))[0].id as string;
      const a = await lote('0.3', '2030-01-10');
      const b = await lote('0.6', '2030-01-20');
      const c = await lote('1.0', '2030-01-30');
      await q(`insert into movimento_estoque (tenant_id, item_id, unidade_id, tipo, quantidade) values ($1,$2,$3,'entrada',1.9)`, [l.t, queijo, l.u]);
      const sobra = await db.transaction(async (tx: any) => {
        const [mov] = (await tx.execute(
          sql`insert into movimento_estoque (tenant_id, item_id, unidade_id, tipo, quantidade, motivo)
              values (${l.t}, ${queijo}, ${l.u}, 'saida', 0.9, 'teste') returning id`,
        )).rows;
        return consumirLotes(tx, l.t, queijo, 0.9, mov.id);
      });
      expect(sobra).toBe(0);
      const linhas = await q(`select lote_id, quantidade::text as q from movimento_lote where tenant_id = $1 order by quantidade`, [l.t]);
      expect(linhas).toEqual([{ lote_id: a, q: '0.3' }, { lote_id: b, q: '0.6' }]);
      expect(linhas.some((x: any) => x.lote_id === c)).toBe(false);
      const saldo = async (id: string) =>
        (await q(`select (l.quantidade - coalesce((select sum(quantidade) from movimento_lote where lote_id = l.id), 0))::text as s from lote l where id = $1`, [id]))[0].s;
      expect([await saldo(a), await saldo(b), await saldo(c)]).toEqual(['0.0', '0.0', '1.0']);
    });
  });
});
