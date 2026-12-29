import { sql } from 'drizzle-orm';
import { sqlForaDeVenda } from '../../common/fora-de-venda';
import { linhas, listaPg, type Executor } from './alimentos.comum';

// OS COMBOS E O PRATO TIRADO DE VENDA: quem leva o prato como parte fixa sai junto, em qualquer nível (o combo dentro do combo), e volta
// junto, menos quando outra parte dele ainda está fora. A opção que É o prato não passa por aqui: ela some sozinha do cardápio.

/** Um combo dentro do outro para aqui: é o mesmo teto da venda (`common/fora-de-venda.ts`). */
const NIVEIS = 6;

export interface ComboDoPrato {
  /** O prato que ele leva. */
  de: string;
  id: string;
  nome: string;
  ativo: boolean;
}

/** Quem leva cada um destes produtos. Vêm também os inativos: reativado, um deles venderia o prato. */
export async function combosQueLevam(ex: Executor, tenantId: string, produtoIds: readonly string[]): Promise<ComboDoPrato[]> {
  if (!produtoIds.length) return [];
  return linhas(
    await ex.execute(sql`
      with recursive levam as (
        select ci.componente_produto_id as de, ci.combo_produto_id as id, 1 as nivel
          from produto_combo_item ci
         where ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null and ci.componente_produto_id = any(${listaPg(produtoIds)}::uuid[])
        union
        select levam.de, ci.combo_produto_id, levam.nivel + 1
          from levam
          join produto_combo_item ci on ci.componente_produto_id = levam.id and ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null
         where levam.nivel < ${NIVEIS}
      )
      select distinct levam.de::text as de, p.id::text as id, p.nome, p.ativo is not false as ativo
        from levam join produto p on p.id = levam.id and p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
       where p.id <> levam.de
       order by p.nome, id, de`),
  ).map((x) => ({ de: String(x.de), id: String(x.id), nome: String(x.nome), ativo: x.ativo === true }));
}

/** As partes fixas de cada um destes combos, também as do combo dentro do combo. Quem não é combo não vem no mapa. */
export async function partesDosCombos(ex: Executor, tenantId: string, comboIds: readonly string[]): Promise<Map<string, string[]>> {
  const partes = new Map<string, string[]>();
  if (!comboIds.length) return partes;
  for (const x of linhas(
    await ex.execute(sql`
      with recursive partes as (
        select ci.combo_produto_id as de, ci.componente_produto_id as id, 1 as nivel
          from produto_combo_item ci
         where ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null and ci.combo_produto_id = any(${listaPg(comboIds)}::uuid[])
        union
        select partes.de, ci.componente_produto_id, partes.nivel + 1
          from partes
          join produto_combo_item ci on ci.combo_produto_id = partes.id and ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null
         where partes.nivel < ${NIVEIS}
      )
      select distinct de::text as de, id::text as id from partes where id <> de order by 1, 2`),
  ))
    partes.set(String(x.de), [...(partes.get(String(x.de)) ?? []), String(x.id)]);
  return partes;
}

/** As partes fixas de cada um destes combos que estão fora de venda nesta loja (nula = no próprio produto, ou em alguma). */
export async function partesForaDeVenda(ex: Executor, tenantId: string, loja: string | null, comboIds: readonly string[]): Promise<Map<string, { id: string; nome: string }[]>> {
  const partes = new Map<string, { id: string; nome: string }[]>();
  if (!comboIds.length) return partes;
  for (const x of linhas(
    await ex.execute(sql`
      with recursive partes as (
        select ci.combo_produto_id as de, ci.componente_produto_id as id, 1 as nivel
          from produto_combo_item ci
         where ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null and ci.combo_produto_id = any(${listaPg(comboIds)}::uuid[])
        union
        select partes.de, ci.componente_produto_id, partes.nivel + 1
          from partes
          join produto_combo_item ci on ci.combo_produto_id = partes.id and ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null
         where partes.nivel < ${NIVEIS}
      )
      select distinct partes.de::text as de, p.id::text as id, p.nome
        from partes join produto p on p.id = partes.id and p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
       where p.id <> partes.de and ${sqlForaDeVenda('p', loja)}
       order by p.nome, id`),
  ))
    partes.set(String(x.de), [...(partes.get(String(x.de)) ?? []), { id: String(x.id), nome: String(x.nome) }]);
  return partes;
}
