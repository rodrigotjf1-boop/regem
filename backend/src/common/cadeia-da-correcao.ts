import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';

// A CADEIA DA CORREÇÃO de um lançamento do estoque (frente "Movimentações do estoque", MV-2; mig 554). O razão só cresce: a linha
// original é a RAIZ; cada correção grava o ESTORNO da linha viva (`ref_tipo 'correcao_estorno'`) e o NOVO (`'correcao'`), os dois
// com `corrige_id` = a raiz e `ref_id` = a linha que corrigem. A linha VIVA é o último candidato (a raiz ou um novo) sem estorno;
// sem nenhuma, a cadeia está desfeita. Mora aqui (e não no serviço do estoque) porque o recebimento do pedido e o da nota avulsa
// também a leem: receber de novo o que foi desfeito entra NA CADEIA — a entrada solta bateria no índice único da raiz.

export type LinhaDoRazao = {
  id: string;
  tipo: 'entrada' | 'saida' | 'ajuste';
  quantidade: number;
  custo: number | null;
  ref_tipo: string | null;
  ref_id: string | null;
  corrige_id: string | null;
  unidade_id: string | null;
  item_id: string;
  data: string;
  criado: string;
  motivo: string | null;
  autorizado_por: string | null;
};

const rows = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

export const COLUNAS_DA_LINHA = sql`m.id::text as id, m.tipo::text as tipo, m.quantidade::float8 as quantidade, m.custo_unitario::float8 as custo,
  m.ref_tipo, m.ref_id::text as ref_id, m.corrige_id::text as corrige_id, m.unidade_id::text as unidade_id, m.item_id::text as item_id,
  m.data::text as data, m.created_at::text as criado, m.motivo, m.autorizado_por::text as autorizado_por`;

export function lerLinha(x: any): LinhaDoRazao {
  return {
    id: String(x.id),
    tipo: x.tipo,
    quantidade: Number(x.quantidade),
    custo: x.custo == null ? null : Number(x.custo),
    ref_tipo: x.ref_tipo ?? null,
    ref_id: x.ref_id ?? null,
    corrige_id: x.corrige_id ?? null,
    unidade_id: x.unidade_id ?? null,
    item_id: String(x.item_id),
    data: String(x.data).slice(0, 10),
    criado: String(x.criado),
    motivo: x.motivo ?? null,
    autorizado_por: x.autorizado_por ?? null,
  };
}

/** O estado da cadeia de uma raiz, com as linhas dela na ordem do razão (a raiz primeiro). */
export function estadoDaCadeia(raizId: string, linhas: LinhaDoRazao[]) {
  const raiz = linhas.find((l) => l.id === raizId && !l.corrige_id) ?? null;
  const novos = linhas.filter((l) => l.ref_tipo === 'correcao' && l.corrige_id === raizId);
  const estornados = new Set(linhas.filter((l) => l.ref_tipo === 'correcao_estorno' && l.corrige_id === raizId).map((l) => l.ref_id));
  const candidatos = raiz ? [raiz, ...novos] : [];
  const ultimo = candidatos[candidatos.length - 1] ?? null;
  const viva = ultimo && !estornados.has(ultimo.id) ? ultimo : null;
  const ultimaCorrecao = linhas.filter((l) => l.corrige_id === raizId).slice(-1)[0] ?? null;
  return { raiz, viva, vezes: novos.length, corrigida: linhas.some((l) => l.corrige_id === raizId), ultimaCorrecao };
}

/**
 * As raízes que as linhas de um documento (`compra_item`, `recebimento_item`, `contagem_item`) já gravaram, cada uma com a cadeia —
 * na ordem do razão. A chave do mapa é a linha do documento (`ref_id` da raiz).
 */
export async function cadeiasDoDocumento(
  exec: any,
  tenantId: string,
  refTipo: 'compra_item' | 'recebimento_item' | 'contagem_item',
  refIds: string[],
): Promise<Map<string, { raiz: LinhaDoRazao; linhas: LinhaDoRazao[] }>> {
  const out = new Map<string, { raiz: LinhaDoRazao; linhas: LinhaDoRazao[] }>();
  if (!refIds.length) return out;
  const lista = sql.join(refIds.map((i) => sql`${i}::uuid`), sql`, `);
  const linhas = rows(
    await exec.execute(sql`
      with raizes as (
        select r.id from movimento_estoque r
         where r.tenant_id = ${tenantId} and r.corrige_id is null and r.ref_tipo = ${refTipo} and r.ref_id in (${lista})
      )
      select ${COLUNAS_DA_LINHA}
        from movimento_estoque m
       where m.tenant_id = ${tenantId} and (m.id in (select id from raizes) or m.corrige_id in (select id from raizes))
       order by m.created_at, m.id`),
  ).map(lerLinha);
  const porRaiz = new Map<string, LinhaDoRazao[]>();
  for (const l of linhas) {
    const r = l.corrige_id ?? l.id;
    if (!porRaiz.has(r)) porRaiz.set(r, []);
    porRaiz.get(r)!.push(l);
  }
  for (const [raizId, ls] of porRaiz) {
    const raiz = ls.find((l) => l.id === raizId && !l.corrige_id);
    if (raiz?.ref_id) out.set(raiz.ref_id, { raiz, linhas: ls });
  }
  return out;
}

/**
 * RECEBER DE NOVO (MV-9): as linhas do documento que já entraram no estoque e foram desfeitas. Cada uma volta como o NOVO da cadeia
 * (`ref_id` = o último estorno, `corrige_id` = a raiz), no lugar da raiz no razão. Uma linha que ainda está viva é 409: o documento
 * só volta a receber depois de desfeito inteiro.
 */
export async function linhasParaReceberDeNovo(
  exec: any,
  tenantId: string,
  refTipo: 'compra_item' | 'recebimento_item',
  refIds: string[],
): Promise<Map<string, { raiz: LinhaDoRazao; ultimoEstorno: LinhaDoRazao }>> {
  const out = new Map<string, { raiz: LinhaDoRazao; ultimoEstorno: LinhaDoRazao }>();
  for (const [refId, { raiz, linhas }] of await cadeiasDoDocumento(exec, tenantId, refTipo, refIds)) {
    const est = estadoDaCadeia(raiz.id, linhas);
    const ultimoEstorno = linhas.filter((l) => l.ref_tipo === 'correcao_estorno').slice(-1)[0];
    if (est.viva || !ultimoEstorno)
      throw new ConflictException({
        statusCode: 409,
        code: 'JA_NO_ESTOQUE',
        message: 'Um item deste recebimento já está no estoque. Nada foi gravado: confira em Estoque › Produtos › Movimentações.',
        details: { itemId: raiz.item_id },
      });
    out.set(refId, { raiz, ultimoEstorno });
  }
  return out;
}
