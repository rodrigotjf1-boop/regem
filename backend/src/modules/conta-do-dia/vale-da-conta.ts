import { descontoDoVale, percentualDoVale, PERCENTUAL_DO_VALE_DA_LEI } from '../../common/vale-transporte';
import { estaPaga, type ContaLida } from './conta-lida';

// O VALE-TRANSPORTE DA CONTA DO DIA (mig 600; a regra em `common/vale-transporte.ts`). UMA função para a prévia do pagamento, a
// gravação, a gaveta, a lista e o recibo (V74): antes do pagamento, o vale marcado como creditado AGORA e o percentual da loja;
// depois, os valores congelados no lançamento (a conta paga nunca muda — o vale marcado depois não desconta).

export interface ValeDaConta {
  /** O vale do turno creditado no cartão. Nulo = sem vale marcado (sem desconto). */
  valeCentavos: number | null;
  /** O percentual do salário básico (0 a 6). */
  percentual: number;
  /** A base: as horas pela hora do contrato, sem os adicionais (art. 117, I). */
  baseCentavos: number;
  descontoCentavos: number;
  /** Os valores do lançamento (a conta paga). */
  congelado: boolean;
}

export function valeDaConta(
  c: Pick<
    ContaLida,
    'tipo' | 'situacao' | 'numeros' | 'valeDoTurnoCentavos' | 'valePctDaLoja' | 'valeCentavos' | 'valeDescontoPct' | 'valeDescontoCentavos'
  >,
): ValeDaConta {
  const baseCentavos = c.tipo === 'turno' && c.numeros ? c.numeros.horas : 0;
  if (estaPaga(c.situacao))
    return {
      valeCentavos: c.valeCentavos,
      percentual: c.valeDescontoPct ?? PERCENTUAL_DO_VALE_DA_LEI,
      baseCentavos,
      // A conta paga antes do cálculo do vale (antes da mig 600) não descontou nada.
      descontoCentavos: c.valeDescontoCentavos ?? 0,
      congelado: true,
    };
  const percentual = percentualDoVale(c.valePctDaLoja);
  const valeCentavos = c.tipo === 'turno' ? c.valeDoTurnoCentavos : null;
  return {
    valeCentavos,
    percentual,
    baseCentavos,
    descontoCentavos: descontoDoVale({ baseCentavos, valeCentavos, percentual }),
    congelado: false,
  };
}

/**
 * O líquido que a tela viu difere do de agora com a MESMA versão da conta e o MESMO mês do INSS: o bruto e o INSS são os
 * mesmos, então só o desconto do vale pode ter mudado. O desconto que a tela viu = o líquido de agora + o desconto de agora −
 * o líquido visto; ele explica a diferença só se cabe num desconto possível (de 0 a 6% da base — o vale não limita para
 * cima). Fora disso (a tela mandou outro número), o 409 não diz que foi o vale.
 */
export function oValeExplicaADiferenca(
  agora: { liquidoCentavos: number; vale: { baseCentavos: number; descontoCentavos: number } },
  liquidoVistoCentavos: number,
): boolean {
  if (!Number.isSafeInteger(liquidoVistoCentavos) || liquidoVistoCentavos === agora.liquidoCentavos) return false;
  const descontoVisto = agora.liquidoCentavos + agora.vale.descontoCentavos - liquidoVistoCentavos;
  const maiorPossivel = Math.floor((Math.max(0, Math.trunc(agora.vale.baseCentavos)) * PERCENTUAL_DO_VALE_DA_LEI) / 100);
  return descontoVisto >= 0 && descontoVisto <= maiorPossivel;
}
