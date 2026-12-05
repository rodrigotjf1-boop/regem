import { Inject, Injectable, Logger } from '@nestjs/common';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { auditLog } from '../../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Serialização estável (chaves ordenadas) — o hash não pode depender da ordem de
// chaves que o jsonb devolve, senão a verificação daria falso-positivo.
function stable(v: any): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}
// Forma canônica de um registro (SEM created_at — a integridade do relógio é
// controle separado; o seq já dá a ordem). hash = sha256(prev_hash | canônico).
function canonico(r: {
  tenantId: string; seq: number; unidadeId?: any; atorId?: any; atorPerfil?: any; atorTipo?: any;
  tipo?: any; acao?: any; entidadeTipo?: any; entidadeId?: any; detalhe?: any; origem?: any;
}): string {
  const base: Record<string, any> = {
    t: r.tenantId, s: r.seq, u: r.unidadeId ?? null,
    ai: r.atorId ?? null, ap: r.atorPerfil ?? null,
    ti: r.tipo ?? null, ac: r.acao ?? null,
    et: r.entidadeTipo ?? null, ei: r.entidadeId ?? null,
    d: r.detalhe ?? null, o: r.origem ?? 'web',
  };
  // `at` (actor_tipo) só entra na forma canônica quando NÃO é o default 'usuario'
  // — assim os registros ANTIGOS (todos 'usuario') continuam hasheando igual e a
  // cadeia existente permanece válida (F9.0).
  const at = r.atorTipo ?? 'usuario';
  if (at !== 'usuario') base.at = at;
  return stable(base);
}

export type AuditEntry = {
  tenantId: string;
  atorId?: string | null;
  atorPerfil?: string | null;
  atorTipo?: string | null; // 'usuario' (default) | 'suporte' | 'distribuicao' (F9.0)
  tipo: string;
  acao: string;
  detalhe?: any;
  origem?: string;
  unidadeId?: string | null;
  entidadeTipo?: string | null;
  entidadeId?: string | null;
};

@Injectable()
export class AuditoriaService {
  private readonly logger = new Logger('Auditoria');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // Registro imutável, ENCADEADO (append-only + hash-chain). Nunca deve derrubar a
  // operação principal. Um advisory lock por-tenant serializa a cadeia (sem fork em
  // inserts concorrentes); seq monotônico + hash do anterior tornam remoção/alteração
  // detectáveis por `verificarCadeia`.
  async registrar(e: AuditEntry) {
    try {
      // O impasse da trava da cadeia (duas auditorias da mesma empresa) derruba a transação inteira — repetir é seguro.
      await repetirNoImpasse(() => this.gravarNaCadeia(e));
    } catch (err) {
      // FIN-R1-13 (auditoria do Financeiro, 28/11/2026): a falha era engolida calada — a baixa, a sangria ou o fechamento
      // respondia "feito" e a trilha ficava sem a linha, sem rastro. A operação segue (a auditoria não a derruba), mas a falha
      // fica no log com o que identifica a ação — nunca o `detalhe`, que pode ter valores (V11).
      this.logger.error(
        `auditoria NÃO gravada: tenant ${e.tenantId}, ${e.tipo}/${e.acao}` +
          `${e.entidadeTipo ? `, ${e.entidadeTipo} ${e.entidadeId ?? ''}` : ''} — ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * A linha da auditoria DENTRO da transação de quem chama (PROMO-R1-15): a mudança e a trilha dela entram juntas ou nenhuma
   * entra — a falha aqui SOBE e desfaz a transação inteira (ao contrário do `registrar`, que nunca derruba a operação). A trava
   * da cadeia é a mesma (da transação de quem chama, solta no commit); quem chama repete a transação no impasse (40P01).
   */
  async registrarNaTransacao(tx: any, e: AuditEntry) {
    await this.gravarNaCadeia(e, tx);
  }

  private async gravarNaCadeia(e: AuditEntry, naTransacao?: any) {
    if (naTransacao) return this.gravarLinha(naTransacao, e);
    await this.db.transaction(async (tx) => this.gravarLinha(tx, e));
  }

  private async gravarLinha(tx: any, e: AuditEntry) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${e.tenantId}), 0)`);
    const prevRes: any = await tx.execute(sql`
      select seq, hash from audit_log
      where tenant_id = ${e.tenantId} and seq is not null
      order by seq desc limit 1`);
    const prev = (prevRes.rows ?? prevRes)[0];
    const seq = (Number(prev?.seq) || 0) + 1;
    const prevHash: string = prev?.hash ?? '';
    const hash = createHash('sha256')
      .update(prevHash + '|' + canonico({ ...e, seq }))
      .digest('hex');
    await tx.insert(auditLog).values({
      tenantId: e.tenantId,
      unidadeId: e.unidadeId ?? undefined,
      actorId: e.atorId ?? undefined,
      actorPerfil: e.atorPerfil ?? undefined,
      actorTipo: e.atorTipo ?? undefined, // default 'usuario' no schema (F9.0)
      tipo: e.tipo,
      acao: e.acao,
      detalhe: e.detalhe ?? undefined,
      entidadeTipo: e.entidadeTipo ?? undefined,
      entidadeId: e.entidadeId ?? undefined,
      origem: e.origem ?? 'web',
      seq,
      prevHash,
      hash,
    });
  }

  // Verifica a cadeia de um tenant: recomputa cada hash e confere o encadeamento e a
  // continuidade do seq. Retorna as quebras (adulteração/remoção/reordenação).
  async verificarCadeia(tenantId: string): Promise<{ ok: boolean; total: number; quebras: any[] }> {
    const res: any = await this.db.execute(sql`
      select seq, prev_hash as "prevHash", hash, tenant_id as "tenantId", unidade_id as "unidadeId",
             actor_id as "atorId", actor_perfil as "atorPerfil", actor_tipo as "atorTipo", tipo, acao,
             entidade_tipo as "entidadeTipo", entidade_id as "entidadeId", detalhe, origem
      from audit_log where tenant_id = ${tenantId} and seq is not null order by seq asc`);
    const rows = res.rows ?? res;
    const quebras: any[] = [];
    let prevHash = '';
    let esperado = 1;
    for (const r of rows) {
      const seq = Number(r.seq);
      if (seq !== esperado) quebras.push({ seq, motivo: `seq fora de sequência (esperado ${esperado}) — possível remoção` });
      esperado = seq + 1;
      const h = createHash('sha256').update((r.prevHash ?? '') + '|' + canonico({ ...r, seq })).digest('hex');
      if (h !== r.hash) quebras.push({ seq, motivo: 'hash não confere — registro adulterado' });
      if ((r.prevHash ?? '') !== prevHash) quebras.push({ seq, motivo: 'prev_hash não encadeia — registro removido/reordenado' });
      prevHash = r.hash;
    }
    return { ok: quebras.length === 0, total: rows.length, quebras };
  }

  private async rows(q: any): Promise<any[]> {
    const r: any = await this.db.execute(q);
    return r.rows ?? r;
  }

  // Trilha filtrável: tipo + busca (ator/ação/tipo/detalhe) + período (de/até).
  // Devolve os registros e os tipos distintos existentes (para os chips do front).
  async listar(
    tenantId: string,
    f: { tipo?: string; busca?: string; de?: string; ate?: string } = {},
  ) {
    const cond = [sql`a.tenant_id = ${tenantId}`];
    if (f.tipo) cond.push(sql`a.tipo = ${f.tipo}`);
    if (f.de) cond.push(sql`a.created_at::date >= ${f.de}`);
    if (f.ate) cond.push(sql`a.created_at::date <= ${f.ate}`);
    if (f.busca?.trim()) {
      const q = `%${f.busca.trim().toLowerCase()}%`;
      cond.push(sql`(
        lower(coalesce(c.nome,'')) like ${q}
        or lower(a.acao) like ${q}
        or lower(coalesce(a.tipo,'')) like ${q}
        or lower(coalesce(a.detalhe::text,'')) like ${q}
      )`);
    }
    const where = sql.join(cond, sql` and `);

    const registros = await this.rows(sql`
      select a.id, a.tipo, a.acao, a.detalhe,
             a.actor_id as "atorId", a.actor_perfil as "atorPerfil", a.origem,
             a.created_at as "criadoEm", c.nome as "atorNome"
      from audit_log a
      left join colaborador c on c.id = a.actor_id
      where ${where}
      order by a.created_at desc
      limit 300
    `);
    const tipos = await this.rows(sql`
      select distinct tipo from audit_log
      where tenant_id = ${tenantId} and tipo is not null and tipo <> ''
      order by tipo`);
    return { registros, tipos: tipos.map((t) => t.tipo as string) };
  }

  // Histórico de UMA entidade (ex.: os equipamentos), mais recentes primeiro — para a tela da
  // própria entidade mostrar quem mexeu. Só leitura, sempre da empresa.
  async listarPorEntidade(tenantId: string, entidadeTipo: string, limite = 100) {
    const n = Math.min(Math.max(Math.trunc(Number(limite)) || 100, 1), 300);
    return this.rows(sql`
      select a.id, a.tipo, a.acao, a.detalhe, a.entidade_id as "entidadeId",
             a.actor_id as "atorId", a.actor_perfil as "atorPerfil", a.origem,
             a.created_at as "criadoEm", c.nome as "atorNome"
      from audit_log a
      left join colaborador c on c.id = a.actor_id
      where a.tenant_id = ${tenantId} and a.entidade_tipo = ${entidadeTipo}
      order by a.created_at desc
      limit ${n}
    `);
  }

  // Histórico de um conjunto de AÇÕES (ex.: as do KDS), mais recentes primeiro. Com `unidadeId`,
  // traz o que é da loja ou não tem loja (configuração da rede).
  async listarPorAcoes(tenantId: string, acoes: readonly string[], opts: { unidadeId?: string | null; limite?: number } = {}) {
    if (!acoes.length) return [];
    const n = Math.min(Math.max(Math.trunc(Number(opts.limite)) || 60, 1), 300);
    const lista = sql.join(acoes.map((a) => sql`${a}`), sql`, `);
    return this.rows(sql`
      select a.id, a.tipo, a.acao, a.detalhe, a.entidade_id as "entidadeId", a.unidade_id as "unidadeId",
             a.actor_id as "atorId", a.actor_perfil as "atorPerfil", a.origem,
             a.created_at as "criadoEm", c.nome as "atorNome"
      from audit_log a
      left join colaborador c on c.id = a.actor_id
      where a.tenant_id = ${tenantId} and a.acao in (${lista})
        ${opts.unidadeId ? sql`and (a.unidade_id = ${opts.unidadeId} or a.unidade_id is null)` : sql``}
      order by a.created_at desc
      limit ${n}
    `);
  }
}
