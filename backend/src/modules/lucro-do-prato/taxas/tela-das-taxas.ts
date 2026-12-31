import { envioNaTela, type EnvioNaTela } from '../../compras-prontas/envio/envio.telas';
import { situacaoDoEnvio } from '../../compras-prontas/envio/envio';
import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import { dma, mesEscrito, reais, taxaEmTexto } from '../../conciliacao/conciliacao.textos';
import type { ContraAMedia, Fonte } from '../maquininha-e-mercado';
import { nomeIgual, pedeAMensagem, type Demora, type NaoPede, type OutraCobranca, type SituacaoDoVale, type ValeDoMes } from '../vale-da-lei';
import type { NormaDoVale } from './norma-do-vale';
import type { PerguntaLida } from './perguntas.leitura';

// "VALE E MAQUININHA" COMO A PESSOA VÊ (LP3): só contas e textos, sem banco. A situação de cada vale e de cada pergunta sai de uma função só, que
// a tela, a lista do que pede uma decisão e o aviso do Mister usam. Nada aqui diz que a operadora errou: mostra o número dela ao lado do limite.

// ─── A pergunta à operadora ──────────────────────────────────────────────────

/**
 * `aberta`: dá para perguntar. `esperando`: alguém abriu, e a DMS ainda não leu a norma hoje. `saindo`, `nao_sei`, `nao_saiu`: a mensagem.
 * `mandada` e `sem_resposta`: até o dia de esperar, e depois dele. O resto é o que a pessoa disse que deu.
 */
export type SituacaoDaPergunta = 'aberta' | 'esperando' | 'saindo' | 'nao_sei' | 'nao_saiu' | 'mandada' | 'respondida' | 'sem_resposta' | 'resolveu' | 'nao_resolveu';
/** Ainda dá para mandar. */
export const PODE_PERGUNTAR: readonly SituacaoDaPergunta[] = ['aberta', 'esperando', 'nao_saiu'];

/** A pessoa mandou ela mesma: nunca saiu daqui, ou saiu, não chegou, e ela mandou depois. */
export const foiPorFora = (p: PerguntaLida | null, envio: EnvioLido | null): boolean => !!p?.mandadaEm && (!envio || Date.parse(p.mandadaEm) > Date.parse(envio.reservadoEm));

/** Quem diz no que deu a mensagem é o envio dela; a data de mandar só vale sozinha para a que foi por fora. */
export function situacaoDaPergunta(p: PerguntaLida | null, envio: EnvioLido | null, norma: NormaDoVale['situacao'], hoje: string, agora: Date): SituacaoDaPergunta {
  if (!p) return 'aberta';
  if (p.desfecho) return p.desfecho;
  if (envio && !foiPorFora(p, envio)) {
    const s = situacaoDoEnvio(envio, agora);
    if (s === 'mandando') return 'saindo';
    if (s === 'nao_sei') return 'nao_sei';
    if (s === 'respondido') return 'respondida';
    if (s === 'nao_saiu' || s === 'nao_entregue') return 'nao_saiu';
  }
  if (p.mandadaEm) return p.responderAte && hoje > p.responderAte ? 'sem_resposta' : 'mandada';
  return p.esperaEm && norma !== 'hoje' ? 'esperando' : 'aberta';
}

const FRASE: Readonly<Record<SituacaoDaPergunta, (p: PerguntaLida | null, envio: EnvioNaTela | null) => string | null>> = {
  aberta: () => null,
  esperando: () => 'A DMS precisa ler a norma hoje antes de a mensagem sair. O pedido já foi feito.',
  saindo: () => 'A mensagem está saindo agora.',
  nao_sei: (_, e) => e?.frase ?? null,
  nao_saiu: (_, e) => e?.frase ?? 'A mensagem não saiu.',
  mandada: (p) => `Mandada${p?.mandadaPor ? ` por ${p.mandadaPor}` : ''}. Espere a resposta até ${dma(p!.responderAte!)}.`,
  respondida: () => 'A operadora respondeu. Leia a resposta e diga no que deu.',
  sem_resposta: (p) => `Era para responder até ${dma(p!.responderAte!)}. Ligue para a operadora.`,
  resolveu: (p) => `Resolveu${p?.desfechoPor ? `, segundo ${p.desfechoPor}` : ''}.`,
  nao_resolveu: () => 'Não resolveu. A denúncia é no Ministério do Trabalho, e quem faz é você, com a prova daqui.',
};

/** Os textos do envio nasceram para o fornecedor: aqui quem recebe é a operadora. */
const PARA_ELA: readonly (readonly [RegExp, string])[] = [
  [/com o fornecedor/g, 'com a operadora'],
  [/\bdele\b/g, 'dela'],
  [/\ba ele\b/g, 'a ela'],
];
const paraEla = (t: string): string => PARA_ELA.reduce((s, [de, para]) => s.replace(de, para), t);

/**
 * O envio, dito para a operadora. O caminho é o das compras, mas o prazo é o da PERGUNTA: os dias dela, e nunca as horas de um pedido. Por isso a
 * mensagem que foi não diz até quando nem "Sem resposta": quem diz é a frase da pergunta. E o que a pessoa conta aqui é se resolveu.
 */
export function envioDaPergunta(e: EnvioLido, loja: Parameters<typeof envioNaTela>[1], agora: Date): EnvioNaTela {
  const tela = envioNaTela(e, loja, agora, true);
  if (tela.situacao !== 'mandado' && tela.situacao !== 'sem_resposta') return { ...tela, selo: paraEla(tela.selo), frase: tela.frase && paraEla(tela.frase), podeMarcar: false };
  const onde = e.canal === 'email' ? `A resposta vai para o e-mail de ${tela.quem ?? 'quem mandou'}. ` : '';
  return { ...tela, situacao: 'mandado', selo: 'Mandada', frase: `${onde}Quando ela chegar, diga aqui se resolveu.`, podeMarcar: false };
}

export interface PerguntaNaTela {
  id: string | null;
  situacao: SituacaoDaPergunta;
  frase: string | null;
  responderAte: string | null;
  /** A pessoa mandou por fora do Regem. */
  porFora: boolean;
  /** O texto foi visto e está guardado: dá para dizer "já mandei por fora". */
  vista: boolean;
  /** Quando alguém abriu a mensagem e ela esperou a leitura da norma. */
  esperaEm: string | null;
  envio: EnvioNaTela | null;
}
/** Com a resposta por vir, ou por contar. */
export const JA_MANDADA: readonly SituacaoDaPergunta[] = ['mandada', 'respondida', 'sem_resposta'];
export const perguntaNaTela = (p: PerguntaLida | null, situacao: SituacaoDaPergunta, envio: EnvioNaTela | null, porFora: boolean): PerguntaNaTela => ({
  id: p?.id ?? null, situacao, frase: FRASE[situacao](p, envio), responderAte: JA_MANDADA.includes(situacao) ? (p?.responderAte ?? null) : null, porFora, vista: temOsNumeros(p), esperaEm: p?.esperaEm ?? null,
  // Já disseram no que deu: não há mais resposta a esperar.
  envio: envio && p?.desfecho ? { ...envio, frase: null } : envio,
});
/** Alguém já viu a mensagem pronta: os números dela estão guardados. */
export const temOsNumeros = (p: PerguntaLida | null): boolean => !!p && typeof p.numeros === 'object' && p.numeros !== null && 'operadora' in p.numeros;

// ─── Os vales ────────────────────────────────────────────────────────────────

export interface ValeNaTela {
  chave: string;
  unidadeId: string;
  loja: string;
  operadora: string;
  vendas: number | null;
  vendeuCentavos: number;
  taxaCentesimos: number | null;
  cobrouCentavos: number;
  outras: OutraCobranca[];
  demora: Demora | null;
  /** O último dia em que ainda cai dinheiro deste mês. Nulo: o relatório não disse. */
  ultimoRepasse: string | null;
  /** O que só existe com o limite lido: nulos quando ninguém da DMS leu a norma ainda, ou quando ela foi desligada. */
  podiaCentavos: number | null;
  aMaisCentavos: number | null;
  passouDoPrazo: boolean | null;
  situacao: SituacaoDoVale | 'sem_norma';
  /** Por que não há o que perguntar: está certo, ou é menos do que o mínimo do ajuste. */
  naoPede: NaoPede | null;
  pergunta: PerguntaNaTela;
}
export const chaveDoVale = (unidadeId: string, operadora: string): string => `${unidadeId}:${nomeIgual(operadora)}`;

export function valeNaTela(v: ValeDoMes, loja: string, norma: NormaDoVale, reclamarDesde: number, pergunta: PerguntaNaTela): ValeNaTela {
  const { unidadeId, operadora, vendas, vendeuCentavos, taxaCentesimos, cobrouCentavos, outras, demora, ultimoRepasse } = v;
  const compara = !!norma.limite;
  return {
    chave: chaveDoVale(unidadeId, operadora), unidadeId, loja, operadora, vendas, vendeuCentavos, taxaCentesimos, cobrouCentavos, outras, demora, ultimoRepasse,
    podiaCentavos: compara ? v.podiaCentavos : null,
    aMaisCentavos: compara ? v.aMaisCentavos : null,
    passouDoPrazo: compara ? v.passouDoPrazo : null,
    situacao: compara ? v.situacao : 'sem_norma',
    naoPede: compara ? pedeAMensagem(v, reclamarDesde) : null,
    pergunta,
  };
}
/** Há o que perguntar, e ninguém perguntou ainda. */
export const pedeAPergunta = (v: ValeNaTela): boolean => v.situacao !== 'sem_norma' && v.naoPede === null && PODE_PERGUNTAR.includes(v.pergunta.situacao);

// ─── A maquininha ────────────────────────────────────────────────────────────

export interface MaquininhaNaTela {
  unidadeId: string;
  loja: string;
  forma: 'credito' | 'debito';
  taxaCentesimos: number;
  /** A taxa que o relatório da maquininha cobrou ou, sem ele, a que a loja combinou em Formas de pagamento. */
  deOnde: 'cobrada' | 'combinada';
  mediaCentesimos: number;
  baseCentavos: number;
  diferencaCentavos: number;
  situacao: ContraAMedia;
}
export interface AntecipacaoNaTela {
  unidadeId: string;
  loja: string;
  valorCentavos: number;
  custoCentavos: number;
  taxaCentesimos: number | null;
  /** Se a pessoa pedir hoje, desliga até este dia. */
  desligaAte: string;
  /** O pedido pronto para copiar. Quem manda é a pessoa. */
  texto: string;
}
export const textoParaDesligar = (de: string, cnpj: string | null): string =>
  `Olá. Quem escreve é ${de}${cnpj ? `, CNPJ ${cnpj}` : ''}.\n\nPeço para desligar a antecipação automática das vendas no crédito. Quero receber na data normal, a partir de agora.\n\nPeço a confirmação por escrito. Obrigado.`;
export const textoDaProposta = (creditoCentavos: number): string =>
  [
    'Olá. Quero uma proposta de maquininha para um restaurante, com:',
    '- crédito à vista, em 2 e em 3 vezes, e débito',
    '- recebendo na data normal, sem antecipar',
    '- sem aluguel do aparelho',
    ...(creditoCentavos > 0 ? ['', `Vendemos cerca de ${reais(creditoCentavos)} por mês no crédito.`] : []),
    '',
    'Obrigado.',
  ].join('\n');

// ─── A tela inteira ──────────────────────────────────────────────────────────

export interface PedeNaTela {
  tipo: 'pergunta' | 'resposta' | 'antecipacao';
  /** A chave do vale, ou a loja da antecipação. */
  alvo: string;
  titulo: string;
  texto: string;
}
export interface FaixaDaTela {
  tom: 'crit' | 'warn' | 'info' | 'ok';
  titulo: string;
  texto: string;
}
export interface TelaDasTaxas {
  vista: 'presidente';
  hoje: string;
  mes: string;
  /** `conciliacao`: é ela que lê o relatório da operadora, e está desligada. Nada mais vem. */
  falta: 'conciliacao' | null;
  norma: NormaDoVale | null;
  vales: ValeNaTela[];
  /** Por que não há vales: a pessoa desligou a conferência, ou nenhum relatório chegou neste mês. */
  semVales: 'desligado' | 'sem_relatorio' | null;
  /** O último mês com relatório, para a tela oferecer. */
  ultimoMes: string | null;
  faixa: FaixaDaTela | null;
  pede: PedeNaTela[];
  antecipacoes: AntecipacaoNaTela[];
  maquininha: MaquininhaNaTela[];
  /** O texto para pedir outra proposta, com o volume do mês. */
  proposta: string | null;
  /** As médias, com a fonte e o período. Nulo sem a conciliação: nenhum número aparece. */
  mercado: { media: Fonte; antecipacao: Fonte & { menor: number; meio: number; maior: number } } | null;
}
export interface TaxasDoGerente {
  vista: 'gerente';
  hoje: string;
}

const so = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);
/** Com mais de uma loja à vista, cada linha diz de qual ela é. */
const daLoja = (loja: string, varias: boolean): string => (varias ? `, ${loja}` : '');

export function faixaDosVales(vales: readonly ValeNaTela[], norma: NormaDoVale, mes: string, varias: boolean): FaixaDaTela | null {
  if (!vales.length) return null;
  const doMes = mesEscrito(mes);
  if (!norma.limite)
    return norma.situacao === 'sem_leitura'
      ? { tom: 'info', titulo: 'Ainda não dá para comparar com o limite', texto: 'A DMS ainda não leu a norma do vale. O que cada operadora cobrou está aqui embaixo.' }
      : { tom: 'info', titulo: 'A comparação com o limite está desligada', texto: 'A DMS parou de usar o limite do vale. Se a regra voltar, a comparação volta sozinha.' };
  const { tetoCentesimos, prazoDias } = norma.limite;
  const acima = vales.filter((v) => (v.aMaisCentavos ?? 0) > 0);
  if (acima.length === 1) {
    const [v] = acima;
    const taxa = v.taxaCentesimos !== null && v.taxaCentesimos > tetoCentesimos ? `A taxa foi de ${taxaEmTexto(v.taxaCentesimos)}, e o limite é ${taxaEmTexto(tetoCentesimos)}.` : `O limite da taxa é ${taxaEmTexto(tetoCentesimos)}, sem outra cobrança.`;
    const mais = v.outras.length ? ` Veio também: ${v.outras.map((o) => `${o.rotulo}, ${reais(o.centavos)}`).join('; ')}.` : '';
    return { tom: 'crit', titulo: `A ${v.operadora} cobrou ${reais(v.aMaisCentavos!)} a mais em ${doMes}${daLoja(v.loja, varias)}`, texto: taxa + mais };
  }
  if (acima.length > 1)
    return {
      tom: 'crit',
      titulo: `As operadoras do vale cobraram ${reais(so(acima, (v) => v.aMaisCentavos!))} a mais em ${doMes}`,
      texto: `${acima.map((v) => `${v.operadora}${daLoja(v.loja, varias)}: ${reais(v.aMaisCentavos!)}`).join('. ')}. O limite da taxa é ${taxaEmTexto(tetoCentesimos)}, sem outra cobrança.`,
    };
  const tarde = vales.filter((v) => v.passouDoPrazo);
  if (tarde.length)
    return {
      tom: 'warn',
      titulo: tarde.length === 1 ? `A ${tarde[0].operadora} levou ${tarde[0].demora!.dias} dias para pagar${daLoja(tarde[0].loja, varias)}` : `${tarde.length} operadoras pagaram depois do prazo em ${doMes}`,
      texto: `O limite é de ${prazoDias} dias corridos.`,
    };
  return { tom: 'ok', titulo: `Os vales de ${doMes} estão dentro do limite`, texto: `A taxa é de até ${taxaEmTexto(tetoCentesimos)}, e o repasse vem em até ${prazoDias} dias corridos.` };
}

export function oQuePede(vales: readonly ValeNaTela[], antecipacoes: readonly AntecipacaoNaTela[], mes: string, varias: boolean): PedeNaTela[] {
  const doMes = mesEscrito(mes);
  const pede: PedeNaTela[] = [];
  for (const v of vales) {
    const base = { alvo: v.chave };
    if (pedeAPergunta(v)) {
      const quanto = v.aMaisCentavos ? `Cobrou ${reais(v.aMaisCentavos)} a mais em ${doMes}.` : '';
      const demorou = v.passouDoPrazo ? `Levou ${v.demora!.dias} dias para pagar.` : '';
      pede.push({ ...base, tipo: 'pergunta', titulo: `Reclamar com a ${v.operadora}${daLoja(v.loja, varias)}`, texto: [quanto, demorou, v.pergunta.frase].filter(Boolean).join(' ') });
    } else if (['nao_sei', 'respondida', 'sem_resposta'].includes(v.pergunta.situacao))
      pede.push({ ...base, tipo: 'resposta', titulo: `Ver a resposta da ${v.operadora}${daLoja(v.loja, varias)}`, texto: v.pergunta.frase ?? '' });
  }
  for (const a of antecipacoes)
    pede.push({ tipo: 'antecipacao', alvo: a.unidadeId, titulo: varias ? `Ver a antecipação da ${a.loja}` : 'Ver a antecipação da maquininha', texto: `Custou ${reais(a.custoCentavos)} em ${doMes}.` });
  return pede;
}
