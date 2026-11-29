// O que dizer depois de gerar etiquetas de validade — pelo que o SERVIDOR respondeu (EST-R2-18 da auditoria do Estoque,
// 29/11/2026). Antes as telas diziam "enviada(s) à impressão" sempre; sem impressora ativa a etiqueta ficava só no sistema
// e ninguém sabia. `vias` = quantas entraram na fila de impressão; `repetida` = o reenvio da mesma gaveta (EST-R2-11).

export type RespostaDaGeracao = { criadas?: number; vias?: number; semImpressora?: boolean; repetida?: boolean };

/** `atencao` sai como `info` no aviso da tela (não é erro: a etiqueta foi gerada; só não foi impressa). */
export type AvisoDaGeracao = { tipo: 'sucesso' | 'atencao'; texto: string };

export function avisoDaGeracao(r: RespostaDaGeracao | null | undefined): AvisoDaGeracao {
  const n = Number(r?.criadas ?? 0);
  if (r?.repetida) return { tipo: 'sucesso', texto: `Essas ${n} etiqueta(s) já tinham sido geradas — nada foi gerado nem impresso de novo.` };
  if (r?.semImpressora)
    return {
      tipo: 'atencao',
      texto: `${n} etiqueta(s) gerada(s), mas nenhuma impressora ativa recebe etiquetas — não foram impressas. Cadastre ou ative uma em Equipamentos.`,
    };
  const vias = Number(r?.vias ?? n);
  if (vias < n) return { tipo: 'atencao', texto: `${n} etiqueta(s) gerada(s); ${vias} entraram na fila de impressão.` };
  return { tipo: 'sucesso', texto: `${n} etiqueta(s) gerada(s) e enviada(s) à impressão.` };
}
