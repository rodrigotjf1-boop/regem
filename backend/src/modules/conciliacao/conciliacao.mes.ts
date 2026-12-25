import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { recusa } from './conciliacao.comum';
import { calcularMes, linhasDe, type Executor, type MesCalculado } from './conciliacao.fontes';
import { montar, type Dados, type Lancamento, type Loja } from './conciliacao.montagem';
import {
  avaliar,
  cienteDoPrazo,
  debitoDe,
  ehMes,
  mesDe,
  mesSeguinte,
  oQueAceitar,
  oQueMudaria,
  oQueReconhecer,
  pedeAPessoa,
  primeiroDiaDoMes,
  semExtrato,
  ultimoDiaDoMes,
  type AjusteDePe,
  type Canal,
  type Linha,
  type Mudanca,
  type ParteDoMes,
  type TipoDoAjuste,
  type Trecho,
} from './conciliacao.regras';
import type { LinhaDeTaxa } from './conciliacao.taxas';
import { comMaiuscula, diaEscrito, dm, mesEscrito, periodo, quantos, reais } from './conciliacao.textos';

// O MÊS COMO A PESSOA O VÊ: o aberto é a conta de agora; o fechado é a cópia guardada, com o que mudaria à parte. E o que se pode fazer
// com cada linha. A leitura e a decisão passam por aqui: a tela não oferece o que a gravação recusaria.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface FechamentoDoMes {
  id: string;
  recebiveis: number;
  deviaCentavos: number;
  caiuCentavos: number;
  partes: Partial<Record<ParteDoMes, number>>;
  /** Quantas diferenças a pessoa aceitou nele. */
  ajustes: number;
  taxas: LinhaDeTaxa[];
  extratoAte: string | null;
  em: string;
  porId: string | null;
  por: string | null;
  /** O resumo à contabilidade; nulo = ele não vai, ou foi desligado antes de sair. */
  resumo: { para: string; em: string | null; tentativas: number } | null;
}

export interface MesLido {
  mes: string;
  calc: MesCalculado;
  /** Nulo = em aberto. */
  fechamento: FechamentoDoMes | null;
  /** As linhas de todas as lojas: as de agora ou, no mês fechado, a cópia. */
  linhas: Linha[];
  /** No mês fechado, o que a conta de agora daria de diferente. Só pergunta: nada muda sem reabrir. */
  mudaria: Mudanca[];
}

export async function abrirMes(ex: Executor, tenantId: string, mes: string, hoje: string): Promise<MesLido> {
  const calc = await calcularMes(ex, tenantId, mes, hoje);
  if (!calc.fechados.has(mes)) return { mes, calc, fechamento: null, linhas: calc.linhas, mudaria: [] };
  const f = linhasDe(
    await ex.execute(sql`
      select id::text as id, recebiveis, devia_centavos, caiu_centavos, partes, ajustes, taxas, extrato_ate::text as extrato_ate,
             fechado_em, fechado_por::text as fechado_por, fechado_por_nome, resumo_para, resumo_em, resumo_tentativas,
             exists (select 1 from conciliacao_config where tenant_id = ${tenantId} and resumo_contadora) as resumo_ligado
        from conciliacao_fechamento
       where tenant_id = ${tenantId} and mes = ${primeiroDiaDoMes(mes)}::date and reaberto_em is null`),
  )[0];
  const itens = linhasDe(await ex.execute(sql`select linha from conciliacao_fechamento_item where tenant_id = ${tenantId} and fechamento_id = ${f.id}::uuid order by chave`));
  // O número é o da cópia; o que a pessoa anotou depois (perguntou, contestou) é o de agora.
  const copia = itens.map((i): Linha => ({ ...i.linha, recebivel: { ...i.linha.recebivel, marcas: calc.dados.marcas.get(i.linha.recebivel.chave) ?? [] } }));
  return {
    mes,
    calc,
    fechamento: {
      id: f.id,
      recebiveis: Number(f.recebiveis),
      deviaCentavos: Number(f.devia_centavos),
      caiuCentavos: Number(f.caiu_centavos),
      partes: f.partes ?? {},
      ajustes: Number(f.ajustes),
      taxas: Array.isArray(f.taxas) ? f.taxas : [],
      extratoAte: f.extrato_ate ?? null,
      em: new Date(f.fechado_em).toISOString(),
      porId: f.fechado_por ?? null,
      por: f.fechado_por_nome ?? null,
      resumo: f.resumo_para && (f.resumo_em || f.resumo_ligado) ? { para: f.resumo_para, em: f.resumo_em ? new Date(f.resumo_em).toISOString() : null, tentativas: Number(f.resumo_tentativas) } : null,
    },
    linhas: copia,
    mudaria: oQueMudaria(
      copia.map((l) => ({ chave: l.recebivel.chave, situacao: l.situacao, deviaCentavos: l.deviaCentavos, caiuCentavos: l.caiuCentavos })),
      calc.linhas,
    ),
  };
}

/** Muda quando muda qualquer linha de qualquer loja: "Fechar o mês" leva a que a pessoa viu (V141). */
export function versaoDoMes(linhas: readonly Linha[]): string {
  const visto = linhas.map((l) => `${l.recebivel.chave}|${l.versao}`).sort();
  return createHash('sha256').update(visto.join('\n')).digest('hex').slice(0, 16);
}

/** "Dezembro de 2026". */
export const nomeDoMes = (mes: string): string => `${comMaiuscula(mesEscrito(mes))} de ${mes.slice(0, 4)}`;

/** O mês pedido, ou o de hoje. O que ainda não começou não tem o que conferir. */
export function mesPedido(mes: string | undefined, hoje: string): string {
  const m = mes ?? mesDe(hoje);
  if (!ehMes(m)) throw recusa('mes: um mês no formato AAAA-MM.', 'MES_INVALIDO');
  if (m > mesDe(hoje)) throw recusa(`mes: ${nomeDoMes(m)} ainda não começou.`, 'MES_FUTURO');
  return m;
}

// ── fechar o mês ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MotivoDeNaoFechar {
  codigo: 'MES_NAO_ACABOU' | 'FALTA_EXTRATO' | 'FALTA_DECIDIR';
  texto: string;
}

/** Os recebíveis que só o extrato prova. As sangrias podem ter ido a outro lugar que não o banco, e o "sem venda" já é do extrato. */
const ESPERA_O_BANCO: readonly Canal[] = ['ifood', '99', 'maq', 'pix', 'vale', 'anota'];

export const semOExtratoDoMes = (mes: string, linhas: readonly Linha[], lojas: readonly Loja[], trechos: ReadonlyMap<string, readonly Trecho[]>): { loja: Loja; dias: Trecho[] }[] => {
  const comRecebivel = new Set(linhas.filter((l) => ESPERA_O_BANCO.includes(l.recebivel.canal)).map((l) => l.recebivel.unidadeId));
  return lojas
    .filter((l) => comRecebivel.has(l.id) || (l.ativa && trechos.has(l.id)))
    .map((loja) => ({ loja, dias: semExtrato(trechos.get(loja.id) ?? [], primeiroDiaDoMes(mes), ultimoDiaDoMes(mes)) }))
    .filter((x) => x.dias.length > 0);
};

const juntarFrases = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
export const diasQueFaltam = (dias: readonly Trecho[]): string => juntarFrases(dias.map((d) => (d.de === d.ate ? dm(d.de) : `${periodo(d.de, d.ate)}`)));

/**
 * O que impede fechar (CN-12): o mês não acabou, falta extrato, ou há recebível que ainda pede a pessoa. "A caminho" e "Falta o dado"
 * não impedem: um passa para o mês seguinte, o outro fica dito no fechamento. Vazio = pode fechar.
 */
export function oQueFaltaParaFechar(mes: string, hoje: string, linhas: readonly Linha[], lojas: readonly Loja[], trechos: ReadonlyMap<string, readonly Trecho[]>): MotivoDeNaoFechar[] {
  const out: MotivoDeNaoFechar[] = [];
  if (ultimoDiaDoMes(mes) >= hoje) out.push({ codigo: 'MES_NAO_ACABOU', texto: `${comMaiuscula(mesEscrito(mes))} ainda não acabou: dá para fechar a partir de ${dm(primeiroDiaDoMes(mesSeguinte(mes)))}.` });
  for (const { loja, dias } of semOExtratoDoMes(mes, linhas, lojas, trechos)) out.push({ codigo: 'FALTA_EXTRATO', texto: `Falta o extrato de ${diasQueFaltam(dias)} da ${loja.nome}.` });
  const pedem = linhas.filter(pedeAPessoa).length;
  if (pedem) out.push({ codigo: 'FALTA_DECIDIR', texto: `${quantos(pedem, 'recebível pede', 'recebíveis pedem')} você antes.` });
  return out;
}

/** Quem fez, no meio da frase: "por você", "por Paula" ou, sem o nome, "pelo presidente". */
const porQuem = (q: { porId: string | null; por: string | null }, leitor: string): string => (q.porId && q.porId === leitor ? 'por você' : q.por ? `por ${q.por}` : 'pelo presidente');

/** A frase do mês fechado, como no protótipo. `dia` é o dia do fechamento na operação. */
export function fraseDoFechado(f: Pick<FechamentoDoMes, 'recebiveis' | 'deviaCentavos' | 'caiuCentavos' | 'ajustes' | 'porId' | 'por'>, dia: string, leitor: string): string {
  const dif = f.caiuCentavos - f.deviaCentavos;
  const conta = `${quantos(f.recebiveis, 'recebível', 'recebíveis')}, ${reais(f.deviaCentavos)} deviam cair e ${reais(f.caiuCentavos)} caíram.`;
  const aceitos = f.ajustes ? quantos(f.ajustes, 'ajuste aceito', 'ajustes aceitos') : null;
  const fim = !dif ? `Bateu${aceitos ? `, com ${aceitos}` : ''}.` : aceitos ? `A diferença de ${reais(dif)} tem ${aceitos}.` : `A diferença é de ${reais(dif)}, com a explicação de cada parte.`;
  return `Fechado ${porQuem(f, leitor)}, ${diaEscrito(dia)}, com o PIN: ${conta} ${fim}`;
}

/** A frase de cada vez que o mês foi reaberto. */
export const fraseDaReabertura = (r: { porId: string | null; por: string | null; motivo: string }, dia: string, leitor: string): string =>
  `Reaberto ${porQuem(r, leitor)}, ${diaEscrito(dia)}, com o PIN: "${r.motivo}".`;

// ── o que dá para fazer com cada linha ──────────────────────────────────────────────────────────────────────────────────────────

export interface AcoesDaLinha {
  /** Aceitar a diferença, com o motivo e o PIN: o tipo e o valor exatos que seriam aceitos agora. */
  aceitar: { tipo: TipoDoAjuste; centavos: number } | null;
  /** Reconhecer o contrato do repasse retido, com o PIN. */
  reconhecer: { centavos: number } | null;
  /** Anotar "não reconheço". */
  naoReconheco: boolean;
  /** Casar à mão com um crédito do extrato, com o PIN. */
  casar: boolean;
  /** O lançamento de "Isso é o quê?" (Banco e repasses). */
  issoEOQue: string | null;
  cienteDoPrazo: boolean;
  contestei: boolean;
  perguntei: boolean;
  /** Abre "Taxas do mês" nesta forma. */
  verATaxa: boolean;
}

/**
 * As linhas em que o casar à mão encontra o dono: uma semana da 99, um repasse ou lote informado, uma quinzena do vale, as sangrias de
 * uma semana e o Pix devolvido. A linha que junta vários lotes não tem um dono só.
 */
const TEM_UM_DONO = /^(?:(?:99|inf):[0-9a-f]{8}-[0-9a-f-]{27}|vale:[^:]+:(?:vr|va):\d{4}-\d{2}-\d{2}|dep:.+|golpe:.+)$/;

export function podeCasar(l: Linha): boolean {
  const r = l.recebivel;
  if (!TEM_UM_DONO.test(r.chave)) return false;
  const golpe = r.chave.startsWith('golpe:');
  switch (l.situacao) {
    case 'naocaiu':
    case 'caminho':
      return true;
    case 'faltadado':
      // O vale com o combinado, cujo crédito não apareceu pelo valor exato: o que a operadora pagou pode ser outro valor.
      return r.canal === 'vale' && !!r.previsto && !r.caiu.length;
    case 'golpe':
      return golpe;
    case 'aceito':
      return golpe || r.debitos.some((d) => d.naoCaiu);
    default:
      return false;
  }
}

/** O recebível tem o Pix devolvido que a pessoa aceitou como perda: contestar continua valendo. */
const aceitouOGolpe = (l: Linha): boolean => l.situacao === 'aceito' && l.recebivel.chave.startsWith('golpe:');

/** `temPergunta` = existe o texto pronto para perguntar a quem paga. No mês fechado, só o acompanhamento (perguntei, contestei). */
export function acoesDe(l: Linha, x: { mesAberto: boolean; temPergunta: boolean }): AcoesDaLinha {
  const r = l.recebivel;
  const marcou = (tipo: string) => r.marcas.some((m) => m.tipo === tipo);
  const ab = x.mesAberto;
  const rec = oQueReconhecer(l);
  return {
    aceitar: ab ? oQueAceitar(l) : null,
    reconhecer: ab && rec ? { centavos: rec.centavos } : null,
    naoReconheco: ab && l.situacao === 'retido' && !marcou('nao_reconheco'),
    casar: ab && podeCasar(l),
    issoEOQue: ab && l.situacao === 'semvenda' ? (r.caiu[0]?.lancamentoId ?? null) : null,
    cienteDoPrazo: ab && l.situacao === 'acima' && !debitoDe(r, 'taxa') && !cienteDoPrazo(r),
    contestei: (l.situacao === 'golpe' || aceitouOGolpe(l)) && !marcou('contestei'),
    perguntei: x.temPergunta && !marcou('perguntei'),
    verATaxa: l.situacao === 'acima',
  };
}

// ── casar à mão ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Um crédito muito antes do previsto não é daquele repasse. Depois não tem limite: o dinheiro atrasado é o que mais se casa à mão. */
export const DIAS_ANTES_DO_PREVISTO = 10;

/** Quanto se espera ver no extrato: o que o canal informou; no golpe, o que pode voltar; sem o dado, a venda. */
export const esperadoNoExtrato = (l: Linha): number => (l.recebivel.chave.startsWith('golpe:') ? debitoDe(l.recebivel, 'golpe') || debitoDe(l.recebivel, 'aceito') : (l.informadoCentavos ?? l.recebivel.vendCentavos));

/** Os créditos que já são de algum recebível. O que só aparece na linha em que falta o dado (`extrato`) ainda pode ser casado. */
export function creditosUsados(calc: Pick<MesCalculado, 'brutos' | 'dados'>): Set<string> {
  const usados = new Set(calc.dados.usadosEmOutroMes);
  for (const r of calc.brutos.values()) for (const c of r.caiu) if (c.lancamentoId && c.como !== 'extrato') usados.add(c.lancamentoId);
  return usados;
}

/** Por que este crédito não serve a esta linha; nulo = serve. A lista de candidatos e a gravação perguntam aqui. */
export function porQueNaoServe(c: Lancamento, l: Linha, usados: ReadonlySet<string>): { codigo: string; texto: string } | null {
  const r = l.recebivel;
  if (c.centavos <= 0) return { codigo: 'SO_CREDITO', texto: 'Só um crédito pode ser casado: esta linha saiu da conta.' };
  if (r.unidadeId && c.unidadeId !== r.unidadeId) return { codigo: 'OUTRA_LOJA', texto: 'Este crédito é da conta de outra loja.' };
  if (c.situacao === 'nao_e_da_loja') return { codigo: 'CREDITO_NAO_E_DA_LOJA', texto: 'Este crédito está marcado como "não é da loja". Mude antes, em Banco e repasses.' };
  if (c.situacao === 'casado' || usados.has(c.id)) return { codigo: 'CREDITO_JA_USADO', texto: 'Este crédito já é de outro recebível.' };
  if (r.previsto && c.dia < somarDias(r.previsto, r.chave.startsWith('golpe:') ? 0 : -DIAS_ANTES_DO_PREVISTO))
    return { codigo: 'CREDITO_LONGE', texto: `Este crédito é de ${dm(c.dia)}, muito antes do previsto (${dm(r.previsto)}).` };
  return null;
}

/** Quantos meses depois do da linha se procura o crédito que atrasou. */
export const MESES_DE_ATRASO = 2;

/** O mês da linha e os seguintes, até hoje: o dinheiro atrasado costuma cair no mês de depois. */
export function mesesDoCredito(mes: string, hoje: string): string[] {
  const out = [mes];
  for (let m = mesSeguinte(mes); m <= mesDe(hoje) && out.length <= MESES_DE_ATRASO; m = mesSeguinte(m)) out.push(m);
  return out;
}

/**
 * Os créditos que a pessoa pode casar com a linha, os de valor mais perto primeiro. `contas` são as de cada mês de `mesesDoCredito`: o que
 * já tem dono em qualquer um deles fica de fora, e o de um mês fechado também — a gravação os recusaria.
 */
export function candidatosACasar(contas: readonly Pick<MesCalculado, 'brutos' | 'dados' | 'fechados'>[], l: Linha, limite: number): Lancamento[] {
  const usados = new Set(contas.flatMap((c) => [...creditosUsados(c)]));
  const fechado = (c: Lancamento) => contas.some((x) => x.fechados.has(mesDe(c.dia)));
  const longe = (c: Lancamento) => Math.abs(c.centavos - esperadoNoExtrato(l));
  return [...new Map(contas.flatMap((x) => x.dados.lancamentos).map((c) => [c.id, c])).values()]
    .filter((c) => !fechado(c) && !porQueNaoServe(c, l, usados))
    .sort((a, b) => longe(a) - longe(b) || (a.dia !== b.dia ? (a.dia < b.dia ? -1 : 1) : a.id < b.id ? -1 : 1))
    .slice(0, limite);
}

/** A linha como ficaria com o crédito casado e sem os ajustes `sem`: a mesma montagem da leitura, sem gravar nada. */
export function comOCredito(dados: Dados, chave: string, c: Lancamento, sem: readonly string[]): Linha | null {
  const ajustes = (dados.ajustes.get(chave) ?? []).filter((a) => !sem.includes(a.id));
  return refazer({ ...dados, lancamentos: [...dados.lancamentos.filter((x) => x.id !== c.id), c], casamentos: [...dados.casamentos, { chave, lancamentoId: c.id }], ajustes: new Map(dados.ajustes).set(chave, ajustes) }, chave);
}

/** Os ajustes que deixam de valer quando o crédito aparece: diziam que ele não vinha, ou falavam da diferença sem ele. */
const SAI_AO_CASAR: readonly TipoDoAjuste[] = ['nao_caiu', 'golpe', 'diferenca'];

/**
 * O que casar este crédito faria: os ajustes que saem, e a diferença que vira outro, com o motivo de quem casou (positiva: caiu a menos).
 * Nulo: a linha não o recebe. A gaveta mostra a diferença pela mesma conta que a gravação faz (V74).
 */
export function aoCasar(calc: Pick<MesCalculado, 'dados' | 'brutos'>, chave: string, c: Lancamento): { sai: AjusteDePe[]; sobra: number } | null {
  const sai = (calc.dados.ajustes.get(chave) ?? []).filter((a) => SAI_AO_CASAR.includes(a.tipo));
  const depois = comOCredito(calc.dados, chave, c, sai.map((a) => a.id));
  if (!depois?.recebivel.caiu.some((x) => x.lancamentoId === c.id)) return null;
  // O que o canal já não explicava continua a explicar: aqui conta só o que o crédito trouxe de diferente.
  return { sai, sobra: debitoDe(depois.recebivel, 'falta') - debitoDe(calc.brutos.get(chave)!, 'falta') };
}

/** A linha como ficaria sem o casamento e sem os ajustes `sem`. O crédito desfeito volta a ser livre. */
export function semOCredito(dados: Dados, chave: string, lancamentoId: string, sem: readonly string[]): Linha | null {
  const ajustes = (dados.ajustes.get(chave) ?? []).filter((a) => !sem.includes(a.id));
  return refazer(
    {
      ...dados,
      lancamentos: dados.lancamentos.map((x) => (x.id === lancamentoId ? { ...x, situacao: 'a_conferir' } : x)),
      semanas99: dados.semanas99.map((s) => (s.lancamentoId === lancamentoId ? { ...s, lancamentoId: null } : s)),
      casamentos: dados.casamentos.filter((k) => k.lancamentoId !== lancamentoId),
      ajustes: new Map(dados.ajustes).set(chave, ajustes),
    },
    chave,
  );
}

function refazer(dados: Dados, chave: string): Linha | null {
  const r = montar(dados).recebiveis.find((x) => x.chave === chave);
  return r ? avaliar(r, dados.ajustes.get(chave) ?? [], dados.ctx) : null;
}
