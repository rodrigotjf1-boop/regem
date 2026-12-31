import { somarDias } from '../../common/data';
import { precoCobrado, type PratoDoQuadro } from '../lucro-do-prato/quadro-do-lucro';
import { diaCurto } from './campanhas.comum';
import type { DiaFraco } from './campanhas.contas';
import { falaDeBebida } from './o-que-a-lei-nao-deixa';
import type { Publico } from './proposta.leitura';
import { reais } from './teto.service';

// A PROPOSTA DA SEMANA, MONTADA (CV-2): do que se leu, sai a campanha com o motivo em números, o texto, quem combina, o dia e a hora. Só funções,
// sem banco e sem relógio. O texto sai de um modelo fixo com o preço que o cardápio cobra hoje: ele nunca promete um desconto que não está
// cadastrado, nem um "só hoje" que não é verdade. Quem quiser outro texto escreve, e a regra da lei confere de novo.

export type Motivo = 'dia_fraco' | 'sobra' | 'data' | 'escrita' | 'pedida';
/** Os que o Regem propõe sozinho: são eles que contam na cota da semana. */
export const DO_REGEM: readonly Motivo[] = ['dia_fraco', 'sobra', 'data'];

export type PorqueDaSobra = { item: string; unidade: string; tem: number; usaPorDia: number; vence: string; sobra: number };
export type PorqueDaData = { nome: string; dia: string; variacao: number | null; vezes: number };
/** Os números do "por que agora", e se a hora saiu do costume das pessoas. */
export type Porque = { fraco?: DiaFraco; sobra?: PorqueDaSobra; data?: PorqueDaData; horaDeCostume?: boolean };

/** A conta de um pedido da oferta pelo cardápio digital, em centavos. Sem o custo do prato, só o preço se sabe. */
export type ContaDoPedido = { preco: number; cheio: number; ingredientes: number | null; embalagem: number | null; impostoETaxa: number | null; sobra: number | null };

/** `variacaoId`: o preço da mensagem é o deste tamanho, e não o do produto. */
export type PratoDaOferta = { produtoId: string; variacaoId: string | null; nome: string; conta: ContaDoPedido };

export const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const;
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const semanaDe = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();
/** O preço como se escreve numa mensagem: com o espaço comum. */
const preco = (centavos: number): string => reais(centavos).replace(/\s/g, ' ');

// ─── o prato ─────────────────────────────────────────────────────────────

/** A conta do prato no cardápio digital, que é onde a mensagem leva. Nula quando ele não está lá. `comCusto`: a peça do lucro está ligada. */
export function contaDoPedido(p: PratoDoQuadro, comCusto: boolean): ContaDoPedido | null {
  const la = p.onde.find((o) => o.lugar === 'cardapio');
  if (!la || !p.linha.noCardapio) return null;
  const cheio = precoCobrado('cardapio', p.campos, null) ?? la.preco;
  const c = comCusto ? p.lugares.find((l) => l.lugar === 'cardapio')?.conta : undefined;
  return {
    preco: la.preco, cheio: Math.max(cheio, la.preco), ingredientes: c?.custo ?? null, embalagem: c?.entrega ?? null, impostoETaxa: c ? c.taxa + c.imposto : null, sobra: c?.sobra ?? null,
  };
}

/**
 * O prato da mensagem: entre os que servem, o que mais deixa dinheiro no mês (o que sobra dele vezes o que vendeu); sem o custo, o mais vendido.
 * O que tem bebida não entra numa proposta do Regem, nem o que hoje deixa prejuízo.
 */
export function escolherPrato(
  pratos: readonly PratoDoQuadro[], o: { comCusto: boolean; lojaId: string | null; fora: ReadonlySet<string>; so?: ReadonlySet<string> },
): PratoDaOferta | null {
  const servem = pratos.flatMap((p) => {
    const l = p.linha;
    if (!l.ativo || o.fora.has(l.produtoId) || (o.so && !o.so.has(l.produtoId)) || falaDeBebida(l.nome)) return [];
    if (l.lojaId && l.lojaId !== o.lojaId) return [];
    const conta = contaDoPedido(p, o.comCusto);
    if (!conta || !(p.vendeu > 0) || (conta.sobra !== null && conta.sobra <= 0)) return [];
    return [{ p, conta, peso: p.vendeu * (conta.sobra ?? 1), sabe: conta.sobra !== null }];
  });
  // Quem não tem o custo não se compara com quem tem: só entra quando ninguém tem.
  const comparados = servem.some((s) => s.sabe) ? servem.filter((s) => s.sabe) : servem;
  const [melhor] = comparados.sort((a, b) => b.peso - a.peso || (a.p.id < b.p.id ? -1 : 1));
  return melhor ? { produtoId: melhor.p.linha.produtoId, variacaoId: melhor.p.linha.variacaoId ?? null, nome: melhor.p.linha.nome, conta: melhor.conta } : null;
}

// ─── o dia e a hora ──────────────────────────────────────────────────────

/** Mensagem de loja não sai de madrugada nem tarde da noite. */
const CEDO = 10 * 60;
const TARDE = 20 * 60;
export const HORA_COMUM = '17:30';
/** Uma hora antes do costume destas pessoas, de meia em meia hora. Sem costume que se conheça, no fim da tarde. */
export function horaDeSair(minutoDeCostume: number | null): string {
  if (minutoDeCostume === null) return HORA_COMUM;
  const m = Math.min(TARDE, Math.max(CEDO, Math.floor((minutoDeCostume - 60) / 30) * 30));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** O próximo dia que serve, de amanhã em diante. Nulo quando nenhum serve até `ate`. */
export function proximoDia(hoje: string, ate: string, serve: (dia: string) => boolean): string | null {
  for (let d = somarDias(hoje, 1); d <= ate; d = somarDias(d, 1)) if (serve(d)) return d;
  return null;
}

// ─── a sobra ─────────────────────────────────────────────────────────────

/** Sobra que não paga uma campanha: menos de dois dias de uso, ou menos de um décimo do que a loja tem. */
export const valeDivulgar = (s: Pick<PorqueDaSobra, 'tem' | 'usaPorDia' | 'sobra'>): boolean => s.sobra > 0 && s.sobra >= 2 * s.usaPorDia && s.sobra * 10 >= s.tem;
/** O dia da campanha da sobra: daqui a três dias, ou antes, para o que se vender ainda sair do lote. */
export const diaDaSobra = (hoje: string, vence: string): string => {
  const tresDias = somarDias(hoje, 3);
  const antes = somarDias(vence, -1);
  return tresDias < antes ? tresDias : antes;
};

// ─── a data ──────────────────────────────────────────────────────────────

/** Até quantos dias antes uma data vira proposta. */
export const DIAS_ANTES_DA_DATA = 28;
/** Quanto a data precisa ter vendido a mais para virar proposta. */
export const ALTA_DA_DATA = 0.1;
/** Quando a mensagem da data sai: a comemorativa, seis dias antes, de manhã (dá tempo de combinar); o feriado, na véspera, no fim da tarde. */
export function quandoDaData(hoje: string, d: { dia: string; tipo: string }): { dia: string; hora: string } | null {
  const amanha = somarDias(hoje, 1);
  if (d.tipo === 'comemorativa' && somarDias(d.dia, -6) >= amanha) return { dia: somarDias(d.dia, -6), hora: '11:00' };
  const vespera = somarDias(d.dia, -1);
  return vespera >= amanha ? { dia: vespera, hora: d.tipo === 'comemorativa' ? '11:00' : '18:00' } : null;
}

// ─── a proposta ──────────────────────────────────────────────────────────

export type Rascunho = {
  motivo: Motivo;
  chave: string;
  unidadeId: string | null;
  nome: string;
  mensagem: string;
  dia: string;
  hora: string;
  produtoId: string;
  variacaoId: string | null;
  publico: Publico;
  porque: Porque;
  conta: ContaDoPedido;
};

const oferta = (p: PratoDaOferta): string => `${p.nome} por ${preco(p.conta.preco)}`;
const oPrato = (p: PratoDaOferta): Pick<Rascunho, 'produtoId' | 'variacaoId' | 'conta'> => ({ produtoId: p.produtoId, variacaoId: p.variacaoId, conta: p.conta });

export function propostaDoDiaFraco(o: { unidadeId: string; fraco: DiaFraco; prato: PratoDaOferta; dia: string; hora: string; horaDeCostume: boolean; publico: Publico }): Rascunho {
  const semana = DIAS_DA_SEMANA[o.fraco.diaDaSemana];
  return {
    motivo: 'dia_fraco', chave: `dia_fraco:${o.unidadeId}:${o.fraco.diaDaSemana}`, unidadeId: o.unidadeId, nome: `A ${semana} fraca`,
    mensagem: `${maiuscula(semana)} tem ${oferta(o.prato)}. É só pedir no nosso cardápio.`, dia: o.dia, hora: o.hora, ...oPrato(o.prato),
    publico: o.publico, porque: { fraco: o.fraco, horaDeCostume: o.horaDeCostume },
  };
}

export function propostaDaSobra(o: { unidadeId: string; itemId: string; sobra: PorqueDaSobra; prato: PratoDaOferta; dia: string; hora: string; horaDeCostume: boolean; publico: Publico }): Rascunho {
  return {
    motivo: 'sobra', chave: `sobra:${o.unidadeId}:${o.itemId}`, unidadeId: o.unidadeId, nome: `${o.sobra.item}: vai sobrar`,
    mensagem: `Hoje tem ${oferta(o.prato)}. É só pedir no nosso cardápio.`, dia: o.dia, hora: o.hora, ...oPrato(o.prato),
    publico: o.publico, porque: { sobra: o.sobra, horaDeCostume: o.horaDeCostume },
  };
}

export function propostaDaData(o: { unidadeId: string | null; chaveDaData: string; tipo: string; data: PorqueDaData; prato: PratoDaOferta; dia: string; hora: string; publico: Publico }): Rascunho {
  const vespera = somarDias(o.dia, 1) === o.data.dia;
  const abre = vespera && o.tipo !== 'comemorativa' ? 'Amanhã é feriado.' : `${o.data.nome} é ${DIAS_DA_SEMANA[semanaDe(o.data.dia)]}, ${diaCurto(o.data.dia)}.`;
  return {
    motivo: 'data', chave: `data:${o.unidadeId ?? 'todas'}:${o.chaveDaData}`, unidadeId: o.unidadeId, nome: o.data.nome,
    mensagem: `${abre} Tem ${oferta(o.prato)}, é só pedir no nosso cardápio.`, dia: o.dia, hora: o.hora, ...oPrato(o.prato),
    publico: o.publico, porque: { data: o.data },
  };
}

// ─── o texto que uma pessoa escreve ──────────────────────────────────────

/** O modelo da Meta recebe a mensagem numa linha só, e o texto dele inteiro tem limite. */
export const LETRAS_DA_MENSAGEM = 300;
export const numaLinha = (texto: string): string => texto.normalize('NFC').replace(/\s+/g, ' ').trim();
/** O nome de quem não ganhou nome: o começo do texto. */
export function nomeDoTexto(texto: string): string {
  const [frase] = numaLinha(texto).split(/(?<=[.!?])\s/);
  return frase.length > 48 ? `${frase.slice(0, 47).trimEnd()}…` : frase.replace(/[.]$/, '');
}
