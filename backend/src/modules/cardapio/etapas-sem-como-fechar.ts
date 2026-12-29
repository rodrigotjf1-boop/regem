/* eslint-disable @typescript-eslint/no-explicit-any */
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { complemento, complementoGrupo, complementoOpcao, produto } from '../../db/schema';
import { etapaSemComoFechar, regraDaEtapa } from '../../common/adicionais';
import { opcoesDosForaDeVenda, produtosForaDeVenda } from '../../common/fora-de-venda';
import { origensForaDeVenda } from './opcao-fora-de-venda';

/** A primeira etapa do produto que ninguém consegue completar: o nome dela, quantas escolhas pede e quantas opções tem à venda. */
export type EtapaQueTrava = { etapa: string; pede: number; tem: number };

/**
 * OS PRODUTOS QUE O CLIENTE NÃO CONSEGUE COMPLETAR (pergunta do dono, 26/12/2026: "por que alguns combos no totem estão como
 * esgotado? … no gestor do catálogo, no totem, está no ar"). O combo pedia 4 sanduíches diferentes e tinha 3 à venda: o totem
 * mostrava "Esgotado" e a Gestão do catálogo, "No ar". A conta é a `etapaSemComoFechar`, a mesma do cardápio digital (`menu`) e
 * a mesma do totem; "à venda" é a régua única da opção (`origensForaDeVenda`).
 *
 * A opção que É um produto tirado de venda (`common/fora-de-venda.ts`) também não conta, como no catálogo do totem: o da loja pedida
 * (`unidadeId`) ou, sem loja, o de alguma.
 *
 * Só leitura, em poucas consultas, e só do que pode travar (etapa que exige escolha de produto ativo). A chave é o id do produto.
 */
export async function produtosQueNaoFecham(db: any, tenantId: string, unidadeId: string | null = null): Promise<Record<string, EtapaQueTrava>> {
  const etapas: any[] = await db
    .select({
      id: complementoGrupo.id,
      produtoId: complementoGrupo.produtoId,
      nome: complementoGrupo.nome,
      min: complementoGrupo.min,
      max: complementoGrupo.max,
      obrigatorio: complementoGrupo.obrigatorio,
      regra: complemento.regra,
    })
    .from(complementoGrupo)
    .innerJoin(produto, and(eq(produto.id, complementoGrupo.produtoId), eq(produto.tenantId, complementoGrupo.tenantId)))
    .leftJoin(complemento, and(eq(complemento.id, complementoGrupo.origemComplementoId), eq(complemento.tenantId, complementoGrupo.tenantId)))
    .where(
      and(
        eq(complementoGrupo.tenantId, tenantId),
        isNull(complementoGrupo.deletedAt),
        or(eq(complementoGrupo.obrigatorio, true), gt(complementoGrupo.min, 0)),
        isNull(produto.deletedAt),
        eq(produto.ativo, true),
      ),
    )
    .orderBy(complementoGrupo.produtoId, complementoGrupo.ordem, complementoGrupo.id);
  if (!etapas.length) return {};
  const opcoes: any[] = await db
    .select({ id: complementoOpcao.id, grupoId: complementoOpcao.grupoId, origemOpcaoId: complementoOpcao.origemOpcaoId })
    .from(complementoOpcao)
    .where(
      and(
        eq(complementoOpcao.tenantId, tenantId),
        inArray(complementoOpcao.grupoId, etapas.map((e) => e.id)),
        isNull(complementoOpcao.deletedAt),
      ),
    );
  const fora = await origensForaDeVenda(db, tenantId, [...new Set(opcoes.map((o) => o.origemOpcaoId).filter(Boolean))] as string[]);
  const tiradas = await opcoesDosForaDeVenda(db, tenantId, await produtosForaDeVenda(db, tenantId, unidadeId));
  const aVenda = new Map<string, number>();
  for (const o of opcoes) {
    if (!(o.origemOpcaoId && fora.has(o.origemOpcaoId)) && !tiradas.has(o.id)) aVenda.set(o.grupoId, (aVenda.get(o.grupoId) ?? 0) + 1);
  }
  const travam: Record<string, EtapaQueTrava> = {};
  for (const e of etapas) {
    if (travam[e.produtoId]) continue; // a primeira, na ordem em que o cliente escolhe
    const t = etapaSemComoFechar({ ...e, regra: regraDaEtapa(e.regra, e.max) }, aVenda.get(e.id) ?? 0);
    if (t) travam[e.produtoId] = { etapa: e.nome, ...t };
  }
  return travam;
}
