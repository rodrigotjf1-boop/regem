// A SEPARAÇÃO POR EMPRESA DENTRO DO BANCO (AG0, A18, etapa E1). Ver docs/rls-multitenant.md.
//
// O pool do caminho com a barreira: cada consulta roda com a empresa do pedido fixada no banco (`app.tenant`) e com o papel
// SEM bypass (`regem_rls`), e as regras da mig 615 só deixam ver e gravar as linhas dela. A conexão é a de sempre (E3): o login
// da API troca de papel dentro da transação (`set_config('role', …, true)`, o mesmo jeito do PostgREST) — nenhuma senha a mais,
// nenhum segundo grupo de conexões no pooler. O pooler da Supabase está em modo transação: a empresa e o papel só valem dentro
// de uma transação. Por isso:
//  • a consulta solta vai NUMA IDA SÓ (E2): o `set_config` e a consulta no mesmo lote do protocolo estendido, com um
//    `Sync` só no fim — o lote inteiro é uma transação implícita, a empresa vale para a consulta e acaba com ela. A
//    consulta com nome preparado ou com mais de um comando no texto (o protocolo estendido não aceita) vai pelo jeito
//    da E1: `begin; set_config` numa ida, a consulta e o `commit`;
//  • a transação do Drizzle (`db.transaction`) recebe o `set_config` na mesma ida do `begin` dela.
// Nada de transação no pedido inteiro: a chamada à IA, à Meta ou ao iFood nunca acontece com a transação aberta (V167).
//
// Sem a empresa no contexto, a consulta RECUSA antes de pegar a conexão — nunca roda sem a empresa e a recusa nunca
// deixa uma conexão emprestada: a conferência mora no `connect()`, antes de o Drizzle receber a conexão.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, PoolClient, PoolConfig, Query } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const contexto = new AsyncLocalStorage<{ empresa: string }>();

/** O papel do banco que a barreira usa (mig 615): sem login, sem bypass, só com as tabelas que têm regra. */
export const PAPEL_DA_BARREIRA = 'regem_rls';
const NOME_DE_PAPEL = /^[a-z_][a-z0-9_]{0,62}$/;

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
 * a rodar para sempre com a empresa daquele primeiro pedido. Esses pontos começam por aqui. (Conferido na E3: hoje nenhum precisa —
 * os caches do código são por empresa ou de conteúdo igual para todas, e nenhum temporizador nasce no pedido para ficar.)
 */
export function semEmpresaNoBanco<T>(fn: () => T): T {
  return contexto.exit(fn);
}

/**
 * A leitura que olha OUTRAS empresas de propósito: o e-mail de entrada (único no sistema), a loja da 99 já ligada a outra
 * empresa, as vagas do parceiro. No caminho com a empresa o banco só mostra as linhas dela, e a conferência passaria sempre. Aqui
 * ela vai pela conexão de sempre (`db`); fora do caminho nada muda: roda com o executor de quem chamou (a transação dele, se houver).
 */
export async function foraDaEmpresa<E, T>(db: E, executor: E, fn: (conexao: E) => PromiseLike<T>): Promise<T> {
  if (!empresaNoBanco()) return await fn(executor);
  return await semEmpresaNoBanco(async () => await fn(db));
}

/**
 * O db de um serviço que é da DISTRIBUIÇÃO (o número do Mister, o certificado da DMS): mesmo chamado de dentro do pedido de uma
 * empresa no caminho, ele vai pela conexão de sempre. O `db` do Nest escolhe o caminho na hora em que o método é lido
 * (`comCaminhoPorEmpresa`); aqui essa leitura acontece fora da empresa.
 */
export function dbForaDaEmpresa<E extends object>(db: E): E {
  return new Proxy(db, { get: (alvo, prop) => semEmpresaNoBanco(() => Reflect.get(alvo, prop, alvo)) });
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

// O UUID e o nome do papel foram conferidos pelas expressões acima (só letra, número, hífen e sublinhado): vão no texto com
// segurança, e o `begin` e os dois `set_config` saem numa ida só (protocolo simples, sem parâmetros).
const empresaEPapel = (empresa: string, papel: string) => `select set_config('app.tenant', '${empresa}', true), set_config('role', '${papel}', true)`;

// A CONSULTA SOLTA NUMA IDA SÓ (A18, E2). O laboratório da E2 mediu o jeito da E1 (begin, consulta, commit: três idas)
// deixando o pedido duas vezes mais lento quando a ida ao banco pesa. No protocolo estendido, tudo o que vai antes do
// `Sync` é UMA transação implícita (a mesma conexão do pooler em modo transação): o Parse/Bind/Execute do `set_config`
// vai antes dos da consulta, sem `Sync` no meio, e as duas respostas dele (a linha e o fim do comando) não chegam a quem
// pediu. A empresa e o papel valem só até o `Sync`. A falha da consulta desfaz o lote inteiro — os `set_config` junto. Se o papel
// não pode ser assumido (a mig 615 não rodou neste banco), o preâmbulo falha e a consulta não roda: nunca segue sem a barreira.
const PRELUDIO = `select set_config('app.tenant', $1, true), set_config('role', $2, true)`;
const QueryDoPg = Query as any;

class ConsultaComEmpresa extends QueryDoPg {
  private preludioAberto = true;
  private readonly empresaDaConsulta: string;
  private readonly papelDaConsulta: string;

  constructor(config: any, empresa: string, papel: string, callback: (erro: any, resultado: any) => void) {
    super(config, undefined, callback);
    this.empresaDaConsulta = empresa;
    this.papelDaConsulta = papel;
  }

  /** Sempre o protocolo estendido: é ele que deixa dois comandos na mesma transação implícita. */
  requiresPreparation() {
    return true;
  }

  /** O `set_config` (sem `Describe`: a resposta dele é só a linha e o fim do comando) e depois a consulta com o `Sync`.
   * O `submit` do pg chama isto com o envio represado: sai tudo numa escrita só. */
  prepare(connection: any) {
    connection.parse({ text: PRELUDIO, name: '', types: [] });
    connection.bind({ portal: '', statement: '', values: [this.empresaDaConsulta, this.papelDaConsulta] });
    connection.execute({ portal: '', rows: 0 });
    super.prepare(connection);
  }

  handleRowDescription(msg: any) {
    if (!this.preludioAberto) super.handleRowDescription(msg);
  }

  handleDataRow(msg: any) {
    if (!this.preludioAberto) super.handleDataRow(msg);
  }

  handleCommandComplete(msg: any, connection: any) {
    if (this.preludioAberto) {
      this.preludioAberto = false;
      return;
    }
    super.handleCommandComplete(msg, connection);
  }
}

// O comando que abre ou fecha transação mudaria a do lote (um `begin` deixaria a conexão devolvida no meio de uma):
// vai pelo jeito da E1, em que ele só gera um aviso dentro da transação curta.
const CONTROLE_DE_TRANSACAO = /^\s*(begin|start|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i;

/** Cabe numa ida só: texto de um comando (com parâmetros o protocolo já é o estendido; sem eles, o texto com `;` no meio
 * pode ter vários comandos — vai pelo jeito da E1, que aceita), sem nome preparado, sem leitura em páginas, sem pedir o
 * protocolo simples e sem abrir ou fechar transação. */
function cabeNumaIda(cfg: any, values: any): boolean {
  if (cfg === null || cfg === undefined) return false;
  if (typeof cfg !== 'string') {
    if (typeof cfg.submit === 'function' || cfg.name || cfg.rows || cfg.queryMode === 'simple' || typeof cfg.text !== 'string') return false;
  }
  const texto: string = typeof cfg === 'string' ? cfg : cfg.text;
  if (CONTROLE_DE_TRANSACAO.test(texto)) return false;
  const valores = values ?? (typeof cfg === 'string' ? undefined : cfg.values);
  if (Array.isArray(valores) && valores.length > 0) return true;
  return !texto.replace(/[\s;]+$/, '').includes(';');
}

/** O erro de SQL (o código de 5 posições do Postgres) deixa a conexão boa; o resto (a conexão caiu) a descarta. */
const conexaoQuebrou = (e: any) => !(typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code));

const EMPRESA = Symbol('regem.empresaDaConexao');
const ORIGINAL = Symbol('regem.queryOriginal');
type Marcado = PoolClient & { [EMPRESA]?: string; [ORIGINAL]?: (...a: any[]) => any };

/** O `begin` da transação do Drizzle (texto exato "begin", com ou sem a configuração dela) leva a empresa junto. */
function marcar(client: PoolClient, empresa: string, papel: string): PoolClient {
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
        const novo = `${texto.trim()}; ${empresaEPapel(c[EMPRESA] as string, papel)}`;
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
  private readonly papel: string;

  constructor(config?: PoolConfig, papel: string = PAPEL_DA_BARREIRA) {
    super(config);
    if (!NOME_DE_PAPEL.test(papel)) throw new Error('papel inválido para a separação no banco');
    this.papel = papel;
  }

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
        const marcado = marcar(client, empresa, this.papel);
        return callback(err, marcado, (erro?: any) => (marcado as any).release(erro));
      });
    }
    let empresa: string;
    try {
      empresa = empresaOuRecusa();
    } catch (e) {
      return Promise.reject(e);
    }
    return super.connect().then((client) => marcar(client, empresa, this.papel));
  }

  /** A consulta solta: numa ida só, com a empresa na transação implícita do lote; a que não cabe (ver `cabeNumaIda`),
   * numa transação curta com a empresa, a consulta e o `commit`. */
  query(cfg: any, values?: any, callback?: any): any {
    if (typeof values === 'function' || typeof callback === 'function') throw new Error('PoolComEmpresa: use a forma com promessa');
    let empresa: string;
    try {
      empresa = empresaOuRecusa();
    } catch (e) {
      return Promise.reject(e);
    }
    if (cabeNumaIda(cfg, values)) {
      return (async () => {
        const client = (await super.connect()) as Marcado;
        // A `Query` do pg escreve no objeto que recebe: vai uma cópia, nunca o de quem chamou.
        const config: any = typeof cfg === 'string' ? { text: cfg } : { ...cfg };
        if (values) config.values = values;
        return new Promise((ok, falha) => {
          let devolvida = false;
          const devolver = (erro?: Error) => {
            if (devolvida) return false;
            devolvida = true;
            client.release(erro);
            return true;
          };
          // O pg pode chamar duas vezes (a falha no `bind` e depois o `ReadyForQuery`): vale a primeira.
          const consulta = new ConsultaComEmpresa(config, empresa, this.papel, (erro: any, resultado: any) => {
            if (erro) {
              if (devolver(conexaoQuebrou(erro) ? (erro instanceof Error ? erro : new Error(String(erro))) : undefined)) falha(erro);
            } else if (devolver()) {
              ok(resultado);
            }
          });
          try {
            c(client)(consulta);
          } catch (e) {
            if (devolver(e instanceof Error ? e : new Error(String(e)))) falha(e);
          }
        });
      })();
    }
    return (async () => {
      const client = (await super.connect()) as Marcado;
      const q = c(client);
      let quebrou: unknown;
      try {
        await q(`begin; ${empresaEPapel(empresa, this.papel)}`);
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

/**
 * A conferência ao ligar o caminho: o papel da barreira existe, a API pode assumi-lo e toda tabela com empresa tem a regra. Só lê o
 * catálogo; quem chama decide o que fazer com a resposta (o módulo do banco avisa no log).
 */
export async function conferirBarreira(
  pool: Pool,
  papel: string = PAPEL_DA_BARREIRA,
  esquema = 'public',
): Promise<{ existe: boolean; pode: boolean; semRegra: string[] }> {
  const { rows } = await pool.query(
    `select r.oid is not null as existe,
            case when r.oid is null then false else pg_has_role(current_user, r.oid, 'SET') end as pode,
            array(select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = $2 and c.relkind in ('r', 'p')
                     and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
                     and not exists (select 1 from pg_policy p where p.polrelid = c.oid and r.oid = any (p.polroles))
                   order by 1) as sem_regra
       from (select 1) um left join pg_roles r on r.rolname = $1`,
    [papel, esquema],
  );
  return { existe: rows[0].existe === true, pode: rows[0].pode === true, semRegra: rows[0].sem_regra ?? [] };
}

// A consulta crua da conexão (sem a troca do `begin` do Drizzle), para a transação curta da consulta solta.
const c = (client: Marcado) => (client[ORIGINAL] ?? client.query.bind(client)) as (...a: any[]) => Promise<any>;
