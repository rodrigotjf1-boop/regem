import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from './fichas.service';
import { UpdateFichaDto } from './dto/update-ficha.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE (prompt único, "Rodada 1"), a parte do SERVIDOR de dois achados da tela das fichas, contra o Postgres real
// (TEST_PG_URL). A correção de cada um está na tela (`app/fichas/page.tsx`); aqui fica o contrato que ela usa:
//  • EST-R1-39: a sub-receita com R$ 5 de ingrediente e R$ 4 de embalagem do delivery, num produto a R$ 20 — o servidor conta
//    R$ 5 (25%) no balcão e R$ 9 (45%) no delivery, e devolve de cada ficha o custo de cada venda (balcão, delivery e o só dos
//    ingredientes, `custoPorcaoInsumos`) para a tela somar a sub-receita pelo canal (`check:embalagem` compara as contas);
//  • EST-R1-40: limpar o preço de venda manda `null` — ele passa pelo pipe da API (V100) e o serviço limpa; ausente mantém.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-r1-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (corpo: any) => pipe.transform(corpo, { type: 'body', metatype: UpdateFichaDto, data: '' }) as Promise<UpdateFichaDto>;

descrever('ficha técnica — auditoria do Estoque R1 (39 e 40, o servidor)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const fichas = new FichasService(db, { registrar: async () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste ${nome}`]))[0].id as string;
    empresas.push(t);
    return t;
  }

  it('EST-R1-39: sub-receita com embalagem do delivery — a ficha-mãe custa R$ 5 (25%) no balcão e R$ 9 (45%) no delivery', async () => {
    const t = await empresa('sub com embalagem do delivery');
    const molho: any = await fichas.create(t, {
      nome: 'Molho da casa',
      rendimento: 1,
      rendimentoUnidade: 'porção',
      ingredientes: [
        { insumoNome: 'Tomate', quantidade: 1, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 5 },
        { insumoNome: 'Pote do delivery', quantidade: 1, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 4, somenteDelivery: true },
      ] as any,
    } as any);
    expect([molho.custoPorcao, molho.custoPorcaoDelivery, molho.custoPorcaoInsumos]).toEqual([5, 9, 5]);
    const prato: any = await fichas.create(t, {
      nome: 'Prato com molho',
      rendimento: 1,
      rendimentoUnidade: 'porção',
      precoVenda: 20,
      ingredientes: [{ insumoNome: 'Molho da casa', subFichaId: molho.id, quantidade: 1, unidade: 'porção', fatorCorrecao: 1, custoUnitario: 0 }] as any,
    } as any);
    expect({ balcao: prato.custoPorcao, cmv: prato.cmv, delivery: prato.custoPorcaoDelivery, cmvDelivery: prato.cmvDelivery, dois: prato.temCustoDelivery })
      .toEqual({ balcao: 5, cmv: 25, delivery: 9, cmvDelivery: 45, dois: true });
    // A lista (que a tela lê para somar a sub-receita) traz os três custos da sub-receita.
    const naLista = ((await fichas.list(t)) as any[]).find((f) => f.id === molho.id);
    expect([naLista.custoPorcao, naLista.custoPorcaoDelivery, naLista.custoPorcaoInsumos]).toEqual([5, 9, 5]);
  });

  it('EST-R1-40: preço R$ 32 limpo na ficha → o `null` passa pelo pipe da API e o serviço grava vazio; ausente mantém; R$ 28 troca', async () => {
    const t = await empresa('limpar preco');
    const f: any = await fichas.create(t, { nome: 'Lanche', rendimento: 1, precoVenda: 32, ingredientes: [] } as any);
    expect(Number(f.precoVenda)).toBe(32);
    const semPreco = await pelaApi({ nome: 'Lanche', precoVenda: null });
    expect(semPreco).toHaveProperty('precoVenda', null); // o pipe não descarta o `null`
    expect(((await fichas.update(t, f.id, semPreco)) as any).precoVenda).toBeNull();
    expect((await q(`select preco_venda from ficha_tecnica where id = $1`, [f.id]))[0].preco_venda).toBeNull();
    await fichas.update(t, f.id, await pelaApi({ precoVenda: 28 }));
    const ausente: any = await fichas.update(t, f.id, await pelaApi({ nome: 'Lanche novo' }));
    expect([ausente.nome, Number(ausente.precoVenda)]).toEqual(['Lanche novo', 28]);
  });
});
