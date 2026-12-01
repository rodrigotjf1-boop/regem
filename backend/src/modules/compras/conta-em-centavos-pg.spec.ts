import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';
import { RecebimentoService } from '../recebimento/recebimento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONTA A PAGAR DA COMPRA EM CENTAVOS (EST-R4-01, auditoria do Estoque, rodada 4) — contra Postgres (TEST_PG_URL).
// Compra por peso: 0,500 kg × R$ 19,99/kg = 9,995. A conta somava em ponto flutuante e gravava `toFixed(2)`: 9,995 é
// 9,99499… no float → R$ 9,99, na nota avulsa (`recebimento.confirmar`) E no recebimento do pedido (`compras.receber`). O
// fornecedor cobra R$ 10,00. A regra agora é a única do projeto (`common/total-da-venda.ts`, `centavosDaLinha`): cada linha
// exata em decimal, arredondada a centavos meio-para-cima (como o valor do item da nota fiscal); a conta soma as linhas.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conta-em-centavos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('a conta a pagar da compra é a soma das linhas em centavos (EST-R4-01)', () => {
  let pool: Pool;
  let db: any;
  let compras: ComprasService;
  let recebimentos: RecebimentoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;
  let fornA: string;
  let fornB: string;
  let carne: string;
  let queijo: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    const auditoria = { registrar: async () => undefined } as any;
    const eventos = { emit: () => true } as any;
    compras = new ComprasService(db, eventos, auditoria);
    recebimentos = new RecebimentoService(db, auditoria, eventos);
    await q(`insert into empresa (id, nome) values ($1, 'teste conta em centavos')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
    [{ id: fornA }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Açougue de teste') returning id`, [T]);
    [{ id: fornB }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Laticínio de teste') returning id`, [T]);
    [{ id: carne }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Carne moída de teste', 'kg') returning id`, [T]);
    [{ id: queijo }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Queijo de teste', 'kg') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['titulo_financeiro', 'movimento_lote', 'lote', 'recebimento_item', 'recebimento', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'fornecedor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const contas = (origemId: string) =>
    q(`select fornecedor_id, valor::text as valor from titulo_financeiro where tenant_id = $1 and origem_id = $2 order by valor`, [T, origemId]);

  async function notaAvulsa(fornecedorId: string, linhas: { itemId: string; qtd: number; custo: number }[]) {
    const rec: any = await recebimentos.create(
      T,
      { fornecedorId, itens: linhas.map((l) => ({ itemId: l.itemId, qtdRecebida: l.qtd, custoUnitario: l.custo })) } as any,
      loja,
    );
    await recebimentos.confirmar(T, null as any, 'gerente', rec.id, loja);
    return rec.id as string;
  }

  it('nota avulsa: 0,500 kg a R$ 19,99/kg → conta de R$ 10,00 (era R$ 9,99); 1 kg → R$ 19,99', async () => {
    const meio = await notaAvulsa(fornA, [{ itemId: carne, qtd: 0.5, custo: 19.99 }]);
    expect((await contas(meio)).map((c: any) => c.valor)).toEqual(['10.00']);
    const inteiro = await notaAvulsa(fornA, [{ itemId: carne, qtd: 1, custo: 19.99 }]);
    expect((await contas(inteiro)).map((c: any) => c.valor)).toEqual(['19.99']);
  });

  it('nota avulsa com duas linhas de meio centavo: cada linha arredonda (R$ 10,00 + R$ 1,01 = R$ 11,01; o float dava R$ 11,00)', async () => {
    const id = await notaAvulsa(fornB, [
      { itemId: carne, qtd: 0.5, custo: 19.99 }, // 9,995 → 10,00
      { itemId: queijo, qtd: 3, custo: 0.335 }, // 1,005 → 1,01
    ]);
    expect((await contas(id)).map((c: any) => c.valor)).toEqual(['11.01']);
  });

  it('pedido recebido com DOIS fornecedores: uma conta por fornecedor, cada uma a soma das linhas em centavos', async () => {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, 'Pedido por peso', $3) returning id`, [T, loja, fornA]);
    const linha = async (item: string, qtd: number, custo: number) =>
      (await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, $4, $5) returning id`, [T, lista, item, qtd, custo]))[0].id as string;
    const a1 = await linha(carne, 0.5, 19.99); // do pedido (fornecedor A): 9,995 → 10,00
    const a2 = await linha(queijo, 1, 19.99); // fornecedor A: 19,99
    const b1 = await linha(carne, 0.5, 19.99); // veio do fornecedor B: 10,00
    const b2 = await linha(queijo, 3, 0.3); // fornecedor B, com o valor da NOTA 0,335: 1,005 → 1,01
    await compras.receber(
      T,
      lista,
      null,
      {
        itens: [
          { compraItemId: a1, qtdRecebida: 0.5 },
          { compraItemId: a2, qtdRecebida: 1 },
          { compraItemId: b1, qtdRecebida: 0.5, fornecedorId: fornB },
          { compraItemId: b2, qtdRecebida: 3, fornecedorId: fornB, custoUnitario: 0.335 },
        ],
      } as any,
      loja,
    );
    const porFornecedor = Object.fromEntries((await contas(lista)).map((c: any) => [c.fornecedor_id, c.valor]));
    // A: 10,00 + 19,99 = 29,99 (o float somava 29,985 e o `toFixed(2)` dava R$ 29,98)
    // B: 10,00 + 1,01 = 11,01 (o float somava 11 → R$ 11,00)
    expect(porFornecedor).toEqual({ [fornA]: '29.99', [fornB]: '11.01' });
  });
});
