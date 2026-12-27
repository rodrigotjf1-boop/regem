import type { DrizzleDB } from '../db/drizzle.module';
import { repetirNoImpasse } from './repetir-no-impasse';

// UMA TRANSAÇÃO COM O QUE FICA PARA DEPOIS. A auditoria e os avisos têm conexão própria: dentro da transação, pediriam uma segunda
// conexão ao mesmo pool (V136), e o que fosse desfeito já teria sido contado (V167). Quem grava deixa cada um em `depois`, e eles só
// saem com a transação confirmada. No impasse, tudo recomeça, e a fila também: nada do que foi desfeito sai duas vezes.

/** O que fica para depois de confirmar a transação (a auditoria, o aviso). */
export type Depois = (f: () => Promise<unknown>) => void;

/** `fn` só mexe no banco, e só pelo `tx`: no impasse ela roda outra vez, do começo. */
export async function transacaoComDepois<T>(db: DrizzleDB, fn: (tx: DrizzleDB, depois: Depois) => Promise<T>): Promise<T> {
  let fila: (() => Promise<unknown>)[] = [];
  const r = await repetirNoImpasse(() => {
    fila = [];
    return db.transaction((tx) => fn(tx as unknown as DrizzleDB, (f) => void fila.push(f)));
  });
  for (const f of fila) await f();
  return r;
}
