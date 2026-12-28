/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  aberturaDeAgora,
  agoraEmSaoPaulo,
  diaCurto,
  especialDaData,
  proximaAberturaDaData,
  somarDias,
  type DiaEspecialDoHorario,
} from '../../common/horario-da-data';
import { horariosDaSemana, semanaComOsDiasEspeciais, type LinhaDaSemana } from './robo-consultas';

// O BALCÃO DEPOIS DOS PEDIDOS (o "sim" do dono, 28/12/2026; mig 652). Na loja-piloto os pedidos pela internet param às 02:30 e o
// balcão segue vendendo — até 05:30 nas noites de sexta e de sábado, até 03:00 nas outras. O atendente só sabia do horário dos
// pedidos e dizia "estamos fechados" a quem podia vir comprar. Agora a loja cadastra o horário do balcão, e o "está vendendo" ainda
// precisa do CAIXA DO BALCÃO ABERTO: o horário sozinho não prova que há alguém vendendo.

export type BalcaoAgora = {
  /** `vendendo` = dentro do horário E com o caixa do balcão aberto; `sem_confirmar` = dentro do horário, sem essa prova. */
  estado: 'vendendo' | 'sem_confirmar' | 'fechado';
  /** Até que horas vende; null fora do horário, e no dia especial (o horário do balcão naquele dia não está cadastrado). */
  ate: string | null;
  abre: string | null;
  horarios: LinhaDaSemana[];
  /** "31/12 (Réveillon)": os dias especiais dos próximos 7 dias em que a loja abre em outro horário. */
  outroHorarioEm: string[];
};

/**
 * O balcão agora. null = a loja não cadastrou o horário dele (o atendente não fala do assunto). `caixaAberto` null = não deu para
 * saber (o servidor da loja sem sinal). O dia especial da loja inteira conta: fechada, o balcão também fecha; com outro horário, o do
 * balcão não se sabe — vale o da semana, sem a hora de fechar.
 */
export function balcaoAgora(
  o: { horarios: unknown; especiais?: readonly DiaEspecialDoHorario[] | null; caixaAberto: boolean | null },
  agora: Date = new Date(),
): BalcaoAgora | null {
  if (!horariosDaSemana(o.horarios).length) return null;
  const semana = o.horarios as any[];
  const daLoja = (o.especiais ?? []).filter((e) => e?.conjunto === 'todos');
  const paraOBalcao = daLoja.map((e) => (e.funcionamento === 'horario' ? { ...e, funcionamento: 'normal' as const } : e));
  const { dia, hhmm } = agoraEmSaoPaulo(agora);
  const outroHorario = (d: string) => {
    const e = especialDaData(daLoja, d);
    return e?.funcionamento === 'horario' ? e : null;
  };
  const fechadas = paraOBalcao.filter((e) => e.funcionamento === 'fechada');
  const base = {
    horarios: semanaComOsDiasEspeciais(semana, { proximos: fechadas, ontem: [] } as any, null, agora),
    outroHorarioEm: Array.from({ length: 7 }, (_, i) => somarDias(dia, i)).flatMap((d) => {
      const e = outroHorario(d);
      return e ? [`${diaCurto(d)} (${e.nome})`] : [];
    }),
  };
  const a = aberturaDeAgora(semana, paraOBalcao, agora);
  if (!a || a === 'dia_inteiro') return { ...base, estado: 'fechado', ate: null, abre: proximaAberturaDaData(semana, paraOBalcao, agora) };
  // A abertura que virou a meia-noite é a de ontem.
  const comecou = hhmm >= a.abre ? dia : somarDias(dia, -1);
  return { ...base, estado: o.caixaAberto === true ? 'vendendo' : 'sem_confirmar', ate: outroHorario(comecou) ? null : a.fecha, abre: null };
}

const quando = (abre: string | null) => (abre ? ` (abre ${abre.includes(' ') ? abre : `às ${abre}`})` : '');

/** A linha do balcão na SITUAÇÃO DA LOJA AGORA. */
export function linhaDoBalcao(b: BalcaoAgora | null | undefined): string | null {
  if (!b) return null;
  const rotulo = '- Balcão (comprar pessoalmente na loja)';
  if (b.estado === 'vendendo') return `${rotulo}: VENDENDO agora${b.ate ? `, até ${b.ate}` : ' (até que horas, confirme com a equipe)'}.`;
  if (b.estado === 'sem_confirmar')
    return `${rotulo}: não deu para confirmar se está vendendo agora. Não diga que está nem que não está; se o cliente perguntar, confirme com a equipe.`;
  return `${rotulo}: fechado agora${quando(b.abre)}.`;
}

/** O balcão na resposta do `consultar_loja`. */
export function balcaoNoResumo(b: BalcaoAgora) {
  return {
    agora: (linhaDoBalcao(b) as string).replace(/^- /, ''),
    horariosDoBalcao: b.horarios,
    ...(b.outroHorarioEm.length ? { atencao: `Em ${b.outroHorarioEm.join(' e ')} a loja tem horário especial: não garanta o do balcão nesse dia.` } : {}),
  };
}
