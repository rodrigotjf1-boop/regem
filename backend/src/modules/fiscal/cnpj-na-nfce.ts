import { cnpjLimpo } from '../../common/cnpj';

// O CNPJ COM LETRAS NA NFC-e (AG0, C4 — 16/12/2026).
//
// O cadastro do Regem aceita o CNPJ alfanumérico (IN RFB 2.119/2022, alterada pela IN RFB 2.229/2024;
// `common/cnpj.ts`). A NFC-e do Regem ainda NÃO: o leiaute que traz o CNPJ com letras no emitente, no
// destinatário e na chave de acesso é o da NT 2026.004 (PL_010d), e o Regem monta o leiaute anterior —
// a vigência da NT em produção e a conta do dígito da chave com letras estão em [confirmar] no
// `docs/cupom-fiscal.md`. Até lá:
//  • o EMITENTE com letras: a emissão recusa com o motivo, antes de reservar o número (pré-voo) e de novo
//    dentro da reserva — `emitenteForaDaNfce`;
//  • os montadores (chave, XML da nota, inutilização, cancelamento) recusam também — `cnpjDaNfce`: tirar as
//    letras e mandar à SEFAZ um CNPJ que não é o da empresa nunca é a saída;
//  • o DESTINATÁRIO com letras: não vai na nota (como o documento que não confere — `documentoUtilizavel`);
//    onde a pessoa informa o documento para a nota (cardápio, atendente), a recusa é na hora, com o motivo.

/** O motivo, como a loja lê. */
export const MOTIVO_NFCE_CNPJ_COM_LETRAS =
  'A NFC-e do Regem ainda não sai com CNPJ com letras: o leiaute novo da nota para o CNPJ alfanumérico (NT 2026.004) ainda não entrou no Regem.';

// O rótulo que alguém escreva antes do número ("CPF: 111.444.777-35", "CNPJ nº …") não é letra do documento: sem ele,
// o CPF com o rótulo segue valendo como antes.
const ROTULO_DO_DOCUMENTO = /^\s*(?:CPF|CNPJ)\b\s*(?:n[ºo°]?\.?)?\s*[:\-–]?\s*/i;

/** O documento tem letras (o CNPJ alfanumérico, conferido ou não)? O rótulo "CPF"/"CNPJ" antes do número não conta. */
export function documentoComLetras(bruto: unknown): boolean {
  return /[A-Z]/.test(cnpjLimpo(String(bruto ?? '').replace(ROTULO_DO_DOCUMENTO, '')));
}

/**
 * O CNPJ que vai à SEFAZ: só os números, como sempre. Com letras, recusa com o motivo — nunca tira as letras
 * (o que sobraria é outro CNPJ, ou nenhum).
 */
export function cnpjDaNfce(bruto: unknown): string {
  if (documentoComLetras(bruto)) throw new Error(MOTIVO_NFCE_CNPJ_COM_LETRAS);
  return String(bruto ?? '').replace(/\D/g, '');
}

/** O emitente pode emitir pela NFC-e do Regem? `null` = pode; senão, o motivo. */
export function emitenteForaDaNfce(config: { cnpj?: unknown } | null | undefined): string | null {
  return documentoComLetras(config?.cnpj) ? `${MOTIVO_NFCE_CNPJ_COM_LETRAS} O CNPJ do emitente tem letras.` : null;
}
