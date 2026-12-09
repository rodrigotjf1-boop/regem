// O "NÃO É MINHA" DO CARTÃO DA 99 (Delivery › Configurações › Integrações; auditoria de Integrações R1 d8e23ffe, INT-R1-93 e
// INT-R1-96). Regras puras (sem React e sem import), conferidas por `npm run check:integracoes`.
//  · INT-R1-93: a recusa não dizia QUAL loja recusava — a tela que ainda mostrava a Unidade Norte (já recusada noutra tela)
//    apagava a Unidade Sul, que tinha chegado depois. Agora o corpo leva o id e a versão da candidata EXIBIDA, e o servidor
//    só limpa se ela ainda é a de agora (senão 409 `CANDIDATA_MUDOU` com a de agora).
//  · INT-R1-96: a falha da recusa era engolida (`catch {}`) — o cartão seguia igual, sem aviso. Agora diz que não deu, mantém
//    a candidata e oferece "Tentar de novo".

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A loja recém-vinculada que o cartão mostra (`pendingBind` de `food99Status`). */
export type CandidataDa99 = { appShopId: string; nome?: string | null; addr?: string | null; recebidoEm?: number | null };

/** O corpo do `POST /integracoes/99food/recusar-bind`: só o id e a versão da candidata exibida (V158 — os campos da porta). */
export function corpoDaRecusaDa99(c: CandidataDa99): { appShopId: string; recebidoEm?: number } {
  const corpo: { appShopId: string; recebidoEm?: number } = { appShopId: String(c.appShopId) };
  if (typeof c.recebidoEm === 'number' && Number.isInteger(c.recebidoEm) && c.recebidoEm >= 0) corpo.recebidoEm = c.recebidoEm;
  return corpo;
}

/** Como o cartão chama a candidata: o nome que a 99 deu, ou o id. */
export const nomeDaCandidataDa99 = (c: CandidataDa99 | null | undefined): string => String(c?.nome || c?.appShopId || 'a loja');

/** O resultado do "Não é minha", com o texto que o cartão mostra. `falhou` = a candidata segue, com "Tentar de novo". */
export type ResultadoDaRecusaDa99 = { tipo: 'feito' | 'ja_sem' | 'mudou' | 'falhou'; texto: string };

/**
 * O que o cartão diz depois do "Não é minha": `resposta` = o corpo do 2xx; `erro` = o erro da chamada (com `code` e
 * `message` do servidor). A frase de sucesso sai do que o servidor devolveu (V141): `jaSemCandidata` não é "descartei".
 */
export function resultadoDaRecusaDa99(c: CandidataDa99, saida: { resposta: any } | { erro: any }): ResultadoDaRecusaDa99 {
  const nome = nomeDaCandidataDa99(c);
  if ('resposta' in saida) {
    if (saida.resposta?.jaSemCandidata)
      return { tipo: 'ja_sem', texto: `A loja ${nome} já não estava aguardando confirmação — o cartão mostra a situação de agora.` };
    return { tipo: 'feito', texto: `Ok, descartei a loja ${nome}. Clique em "Conectar com 99Food" de novo se precisar.` };
  }
  const e = saida.erro;
  if (e?.code === 'CANDIDATA_MUDOU')
    return { tipo: 'mudou', texto: String(e?.message || 'A loja aguardando a sua confirmação mudou. Confira antes de responder.') };
  const motivo = String(e?.message || 'sem resposta do servidor');
  return { tipo: 'falhou', texto: `Não consegui descartar a loja ${nome} agora (${motivo}). Ela continua aguardando a sua resposta.` };
}
