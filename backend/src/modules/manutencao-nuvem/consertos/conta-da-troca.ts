import { VEZES_PARA_O_CONSERTO } from '../../cozinha/cozinha-tela';
import { type FichaDoAparelho, garantiaDe, type Garantia, type SituacaoDoAparelho } from '../../manutencao/manutencao-contas';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';

// CONSERTAR OU TROCAR? (Manutenção, M2; protótipo `mockups/regem-manutencao-preventiva.html`, MT-7). Funções puras: a lista, a ficha, a faixa
// "O que pede você", o aviso e a conversa com o Mister fazem a MESMA conta (V74). A prova é o script do protótipo no "hoje" do desenho.
//
// AS REGRAS QUE MORAM AQUI:
//  • OS 2 ANOS são os 24 meses até hoje, pelo dia do SERVIÇO, nunca pelo de quem digitou. O dia em que faz 24 meses ainda entra.
//  • A CONTA soma os consertos dos 2 anos e o orçamento de agora, e divide pelo preço de um novo igual, que a pessoa informou. Sem esse
//    preço não há porcentagem: nada é estimado.
//  • O CONSERTO SEM VALOR ("não sei") conta como conserto e não entra na soma: a conta passa a ser "pelo menos".
//  • CHEGAR AO LIMITE JÁ MOSTRA a conta (50% cravado mostra), e a porcentagem é arredondada para baixo: "50%" só se lê quando chegou lá.
//  • NUNCA DIZ "TROQUE". O Regem mostra a conta e para aí.

/** Quantos meses de consertos entram na conta. */
export const MESES_DA_CONTA = 24;
/** O preço de um novo mais velho que isto: a tela pergunta de novo, sem esconder a conta. */
export const MESES_DO_PRECO_DE_UM_NOVO = 6;
/** "Mostrar a conta quando os consertos passarem de", em % do preço de um novo. */
export const LIMITES_DA_CONTA = [40, 50, 60] as const;
export type LimiteDaConta = (typeof LIMITES_DA_CONTA)[number];
export const LIMITE_DE_FABRICA: LimiteDaConta = 50;
/** Tantas vezes fora da faixa de temperatura no mês, com ou sem conserto: repete defeito. É a vez em que a cozinha manda chamar quem conserta. */
export const VEZES_FORA_DA_FAIXA = VEZES_PARA_O_CONSERTO;

export interface ConsertoNaConta {
  /** O dia do serviço. */
  dia: string;
  /** Nulo = ninguém sabe quanto custou. */
  valorCentavos: number | null;
}
export interface ValorNoDia {
  valorCentavos: number;
  dia: string;
}

/** O primeiro dia que entra nos 2 anos até `hoje`. */
export const inicioDosDoisAnos = (hoje: string): string => somarMeses(hoje, -MESES_DA_CONTA);
/** Os consertos que entram na conta de hoje. */
export const consertosEmDoisAnos = <T extends Pick<ConsertoNaConta, 'dia'>>(consertos: readonly T[], hoje: string): T[] =>
  consertos.filter((c) => c.dia >= inicioDosDoisAnos(hoje) && c.dia <= hoje);

export interface ContaDaTroca {
  /** Quantos consertos em 2 anos, com e sem valor. */
  quantos: number;
  /** Quantos deles ninguém disse quanto custou: a soma é "pelo menos". */
  semValor: number;
  gastoCentavos: number;
  /** O orçamento do conserto de agora; nulo = nenhum. */
  agoraCentavos: number | null;
  somaCentavos: number;
  /** Quanto custa um novo igual; nulo = ninguém informou. */
  novoCentavos: number | null;
  /** Quanto a soma é do preço de um novo, para baixo. Nulo sem o preço. */
  pct: number | null;
  /** O preço de um novo tem mais de 6 meses. */
  precoVelho: boolean;
  /** A conta chegou ao limite da loja. */
  chegou: boolean;
}

export function contaDaTroca(
  consertos: readonly ConsertoNaConta[],
  agora: Pick<ValorNoDia, 'valorCentavos'> | null,
  novo: ValorNoDia | null,
  limite: number,
  hoje: string,
): ContaDaTroca {
  const valem = consertosEmDoisAnos(consertos, hoje);
  const gastoCentavos = valem.reduce((s, c) => s + (c.valorCentavos ?? 0), 0);
  const somaCentavos = gastoCentavos + (agora?.valorCentavos ?? 0);
  const comPreco = !!novo && novo.valorCentavos > 0;
  return {
    quantos: valem.length,
    semValor: valem.filter((c) => c.valorCentavos === null).length,
    gastoCentavos,
    agoraCentavos: agora?.valorCentavos ?? null,
    somaCentavos,
    novoCentavos: comPreco ? novo.valorCentavos : null,
    // Em inteiros: a divisão com vírgula faria 49,99% virar 50 (ou o contrário) no limite.
    pct: comPreco ? Math.floor((somaCentavos * 100) / novo.valorCentavos) : null,
    precoVelho: comPreco && hoje > somarMeses(novo.dia, MESES_DO_PRECO_DE_UM_NOVO),
    chegou: comPreco && somaCentavos > 0 && somaCentavos * 100 >= limite * novo.valorCentavos,
  };
}

/** Por que o aparelho "Repete defeito": a conta chegou ao limite, ou saiu da faixa vezes demais no mês. Nulo = não repete. */
export type PorqueRepete = 'conta' | 'faixa';
export const repeteDefeito = (conta: Pick<ContaDaTroca, 'chegou'>, foraDaFaixa: number): PorqueRepete | null =>
  foraDaFaixa >= VEZES_FORA_DA_FAIXA ? 'faixa' : conta.chegou ? 'conta' : null;

/**
 * As situações da lista com a que só a nuvem sabe ("Repete defeito" sai do custo dos consertos). O parado vem antes de tudo; o que repete
 * defeito, antes da garantia e do dado que falta. As outras quatro são as da ficha (`situacaoDoAparelho`), as mesmas do servidor da loja.
 */
export const SITUACOES_NA_NUVEM = ['parado', 'defeito', 'garantia', 'dados', 'bom'] as const;
export type SituacaoNaNuvem = (typeof SITUACOES_NA_NUVEM)[number];
export const situacaoNaNuvem = (daFicha: SituacaoDoAparelho, repete: PorqueRepete | null): SituacaoNaNuvem =>
  daFicha !== 'parado' && repete ? 'defeito' : daFicha;

/** A garantia vem antes da conta: enquanto ela vale, o conserto é do fabricante. Nulo = já acabou, não tem, ou falta o dado. */
export function garantiaAntesDaConta(ficha: Pick<FichaDoAparelho, 'compradoEm' | 'garantiaMeses'>, hoje: string): Garantia | null {
  const g = garantiaDe(ficha, hoje);
  return g.situacao === 'vale' || g.situacao === 'no_fim' ? g : null;
}
