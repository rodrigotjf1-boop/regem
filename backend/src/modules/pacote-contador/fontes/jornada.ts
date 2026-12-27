// A JORNADA NOVA, que o governo espera até 15/01/2027: quem está de carteira assinada no último dia do mês, com as horas por semana, o horário e
// as folgas. Fica fora quem não tem horas por semana no contrato (o intermitente) e o sócio.
import { sql } from 'drizzle-orm';
import { noPeriodoAte } from '../../../common/fuso-sql';
import { INICIO_42H } from '../../../common/regras-escala';
import { VINCULOS_DE_EMPREGADO } from '../../colaborador/vinculo';
import type { FatosJornada, JornadaDaPessoa } from '../pacote.fatos';
import { jornadaDaPessoa, type RegraDaEscala, type TurnoDaPessoa } from '../pacote.jornada';
import { mesSeguinte, primeiroDiaDoMes, ultimoDiaDoMes } from '../pacote.prazos';
import { agrupar, daLoja, ligada, linhas, listaPg, lojaDe, texto, type Executor, type Lida, type Recorte } from './comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

const COM_HORAS_POR_SEMANA = VINCULOS_DE_EMPREGADO.filter((v) => v !== 'intermitente');

export async function lerJornada(ex: Executor, r: Recorte): Promise<Lida<FatosJornada>> {
  const [ultimo, viraOMes] = [ultimoDiaDoMes(r.mes), `${primeiroDiaDoMes(mesSeguinte(r.mes))} 00:00:00`];
  const pessoas = linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.unidade_id::text as loja, c.jornada_tipo::text as tipo, f.nome as funcao
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
     where c.tenant_id = ${r.tenantId}::uuid and c.vinculo::text = any(${listaPg(COM_HORAS_POR_SEMANA)}::text[]) ${daLoja('c.unidade_id', r)}
       and coalesce(pa.nivel::text, f.categoria::text, 'execucao') <> 'presidente'
       and ${noPeriodoAte('c.created_at', null, viraOMes)} and (c.deleted_at is null or ${noPeriodoAte('c.deleted_at', viraOMes, null)})
       and (c.desligamento_data is null or c.desligamento_data > ${ultimo}::date)
     order by c.nome, c.id`));
  const ids = listaPg(pessoas.map((p) => String(p.id)));
  const doTurno = sql`to_char(t.pausa_inicio, 'HH24:MI') as pausa_inicio, to_char(t.pausa_fim, 'HH24:MI') as pausa_fim`;

  // A regra de um dia só é um encaixe, não a jornada dela.
  const regras = linhas(await ex.execute(sql`
    select g.colaborador_id::text as pessoa, g.jornada_tipo::text as tipo, g.folgas_semana as folgas,
           to_char(t.hora_inicio, 'HH24:MI') as inicio, to_char(t.hora_fim, 'HH24:MI') as fim, ${doTurno}
      from escala_regra g join turno t on t.id = g.turno_id and t.tenant_id = g.tenant_id
     where g.tenant_id = ${r.tenantId}::uuid and g.colaborador_id = any(${ids}::uuid[]) and g.ativo and g.deleted_at is null
       and g.data_inicio <= ${ultimo}::date and g.data_fim >= ${ultimo}::date and g.data_fim > g.data_inicio
     order by g.data_inicio, g.id`));
  // Só os turnos de depois da mudança: os de antes ainda eram da jornada antiga.
  const de = INICIO_42H > primeiroDiaDoMes(r.mes) ? INICIO_42H : primeiroDiaDoMes(r.mes);
  const turnos = linhas(await ex.execute(sql`
    select distinct ea.colaborador_id::text as pessoa, to_char(coalesce(ea.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
           to_char(coalesce(ea.hora_fim_override, t.hora_fim), 'HH24:MI') as fim, ${doTurno}
      from escala_alocacao ea join turno t on t.id = ea.turno_id and t.tenant_id = ea.tenant_id
     where ea.tenant_id = ${r.tenantId}::uuid and ea.colaborador_id = any(${ids}::uuid[]) and ea.deleted_at is null and ea.status = 'ativa'
       and ea.data between ${de}::date and ${ultimo}::date`));

  const turnoDe = (l: any): TurnoDaPessoa => ({ inicio: l.inicio, fim: l.fim, pausaInicio: l.pausa_inicio ?? null, pausaFim: l.pausa_fim ?? null });
  const porPessoa = <T>(L: any[], de: (l: any) => T): Map<string, T[]> =>
    new Map(agrupar(L, (l) => String(l.pessoa), (l) => ({ id: String(l.pessoa), L: [] as T[] }), (g, l) => g.L.push(de(l))).map((g) => [g.id, g.L]));
  const regrasDe = porPessoa(regras, (l): RegraDaEscala => ({ ...turnoDe(l), tipo: String(l.tipo), folgas: Array.isArray(l.folgas) ? l.folgas.map(Number) : [] }));
  const turnosDe = porPessoa(turnos, turnoDe);

  return ligada({
    pessoas: pessoas.map((p): JornadaDaPessoa => {
      const j = jornadaDaPessoa(String(p.tipo), regrasDe.get(p.id) ?? [], turnosDe.get(p.id) ?? []);
      const dela = { id: String(p.id), nome: String(p.nome).trim(), loja: lojaDe(r, p.loja), funcao: texto(p.funcao) };
      return 'falta' in j ? { ...dela, horasPorSemana: null, horario: null, folgas: null, falta: j.falta } : { ...dela, ...j, falta: null };
    }),
  });
}
