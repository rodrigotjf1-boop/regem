import { sql } from 'drizzle-orm';
import type { Executor } from './foto.comum';

/**
 * O QUE DESCE À LOJA JÁ DECIDIDO: a foto certa só compara, e só recusa a repetida, com a chave ligada, a versão valendo e o ajuste ligado. A loja não
 * lê chave nem ajuste, só estas duas colunas. Mexe só na linha que mudou: cada gravação aqui é uma linha a mais para a loja baixar.
 */
export async function derivarAsCertas(ex: Executor, o: { ligada: boolean; tenantId?: string }): Promise<void> {
  await ex.execute(sql`
    update foto_certa c set compara = x.compara, recusa_repetida = x.recusa
      from (select f.id, (${o.ligada}::boolean and f.saiu_em is null and coalesce(a.comparar_foto, true)) as compara, (${o.ligada}::boolean and f.saiu_em is null and coalesce(a.pedir_outra, true)) as recusa
              from foto_certa f left join camera_foto_ajuste a on a.tenant_id = f.tenant_id ${o.tenantId ? sql`where f.tenant_id = ${o.tenantId}::uuid` : sql``}) x
     where x.id = c.id and (c.compara, c.recusa_repetida) is distinct from (x.compara, x.recusa)`);
}
