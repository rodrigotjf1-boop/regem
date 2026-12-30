import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { diaDaVolta, type Periodo } from '../ponto/afastamento';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import {
  diasDeAviso, ehMaquina, EXAME, MESES_DAS_MAQUINAS, TREINOS, type AjusteDasContas, type Grupo, type MotivoDaTroca, type OQueOGrupoPede, type TipoDeExame, type Treino,
} from './regras-da-saude';

// AS CONTAS DA SAÚDE E SEGURANÇA, sem banco: até quando vale cada exame e cada treino, o exame que a norma pede ANTES (SST-4), o que
// falta de cada pessoa, a situação e a ordem da lista. São as contas do script do protótipo (`mockups/regem-saude-e-seguranca.html`), e a
// prova são as 16 pessoas dele (`contas-da-saude.spec.ts`). As palavras ficam em `frases-da-saude.ts`.
//
// Quem chama entrega a pessoa como ela está HOJE: sem o que foi desfeito e, para quem saiu e voltou, só o que é do contrato novo.

/** Um exame: o dia, o tipo e o que o papel diz da função. Mais nada. */
export interface Exame {
  dia: string;
  /** Nulo: veio da tela de preencher as datas, onde ninguém disse. */
  tipo: TipoDeExame | null;
  /** O papel diz que pode trabalhar na função. Nulo: ninguém disse. */
  pode: boolean | null;
  /** O grupo da função para a qual o exame foi feito, pelo mapa de hoje: acertar o mapa não inventa uma mudança. Nulo: não se sabe. */
  grupo: Grupo | null;
  /** A ordem em que foi anotado: de dois no mesmo dia, vale o de depois. */
  ordem: number;
}
export interface TreinoFeito {
  treino: Treino;
  dia: string;
  confirmado: boolean;
  ordem: number;
}
/** Uma peça que a pessoa tem com ela: a última entrega de cada uma. */
export interface PecaEntregue {
  peca: string;
  dia: string;
  /** A própria pessoa disse que recebeu: no celular dela ou no papel que ela assinou. */
  confirmada: boolean;
  /** Precisa de outra no lugar. */
  trocar: { desde: string; motivo: MotivoDaTroca } | null;
}
export interface Mudanca {
  dia: string;
  /** Para onde, como a frase diz: "a chapa", "auxiliar de limpeza". */
  para: string;
  /** Nulo: ninguém disse de que grupo é a função nova. */
  grupo: Grupo | null;
}

export interface PessoaDaSaude {
  id: string;
  nome: string;
  funcao: string;
  /** Nulo: ninguém disse o que a função dela pede. O Regem não dá palpite. */
  grupo: Grupo | null;
  exames: readonly Exame[];
  /** Só o primeiro dia e quantos dias, como o ponto anota: o motivo não existe em lugar nenhum. */
  afastamentos: readonly Periodo[];
  /** A função nova que já tem dia marcado. */
  mudanca: Mudanca | null;
  treinos: readonly TreinoFeito[];
  pecas: readonly PecaEntregue[];
  /** A última vez em que usou uma máquina sem ter o treino dela. Quem diz é a tarefa que a pessoa deu como feita. */
  usou?: { treino: Treino; dia: string } | null;
}

export interface OQueVale {
  /** O dia na loja da pessoa. */
  hoje: string;
  ajuste: AjusteDasContas;
  pede: Readonly<Record<Grupo, OQueOGrupoPede>>;
}

// ─── O exame ─────────────────────────────────────────────────────────────────

const doMaisVelho = (a: { dia: string; ordem: number }, b: { dia: string; ordem: number }): number => (a.dia === b.dia ? a.ordem - b.ordem : a.dia < b.dia ? -1 : 1);
const oMaisNovo = <T extends { dia: string; ordem: number }>(lista: readonly T[]): T | null => [...lista].sort(doMaisVelho).pop() ?? null;
/** Só dá para dizer que o risco é outro quando os dois grupos foram ditos. */
const outroRisco = (a: Grupo | null, b: Grupo | null): boolean => a !== null && b !== null && a !== b;

/**
 * O que é do contrato de hoje. Para quem saiu e voltou, o contrato novo começa do zero: o exame, o treino e a peça de antes da saída são
 * história, e o exame de saída também, mesmo o feito nos dias depois dela.
 */
export const desteContrato = <T extends { dia: string; tipo?: TipoDeExame | null }>(lista: readonly T[], saiuEm: string | null): T[] =>
  lista.filter((x) => saiuEm === null || (x.dia > saiuEm && x.tipo !== 'saida'));

/** O último exame para a função de hoje. O de mudança para outra função, que ainda não aconteceu, não é dela. */
export const ultimoExame = (p: Pick<PessoaDaSaude, 'exames' | 'grupo'>): Exame | null =>
  oMaisNovo(p.exames.filter((e) => !(e.tipo === 'mudanca' && outroRisco(e.grupo, p.grupo))));

/** De quantos em quantos meses. "Todo ano para todos" nunca alarga o prazo de quem o programa manda examinar antes disso. */
export const mesesDoExame = (grupo: Grupo, v: Pick<OQueVale, 'ajuste' | 'pede'>): number =>
  v.ajuste.exames === 'anual' ? Math.min(EXAME.mesesComRisco, v.pede[grupo].meses) : v.pede[grupo].meses;

/** Até quando vale o último exame. Nulo: falta a data dele, ou o que a função pede. */
export function valeAte(p: PessoaDaSaude, v: Pick<OQueVale, 'ajuste' | 'pede'>): string | null {
  const ultimo = ultimoExame(p);
  return ultimo && p.grupo ? somarMeses(ultimo.dia, mesesDoExame(p.grupo, v)) : null;
}

// ─── O exame que a norma pede antes ──────────────────────────────────────────

/** `voltar`: ficou 30 dias ou mais fora. `mudar`: tem dia para outra função. `mudou`: já está em outra. `papel`: o último diz que não pode. */
export interface ExameAntes {
  porque: 'voltar' | 'mudar' | 'mudou' | 'papel';
  /** O dia da volta ou da mudança. Nulo: já mudou, ou é o que o papel diz. */
  dia: string | null;
  /** Quantos dias fora, em `voltar`. */
  fora: number | null;
  /** Para onde, em `mudar`. */
  para: string | null;
}

/** Os afastamentos que emendam (a volta de um é o primeiro dia do outro) são uma ausência só: é a soma que chega aos 30 dias. */
export function ausencias(afastamentos: readonly Periodo[]): Periodo[] {
  const r: Periodo[] = [];
  for (const a of [...afastamentos].sort((x, y) => (x.primeiroDia < y.primeiroDia ? -1 : 1))) {
    const antes = r[r.length - 1];
    if (!antes || a.primeiroDia > diaDaVolta(antes)) r.push({ primeiroDia: a.primeiroDia, dias: a.dias });
    else antes.dias = Math.max(antes.dias, diasEntre(antes.primeiroDia, diaDaVolta(a)));
  }
  return r;
}

/** O exame serve para a volta: é o da volta (ou um sem tipo) feito durante a ausência, ou qualquer um do dia da volta em diante. */
const serveParaAVolta = (e: Exame, a: Periodo): boolean =>
  e.dia >= diaDaVolta(a) || (e.dia >= a.primeiroDia && (e.tipo === 'volta' || e.tipo === null));

/**
 * ESTA PESSOA, NESTE DIA, PRECISA DO EXAME ANTES? (SST-4: na volta de 30 dias ou mais fora e na mudança para função com outro risco. O de
 * entrada, a admissão já cuida. O de rotina vencido só avisa, e não entra aqui.)
 *
 * É a pergunta que a Escala faria de cada dia, ao lado de `admissaoPendente` (`common/regras-escala.ts`). Hoje ninguém pergunta de lá.
 */
export function precisaDoExameAntes(p: PessoaDaSaude, dia: string): ExameAntes | null {
  const feitos = p.exames.filter((e) => e.dia <= dia);
  for (const a of ausencias(p.afastamentos)) {
    // Quem volta antes do dia anotado também precisa, se já fez 30 dias.
    const fora = Math.min(a.dias, diasEntre(a.primeiroDia, dia));
    if (fora >= EXAME.diasForaQuePedemOExame && !feitos.some((e) => serveParaAVolta(e, a))) return { porque: 'voltar', dia: diaDaVolta(a), fora: a.dias, para: null };
  }
  const ultimo = ultimoExame({ exames: feitos, grupo: p.grupo });
  if (ultimo?.pode === false && !outroRisco(ultimo.grupo, p.grupo)) return { porque: 'papel', dia: null, fora: null, para: null };
  const m = p.mudanca;
  if (m && dia >= m.dia && outroRisco(p.grupo, m.grupo)) {
    const daNova = oMaisNovo(feitos.filter((e) => e.grupo === m.grupo && (!ultimo || doMaisVelho(ultimo, e) < 0)));
    return daNova && daNova.pode !== false ? null : { porque: 'mudar', dia: m.dia, fora: null, para: m.para };
  }
  return ultimo && outroRisco(ultimo.grupo, p.grupo) ? { porque: 'mudou', dia: null, fora: null, para: null } : null;
}

/** O próximo "exame antes", de hoje em diante: o que já vale hoje ou, na falta dele, o da volta de quem está fora e o da mudança marcada. */
export function exameAntes(p: PessoaDaSaude, hoje: string): ExameAntes | null {
  const voltas = ausencias(p.afastamentos).filter((a) => a.primeiroDia <= hoje).map(diaDaVolta);
  const dias = [...voltas, ...(p.mudanca ? [p.mudanca.dia] : [])].filter((d) => d > hoje).sort();
  for (const dia of [hoje, ...dias]) {
    const antes = precisaDoExameAntes(p, dia);
    if (antes) return antes;
  }
  return null;
}

/** O exame de saída: até quando, e se já não precisa (o último tem menos de 135 dias, ou o de saída já foi anotado). */
export function exameDeSaida(exames: readonly Exame[], saiuEm: string): { ate: string; situacao: 'feito' | 'dispensado' | 'falta' } {
  const ate = somarDias(saiuEm, EXAME.diasParaODeSaida);
  if (exames.some((e) => e.tipo === 'saida' && e.dia > somarDias(saiuEm, -EXAME.diasQueDispensamODeSaida))) return { ate, situacao: 'feito' };
  const ultimo = oMaisNovo(exames.filter((e) => e.dia <= ate));
  return { ate, situacao: ultimo && diasEntre(ultimo.dia, saiuEm) < EXAME.diasQueDispensamODeSaida ? 'dispensado' : 'falta' };
}

// ─── Os treinos e o equipamento ──────────────────────────────────────────────

/** O último de cada treino. */
export function treinosFeitos(p: Pick<PessoaDaSaude, 'treinos'>): Map<Treino, TreinoFeito> {
  const r = new Map<Treino, TreinoFeito>();
  for (const t of TREINOS) {
    const ultimo = oMaisNovo(p.treinos.filter((x) => x.treino === t));
    if (ultimo) r.set(t, ultimo);
  }
  return r;
}
/** O extintor é de todos, também de quem ninguém disse o grupo. */
export const treinosQuePede = (p: Pick<PessoaDaSaude, 'grupo'>, v: Pick<OQueVale, 'pede'>): Treino[] =>
  TREINOS.filter((t) => t === 'extintor' || (p.grupo !== null && v.pede[p.grupo].treinos.includes(t)));
export const treinosQueFaltam = (p: PessoaDaSaude, v: Pick<OQueVale, 'pede'>): Treino[] => {
  const feitos = treinosFeitos(p);
  return treinosQuePede(p, v).filter((t) => !feitos.has(t));
};

/** Até quando vale o treino da máquina. Nulo: o extintor não tem prazo, e no ajuste "só quando a máquina mudar" a máquina também não. */
export function refazerAte(t: TreinoFeito, ajuste: AjusteDasContas): string | null {
  const meses = MESES_DAS_MAQUINAS[ajuste.maquinas];
  return ehMaquina(t.treino) && meses !== null ? somarMeses(t.dia, meses) : null;
}
/** Os das máquinas com prazo, do que vence primeiro ao último. */
export function treinosComPrazo(p: PessoaDaSaude, ajuste: AjusteDasContas): Array<{ treino: Treino; ate: string }> {
  return [...treinosFeitos(p).values()]
    .flatMap((t) => {
      const ate = refazerAte(t, ajuste);
      return ate ? [{ treino: t.treino, ate }] : [];
    })
    .sort((a, b) => (a.ate === b.ate ? 0 : a.ate < b.ate ? -1 : 1));
}

/** O mesmo nome, com ou sem acento e maiúscula. */
export const mesmaPeca = (nome: string): string => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
/** O que o grupo pede e a pessoa ainda não recebeu. */
export function pecasQueFaltam(p: Pick<PessoaDaSaude, 'grupo' | 'pecas'>, v: Pick<OQueVale, 'pede'>): string[] {
  const tem = new Set(p.pecas.map((x) => mesmaPeca(x.peca)));
  return p.grupo ? v.pede[p.grupo].equipamento.filter((x) => !tem.has(mesmaPeca(x))) : [];
}

// ─── O que falta de cada pessoa ──────────────────────────────────────────────

export type Falta =
  | { tipo: 'funcao' | 'grupo' | 'grupo_novo' | 'exame' }
  | { tipo: 'usou' | 'treino' | 'confirmar_treino'; treino: Treino }
  | { tipo: 'confirmar' | 'trocar'; peca: string }
  | { tipo: 'entregar'; pecas: string[] };

/** Na ordem em que a tela conta. O que o grupo pede e ninguém entregou é uma coisa só, para a lista não virar uma parede. */
export function oQueFalta(p: PessoaDaSaude, v: OQueVale): Falta[] {
  const feitos = treinosFeitos(p);
  const r: Falta[] = [];
  if (!p.funcao) r.push({ tipo: 'funcao' });
  else if (!p.grupo) r.push({ tipo: 'grupo' });
  if (p.mudanca && !p.mudanca.grupo) r.push({ tipo: 'grupo_novo' });
  if (!ultimoExame(p)) r.push({ tipo: 'exame' });
  if (p.usou && !feitos.has(p.usou.treino)) r.push({ tipo: 'usou', treino: p.usou.treino });
  for (const treino of treinosQueFaltam(p, v)) if (treino !== p.usou?.treino) r.push({ tipo: 'treino', treino });
  for (const t of feitos.values()) if (!t.confirmado) r.push({ tipo: 'confirmar_treino', treino: t.treino });
  for (const x of p.pecas) if (!x.confirmada) r.push({ tipo: 'confirmar', peca: x.peca });
  for (const x of p.pecas) if (x.trocar) r.push({ tipo: 'trocar', peca: x.peca });
  const pecas = pecasQueFaltam(p, v);
  if (pecas.length) r.push({ tipo: 'entregar', pecas });
  return r;
}

// ─── A situação, a ordem e a contagem ────────────────────────────────────────

export const SITUACOES = ['antes', 'vence', 'falta', 'ok'] as const;
export type Situacao = (typeof SITUACOES)[number];

export interface ContaDaPessoa {
  situacao: Situacao;
  antes: ExameAntes | null;
  exame: { dia: string; valeAte: string | null } | null;
  /** O de rotina já entrou nos dias do aviso, ou passou. */
  exameVence: boolean;
  /** Os treinos de máquina que entraram nos dias do aviso, ou passaram. */
  treinosVencem: Array<{ treino: Treino; ate: string }>;
  faltas: Falta[];
  /** A data que manda na ordem. Vazia: não tem data nenhuma, e por isso vem antes. */
  proxima: string;
}

export function contaDaPessoa(p: PessoaDaSaude, v: OQueVale): ContaDaPessoa {
  const antes = exameAntes(p, v.hoje);
  const ultimo = ultimoExame(p);
  const vale = valeAte(p, v);
  const chegou = (dia: string): boolean => diasEntre(v.hoje, dia) <= diasDeAviso(v.ajuste.avisar);
  const exameVence = !antes && vale !== null && chegou(vale);
  const treinosVencem = treinosComPrazo(p, v.ajuste).filter((t) => chegou(t.ate));
  const faltas = oQueFalta(p, v);
  return {
    antes, exameVence, treinosVencem, faltas,
    exame: ultimo ? { dia: ultimo.dia, valeAte: vale } : null,
    situacao: antes ? 'antes' : exameVence || treinosVencem.length ? 'vence' : faltas.length ? 'falta' : 'ok',
    proxima: antes ? (antes.dia ?? '') : treinosVencem.length && !exameVence ? treinosVencem[0].ate : (vale ?? ''),
  };
}

const PESO: Record<Situacao, number> = { antes: 0, vence: 1, falta: 2, ok: 3 };
type NaLista = { nome: string; id: string; conta: Pick<ContaDaPessoa, 'situacao' | 'proxima'> };
/** Quem pede atenção vem primeiro; dentro da mesma situação, a data mais perto. O id no fim deixa a ordem sempre a mesma (V168). */
export function ordemDaLista(a: NaLista, b: NaLista): number {
  const peso = PESO[a.conta.situacao] - PESO[b.conta.situacao];
  if (peso) return peso;
  if (a.conta.proxima !== b.conta.proxima) return a.conta.proxima < b.conta.proxima ? -1 : 1;
  return a.nome.localeCompare(b.nome, 'pt-BR') || (a.id < b.id ? -1 : 1);
}

export function contarSituacoes(lista: ReadonlyArray<{ conta: Pick<ContaDaPessoa, 'situacao'> }>): Record<Situacao | 'todos', number> {
  const r = { todos: lista.length, antes: 0, vence: 0, falta: 0, ok: 0 };
  for (const x of lista) r[x.conta.situacao]++;
  return r;
}
