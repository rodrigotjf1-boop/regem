import { sql } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { sqlUnidade } from '../../common/filtro-unidade';
import { noFuso, noPeriodoAte } from '../../common/fuso-sql';
import type { DrizzleDB } from '../../db/drizzle.module';
import { VIRADA_DO_DIA } from './mister-analises';
import { DIAS_OLHADOS, recorteDosDias, trabalhaDeMadrugada, type CaixasDoExpediente } from './mister-expediente';

// O que o expediente lê do banco (`mister-expediente.ts` tem as regras). Tudo preso à empresa; nada aqui soma venda.

const linhas = (r: any): any[] => r.rows ?? r;

/** As lojas da empresa que atravessam a meia-noite. */
export interface LojasDeMadrugada {
  /** A loja em uso; sem loja (todas, ou a loja única), vale se alguma delas atravessa. */
  vale(unidadeId: string | null): boolean;
}

export const lerLojasDeMadrugada = async (db: DrizzleDB, tenantId: string, agora: Date = new Date()): Promise<LojasDeMadrugada> =>
  (await lerLojasDeMadrugadaDe(db, [tenantId], agora)).get(tenantId)!;

/** Várias empresas de uma vez (a rotina dos resumos). Duas consultas: o horário da semana de cada loja e as noites em que o caixa abriu num dia e fechou na madrugada do outro. */
export async function lerLojasDeMadrugadaDe(db: DrizzleDB, tenantIds: readonly string[], agora: Date = new Date()): Promise<Map<string, LojasDeMadrugada>> {
  const fora = new Map<string, LojasDeMadrugada>();
  if (!tenantIds.length) return fora;
  const empresas = sql.join([...new Set(tenantIds)].map((t) => sql`${t}::uuid`), sql`, `);
  const desde = `${somarDias(dataNoFuso(agora), -DIAS_OLHADOS)} 00:00:00`;
  const [horarios, noites] = await Promise.all([
    db.execute(sql`
      select u.tenant_id::text as tenant, u.id::text as unidade, c.horarios, c.horarios_retirada as retirada
        from unidade u
        join cardapio_config c on c.tenant_id = u.tenant_id and (c.unidade_id = u.id or c.unidade_id is null)
       where u.tenant_id in (${empresas}) and u.deleted_at is null`),
    db.execute(sql`
      select s.tenant_id::text as tenant, s.unidade_id::text as unidade, count(distinct (${noFuso('s.aberta_em')})::date)::int as noites
        from caixa_sessao s
       where s.tenant_id in (${empresas}) and ${noPeriodoAte('s.aberta_em', desde, null)} and s.aberta_em <= ${agora.toISOString()}::timestamptz
         and (${noFuso('s.fechada_em')})::date = (${noFuso('s.aberta_em')})::date + 1
         and extract(hour from ${noFuso('s.fechada_em')}) < ${VIRADA_DO_DIA}
       group by 1, 2`),
  ]);
  type DaLoja = { horarios: unknown[]; noites: number };
  const porEmpresa = new Map<string, Map<string, DaLoja>>([...new Set(tenantIds)].map((t) => [t, new Map<string, DaLoja>()]));
  const daLoja = (tenant: string, unidade: string): DaLoja => {
    const lojas = porEmpresa.get(tenant)!;
    const l = lojas.get(unidade) ?? { horarios: [], noites: 0 };
    lojas.set(unidade, l);
    return l;
  };
  for (const h of linhas(horarios)) daLoja(h.tenant, String(h.unidade)).horarios.push(h.horarios, h.retirada);
  for (const n of linhas(noites)) daLoja(n.tenant, String(n.unidade ?? '')).noites = Number(n.noites) || 0;
  for (const [tenant, lojas] of porEmpresa) {
    const deMadrugada = new Set([...lojas].filter(([, l]) => trabalhaDeMadrugada(l)).map(([id]) => id));
    fora.set(tenant, { vale: (unidadeId) => (unidadeId ? deMadrugada.has(unidadeId) : deMadrugada.size > 0) });
  }
  return fora;
}

/** Os caixas abertos no expediente `dia` (das 6h às 6h): quantos, quantos ainda abertos e quando o último fechou. */
export async function lerCaixasDoExpediente(db: DrizzleDB, tenantId: string, atual: string | null, dia: string, madrugada = true): Promise<CaixasDoExpediente> {
  const r = recorteDosDias({ de: dia, ate: dia }, madrugada);
  const [c] = linhas(
    await db.execute(sql`
      select count(*)::int as turnos, count(*) filter (where s.fechada_em is null)::int as abertos, max(s.fechada_em) as ultimo
        from caixa_sessao s
       where s.tenant_id = ${tenantId}::uuid ${sqlUnidade('s.unidade_id', atual)} and ${noPeriodoAte('s.aberta_em', r.de, r.fimExclusivo)}`),
  );
  return { turnos: Number(c?.turnos) || 0, abertos: Number(c?.abertos) || 0, ultimoFechamento: c?.ultimo ? new Date(c.ultimo) : null };
}

/**
 * A loja trabalhou no dia? Sem caixa aberto e sem pedido que entrou, não há o que resumir. Pergunta também pelos 14 dias de antes: a loja que
 * nunca abre caixa nem recebe pedido por aqui (só usa a escala e as tarefas) segue recebendo o resumo, como antes.
 */
export async function houveExpediente(db: DrizzleDB, tenantId: string, atual: string | null, dia: string, madrugada: boolean): Promise<boolean> {
  const hoje = recorteDosDias({ de: dia, ate: dia }, madrugada);
  const antes = recorteDosDias({ de: somarDias(dia, -14), ate: somarDias(dia, -1) }, madrugada);
  const houve = (r: { de: string; fimExclusivo: string }) => sql`(
    exists (select 1 from caixa_sessao s where s.tenant_id = ${tenantId}::uuid ${sqlUnidade('s.unidade_id', atual)} and ${noPeriodoAte('s.aberta_em', r.de, r.fimExclusivo)})
    or exists (select 1 from comanda c where c.tenant_id = ${tenantId}::uuid ${sqlUnidade('c.unidade_id', atual)} and c.status = 'fechada' and ${noPeriodoAte('c.fechada_em', r.de, r.fimExclusivo)})
    or exists (select 1 from pedido_externo pe where pe.tenant_id = ${tenantId}::uuid ${sqlUnidade('pe.unidade_id', atual)} and ${noPeriodoAte('pe.criado_em', r.de, r.fimExclusivo)})
  )`;
  const [x] = linhas(await db.execute(sql`select ${houve(hoje)} as hoje, ${houve(antes)} as antes`));
  return x?.hoje === true || x?.antes !== true;
}
