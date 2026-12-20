import { DrizzleQueryError } from 'drizzle-orm';
import { PgPreparedQuery } from 'drizzle-orm/pg-core';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ERRO DO BANCO SAI COMO O POSTGRES O MANDOU. Desde a 0.44 o Drizzle embrulha toda falha de consulta num `DrizzleQueryError`: o
// `code` (23505, 42P01, 40P01…), o `constraint` e o `detail` passam para `cause`, e a mensagem vira a consulta inteira com os
// PARÂMETROS — telefone, nome e endereço de cliente iriam para o log. O Regem decide pelo `code` em mais de duzentos lugares (a
// recusa com motivo, a tabela que só existe na nuvem, a nova tentativa no impasse), e um lugar esquecido falharia calado.
// Por isso o embrulho sai AQUI, no único ponto por onde passa toda consulta (a solta, a da transação e a montada), e nenhum
// serviço muda. Importado pelo `drizzle.module.ts` e, nos testes, pelo `setupFiles` do jest. O `erro-original.spec.ts` reprova
// se uma versão nova do Drizzle mudar o lugar.

const proto = PgPreparedQuery.prototype as any;
const MARCA = Symbol.for('regem.erro-original');

if (!proto[MARCA]) {
  const original = proto.queryWithCache;
  if (typeof original !== 'function')
    throw new Error('O Drizzle mudou por onde as consultas passam (PgPreparedQuery.queryWithCache): reveja src/db/erro-original.ts.');
  proto.queryWithCache = async function (this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (e) {
      throw e instanceof DrizzleQueryError && e.cause ? e.cause : e;
    }
  };
  Object.defineProperty(proto, MARCA, { value: true });
}
