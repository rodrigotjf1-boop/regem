import { chaveUnidade, proporcaoFixa } from '../../common/conversao-unidade';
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

/** "lata" ou "latas", "barril" ou "barris", pela quantidade. O kg, o ml e a abreviação antiga não mudam. */
export function unidadeCom(u: string, n: number): string {
  // "caixa com 12": só a primeira palavra vai para o plural.
  const [, nome, resto] = /^(\S*)(.*)$/s.exec(u.trim()) as RegExpExecArray;
  if ((n !== 0 && Math.abs(n) < 2) || nome.length < 4 || ['kg', 'ml'].includes(chaveUnidade(nome)) || /s$/i.test(nome)) return u.trim();
  const plural = /ão$/i.test(nome)
    ? `${nome.slice(0, -2)}ões`
    : /il$/i.test(nome)
      ? `${nome.slice(0, -1)}s`
      : /[rz]$/i.test(nome)
        ? `${nome}es`
        : /m$/i.test(nome)
          ? `${nome.slice(0, -1)}ns`
          : `${nome}s`;
  return plural + resto;
}
/** "38 latas", "4,2 kg" */
export const quanto = (n: number, unidade: string): string => `${numero(n)} ${unidadeCom(unidade, n)}`;

/** "120 g", "90 ml", "1,5 kg", "2 fatias": a quantidade de um prato, na medida em que a pessoa a diz. */
export function quantoNoPrato(n: number, unidade: string): string {
  const grama = proporcaoFixa(unidade, 'grama');
  const menor = grama ?? proporcaoFixa(unidade, 'ml');
  if (menor === null) return quanto(n, unidade);
  const total = n * menor;
  return total < 1000 ? `${numero(total)} ${grama ? 'g' : 'ml'}` : quanto(total / 1000, grama ? 'kg' : 'litro');
}

/** "o kg", "a caixa", "o fardo": a medida de um preço. */
export function porUnidade(u: string): string {
  const nome = u.trim();
  const ela = !/^grama$/i.test(nome) && /^\S*(a|dade|gem|[çs]ão)(\s|$)/i.test(nome);
  return `${ela ? 'a' : 'o'} ${nome}`;
}
/** R$ 1.234,56, dos centavos. */
export const emReais = (centavos: number): string =>
  `R$ ${(centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "a", "a e b", "a, b e c" */
export const emLista = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

/** "fardo de 12 latas"; sem embalagem no cadastro, "kg". */
export const embalagemPorExtenso = (e: Embalagem, unidade: string): string => (e.origem === 'cadastro' ? `${e.unidade} de ${quanto(e.fator, unidade)}` : e.unidade);

/** "25 fardos de 12 latas"; sem embalagem no cadastro, "17 kg". */
export function embalagensPorExtenso(n: number, e: Embalagem, unidade: string): string {
  return e.origem === 'cadastro' ? `${quanto(n, e.unidade)} de ${quanto(e.fator, unidade)}` : quanto(n, e.unidade);
}

/** "hoje", "amanhã, 13/01", "quinta, 14/01" */
export const diaPerto = (dia: string, hoje: string): string => (dia === hoje ? 'hoje' : diasEntre(hoje, dia) === 1 ? `amanhã, ${diaBr(dia)}` : diaPorExtenso(dia));

/** "hoje, às 07:00", "ontem, às 16:20", "quinta, 07/01, às 16:20" */
export const quandoPorExtenso = (q: { dia: string; hora: string }, hoje: string): string => {
  const dias = diasEntre(q.dia, hoje);
  return `${dias === 0 ? 'hoje' : dias === 1 ? 'ontem' : dias === -1 ? 'amanhã' : diaPorExtenso(q.dia)}, às ${q.hora}`;
};

/** "Mande até hoje, 15:00" · "Mande até quinta, 14/01, 12:00" · depois da hora, "Era para mandar até hoje, 15:00" */
export const limitePorExtenso = (q: Pick<Quando, 'limiteDia' | 'limiteHora'>, hoje: string, passou = false): string =>
  `${passou ? 'Era para mandar' : 'Mande'} até ${diaPerto(q.limiteDia, hoje)}${q.limiteHora ? `, ${q.limiteHora}` : ''}`;

/** "Chega em quarta, 13/01, às 09:00. A entrega seguinte é em quarta, 20/01." */
export const entregaPorExtenso = (q: Pick<Quando, 'chega' | 'volta'>, entregaAs: string | null): string =>
  `Chega em ${diaPorExtenso(q.chega)}${entregaAs ? `, às ${entregaAs}` : ''}. A entrega seguinte é em ${diaPorExtenso(q.volta)}.`;

/** Quando o que tem acaba, ou quanto dura. */
export function acabaPorExtenso(c: Pick<Conta, 'acabaEm' | 'dura' | 'usaPorDia'>): string {
  if (c.usaPorDia === null) return 'Sem saída gravada';
  if (c.acabaEm === null) return `Dura mais de ${HORIZONTE} dias`;
  return c.dura === 0 ? 'Acaba hoje' : c.dura === 1 ? 'Acaba amanhã' : `Acaba em ${diaPorExtenso(c.acabaEm)}`;
}

/** Quantos dias o que tem dura: a linha do que ficou de fora do pedido. */
export function duraPorExtenso(c: Pick<Conta, 'dura' | 'usaPorDia'>): string {
  if (c.usaPorDia === null) return 'Sem saída gravada';
  if (c.dura === null) return `Dura mais de ${HORIZONTE} dias`;
  return c.dura === 0 ? 'Acaba hoje' : `Dura ${c.dura} ${c.dura === 1 ? 'dia' : 'dias'}`;
}

/** "do jogo", "do feriado"; com os dois no período, "do jogo e do feriado". */
export const doEvento = (extras: readonly Pick<Extra, 'tipo'>[]): string =>
  [extras.some((x) => x.tipo === 'jogo') ? 'do jogo' : '', extras.some((x) => x.tipo === 'feriado') ? 'do feriado' : ''].filter(Boolean).join(' e ');

/** "hoje já saíram 30", "hoje já saiu 1": sem isto, a conta do meio do dia parece errada. */
const saiuHoje = (n: number): string => `hoje já ${n < 2 ? 'saiu' : 'saíram'} ${numero(n)}`;

/** A conta inteira numa linha: "usa 6 por dia, até sábado, 16/01, são 24, tem 5, mínimo 4 → 23, em caixa de 12: 24". */
/** O dia em que a loja não abre, dito na conta. As férias coletivas não cabem dia a dia: viram um número. */
const semOsFechados = (dias: readonly string[]): string =>
  dias.length > 3 ? `sem ${dias.length} dias de loja fechada` : `sem ${emLista(dias.map(diaBr))} (a loja fica fechada)`;

export function contaPorExtenso(c: Conta, extras: readonly Pick<Extra, 'tipo'>[]): string {
  const partes = [
    ...(c.usaPorDia === null
      ? ['sem saída gravada, completa só o mínimo']
      : [
          `usa ${numero(c.usaPorDia)} por dia`,
          ...(c.jaSaiuHoje > 0 ? [saiuHoje(c.jaSaiuHoje)] : []),
          `até ${diaPorExtenso(c.ate)}, são ${c.jaSaiuHoje > 0 ? 'mais ' : ''}${numero(c.usaAte)}`,
          ...(c.fechados?.length ? [semOsFechados(c.fechados)] : []),
        ]),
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
