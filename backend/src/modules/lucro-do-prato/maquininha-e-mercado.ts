import { taxaEmCentavos } from '../conciliacao/conciliacao.regras';
import { somarDiasUteis } from '../vencimentos/leitor/contas';

// A MAQUININHA AO LADO DO MERCADO (LP3). A média é a do Banco Central, com a fonte e o período escritos junto do número: ela conta as redes
// grandes, e não é limite de nada. Quem muda os números daqui muda também o período de onde eles vieram.

export interface Fonte {
  nome: string;
  url: string;
  /** De quando são os números. */
  periodo: string;
}

/** A taxa média da venda à vista, em centésimos de 1%. */
export const MEDIA_DO_MERCADO: Readonly<{ credito: number; debito: number; fonte: Fonte }> = {
  credito: 192,
  debito: 103,
  fonte: { nome: 'Banco Central, taxa média da maquininha', url: 'https://www.bcb.gov.br', periodo: '2º trimestre de 2026' },
};

/** O que as instituições cobram por mês para antecipar o crédito, em centésimos de 1%. */
export const ANTECIPACAO_NO_MERCADO: Readonly<{ menor: number; meio: number; maior: number; fonte: Fonte }> = {
  menor: 53,
  meio: 131,
  maior: 269,
  fonte: { nome: 'Banco Central, taxas de antecipação', url: 'https://www.bcb.gov.br', periodo: '24 a 30/11/2026' },
};

/** Quem pede para desligar a antecipação espera até 4 dias úteis (Resolução BCB 264/2022). Vale para as vendas feitas depois. */
export const DIAS_PARA_DESLIGAR = 4;
export const NORMA_DA_ANTECIPACAO = 'Resolução BCB 264/2022';
export const desligaAte = (hoje: string, feriadosDaLoja: readonly string[] = []): string => somarDiasUteis(hoje, DIAS_PARA_DESLIGAR, feriadosDaLoja);

/** A parte do relatório da maquininha que diz o custo da antecipação. */
export const PARTE_DA_ANTECIPACAO = 'antecipacao';

export type ContraAMedia = 'acima' | 'na_media' | 'abaixo';
export interface FormaContraAMedia {
  forma: 'credito' | 'debito';
  baseCentavos: number;
  taxaCentesimos: number;
  mediaCentesimos: number;
  /** Quanto a diferença deu no mês, em centavos: negativo quando a loja paga menos que a média. */
  diferencaCentavos: number;
  situacao: ContraAMedia;
}
/** Até um décimo de ponto de diferença é a mesma taxa: "1%" e "1,03%" não pedem conversa com ninguém. */
const FOLGA = 10;
export function contraAMedia(forma: 'credito' | 'debito', baseCentavos: number, taxaCentesimos: number): FormaContraAMedia {
  const mediaCentesimos = MEDIA_DO_MERCADO[forma];
  const d = taxaCentesimos - mediaCentesimos;
  return {
    forma, baseCentavos, taxaCentesimos, mediaCentesimos,
    diferencaCentavos: Math.sign(d) * taxaEmCentavos(baseCentavos, Math.abs(d)),
    situacao: Math.abs(d) <= FOLGA ? 'na_media' : d > 0 ? 'acima' : 'abaixo',
  };
}

export interface AntecipacaoDoMes {
  unidadeId: string;
  valorCentavos: number;
  custoCentavos: number;
  taxaCentesimos: number | null;
}
export const antecipacao = (unidadeId: string, valorCentavos: number, custoCentavos: number): AntecipacaoDoMes => ({
  unidadeId, valorCentavos, custoCentavos, taxaCentesimos: valorCentavos > 0 ? Math.round((custoCentavos * 10_000) / valorCentavos) : null,
});

export interface DescontoNoPix {
  /** Quanto a loja deixa de pagar de taxa quando a pessoa troca o crédito pelo Pix, em centésimos de 1%. */
  economizaCentesimos: number;
  descontoCentesimos: number;
  /** Numa venda deste valor. */
  valorCentavos: number;
  economizaCentavos: number;
  daCentavos: number;
  valeAPena: boolean;
  /** O maior desconto, de meio em meio ponto, que ainda deixa sobra. Nulo: nenhum deixa. */
  aindaSobraCentesimos: number | null;
}
/** Vale dar desconto no Pix? Só pela taxa que ele economiza: receber na hora é outra conta, de quem precisa do dinheiro. */
export function descontoNoPix(creditoCentesimos: number, pixCentesimos: number, descontoCentesimos: number, valorCentavos: number): DescontoNoPix {
  const economizaCentesimos = Math.max(creditoCentesimos - pixCentesimos, 0);
  const meio = Math.ceil(economizaCentesimos / 50) * 50 - 50;
  return {
    economizaCentesimos, descontoCentesimos, valorCentavos,
    economizaCentavos: taxaEmCentavos(valorCentavos, economizaCentesimos),
    daCentavos: taxaEmCentavos(valorCentavos, descontoCentesimos),
    valeAPena: descontoCentesimos < economizaCentesimos,
    aindaSobraCentesimos: meio > 0 ? meio : null,
  };
}
