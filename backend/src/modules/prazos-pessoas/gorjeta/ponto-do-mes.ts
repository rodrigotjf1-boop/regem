// O PONTO DE CADA PESSOA, na forma que a divisão da gorjeta pede. Sem banco: quem lê é a mesma volta do pacote do contador
// (`pacote-contador/fontes/ponto.ts`), no ponto do Regem e no da Secullum. O que ainda não chegou sai com o porquê, e nunca como zero.
import type { PontoDaPessoa } from '../../pacote-contador/fontes/ponto';
import { doQueFalta } from '../../pacote-contador/pacote.folha';
import { diasJuntos, mesEscrito } from '../../pacote-contador/pacote.textos';
import type { NoPonto } from './mes-da-gorjeta';

export type DoPonto = Pick<PontoDaPessoa, 'mes' | 'trabalhadoMin' | 'semHoras' | 'diasSemHoras' | 'naSecullum'>;

/** O que a Secullum ainda não mandou desta pessoa. As horas só fazem falta a quem bateu o ponto. */
function oQueNaoChegou({ mes, semHoras, diasSemHoras, naSecullum: la }: DoPonto): string | null {
  if (!la) return null;
  if (la.faltam.length) return la.semLigacao ? 'sem ligação com o cadastro da Secullum' : `o ponto de ${diasJuntos(la.faltam)} ainda não chegou da Secullum`;
  if (!mes.bateu) return null;
  if (diasSemHoras.length) return `as horas de ${diasJuntos(diasSemHoras)} ainda não chegaram da Secullum`;
  return semHoras ? 'as horas do mês ainda não chegaram da Secullum' : null;
}

/** Nulo: nada da pessoa no mês, nem turno. */
export function noPonto(p: DoPonto): NoPonto | null {
  const { mes } = p;
  const naSecullum = oQueNaoChegou(p);
  if (!mes.dias.length && !mes.semBatida && !naSecullum) return null;
  const valem = (v: (typeof mes.dias)[number]['vale']): number => mes.dias.filter((d) => d.vale === v).length;
  return {
    minutos: p.trabalhadoMin, trabalhou: mes.bateu || valem('trabalhado') > 0, semBatida: mes.semBatida,
    incompleto: mes.incompletos.length ? doQueFalta({ semBatida: false, incompletos: mes.incompletos }) : null,
    naSecullum, faltas: valem('falta'), abonados: valem('abonado'),
  };
}

/** Não há a hora de ninguém no mês: o porquê, para dizer uma vez só. */
export function semAHoraDeNinguem(mes: string, pessoas: readonly NoPonto[], naSecullum: boolean): string | null {
  if (!pessoas.length || pessoas.some((p) => p.minutos > 0 || (p.trabalhou && !p.naSecullum))) return null;
  if (naSecullum) return pessoas.some((p) => p.naSecullum) ? `As horas de ${mesEscrito(mes)} ainda não chegaram da Secullum` : null;
  return pessoas.some((p) => p.semBatida) ? `Ninguém bateu o ponto em ${mesEscrito(mes)} nesta loja` : null;
}
