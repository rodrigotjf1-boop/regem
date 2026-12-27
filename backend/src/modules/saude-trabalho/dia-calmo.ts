import { somarDias } from '../../common/data';
import { diaDaSemana } from '../perfil-cliente/calendario-regra';
import { ultimoExame, type ContaDaPessoa, type PessoaDaSaude } from './contas-da-saude';
import { comMaiuscula, diaComSemana, minuscula, nomes } from './frases-da-saude';

// O DIA QUE A MENSAGEM PEDE À CLÍNICA (SST-6), e a mensagem. Conta fixa, sem IA: a manhã em que a loja menos vende, num dia útil em que quem
// vai trabalha. Com o prazo curto, ou já passado, o primeiro dia livre. Quem manda pode trocar o dia; o resto da mensagem, não.

// ─── A manhã mais calma ──────────────────────────────────────────────────────

/** Quantas semanas de venda entram na conta. */
export const SEMANAS_DE_VENDA = 8;
/** Em quantas delas a loja precisa ter vendido naquele dia da semana. */
const SEMANAS_QUE_BASTAM = 4;
/** Com menos dias da semana do que isso para comparar, nenhum é "o mais calmo". */
const DIAS_PARA_COMPARAR = 3;

/** O que a loja vendeu num dia da semana (0 = domingo), somado nas últimas semanas. */
export interface VendaDoDiaDaSemana {
  dia: number;
  /** Em quantos dias diferentes ela vendeu. */
  dias: number;
  manha: number;
  total: number;
}
export interface Movimento {
  /** A loja que não vende de manhã compara o dia inteiro. */
  parte: 'manhã' | 'dia';
  /** Os dias da semana, do mais calmo ao mais cheio. */
  dias: readonly number[];
}

const ehUtil = (diaDaSemanaDele: number): boolean => diaDaSemanaDele >= 1 && diaDaSemanaDele <= 5;

/** De segunda a sexta, que é quando a clínica abre. Nulo: a loja ainda não vendeu o bastante para comparar. */
export function movimentoDaLoja(vendas: readonly VendaDoDiaDaSemana[]): Movimento | null {
  const uteis = vendas.filter((v) => ehUtil(v.dia) && v.dias >= SEMANAS_QUE_BASTAM);
  if (uteis.length < DIAS_PARA_COMPARAR) return null;
  const parte = uteis.some((v) => v.manha > 0) ? 'manhã' : 'dia';
  const media = (v: VendaDoDiaDaSemana): number => (parte === 'manhã' ? v.manha : v.total) / v.dias;
  return { parte, dias: [...uteis].sort((a, b) => media(a) - media(b) || a.dia - b.dia).map((v) => v.dia) };
}

// ─── O dia ───────────────────────────────────────────────────────────────────

/** Quem vai, com o que aperta a data dele. */
export interface QuemVai {
  nome: string;
  /** O exame é antes deste dia: a volta ao trabalho ou a função nova. */
  antesDe: string | null;
  /** Até quando vale o exame de agora. */
  valeAte: string | null;
  /** Já devia ter feito, sem um dia que diga desde quando. */
  jaDevia: boolean;
  /** Folga ou férias: não se pede o exame para esse dia. */
  naoTrabalha: (dia: string) => boolean;
}
export interface DiaDoPedido {
  /** Entre que dias dá para pedir. */
  de: string;
  ate: string;
  dia: string;
  /** Por que este dia, ou o que conferir nele. Vazia: a pessoa escolheu, e não há o que conferir. */
  dica: string;
  /** O exame é antes deste dia, para quem tem menos tempo. */
  antesDe: string | null;
}

/** Até quando dá para pedir, quando nada aperta. */
const DIAS_PARA_PEDIR = 90;
/** Até onde se procura a manhã mais calma: daí em diante, vale mais ir logo. */
const DIAS_PARA_ESPERAR = 20;
/** Com o prazo dentro da mesma semana não se escolhe: vai o primeiro dia livre. */
const PRAZO_CURTO = 6;

const oMenor = (dias: ReadonlyArray<string | null>): string | null => dias.filter((d): d is string => d !== null).sort()[0] ?? null;

function janela(quem: readonly QuemVai[], hoje: string): Pick<DiaDoPedido, 'de' | 'ate' | 'antesDe'> & { limite: string | null; passou: boolean } {
  const amanha = somarDias(hoje, 1);
  const antesDe = oMenor(quem.map((q) => (q.antesDe && q.antesDe > hoje ? q.antesDe : null)));
  const vespera = antesDe && somarDias(antesDe, -1);
  return {
    // Quem volta amanhã só pode fazer o exame hoje.
    de: vespera && vespera < amanha ? vespera : amanha, ate: vespera ?? somarDias(hoje, DIAS_PARA_PEDIR), antesDe,
    limite: oMenor([vespera, ...quem.map((q) => (q.valeAte && q.valeAte > hoje ? q.valeAte : null))]),
    passou: quem.some((q) => q.jaDevia || (q.antesDe !== null && q.antesDe <= hoje) || (q.valeAte !== null && q.valeAte <= hoje)),
  };
}

export interface ParaEscolher {
  hoje: string;
  quem: readonly QuemVai[];
  /** Dia → nome. */
  feriados: ReadonlyMap<string, string>;
  movimento: Movimento | null;
  /** O dia que a pessoa trocou na tela. */
  escolhido?: string | null;
}

export function diaParaPedir({ hoje, quem, feriados, movimento, escolhido }: ParaEscolher): DiaDoPedido {
  const { limite, passou, ...j } = janela(quem, hoje);
  const pedir = (dia: string, dica: string): DiaDoPedido => ({ ...j, dia, dica });
  const faltam = (dia: string): string[] => quem.filter((q) => q.naoTrabalha(dia)).map((q) => q.nome);

  if (escolhido) {
    const semana = diaDaSemana(escolhido);
    const fora = faltam(escolhido);
    return pedir(escolhido, [
      feriados.has(escolhido) ? `É feriado: ${feriados.get(escolhido)}.` : ehUtil(semana) ? '' : `Cai num ${semana === 6 ? 'sábado' : 'domingo'}: confira se a clínica abre.`,
      fora.length ? `Nesse dia ${nomes(fora)} não ${fora.length > 1 ? 'trabalham' : 'trabalha'}.` : '',
    ].filter(Boolean).join(' '));
  }

  const fim = oMenor([limite, j.ate, somarDias(j.de, DIAS_PARA_ESPERAR)])!;
  const abertos: string[] = [];
  for (let d = j.de; d <= fim; d = somarDias(d, 1)) if (ehUtil(diaDaSemana(d)) && !feriados.has(d)) abertos.push(d);
  const livres = abertos.filter((d) => !faltam(d).length);
  // Nenhum serve a todos: vai o primeiro em que a clínica abre, dito como é.
  if (!abertos.length) return pedir(j.de, 'Não há dia útil antes do prazo. Pedi o mais perto: confira se a clínica abre.');
  if (!livres.length) return pedir(abertos[0], `Até ${diaComSemana(fim, hoje)}, não há dia em que ${quem.length > 1 ? 'todos trabalhem' : `${quem[0].nome} trabalhe`}. Pedi o primeiro.`);
  const [primeiro] = livres;
  if (passou) return pedir(primeiro, 'Quanto antes, melhor: pedi o primeiro dia livre.');
  if (limite !== null && limite < somarDias(j.de, PRAZO_CURTO)) return pedir(primeiro, 'Pedi o primeiro dia livre, porque o prazo é curto.');
  const calma = movimento?.dias.find((s) => livres.some((d) => diaDaSemana(d) === s));
  if (!movimento || calma === undefined) return pedir(primeiro, 'Pedi o primeiro dia livre.');
  const dia = livres.find((d) => diaDaSemana(d) === calma)!;
  const nome = comMaiuscula(diaComSemana(dia, hoje).split(',')[0]);
  return pedir(
    dia, `${nome} é ${movimento.parte === 'manhã' ? 'a manhã mais calma' : 'o dia mais calmo'} ${calma === movimento.dias[0] ? 'da loja' : 'entre os dias que servem'}, pelas vendas das últimas ${SEMANAS_DE_VENDA} semanas.`,
  );
}

// ─── A mensagem ──────────────────────────────────────────────────────────────

export type ExameParaPedir = 'rotina' | 'volta' | 'mudanca';
/** O exame que a pessoa precisa agora. Se o papel do último disse que não pode, é outro do mesmo tipo. */
export function queExame({ conta: { antes }, p }: { conta: Pick<ContaDaPessoa, 'antes'>; p: PessoaDaSaude }): ExameParaPedir {
  if (antes?.porque === 'voltar') return 'volta';
  if (antes?.porque === 'mudar' || antes?.porque === 'mudou') return 'mudanca';
  const tipo = antes ? ultimoExame(p)?.tipo : null;
  return tipo === 'volta' || tipo === 'mudanca' ? tipo : 'rotina';
}
const PARA_A_CLINICA: Record<ExameParaPedir, string> = { rotina: 'exame de rotina', volta: 'exame da volta ao trabalho', mudanca: 'exame de mudança de função' };

export interface MensagemParaAClinica {
  loja: string;
  /** `para`: a função nova de quem ainda vai mudar. É para o risco dela que a clínica examina. */
  quem: ReadonlyArray<{ nome: string; funcao: string; exame: ExameParaPedir; para?: string | null }>;
  dia: string;
  antesDe: string | null;
  hoje: string;
}
/** Vão o nome e a função. O CPF não: a pessoa leva. */
export function mensagemParaAClinica({ loja, quem, dia, antesDe, hoje }: MensagemParaAClinica): string {
  const cada = quem.map((q) => `${q.nome}${q.funcao ? `, ${minuscula(q.funcao)}` : ''}: ${PARA_A_CLINICA[q.exame]}${q.para ? `, para ${minuscula(q.para)}` : ''}`);
  const quando = dia === hoje ? 'hoje' : `${diaComSemana(dia, hoje)}, de manhã`;
  return `Olá. Aqui é da ${loja}. Queremos marcar:\n\n${cada.join('\n')}\n\nPode ser ${quando}?${antesDe ? ` Precisa ser antes de ${diaComSemana(antesDe, hoje)}.` : ''}`;
}
