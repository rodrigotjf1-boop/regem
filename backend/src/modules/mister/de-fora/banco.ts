import { sql, type SQL } from 'drizzle-orm';
import { ESCOPO_DAS_SUGESTOES } from '../../../common/sugestoes-de-fora';
import { linhas, listaPg, semOsDados, semTabela, sqlInstante, type Executor } from '../../compras-prontas/compras-prontas.comum';
import type { SistemaDeFora, TipoDeFora } from './catalogo';
import type { Conteudo, Situacao } from './contas';

// O BANCO DAS SUGESTÕES DE FORA (mig 671, só nuvem) — as leituras e as gravações que mais de um serviço faz. Nenhuma decide nada.
//
//  • Quem lê para avisar, para contar na conversa ou para fazer passa SEMPRE pelo acesso vivo: a loja tirou a permissão, e a sugestão some na hora, também
//    antes de a rotina fechá-la.

export type Linha = {
  id: string;
  tenantId: string;
  lojaId: string | null;
  sistema: SistemaDeFora;
  chave: string;
  tipo: TipoDeFora;
  conteudo: Conteudo & { produtoId?: string };
  marca: string;
  lidoEm: string;
  recebidaEm: string;
  abertaEm: string;
  venceEm: string;
  grupo: string | null;
  agrupadaEm: string | null;
  situacao: Situacao;
  motivo: string | null;
  efeito: string | null;
  pedidaEm: string | null;
  pedidaPor: string | null;
  fechadaEm: string | null;
  mostradaMarca: string | null;
  mostradaA: string | null;
  mostradaEm: string | null;
};

const COLUNAS = sql`
  s.id::text as id, s.tenant_id::text as "tenantId", s.unidade_id::text as "lojaId", s.produto as sistema, s.chave, s.tipo, s.conteudo, s.marca,
  ${sqlInstante(sql`s.lido_em`)} as "lidoEm", ${sqlInstante(sql`s.recebida_em`)} as "recebidaEm", ${sqlInstante(sql`s.aberta_em`)} as "abertaEm",
  ${sqlInstante(sql`s.vence_em`)} as "venceEm", s.grupo::text as grupo, ${sqlInstante(sql`s.agrupada_em`)} as "agrupadaEm", s.situacao, s.motivo, s.efeito,
  ${sqlInstante(sql`s.pedida_em`)} as "pedidaEm", s.pedida_por::text as "pedidaPor", ${sqlInstante(sql`s.fechada_em`)} as "fechadaEm",
  s.mostrada_marca as "mostradaMarca", s.mostrada_a::text as "mostradaA", ${sqlInstante(sql`s.mostrada_em`)} as "mostradaEm"`;

/** `onde`: a condição sobre `s`. `trava`: dentro da transação, sempre na mesma ordem. */
export async function lerLinhas(ex: Executor, onde: SQL, trava = false): Promise<Linha[]> {
  return linhas(await ex.execute(sql`select ${COLUNAS} from sugestao_de_fora s where ${onde} order by s.id ${trava ? sql`for update of s` : sql``}`)) as Linha[];
}

/**
 * O acesso que deixa esta sugestão valer: a ligação do mesmo sistema, da mesma empresa, com a permissão, não revogada nem vencida, e a loja e a empresa
 * vivas. A MESMA régua da porta (V75). A ligação da empresa inteira vale para qualquer loja dela.
 */
export const COM_ACESSO_VIVO = sql`exists (
  select 1 from integracao_token_loja t
    join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
    join empresa e on e.id = t.tenant_id and e.deleted_at is null
    left join unidade u on u.id = t.unidade_id and u.tenant_id = t.tenant_id
   where t.tenant_id = s.tenant_id and t.cliente = s.produto and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
     and ${ESCOPO_DAS_SUGESTOES} = any(t.escopos) and (t.unidade_id is null or (t.unidade_id = s.unidade_id and u.deleted_at is null)))
  and (s.unidade_id is null or exists (select 1 from unidade lo where lo.id = s.unidade_id and lo.tenant_id = s.tenant_id and lo.deleted_at is null))`;

/** Aberta e no prazo. `agora` é o do servidor: o prazo nunca se compara com o relógio do banco num teste que anda com a hora. */
export const ABERTA = (agora: Date): SQL => sql`s.situacao = 'aberta' and s.vence_em > ${agora.toISOString()}::timestamptz`;

/** Fecha as que já não têm quem as mande: a loja tirou a permissão, desligou o sistema ou saiu. Devolve quantas. Sem empresa: todas (a rotina). */
export async function fecharSemAcesso(ex: Executor, tenantId?: string): Promise<number> {
  const r: any = await ex.execute(sql`
    update sugestao_de_fora s set situacao = 'encerrada', motivo = 'permissao_retirada', fechada_em = clock_timestamp(), mexida_em = clock_timestamp()
     where s.situacao = 'aberta' ${tenantId ? sql`and s.tenant_id = ${tenantId}::uuid` : sql``} and not (${COM_ACESSO_VIVO})`);
  return Number(r?.rowCount ?? 0);
}

/** O mesmo, logo depois de a loja tirar o acesso: a falha não desfaz a retirada, e quem lê já não vê o que ficou (`COM_ACESSO_VIVO`); a rotina fecha depois. */
export async function fecharSemAcessoSemFalhar(ex: Executor, tenantId: string, log: { warn(m: string): unknown }): Promise<void> {
  try {
    await fecharSemAcesso(ex, tenantId);
  } catch (e) {
    if (!semTabela(e)) log.warn(`os avisos de fora não foram fechados (${semOsDados(e)})`);
  }
}

/** Fecha estas, se ainda estiverem abertas. */
export async function fechar(ex: Executor, ids: readonly string[], como: { situacao: Exclude<Situacao, 'aberta'>; motivo?: string | null; por?: string | null }, agora: Date): Promise<string[]> {
  if (!ids.length) return [];
  const em = agora.toISOString();
  return linhas(
    await ex.execute(sql`
      update sugestao_de_fora s set situacao = ${como.situacao}, motivo = ${como.motivo ?? null}, fechada_em = ${em}::timestamptz, mexida_em = ${em}::timestamptz,
             decidida_em = ${como.por ? em : null}::timestamptz, decidida_por = ${como.por ?? null}::uuid
       where s.id = any(${listaPg(ids)}::uuid[]) and s.situacao = 'aberta' returning s.id::text as id`),
  ).map((l) => String(l.id));
}

/** A última vez que cada sistema mandou alguma coisa desta loja, e a última vez que ele falou com o Regem. */
export async function ultimoSinal(ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<{ sistema: SistemaDeFora; lojaId: string | null; mandou: string | null; falou: string | null }[]> {
  return linhas(
    await ex.execute(sql`
      with liga as (
        select t.cliente as produto, t.unidade_id, max(t.ultimo_uso_em) as falou from integracao_token_loja t
          join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
         where t.tenant_id = ${tenantId}::uuid and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
           and ${ESCOPO_DAS_SUGESTOES} = any(t.escopos) and (t.unidade_id is null or t.unidade_id = any(${listaPg(lojaIds)}::uuid[]))
         group by t.cliente, t.unidade_id)
      select g.produto as sistema, g.unidade_id::text as "lojaId", ${sqlInstante(sql`g.falou`)} as falou,
             ${sqlInstante(sql`(select max(s.recebida_em) from sugestao_de_fora s
                                 where s.tenant_id = ${tenantId}::uuid and s.produto = g.produto and (g.unidade_id is null or s.unidade_id = g.unidade_id))`)} as mandou
        from liga g order by g.produto, g.unidade_id`),
  ) as { sistema: SistemaDeFora; lojaId: string | null; mandou: string | null; falou: string | null }[];
}

/** As empresas que têm, agora, cada sistema ligado com a permissão. Nulo na tabela: nenhuma. */
export async function sistemasLigados(ex: Executor, tenantId: string): Promise<Set<SistemaDeFora>> {
  const r = await ex.execute(sql`
    select distinct t.cliente as c from integracao_token_loja t
      join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
     where t.tenant_id = ${tenantId}::uuid and t.revogado_em is null and (t.expira_em is null or t.expira_em > now()) and ${ESCOPO_DAS_SUGESTOES} = any(t.escopos)`);
  return new Set(linhas(r).map((l) => l.c as SistemaDeFora));
}
