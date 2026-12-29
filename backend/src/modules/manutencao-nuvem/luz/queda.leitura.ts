import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { lerDiasEspeciais } from '../../cardapio/dias-especiais';
import { relogioDaLoja } from '../../cozinha/cozinha-contas';
import { lerSemana } from '../../cozinha/cozinha-dados';
import { emMs, type Executor, instante, linhas } from '../../manutencao/manutencao.comum';
import { CAIXA_ESQUECIDO_MS, CAIXA_SEGUE_MS, type HorarioDaLoja } from './queda.regras';

// O QUE A ROTINA DA QUEDA LÊ (M3): a batida que o servidor da loja já manda à nuvem (`edge_status`, a mesma que o vigia usa) e o que diz se a
// loja estava aberta. Nada aqui grava.

export interface LojaComPergunta {
  tenantId: string;
  lojaId: string;
  fuso: string | null;
  /** "A partir de quanto tempo fora", em minutos. */
  minutos: number;
  servidorId: string;
  /** O último sinal do servidor: o instante em que ele foi visto pela última vez. */
  ultimoSinal: number;
}

/**
 * As lojas que ligaram a pergunta, cada uma com o servidor que deu sinal por último: com dois servidores, a loja só está fora quando os dois
 * estão. A credencial de integração não é servidor de loja (ERR-108).
 */
export async function lerLojasComPergunta(ex: Executor, soDaEmpresa?: string): Promise<LojaComPergunta[]> {
  return linhas(
    await ex.execute(sql`
      select distinct on (l.id) l.tenant_id::text as "tenantId", l.id::text as "lojaId", l.timezone as fuso, a.fora_minutos as minutos, e.id::text as "servidorId", ${emMs(sql`es.recebido_em`)} as "ultimoSinal"
        from manutencao_ajuste a
        join unidade l on l.id = a.unidade_id and l.tenant_id = a.tenant_id and l.deleted_at is null
        join empresa t on t.id = a.tenant_id and t.deleted_at is null
        join edge_status es on es.tenant_id = a.tenant_id
        join equipamento e on e.id = es.equipamento_id and e.tenant_id = es.tenant_id and e.tipo = 'servidor_local' and e.ativo and e.integrador is null
       where a.pergunta_queda and coalesce(es.unidade_id, e.unidade_id) = l.id and es.recebido_em is not null ${soDaEmpresa ? sql`and a.tenant_id = ${soDaEmpresa}::uuid` : sql``}
       order by l.id, es.recebido_em desc, e.id`),
  ).map((l) => ({
    tenantId: String(l.tenantId),
    lojaId: String(l.lojaId),
    fuso: l.fuso ?? null,
    minutos: Number(l.minutos),
    servidorId: String(l.servidorId),
    ultimoSinal: Number(l.ultimoSinal),
  }));
}

export interface QuedaSemVolta {
  id: string;
  tenantId: string;
  lojaId: string;
  caiuEm: number;
  peloCaixa: boolean;
  /** O último sinal deste servidor agora: depois de `caiuEm`, ele voltou. */
  ultimoSinal: number;
}
/** As quedas em que o servidor ainda não tinha voltado, com o último sinal de agora. */
export async function lerQuedasSemVolta(ex: Executor, soDaEmpresa?: string): Promise<QuedaSemVolta[]> {
  return linhas(
    await ex.execute(sql`
      select q.id::text as id, q.tenant_id::text as "tenantId", q.unidade_id::text as "lojaId", ${emMs(sql`q.caiu_em`)} as "caiuEm", q.pelo_caixa as "peloCaixa", ${emMs(sql`es.recebido_em`)} as "ultimoSinal"
        from queda_de_luz q
        join edge_status es on es.equipamento_id = q.servidor_id and es.tenant_id = q.tenant_id
       where q.origem = 'servidor' and q.voltou_em is null and es.recebido_em > q.caiu_em ${soDaEmpresa ? sql`and q.tenant_id = ${soDaEmpresa}::uuid` : sql``}
       order by q.id`),
  )
    .map((q) => ({ id: String(q.id), tenantId: String(q.tenantId), lojaId: String(q.lojaId), caiuEm: Number(q.caiuEm), peloCaixa: q.peloCaixa === true, ultimoSinal: Number(q.ultimoSinal) }))
    // O instante guardado perde os microssegundos: a mesma batida não é uma volta.
    .filter((q) => q.ultimoSinal > q.caiuEm);
}

/** Havia um caixa aberto naquele instante, que seguiu aberto? O que a loja fechou antes de desligar o computador não conta. */
export async function haviaCaixaAberto(ex: Executor, tenantId: string, lojaId: string, quando: number): Promise<boolean> {
  const [c] = linhas(
    await ex.execute(sql`
      select exists (
        select 1 from caixa_sessao
         where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and aberta_em <= ${instante(quando)} and aberta_em > ${instante(quando - CAIXA_ESQUECIDO_MS)}
           and (fechada_em is null or fechada_em > ${instante(quando + CAIXA_SEGUE_MS)})) as havia`),
  );
  return c?.havia === true;
}

/** O horário da loja em volta daquele instante: a semana, os dias especiais da véspera ao dia seguinte (a noite que vira o dia) e o caixa. */
export async function lerHorarioNoInstante(db: DrizzleDB, l: Pick<LojaComPergunta, 'tenantId' | 'lojaId' | 'fuso'>, quando: number): Promise<HorarioDaLoja> {
  const dia = relogioDaLoja(l.fuso).dia(quando);
  return {
    semana: await lerSemana(db, l.tenantId, l.lojaId),
    especiais: await lerDiasEspeciais(db, l.tenantId, l.lojaId, somarDias(dia, -1), somarDias(dia, 1)),
    caixaAberto: await haviaCaixaAberto(db, l.tenantId, l.lojaId, quando),
  };
}
