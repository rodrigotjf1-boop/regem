import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O PRODUTO AINDA ATIVO, relido DEPOIS da trava do insumo (auditoria do Estoque, rodada 1 de 06/12/2026 — o achado da frente B na
 * janela do EST-R1-74, lateral da frente A): a confirmação da nota avulsa e o recebimento do pedido liam os produtos antes da trava,
 * a exclusão terminava enquanto a entrada esperava na fila e o estoque entrava num produto que não aparece mais em lista nenhuma.
 *
 * Chamar logo depois de `travarInsumos`, na MESMA transação e antes da 1ª gravação da entrada (V86): em READ COMMITTED a leitura
 * seguinte à trava já enxerga a exclusão confirmada. Faltando algum (excluído ou de outra empresa), 409 `PRODUTO_EXCLUIDO` — o mesmo
 * código do lançamento avulso e da contagem — com os nomes e `details.itemIds`; nada é gravado (a transação volta inteira).
 */
export async function conferirInsumosVivos(tx: any, tenantId: string, itemIds: (string | null | undefined)[], oQue: string): Promise<void> {
  const ids = [...new Set(itemIds.filter((x): x is string => !!x))].sort();
  if (!ids.length) return;
  const r: any = await tx.execute(sql`
    select id::text as id, coalesce(nullif(btrim(nome_comercial), ''), nome) as nome, deleted_at is null as vivo
      from item_estoque
     where tenant_id = ${tenantId} and id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  const achados = new Map<string, { nome: string; vivo: boolean }>(
    ((r.rows ?? r) as any[]).map((x) => [String(x.id), { nome: String(x.nome), vivo: x.vivo === true }]),
  );
  const fora = ids.filter((id) => achados.get(id)?.vivo !== true);
  if (!fora.length) return;
  const nomes = fora.map((id) => achados.get(id)?.nome).filter((n): n is string => !!n);
  const quais = nomes.length ? nomes.map((n) => `"${n}"`).join(', ') : `${fora.length} produto(s)`;
  throw new ConflictException({
    statusCode: 409,
    code: 'PRODUTO_EXCLUIDO',
    message:
      `${quais} ${fora.length > 1 ? 'foram excluídos' : 'foi excluído'} enquanto você ia ${oQue}: nada foi lançado no estoque. ` +
      'Confira a lista de produtos e tire a linha do produto excluído antes de tentar de novo.',
    details: { itemIds: fora },
  });
}
