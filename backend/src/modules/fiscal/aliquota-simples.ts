// A ALÍQUOTA DO SIMPLES DA COMPETÊNCIA — calculada na NUVEM e guardada em `fiscal_config.ibscbs_aliquota` (mig 601).
//
// Por que na nuvem e guardada: a RBT12 é a receita da EMPRESA (o CNPJ inteiro, todas as lojas) nos 12 meses antes da
// competência, e só a nuvem tem as vendas de todas as lojas. O servidor da loja, que emite sem internet, lê a foto do mês: a
// configuração fiscal DESCE pelo sync (`sync-config.ts`, direção 'desce'). A foto vale só para a competência dela — na virada
// do mês a nota de produção depois de 01/03/2027 espera a foto nova (a rotina roda a cada 10 minutos; a loja sem internet na
// virada fica sem nota até ela chegar — fail-closed).
//
// De onde vem a RBT12, nesta ordem:
//   1. a informada pela loja, do PGDAS-D, para a MESMA competência (vence a calculada);
//   2. a do Regem: a soma das vendas que contam (`vendas-que-contam.ts`, a gorjeta fora) das lojas da empresa com a mesma raiz
//      de CNPJ, nos 12 meses antes da competência, no fuso da UF — SÓ quando o Regem cobre a janela inteira (tem venda antes do
//      começo dela e em cada um dos 12 meses). Empresa com menos de 12 meses de atividade tem a regra da proporcionalização
//      (LC 123, art. 18, §2º) — o Regem não sabe se a empresa é nova ou só chegou agora, então não chuta: pede a do PGDAS-D.

import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { cnpjLimpo } from '../../common/cnpj';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { fusoDaUf } from './fuso-fiscal';
import {
  FotoAliquotaSimples,
  competenciaNaUf,
  fotoDaCompetencia,
  janelaDaRbt12,
  lerFoto,
} from './ibscbs-simples';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** A linha da configuração fiscal com o que a conta precisa (nomes do banco). */
export type ConfigDaAliquota = {
  id: string;
  tenant_id: string;
  unidade_id: string | null;
  crt: number | string | null;
  cnpj: string | null;
  uf: string | null;
  ibscbs_rbt12_pgdas: string | null;
  ibscbs_rbt12_pgdas_comp: string | null;
  ibscbs_aliquota: unknown;
};

const COLUNAS = sql`id, tenant_id, unidade_id, crt, cnpj, uf, ibscbs_rbt12_pgdas::text as ibscbs_rbt12_pgdas,
  ibscbs_rbt12_pgdas_comp, ibscbs_aliquota`;

/**
 * A RBT12 pelas vendas do Regem, ou o motivo de não haver. As lojas entram pela configuração fiscal que vale para cada uma (a
 * dela, senão a da empresa inteira) com a mesma raiz de CNPJ (8 primeiros) — as lojas apagadas também: a venda aconteceu.
 */
export async function rbt12PeloRegem(
  db: DrizzleDB,
  cfg: Pick<ConfigDaAliquota, 'tenant_id' | 'cnpj' | 'uf'>,
  competencia: string,
): Promise<{ valor: string | null; motivo: string | null }> {
  const raiz = cnpjLimpo(cfg.cnpj ?? '').slice(0, 8);
  if (raiz.length !== 8) return { valor: null, motivo: 'A configuração fiscal está sem o CNPJ — a receita da empresa não tem como ser somada.' };
  const lojas = linhas(
    await db.execute(sql`
      select u.id, coalesce(
               (select fc.cnpj from fiscal_config fc where fc.tenant_id = u.tenant_id and fc.unidade_id = u.id limit 1),
               (select fc.cnpj from fiscal_config fc where fc.tenant_id = u.tenant_id and fc.unidade_id is null limit 1)) as cnpj
        from unidade u
       where u.tenant_id = ${cfg.tenant_id}
       order by u.id`),
  )
    .filter((l) => cnpjLimpo(l.cnpj ?? '').slice(0, 8) === raiz)
    .map((l) => String(l.id));
  if (!lojas.length) return { valor: null, motivo: 'Nenhuma loja da empresa usa este CNPJ na configuração fiscal.' };

  const tz = fusoDaUf(cfg.uf);
  const { inicio, fimExclusivo } = janelaDaRbt12(competencia);
  const instante = (dia: string) => sql`(${dia}::timestamp at time zone ${tz})`;
  const vendas = (periodo: (col: string) => SQL) =>
    sql.join(
      lojas.map((u) => sql`(${vendasQueContam({ tenantId: cfg.tenant_id, unidade: u, periodo }, 'todas')})`),
      sql` union all `,
    );

  // Cobertura: o Regem tem de ter venda ANTES da janela — senão a empresa pode ter faturado fora dele.
  const antes = linhas(
    await db.execute(sql`select 1 as tem from (${vendas((col) => sql`${sql.raw(col)} < ${instante(inicio)}`)}) v limit 1`),
  );
  const pedirPgdas = `Informe a RBT12 do PGDAS-D da competência ${competencia.slice(5)}/${competencia.slice(0, 4)} na Configuração fiscal.`;
  if (!antes.length)
    return {
      valor: null,
      motivo: `O Regem ainda não tem as vendas dos 12 meses antes de ${competencia.slice(5)}/${competencia.slice(0, 4)}. ${pedirPgdas}`,
    };
  const [soma] = linhas(
    await db.execute(sql`
      select round(coalesce(sum(v.fat), 0)::numeric, 2)::text as total,
             count(distinct to_char(v.quando at time zone ${tz}, 'YYYY-MM'))::int as meses
        from (${vendas((col) => sql`${sql.raw(col)} >= ${instante(inicio)} and ${sql.raw(col)} < ${instante(fimExclusivo)}`)}) v`),
  );
  const meses = Number(soma?.meses ?? 0);
  if (meses < 12)
    return { valor: null, motivo: `O Regem não tem vendas em ${12 - meses} dos 12 meses antes da competência. ${pedirPgdas}` };
  return { valor: String(soma.total), motivo: null };
}

/** As duas fotos são a mesma conta (sem olhar a hora em que foram feitas)? */
function mesmaConta(a: Partial<FotoAliquotaSimples> | null, b: FotoAliquotaSimples): boolean {
  if (!a) return false;
  const k: (keyof FotoAliquotaSimples)[] = ['competencia', 'origem', 'rbt12', 'faixa', 'efetiva', 'pIBSSN', 'pCBSSN', 'motivo'];
  return k.every((c) => (a[c] ?? null) === (b[c] ?? null));
}

/**
 * Refaz a foto da competência de UMA configuração e grava — só se mudou, ou se `sempre` (o carimbo da hora conta para a
 * rotina). A gravação é condicional à foto lida (quem gravou no meio vence; esta volta sem efeito). Só a nuvem chama.
 */
export async function gravarFotoDaAliquota(
  db: DrizzleDB,
  cfg: ConfigDaAliquota,
  agora: Date,
  opcoes: { sempre?: boolean } = {},
): Promise<{ foto: FotoAliquotaSimples | null; gravou: boolean }> {
  if (Number(cfg.crt) !== 1) return { foto: null, gravou: false };
  const competencia = competenciaNaUf(agora, cfg.uf);
  const temPgdas = cfg.ibscbs_rbt12_pgdas != null && cfg.ibscbs_rbt12_pgdas_comp === competencia;
  const regem = temPgdas ? { valor: null, motivo: null } : await rbt12PeloRegem(db, cfg, competencia);
  const foto = fotoDaCompetencia({
    competencia,
    rbt12Pgdas: cfg.ibscbs_rbt12_pgdas,
    rbt12PgdasCompetencia: cfg.ibscbs_rbt12_pgdas_comp,
    rbt12Regem: regem,
    agora,
  });
  const antes = lerFoto(cfg.ibscbs_aliquota);
  if (!opcoes.sempre && mesmaConta(antes, foto)) return { foto, gravou: false };
  const r: any = await db.execute(sql`
    update fiscal_config
       set ibscbs_aliquota = ${JSON.stringify(foto)}::jsonb, updated_at = now()
     where id = ${cfg.id}
       and ibscbs_aliquota is not distinct from ${cfg.ibscbs_aliquota == null ? null : JSON.stringify(antes)}::jsonb
     returning id`);
  return { foto, gravou: linhas(r).length > 0 };
}

/** Refaz a foto das configurações de uma empresa e loja (o salvar da Configuração fiscal). */
export async function recalcularAliquotaSimples(
  db: DrizzleDB,
  tenantId: string,
  unidadeId: string | null,
  agora = new Date(),
): Promise<FotoAliquotaSimples | null> {
  const [cfg] = linhas(
    await db.execute(sql`
      select ${COLUNAS} from fiscal_config
       where tenant_id = ${tenantId} and unidade_id is not distinct from ${unidadeId}
       limit 1`),
  ) as ConfigDaAliquota[];
  if (!cfg) return null;
  return (await gravarFotoDaAliquota(db, cfg, agora, { sempre: true })).foto;
}

/** A hora de refazer: sem foto, foto de outra competência, ou — nas primeiras 24 h da competência — a cada hora. */
export function precisaRefazer(cfg: Pick<ConfigDaAliquota, 'uf' | 'ibscbs_aliquota'>, agora: Date): boolean {
  const foto = lerFoto(cfg.ibscbs_aliquota);
  const competencia = competenciaNaUf(agora, cfg.uf);
  if (!foto || foto.competencia !== competencia) return true;
  // As vendas do fim do mês anterior podem chegar atrasadas (loja sem internet na virada): no primeiro dia a conta é refeita.
  const feitaEm = Date.parse(String(foto.calculadaEm ?? ''));
  if (!Number.isFinite(feitaEm)) return true;
  const ontem = competenciaNaUf(new Date(agora.getTime() - 24 * 3_600_000), cfg.uf);
  return ontem !== competencia && agora.getTime() - feitaEm >= 3_600_000;
}

/**
 * As configurações do Simples que emitem (a rotina da nuvem). `soDaEmpresa` é só do TESTE: no banco dividido do CI, a volta de
 * todas as empresas gravaria a foto nas configurações das outras specs (V32, ERR-107).
 */
export async function configsDoSimples(db: DrizzleDB, soDaEmpresa?: string): Promise<ConfigDaAliquota[]> {
  const filtro = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}` : sql``;
  return linhas(
    await db.execute(sql`select ${COLUNAS} from fiscal_config where ativo = true and crt = 1 ${filtro} order by tenant_id, id`),
  ) as ConfigDaAliquota[];
}
