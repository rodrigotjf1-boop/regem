import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { diaCurto, faixaDasHoras, horaDosMinutos, type Faixa } from '../regras-do-salao/contas-do-salao';
import { diasEntre } from '../vencimento-regras/vencimento-regras';

// AS CONTAS DOS TREINOS (fase ST3; protótipo `mockups/regem-salao-e-treino.html`). Funções puras, sem banco e sem relógio: as mesmas na lista,
// na gaveta, no celular de quem trabalha e no Mister. A prova é o script do próprio desenho (`contas-do-treino.spec.ts`).
//
//  • A AULA vale pela versão do procedimento de onde saiu. O procedimento mudou depois da última vez que ela foi mandada: quem já fez vê de
//    novo, e ela só volta a chegar quando o gestor lê e manda outra vez.
//  • ELA CHEGA CINCO MINUTOS DEPOIS DE O TURNO COMEÇAR, e some quando ele acaba. Fora do turno não há aula, nem para quem está de folga, de
//    férias ou afastado. O turno que passa da meia-noite é contado em minutos desde a meia-noite do dia em que começou.
//  • QUEM ERROU não entra em conta nenhuma: aqui só existe quem fez.

// ───────────────────────────── a aula ─────────────────────────────

export interface QuemDaAula {
  pessoaId: string;
  /** Quando fez. Nulo: ainda não. Texto que se compara (o dia ou o instante em ISO), na mesma forma que a versão. */
  feitoEm: string | null;
}
export interface AulaNaConta {
  /** Desde quando o procedimento está como está. */
  versaoEm: string;
  mandadaEm: string | null;
  quem: readonly QuemDaAula[];
}

/** Fez a aula como ela está agora: quem fez antes de o procedimento mudar vê de novo. */
export const fezAAula = (a: Pick<AulaNaConta, 'versaoEm'>, q: Pick<QuemDaAula, 'feitoEm'>): boolean => !!q.feitoEm && q.feitoEm >= a.versaoEm;
export const quantosFizeram = (a: AulaNaConta): number => a.quem.filter((q) => fezAAula(a, q)).length;
/** `fez`, `refazer` (fez a de antes) ou `falta`. */
export const situacaoDeQuem = (a: Pick<AulaNaConta, 'versaoEm'>, q: Pick<QuemDaAula, 'feitoEm'>): 'fez' | 'refazer' | 'falta' => (fezAAula(a, q) ? 'fez' : q.feitoEm ? 'refazer' : 'falta');

export type SituacaoDaAula = 'pedir' | 'refazer' | 'noar' | 'feita';
export const ORDEM_DAS_AULAS: Record<SituacaoDaAula, number> = { pedir: 0, refazer: 1, noar: 2, feita: 3 };
/** Mandada de novo depois da mudança, ela volta a "Falta alguém": o que falta é só a equipe ver. */
export function situacaoDaAula(a: AulaNaConta): SituacaoDaAula {
  if (!a.mandadaEm) return 'pedir';
  if (a.mandadaEm < a.versaoEm) return 'refazer';
  return a.quem.every((q) => fezAAula(a, q)) ? 'feita' : 'noar';
}

// ───────────────────────────── quando ela chega ─────────────────────────────

export const MINUTOS_DEPOIS_DE_COMECAR = 5;

/** O relógio da loja: o dia e os minutos desde a meia-noite. */
export interface NoRelogio {
  dia: string;
  min: number;
}
/** Um turno da pessoa na Escala, em minutos desde a meia-noite do dia em que começa. O que passa da meia-noite vai além de 1440. */
export interface TurnoDaPessoa extends Faixa {
  dia: string;
}
export const turnoDe = (dia: string, de: string, ate: string): TurnoDaPessoa => ({ dia, ...faixaDasHoras(de, ate) });

/** Os minutos desde a meia-noite do dia do turno, no relógio de agora. */
const desdeODiaDele = (t: TurnoDaPessoa, agora: NoRelogio): number => diasEntre(t.dia, agora.dia) * 1440 + agora.min;
/** Já dá para ver: cinco minutos depois de começar, até o turno acabar. */
export function chegouNoTurno(t: TurnoDaPessoa, agora: NoRelogio): boolean {
  const m = desdeODiaDele(t, agora);
  return m >= t.de + MINUTOS_DEPOIS_DE_COMECAR && m < t.ate;
}
const acabou = (t: TurnoDaPessoa, agora: NoRelogio): boolean => desdeODiaDele(t, agora) >= t.ate;

/** A segunda-feira da semana de um dia: "aulas por pessoa, na semana" conta de segunda a domingo. */
export const semanaDe = (dia: string): string => somarDias(dia, -((diaDaSemanaDe(dia) + 6) % 7));

export interface ParaChegar {
  /** Os turnos dela na loja da aula, já sem a folga, as férias e o afastamento. */
  turnos: readonly TurnoDaPessoa[];
  /** Os dias em que ela fez uma aula, um para cada aula: a semana cheia empurra a próxima. */
  diasEmQueFez: readonly string[];
  porSemana: number;
}
/**
 * Em que turno cada aula que espera por ela chega, na ordem em que foram mandadas. Sem turno na Escala, ou com as semanas cheias, ela não está
 * na resposta: fica para quando houver turno.
 */
export function quandoChegam(p: ParaChegar, aulas: readonly string[], agora: NoRelogio): Map<string, TurnoDaPessoa> {
  const usadas = new Map<string, number>();
  for (const d of p.diasEmQueFez) usadas.set(semanaDe(d), (usadas.get(semanaDe(d)) ?? 0) + 1);
  const aFrente = p.turnos.filter((t) => t.ate - t.de > MINUTOS_DEPOIS_DE_COMECAR && !acabou(t, agora)).sort((a, b) => (a.dia === b.dia ? a.de - b.de : a.dia < b.dia ? -1 : 1));
  const saida = new Map<string, TurnoDaPessoa>();
  for (const aula of aulas) {
    const t = aFrente.find((x) => (usadas.get(semanaDe(x.dia)) ?? 0) < p.porSemana);
    if (!t) break;
    usadas.set(semanaDe(t.dia), (usadas.get(semanaDe(t.dia)) ?? 0) + 1);
    saida.set(aula, t);
  }
  return saida;
}

const SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
/** "Hoje, às 17:05", "Amanhã, às 16:05", "Sexta, 12/03, às 16:05". Com o turno já aberto, "Neste turno, desde as 16:05". */
export function fraseDeQuandoChega(t: TurnoDaPessoa | null | undefined, agora: NoRelogio): string {
  if (!t) return 'Quando entrar na escala';
  const min = t.de + MINUTOS_DEPOIS_DE_COMECAR;
  const dia = somarDias(t.dia, Math.floor(min / 1440));
  const hora = horaDosMinutos(min % 1440);
  if (chegouNoTurno(t, agora)) return `Neste turno, desde as ${hora}`;
  const doAno = dia.slice(0, 4) === agora.dia.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`;
  const quando = dia === agora.dia ? 'Hoje' : dia === somarDias(agora.dia, 1) ? 'Amanhã' : `${SEMANA[diaDaSemanaDe(dia)]}, ${diaCurto(dia)}${doAno}`;
  return `${quando}, às ${hora}`;
}

// ───────────────────────────── por que agora ─────────────────────────────

/** Entrou gente nova na função, o mesmo erro se repetiu no mês, ou alguém pediu. O procedimento que mudou é a própria aula, em "refazer". */
export const MOTIVOS = ['gente', 'erro', 'pedido'] as const;
export type Motivo = (typeof MOTIVOS)[number];

export const juntarNomes = (nomes: readonly string[]): string => (nomes.length < 2 ? nomes.join('') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);
const diaNaFrase = (dia: string, hoje: string): string => (dia === hoje ? 'hoje' : dia === somarDias(hoje, 1) ? 'amanhã' : `em ${diaCurto(dia)}`);

/** Uma pessoa nova na loja: o primeiro turno dela é de poucos dias atrás, ou ainda vem. */
export const DIAS_DE_NOVATO = 14;
export const DIAS_PARA_A_FRENTE = 7;
export interface GenteNova {
  id: string;
  nome: string;
  /** O dia do primeiro turno dela na loja. */
  primeiro: string;
}
export const ehNova = (primeiro: string, hoje: string): boolean => primeiro >= somarDias(hoje, -DIAS_DE_NOVATO) && primeiro <= somarDias(hoje, DIAS_PARA_A_FRENTE);
/** "Gil e Nina começam nesta função amanhã." Se os dias são diferentes, vale o primeiro. */
export function fraseDaGenteNova(novas: readonly GenteNova[], hoje: string): string {
  const primeiro = novas.map((p) => p.primeiro).sort()[0] ?? hoje;
  const mais = novas.length > 1;
  const verbo = primeiro < hoje ? (mais ? 'começaram' : 'começou') : mais ? 'começam' : 'começa';
  return `${juntarNomes(novas.map((p) => p.nome))} ${verbo} nesta função ${diaNaFrase(primeiro, hoje)}.`;
}

const vezes = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
/**
 * Os erros que se repetem e que uma aula ajuda a acabar. A conta é dos 30 dias até o dia dito. `procura`: as palavras do procedimento que fala
 * dele.
 */
export const ERROS = {
  taxa_no_balcao: { frase: (n: number, ate: string) => `A taxa saiu em ${vezes(n, 'venda', 'vendas')} de balcão nos 30 dias até ${ate}.`, assunto: 'a cobrança dos 10%', procura: ['taxa', '10%', 'gorjeta', 'fechamento da conta'] },
  sem_pedir: { frase: (n: number, ate: string) => `Um item chegou à mesa sem o cliente pedir ${vezes(n, 'vez', 'vezes')} nos 30 dias até ${ate}.`, assunto: 'o que vai à mesa sem o cliente pedir', procura: ['entrada da casa', 'sem pedir', 'cortesia'] },
  comanda_perdida: { frase: (n: number, ate: string) => `A multa de comanda perdida saiu ${vezes(n, 'vez', 'vezes')} nos 30 dias até ${ate}.`, assunto: 'a comanda perdida', procura: ['comanda perdida', 'perdeu a comanda', 'comanda'] },
  faltou_item: { frase: (n: number, ate: string) => `Faltou item em ${vezes(n, 'pedido', 'pedidos')} nos 30 dias até ${ate}.`, assunto: 'a conferência da sacola', procura: ['sacola', 'lacre', 'saída do delivery', 'expedição'] },
} as const;
export type Erro = keyof typeof ERROS;
export const TIPOS_DE_ERRO = Object.keys(ERROS) as Erro[];

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** O procedimento que fala daquele erro. Nenhum fala: o Regem não inventa a aula, e pede o procedimento à casa. */
export function procedimentoDoErro<P extends { nome: string; texto: string }>(erro: Erro, procedimentos: readonly P[]): P | null {
  const conta = (p: P): number => {
    const nome = semAcento(p.nome);
    const texto = semAcento(p.texto);
    return ERROS[erro].procura.reduce((n, x) => n + (nome.includes(semAcento(x)) ? 3 : 0) + (texto.includes(semAcento(x)) ? 1 : 0), 0);
  };
  let melhor: P | null = null;
  let pontos = 0;
  for (const p of procedimentos) {
    const n = conta(p);
    if (n > pontos) [melhor, pontos] = [p, n];
  }
  return melhor;
}
