import { crc16Pix } from '../../common/boleto';

// SÓ PARA AS SPECS da agenda de impostos e obrigações (não roda sozinho: o jest pega só `.spec.ts`).

/** O texto do QR Code de uma cobrança: no lugar da chave solta, o endereço dela. */
export function pixDeCobranca(endereco: string, centavos: number, nome = 'RECEITA FEDERAL'): string {
  const c = (id: string, v: string): string => `${id}${String(v.length).padStart(2, '0')}${v}`;
  const conta = c('26', c('00', 'br.gov.bcb.pix') + c('25', endereco));
  const corpo = `${c('00', '01')}${conta}${c('52', '0000')}${c('53', '986')}${c('54', (centavos / 100).toFixed(2))}${c('58', 'BR')}${c('59', nome)}${c('60', 'BRASILIA')}6304`;
  return `${corpo}${crc16Pix(corpo)}`;
}
