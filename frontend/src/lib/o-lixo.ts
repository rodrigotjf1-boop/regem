// O QUE VAI PARA O LIXO, E O QUE AINDA DÁ PARA SALVAR (protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo", QP-8 a QP-12; mig 673): o que
// as portas `/lixo`, `/sobra-do-dia` e `/doacoes` devolvem, e as frases de Estoque › Desperdício. A conta, a situação de cada linha e o que eu acho
// vêm prontos do servidor (V74): aqui só se lê e se diz. Nenhuma resposta diz quem anotou, e os reais só vêm para quem vê os valores. O
// `npm run check:o-lixo` compara os dois lados.
import { comMaiuscula, diaBr, emReais, nomeDoMes, quantos, type Nomeada } from './conciliacao';
import { comALoja, diaComSemana, nomeDoDia, quantidade, quantoVai, type Barra, type Tom } from './quanto-preparar';

/** As chaves de `/modulos/meus`: a análise, só na nuvem e do presidente e do gerente; a pergunta e a doação, também no computador da loja. */
export const CHAVE_DO_LIXO = 'o_lixo';
export const CHAVE_DA_SOBRA = 'sobra_do_dia';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export const SITUACOES_DO_LIXO = ['repete', 'testa', 'solto'] as const;
export type SituacaoDoLixo = (typeof SITUACOES_DO_LIXO)[number];
export type Trecho = { de: string; ate: string };
/** `fechado`: no dia 1º ainda não há mês, e vale o que fechou. */
export type Periodo = Trecho & { antes: Trecho; fechado: boolean };
export type PorMotivo = { motivo: string; vezes: number; centavos: number | null };
/** Nulos: a anotação sem loja e a que foi feita sem escolher o produto. */
export type LinhaDoLixo = {
  loja: string | null;
  item: string | null;
  nome: string;
  unidade: string;
  quanto: number | null;
  vezes: number;
  motivo: string;
  centavos: number | null;
  situacao: SituacaoDoLixo;
  repete: string | null;
  sabeAte: string | null;
};
export type Mudanca = {
  id: string;
  versao: number;
  loja: string;
  item: string;
  nome: string;
  unidade: string;
  menos: number | null;
  diaSemana: number | null;
  desde: string;
  ate: string | null;
  ficou: boolean;
  terminou: boolean;
  datas: number;
  antes: { dia: string; quanto: number }[];
  depois: { dia: string; quanto: number; semRegistro: boolean; faltou: boolean }[];
  somaAntes: number;
  somaDepois: number;
  centavos: number | null;
  faltou: number;
  semRegistro: number;
};
export type LixoNaTela = {
  valores: boolean;
  lojas: Nomeada[];
  periodo: Periodo;
  hoje: string;
  total: { vezes: number; centavos: number | null; semValor: number; motivos: PorMotivo[] };
  antes: { vezes: number; centavos: number | null };
  semRegistro: { loja: string; dias: number; dito: string }[];
  linhas: LinhaDoLixo[];
  emTeste: Mudanca[];
  ficaram: Mudanca[];
};
export type Proposta = { menos: number; fazia: number | null; diaSemana: number; datas: string[]; dita: string; evitaCentavos: number | null };
export type ItemDoLixo = {
  loja: string;
  item: string;
  nome: string;
  unidade: string;
  motivo: string;
  situacao: SituacaoDoLixo;
  topo: string;
  acho: string[];
  valores: boolean;
  dias: { dia: string; quanto: number | null; motivo: string; centavos: number | null }[];
  semanas: { dia: string; quanto: number | null }[];
  proposta: Proposta | null;
  mudanca: Mudanca | null;
  sabe: { ate: string; texto: string | null } | null;
  podeMudarPedido: boolean;
  podeDizerOMotivo: boolean;
};

export type LoteVencendo = {
  id: string;
  item: string;
  validade: string;
  resta: number;
  faltam: number;
  /** Nulo: não se sabe em que ritmo sai. */
  sobra: number | null;
  loja: string;
  nome: string;
  unidade: string;
  codigo: string | null;
  centavos: number | null;
  preparado: boolean;
  primeiro: boolean;
  naoPreparar: boolean;
};
export type OQueVence = { dias: number; doar: boolean; valores: boolean; lojas: Nomeada[]; falharam: Nomeada[]; lotes: LoteVencendo[] };
export type PratosDoItem = { nome: string; unidade: string; pratos: { produto: string; variacao: string | null; nome: string; quanto: number }[] };

export const FINS_DA_SOBRA = ['lixo', 'guardado', 'nada'] as const;
export type FimDaSobra = (typeof FINS_DA_SOBRA)[number];
export type RespostaDaSobra = { fim: FimDaSobra; quanto: number | null };
export type ItemDaSobra = { item: string; nome: string; unidade: string; preparado: number; palpite: number; resposta: RespostaDaSobra | null };
/** `dia`: o de trabalho, que até as 6h da manhã ainda é o de ontem. `agora`: já é a hora de perguntar. */
export type SobraDaLoja = { loja: string; nome: string; dia: string; desde: string; agora: boolean; respondida: boolean; nada: boolean; itens: ItemDaSobra[] };
export type TelaDaSobra = { existe: boolean; perguntar: boolean; doar: boolean; lojas: SobraDaLoja[] };

export type Doacao = { id: string; loja: string; lojaNome: string; dia: string; nome: string; quanto: number; unidade: string; quemLevou: string; centavos: number | null };
export type AsDoacoes = { existe: boolean; valores: boolean; lojas: Nomeada[]; doacoes: Doacao[] };
export type LoteParaDoar = { lote: string; codigo: string | null; validade: string | null; resta: number };
export type LotesParaDoar = { unidade: string; lotes: LoteParaDoar[]; /** Quanto do produto já venceu, e por isso não aparece na lista. */ vencido: number };

export type AjustesDoLixo = { perguntar: boolean; diasAntes: number; doar: boolean; naLoja: boolean };
export type AjustesDoLixoLidos = { valores: AjustesDoLixo; deFabrica: AjustesDoLixo; podeMudar: boolean };
export const ESCOLHAS_DE_DIAS = [1, 2, 3] as const;

// ─── O que a porta recebe ────────────────────────────────────────────────────

/** `dia`: o que a tela mostrava. Depois das 6h o dia é outro, e a porta diz. */
export type Sobrou = { loja: string; dia: string; item: string; fim: FimDaSobra; quanto?: number; foto?: string };
export type DoacaoPedida = { chave: string; loja: string; item: string; lote?: string; quanto: number; quemLevou: string; naValidade: true; naTemperatura: true };

// ─── O mês ───────────────────────────────────────────────────────────────────

/** "Em junho, até ontem", "Em maio". */
export const tituloDoMes = (r: Pick<LixoNaTela, 'periodo' | 'hoje'>): string => `Em ${nomeDoMes(r.periodo.de.slice(0, 7), r.hoje)}${r.periodo.fechado ? '' : ', até ontem'}`;
/** "O que foi para o lixo em junho". */
export const tituloDaLista = (r: Pick<LixoNaTela, 'periodo' | 'hoje'>): string => `O que foi para o lixo em ${nomeDoMes(r.periodo.de.slice(0, 7), r.hoje)}`;
const anotacoes = (n: number): string => quantos(n, 'anotação', 'anotações');
/** O número grande: os reais para quem vê os valores; para os outros, quantas vezes. */
export const totalDoMes = (r: Pick<LixoNaTela, 'total'>): string => (r.total.centavos === null ? anotacoes(r.total.vezes) : emReais(r.total.centavos));
/** O mês passado, no mesmo pedaço do mês. Sem nenhuma anotação lá, não há comparação: ninguém ter anotado não é não ter tido lixo. */
export function antesDoMes(r: Pick<LixoNaTela, 'antes' | 'periodo' | 'hoje'>): string {
  const mes = nomeDoMes(r.periodo.antes.de.slice(0, 7), r.hoje);
  if (!r.antes.vezes) return `Em ${mes} ninguém anotou nada${r.periodo.fechado ? '' : ' nesse período'}. Não dá para comparar.`;
  return `${r.periodo.fechado ? `Em ${mes}` : `No mesmo período de ${mes}`} ${r.antes.centavos === null ? (r.antes.vezes === 1 ? 'foi 1 anotação' : `foram ${anotacoes(r.antes.vezes)}`) : `foram ${emReais(r.antes.centavos)}`}.`;
}
export const semValorDito = (n: number): string | null =>
  n ? `${n === 1 ? '1 anotação ficou' : `${n} anotações ficaram`} sem valor: falta o custo do produto, ou a quantidade.` : null;
export const barrasDosMotivos = (r: Pick<LixoNaTela, 'total'>): Barra[] =>
  r.total.motivos.map((m) => ({
    chave: m.motivo, nome: m.motivo, apoio: m.centavos === null ? null : quantos(m.vezes, 'vez', 'vezes'), valor: m.centavos ?? m.vezes, texto: m.centavos === null ? quantos(m.vezes, 'vez', 'vezes') : emReais(m.centavos),
  }));

// ─── As linhas ───────────────────────────────────────────────────────────────

export const DA_SITUACAO_DO_LIXO: Record<SituacaoDoLixo, { tom: Tom; nome: string }> = {
  repete: { tom: 'aviso', nome: 'Se repete' },
  testa: { tom: 'info', nome: 'Mudança em teste' },
  solto: { tom: 'neutro', nome: 'Poucas vezes' },
};
export const chaveDaLinha = (l: Pick<LinhaDoLixo, 'loja' | 'item' | 'nome'>): string => `${l.loja ?? ''}|${l.item ?? `sem:${l.nome}`}`;
/** A gaveta abre o produto de uma loja. A anotação sem um dos dois só entra na soma. */
export const abre = (l: LinhaDoLixo): l is LinhaDoLixo & { loja: string; item: string } => l.loja !== null && l.item !== null;
/** O que ainda vale dizer: o item de que alguém já sabe o motivo fica calado até a data. */
export const paraOlhar = (r: Pick<LixoNaTela, 'linhas'>): (LinhaDoLixo & { loja: string; item: string })[] => r.linhas.filter(abre).filter((l) => l.situacao === 'repete' && l.sabeAte === null);
export const quantoFoi = (l: Pick<LinhaDoLixo, 'quanto' | 'unidade' | 'vezes'>): string => (!l.vezes ? 'Nada' : l.quanto === null ? 'Em mais de uma unidade' : quantoVai(l.quanto, l.unidade));
export const quantasVezes = (l: Pick<LinhaDoLixo, 'vezes'>): string => (l.vezes ? quantos(l.vezes, 'vez', 'vezes') : 'Neste mês ainda não');
export const nomeComALoja = (nome: string, loja: string | null, lojas: readonly Nomeada[]): string => (loja === null ? (lojas.length > 1 ? `${nome}, sem loja` : nome) : comALoja(nome, loja, lojas));

// ─── A mudança, antes e depois ───────────────────────────────────────────────

const masculino = (d: number): boolean => d === 0 || d === 6;
/** "nas terças", "nos sábados". */
const nosDias = (d: number): string => `${masculino(d) ? 'nos' : 'nas'} ${nomeDoDia(d)}s`;
/** "Desde 14/05, 5 kg a menos nas terças." */
export function desdeQuandoMudou(m: Pick<Mudanca, 'desde' | 'menos' | 'unidade' | 'diaSemana' | 'datas'>, hoje: string): string {
  const quanto = m.menos === null ? 'uma quantidade menor' : `${quantidade(m.menos, m.unidade)} a menos`;
  return `${m.datas ? 'Desde' : 'A partir de'} ${diaBr(m.desde, hoje)}, ${quanto}${m.diaSemana === null ? '' : ` ${nosDias(m.diaSemana)}`}.`;
}
export const barrasDaMudanca = (m: Mudanca): Barra[] => [
  { chave: 'antes', nome: 'Antes', apoio: `${quantos(m.datas, 'semana', 'semanas')}, no lixo`, valor: m.somaAntes, texto: m.somaAntes ? quantoVai(m.somaAntes, m.unidade) : 'Nada' },
  {
    chave: 'depois', nome: 'Depois', apoio: `${quantos(m.datas, 'semana', 'semanas')}, no lixo${m.semRegistro ? `, ${m.semRegistro} sem anotação` : ''}`, valor: m.somaDepois,
    texto: m.somaDepois ? quantoVai(m.somaDepois, m.unidade) : m.semRegistro ? 'Não sei' : 'Nada', tom: m.somaDepois < m.somaAntes ? 'alvo' : 'ruim',
  },
];
export const barrasPorSemana = (m: Mudanca, hoje: string): Barra[] => [
  ...m.antes.map((d): Barra => ({ chave: d.dia, nome: `Antes, ${diaBr(d.dia, hoje)}`, apoio: null, valor: d.quanto, texto: d.quanto ? quantoVai(d.quanto, m.unidade) : 'Nada' })),
  ...m.depois.map((d): Barra => ({
    chave: d.dia, nome: `Depois, ${diaBr(d.dia, hoje)}`, apoio: [d.semRegistro ? 'Ninguém anotou nada nesse dia' : '', d.faltou ? 'Faltou antes de fechar' : ''].filter(Boolean).join('. ') || null,
    valor: d.quanto, texto: d.quanto ? quantoVai(d.quanto, m.unidade) : d.semRegistro ? 'Não sei' : 'Nada', tom: 'alvo',
  })),
];
/** O que a mudança deu, e se faltou. Com dia em branco, a comparação é só do que foi anotado; todos em branco, não há comparação. */
export function oQueDeu(m: Mudanca): string[] {
  if (!m.datas) return ['A primeira data ainda não passou. Depois dela, mostro quanto foi para o lixo.'];
  const L: string[] = [];
  const semanas = `em ${quantos(m.datas, 'semana', 'semanas')}`;
  const menos = m.somaAntes - m.somaDepois;
  const sao = m.semRegistro ? 'Pelo que foi anotado, são' : 'São';
  if (m.semRegistro >= m.datas) L.push('Ainda não dá para dizer se foi menos para o lixo.');
  else if (m.centavos !== null && m.centavos !== 0) L.push(`${sao} ${emReais(Math.abs(m.centavos))} a ${m.centavos > 0 ? 'menos' : 'mais'} no lixo ${semanas}.`);
  else if (Math.abs(menos) > 1e-9) L.push(`${sao} ${quantoVai(Number(Math.abs(menos).toPrecision(6)), m.unidade)} a ${menos > 0 ? 'menos' : 'mais'} no lixo ${semanas}.`);
  else L.push(m.semRegistro ? 'Pelo que foi anotado, foi para o lixo a mesma quantidade.' : 'Foi para o lixo a mesma quantidade.');
  L.push(m.faltou ? `Faltou antes de fechar ${quantos(m.faltou, 'vez', 'vezes')}.` : 'Não vi faltar nenhuma vez.');
  if (m.semRegistro) L.push(`Em ${quantos(m.semRegistro, 'dessas datas', 'dessas datas')} ninguém anotou nada, e não sei se sobrou.`);
  return L;
}

// ─── O que vence ─────────────────────────────────────────────────────────────

/** "hoje", "amanhã", "em 2 dias". */
export const quandoVence = (faltam: number): string => (faltam <= 0 ? 'hoje' : faltam === 1 ? 'amanhã' : `em ${faltam} dias`);
/** "Vence amanhã. Tem 12 kg, e devem sobrar 3,9 kg." Sem o ritmo, a tela não chuta. */
export const comoEstaOLote = (l: Pick<LoteVencendo, 'faltam' | 'resta' | 'sobra' | 'unidade'>): string =>
  `Vence ${quandoVence(l.faltam)}. ${l.sobra === null ? `Tem ${quantidade(l.resta, l.unidade)}. Ainda não sei em que ritmo sai.` : `Tem ${quantidade(l.resta, l.unidade)}, e ${l.sobra === 1 ? 'deve' : 'devem'} sobrar ${quantidade(l.sobra, l.unidade)}.`}`;
export const nadaVencendo = (dias: number): string => `Nenhum lote que vence ${dias === 1 ? 'até amanhã' : `nos próximos ${dias} dias`} deve sobrar.`;
/** Quantos pratos dá para fazer com o que sobraria; sem saber a sobra, com o que resta. */
export const quantosPratos = (l: Pick<LoteVencendo, 'sobra' | 'resta'>, vai: number): number => (vai > 0 ? Math.floor(Number(((l.sobra ?? l.resta) / vai).toPrecision(9))) : 0);
/** "Lote 1234, até 12/06. Restam 3 kg." */
export const loteDito = (l: LoteParaDoar, unidade: string, hoje: string): string =>
  `${l.codigo ? `Lote ${l.codigo}` : 'Lote sem código'}${l.validade ? `, até ${diaBr(l.validade, hoje)}` : ', sem data: confira na etiqueta'}. Restam ${quantidade(l.resta, unidade)}.`;

// ─── A pergunta do fim do dia ────────────────────────────────────────────────

export const DA_RESPOSTA: Record<FimDaSobra, { tom: Tom; nome: string }> = { lixo: { tom: 'aviso', nome: 'Foi para o lixo' }, guardado: { tom: 'ok', nome: 'Guardado' }, nada: { tom: 'neutro', nome: 'Não sobrou' } };
/** "Guardado: 3 kg". */
export const respostaDita = (r: RespostaDaSobra, unidade: string): string => (r.quanto === null ? DA_RESPOSTA[r.fim].nome : `${DA_RESPOSTA[r.fim].nome}: ${quantoVai(r.quanto, unidade)}`);
/** O que se diz depois do toque. */
export const depoisDeResponder: Record<FimDaSobra, string> = {
  guardado: 'Anotado. Desconto da lista de amanhã, enquanto a etiqueta estiver valendo.',
  lixo: 'Anotado, e baixado do estoque.',
  nada: 'Anotado.',
};
/** O dia da pergunta: o de trabalho. */
export const qualDia = (s: Pick<SobraDaLoja, 'dia'>): string => comMaiuscula(diaComSemana(s.dia, s.dia));
export const faltamResponder = (s: Pick<SobraDaLoja, 'itens'>): number => s.itens.filter((i) => i.resposta === null).length;
/** O que dizer de uma loja enquanto a pergunta está fechada. */
export function comoEstaAPergunta(s: SobraDaLoja): string {
  if (s.respondida) return s.nada && !s.itens.some((i) => i.resposta) ? 'Hoje já foi respondido: não sobrou nada.' : 'Hoje já foi respondido.';
  return s.agora ? (s.itens.length ? `${quantos(faltamResponder(s), 'item falta', 'itens faltam')}.` : 'A loja não preparou nada hoje pelas ordens.') : `Pergunto a partir das ${s.desde}, perto de fechar.`;
}
/** A recusa que diz que a tela está velha: relê. */
export const PEDE_RELER_O_LIXO: ReadonlySet<string> = new Set([
  'O_DIA_VIROU', 'JA_ANOTADO', 'ITEM_NAO_ENCONTRADO', 'LOJA_NAO_ENCONTRADA', 'ITEM_FORA_DA_LISTA', 'A_CONTA_MUDOU', 'JA_EM_TESTE', 'SEM_PROPOSTA', 'JA_DECIDIDA', 'NAO_ENCONTRADA', 'NAO_SE_REPETE', 'LOTE_ACABOU', 'VENCIDO', 'NAO_EXISTE',
]);

// ─── Os ajustes ──────────────────────────────────────────────────────────────

/** Com o nome à frente, os ajustes do lixo moram no mesmo formulário dos do preparo. */
export const CAMPOS_DO_LIXO = { lixoPerguntar: 'perguntar', lixoDiasAntes: 'diasAntes', lixoDoar: 'doar', lixoNaLoja: 'naLoja' } as const;
export type CampoDoLixo = keyof typeof CAMPOS_DO_LIXO;
export const ajustesDoLixoNaTela = (v: AjustesDoLixo) => ({ lixoPerguntar: v.perguntar, lixoDiasAntes: String(v.diasAntes), lixoDoar: v.doar, lixoNaLoja: v.naLoja });
/** Só o que mudou, do jeito que a porta lê. */
export function corpoDosAjustesDoLixo(valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<AjustesDoLixo> {
  const corpo: Partial<AjustesDoLixo> = {};
  if (mudaram.includes('lixoPerguntar')) corpo.perguntar = valores.lixoPerguntar === true;
  if (mudaram.includes('lixoDiasAntes')) corpo.diasAntes = Number(valores.lixoDiasAntes);
  if (mudaram.includes('lixoDoar')) corpo.doar = valores.lixoDoar === true;
  if (mudaram.includes('lixoNaLoja')) corpo.naLoja = valores.lixoNaLoja === true;
  return corpo;
}
