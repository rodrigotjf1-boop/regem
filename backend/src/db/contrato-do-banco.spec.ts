import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { types } from 'pg';
import './contrato-do-banco';

// O erro do banco chega ao serviço como o Postgres o mandou, com o `code` no lugar de sempre e sem os parâmetros na mensagem —
// por todos os caminhos: a consulta solta, a montada (select, insert) e a de dentro da transação. E a data chega em texto.

const doBanco = () => Object.assign(new Error('duplicate key value violates unique constraint "uq_x"'), { code: '23505', constraint: 'uq_x', detail: 'Key (x)' });
const tabela = pgTable('cliente', { nome: text('nome') });

/** Uma conexão falsa do `pg`: aceita o começo e o fim da transação e recusa o resto. */
function banco() {
  const query = jest.fn(async (q: any) => {
    const texto = String(q?.text ?? q);
    if (/^(begin|rollback|commit)/i.test(texto)) return { rows: [] };
    throw doBanco();
  });
  return drizzle({ query, connect: async () => ({ query, release: () => undefined }) } as any);
}

describe('o erro do banco sai como o Postgres o mandou', () => {
  const caminhos: Record<string, () => Promise<unknown>> = {
    'a consulta solta': () => banco().execute(sql`select ${'21 5555-0101'}`),
    'o select montado': () => Promise.resolve(banco().select().from(tabela)),
    'o insert montado': () => Promise.resolve(banco().insert(tabela).values({ nome: 'Maria' })),
    'a consulta da transação': () => banco().transaction(async (tx) => tx.execute(sql`select ${'21 5555-0101'}`)),
  };
  for (const [nome, rodar] of Object.entries(caminhos))
    it(nome, async () => {
      const e: any = await rodar().then(
        () => null,
        (x) => x,
      );
      expect(e).toMatchObject({ code: '23505', constraint: 'uq_x', detail: 'Key (x)' });
      expect(e.message).toBe('duplicate key value violates unique constraint "uq_x"');
      expect(String(e.message)).not.toMatch(/Failed query|params|5555|Maria/);
    });
});

it('a data volta em texto também na conexão usada por fora do Drizzle: o dia certo e os microssegundos inteiros', () => {
  const ler = (tipo: number, v: string) => (types.getTypeParser(tipo as any, 'text') as any)(v);
  expect(ler(types.builtins.DATE, '2026-11-02')).toBe('2026-11-02');
  expect(ler(types.builtins.TIMESTAMPTZ, '2026-12-20 16:28:38.482123-03')).toBe('2026-12-20 16:28:38.482123-03');
  expect(ler(types.builtins.TIMESTAMP, '2026-12-20 16:28:38.482123')).toBe('2026-12-20 16:28:38.482123');
  expect(ler(types.builtins.INTERVAL, '01:30:00')).toBe('01:30:00');
});
