// A SEPARAÇÃO POR EMPRESA DENTRO DO BANCO (AG0, A18, etapa E1). Ver docs/rls-multitenant.md.
//
// O pool do caminho sem bypass: cada consulta roda com a empresa do pedido fixada no banco (`app.tenant`), e as
// políticas da mig 191 (papel `regem_rls`) só deixam ver e gravar as linhas dela. O pooler da Supabase está em modo
// transação: a variável só vale dentro de uma transação (`set_config(..., true)`). Por isso:
//  • a consulta solta vira uma transação CURTA: `begin; set_config` numa ida só, a consulta e o `commit`;
//  • a transação do Drizzle (`db.transaction`) recebe o `set_config` na mesma ida do `begin` dela.
// Nada de transação no pedido inteiro: a chamada à IA, à Meta ou ao iFood nunca acontece com a transação aberta (V167).
//
// Sem a empresa no contexto, a consulta RECUSA antes de pegar a conexão — nunca roda sem a empresa e a recusa nunca
// deixa uma conexão emprestada: a conferência mora no `connect()`, antes de o Drizzle receber a conexão.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, PoolClient } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const contexto = new AsyncLocalStorage<{ empresa: string }>();

/** A empresa do pedido em curso, se ele está no caminho com a separação no banco. */
export function empresaNoBanco(): string | undefined {
  return contexto.getStore()?.empresa;
}

/**
 * Roda `fn` (e tudo o que ela dispara) com a empresa fixada nas consultas do caminho sem bypass.
 *
 * A consulta do Drizzle é preguiçosa: só vai ao banco quando alguém chama o `then` dela. Se `fn` a devolve sem esperar
 * (`() => db.select()…`), quem a espera está FORA daqui, e ela iria ao banco sem a empresa (o pool recusa). Por isso o
 * `then` de um resultado assim é chamado aqui dentro, e quem chamou recebe uma Promise de verdade.
 */
export function comEmpresaNoBanco<T>(empresa: string, fn: () => T): T {
  if (!UUID.test(String(empresa))) throw new Error('empresa inválida para a separação no banco');
  return contexto.run({ empresa: empresa.toLowerCase() }, () => {
    const r: any = fn();
    if (r !== null && typeof r === 'object' && !(r instanceof Promise) && typeof r.then === 'function') {
      return new Promise((ok, falha) => r.then(ok, falha)) as T;
    }
    return r as T;
  });
}

/**
 * Roda `fn` FORA da empresa do pedido. O contexto é herdado por tudo o que o pedido dispara — também por um cache
 * preguiçoso (`this.x ??= this.carregar()`), um `setInterval` ou um aviso de evento iniciados dentro dele, que passariam
 * a rodar para sempre com a empresa daquele primeiro pedido. Esses pontos começam por aqui (a conferência é da E3).
 */
export function semEmpresaNoBanco<T>(fn: () => T): T {
  return contexto.exit(fn);
}

export class SemEmpresaNoBanco extends Error {
  constructor() {
    super('consulta sem a empresa no caminho com a separação no banco');
    this.name = 'SemEmpresaNoBanco';
  }
}

function empresaOuRecusa(): string {
  const e = empresaNoBanco();
  if (!e || !UUID.test(e)) throw new SemEmpresaNoBanco();
  return e;
}

// O UUID foi conferido pela expressão acima (só hexadecimal e hífen): vai no texto com segurança, e o `begin` e o
// `set_config` saem numa ida só (protocolo simples, sem parâmetros).
const beginComEmpresa = (empresa: string) => `begin; select set_config('app.tenant', '${empresa}', true)`;

const EMPRESA = Symbol('regem.empresaDaConexao');
const ORIGINAL = Symbol('regem.queryOriginal');
type Marcado = PoolClient & { [EMPRESA]?: string; [ORIGINAL]?: (...a: any[]) => any };

/** O `begin` da transação do Drizzle (texto exato "begin", com ou sem a configuração dela) leva a empresa junto. */
function marcar(client: PoolClient, empresa: string): PoolClient {
  const c = client as Marcado;
  c[EMPRESA] = empresa;
  if (!c[ORIGINAL]) {
    const original = client.query.bind(client);
    c[ORIGINAL] = original;
    (client as any).query = (cfg: any, ...resto: any[]) => {
      const texto = typeof cfg === 'string' ? cfg : cfg?.text;
      // Dois comandos numa ida só valem no protocolo simples: sem parâmetros e sem nome de consulta preparada.
      const semParametros = typeof cfg === 'string' ? !resto[0]?.length : !cfg?.values?.length && !resto[0]?.length && !cfg?.name;
      const semCallback = !resto.some((x) => typeof x === 'function');
      if (typeof texto === 'string' && semParametros && semCallback && /^\s*begin(\s+[a-z ]+)?\s*$/i.test(texto) && c[EMPRESA]) {
        const novo = `${texto.trim()}; select set_config('app.tenant', '${c[EMPRESA]}', true)`;
        // O `begin` da transação do Drizzle roda antes do `try` dela: se ele falha, quem pegou a conexão não a devolve.
        // A devolução sai daqui, descartando a conexão (ela é de uma vez só: nunca devolve duas vezes).
        return Promise.resolve(original(typeof cfg === 'string' ? novo : { ...cfg, text: novo }, ...resto)).catch((erro: unknown) => {
          (client as any).release(erro instanceof Error ? erro : new Error(String(erro)));
          throw erro;
        });
      }
      return original(cfg, ...resto);
    };
  }
  // A empresa desta entrega some na devolução: a próxima entrega marca a dela. A devolução vale uma vez por entrega.
  const devolver = client.release.bind(client);
  let devolvida = false;
  (client as any).release = (erro?: any) => {
    if (devolvida) return;
    devolvida = true;
    delete c[EMPRESA];
    return devolver(erro);
  };
  return client;
}

export class PoolComEmpresa extends Pool {
  /** A conexão para a transação do Drizzle: só com a empresa no contexto (senão recusa sem pegar conexão). */
  connect(): Promise<PoolClient>;
  connect(callback: (err: Error | undefined, client: PoolClient | undefined, done: (release?: any) => void) => void): void;
  connect(callback?: any): any {
    if (typeof callback === 'function') {
      let empresa: string;
      try {
        empresa = empresaOuRecusa();
      } catch (e) {
        callback(e, undefined, () => undefined);
        return;
      }
      // O `done` entregue é a devolução embrulhada (a que tira a marca da empresa), não a de dentro do pg-pool.
      return super.connect((err: any, client: any, done: any) => {
        if (!client) return callback(err, client, done);
        const marcado = marcar(client, empresa);
        return callback(err, marcado, (erro?: any) => (marcado as any).release(erro));
      });
    }
    let empresa: string;
    try {
      empresa = empresaOuRecusa();
    } catch (e) {
      return Promise.reject(e);
    }
    return super.connect().then((client) => marcar(client, empresa));
  }

  /** A consulta solta: uma transação curta com a empresa, a consulta e o `commit`. */
  query(cfg: any, values?: any, callback?: any): any {
    if (typeof values === 'function' || typeof callback === 'function') throw new Error('PoolComEmpresa: use a forma com promessa');
    let empresa: string;
    try {
      empresa = empresaOuRecusa();
    } catch (e) {
      return Promise.reject(e);
    }
    return (async () => {
      const client = (await super.connect()) as Marcado;
      const q = c(client);
      let quebrou: unknown;
      try {
        await q(beginComEmpresa(empresa));
        const r = await q(cfg, values);
        await q('commit');
        return r;
      } catch (e) {
        try {
          await q('rollback');
        } catch (e2) {
          quebrou = e2; // a conexão caiu: o pool a descarta
        }
        throw e;
      } finally {
        client.release(quebrou ? (quebrou as Error) : undefined);
      }
    })();
  }
}

// A consulta crua da conexão (sem a troca do `begin` do Drizzle), para a transação curta da consulta solta.
const c = (client: Marcado) => (client[ORIGINAL] ?? client.query.bind(client)) as (...a: any[]) => Promise<any>;
