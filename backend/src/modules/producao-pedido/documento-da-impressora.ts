// QUAL IMPRESSORA IMPRIME QUAL DOCUMENTO (IMP-R5-01, auditoria da Impressão, rodada 5, 01/12/2026).
//
// UMA regra em DOIS arquivos de texto IGUAL: `backend/src/modules/producao-pedido/documento-da-impressora.ts` (o servidor recusa
// a reimpressão com 409) e `frontend/src/lib/documento-da-impressora.ts` (a tela só oferece as impressoras que servem). O
// `npm run check:impressao-telas` reprova se os dois diferirem em qualquer caractere (V74: a mesma regra dos dois lados).
// Sem import: o check carrega este arquivo sozinho.
//
// Antes, o "Reimprimir" da Fila de impressão aceitava uma etiquetadora ZPL ou EPL para o CUPOM: o servidor punha o cupom
// pendente nela e o PC gerava ESC/POS (ESC @ …) para a Zebra/Argox — saía papel em branco ou lixo, e o painel dizia "reenviado".

/** O documento de um trabalho da fila, pelo que o renderizador lê. */
export type DocumentoDaFila = 'cupom' | 'producao' | 'etiqueta';

/** A linguagem que a impressora fala. */
export type LinguagemDaImpressora = 'escpos' | 'zpl' | 'epl';

/**
 * O documento do trabalho. O cabeçalho `@ETIQUETA` na 1ª linha é a etiqueta (é o que faz o renderizador usar a linguagem da
 * etiquetadora); o resto é texto ESC/POS — a via de produção (`via = 'producao'`) ou o cupom (caixa, delivery, entregador,
 * conferência, teste). `inicio` = o começo do conteúdo (basta `@ETIQUETA`).
 */
export function documentoDoTrabalho(inicio: string | null | undefined, via: string | null | undefined): DocumentoDaFila {
  if (String(inicio ?? '').startsWith('@ETIQUETA')) return 'etiqueta';
  return via === 'producao' ? 'producao' : 'cupom';
}

/** A linguagem da impressora como o renderizador decide (`renderEscpos`): `zpl` e `epl`; qualquer outra coisa sai em ESC/POS. */
export function linguagemDaImpressora(linguagemEtiqueta: string | null | undefined): LinguagemDaImpressora {
  const l = String(linguagemEtiqueta || 'escpos').toLowerCase();
  return l === 'zpl' || l === 'epl' ? l : 'escpos';
}

/**
 * As linguagens que imprimem cada documento: a etiqueta sai em qualquer uma (ZPL, EPL ou a térmica de bobina em ESC/POS); o
 * cupom e a produção só em ESC/POS — a Zebra (ZPL) e a Argox (EPL) não entendem ESC/POS.
 */
export const LINGUAGENS_DO_DOCUMENTO: Readonly<Record<DocumentoDaFila, readonly LinguagemDaImpressora[]>> = {
  cupom: ['escpos'],
  producao: ['escpos'],
  etiqueta: ['zpl', 'epl', 'escpos'],
};

/** A impressora (pela linguagem dela) imprime este documento? Documento desconhecido vale como texto ESC/POS (o cupom). */
export function impressoraServeAoDocumento(documento: string | null | undefined, linguagemEtiqueta: string | null | undefined): boolean {
  const doc: DocumentoDaFila = documento === 'etiqueta' || documento === 'producao' ? documento : 'cupom';
  return LINGUAGENS_DO_DOCUMENTO[doc].includes(linguagemDaImpressora(linguagemEtiqueta));
}

/** O documento como a frase diz ("o cupom", "a via de produção", "a etiqueta"). */
export function nomeDoDocumento(documento: string | null | undefined): string {
  return documento === 'etiqueta' ? 'a etiqueta' : documento === 'producao' ? 'a via de produção' : 'o cupom';
}

/**
 * A VIA DE PRODUÇÃO SÓ EM IMPRESSORA DE PRODUÇÃO (pedido do dono, 24/12/2026: "via de produção nao pode ser reimpressa em via de
 * caixa, impressora que imprime via de caixa nao recebe via de produção"). A impressora sem "Faz produção" (a do caixa, a do PDV)
 * não recebe a via de produção — nem na chegada do pedido, nem pelo KDS, nem na reimpressão ou no "Imprimir em…". A loja sem
 * nenhuma impressora de produção ligada continua como sempre: a impressora que ela tem serve (a loja de uma impressora só).
 * `lojaTemImpressoraDeProducao` = há na loja (ou na rede) uma impressora ligada com "Faz produção".
 */
export function impressoraRecebeProducao(fazProducao: boolean | null | undefined, lojaTemImpressoraDeProducao: boolean): boolean {
  return fazProducao === true || !lojaTemImpressoraDeProducao;
}

/** Por que a impressora de caixa não recebe a via de produção (a recusa do servidor e o aviso da tela dizem o mesmo). */
export function motivoDaImpressoraSemProducao(nome: string | null | undefined): string {
  const quem = nome ? `A ${nome}` : 'Esta impressora';
  return `${quem} não faz produção (é de caixa) e não recebe a via de produção. Escolha uma impressora de produção da loja.`;
}

/** Por que a impressora não serve (a recusa do servidor e o aviso da tela dizem o mesmo). */
export function motivoDaImpressoraQueNaoServe(
  documento: string | null | undefined,
  nome: string | null | undefined,
  linguagemEtiqueta: string | null | undefined,
): string {
  const lingua = linguagemDaImpressora(linguagemEtiqueta).toUpperCase();
  const quem = nome ? `A ${nome}` : 'Esta impressora';
  const outra = documento === 'producao' ? 'uma impressora de produção ou de cupom (ESC/POS)' : 'uma impressora de cupom (ESC/POS)';
  return `${quem} é etiquetadora (${lingua}) e não imprime ${nomeDoDocumento(documento)}. Escolha ${outra} da loja.`;
}
