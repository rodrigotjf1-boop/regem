import { DrizzleQueryError } from 'drizzle-orm';
import { PgPreparedQuery } from 'drizzle-orm/pg-core';
import { types } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O BANCO RESPONDE CHEGA AO SERVIÇO COMO O POSTGRES O MANDOU. Duas coisas que o Drizzle mudou entre a 0.33 e a 0.45 e de que
// o Regem inteiro depende ficam presas aqui, num lugar só, para nenhum serviço mudar. Importado pelo `drizzle.module.ts` e, nos
// testes, pelo `setupFiles` do jest. O `contrato-do-banco.spec.ts` reprova se uma versão nova do Drizzle mudar o lugar delas.

// 1) O ERRO. Desde a 0.44 o Drizzle embrulha toda falha de consulta num `DrizzleQueryError`: o `code` (23505, 42P01, 40P01…), o
//    `constraint` e o `detail` passam para `cause`, e a mensagem vira a consulta inteira com os PARÂMETROS — telefone, nome e
//    endereço de cliente iriam para o log. O Regem decide pelo `code` em mais de duzentos lugares (a recusa com motivo, a tabela que
//    só existe na nuvem, a nova tentativa no impasse), e um lugar esquecido falharia calado. O embrulho sai no único ponto por onde
//    passa toda consulta: a solta, a da transação e a montada.
const proto = PgPreparedQuery.prototype as any;
const MARCA = Symbol.for('regem.erro-original');

if (!proto[MARCA]) {
  const original = proto.queryWithCache;
  if (typeof original !== 'function')
    throw new Error('O Drizzle mudou por onde as consultas passam (PgPreparedQuery.queryWithCache): reveja src/db/contrato-do-banco.ts.');
  proto.queryWithCache = async function (this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (e) {
      throw e instanceof DrizzleQueryError && e.cause ? e.cause : e;
    }
  };
  Object.defineProperty(proto, MARCA, { value: true });
}

// 2) AS DATAS. Até a 0.33, abrir o `drizzle(…)` trocava os conversores do `pg` no processo inteiro: `timestamptz`, `timestamp`, `date`
//    e `interval` voltam em TEXTO, também na conexão usada por fora do Drizzle. A versão nova só faz isso nas consultas dela; por
//    fora, a data viraria `Date` (o dia lido à meia-noite do fuso da máquina e os microssegundos perdidos). Segue como era.
const emTexto = (v: string) => v;
for (const tipo of [types.builtins.TIMESTAMPTZ, types.builtins.TIMESTAMP, types.builtins.DATE, types.builtins.INTERVAL]) types.setTypeParser(tipo, emTexto as any);
