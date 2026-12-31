import { sql, type SQL } from 'drizzle-orm';
import { comoEstaNaEquipe } from '../saude-trabalho/quem-esta-na-equipe';
import { faixaDasHoras, type Faixa } from './contas-do-salao';
import { linhas, listaPg, type Executor } from './salao.comum';

// QUEM TRABALHA EM CADA LOJA E EM QUE TURNO, para a aula de 2 minutos e para o curso que a lei pede. A Escala é só lida. Quem está de folga, de
// férias ou afastado não tem turno aqui, e ninguém recebe o motivo: ele não sai desta consulta.

export interface PessoaDaEquipe {
  id: string;
  nome: string;
  funcaoId: string | null;
  funcao: string;
  /** O dia do primeiro turno dela nesta loja. Nulo: nunca esteve na escala daqui. */
  primeiroTurno: string | null;
}

/** Um turno da pessoa na loja, em minutos desde a meia-noite do dia em que começa: o que passa da meia-noite vai além de 1440. */
export interface TurnoLido extends Faixa {
  dia: string;
}

const alfabetica = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
/** O freelancer e quem cobre de outra loja contam na loja em que estão na escala. */
const DIAS_DE_ESCALA = { antes: 14, depois: 14 } as const;

/** O turno que vale: com alguém nele, sem falta anotada, fora da folga, das férias e do afastamento. `e` é a linha da Escala. */
export const TURNO_QUE_VALE: SQL = sql`e.status = 'ativa' and e.deleted_at is null and e.presenca::text not like 'falta%'
  and not exists (select 1 from dia_especial x where x.tenant_id = e.tenant_id and x.colaborador_id = e.colaborador_id and x.tipo in ('ferias', 'folga') and x.deleted_at is null
                     and e.data between x.data and coalesce(x.data_fim, x.data))
  and not exists (select 1 from ponto_afastamento a where a.tenant_id = e.tenant_id and a.colaborador_id = e.colaborador_id and e.data >= a.primeiro_dia and e.data < a.primeiro_dia + a.dias)
  and not exists (select 1 from escala_regra_loja r where r.tenant_id = e.tenant_id and r.tipo = 'fato' and r.situacao = 'valendo' and r.deleted_at is null
                     and r.params->>'colaboradorId' = e.colaborador_id::text and r.params->>'oQue' in ('folgou', 'ferias', 'afastamento')
                     and to_char(e.data, 'YYYY-MM-DD') between r.params->>'de' and coalesce(r.params->>'ate', r.params->>'de'))`;

/** Quem trabalha hoje em cada loja, em ordem de nome. O presidente não é equipe. */
export async function lerEquipe(ex: Executor, tenantId: string, lojas: readonly { id: string; hoje: string }[]): Promise<Map<string, PessoaDaEquipe[]>> {
  const saida = new Map<string, PessoaDaEquipe[]>(lojas.map((l) => [l.id, []]));
  if (!lojas.length) return saida;
  const lidas = linhas(
    await ex.execute(sql`
      select l.loja::text as loja, l.hoje::text as hoje, c.id::text as id, btrim(c.nome) as nome, c.funcao_id::text as "funcaoId", coalesce(btrim(f.nome), '') as funcao, c.status,
             to_char(c.desligamento_data, 'YYYY-MM-DD') as "saiuEm", (c.desligado_em is not null) as encerrou,
             (select to_char(min(e.data), 'YYYY-MM-DD') from escala_alocacao e
               where e.tenant_id = c.tenant_id and e.colaborador_id = c.id and e.unidade_id = l.loja and e.status = 'ativa' and e.deleted_at is null) as "primeiroTurno"
        from jsonb_to_recordset(${JSON.stringify(lojas.map((l) => ({ loja: l.id, hoje: l.hoje })))}::jsonb) as l(loja uuid, hoje date)
        join colaborador c on c.tenant_id = ${tenantId}::uuid and c.deleted_at is null
         and (c.unidade_id = l.loja or c.unidade_id is null or exists (
           select 1 from escala_alocacao e where e.tenant_id = c.tenant_id and e.colaborador_id = c.id and e.unidade_id = l.loja and e.status = 'ativa' and e.deleted_at is null
              and e.data between l.hoje - ${DIAS_DE_ESCALA.antes}::int and l.hoje + ${DIAS_DE_ESCALA.depois}::int))
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
       where coalesce(pa.nivel, f.categoria::text, 'execucao') <> 'presidente'`),
  );
  for (const l of lidas) {
    const { estado } = comoEstaNaEquipe({ status: l.status, excluida: false, saiuEm: l.saiuEm ?? null, encerrouOAcesso: l.encerrou === true, admissao: null, admissaoInformada: false }, String(l.hoje));
    if (estado === 'trabalha') saida.get(String(l.loja))!.push({ id: String(l.id), nome: String(l.nome), funcaoId: l.funcaoId ?? null, funcao: String(l.funcao), primeiroTurno: l.primeiroTurno ?? null });
  }
  for (const equipe of saida.values()) equipe.sort((a, b) => alfabetica.compare(a.nome, b.nome) || (a.id < b.id ? -1 : 1));
  return saida;
}

const chaveDoTurno = (loja: string, pessoa: string): string => `${loja}|${pessoa}`;
export interface TurnosLidos {
  de(loja: string, pessoa: string): readonly TurnoLido[];
}
/** Os turnos de cada pessoa em cada loja, entre dois dias dela. `pessoas`: só estas. */
export async function lerTurnos(ex: Executor, tenantId: string, lojas: readonly { id: string; de: string; ate: string }[], pessoas?: readonly string[]): Promise<TurnosLidos> {
  const porPessoa = new Map<string, TurnoLido[]>();
  if (lojas.length && (!pessoas || pessoas.length)) {
    const lidos = linhas(
      await ex.execute(sql`
        select e.unidade_id::text as loja, e.colaborador_id::text as pessoa, to_char(e.data, 'YYYY-MM-DD') as dia,
               to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as de, to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI') as ate
          from jsonb_to_recordset(${JSON.stringify(lojas.map((l) => ({ loja: l.id, de: l.de, ate: l.ate })))}::jsonb) as l(loja uuid, de date, ate date)
          join escala_alocacao e on e.tenant_id = ${tenantId}::uuid and e.unidade_id = l.loja and e.data between l.de and l.ate and e.colaborador_id is not null and ${TURNO_QUE_VALE}
          join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
         ${pessoas ? sql`where e.colaborador_id = any(${listaPg(pessoas)}::uuid[])` : sql``}
         order by e.data, 4, e.id`),
    );
    for (const l of lidos) {
      const chave = chaveDoTurno(String(l.loja), String(l.pessoa));
      porPessoa.set(chave, [...(porPessoa.get(chave) ?? []), { dia: String(l.dia), ...faixaDasHoras(String(l.de), String(l.ate)) }]);
    }
  }
  return { de: (loja, pessoa) => porPessoa.get(chaveDoTurno(loja, pessoa)) ?? [] };
}
