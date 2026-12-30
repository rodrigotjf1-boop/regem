import { Inject, Injectable, Logger } from '@nestjs/common';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { ehServidorLocal } from '../../common/modo';
import { createHash, randomUUID } from 'node:crypto';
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
// Forma canônica de um registro. hash = sha256(prev_hash | canônico). As linhas de antes da mig 586 (sem corrente) não
// levam o instante (o seq dava a ordem) e continuam com o mesmo resumo; as da corrente nova levam a corrente (`c`) e o
// instante em ISO com milissegundos (`q`), como o hub — mudar a data de uma linha também quebra o elo.
export function canonico(r: {
  tenantId: string; seq: number; unidadeId?: any; atorId?: any; atorPerfil?: any; atorTipo?: any;
  tipo?: any; acao?: any; entidadeTipo?: any; entidadeId?: any; detalhe?: any; origem?: any;
  cadeia?: string | null; criadoEm?: string | null;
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
  if (r.cadeia) {
    base.c = r.cadeia;
    base.q = r.criadoEm ?? null;
  }
  return stable(base);
}

export const resumo = (anterior: string, canon: string): string => createHash('sha256').update(anterior + '|' + canon).digest('hex');

// A CORRENTE DE QUEM ESCREVE (mig 586, A32). Cada lado numera a SUA corrente: a nuvem escreve na 'nuvem', com a cabeça
// (`audit_cadeia_cabeca`) presa na transação, como no hub; o servidor da loja escreve na 'loja-<id da instalação>' — a
// instalação nova começa a dela — e continua pela última linha dela (a cabeça não existe lá: a tabela fica vazia, para não
// prender a reinstalação). Assim as linhas que a loja sobe nunca repetem o número da nuvem.
export const CADEIA_DA_NUVEM = 'nuvem';
export const PREFIXO_DA_LOJA = 'loja-';
type Elo = { cadeia: string; seq: number; hash: string };
/** O Postgres aceita 65.535 valores por instrução, e cada linha leva 16. */
const LINHAS_POR_INSTRUCAO = 2_000;

/**
 * A trilha é da empresa inteira, e a gerência também a lê. O que só o presidente pode saber (salário abaixo do piso, quanto custa um
 * desligamento) é gravado com este começo na ação, e a listagem não o entrega a mais ninguém.
 */
export const SO_O_PRESIDENTE_LE = 'so_presidente_';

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

  /**
   * VÁRIAS linhas de uma vez, para a mudança em massa (os preços de um reajuste). A trilha fica como a de quem chamasse o
   * `registrar` uma a uma, sem que as idas ao banco cresçam com a quantidade: a cabeça é presa uma vez, os elos são calculados
   * aqui e as linhas entram juntas, com o mesmo instante. Cada empresa tem a sua corrente: se vier mais de uma, cada uma entra na
   * transação dela. Como no `registrar`, a falha vai ao log e nunca derruba a operação.
   */
  async registrarVarias(entradas: readonly AuditEntry[]): Promise<void> {
    const porEmpresa = new Map<string, AuditEntry[]>();
    for (const e of entradas) {
      if (!porEmpresa.has(e.tenantId)) porEmpresa.set(e.tenantId, []);
      porEmpresa.get(e.tenantId)!.push(e);
    }
    for (const [tenantId, dela] of porEmpresa) {
      try {
        await repetirNoImpasse(() => this.db.transaction((tx) => this.gravarLinhas(tx, tenantId, dela)));
      } catch (err) {
        const acoes = [...new Set(dela.map((e) => `${e.tipo}/${e.acao}`))].join(', ');
        this.logger.error(`auditoria NÃO gravada: tenant ${tenantId}, ${dela.length} linhas de ${acoes} — ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  private async gravarNaCadeia(e: AuditEntry, naTransacao?: any) {
    if (naTransacao) return this.gravarLinha(naTransacao, e);
    await this.db.transaction(async (tx) => this.gravarLinha(tx, e));
  }

  // O último elo da corrente da nuvem, pela cabeça presa (FOR UPDATE) até o fim da transação de quem grava.
  private async eloDaNuvem(tx: any, tenantId: string): Promise<Elo> {
    await tx.execute(sql`
      insert into audit_cadeia_cabeca (tenant_id, cadeia, seq, hash)
      values (${tenantId}, ${CADEIA_DA_NUVEM}, 0, '')
      on conflict (tenant_id, cadeia) do nothing`);
    const r: any = await tx.execute(sql`
      select seq, hash from audit_cadeia_cabeca
       where tenant_id = ${tenantId} and cadeia = ${CADEIA_DA_NUVEM}
       for update`);
    const cabeca = (r.rows ?? r)[0];
    if (!cabeca) throw new Error('a cabeça da corrente da auditoria não existe (mig 586 aplicada?)');
    return { cadeia: CADEIA_DA_NUVEM, seq: Number(cabeca.seq), hash: String(cabeca.hash ?? '') };
  }

  // O último elo da corrente desta instalação do servidor da loja: a trava por empresa (da transação) serializa as gravações;
  // a corrente é a da linha 'loja-…' mais nova daqui (sem nenhuma, começa uma). O número sai pelo índice da corrente.
  private async eloDaLoja(tx: any, tenantId: string): Promise<Elo> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}), 0)`);
    const qual: any = await tx.execute(sql`
      select cadeia from audit_log
       where tenant_id = ${tenantId} and cadeia like ${PREFIXO_DA_LOJA + '%'}
       order by created_at desc
       limit 1`);
    const cadeia: string | undefined = (qual.rows ?? qual)[0]?.cadeia;
    if (!cadeia) return { cadeia: PREFIXO_DA_LOJA + randomUUID(), seq: 0, hash: '' };
    const ult: any = await tx.execute(sql`
      select seq, hash from audit_log
       where tenant_id = ${tenantId} and cadeia = ${cadeia}
       order by seq desc
       limit 1`);
    const u = (ult.rows ?? ult)[0];
    return { cadeia, seq: Number(u.seq), hash: String(u.hash ?? '') };
  }

  private async gravarLinha(tx: any, e: AuditEntry) {
    const naNuvem = !ehServidorLocal();
    const elo = naNuvem ? await this.eloDaNuvem(tx, e.tenantId) : await this.eloDaLoja(tx, e.tenantId);
    const seq = elo.seq + 1;
    const prevHash = elo.hash;
    // O instante em milissegundos (o do JavaScript) entra no resumo e é o gravado: a leitura (`to_char … MS`) e a subida da
    // loja para a nuvem devolvem o mesmo texto.
    const criadoEm = new Date().toISOString();
    const hash = resumo(prevHash, canonico({ ...e, seq, cadeia: elo.cadeia, criadoEm }));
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
      createdAt: new Date(criadoEm),
      cadeia: elo.cadeia,
      seq,
      prevHash,
      hash,
    });
    if (naNuvem) {
      await tx.execute(sql`
        update audit_cadeia_cabeca set seq = ${seq}, hash = ${hash}, atualizada_em = now()
         where tenant_id = ${e.tenantId} and cadeia = ${CADEIA_DA_NUVEM}`);
    }
  }

  /** O que cada linha guarda é o mesmo de `gravarLinha`: mudou lá, muda aqui (a `auditoria-corrente-pg.spec` compara as duas). */
  private async gravarLinhas(tx: any, tenantId: string, entradas: readonly AuditEntry[]) {
    const naNuvem = !ehServidorLocal();
    const elo = naNuvem ? await this.eloDaNuvem(tx, tenantId) : await this.eloDaLoja(tx, tenantId);
    const { cadeia } = elo;
    let { seq, hash } = elo;
    const criadoEm = new Date().toISOString();
    const linhas = entradas.map((e) => {
      const prevHash = hash;
      seq += 1;
      hash = resumo(prevHash, canonico({ ...e, seq, cadeia, criadoEm }));
      return {
        tenantId,
        unidadeId: e.unidadeId ?? undefined,
        actorId: e.atorId ?? undefined,
        actorPerfil: e.atorPerfil ?? undefined,
        actorTipo: e.atorTipo ?? undefined,
        tipo: e.tipo,
        acao: e.acao,
        detalhe: e.detalhe ?? undefined,
        entidadeTipo: e.entidadeTipo ?? undefined,
        entidadeId: e.entidadeId ?? undefined,
        origem: e.origem ?? 'web',
        createdAt: new Date(criadoEm),
        cadeia,
        seq,
        prevHash,
        hash,
      };
    });
    for (let i = 0; i < linhas.length; i += LINHAS_POR_INSTRUCAO) await tx.insert(auditLog).values(linhas.slice(i, i + LINHAS_POR_INSTRUCAO));
    if (naNuvem) {
      await tx.execute(sql`
        update audit_cadeia_cabeca set seq = ${seq}, hash = ${hash}, atualizada_em = now()
         where tenant_id = ${tenantId} and cadeia = ${CADEIA_DA_NUVEM}`);
    }
  }

  // Confere a auditoria de uma empresa, corrente a corrente (mig 586):
  //  • a corrente de quem escreve ('nuvem', 'loja-…'): o seq contínuo desde o 1, cada resumo refeito e o anterior encadeado;
  //    a corrente que tem a cabeça AQUI (a da nuvem, na nuvem) termina onde a cabeça diz — o corte do fim aparece;
  //  • as linhas de antes da 586 (sem corrente): a nuvem e cada instalação da loja numeravam por conta própria, então a
  //    conferência segue cada elo pelo resumo do anterior — o começo (anterior vazio) é o 1, e os outros apontam para uma
  //    linha da empresa com o número de antes. O fim delas não tem cabeça (corte do fim não aparece nelas).
  // Devolve as quebras (adulteração, remoção, reordenação), com a corrente quando é uma das novas.
  async verificarCadeia(tenantId: string): Promise<{ ok: boolean; total: number; quebras: any[] }> {
    const res: any = await this.db.execute(sql`
      select seq, cadeia, prev_hash as "prevHash", hash, tenant_id as "tenantId", unidade_id as "unidadeId",
             actor_id as "atorId", actor_perfil as "atorPerfil", actor_tipo as "atorTipo", tipo, acao,
             entidade_tipo as "entidadeTipo", entidade_id as "entidadeId", detalhe, origem,
             to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "criadoEm"
      from audit_log where tenant_id = ${tenantId} and seq is not null
      order by cadeia nulls first, seq asc`);
    const rows: any[] = res.rows ?? res;
    const cab: any = await this.db.execute(sql`
      select cadeia, seq, hash from audit_cadeia_cabeca where tenant_id = ${tenantId}`);
    const cabecas = new Map<string, { seq: number; hash: string }>(
      ((cab.rows ?? cab) as any[]).map((c) => [String(c.cadeia), { seq: Number(c.seq), hash: String(c.hash ?? '') }]),
    );
    const quebras: any[] = [];
    const seqPeloResumo = new Map<string, number>(rows.map((r) => [String(r.hash), Number(r.seq)]));

    const porCadeia = new Map<string, any[]>();
    for (const r of rows) {
      const seq = Number(r.seq);
      if (!r.cadeia) {
        if (resumo(r.prevHash ?? '', canonico({ ...r, seq, cadeia: null })) !== r.hash) {
          quebras.push({ seq, motivo: 'hash não confere — registro adulterado' });
        }
        const anterior = r.prevHash ?? '';
        const encadeia = anterior === '' ? seq === 1 : seqPeloResumo.get(anterior) === seq - 1;
        if (!encadeia) quebras.push({ seq, motivo: 'prev_hash não encadeia — registro removido/reordenado' });
        continue;
      }
      const lista = porCadeia.get(r.cadeia) ?? [];
      lista.push(r);
      porCadeia.set(r.cadeia, lista);
    }

    for (const [cadeia, lista] of porCadeia) {
      let anterior = '';
      let esperado = 1;
      for (const r of lista) {
        const seq = Number(r.seq);
        if (seq !== esperado) quebras.push({ cadeia, seq, motivo: `seq fora de sequência (esperado ${esperado}) — possível remoção` });
        esperado = seq + 1;
        if (resumo(r.prevHash ?? '', canonico({ ...r, seq })) !== r.hash) {
          quebras.push({ cadeia, seq, motivo: 'hash não confere — registro adulterado' });
        }
        if ((r.prevHash ?? '') !== anterior) quebras.push({ cadeia, seq, motivo: 'prev_hash não encadeia — registro removido/reordenado' });
        anterior = r.hash;
      }
      const cabeca = cabecas.get(cadeia);
      if (cabeca && (cabeca.seq !== esperado - 1 || cabeca.hash !== anterior)) {
        quebras.push({ cadeia, seq: cabeca.seq, motivo: `o fim não bate com a cabeça (no ${cabeca.seq}) — elo removido no fim ou gravado por fora` });
      }
    }
    // A cabeça de uma corrente sem nenhuma linha: todas foram removidas.
    for (const [cadeia, cabeca] of cabecas) {
      if (cabeca.seq > 0 && !porCadeia.has(cadeia)) {
        quebras.push({ cadeia, seq: cabeca.seq, motivo: `a cabeça está no ${cabeca.seq} e a corrente não tem nenhuma linha — elos removidos` });
      }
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
    f: { tipo?: string; busca?: string; de?: string; ate?: string; ehPresidente?: boolean } = {},
  ) {
    const cond = [sql`a.tenant_id = ${tenantId}`];
    if (!f.ehPresidente) cond.push(sql`left(a.acao, ${SO_O_PRESIDENTE_LE.length}::int) <> ${SO_O_PRESIDENTE_LE}`);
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
