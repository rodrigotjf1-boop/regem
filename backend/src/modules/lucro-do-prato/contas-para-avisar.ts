import { somarDias } from '../../common/data';
import { agoraNaLoja, type Loja } from '../compras-prontas/compras-prontas.comum';
import { diaBr } from '../compras-prontas/quanto-pedir.textos';
import { ultimoDiaDoMes } from '../conciliacao/conciliacao.regras';
import { mesEscrito, quantos, reais, taxaEmTexto } from '../conciliacao/conciliacao.textos';
import { deFora } from '../governo/governo.textos';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import { VALE_OLHAR } from '../vencimentos/leitor/consumo';
import { correuEEspera, decimosEmTexto, fraseDaVenda, litrosEmTexto, type ContaNaTela, type InternetNaTela, type RelogioNaTela, type TelaDoConsumo } from './consumo/tela-do-consumo';
import { rotaDasTaxas, rotaDoConsumo } from './lucro-na-conversa';
import { HORAS_ENTRE_AS_FOTOS } from './relogio-da-agua';
import type { NormaDoVale } from './taxas/norma-do-vale';
import { pedeAPergunta, type AntecipacaoNaTela, type ValeNaTela } from './taxas/tela-das-taxas';
import { mesJaCaiu, type RegraDoVale } from './vale-da-lei';

// O QUE AS TAXAS, O VALE E AS CONTAS DE CONSUMO TÊM A AVISAR (LP5): o que está de pé agora e o que cada aviso diz. Funções puras, sobre o que a tela
// mostra; quem lê o banco é `contas-para-avisar.service.ts`, e quem manda é a volta dos avisos do Mister, que este módulo não conhece.
//
//  • O texto é fixo, nunca escrito pela IA. O nome que veio no relatório da operadora entra limpo: é dado.
//  • Nenhum diz que a operadora errou: mostra o número dela ao lado do limite, e a mensagem pergunta.
//  • Ao gerente vai um só, o das fotos do relógio da água, sem valor nenhum.
//  • `passo` anda só para a frente: é o passo maior que o da última mensagem que manda outra.

export const TIPOS_DAS_CONTAS = ['taxa_a_mais', 'consumo_subiu', 'relogio_agua'] as const;
export type TipoDasContas = (typeof TIPOS_DAS_CONTAS)[number];
/** De que o aviso fala: é por aqui que o Mister escolhe os botões. */
export type DeQueContas = 'vales' | 'sem_resposta' | 'respondeu' | 'antecipacao' | 'conta' | 'agua' | 'internet' | 'fidelidade' | 'fotos';

export interface AvisoDasContas {
  tenantId: string;
  tipo: TipoDasContas;
  /** O mesmo caso tem sempre a mesma chave. */
  chave: string;
  loja: Loja;
  /** Sem ponto no fim: quem manda põe. */
  titulo: string;
  detalhe: string;
  passo: number;
  de: DeQueContas;
  /** Onde a tela abre o assunto. */
  rota: string;
  /** Até quando responder faz diferença. */
  dia: string | null;
  /** Entre que horas do relógio da loja ele sai. */
  das: string;
  ate: string;
  /** Só ids e marcas, para os botões: nunca valor, contato nem texto. */
  dados: Record<string, string>;
}
type Assunto = Omit<AvisoDasContas, 'tenantId' | 'loja' | 'das' | 'ate' | 'dia' | 'dados' | 'passo'> & Partial<Pick<AvisoDasContas, 'das' | 'ate' | 'dia' | 'dados' | 'passo'>>;

const naTela = (rota: string, loja: Loja): string => (loja.sozinha || /[?&]loja=/.test(rota) ? rota : `${rota}&loja=${loja.id}`);
const montar = (tenantId: string, loja: Loja, a: Assunto): AvisoDasContas => ({
  tenantId, loja, das: '09:00', ate: '20:00', dia: null, dados: {}, passo: 1, ...a,
  titulo: loja.sozinha ? a.titulo : `${a.titulo}, ${deFora(loja.nome, 40)}`,
  rota: naTela(a.rota, loja),
});
const juntar = (...frases: (string | false | null | undefined)[]): string => frases.filter(Boolean).join(' ');

// ─── O vale e a antecipação ──────────────────────────────────────────────────

export interface AvisarDasTaxas {
  norma: NormaDoVale;
  /** Os últimos meses fechados, o mais novo na frente. */
  meses: readonly { mes: string; vales: readonly ValeNaTela[] }[];
  /** As do mês mais novo deles. */
  antecipacoes: readonly AntecipacaoNaTela[];
}
const operadora = (v: ValeNaTela): string => deFora(v.operadora, 60);
/** Quantas operadoras cabem na mensagem: o resto está na tela. */
const NA_MENSAGEM = 4;

/** "A Vale Sol cobrou 5,1%, e o limite é 3,6%. Veio também: Anuidade, R$ 12,00. Deu R$ 64,20 a mais." */
function oQueElaFez(v: ValeNaTela, limite: RegraDoVale): string {
  const quem = `A ${operadora(v)}`;
  const naTaxa = v.taxaCentesimos !== null && v.taxaCentesimos > limite.tetoCentesimos && (v.aMaisCentavos ?? 0) > 0;
  const outras = v.outras.map((o) => `${deFora(o.rotulo, 40)}, ${reais(o.centavos)}`).join('; ');
  const demorou = v.passouDoPrazo && `levou ${v.demora!.dias} dias para pagar, e o limite é de ${limite.prazoDias}.`;
  const cobrou = [
    naTaxa && `${quem} cobrou ${taxaEmTexto(v.taxaCentesimos!)}, e o limite é ${taxaEmTexto(limite.tetoCentesimos)}.`,
    outras && (naTaxa ? `Veio também: ${outras}.` : `${quem} cobrou, além da taxa: ${outras}.`),
    v.aMaisCentavos ? `Deu ${reais(v.aMaisCentavos)} a mais.` : '',
  ].filter(Boolean);
  return juntar(...cobrou, demorou && (cobrou.length ? `Ela ${demorou}` : `${quem} ${demorou}`));
}

function dosVales(tenantId: string, loja: Loja, mes: string, vales: readonly ValeNaTela[], norma: NormaDoVale, hoje: string, diaDe: (instante: string) => string): AvisoDasContas[] {
  const limite = norma.limite;
  const pedem = vales.filter(pedeAPergunta);
  // A operadora que não disse o dia do repasse: conta o prazo inteiro depois da última venda.
  const dias = limite ? vales.map((v) => ({ ultimoRepasse: v.ultimoRepasse ?? somarDias(ultimoDiaDoMes(mes), limite.prazoDias) })) : [];
  if (!limite || !pedem.length || !mesJaCaiu(dias, hoje)) return [];
  const mais = pedem.length - NA_MENSAGEM;
  const linhas = pedem.slice(0, NA_MENSAGEM).map((v) => oQueElaFez(v, limite));
  const [primeira] = pedem;
  // Alguém pediu a leitura da norma: quando ela é lida, a mensagem fica pronta, e é outra novidade. Uma por pedido.
  const pedidas = pedem.flatMap((v) => v.pergunta.esperaEm ?? []).sort();
  const pediu = pedidas[pedidas.length - 1];
  const pronta = norma.situacao === 'hoje';
  const eAgora = pronta
    ? `${pediu ? 'A DMS leu a norma hoje, e a' : 'A'} mensagem à ${operadora(primeira)} já pode sair. Você confere e digita "enviar" e o número dela.`
    : pediu
      ? 'Já pedi a leitura da norma à DMS. Quando ela ler, eu aviso, e a mensagem fica pronta.'
      : 'A mensagem com a pergunta só fica pronta no dia em que alguém da DMS lê a norma. Toque em "Ver a mensagem", e eu peço a leitura.';
  return [
    montar(tenantId, loja, {
      tipo: 'taxa_a_mais', chave: `vales:${loja.id}:${mes}`, de: 'vales', rota: rotaDasTaxas(mes), titulo: `Conferi os vales de ${mesEscrito(mes)}`,
      detalhe: [...linhas, ...(mais > 0 ? [`E mais ${quantos(mais, 'operadora', 'operadoras')}, na tela.`] : []), eAgora].join('\n'),
      passo: pronta && pediu ? diasEntre(`${mes}-01`, diaDe(pediu)) + 2 : 1,
      dia: pronta && pediu ? hoje : null, dados: { mes, vale: nomeNaChave(primeira) },
    }),
  ];
}

/** O nome da operadora como a chave do vale o guarda: sem acento e sem maiúscula. */
export const nomeNaChave = (v: Pick<ValeNaTela, 'chave' | 'unidadeId'>): string => v.chave.slice(v.unidadeId.length + 1);

const ONDE_RESPONDER = 'Financeiro › Formas de pagamento, em Taxas do mês';
function dasRespostas(tenantId: string, loja: Loja, mes: string, vales: readonly ValeNaTela[]): AvisoDasContas[] {
  return vales.flatMap((v) => {
    const { situacao, id, responderAte } = v.pergunta;
    if (!id || (situacao !== 'sem_resposta' && situacao !== 'respondida')) return [];
    const quem = operadora(v);
    const base = { tipo: 'taxa_a_mais' as const, chave: `resposta:${id}`, rota: rotaDasTaxas(mes), dados: { mes, vale: nomeNaChave(v) } };
    return [
      montar(tenantId, loja, situacao === 'respondida'
        ? { ...base, de: 'respondeu', passo: 2, titulo: `A ${quem} respondeu sobre o vale de ${mesEscrito(mes)}`, detalhe: `Leia a resposta inteira e diga no que deu, em ${ONDE_RESPONDER}.` }
        : {
            ...base, de: 'sem_resposta', titulo: `A ${quem} não respondeu sobre o vale de ${mesEscrito(mes)}`,
            detalhe: `Era para responder até ${diaBr(responderAte!)}. Quem liga é você: eu não cobro resposta sozinho. Depois, diga no que deu, em ${ONDE_RESPONDER}.`,
          }),
    ];
  });
}

const daAntecipacao = (tenantId: string, loja: Loja, mes: string, a: AntecipacaoNaTela): AvisoDasContas =>
  montar(tenantId, loja, {
    tipo: 'taxa_a_mais', chave: `antecipacao:${loja.id}:${mes}`, de: 'antecipacao', rota: rotaDasTaxas(mes), titulo: `A antecipação da maquininha custou ${reais(a.custoCentavos)} em ${mesEscrito(mes)}`,
    detalhe: `Ela adiantou ${reais(a.valorCentavos)} das vendas no crédito${a.taxaCentesimos === null ? '' : `, a ${taxaEmTexto(a.taxaCentesimos)}`}. Se você não pediu, dá para desligar: pedindo hoje, ela para até ${diaBr(a.desligaAte)}. O pedido está pronto para copiar, na tela.`,
    dados: { mes },
  });

/** `diaDe`: o dia de um instante no relógio da operação. */
export function avisosDasTaxas(tenantId: string, lojas: readonly Loja[], x: AvisarDasTaxas, hoje: string, diaDe: (instante: string) => string): AvisoDasContas[] {
  return lojas.flatMap((loja) => [
    ...x.meses.flatMap(({ mes, vales }) => {
      const dela = vales.filter((v) => v.unidadeId === loja.id);
      return [...dosVales(tenantId, loja, mes, dela, x.norma, hoje, diaDe), ...dasRespostas(tenantId, loja, mes, dela)];
    }),
    ...x.antecipacoes.filter((a) => a.unidadeId === loja.id).map((a) => daAntecipacao(tenantId, loja, x.meses[0].mes, a)),
  ]);
}

// ─── A luz, a água, o gás e a internet ───────────────────────────────────────

const A_CONTA: Readonly<Record<ContaNaTela['tipo'], string>> = { luz: 'A luz', agua: 'A água', gas: 'O gás' };
/** Um desconto de centavos não é notícia: abaixo disto, ele fica só na tela. */
export const DESCONTO_QUE_AVISA = 500;

function daConta(tenantId: string, loja: Loja, c: ContaNaTela, relogios: readonly RelogioNaTela[]): AvisoDasContas {
  const pediu = c.tipo === 'agua' && relogios.some((r) => r.unidadeId === loja.id && r.motivo === 'conta' && r.passo !== 'feito');
  return montar(tenantId, loja, {
    tipo: 'consumo_subiu', chave: `conta:${c.chave}:${c.agora.mes}`, de: 'conta', rota: rotaDoConsumo(c.tipo), titulo: `${A_CONTA[c.tipo]} gastou ${decimosEmTexto(c.mudouDecimos!)} a mais por dia em ${mesEscrito(c.agora.mes)}`,
    detalhe: juntar(c.texto, c.vendaPct !== null && fraseDaVenda(c.vendaPct), VALE_OLHAR[c.tipo], pediu && 'Já pedi ao gerente as duas fotos do relógio, com a loja fechada.'), dados: { conta: c.tipo },
  });
}
const daAgua = (tenantId: string, loja: Loja, r: RelogioNaTela): AvisoDasContas =>
  montar(tenantId, loja, {
    tipo: 'consumo_subiu', chave: `agua:${r.id}`, de: 'agua', rota: rotaDoConsumo('relogio'), titulo: 'A água correu com a loja fechada',
    detalhe: `Foram ${litrosEmTexto(r.agua!.litros)} numa noite, pelas duas fotos do relógio. Chame o encanador: quem confirma o que é, é ele. Depois do conserto, marque como resolvido na tela.`,
    dados: { relogio: r.id },
  });
function daInternet(tenantId: string, loja: Loja, i: InternetNaTela, mesFechado: string): AvisoDasContas[] {
  const m = i.meses.find((x) => x.mes === mesFechado);
  const ate = i.contrato?.fidelidadeAte;
  const base = { tipo: 'consumo_subiu' as const, rota: rotaDoConsumo('internet'), dados: { conta: 'internet' } };
  return [
    ...(m && (m.descontoCentavos ?? 0) >= DESCONTO_QUE_AVISA
      ? [montar(tenantId, loja, {
          ...base, chave: `internet:${loja.id}:${mesFechado}`, de: 'internet', titulo: `A internet caiu ${quantos(m.quedas.length, 'vez', 'vezes')} em ${mesEscrito(mesFechado)}`,
          detalhe: `Foram ${m.total} sem o serviço, no total. Dá para pedir ${reais(m.descontoCentavos!)} de desconto na conta: é a mensalidade pelo tempo parado. As horas de cada queda estão na tela.`,
        })]
      : []),
    ...(i.contrato?.acabando && ate
      ? [montar(tenantId, loja, {
          ...base, chave: `fidelidade:${loja.id}:${ate}`, de: 'fidelidade', dia: ate, titulo: `A fidelidade da internet acaba em ${diaBr(ate)}`,
          detalhe: 'Agora dá para pedir proposta com calma. O pedido está pronto para copiar, na tela.',
        })]
      : []),
  ];
}

/** `t`: a tela como o presidente a vê. `mesFechado`: o último mês que acabou. */
export function avisosDoConsumo(tenantId: string, lojas: readonly Loja[], t: Pick<TelaDoConsumo, 'contas' | 'relogios' | 'internet'>, mesFechado: string): AvisoDasContas[] {
  return lojas.flatMap((loja) => [
    ...t.relogios.filter((r) => r.unidadeId === loja.id && correuEEspera(r)).map((r) => daAgua(tenantId, loja, r)),
    ...t.contas.filter((c) => c.unidadeId === loja.id && c.situacao === 'subiu' && !c.antiga).map((c) => daConta(tenantId, loja, c, t.relogios)),
    ...t.internet.filter((i) => i.unidadeId === loja.id).flatMap((i) => daInternet(tenantId, loja, i, mesFechado)),
  ]);
}

// ─── As duas fotos do relógio da água ────────────────────────────────────────

/** Quem fecha depois da meia-noite tira a segunda na manhã do mesmo dia. */
const FIM_DA_NOITE = '06:00';
/** Sem a foto por estes dias, o pedido sai mais uma vez, e só. */
const DIAS_PARA_LEMBRAR = 3;

/** Um pedido aberto: a foto de fechar sai no fim da tarde, e a de abrir na manhã seguinte. Nulo: ainda não é hora de falar dela. */
export function avisoDasFotos(tenantId: string, loja: Loja, r: RelogioNaTela, agora: Date): AvisoDasContas | null {
  if (r.passo === 'feito') return null;
  const aqui = agoraNaLoja(loja.fuso, agora);
  const base = { tipo: 'relogio_agua' as const, de: 'fotos' as const, rota: rotaDoConsumo('relogio'), dia: aqui.dia, dados: { relogio: r.id } };
  if (r.passo === 'abrir') {
    const fechou = agoraNaLoja(loja.fuso, new Date(r.fechou!.em));
    const manha = fechou.hora < FIM_DA_NOITE ? fechou.dia : somarDias(fechou.dia, 1);
    if (aqui.dia < manha || agora.getTime() - Date.parse(r.fechou!.em) < HORAS_ENTRE_AS_FOTOS.menos * 3_600_000) return null;
    return montar(tenantId, loja, {
      ...base, chave: `fotos:${r.id}:abrir`, das: '08:00', titulo: 'Falta a segunda foto do relógio da água',
      detalhe: `É a de agora, ao abrir, antes de usar a água. Ao fechar, ele marcava ${r.fechou!.numero}. Mande a foto em Contas de consumo, e confira o número antes de guardar.`,
    });
  }
  const pedido = agoraNaLoja(loja.fuso, new Date(r.fechou?.em ?? r.pedidoEm)).dia;
  return montar(tenantId, loja, {
    ...base, chave: `fotos:${r.id}:fechar${r.refazer ? `:${pedido}` : ''}`, das: '16:00', ate: '22:00', titulo: 'Preciso de duas fotos do relógio da água', passo: diasEntre(pedido, aqui.dia) >= DIAS_PARA_LEMBRAR ? 2 : 1,
    detalhe: juntar(
      r.refazer ? 'A primeira foto já passou da noite dela.' : `${r.porQue}.`,
      'Uma foto hoje, ao fechar, e outra amanhã, ao abrir, antes de usar a água. É para ver se a água corre com a loja fechada.', 'Mande em Contas de consumo.',
    ),
  });
}
