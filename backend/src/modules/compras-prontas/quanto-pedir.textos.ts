import { chaveUnidade } from '../../common/conversao-unidade';
import { diaDaSemana, diasEntre } from '../perfil-cliente/calendario-regra';
import { HORIZONTE, type Conta, type Embalagem, type Extra, type Quando } from './quanto-pedir';

// O que a pessoa lê sobre cada quantidade. As frases moram aqui, e a tela só as mostra: a conta escrita é a conta feita.

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const diaBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** "quinta, 14/01" */
export const diaPorExtenso = (iso: string): string => `${SEMANA[diaDaSemana(iso)]}, ${diaBr(iso)}`;

/** Até três casas; o que é menor que isso sai com três algarismos, nunca como "0". */
export function numero(n: number): string {
  const curto = n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  return n !== 0 && /^-?0$/.test(curto) ? n.toLocaleString('pt-BR', { maximumSignificantDigits: 3 }) : curto;
}

/** "lata" ou "latas", pela quantidade. O kg, o ml e a abreviação antiga não mudam. */
export function unidadeCom(u: string, n: number): string {
  const nome = u.trim();
  if ((n !== 0 && Math.abs(n) < 2) || nome.length < 4 || ['kg', 'ml'].includes(chaveUnidade(nome)) || /s$/i.test(nome)) return nome;
  return /ão$/i.test(nome) ? `${nome.slice(0, -2)}ões` : `${nome}s`;
}
/** "38 latas", "4,2 kg" */
export const quanto = (n: number, unidade: string): string => `${numero(n)} ${unidadeCom(unidade, n)}`;

/** "25 fardos de 12 latas"; sem embalagem no cadastro, "17 kg". */
export function embalagensPorExtenso(n: number, e: Embalagem, unidade: string): string {
  return e.origem === 'cadastro' ? `${quanto(n, e.unidade)} de ${quanto(e.fator, unidade)}` : quanto(n, e.unidade);
}

/** "Mande até hoje, 15:00" · "Mande até quarta, 13/01, 12:00" */
export function limitePorExtenso(q: Pick<Quando, 'limiteDia' | 'limiteHora'>, hoje: string): string {
  const dia = q.limiteDia === hoje ? 'hoje' : diasEntre(hoje, q.limiteDia) === 1 ? `amanhã, ${diaBr(q.limiteDia)}` : diaPorExtenso(q.limiteDia);
  return `Mande até ${dia}${q.limiteHora ? `, ${q.limiteHora}` : ''}`;
}

/** Quando o que tem acaba, ou quanto dura. */
export function acabaPorExtenso(c: Pick<Conta, 'acabaEm' | 'dura' | 'usaPorDia'>): string {
  if (c.usaPorDia === null) return 'Sem saída gravada';
  if (c.acabaEm === null) return `Dura mais de ${HORIZONTE} dias`;
  return c.dura === 0 ? 'Acaba hoje' : c.dura === 1 ? 'Acaba amanhã' : `Acaba em ${diaPorExtenso(c.acabaEm)}`;
}

/** "do jogo", "do feriado"; com os dois no período, "do jogo e do feriado". */
export const doEvento = (extras: readonly Pick<Extra, 'tipo'>[]): string =>
  [extras.some((x) => x.tipo === 'jogo') ? 'do jogo' : '', extras.some((x) => x.tipo === 'feriado') ? 'do feriado' : ''].filter(Boolean).join(' e ');

/** A conta inteira numa linha: "usa 6 por dia, até sábado, 16/01, são 24, tem 5, mínimo 4 → 23, em caixa de 12: 24". */
export function contaPorExtenso(c: Conta, extras: readonly Pick<Extra, 'tipo'>[]): string {
  const partes = [
    ...(c.usaPorDia === null
      ? ['sem saída gravada, completa só o mínimo']
      : [`usa ${numero(c.usaPorDia)} por dia`, `até ${diaPorExtenso(c.ate)}, são ${numero(c.usaAte)}`]),
    ...(c.extra > 0 ? [`mais ${numero(c.extra)} ${doEvento(extras)}`] : []),
    `tem ${numero(Math.max(0, c.saldo))}`,
    ...(c.jaPedido > 0 ? [`já pediu ${numero(c.jaPedido)}`] : []),
    `mínimo ${numero(c.minimo)}`,
  ].join(', ');
  if (c.falta <= 0) return `${partes}: não precisa pedir`;
  const total = numero(c.quantidade);
  const arredonda =
    c.embalagem.origem === 'cadastro' ? `, em ${c.embalagem.unidade} de ${numero(c.embalagem.fator)}: ${total}` : c.quantidade === c.falta ? '' : `, arredondado para ${total}`;
  return `${partes} → ${numero(c.falta)}${arredonda}`;
}

/** O que falta no cadastro ou no estoque para a conta sair inteira. */
export type Falta = 'sem_saida' | 'sem_minimo' | 'sem_embalagem' | 'sem_preco' | 'saldo_negativo' | 'pouco_tempo';
export const FALTAS: Readonly<Record<Falta, string>> = {
  sem_saida: 'Nenhuma saída gravada nas últimas semanas. Ligue o insumo a uma ficha técnica: é dela que sai o consumo.',
  sem_minimo: 'Sem mínimo no cadastro: a conta não deixa folga.',
  sem_embalagem: 'Sem a embalagem no cadastro: a quantidade sai na medida do estoque.',
  sem_preco: 'Sem preço de compra gravado: fica de fora do total.',
  saldo_negativo: 'O saldo está abaixo de zero, e a conta usou zero. Confira se falta lançar alguma entrada.',
  pouco_tempo: 'Ele começou a sair há pouco: a média ainda é de poucos dias.',
};
/** Menos de uma semana olhada: cada dia da semana ainda não passou nem uma vez. */
export const POUCOS_DIAS = 7;

export function faltasDaConta(c: Conta, diasOlhados: number): Falta[] {
  return [
    ...(c.usaPorDia === null ? (['sem_saida'] as const) : diasOlhados < POUCOS_DIAS ? (['pouco_tempo'] as const) : []),
    ...(c.minimo > 0 ? [] : (['sem_minimo'] as const)),
    ...(c.embalagem.origem === 'sem' ? (['sem_embalagem'] as const) : []),
    ...(c.precoCentavos === null ? (['sem_preco'] as const) : []),
    ...(c.saldo < 0 ? (['saldo_negativo'] as const) : []),
  ];
}
