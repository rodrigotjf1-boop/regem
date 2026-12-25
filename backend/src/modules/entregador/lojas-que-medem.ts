import { sql, type SQL } from 'drizzle-orm';
import { linhas } from './acesso-ao-motofrete';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O KM DAS SAÍDAS É DA CONTRATAÇÃO (CI-11: a prova da despesa da moto de quem é empregado). Só é anotado e medido nas lojas com o
// módulo "Contratação" ligado AGORA, e só a saída que começou depois de ligar (V130). Desligado — de fábrica, ou pelo presidente em
// Visão C&O › Módulos do produto —, a rotina não anota nada, e ligar depois não volta atrás nos dias desligados.

/**
 * As lojas que medem: a linha da loja, senão a da empresa, senão desligada — a régua do `ModuloService.ativo` para este módulo (nasce
 * desligado e o plano não o limita; o nome é o `MODULO_CONTRATACAO` de `admissao/contratar.ts`). A linha com o `id` nulo é a do pedido
 * sem loja, que segue a da empresa. `desde` = quando ligou: só o `ModuloService.setar` grava a linha, quando o presidente mexe nela.
 */
export const sqlLojasQueMedem = (soDaEmpresa?: string): SQL => {
  const so = (coluna: string): SQL => (soDaEmpresa ? sql`and ${sql.raw(coluna)} = ${soDaEmpresa}::uuid` : sql``);
  return sql`
    select u.tenant_id, u.id, coalesce(da_loja.updated_at, da_empresa.updated_at) as desde
      from unidade u
      join empresa e on e.id = u.tenant_id and e.deleted_at is null
      left join modulo_ativacao da_loja on da_loja.tenant_id = u.tenant_id and da_loja.unidade_id = u.id and da_loja.modulo = 'contratacao'
      left join modulo_ativacao da_empresa on da_empresa.tenant_id = u.tenant_id and da_empresa.unidade_id is null and da_empresa.modulo = 'contratacao'
     where u.deleted_at is null and coalesce(da_loja.ativo, da_empresa.ativo, false) ${so('u.tenant_id')}
    union all
    select m.tenant_id, null::uuid, m.updated_at
      from modulo_ativacao m
      join empresa e on e.id = m.tenant_id and e.deleted_at is null
     where m.modulo = 'contratacao' and m.unidade_id is null and m.ativo ${so('m.tenant_id')}`;
};

/** A loja mede o km agora? (Sem loja — "Todas as lojas", ou a pessoa sem loja fixa —: alguma da empresa mede.) */
export async function lojasQueMedem(exec: any, tenantId: string): Promise<(unidadeId: string | null) => boolean> {
  const ids = new Set(linhas(await exec.execute(sql`select l.id::text as id from (${sqlLojasQueMedem(tenantId)}) l`)).map((x) => x.id as string | null));
  return (unidadeId) => (unidadeId ? ids.has(unidadeId) : ids.size > 0);
}
