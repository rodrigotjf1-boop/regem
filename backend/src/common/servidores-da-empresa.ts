import { sql } from 'drizzle-orm';
import { compararVersao } from '../modules/edge/release-selecao';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ServidorDaEmpresa = { id: string; nome: string; versao: string | null; vistoEm: unknown; pronto: boolean };

/**
 * Os servidores de loja ATIVOS da empresa (não revogados) com a versão que cada um informou por último, e se ela já é a
 * `versaoMinima` ou mais nova. Serve aos direitos que só podem ser ligados com a loja na versão que traz a migration
 * deles (o iFood pelo Orzuni — mig 369; a 99 — mig 401). Sem versão informada = não está pronto.
 *
 * A credencial de integração (`integrador`, mig 290 — a do totem do GoGeM é um `servidor_local` que nunca sincroniza)
 * NÃO é servidor de loja (V33): nunca informa versão e travava a liberação para sempre com "sem versão informada"
 * (ERR-1233). Revogá-la para destravar pararia a venda do totem.
 *
 * `loja`: só os dela, e os que não dizem de que loja são (V4).
 */
export async function servidoresDaEmpresa(db: any, tenantId: string, versaoMinima: string, loja: string | null = null): Promise<ServidorDaEmpresa[]> {
  const r: any = await db.execute(sql`
    select eq.id, eq.nome, es.versao, es.recebido_em
      from equipamento eq
      left join edge_status es on es.equipamento_id = eq.id
     where eq.tenant_id = ${tenantId} and eq.tipo = 'servidor_local' and eq.ativo and eq.revogado_em is null
       and eq.integrador is null
       ${loja ? sql`and (eq.unidade_id = ${loja}::uuid or eq.unidade_id is null)` : sql``}
     order by eq.nome`);
  return ((r.rows ?? r) as any[]).map((s) => ({
    id: String(s.id),
    nome: String(s.nome),
    versao: s.versao ? String(s.versao) : null,
    vistoEm: s.recebido_em ?? null,
    pronto: !!s.versao && compararVersao(String(s.versao), versaoMinima) >= 0,
  }));
}

/**
 * Os servidores de loja ATIVOS da empresa abaixo da `versaoMinima` (vazio = todos prontos, ou a empresa não tem servidor
 * de loja). Banco sem a tabela `edge_status` (só da nuvem; o de loja e o de alguns testes não a têm) = nenhum atrasado.
 */
export async function servidoresAtrasados(db: any, tenantId: string, versaoMinima: string, loja: string | null = null): Promise<ServidorDaEmpresa[]> {
  const r: any = await db.execute(sql`select to_regclass('edge_status') is not null as tem`);
  if ((r.rows ?? r)[0]?.tem !== true) return [];
  return (await servidoresDaEmpresa(db, tenantId, versaoMinima, loja)).filter((s) => !s.pronto);
}

/** A frase de "atualize o servidor da loja" para os atrasados. */
export function fraseDosAtrasados(atrasados: ServidorDaEmpresa[], versaoMinima: string): string {
  const lista = atrasados.map((s) => `"${s.nome}" (${s.versao ? `versão ${s.versao}` : 'sem versão informada'})`).join(', ');
  return `o servidor da loja ${lista} precisa estar na ${versaoMinima} ou mais nova`;
}
