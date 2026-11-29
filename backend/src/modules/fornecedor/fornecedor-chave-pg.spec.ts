import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FornecedorService } from './fornecedor.service';
import { CreateFornecedorDto } from './dto/create-fornecedor.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EST-R2-21 (auditoria do Estoque, rodada 2, 29/11/2026): o duplo clique em "Criar" fornecedor na ficha do produto
// mandava dois POST com o mesmo nome — dois cadastros, e a ficha ligava os dois. Com a chave da intenção, o 2º envio
// devolve o primeiro; homônimos de verdade (chaves diferentes) seguem possíveis.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fornecedor-chave-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(60_000);

descrever('fornecedor: a mesma intenção cria um só (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let s: FornecedorService;
  const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    s = new FornecedorService(drizzle(pool, { schema }) as any);
  });
  afterAll(async () => {
    for (const id of empresas) {
      await q(`delete from fornecedor where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });
  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Fornecedor chave ${t.slice(0, 6)}`]);
    empresas.push(t);
    return t;
  }
  const quantos = async (t: string) => (await q(`select count(*)::int as n from fornecedor where tenant_id = $1`, [t]))[0].n as number;

  it('dois envios simultâneos com a mesma chave: um cadastro, o mesmo id nas duas respostas', async () => {
    const t = await empresa();
    const chave = randomUUID();
    const [a, b] = await Promise.all([
      s.create(t, { nome: 'Fornecedor teste', chave } as any),
      s.create(t, { nome: 'Fornecedor teste', chave } as any),
    ]);
    expect(a.id).toBe(b.id);
    expect(await quantos(t)).toBe(1);
    // reenviar depois (resposta perdida) devolve o mesmo
    const c: any = await s.create(t, { nome: 'Fornecedor teste', chave } as any);
    expect(c.id).toBe(a.id);
    expect(await quantos(t)).toBe(1);
  });

  it('homônimos de verdade (chaves diferentes) e o envio sem chave seguem criando', async () => {
    const t = await empresa();
    await s.create(t, { nome: 'Atacado', chave: randomUUID() } as any);
    await s.create(t, { nome: 'Atacado', chave: randomUUID() } as any);
    await s.create(t, { nome: 'Atacado' } as any);
    expect(await quantos(t)).toBe(3);
  });

  it('a mesma chave em OUTRA empresa não devolve o fornecedor da primeira', async () => {
    const t1 = await empresa();
    const t2 = await empresa();
    const chave = randomUUID();
    const a: any = await s.create(t1, { nome: 'Da loja 1', chave } as any);
    const b: any = await s.create(t2, { nome: 'Da loja 2', chave } as any);
    expect(b.id).not.toBe(a.id);
    expect(b.nome).toBe('Da loja 2');
  });

  it('a chave passa pelo ValidationPipe da API (whitelist) e a inválida é recusada', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const chave = randomUUID();
    const dto: any = await pipe.transform({ nome: 'Fornecedor teste', chave }, { type: 'body', metatype: CreateFornecedorDto });
    expect(dto.chave).toBe(chave);
    await expect(pipe.transform({ nome: 'Fornecedor teste', chave: 'x y' }, { type: 'body', metatype: CreateFornecedorDto })).rejects.toBeDefined();
  });
});
