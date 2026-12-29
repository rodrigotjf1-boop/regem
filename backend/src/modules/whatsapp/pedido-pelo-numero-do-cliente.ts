import { numeroProcurado, type NumeroProcurado } from '../../common/pedido-pelo-numero';

// O PEDIDO PELO NÚMERO QUE O CLIENTE DISSE, no atendente (o `pedidos_do_cliente` com `numero` — 22/12/2026, a primeira noite
// da loja-piloto em produção). O caso: a cliente escreveu de OUTRO telefone "acabei de fazer o pedido Nº 98"; o 98 era o
// código do pedido do cardápio (o número do resumo e da página do pedido; a senha da loja era a D34). O atendente só via os
// pedidos do telefone da conversa, disse "não encontrei" e mostrou o último pedido daquele telefone, de seis dias antes.
//
// A busca, na ordem do dono ("o ideal é o número do pedido que o atendente envia no resumo… não encontrando, fazer busca
// pelos números externos também"): o código do pedido feito no Regem → o número do dia (a senha) → o código do iFood, da 99,
// do Anota AI (`procurarPeloNumero` com `codigoPrimeiro`). Primeiro nos pedidos do telefone da conversa; sem nada ali, nos
// pedidos das últimas 12 horas de outro telefone — e esse só aparece com o NOME conferido (o que o cliente disse, ou o nome
// do perfil do WhatsApp dele): o número sozinho é sequencial, qualquer um chuta. Do pedido de outro telefone vai só a
// situação — nunca o link de acompanhar, os itens, o endereço, os valores ou o entregador — e mudar ou cancelar é com a equipe.
// Sem o nome conferido, a resposta é a mesma de "não existe": nunca se diz que há um pedido com aquele número.

/** Até quando o pedido de OUTRO telefone pode ser achado pelo número (o "acabei de fazer o pedido"). */
export const JANELA_DE_OUTRO_TELEFONE_HORAS = 12;

/** O número que o cliente disse, como a busca compara: "Nº 98", "#98", "pedido 98" → "98"; "t5" → "T5". */
export function numeroDoClienteDito(dito: unknown): { texto: string; procurado: NumeroProcurado } | null {
  const limpo = String(dito ?? '')
    .trim()
    .slice(0, 30)
    .replace(/^(pedido|senha|c[oó]digo)\s*/i, '')
    .replace(/^(n[º°o]\.?|#)\s*/i, '')
    .replace(/\s+/g, '')
    .toUpperCase();
  // Sem algarismo não é número de pedido ("o meu pedido" virava o código "OMEUPEDIDO").
  if (!limpo || limpo.length > 20 || !/^[A-Z0-9-]+$/.test(limpo) || !/\d/.test(limpo)) return null;
  // Só número: a forma sem zero à esquerda é a do número do dia ("0189" continua só código — `numeroProcurado`).
  return { texto: limpo, procurado: numeroProcurado(limpo, { semCaixa: true }) };
}

// As palavras que não identificam ninguém (o nome que o canal põe no pedido sem nome, as partículas do nome).
const NAO_E_NOME = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'cliente', 'cardapio', 'whatsapp', 'ifood', 'pedido', 'sr', 'sra', 'dona', 'seu', 'senhor', 'senhora']);

const palavrasDoNome = (v: unknown): string[] =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((p) => p.length >= 3 && !NAO_E_NOME.has(p));

/**
 * O nome que o cliente disse confere com o nome do pedido? O primeiro nome de um aparece no outro ("Bella" × "Bella Souza";
 * "Maria Bella" × "Bella"). Palavra de 1–2 letras e o nome genérico do canal ("Cliente") nunca conferem.
 */
export function nomeConfere(dito: unknown, doPedido: unknown): boolean {
  const a = palavrasDoNome(dito);
  const b = palavrasDoNome(doPedido);
  if (!a.length || !b.length) return false;
  return b.includes(a[0]) || a.includes(b[0]);
}

/** O que vai à IA do pedido achado por OUTRO telefone: a situação, sem nada que exponha o pedido de outra pessoa. */
export function pedidoDeOutroTelefone(p: Record<string, any>): Record<string, unknown> {
  return {
    numero: p.numero ?? null,
    displayId: p.displayId ?? null,
    status: p.status ?? null,
    tipo: p.tipo ?? null,
    statusTexto: p.statusTexto ?? null,
    criadoEmTexto: p.criadoEmTexto ?? null,
  };
}

/** "Nº 98": o número que o cliente vê (o código do pedido, senão o número do dia). */
export const referenciaDoPedido = (p: { displayId?: unknown; numero?: unknown }, dito: string): string => {
  const ref = String(p.displayId ?? '').trim() || String(p.numero ?? '').trim() || dito;
  return `Nº ${ref.replace(/^#/, '')}`;
};

/** Como a IA responde, em cada desfecho da busca pelo número (V131: o motivo exato e "sem acrescentar outro"). */
export function comoResponderPeloNumero(
  desfecho: 'deste_telefone' | 'codigo_de_entrega' | 'outro_telefone' | 'pedir_o_nome' | 'nome_nao_confere' | 'numero_invalido',
  ref: string,
  dito = '',
): string {
  switch (desfecho) {
    // C22 da rodada da .f102 (29/12/2026, ERR-2088): o código que o próprio resumo mostrou era procurado como número de pedido.
    case 'codigo_de_entrega':
      return (
        `${dito} é o CÓDIGO DE ENTREGA do pedido ${ref} deste cliente (o que veio no resumo). Confirme isso: ele informa esse código ao entregador, só quando o pedido chegar. ` +
        'Se ele também perguntou do pedido, diga a situação pelo statusTexto e pelo acompanhar.'
      );
    case 'deste_telefone':
      return `É o pedido ${ref} deste cliente: diga a situação dele pelo statusTexto e pelo acompanhar, como no "cadê meu pedido".`;
    case 'outro_telefone':
      return (
        `O pedido ${ref} foi feito por outro telefone e o nome confere: diga só a situação dele, pelo statusTexto, sem acrescentar outra coisa. ` +
        'Não mande link, itens, endereço, valores nem o entregador desse pedido. Mudar ou cancelar esse pedido é com a equipe: se o cliente pedir, chame a equipe com o número do pedido.'
      );
    case 'pedir_o_nome':
      return (
        `Não achei o pedido ${ref} neste telefone. Pergunte em nome de quem o pedido foi feito (pode ter sido por outro telefone) e consulte pedidos_do_cliente de novo com o numero e o nome. ` +
        'Não diga se existe ou não um pedido com esse número, nem fale de outro pedido deste telefone como se fosse esse.'
      );
    case 'nome_nao_confere':
      return (
        `Não achei o pedido ${ref} com esse nome. Peça para o cliente conferir o número (o que veio no resumo do pedido ou na página do pedido); se ele insistir, chame a equipe com o número e o nome que ele disse. ` +
        'Não diga se existe ou não um pedido com esse número, nem fale de outro pedido deste telefone como se fosse esse.'
      );
    default:
      return 'Não entendi o número do pedido. Peça o número que veio no resumo do pedido ou na página do pedido.';
  }
}
