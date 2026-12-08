import { BadRequestException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { OrdemProducaoService } from '../ordem-producao/ordem-producao.service';
import { FichasService } from './fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, "Rodada 1" (PDF de 06/12/2026, main c5dbae14), FRENTE C — EST-R1-91, contra o Postgres real (TEST_PG_URL):
// a ficha que rende 1 kg com porção de 100 g (= 0,1 kg) aceitava trocar a unidade do rendimento para litro com a porção intacta, e a
// ordem de produção (`multiplicadorFicha`) passava a recusar toda ordem dela. Agora a troca da unidade do rendimento (ou das
// conversões) confere a porção já cadastrada com a MESMA régua da ordem (`porcaoNoRendimento`): sem conversão, 400 antes de gravar.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-r1c-porcao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('ficha técnica — a porção conferida quando o rendimento muda (auditoria do Estoque R1, EST-R1-91)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const fichas = new FichasService(db, { registrar: async () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  // A régua da ordem de produção, pelo método de verdade (não usa outra dependência do serviço).
  const multiplicadorDaOrdem = async (fichaId: string, porcoes: number) => {
    const [row] = await db.select().from(schema.fichaTecnica).where(eq(schema.fichaTecnica.id, fichaId));
    return (OrdemProducaoService.prototype as any).multiplicadorFicha.call(OrdemProducaoService.prototype, row, porcoes) as number;
  };

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['ficha_ingrediente', 'ficha_tecnica']) await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });
  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste ficha r1c ${nome}`]))[0].id as string;
    empresas.push(t);
    return t;
  }

  it('EST-R1-91: rende 1 kg, porção 100 g — trocar o rendimento para litro deixando a porção → 400, nada gravado; a ordem segue em 0,1 kg', async () => {
    const t = await empresa('porcao litro');
    const f: any = await fichas.create(t, { nome: 'Massa de teste', rendimento: 1, rendimentoUnidade: 'kg', porcaoTamanho: 100, porcaoUnidade: 'g' } as any);
    expect(await multiplicadorDaOrdem(f.id, 1)).toBeCloseTo(0.1, 9);

    const erro = await fichas.update(t, f.id, { nome: 'Massa de teste', rendimentoUnidade: 'litro' } as any).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException); // antes: aceito
    expect(String(erro.message)).toMatch(/A porção de 100 grama não se converte em litro/);
    const [gravada] = await q(`select rendimento_unidade, porcao_tamanho::float8 as tam, porcao_unidade from ficha_tecnica where id = $1`, [f.id]);
    expect(gravada).toEqual({ rendimento_unidade: 'kg', tam: 100, porcao_unidade: 'grama' });
    expect(await multiplicadorDaOrdem(f.id, 1)).toBeCloseTo(0.1, 9); // antes: a ordem recusava (400)

    // Controle: a troca para uma unidade que a porção alcança passa (grama: a ordem de 1 porção = 100 g).
    await fichas.update(t, f.id, { rendimentoUnidade: 'grama' } as any);
    expect(await multiplicadorDaOrdem(f.id, 1)).toBeCloseTo(100, 9);
    // E o mesmo litro com a porção tirada no mesmo pedido também passa (a porção que vai valer é a conferida).
    await fichas.update(t, f.id, { rendimentoUnidade: 'litro', porcaoTamanho: null } as any);
    expect(await multiplicadorDaOrdem(f.id, 2)).toBeCloseTo(2, 9);
  });

  it('EST-R1-91: as CONVERSÕES também — rende em saco (1 saco = 2 kg), porção 500 g; tirar a conversão → 400', async () => {
    const t = await empresa('porcao conversao');
    const f: any = await fichas.create(t, {
      nome: 'Farofa de teste', rendimento: 1, rendimentoUnidade: 'saco',
      conversoes: [{ unidadeDe: 'saco', fator: 2, unidadePara: 'kg' }],
      porcaoTamanho: 500, porcaoUnidade: 'g',
    } as any);
    expect(await multiplicadorDaOrdem(f.id, 1)).toBeCloseTo(0.25, 9);

    const erro = await fichas.update(t, f.id, { conversoes: [] } as any).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException); // antes: aceito, e a ordem recusava depois
    expect((await q(`select jsonb_array_length(conversoes) as n from ficha_tecnica where id = $1`, [f.id]))[0].n).toBe(1);
    expect(await multiplicadorDaOrdem(f.id, 1)).toBeCloseTo(0.25, 9);
  });
});
