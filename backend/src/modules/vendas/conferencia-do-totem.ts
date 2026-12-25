import { HttpException } from '@nestjs/common';
import { totalDaVenda, type TotalDaVenda } from '../../common/total-da-venda';

// A VENDA DO TOTEM, CONFERIDA ANTES DE O CLIENTE PAGAR (25/12/2026).
//
// No totem o pagamento vem primeiro e a venda depois. Quando o Regem recusava (o item saiu do cadastro, o preço mudou, a
// nota não ia sair), o cliente já tinha pago: ficava sem o lanche e esperando o estorno — em 21/12/2026, R$ 103,00. Agora
// o totem pergunta antes (`POST /vendas/externa-pdv/conferir`, ou o pedido retido no servidor da loja), e a resposta sai
// das MESMAS regras da venda: os itens por `itensDoTotem`, o total por `contaDoTotem` e a nota pelo pré-voo da emissão.
//
// Os códigos são contrato com o GoGeM: é por eles que ele escolhe o texto do cliente e decide se estorna. Não mudar.

export const RECUSA_DO_TOTEM = {
  itemSemCodigo: 'ITEM_SEM_CODIGO',
  codigoNaoEncontrado: 'CODIGO_NAO_ENCONTRADO',
  totalDiferente: 'TOTAL_DIFERENTE_DO_COBRADO',
  /** A nota não sairia (cadastro fiscal, certificado…). Não vale para o dinheiro: a nota dele sai no caixa. */
  notaNaoSairia: 'NOTA_FISCAL_NAO_SAIRIA',
  /** A chave já é de um pagamento que NÃO passou: não há venda a devolver, e repetir dá no mesmo. */
  registradoComoFalha: 'PAGAMENTO_REGISTRADO_COMO_FALHA',
} as const;

export type RecusaDoTotem = { code: string; message: string };

export type ConferenciaDoTotem =
  /** `pausados`: códigos da venda que a loja tirou do totem agora. É aviso (o totem busca o cardápio novo), nunca recusa. */
  | { confere: true; totalCentavos: number; pausados: string[] }
  | ({ confere: false } & RecusaDoTotem);

const DOS_ITENS: string[] = [RECUSA_DO_TOTEM.itemSemCodigo, RECUSA_DO_TOTEM.codigoNaoEncontrado];

/** A recusa de `itensDoTotem` (item sem código ou sem cadastro). Nulo para qualquer outra falha: essa tem de subir. */
export function recusaDosItens(e: unknown): RecusaDoTotem | null {
  if (!(e instanceof HttpException)) return null;
  const corpo = e.getResponse();
  if (!corpo || typeof corpo !== 'object') return null;
  const { code } = corpo as { code?: unknown };
  return typeof code === 'string' && DOS_ITENS.includes(code) ? { code, message: e.message } : null;
}

/**
 * O servidor da loja parou de receber: a venda entraria na nuvem, e a cozinha só saberia dela quando ele voltasse. Não é
 * recusa (daqui a pouco pode dar certo): sai como 503, e o totem pede para tentar de novo ou ir ao balcão. Este texto é para
 * a DMS, que é avisada pelo GoGeM; o cliente lê o do totem.
 */
export function textoDoServidorParado(minutos: number): string {
  const ha = minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h`;
  return `O servidor da loja não recebe há ${ha}: o pedido pago agora só chegaria à cozinha quando ele voltasse. Nada foi cobrado. Se a loja já trabalha sem ele, use "Revogar" em Configurações › Equipamentos.`;
}

/** O total da venda do totem: a MESMA conta na conferência e na gravação da venda. */
export function contaDoTotem(
  itens: { precoUnitario: number; quantidade: number }[],
  taxaServicoPct?: number | string | null,
): TotalDaVenda {
  return totalDaVenda(
    itens.map((it) => ({ precoUnitario: it.precoUnitario, quantidade: it.quantidade })),
    Number(taxaServicoPct) || 0,
  );
}

/** 10350 → "103,50" */
export const emReais = (centavos: number): string => (centavos / 100).toFixed(2).replace('.', ',');
