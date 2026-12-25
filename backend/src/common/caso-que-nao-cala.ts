import { sql, type SQL } from 'drizzle-orm';

// O CASO QUE NÃO CALA O ATENDENTE (C14/E4, P1c — `mockups/regem-forma-pagamento-cpf.html`, CPF-3 a CPF-5, aprovado pelo dono em
// 01/12/2026). O Regem abre um caso para a equipe fazer uma coisa que NÃO precisa da conversa: pôr o CPF na nota que a loja emite
// por outro sistema, trocar a nota quando a SEFAZ não deixou. O cliente segue falando com o atendente; o caso fica na fila da
// Central como qualquer outro (nível, tempo, "Resolver"). É `detalhe.naoCala = true`, que SÓ o Regem põe (nunca o que a IA ou o
// corpo de uma rota mandou). Quem lê:
//  • `whatsapp/robo-pausa.ts`: não entra na escolha do "chamado aberto do número" nem no "resolvido por último" (resolver o aviso
//    não pode encerrar a pausa de quem respondeu pela caixa);
//  • `atendimento/abrir-chamado.ts`: o caso comum do robô não se soma a ele, nem ele a um caso comum (cada um com a sua regra);
//  • `atendimento/chat-do-caso.service.ts`: "Assumir a conversa" (do WhatsApp) não o pega como a conversa assumida.
// No chat do iFood, o pedido de mudança feito pelo app (`ponte-chat/mudanca-pelo-app.ts`) também leva a marca: ele não cala o robô
// até uma pessoa o pegar — essa parte é da regra do chat (`ponte-chat/casos-do-chat.ts` › `estaComAConversaSql`).
// Mora em `common/` porque o módulo do WhatsApp não pode depender do de atendimento.

/** A chave do `detalhe` do caso. */
export const CHAVE_NAO_CALA = 'naoCala';

/** SQL: o caso `alias` é um aviso que não cala o atendente (`detalhe.naoCala = true`). */
export const naoCalaSql = (alias: string): SQL => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`alias inválido: ${alias}`);
  return sql.raw(`coalesce((${alias}.detalhe ->> '${CHAVE_NAO_CALA}') = 'true', false)`);
};
