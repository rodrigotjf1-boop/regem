/* eslint-disable @typescript-eslint/no-explicit-any */

// O RESUMO NA CHEGADA (pedido do dono de 24/12/2026 — "assim que o cliente faz o pedido e vem para o whatsapp, enviar o resumo do
// pedido dele"): o botão do WhatsApp da confirmação do cardápio abre a conversa com "Olá, acabei de fazer o pedido Nº 98 e queria
// saber sobre o pedido." (`chegadaDeQuemAcabouDePedir`). O atendente manda o resumo do pedido gravado ANTES da IA, pela mesma
// ferramenta dela (`resumo_do_pedido`), e a IA recebe aqui a dica do que saiu — para não repetir os itens nem o total, e poder
// não escrever nada (ERR-1213). Na noite de 23/12, a chegada era respondida sem os itens ("seu pedido está em análise") e uma
// cliente que perguntou onde ver os itens ouviu que o atendente não via o pedido.

type Feito = { ok: boolean; dados?: unknown } | null | undefined;

/** O resumo foi mandado agora (ou já tinha ido há pouco): a ferramenta respondeu e o pedido foi achado. */
export function resumoDaChegadaAchou(feito: Feito): boolean {
  const d = feito?.ok ? (feito.dados as any) : null;
  return !!d && d.ok === true;
}

/**
 * A dica que vai à IA junto da fala do cliente, conforme o que o Regem fez na chegada. Vazia quando nada foi tentado ou a
 * ferramenta falhou (a IA segue as instruções de sempre e pode chamar o `resumo_do_pedido` ela mesma).
 */
export function dicaDoResumoDaChegada(feito: Feito): string {
  if (!feito?.ok) return '';
  const d = (feito.dados ?? {}) as any;
  const numero = typeof d.numero === 'string' && d.numero ? ` nº ${d.numero}` : '';
  const situacao = typeof d.situacao === 'string' && d.situacao ? ` A situação dele agora: ${d.situacao}.` : '';
  if (d.ok !== true) {
    const mensagem = typeof d.mensagem === 'string' ? ` ${d.mensagem}` : '';
    return `[aviso do sistema: o cliente diz que acabou de fazer um pedido, e o Regem não achou esse pedido neste telefone — nenhum resumo foi mandado.${mensagem}]`;
  }
  // Nada saiu nesta vez: a resposta não pode ficar vazia (o cliente ficaria sem resposta).
  if (d.jaMandadoHaPouco)
    return `[aviso do sistema: o resumo do pedido${numero} deste cliente já foi mandado há poucos minutos e está logo acima na conversa.${situacao} Não mande de novo nem repita os itens, o total ou o endereço; responda só ao que ele perguntou além disso. Se não perguntou mais nada, diga numa frase que o resumo está logo acima e a situação do pedido.]`;
  if (typeof d.jaMandou === 'string' && d.jaMandou.trim())
    return `[aviso do sistema: o cliente acabou de fazer o pedido${numero} e o Regem JÁ MANDOU a ele o resumo completo (os itens, o total, a entrega e o pagamento) logo antes desta resposta.${situacao} Não repita nada do resumo e não diga que vai conferir; a sua resposta pode ficar vazia. Só escreva se ele perguntou outra coisa na mesma mensagem, e aí responda só a ela.]`;
  if (typeof d.resumo === 'string' && d.resumo.trim())
    return `[aviso do sistema: o cliente acabou de fazer o pedido${numero}. O resumo não saiu pelo envio direto: mande, numa mensagem só, exatamente este texto, sem mudar nada:\n${d.resumo}]`;
  return '';
}
