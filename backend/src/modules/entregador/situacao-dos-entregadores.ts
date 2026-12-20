import { sql } from 'drizzle-orm';
import { pastaDoMotofrete, type DocumentoDaPasta } from '../../common/motofrete';
import { ehPrestador, HORAS_DISPONIVEL } from '../../common/prestador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SITUAÇÃO DOS ENTREGADORES EM LOTE (frente 5 da contratação, fase 11; migs 594 e 596). Uma leitura só para todos (V39), a mesma
// na lista de Delivery › Entregadores, no "Quem leva?", na oferta ao MEI e na convocação (V74): o vínculo, com que ele entrega, a
// disponibilidade e a pasta do motofrete — dele e do substituto.
//
// SÓ NA NUVEM: as tabelas são @cloud-only. O servidor da loja pede à nuvem, nunca lê isto.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

type Pasta = ReturnType<typeof pastaDoMotofrete>;

export interface SituacaoDoEntregador {
  vinculo: string;
  funcao: string | null;
  veiculo: string | null;
  kmCentavos: number | null;
  /** O CNPJ inteiro, para conferir no servidor. Para a tela, sempre mascarado. */
  cnpj: string | null;
  /** Só do MEI: ficou disponível nas últimas HORAS_DISPONIVEL horas, pelo relógio do banco. */
  disponivel: boolean;
  pasta: Pasta;
  substituto: { id: string; nome: string; pasta: Pasta } | null;
}

/**
 * Só na nuvem. A situação de motofrete de cada pessoa, numa consulta só (V39). `exec` = o banco ou a transação; `hoje` = o dia da
 * loja (V46). Quem não é da empresa não volta no mapa; quem é e não tem cadastro de entregador volta com o padrão (moto, pasta em
 * "falta"), porque a falta da linha nunca pode esconder um documento que falta.
 */
export async function situacaoDosEntregadores(
  exec: any,
  tenantId: string,
  ids: string[],
  hoje: string,
): Promise<Map<string, SituacaoDoEntregador>> {
  const mapa = new Map<string, SituacaoDoEntregador>();
  const unicos = [...new Set(ids.filter(Boolean).map(String))];
  if (!unicos.length) return mapa;
  const lista = sql.join(unicos.map((id) => sql`${id}::uuid`), sql`, `);
  // Os documentos vêm somados numa passada só, à parte (nunca uma leitura por pessoa). O do substituto conta só enquanto ele vale.
  const r = await exec.execute(sql`
    with docs as (
      select d.colaborador_id, d.substituto_id,
             json_agg(json_build_object('item', d.item, 'venceEm', to_char(d.vence_em, 'YYYY-MM-DD'))) as itens
        from entregador_documento d
       where d.tenant_id = ${tenantId}::uuid and d.colaborador_id in (${lista})
       group by d.colaborador_id, d.substituto_id)
    select c.id::text as id, c.vinculo::text as vinculo, f.nome as funcao, ec.veiculo, ec.km_centavos, ec.cnpj,
           (ec.disponivel_em is not null and ec.disponivel_em > now() - make_interval(hours => ${HORAS_DISPONIVEL}::int)) as disponivel,
           dp.itens as documentos, s.id::text as substituto_id, s.nome as substituto_nome, ds.itens as substituto_documentos
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join entregador_cadastro ec on ec.colaborador_id = c.id and ec.tenant_id = c.tenant_id
      left join docs dp on dp.colaborador_id = c.id and dp.substituto_id is null
      left join entregador_substituto s on s.colaborador_id = c.id and s.tenant_id = c.tenant_id and s.retirado_em is null
      left join docs ds on ds.substituto_id = s.id
     where c.tenant_id = ${tenantId}::uuid and c.id in (${lista})`);
  for (const x of linhas(r)) {
    const prestador = ehPrestador(x.vinculo);
    const pasta = (itens: unknown): Pasta => pastaDoMotofrete((itens ?? []) as DocumentoDaPasta[], hoje, x.veiculo);
    mapa.set(String(x.id), {
      vinculo: String(x.vinculo),
      funcao: x.funcao ?? null,
      veiculo: x.veiculo ?? null,
      kmCentavos: x.km_centavos == null ? null : Number(x.km_centavos),
      cnpj: x.cnpj ?? null,
      // Quem deixou de ser MEI não fica "disponível" pelo que marcou antes.
      disponivel: prestador && x.disponivel === true,
      pasta: pasta(x.documentos),
      // O substituto é do MEI: quem virou empregado leva ele mesmo.
      substituto:
        prestador && x.substituto_id
          ? { id: String(x.substituto_id), nome: String(x.substituto_nome), pasta: pasta(x.substituto_documentos) }
          : null,
    });
  }
  return mapa;
}

/** O ajuste "Documento vencido ou faltando" da empresa (mig 594): ligado, trava a convocação e a oferta; nasce só avisando. */
export async function documentosTravam(exec: any, tenantId: string): Promise<boolean> {
  const r = await exec.execute(sql`select documentos_travam from entregador_config where tenant_id = ${tenantId}::uuid`);
  return linhas(r)[0]?.documentos_travam === true;
}
