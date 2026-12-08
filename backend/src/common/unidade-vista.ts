import { ConflictException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { itemEstoque } from '../db/schema';
import { normalizarUnidade } from '../modules/estoque/unidades';
import { travarInsumos } from './trava-do-insumo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A UNIDADE QUE A PESSOA VIU NA GAVETA DO DOCUMENTO (EST-R1-72 da auditoria do Estoque, rodada 1 de 06/12/2026) — a mesma regra do
// movimento à mão (EST-R1-23, `createMovimento`). O pedido e a nota avulsa guardam a quantidade e o custo na unidade do insumo; a troca
// da unidade é recusada enquanto um deles está aberto (`estoque.updateItem`). Mas a gaveta aberta ANTES da troca, salva depois dela,
// criava o documento com "2" digitado em kg num insumo já em grama — e a confirmação lançava 2 g. Aqui, dentro da transação que grava
// o documento: os insumos travados (a troca pega a mesma trava — fila nos dois sentidos) e a unidade de cada linha conferida com a que
// a tela mostrou. Outra unidade → 409 `UNIDADE_MUDOU` com a de agora. A grafia da mesma unidade ("KG" × "kg") não é troca. A linha
// sem a unidade (o Mister, cliente antigo) não tem o que conferir — mas os insumos dela entram na trava do mesmo jeito.
export async function travarEConferirUnidadesVistas(
  tx: any,
  tenantId: string,
  linhas: { itemId?: string | null; unidade?: unknown }[],
): Promise<void> {
  await travarInsumos(tx, tenantId, linhas.map((l) => l.itemId));
  const vistas = linhas.filter((l): l is { itemId: string; unidade: string } => !!l.itemId && typeof l.unidade === 'string' && !!l.unidade.trim());
  if (!vistas.length) return;
  const agora: { id: string; nome: string; unidade: string | null }[] = await tx
    .select({ id: itemEstoque.id, nome: itemEstoque.nome, unidade: itemEstoque.unidadeMedida })
    .from(itemEstoque)
    .where(and(eq(itemEstoque.tenantId, tenantId), inArray(itemEstoque.id, [...new Set(vistas.map((l) => l.itemId))])));
  const de = new Map(agora.map((i) => [i.id, i]));
  const daLista = (u: unknown) => normalizarUnidade(u) ?? (typeof u === 'string' ? u.trim() : '');
  for (const l of vistas) {
    const item = de.get(l.itemId);
    if (!item) continue; // o dono do insumo é conferido por quem chama (recusa nomeando)
    const atual = daLista(item.unidade);
    if (atual !== daLista(l.unidade))
      throw new ConflictException({
        statusCode: 409,
        code: 'UNIDADE_MUDOU',
        message:
          `A unidade de "${item.nome}" mudou para "${atual}" depois que a gaveta abriu: o que você digitou em "${daLista(l.unidade)}" ` +
          `não foi salvo. Feche, abra de novo e informe em "${atual}".`,
        details: { unidade: atual, itemId: l.itemId },
      });
  }
}
