// VALE E MAQUININHA (fase LP3; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 e LP-10): o que a porta `/lucro-do-prato/taxas`
// devolve e as frases puras da tela. Os números, a situação e a ordem são do servidor: aqui só se escreve por extenso. O
// `npm run check:lucro-do-prato` compara com a porta.
import { comMaiuscula, diaBr, diaInteiro, emPorcento, emReais, nomeDoMes, quantos } from './conciliacao';
import type { AcaoDoEnvio, EnvioNaTela, MensagemNaTela, PreviaDoEnvio } from './envio-ao-fornecedor';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type SituacaoDaNorma = 'hoje' | 'outro_dia' | 'sem_leitura' | 'desligada';
export type NormaDoVale = {
  situacao: SituacaoDaNorma;
  /** Nulo: não há com o que comparar. */
  limite: { tetoCentesimos: number; prazoDias: number } | null;
  norma: string | null;
  url: string | null;
  observacao: string | null;
  lidaEm: string | null;
};
export type SituacaoDaPergunta = 'aberta' | 'esperando' | 'saindo' | 'nao_sei' | 'nao_saiu' | 'mandada' | 'respondida' | 'sem_resposta' | 'resolveu' | 'nao_resolveu';
export type PerguntaNaTela = {
  id: string | null;
  situacao: SituacaoDaPergunta;
  frase: string | null;
  responderAte: string | null;
  /** A pessoa mandou por fora do Regem. */
  porFora: boolean;
  /** Alguém já viu a mensagem pronta: dá para dizer "já mandei por fora". */
  vista: boolean;
  /** Quando alguém abriu a mensagem e ela esperou a leitura da norma: é o aviso do Mister que usa. */
  esperaEm: string | null;
  envio: EnvioNaTela | null;
};
export type SituacaoDoVale = 'taxa' | 'prazo' | 'certo' | 'sem_norma';
export type ValeNaTela = {
  chave: string;
  unidadeId: string;
  loja: string;
  operadora: string;
  vendas: number | null;
  vendeuCentavos: number;
  taxaCentesimos: number | null;
  cobrouCentavos: number;
  /** O que veio além da taxa, com o nome que o relatório dá. */
  outras: { rotulo: string; centavos: number }[];
  demora: { dias: number; vendaEm: string; pagoEm: string; marcado: boolean } | null;
  /** O último dia em que ainda cai dinheiro deste mês: é o aviso do Mister que usa. */
  ultimoRepasse: string | null;
  podiaCentavos: number | null;
  aMaisCentavos: number | null;
  passouDoPrazo: boolean | null;
  situacao: SituacaoDoVale;
  naoPede: 'certo' | 'pouco' | null;
  pergunta: PerguntaNaTela;
};
export type MaquininhaNaTela = {
  unidadeId: string;
  loja: string;
  forma: 'credito' | 'debito';
  taxaCentesimos: number;
  /** A que o relatório da maquininha cobrou ou, sem ele, a de Formas de pagamento. */
  deOnde: 'cobrada' | 'combinada';
  mediaCentesimos: number;
  baseCentavos: number;
  diferencaCentavos: number;
  situacao: 'acima' | 'na_media' | 'abaixo';
};
export type AntecipacaoNaTela = {
  unidadeId: string;
  loja: string;
  valorCentavos: number;
  custoCentavos: number;
  taxaCentesimos: number | null;
  desligaAte: string;
  texto: string;
};
export type PedeNaTela = { tipo: 'pergunta' | 'resposta' | 'antecipacao'; alvo: string; titulo: string; texto: string };
export type FaixaDaTela = { tom: 'crit' | 'warn' | 'info' | 'ok'; titulo: string; texto: string };
export type Fonte = { nome: string; url: string; periodo: string };
export type TelaDasTaxas = {
  vista: 'presidente';
  hoje: string;
  mes: string;
  /** `conciliacao`: é ela que lê o relatório da operadora, e está desligada. Nada mais vem. */
  falta: 'conciliacao' | null;
  norma: NormaDoVale | null;
  vales: ValeNaTela[];
  semVales: 'desligado' | 'sem_relatorio' | null;
  ultimoMes: string | null;
  faixa: FaixaDaTela | null;
  pede: PedeNaTela[];
  antecipacoes: AntecipacaoNaTela[];
  maquininha: MaquininhaNaTela[];
  proposta: string | null;
  mercado: { media: Fonte; antecipacao: Fonte & { menor: number; meio: number; maior: number } } | null;
};
export type TaxasDoGerente = { vista: 'gerente'; hoje: string };

export type LinhaDaProva = { dia: string | null; ate: string | null; pedido: string | null; valorCentavos: number; taxaCentavos: number; caiuEm: string | null };
export type ProvaDoVale = { loja: string; operadora: string; mes: string; linhas: LinhaDaProva[]; porLote: boolean; temMais: boolean };

export type EsperaDaLeitura = { tipo: 'espera'; id: string; norma: string | null; lidaEm: string | null; frase: string };
export type ParaCopiar = { tipo: 'copiar'; id: string; porque: 'COMPRAS_DESLIGADAS' | 'SEM_CADASTRO'; frase: string; assunto: string; texto: string };
export type ParaMandar = {
  tipo: 'mandar';
  id: string;
  frase: string;
  acao: Extract<AcaoDoEnvio, 'mandar'>;
  porque: null;
  mensagens: MensagemNaTela[];
  valorCentavos: null;
  teto: null;
  pin: boolean;
  avisosDoPin: string[];
};
export type PreviaDaPergunta = EsperaDaLeitura | ParaCopiar | ParaMandar;
export type PerguntaMandada = { repetido: boolean; envios: EnvioNaTela[]; avisos: string[]; pergunta: PerguntaNaTela };

// ─── O que a tela manda ──────────────────────────────────────────────────────

export type DaOperadora = { loja: string; mes: string; operadora: string };
export type Desfecho = 'resolveu' | 'nao_resolveu';
/** O vale que a tela mostrou, como a porta o pede. */
export const daOperadora = (v: Pick<ValeNaTela, 'unidadeId' | 'operadora'>, mes: string): DaOperadora => ({ loja: v.unidadeId, mes, operadora: v.operadora });
/** A prévia com a forma que o diálogo de mandar das compras conhece: ele não mostra o tipo. */
export const comoEnvio = (p: ParaMandar): PreviaDoEnvio => ({ ...p, tipo: 'cotacao' });

// ─── Como a pessoa lê ────────────────────────────────────────────────────────

type TomDaLista = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
export const TOM_DA_FAIXA: Readonly<Record<FaixaDaTela['tom'], Exclude<TomDaLista, 'neutro'>>> = { crit: 'critico', warn: 'aviso', info: 'info', ok: 'ok' };
export const SITUACAO_DO_VALE: Readonly<Record<SituacaoDoVale, { rotulo: string; tom: TomDaLista }>> = {
  taxa: { rotulo: 'Cobrou a mais', tom: 'critico' },
  prazo: { rotulo: 'Pagou atrasado', tom: 'aviso' },
  certo: { rotulo: 'Certo', tom: 'ok' },
  sem_norma: { rotulo: 'Sem comparar', tom: 'neutro' },
};
export const SITUACOES_DO_VALE = ['taxa', 'prazo', 'certo', 'sem_norma'] as const;
export const CONTRA_A_MEDIA: Readonly<Record<MaquininhaNaTela['situacao'], { rotulo: string; tom: TomDaLista }>> = {
  acima: { rotulo: 'Acima da média', tom: 'aviso' },
  na_media: { rotulo: 'Na média', tom: 'ok' },
  abaixo: { rotulo: 'Abaixo da média', tom: 'ok' },
};
export const NOME_DA_FORMA: Readonly<Record<MaquininhaNaTela['forma'], string>> = { credito: 'Crédito à vista', debito: 'Débito' };

export const quantosDias = (n: number): string => quantos(n, 'dia', 'dias');
export const vendasDoVale = (v: Pick<ValeNaTela, 'vendas'>): string | null => (v.vendas === null ? null : `${v.vendas.toLocaleString('pt-BR')} ${v.vendas === 1 ? 'venda' : 'vendas'}`);

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** `base`: o que a busca deixou, para contar por situação. */
export function filtrarVales(vales: readonly ValeNaTela[], f: { busca: string; situacao: SituacaoDoVale | 'todas' }): { base: ValeNaTela[]; vistos: ValeNaTela[] } {
  const procurado = semAcento(f.busca);
  const base = vales.filter((v) => !procurado || semAcento(`${v.operadora} ${v.loja}`).includes(procurado));
  return { base, vistos: f.situacao === 'todas' ? base : base.filter((v) => v.situacao === f.situacao) };
}

/** O topo da gaveta: o que aconteceu com este vale, e contra qual leitura da norma. */
export function topoDoVale(v: ValeNaTela, norma: NormaDoVale, hoje: string): { tom: Exclude<TomDaLista, 'neutro'>; titulo: string; texto: string } {
  const leitura = norma.lidaEm ? `A DMS leu a norma em ${diaBr(norma.lidaEm, hoje)}.` : '';
  if (v.situacao === 'sem_norma' || !norma.limite) return { tom: 'info', titulo: 'Sem comparar com o limite', texto: norma.situacao === 'desligada' ? 'A DMS parou de usar o limite do vale.' : 'A DMS ainda não leu a norma do vale.' };
  if (v.situacao === 'taxa') return { tom: 'critico', titulo: `Cobrou ${emReais(v.aMaisCentavos ?? 0)} a mais`, texto: [v.passouDoPrazo && v.demora ? `E levou ${quantosDias(v.demora.dias)} para pagar.` : '', leitura].filter(Boolean).join(' ') };
  if (v.situacao === 'prazo') return { tom: 'aviso', titulo: 'Pagou depois do prazo', texto: `Levou ${quantosDias(v.demora?.dias ?? 0)}. O limite é ${norma.limite.prazoDias}. ${leitura}`.trim() };
  return { tom: 'ok', titulo: 'Tudo certo', texto: `A taxa e o prazo estão dentro do limite. ${leitura}`.trim() };
}

/** "A regra do vale vale hoje?": o que a DMS leu, e quando. */
export function regraDoVale(n: NormaDoVale, hoje: string): { linhas: [string, string][]; depois: string } {
  const limite = n.limite ? `Taxa de até ${emPorcento(n.limite.tetoCentesimos)}, sem outra cobrança, e o dinheiro em até ${n.limite.prazoDias} dias corridos` : null;
  const hojeVale = n.situacao === 'desligada' ? 'A DMS parou de usar este limite' : n.situacao === 'sem_leitura' ? 'A DMS ainda não leu a norma' : 'Vale, para todas as operadoras';
  return {
    linhas: [
      ['Situação', hojeVale],
      ...(limite ? [['O limite', limite] as [string, string]] : []),
      ...(n.lidaEm ? [['Lida pela DMS em', diaInteiro(n.lidaEm)] as [string, string]] : []),
    ],
    depois:
      n.situacao === 'desligada'
        ? 'Se a regra voltar, a comparação volta sozinha.'
        : n.situacao === 'hoje'
          ? 'Se a decisão da Justiça cair, o Regem para de comparar e avisa você.'
          : 'Para a mensagem à operadora sair, alguém da DMS lê a norma de novo no mesmo dia. O pedido vai sozinho quando você abre a reclamação.',
  };
}

/** Ainda dá para mandar. */
export const podePerguntar = (v: Pick<ValeNaTela, 'situacao' | 'naoPede' | 'pergunta'>): boolean =>
  (v.situacao === 'taxa' || v.situacao === 'prazo') && v.naoPede !== 'certo' && (['aberta', 'esperando', 'nao_saiu'] as SituacaoDaPergunta[]).includes(v.pergunta.situacao);
/** Já mandada: falta a pessoa contar no que deu. */
export const faltaODesfecho = (p: Pick<PerguntaNaTela, 'situacao'>): boolean => (['mandada', 'respondida', 'sem_resposta'] as SituacaoDaPergunta[]).includes(p.situacao);
export const TOM_DA_PERGUNTA: Readonly<Record<SituacaoDaPergunta, Exclude<TomDaLista, 'neutro'>>> = {
  aberta: 'info', esperando: 'info', saindo: 'info', nao_sei: 'aviso', nao_saiu: 'critico', mandada: 'info', respondida: 'ok', sem_resposta: 'aviso', resolveu: 'ok', nao_resolveu: 'aviso',
};

/** A denúncia é da pessoa, com a conta dela no gov.br. O Regem não faz, nem começa. */
export const DENUNCIA = {
  texto: 'A denúncia é no Ministério do Trabalho. Quem faz é você, com esta prova e a sua conta gov.br.',
  caminho: 'No site gov.br, procure por "Realizar denúncia trabalhista".',
  url: 'https://www.gov.br/pt-br/servicos/realizar-denuncia-trabalhista',
} as const;

/** As linhas da planilha das vendas: o que a pessoa guarda de prova. Nenhum dado de cliente. */
export function planilhaDaProva(p: ProvaDoVale): { nome: string; linhas: Record<string, string>[] } {
  const reais = (c: number) => (c / 100).toFixed(2).replace('.', ',');
  const data = (d: string | null) => (d ? diaInteiro(d) : '');
  return {
    nome: `vale-${semAcento(p.operadora).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${p.mes}`,
    linhas: p.linhas.map((l): Record<string, string> =>
      p.porLote
        ? { 'Vendas de': data(l.dia), 'Vendas até': data(l.ate ?? l.dia), 'Valor (R$)': reais(l.valorCentavos), 'Taxa (R$)': reais(l.taxaCentavos), 'Caiu em': data(l.caiuEm) }
        : { 'Dia da venda': data(l.dia), 'Nº da venda': l.pedido ?? '', 'Valor (R$)': reais(l.valorCentavos), 'Taxa (R$)': reais(l.taxaCentavos), 'Caiu em': data(l.caiuEm) },
    ),
  };
}

/** Por que não há vale na lista, e o que fazer. */
export function semOsVales(t: Pick<TelaDasTaxas, 'semVales' | 'mes' | 'hoje' | 'ultimoMes'>): { titulo: string; texto: string; verMes: string | null } | null {
  if (t.semVales === 'desligado') return { titulo: 'A conferência do vale está desligada', texto: 'Para ligar, abra "Ajustes", aqui em cima.', verMes: null };
  if (t.semVales !== 'sem_relatorio') return null;
  const temOutro = t.ultimoMes && t.ultimoMes !== t.mes ? t.ultimoMes : null;
  return {
    titulo: `Nenhum relatório de vale em ${nomeDoMes(t.mes, t.hoje)}`,
    texto: temOutro ? `O último que chegou é o de ${nomeDoMes(temOutro, t.hoje)}.` : 'Quando o relatório da operadora entrar na conciliação, a taxa e o prazo de cada vale aparecem aqui.',
    verMes: temOutro,
  };
}

export const tituloDosVales = (mes: string, hoje: string): string => `Os vales de ${nomeDoMes(mes, hoje)}`;
export const mesInteiro = (mes: string, loja: string, hoje: string): string => `${comMaiuscula(nomeDoMes(mes, hoje))}, ${loja}`;
/** O que a taxa acima da média custou no mês, somadas as formas que passaram dela. */
export const acimaDaMedia = (m: readonly MaquininhaNaTela[]): number => m.reduce((s, x) => s + (x.situacao === 'acima' ? x.diferencaCentavos : 0), 0);
