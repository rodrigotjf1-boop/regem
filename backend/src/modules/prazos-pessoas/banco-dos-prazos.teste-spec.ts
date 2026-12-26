import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao } from '../../auth/permissoes';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade da `prazos-pessoas-pg.spec.ts`. SCHEMA PRÓPRIO: as tabelas só da nuvem (a Contratação, o calendário, o PIN de
// aprovação, os papéis e as daqui) rodam num schema só da spec, e o resto (empresa, loja, pessoa, escala, ponto, venda) vem do banco,
// que no CI é dividido com as outras specs.

export const URL_PG = process.env.TEST_PG_URL;
export const SCHEMA = `teste_prazos_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

/** Só o relógio para: o que o `pg` e o Nest usam para esperar continua de verdade. */
export const SO_O_RELOGIO: any[] = [
  'nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance',
];

const PASTA = join(__dirname, '../../../../database/migrations');
/** Na ordem em que a nuvem as recebeu. */
const CADEIA = [
  '389_vagas_e_candidatos', '397_candidato_distancia', '427_candidato_confirmacao', '430_vaga_abertura', '461_calendario_da_loja',
  '576_colaborador_dados_pessoais', '580_pre_entrevista', '581_vaga_clt', '583_admissao', '584_contrato', '598_mister_pin_de_aprovacao',
  '602_vencimentos', '617_leitor_de_documentos',
];
export const DESTA_FRENTE = '625_prazos_das_pessoas';

/** O que a spec apaga entre um teste e outro, dos filhos para os pais. */
const DAQUI = [
  'prazo_pessoa_evento', 'prazo_pessoa_comprovante', 'prazo_pessoa_ferias', 'prazo_pessoa_convencao_loja', 'prazo_pessoa_convencao',
  'prazo_pessoa_dados', 'prazo_pessoa_ajuste', 'prazo_pessoa_pin',
];

export type LinhaDaConferencia = { objeto: string; ok: boolean };

export class BancoDosPrazos {
  admin!: Pool;
  pool!: Pool;
  db: any;
  /** As empresas da spec: a do protótipo e a vizinha, que nunca pode aparecer. */
  readonly T = randomUUID();
  readonly T2 = randomUUID();
  conferencia: LinhaDaConferencia[] = [];

  q = async (texto: string, valores: any[] = []): Promise<any[]> => (await this.pool.query(texto, valores)).rows as any[];

  async montar(): Promise<void> {
    this.admin = new Pool({ connectionString: URL_PG, max: 2 });
    await this.admin.query(`create schema ${SCHEMA}`);
    this.pool = new Pool({ connectionString: URL_PG, max: 8, application_name: SCHEMA, options: `-c search_path=${SCHEMA},public -c timezone=UTC` });
    this.db = drizzle(this.pool, { schema });
    for (const nome of CADEIA) await this.aplicar(nome);
    await this.aplicar(DESTA_FRENTE);
    const r = await this.aplicar(DESTA_FRENTE);
    this.conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows;
    await this.q(`insert into empresa (id, nome) values ($1, 'Bar do Teste'), ($2, 'Outra empresa do teste')`, [this.T, this.T2]);
  }

  async desmontar(): Promise<void> {
    await this.pool?.end();
    if (!this.admin) return;
    await this.admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    const delas = [[this.T, this.T2]];
    for (const t of ['comanda', 'dia_especial', 'ponto_ajuste', 'ponto_marcacao', 'tarefa_instancia', 'escala_alocacao', 'escala_regra', 'etiqueta', 'turno', 'contador', 'colaborador', 'perfil_acesso', 'funcao', 'setor', 'unidade'])
      await this.admin.query(`delete from ${t} where tenant_id = any($1::uuid[])`, delas).catch(() => {});
    // A trilha da auditoria não se apaga: a empresa de teste fica, sem nada dentro.
    await this.admin.query(`delete from empresa where id = any($1::uuid[])`, delas).catch(() => {});
    await this.admin.end();
  }

  /** Entre um teste e outro: tudo o que os prazos guardam, e mais o que o teste disser. */
  async limpar(...outras: string[]): Promise<void> {
    for (const t of [...DAQUI, ...outras]) await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]);
  }

  private aplicar(nome: string): Promise<any> {
    const texto = comTravaDaEmpresa(readFileSync(join(PASTA, `${nome}.sql`), 'utf8'));
    return repetirNaCorridaDeCatalogo(async () => {
      const c = await this.pool.connect();
      try {
        await c.query('begin');
        const r: any = await c.query(texto);
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  }

  // ─── Quem existe na empresa ─────────────────────────────────────────────────────────

  async loja(t: string, nome: string): Promise<string> {
    return (await this.q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nome]))[0].id;
  }

  /** Uma pessoa com a função do nível dela: os guardas leem o perfil no banco a cada sessão, não no token. */
  async pessoa(t: string, nome: string, loja: string | null, o: { nivel?: string; vinculo?: string; funcao?: string; funcaoId?: string } = {}): Promise<string> {
    const funcaoId =
      o.funcaoId ??
      (await this.q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id::text as id`, [t, o.funcao ?? `Função de ${nome}`, o.nivel ?? 'execucao']))[0].id;
    const [{ id }] = await this.q(
      `insert into colaborador (tenant_id, nome, unidade_id, funcao_id, vinculo) values ($1, $2, $3, $4, $5) returning id::text as id`,
      [t, nome, loja, funcaoId, o.vinculo ?? 'clt'],
    );
    return id;
  }

  /** Quem entra no app, com as permissões de fábrica do nível. */
  async usuario(t: string, nome: string, nivel: 'presidente' | 'gerente' | 'supervisao' | 'execucao', loja: string | null): Promise<AuthUser> {
    return {
      tenantId: t, colaboradorId: await this.pessoa(t, nome, loja, { nivel }), categoria: nivel, nome, unidadeId: loja,
      permissoes: perfilPadrao(nivel).permissoes,
    } as AuthUser;
  }

  // ─── O que dá errado, e o que acontece junto ──────────────────────────────────────────────

  /** O banco que falha na instrução que contém este trecho: a prova do "tudo ou nada", com o banco de verdade por baixo. */
  queFalha(trecho: string): any {
    const dialeto = new PgDialect();
    const embrulhar = (alvo: any): any =>
      new Proxy(alvo, {
        get(o, chave) {
          if (chave === 'execute')
            return async (c: any) => {
              if (dialeto.sqlToQuery(c).sql.replace(/\s+/g, ' ').includes(trecho)) throw new Error(`falha de propósito: ${trecho}`);
              return o.execute(c);
            };
          if (chave === 'transaction') return (fn: any, ...resto: any[]) => o.transaction((tx: any) => fn(embrulhar(tx)), ...resto);
          const v = o[chave];
          return typeof v === 'function' ? v.bind(o) : v;
        },
      });
    return embrulhar(this.db);
  }

  /**
   * O cruzamento de verdade (V72): a conexão do teste segura a trava, as tarefas partem, e só quando TODAS estão presas atrás dela a
   * trava sai. Conta só as sessões desta spec (ERR-1946).
   */
  async aoMesmoTempo<V>(segurar: (c: PoolClient) => Promise<unknown>, tarefas: Array<() => Promise<V>>): Promise<Array<PromiseSettledResult<V>>> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await segurar(c);
      const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
      const soltas = Promise.allSettled(tarefas.map((t) => t()));
      let presas = 0;
      try {
        for (let volta = 0; presas < tarefas.length; volta++) {
          if (volta > 800) throw new Error(`só ${presas} de ${tarefas.length} esperaram a trava`);
          await new Promise((r) => setTimeout(r, 10));
          const { rows } = await this.admin.query(
            `with recursive presos(pid) as (
               select pid from pg_stat_activity where application_name = $2 and $1::int = any(pg_blocking_pids(pid))
               union
               select a.pid from pg_stat_activity a join presos p on p.pid = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
             select count(*)::int as n from presos`,
            [pid, SCHEMA],
          );
          presas = Number(rows[0].n);
        }
      } finally {
        await c.query('rollback');
      }
      return await soltas;
    } finally {
      c.release();
    }
  }
}

/** A recusa esperada, pelo código que a tela lê. */
export async function recusaDe(p: Promise<unknown>, code: string): Promise<any> {
  const e: any = await p.then(
    (v) => ({ message: `não recusou: ${JSON.stringify(v)?.slice(0, 200)}` }),
    (x) => x,
  );
  const corpo = e?.getResponse?.();
  expect(corpo?.code ?? e?.message).toBe(code);
  return corpo;
}
