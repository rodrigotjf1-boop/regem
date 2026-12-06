import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';
// A regra da TELA (sem DOM) — a conferência do Estoque › Pedidos soma e conta as contas por ela (V74: a mesma conta dos dois lados).
import { resumoDaConferencia } from '../../../../frontend/src/lib/conferencia-da-compra';
import { centavosDaLinha } from '../../../../frontend/src/lib/total-da-venda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EST-R1-62 (auditoria do Estoque R1b) — contra Postgres (TEST_PG_URL). A conferência da compra mostrava R$ 3 e o servidor
// gravava um título de R$ 23: a tela somava como 0 o valor unitário esvaziado ("em branco, vale o do pedido"), o `receber`
// usava o do pedido. E a bonificação a R$ 0 digitado anunciava uma conta que o servidor não cria (só conta com total > 0).
// Aqui o resumo da tela (`frontend/src/lib/conferencia-da-compra.ts`) é comparado com o que o `compras.receber` GRAVA.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conferencia-da-compra-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('a conferência da compra mostra o total e as contas que o servidor grava (EST-R1-62)', () => {
  let pool: Pool;
  let db: any;
  let compras: ComprasService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;
  let fornF: string;
  let fornG: string;
  let arroz: string;
  let feijao: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste conferencia da compra')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
    [{ id: fornF }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Atacado F') returning id`, [T]);
    [{ id: fornG }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Mercado G') returning id`, [T]);
    [{ id: arroz }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Arroz EST62', 'un') returning id`, [T]);
    [{ id: feijao }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Feijão EST62', 'un') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['titulo_financeiro', 'movimento_lote', 'lote', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'fornecedor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  /** Um pedido do fornecedor F: 2 arroz a R$ 10 e 1 feijão a R$ 3. */
  async function pedido() {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, 'Pedido EST62', $3) returning id`, [T, loja, fornF]);
    const linha = async (item: string, qtd: number, custo: number) =>
      (await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, $4, $5) returning id`, [T, lista, item, qtd, custo]))[0].id as string;
    return { lista: lista as string, a: await linha(arroz, 2, 10), b: await linha(feijao, 1, 3) };
  }
  const contas = (lista: string) =>
    q(`select fornecedor_id as f, round(valor * 100)::int as centavos from titulo_financeiro where tenant_id = $1 and origem_id = $2 order by fornecedor_id`, [T, lista]);
  /** O que a tela monta: as linhas da lista como o servidor manda a quem confere, com o que a pessoa deixou nos campos. */
  async function resumoDaTela(lista: string, verFinanceiro: boolean, campos: Record<string, { custo: string; fornecedor?: string }>) {
    const l: any = await compras.getLista(T, lista, loja, verFinanceiro);
    return resumoDaConferencia(
      l.itens.map((it: any) => ({
        quantidade: String(Number(it.quantidade)),
        custo: campos[it.id].custo,
        custoDoPedido: it.custoUnitario,
        temCustoNoPedido: it.temCustoNoPedido,
        fornecedor: campos[it.id].fornecedor ?? l.fornecedorId,
      })),
    );
  }

  it('o valor do 1º item esvaziado (vale o do pedido) + 1 × R$ 3: a tela diz R$ 23 e uma conta — o título gravado é R$ 23', async () => {
    const { lista, a, b } = await pedido();
    const tela = await resumoDaTela(lista, true, { [a]: { custo: '' }, [b]: { custo: '3' } });
    // A conta de antes na tela (`centavosDaLinha(Number(campo) || 0, qtd)`): o campo esvaziado somava 0 — R$ 3.
    const comoEra = ([['', 2], ['3', 1]] as const).reduce((s, [campo, qtd]) => s + centavosDaLinha(Number(campo) || 0, qtd), 0);
    expect(comoEra).toBe(300);
    expect(tela.totalCentavos).toBe(2300);
    expect(tela.contas.map((c) => [c.fornecedor, c.centavos])).toEqual([[fornF, 2300]]);

    const r: any = await compras.receber(T, lista, null, { itens: [{ compraItemId: a, qtdRecebida: 2 }, { compraItemId: b, qtdRecebida: 1, custoUnitario: 3 }] } as any, loja);
    expect(r.contasAPagar).toBe(tela.contas.length);
    expect(await contas(lista)).toEqual([{ f: fornF, centavos: tela.totalCentavos }]);
  });

  it('bonificação: R$ 0 digitado nas duas linhas — a tela não anuncia conta nenhuma, e o servidor não cria', async () => {
    const { lista, a, b } = await pedido();
    const tela = await resumoDaTela(lista, true, { [a]: { custo: '0' }, [b]: { custo: '0' } });
    expect(tela.totalCentavos).toBe(0);
    expect(tela.contas).toEqual([]);

    const r: any = await compras.receber(T, lista, null, { itens: [{ compraItemId: a, qtdRecebida: 2, custoUnitario: 0 }, { compraItemId: b, qtdRecebida: 1, custoUnitario: 0 }] } as any, loja);
    expect(r.contasAPagar).toBe(0);
    expect(await contas(lista)).toEqual([]);
  });

  it('quem não vê R$: o servidor esconde o valor e diz que ele existe; a linha em branco vai pelo valor do pedido e a conta sai', async () => {
    const { lista, a, b } = await pedido();
    const semR$: any = await compras.getLista(T, lista, loja, false);
    expect(semR$.itens.map((it: any) => [it.custoUnitario, it.temCustoNoPedido])).toEqual([
      [null, true],
      [null, true],
    ]);
    // O arroz veio do F (o do pedido), em branco; o feijão veio do G, com R$ 4 digitado.
    const tela = await resumoDaTela(lista, false, { [a]: { custo: '' }, [b]: { custo: '4', fornecedor: fornG } });
    expect(tela.totalCentavos).toBe(400);
    expect(tela.peloValorDoPedido).toBe(1);
    expect(tela.contas.map((c) => [c.fornecedor, c.comValorDoPedido]).sort()).toEqual([[fornF, true], [fornG, false]].sort());

    const r: any = await compras.receber(
      T,
      lista,
      null,
      { itens: [{ compraItemId: a, qtdRecebida: 2 }, { compraItemId: b, qtdRecebida: 1, custoUnitario: 4, fornecedorId: fornG }] } as any,
      loja,
    );
    expect(r.contasAPagar).toBe(tela.contas.length);
    const gravadas = await contas(lista);
    // A conta do G é a que a tela somou; a do F é a do valor do pedido (2 × R$ 10), que esta pessoa não vê.
    expect(gravadas.find((c: any) => c.f === fornG)).toEqual({ f: fornG, centavos: 400 });
    expect(gravadas.find((c: any) => c.f === fornF)).toEqual({ f: fornF, centavos: 2000 });
  });
});
