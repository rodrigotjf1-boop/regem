import { DOMParser } from '@xmldom/xmldom';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TROCA DA NOTA PARA PÔR O CPF (C14/E4, P1c — `mockups/regem-forma-pagamento-cpf.html`, CPF-3, aprovado pelo dono em 01/12/2026):
// a NFC-e autorizada sem o CPF do consumidor é cancelada (evento 110111, dentro dos 30 minutos — Ajuste SINIEF 19/16, cl. 15ª) e
// a venda ganha uma nota NOVA, que lê o CPF que o pedido acabou de receber. A nova só sai depois de a SEFAZ REGISTRAR o
// cancelamento (`FiscalService.cancelar` só marca "cancelada" com o evento registrado): sem isso, a venda ficaria com duas notas.

/** A justificativa do cancelamento (15 a 255 caracteres, sem acento — vai no XML do evento). */
export const JUSTIFICATIVA_DO_CPF = 'Cancelada a pedido do consumidor para emitir de novo com o CPF dele na nota';

/** A nota que vale da venda, com o documento do destinatário que foi à SEFAZ. */
export type NotaVigente = {
  id: string;
  numero: number;
  serie: number;
  status: 'autorizada' | 'contingencia' | 'pendente';
  /** A autorização (ou, sem ela, a criação): o relógio dos 30 minutos. */
  emitidaEm: Date;
  /** O CPF ou CNPJ do destinatário no XML (só dígitos); `null` = a nota saiu sem destinatário identificado. */
  documento: string | null;
};

/** O resultado da troca. Nunca lança: cada saída diz o que aconteceu com a nota de antes e com a nova. */
export type TrocaDaNota =
  | { situacao: 'trocada'; cancelada: { numero: number; serie: number }; nova: { id: string; numero: number; serie: number; status: string; qrcode: string | null } }
  /** A SEFAZ recusou o cancelamento (a nota de antes continua valendo) ou não respondeu (`semResposta`: a rotina confere sozinha). */
  | { situacao: 'nao_cancelou'; motivo: string; semResposta: boolean }
  /** Cancelou e a nova não saiu: a venda está SEM nota — a equipe emite de novo pelo Fiscal. */
  | { situacao: 'sem_nota_nova'; cancelada: { numero: number; serie: number }; motivo: string };

/** O CPF ou CNPJ do destinatário gravado no XML da nota (só dígitos), ou `null`. */
export function documentoDoDestinatario(xml: unknown): string | null {
  const texto = typeof xml === 'string' ? xml.trim() : '';
  if (!texto) return null;
  let dest: any = null;
  try {
    dest = new DOMParser().parseFromString(texto, 'text/xml').getElementsByTagNameNS('*', 'dest')[0] ?? null;
  } catch {
    return null; // XML ilegível: sem como saber o destinatário
  }
  if (!dest) return null;
  for (const nome of ['CPF', 'CNPJ']) {
    const achado = dest.getElementsByTagNameNS('*', nome)[0];
    const digitos = String(achado?.textContent ?? '').replace(/\D/g, '');
    if (digitos) return digitos;
  }
  return null;
}
