// O PDF do cardápio pelo WhatsApp anuncia o preço do CARDÁPIO DIGITAL (mig 609, P-2; achado 10 da revisão de 22/12/2026): o
// cliente do WhatsApp pede pelo cardápio digital, e o fechamento cobra o preço dele — o PDF com o do balcão anunciaria R$ 20 e o
// pedido cobraria R$ 25. O desenho do PDF é trocado por um que só guarda o que recebeu; as consultas rodam no Postgres de verdade.
const recebidos: any[] = [];
const cabecalhos: any[] = [];
jest.mock('./cardapio-pdf', () => ({
  gerarCardapioPdf: jest.fn(async (loja: unknown, categorias: unknown) => {
    cabecalhos.push(loja);
    recebidos.push(categorias);
    return Buffer.from('pdf');
  }),
}));

import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ASTERISCO } from '../../common/avisos-do-prato';
import * as schema from '../../db/schema';
import { paginasDoPdf } from '../cardapio-papel/paginas-do-pdf.teste-spec';
import { WhatsappService } from './whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-pdf-preco-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o PDF do cardápio pelo WhatsApp × o preço do cardápio digital (Postgres)', () => {
  let pool: Pool;
  const T = randomUUID();
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    await q(`insert into empresa (id, nome) values ($1, 'teste PDF do cardápio')`, [T]);
    await q(`insert into cardapio_config (tenant_id, token, ativo, nome_publico) values ($1, $2, true, 'Loja do PDF')`, [T, `tk-${randomUUID()}`]);
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Lanches') returning id`, [T]);
    // Lanche: R$ 20 no balcão e R$ 25 no cardápio digital. Refri: R$ 8, o cardápio em branco (vale o do balcão). Suco, sem
    // categoria: R$ 10 no balcão e R$ 12 no cardápio (a seção "Outros", a outra consulta).
    await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, preco_cardapio) values ($1, 'Lanche', $2, 20, 25), ($1, 'Refri', $2, 8, null)`,
      [T, cat],
    );
    await q(`insert into produto (tenant_id, nome, preco_venda, preco_cardapio) values ($1, 'Suco', 10, 12)`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const tab of ['produto', 'categoria_produto', 'cardapio_config']) await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('cada item sai com o preço do cardápio digital (em branco, o do balcão), nas duas consultas', async () => {
    const db = drizzle(pool, { schema }) as any;
    const r = await (WhatsappService.prototype as any).pdfDoCardapio.call({ db }, T);
    expect(r.itens).toBe(3);
    const precos = new Map<string, number>();
    for (const c of recebidos.at(-1)) for (const i of c.itens) precos.set(i.nome, Number(i.precoVenda));
    expect(Object.fromEntries(precos)).toEqual({ Lanche: 25, Refri: 8, Suco: 12 });
    // Sem nenhuma marca, o PDF é o de sempre: nada no fim.
    expect(cabecalhos.at(-1)).toEqual({ nome: 'Loja do PDF', logoUrl: null });
  });

  it('o prato cru ou mal passado leva o asterisco, nas duas consultas, e a frase da regra fecha o PDF', async () => {
    const db = drizzle(pool, { schema }) as any;
    await q(`update produto set cru = true where tenant_id = $1 and nome in ('Lanche', 'Suco')`, [T]);
    try {
      await (WhatsappService.prototype as any).pdfDoCardapio.call({ db }, T);
      expect(recebidos.at(-1).flatMap((c: any) => c.itens.map((i: any) => i.nome)).sort()).toEqual(['Lanche *', 'Refri', 'Suco *']);
      expect(cabecalhos.at(-1)).toEqual({ nome: 'Loja do PDF', logoUrl: null, pe: `* ${ASTERISCO}` });
    } finally {
      await q(`update produto set cru = null where tenant_id = $1`, [T]);
    }
    // O PDF de verdade: a frase inteira, também quando os itens enchem a página.
    const { gerarCardapioPdf } = jest.requireActual('./cardapio-pdf');
    for (const n of [1, 60]) {
      const itens = Array.from({ length: n }, (_, i) => ({ nome: `Prato ${i + 1}`, precoVenda: 10 }));
      const paginas = paginasDoPdf(await gerarCardapioPdf({ nome: 'Loja', pe: `* ${ASTERISCO}` }, [{ nome: 'Pratos', itens }]));
      expect(paginas.join('\n').replace(/\s+/g, ' ')).toContain(`* ${ASTERISCO}`);
    }
  });
});
