import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { limitesDoTurno, type BatidaLocal, type TipoDaBatidaNaConta, type TurnoConvocado } from '../../common/horas-das-batidas';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { jornadasDaPessoa, MARGEM_DE_DIAS, type TurnoPrevisto } from '../ponto/jornadas';
import { dataDe, iso, linhas } from './conta-lida';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS BATIDAS DO TURNO NO PONTO DO REGEM (frente 3 da contratação, fase 8). Só leitura de `ponto_marcacao` e `ponto_ajuste`. O dia de
// cada marcação é o da JORNADA, pela MESMA regra do espelho do ponto (`ponto/jornadas.ts`, ERR-1827, V74): a saída das 3h é do dia
// em que a pessoa entrou, e a saída tarde (até 16 h depois da última entrada) não fica presa em "falta a saída". Entram na conta as
// marcações cuja jornada é a do dia da convocação, fora as desconsideradas.
//
// Os turnos previstos são os da Escala da pessoa, como no espelho, MAIS a própria convocação — a vaga dela na Escala pode não ter a
// pessoa (foi tirada, ou o aceite não ocupou). A linha da Escala da PRÓPRIA convocação com o horário mudado depois do aceite ajuda a
// achar o dia da jornada, mas nunca conta como um 2º turno do dia (ficaria com as marcações desta conta). A marcação "da loja ou sem loja" (V4); a hora é a da parede da LOJA, no minuto, como
// o relógio mostra.

const TIPOS: Record<string, TipoDaBatidaNaConta> = { entrada: 'entrada', intervalo_inicio: 'saida_intervalo', intervalo_fim: 'volta', saida: 'saida' };

/** O começo e o fim do turno como instantes, pela parede da loja. */
export function instantesDoTurno(t: Pick<TurnoConvocado, 'data' | 'inicio' | 'fim'>, fuso: string | null): { inicio: Date; fim: Date } {
  const l = limitesDoTurno(t);
  const z = fusoValido(fuso);
  const inicio = instanteDoRelogio(l.inicio, z);
  const fim = instanteDoRelogio(l.fim, z);
  if (!inicio || !fim) throw new Error(`horário do turno inválido: ${l.inicio} a ${l.fim}`);
  return { inicio, fim };
}

interface TurnoDaConta extends TurnoPrevisto {
  inicio: string;
  fim: string;
  /** É a linha da Escala desta convocação (com o horário de agora, que pode não ser o convocado). */
  daConvocacao: boolean;
}

/**
 * Os turnos da Escala da pessoa perto do dia (a hora ajustada no dia vence a do turno — a mesma leitura do espelho) e o da
 * convocação, que vem primeiro e não se repete quando já está na Escala.
 */
async function turnosPrevistos(
  exec: any,
  p: { tenantId: string; colaboradorId: string; alocacaoId: string | null; turno: TurnoConvocado; fuso: string | null },
): Promise<TurnoDaConta[]> {
  const r = linhas(
    await exec.execute(sql`
      select to_char(ea.data, 'YYYY-MM-DD') as data, to_char(coalesce(ea.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
             to_char(coalesce(ea.hora_fim_override, t.hora_fim), 'HH24:MI') as fim,
             ea.id is not distinct from ${p.alocacaoId}::uuid as da_convocacao
        from escala_alocacao ea
        join turno t on t.id = ea.turno_id
       where ea.tenant_id = ${p.tenantId}::uuid and ea.colaborador_id = ${p.colaboradorId}::uuid and ea.deleted_at is null
         and ea.data between ${somarDias(p.turno.data, -MARGEM_DE_DIAS)}::date and ${somarDias(p.turno.data, MARGEM_DE_DIAS)}::date
       order by ea.data, 2, 3`),
  ).map((t) => ({ data: String(t.data), inicio: String(t.inicio), fim: String(t.fim), daConvocacao: t.da_convocacao === true }));
  const convocado = { data: p.turno.data, inicio: p.turno.inicio.slice(0, 5), fim: p.turno.fim.slice(0, 5), daConvocacao: true };
  const outros = r.filter((t) => t.data !== convocado.data || t.inicio !== convocado.inicio || t.fim !== convocado.fim);
  return [convocado, ...outros].map((t) => {
    const i = instantesDoTurno(t, p.fuso);
    return { ...t, inicioEm: i.inicio, fimEm: i.fim };
  });
}

/** A distância de um instante até o turno (zero dentro dele). */
function distancia(ms: number, t: TurnoPrevisto): number {
  const ini = new Date(t.inicioEm).getTime();
  const fim = new Date(t.fimEm).getTime();
  return ms < ini ? ini - ms : ms > fim ? ms - fim : 0;
}

export async function batidasDoRegem(
  exec: any,
  p: { tenantId: string; unidadeId: string; colaboradorId: string; alocacaoId: string | null; turno: TurnoConvocado; fuso: string | null },
): Promise<BatidaLocal[]> {
  const z = fusoValido(p.fuso);
  const de = instanteDoRelogio(`${somarDias(p.turno.data, -MARGEM_DE_DIAS)}T00:00`, z)!;
  const ate = instanteDoRelogio(`${somarDias(p.turno.data, MARGEM_DE_DIAS + 1)}T00:00`, z)!;
  const marcas = linhas(
    await exec.execute(sql`
      select m.id::text as id, m.tipo, ${iso('m.marcado_em')} as em, to_char(m.marcado_em at time zone ${z}, 'YYYY-MM-DD"T"HH24:MI') as local,
             exists (select 1 from ponto_ajuste a
                      where a.marcacao_id = m.id and a.tenant_id = m.tenant_id and a.colaborador_id = m.colaborador_id
                        and a.tipo = 'desconsideracao') as desconsiderada
        from ponto_marcacao m
       where m.tenant_id = ${p.tenantId}::uuid and m.colaborador_id = ${p.colaboradorId}::uuid
         and (m.unidade_id = ${p.unidadeId}::uuid or m.unidade_id is null)
         and m.marcado_em >= ${de.toISOString()}::timestamptz and m.marcado_em < ${ate.toISOString()}::timestamptz
       order by m.marcado_em, m.nsr, m.id`),
  ).map((m) => ({
    id: String(m.id),
    tipo: String(m.tipo),
    marcadoEm: String(m.em),
    local: String(m.local),
    dataLocal: String(m.local).slice(0, 10),
    desconsiderada: m.desconsiderada === true,
  }));
  if (!marcas.length) return [];
  const turnos = await turnosPrevistos(exec, p);
  const { diaDe } = jornadasDaPessoa(marcas, turnos);
  let doDia = marcas.filter((m) => !m.desconsiderada && TIPOS[m.tipo] && diaDe.get(m.id) === p.turno.data);
  // Dois turnos da pessoa no mesmo dia (com as 11 h de descanso no meio, a Escala deixa): cada entrada, com o que vem depois dela,
  // é do turno mais perto — senão as duas contas pagariam as marcações dos dois.
  const noMesmoDia = turnos.filter((t, i) => t.data === p.turno.data && (i === 0 || !t.daConvocacao));
  if (noMesmoDia.length > 1) {
    let atual: TurnoDaConta | null = null;
    doDia = doDia.filter((m) => {
      if (!atual || m.tipo === 'entrada') {
        const t = new Date(m.marcadoEm).getTime();
        atual = noMesmoDia.reduce((a, b) => (distancia(t, b) < distancia(t, a) ? b : a));
      }
      return atual === noMesmoDia[0];
    });
  }
  return doDia.map((m) => ({ tipo: TIPOS[m.tipo], local: m.local }));
}

/**
 * O último contato do servidor da loja com a nuvem (`edge_status`, da loja ou sem loja — a régua do `edgeAtivo`). Nulo = a loja
 * não tem servidor (marca direto na nuvem). O servidor revogado, desligado do cadastro ou a credencial do totem não contam.
 */
export async function ultimoContatoDoServidor(exec: any, tenantId: string, unidadeId: string): Promise<Date | null> {
  const [l] = linhas(
    await exec.execute(sql`
      select ${iso('max(es.recebido_em)')} as em
        from edge_status es
        left join equipamento eq on eq.id = es.equipamento_id and eq.tenant_id = es.tenant_id
       where es.tenant_id = ${tenantId}::uuid and (es.unidade_id = ${unidadeId}::uuid or es.unidade_id is null)
         and (eq.id is null or (eq.ativo and eq.revogado_em is null and eq.integrador is null))`),
  );
  return dataDe(l?.em);
}

/** Quanto depois do fim do turno o servidor precisa ter falado com a nuvem para o envio das marcações estar completo. */
export const CONTATO_DEPOIS_DO_FIM_MIN = 5;

/** Desde quando o servidor da loja não manda o ponto, se as marcações deste turno ainda podem estar nele; senão nulo (V37). */
export async function servidorSemContatoDesde(exec: any, tenantId: string, unidadeId: string, fimDoTurno: Date): Promise<Date | null> {
  const ultimo = await ultimoContatoDoServidor(exec, tenantId, unidadeId);
  return ultimo && ultimo.getTime() < fimDoTurno.getTime() + CONTATO_DEPOIS_DO_FIM_MIN * 60_000 ? ultimo : null;
}
