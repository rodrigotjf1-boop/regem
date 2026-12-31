import { sql } from 'drizzle-orm';
import { paraCentavos, paraReais } from '../util/dinheiro';
import { juntarTipoDaSangria } from './tipo-de-sangria';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS SANGRIAS E OS SUPRIMENTOS DE UM TURNO, com o motivo e quem deu a permissão (pedido do dono, 31/12/2026: "incluir no relatorio de
// turnos as sangrias e suprimentos com seus motivos e quem deu a permissão"). Uma leitura só para Relatórios › Turnos e para a aba Turnos
// dos Relatórios de vendas.
//
// O lançamento do caixa guarda o valor, o motivo, o tipo e quem fez; quem liberou com a senha está só na auditoria. A linha da auditoria
// traz o id do lançamento desde 31/12/2026; a de antes se acha pelo que ela repete do lançamento (o turno, a pessoa, o valor e o motivo),
// a mais próxima na hora — em 30 dias da loja-piloto, os 79 movimentos tinham uma e só uma, a menos de 0,3 s.

/** Quanto a auditoria pode ficar longe do lançamento dela na hora, para a linha de antes do id. */
const PERTO = '2 minutes';

/**
 * `senha` = alguém liberou com a senha (`autorizadoPor`); `sem_senha` = quem fez não precisava dela (o acesso já permite, ou a loja
 * deixa o caixa livre); `sem_registro` = a auditoria do movimento não foi achada (a da loja pode ainda não ter subido).
 */
export type PermissaoDoMovimento = 'senha' | 'sem_senha' | 'sem_registro';

export interface MovimentoDoTurno {
  id: string;
  categoria: 'sangria' | 'suprimento';
  tipo: 'entrada' | 'saida';
  em: string;
  valor: number;
  tipoDaSangria: string | null;
  /** O motivo escrito no caixa. */
  descricao: string | null;
  quem: string | null;
  permissao: PermissaoDoMovimento;
  autorizadoPor: string | null;
}

/** As sangrias e os suprimentos do turno, na ordem em que foram feitos. Quem chama confere antes a empresa e a loja do turno. */
export async function lerMovimentosDoTurno(db: { execute: (q: any) => Promise<any> }, tenantId: string, sessaoId: string): Promise<MovimentoDoTurno[]> {
  const r = await db.execute(sql`
    with mov as materialized (
      select l.id, l.categoria, l.tipo, l.valor, l.descricao, l.created_at, l.criado_por_id, ts.nome as tipo_da_sangria, quem.nome as quem
        from lancamento_caixa l ${juntarTipoDaSangria('l')}
        left join colaborador quem on quem.id = l.criado_por_id and quem.tenant_id = l.tenant_id
       where l.tenant_id = ${tenantId}::uuid and l.sessao_id = ${sessaoId}::uuid and l.categoria in ('sangria', 'suprimento')
    ), trilha as materialized (
      select a.id, a.acao, a.actor_id, a.detalhe, a.created_at
        from audit_log a
       where a.tenant_id = ${tenantId}::uuid and a.entidade_tipo = 'caixa_sessao' and a.entidade_id = ${sessaoId}::uuid
         and a.acao in ('sangria', 'suprimento')
         and a.created_at between (select min(created_at) from mov) - ${PERTO}::interval and (select max(created_at) from mov) + ${PERTO}::interval
    )
    select m.id::text as id, m.categoria, m.tipo, m.valor, m.descricao, m.created_at as em, m.tipo_da_sangria, m.quem,
           t.id is not null as na_trilha, nullif(trim(t.detalhe->>'autorizadoPor'), '') as autorizado_por
      from mov m
      left join lateral (
        select a.id, a.detalhe
          from trilha a
         where a.acao = m.categoria
           and case when a.detalhe->>'lancamentoId' is not null then a.detalhe->>'lancamentoId' = m.id::text
                    else a.actor_id is not distinct from m.criado_por_id
                         and (a.detalhe->>'valor')::numeric = m.valor
                         and coalesce(a.detalhe->>'motivo', '') = coalesce(m.descricao, '')
                         and a.created_at between m.created_at - ${PERTO}::interval and m.created_at + ${PERTO}::interval
               end
         order by (a.detalhe->>'lancamentoId' is not null) desc, abs(extract(epoch from a.created_at - m.created_at)), a.id
         limit 1
      ) t on true
     order by m.created_at, m.id`);
  return ((r.rows ?? r) as any[]).map((x) => ({
    id: x.id,
    categoria: x.categoria,
    tipo: x.tipo,
    em: new Date(x.em).toISOString(),
    valor: paraReais(paraCentavos(x.valor)),
    tipoDaSangria: x.tipo_da_sangria ?? null,
    descricao: String(x.descricao ?? '').trim() || null,
    quem: x.quem ?? null,
    permissao: !x.na_trilha ? 'sem_registro' : x.autorizado_por ? 'senha' : 'sem_senha',
    autorizadoPor: x.autorizado_por ?? null,
  }));
}
