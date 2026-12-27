import { somarDias } from '../../common/data';
import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';

// AS CONTAS DA MANUTENÇÃO PREVENTIVA (fase M1; protótipo `mockups/regem-manutencao-preventiva.html`, MT-1 a MT-14). Funções puras, sem
// banco: a mesma conta na lista, na gaveta, em Tarefas e no aviso do Mister. A prova é o script do próprio protótipo, no "hoje" do
// desenho (`manutencao-contas.spec.ts`).
//
// AS REGRAS QUE MORAM AQUI:
//  • NADA DO QUE SE CALCULA É GRAVADO. A garantia sai da compra e dos meses; a próxima data, da última vez e do prazo. Mudou o prazo ou
//    desfez uma anotação, a data muda sozinha.
//  • SEM ORIGEM NÃO HÁ PRAZO, E SEM A ÚLTIMA VEZ NÃO HÁ DATA (MT-3): a situação é "Sem data", e o motivo vai junto. Nada é estimado.
//  • SÓ ACRÉSCIMO: "já foi feito" errado não se apaga; entra uma linha que o desfaz, com o motivo, e a data de antes volta a valer.
//  • O PRAZO QUE NÃO ESTÁ DANDO (MT-4) só PROPÕE. Quem muda é a pessoa.
//  • Mês é mês de calendário: 31/08 + 6 meses = 28/02 (29/02 no ano bissexto).

// ───────────────────────────────────────────── o prazo ─────────────────────────────────────────────

export type UnidadeDoPrazo = 'dia' | 'mes';
/** De quanto em quanto tempo: N dias ou N meses. */
export interface Prazo {
  n: number;
  u: UnidadeDoPrazo;
}

/** De onde o prazo veio (MT-3). Sem uma delas, não há prazo. */
export const ORIGENS_DO_PRAZO = ['manual', 'cidade', 'referencia', 'loja'] as const;
export type OrigemDoPrazo = (typeof ORIGENS_DO_PRAZO)[number];

/** O maior prazo que se grava: três anos em dias, dez anos em meses. */
export const PRAZO_MAXIMO: Record<UnidadeDoPrazo, number> = { dia: 1095, mes: 120 };
export const prazoValido = (p: Prazo): boolean => (p.u === 'dia' || p.u === 'mes') && Number.isInteger(p.n) && p.n >= 1 && p.n <= PRAZO_MAXIMO[p.u];

export const mesmoPrazo = (a: Prazo | null, b: Prazo | null): boolean => (!a && !b) || (!!a && !!b && a.n === b.n && a.u === b.u);

/** A data que vem depois de `dia` com este prazo. */
export const somarPrazo = (dia: string, p: Prazo): string => (p.u === 'dia' ? somarDias(dia, p.n) : somarMeses(dia, p.n));

/** Quantas vezes cabem num ano (a conta do diálogo "Mudar para 60 dias?"). Zero = menos de uma vez por ano. */
export const vezesPorAno = (p: Prazo): number => Math.floor((p.u === 'dia' ? 365 : 12) / p.n);

// ───────────────────────────────────────────── a ficha do aparelho ─────────────────────────────────────────────

/** A garantia "está no fim" a partir de tantos dias antes. */
export const AVISO_DA_GARANTIA_DIAS = 30;

export interface FichaDoAparelho {
  marcaModelo: string | null;
  compradoEm: string | null;
  /** Zero = foi comprado sem garantia. Nulo = ninguém disse. */
  garantiaMeses: number | null;
  /** O dia em que parou; nulo = funcionando. */
  paradoDesde: string | null;
  /** Só o ar-condicionado tem potência na ficha. */
  pedePotencia: boolean;
  btu: number | null;
}

export type SituacaoDaGarantia = 'sem_compra' | 'sem_meses' | 'nao_tem' | 'acabou' | 'no_fim' | 'vale';
export interface Garantia {
  situacao: SituacaoDaGarantia;
  ate: string | null;
  /** Dias até acabar (negativo = já acabou). */
  faltam: number | null;
}

/** A garantia pela compra e pelos meses. O último dia ainda vale. */
export function garantiaDe(f: Pick<FichaDoAparelho, 'compradoEm' | 'garantiaMeses'>, hoje: string): Garantia {
  if (f.garantiaMeses === 0) return { situacao: 'nao_tem', ate: null, faltam: null };
  if (!f.compradoEm) return { situacao: 'sem_compra', ate: null, faltam: null };
  if (f.garantiaMeses === null) return { situacao: 'sem_meses', ate: null, faltam: null };
  const ate = somarMeses(f.compradoEm, f.garantiaMeses);
  const faltam = diasEntre(hoje, ate);
  return { situacao: faltam < 0 ? 'acabou' : faltam <= AVISO_DA_GARANTIA_DIAS ? 'no_fim' : 'vale', ate, faltam };
}

export type DadoDaFicha = 'marca' | 'compra' | 'meses' | 'potencia';
/** O que falta na ficha, na ordem em que a tela pede. */
export function oQueFalta(f: FichaDoAparelho): DadoDaFicha[] {
  const falta: DadoDaFicha[] = [];
  if (!f.marcaModelo) falta.push('marca');
  if (!f.compradoEm) falta.push('compra');
  else if (f.garantiaMeses === null) falta.push('meses');
  if (f.pedePotencia && f.btu === null) falta.push('potencia');
  return falta;
}

/** "Repete defeito" chega com a M2 (o custo dos consertos). */
export const SITUACOES_DO_APARELHO = ['parado', 'garantia', 'dados', 'bom'] as const;
export type SituacaoDoAparelho = (typeof SITUACOES_DO_APARELHO)[number];

export function situacaoDoAparelho(f: FichaDoAparelho, hoje: string): SituacaoDoAparelho {
  if (f.paradoDesde) return 'parado';
  if (oQueFalta(f).length) return 'dados';
  return garantiaDe(f, hoje).situacao === 'no_fim' ? 'garantia' : 'bom';
}

/** "Parou" e "voltou a funcionar", cada um numa linha. `em` = o instante em que foi anotado. */
export interface Parada {
  id: string;
  tipo: 'parou' | 'voltou';
  dia: string;
  em: number;
}
const depois = <T extends { em: number; id: string }>(a: T, b: T): number => a.em - b.em || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** O que vale agora é a última linha anotada, em qualquer aparelho: se ela diz "parou", está parado desde aquele dia. */
export function ultimaParada<T extends Parada>(linhas: readonly T[]): T | null {
  return linhas.reduce<T | null>((u, l) => (!u || depois(l, u) > 0 ? l : u), null);
}
export function paradoDesde(linhas: readonly Parada[]): string | null {
  const u = ultimaParada(linhas);
  return u?.tipo === 'parou' ? u.dia : null;
}

// ───────────────────────────────────────────── a agenda ─────────────────────────────────────────────

/** Uma anotação do serviço. `desfez` aponta a que deixa de valer; `falha` = deu problema antes da hora (entupiu, quebrou). */
export interface Registro {
  id: string;
  tipo: 'feito' | 'falha' | 'desfez';
  dia: string;
  em: number;
  desfazId: string | null;
}

/** As anotações que valem: nem as desfeitas, nem as que desfazem. */
export function registrosQueValem<T extends Registro>(rs: readonly T[]): T[] {
  const desfeitas = new Set(rs.filter((r) => r.tipo === 'desfez').map((r) => r.desfazId));
  return rs.filter((r) => r.tipo !== 'desfez' && !desfeitas.has(r.id));
}

/** A última vez que foi feito, entre as anotações que valem: o dia mais novo; no mesmo dia, a anotação mais nova. */
export function ultimoFeito<T extends Registro>(valem: readonly T[]): T | null {
  return valem
    .filter((r) => r.tipo === 'feito')
    .reduce<T | null>((u, r) => (!u || r.dia > u.dia || (r.dia === u.dia && depois(r, u) > 0) ? r : u), null);
}

/** O óleo usado e o que mais se chama "quando encher": quanto cabe, quanto tinha, quando se viu, e quanto entra por dia. */
export interface Recipiente {
  cabe: number | null;
  tem: number | null;
  /** O dia e o instante em que alguém disse quanto tinha. */
  temNoDia: string | null;
  temEm: number | null;
  porDia: number | null;
}

/** Os serviços podem não ter data, e a tela diz por quê. */
export type MotivoSemData = 'sem_prazo' | 'sem_ultima' | 'sem_quanto_cabe' | 'sem_quanto_tem' | 'sem_quanto_entra';

/** O piso de um quociente decimal, sem o erro do binário: 16 ÷ 3,2 = 5, e não 4,999… (V157; a folga é a de `unidadesQueCabem`). */
const piso = (q: number): number => Math.floor(q + Math.max(1e-9, Math.abs(q) * 1e-12));

/**
 * De onde a conta parte: o dia em que se viu quanto tinha, ou o da última coleta (que esvaziou). No mesmo dia, vale o que foi anotado por
 * último. Nulo = ninguém disse nada ainda.
 */
export function baseDoRecipiente(r: Recipiente, coleta: Pick<Registro, 'dia' | 'em'> | null): { dia: string; tem: number; coleta: boolean } | null {
  const viu = r.tem !== null && r.temNoDia !== null ? { dia: r.temNoDia, em: r.temEm ?? 0, tem: r.tem } : null;
  const esvaziou = coleta && (!viu || coleta.dia > viu.dia || (coleta.dia === viu.dia && coleta.em >= viu.em));
  if (esvaziou) return { dia: coleta.dia, tem: 0, coleta: true };
  return viu && { dia: viu.dia, tem: viu.tem, coleta: false };
}

/** O dia em que enche, contado dessa base: não anda para a frente com o passar dos dias. */
export function encheEm(r: Recipiente, coleta: Pick<Registro, 'dia' | 'em'> | null): { dia: string } | { motivo: MotivoSemData } {
  if (r.cabe === null || !(r.cabe > 0)) return { motivo: 'sem_quanto_cabe' };
  const base = baseDoRecipiente(r, coleta);
  if (!base) return { motivo: 'sem_quanto_tem' };
  if (r.porDia === null || !(r.porDia > 0)) return { motivo: 'sem_quanto_entra' };
  return { dia: somarDias(base.dia, Math.max(0, piso((r.cabe - base.tem) / r.porDia))) };
}

export interface ServicoDaAgenda {
  prazo: Prazo | null;
  /** "Quando encher": no lugar do prazo. */
  recipiente: Recipiente | null;
  /** A última vez que alguém contou no cadastro, antes de haver anotação. Volta a valer se todas forem desfeitas. */
  ultimaInformada: string | null;
  /** Com quantos dias de folga avisa. */
  folga: number;
}

export interface UltimaVez<T extends Registro = Registro> {
  dia: string;
  /** Nulo = o dia foi contado no cadastro do serviço, sem anotação. */
  registro: T | null;
}

/** A última vez que vale: a anotação mais nova ou o dia contado no cadastro, o que for mais recente. */
export function ultimaVez<T extends Registro>(s: Pick<ServicoDaAgenda, 'ultimaInformada'>, valem: readonly T[]): UltimaVez<T> | null {
  const feito = ultimoFeito(valem);
  if (feito && (!s.ultimaInformada || feito.dia >= s.ultimaInformada)) return { dia: feito.dia, registro: feito };
  return s.ultimaInformada ? { dia: s.ultimaInformada, registro: null } : null;
}

export const SITUACOES_DO_SERVICO = ['atrasada', 'hora', 'dia', 'sem'] as const;
export type SituacaoDoServico = (typeof SITUACOES_DO_SERVICO)[number];

/** A empresa leva dias para marcar; a equipe da casa, não: a folga dela é a do ajuste da loja (1, 3 ou 7 dias). */
export const FOLGA_DA_EQUIPE = 3;
export const FOLGAS_DA_EQUIPE = [1, 3, 7] as const;
/** A folga de uma empresa quando ninguém escolheu outra. */
export const FOLGA_DA_EMPRESA = 15;
export const FOLGA_MAXIMA = 90;

/**
 * A folga que vale: a escolhida, e no máximo metade do intervalo. Sem este limite, o que uma empresa faz toda semana, com os 10 dias de folga
 * dela, estaria com a hora chegada logo depois de feito, e assim para sempre.
 */
export const folgaQueVale = (escolhida: number, intervalo: number): number => Math.min(escolhida, Math.max(0, Math.floor(intervalo / 2)));

export interface EstadoDoServico<T extends Registro = Registro> {
  situacao: SituacaoDoServico;
  proxima: string | null;
  /** Só quando não há data. */
  motivo: MotivoSemData | null;
  ultima: UltimaVez<T> | null;
  /** Dias até a data (negativo = passou). */
  faltam: number | null;
  /** Com quantos dias de folga chega a hora (`folgaQueVale`); sem data, a escolhida. */
  folga: number;
}

/** A próxima data e a situação do serviço, no dia de hoje da loja. */
export function estadoDoServico<T extends Registro>(s: ServicoDaAgenda, registros: readonly T[], hoje: string): EstadoDoServico<T> {
  const valem = registrosQueValem(registros);
  const ultima = ultimaVez(s, valem);
  const semData = (motivo: MotivoSemData): EstadoDoServico<T> => ({ situacao: 'sem', proxima: null, motivo, ultima, faltam: null, folga: s.folga });
  let proxima: string;
  let intervalo: number;
  if (s.recipiente) {
    const e = encheEm(s.recipiente, ultima ? { dia: ultima.dia, em: ultima.registro?.em ?? 0 } : null);
    if ('motivo' in e) return semData(e.motivo);
    proxima = e.dia;
    // De vazio a cheio, e não do que já tem: com o recipiente quase cheio, a hora de chamar a coleta é agora.
    intervalo = piso(s.recipiente.cabe! / s.recipiente.porDia!);
  } else {
    if (!s.prazo) return semData('sem_prazo');
    if (!ultima) return semData('sem_ultima');
    proxima = somarPrazo(ultima.dia, s.prazo);
    intervalo = diasEntre(ultima.dia, proxima);
  }
  const folga = folgaQueVale(s.folga, intervalo);
  const situacao = proxima < hoje ? 'atrasada' : hoje >= somarDias(proxima, -folga) ? 'hora' : 'dia';
  return { situacao, proxima, motivo: null, ultima, faltam: diasEntre(hoje, proxima), folga };
}

/** Pela data que vem primeiro; sem data por último. */
export function naOrdemDaAgenda<T extends { proxima: string | null; nome: string; id: string }>(lista: readonly T[]): T[] {
  return [...lista].sort(
    (a, b) =>
      (a.proxima ?? '9999-12-31').localeCompare(b.proxima ?? '9999-12-31') || a.nome.localeCompare(b.nome, 'pt-BR') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

// ───────────────────────────────────────────── o prazo que não está dando (MT-4) ─────────────────────────────────────────────

/** Com duas vezes, o prazo é que está errado. */
export const VEZES_ANTES_DA_HORA = 2;

export interface PrazoQueNaoDa {
  /** Quantos dias o serviço aguentou, nas duas últimas vezes em que deu problema antes da hora. */
  dias: number[];
  /** O prazo proposto, em dias; nulo quando não há um menor que o de agora. */
  novo: Prazo | null;
}

/** 80% do menor intervalo, na dezena mais perto, sempre abaixo dele: 74 → 60. Intervalo pequeno demais para dezena fica no 80% cheio. */
export function prazoMenor(menorIntervalo: number): number {
  const dezena = Math.round((menorIntervalo * 8) / 100) * 10;
  return dezena > 0 && dezena < menorIntervalo ? dezena : Math.max(1, Math.floor((menorIntervalo * 8) / 10));
}

/**
 * As vezes em que deu problema ANTES da hora, pelo prazo de agora: uma por limpeza (a primeira depois dela). Encurtou o prazo, as de antes
 * deixam de contar. A que veio com a limpeza já atrasada não diz nada do prazo.
 */
export function antesDaHora(valem: readonly Registro[], s: Pick<ServicoDaAgenda, 'prazo' | 'ultimaInformada'>): { falha: string; limpeza: string; dias: number }[] {
  const prazo = s.prazo;
  if (!prazo) return [];
  const feitos = [...new Set([...valem.filter((r) => r.tipo === 'feito').map((r) => r.dia), ...(s.ultimaInformada ? [s.ultimaInformada] : [])])].sort();
  const porLimpeza = new Map<string, string>();
  for (const falha of valem.filter((r) => r.tipo === 'falha').map((r) => r.dia).sort()) {
    const limpeza = feitos.filter((d) => d < falha).pop();
    if (limpeza && !porLimpeza.has(limpeza) && falha < somarPrazo(limpeza, prazo)) porLimpeza.set(limpeza, falha);
  }
  return [...porLimpeza].map(([limpeza, falha]) => ({ falha, limpeza, dias: diasEntre(limpeza, falha) }));
}

export function prazoQueNaoDa(valem: readonly Registro[], s: Pick<ServicoDaAgenda, 'prazo' | 'ultimaInformada'>): PrazoQueNaoDa | null {
  const vezes = antesDaHora(valem, s);
  if (!s.prazo || vezes.length < VEZES_ANTES_DA_HORA) return null;
  const dias = vezes.slice(-VEZES_ANTES_DA_HORA).map((v) => v.dias);
  const novo: Prazo = { n: prazoMenor(Math.min(...dias)), u: 'dia' };
  // Só se propõe o que encurta: comparado pelo calendário, a partir da mesma limpeza.
  const base = vezes[vezes.length - 1].limpeza;
  return { dias, novo: somarPrazo(base, novo) < somarPrazo(base, s.prazo) ? novo : null };
}

// ───────────────────────────────────────────── a soma do ar-condicionado (MT-12) ─────────────────────────────────────────────

/** Acima daqui, a portaria pede técnico responsável pelo plano (Portaria MS 3.523/1998, art. 6º). */
export const LIMITE_DO_AR_BTU = 60_000;

export interface SomaDoAr {
  total: number;
  /** `falta` = ainda não passa, mas há aparelho sem a potência: não dá para dizer que está abaixo. */
  situacao: 'passa' | 'no_limite' | 'abaixo' | 'falta';
  semPotencia: string[];
}

export function somaDoAr(aparelhos: readonly { nome: string; btu: number | null }[]): SomaDoAr | null {
  if (!aparelhos.length) return null;
  const total = aparelhos.reduce((s, a) => s + (a.btu ?? 0), 0);
  const semPotencia = aparelhos.filter((a) => a.btu === null).map((a) => a.nome);
  const situacao = total > LIMITE_DO_AR_BTU ? 'passa' : semPotencia.length ? 'falta' : total === LIMITE_DO_AR_BTU ? 'no_limite' : 'abaixo';
  return { total, situacao, semPotencia };
}
