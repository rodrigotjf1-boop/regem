import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { MODULO_CONTRATACAO } from '../admissao/contratar';
import type { ModuloService } from '../modulo/modulo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS LOJAS QUE A TELA DA CONTRATAÇÃO LÊ (frente 3: Convocações, fase 7, e Contas do dia, fase 8) — uma régua só (V48, V74, V86):
// a loja do cabeçalho, com o módulo "Contratação" ligado nela, ou todas as lojas vivas da empresa com o módulo (o presidente em
// "Todas as lojas"). Quem age sobre uma linha confere que a loja dela está aqui.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O módulo "Contratação" ligado na loja da LINHA (a guarda olhou a do cabeçalho, que com "Todas" é a rede). */
export async function exigirContratacaoNaLoja(modulos: ModuloService, tenantId: string, unidadeId: string, conn: any): Promise<void> {
  if (!(await modulos.ativo(tenantId, unidadeId, MODULO_CONTRATACAO, conn)))
    throw new ForbiddenException(`Módulo "${MODULO_CONTRATACAO}" está desativado para esta unidade.`);
}

export async function lojasDaLeitura(db: any, modulos: ModuloService, tenantId: string, unidade: string | null): Promise<string[]> {
  if (unidade) {
    if (!UUID.test(unidade)) throw new NotFoundException('Loja não encontrada.');
    await exigirContratacaoNaLoja(modulos, tenantId, unidade, db);
    return [unidade];
  }
  const ids = linhas(
    await db.execute(sql`
      select u.id::text as id from unidade u
        join empresa e on e.id = u.tenant_id and e.deleted_at is null
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null
       order by u.id`),
  ).map((r) => String(r.id));
  if (!ids.length) return [];
  const ativo = await modulos.ativoNasLojas(tenantId, ids, MODULO_CONTRATACAO, db);
  return ids.filter((id) => ativo.get(id) === true);
}
