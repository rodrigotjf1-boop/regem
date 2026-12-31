/* eslint-disable @typescript-eslint/no-explicit-any */

// (Sem importar o `robo-mudanca.ts`: ele importa daqui — os dois auxiliares abaixo são os mesmos de lá.)
const r2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const noPedido = (numero: string | null | undefined) => (numero ? `pedido nº ${numero}` : 'pedido');

// O ROBÔ PÕE ITEM NO PEDIDO JÁ PAGO NO PIX (mig 373; pedido do dono de 06/11/2026). As regras puras: a validade do Pix, os
// textos que o cliente e a equipe leem e o que cada situação quer dizer. Quem gera, acompanha e aplica é o
// `adicional-pix.service.ts`; quem oferece é o robô (`robo-pedido.service.ts`, pela conferência da mudança).

/**
 * O Pix do adicional vale 10 minutos, o MESMO prazo do Pix do pedido (que o cliente paga sem problema). Nasceu com 5 (o dono,
 * 06/11: "informar ao cliente que ele tem 5 min para pagar, se não o link expira"), mas no teste real de 27/11 o código
 * venceu antes de o cliente conseguir pagar (copiar, abrir o banco e confirmar leva 3 a 6 min; às 5 min a rotina cancela o
 * Pix no gateway) — o dono, 28/11: "o pix dizia 5 min só que já era criado e expirava, não dando para realizar o pagamento".
 * No Mercado Pago, este prazo NÃO vai como vencimento: o MP só garante o Pix de 30 min a 30 dias, e com 5 min a cobrança
 * parou de receber com 1 minuto de vida ("o banco recebedor está com problema" — ERR-653). O MP recebe o mínimo dele
 * (`vencimentoNoMP`, em `common/mercadopago.ts`), e quem fecha no prazo é a rotina daqui, que cancela o Pix ao vencer.
 */
export const VALIDADE_DO_PIX_DO_ADICIONAL_MIN = 10;
/**
 * Depois de vencido, a Rede (que não deixa cancelar o QR) ainda é conferida por este tempo: pagou tarde, devolve. A janela não
 * fecha sem um DESFECHO (FIN-R6-01, rodada 6 do Financeiro): o vencido só sai da conferência depois de uma consulta que RESPONDEU
 * com a janela já fechada — a que não chegou à vez (a fila cheia de outra loja) ou falhou (o gateway fora do ar) ainda é feita.
 */
export const CONFERIR_DEPOIS_DE_VENCIDO_MIN = 30;
/**
 * A consulta ao gateway que FALHOU (fora do ar, sem token) volta à vez depois deste tempo, nunca mais (FIN-R6-01): a linha vai para
 * o fim da fila e, até lá, a condição do pulo no `where` a deixa de fora (V84) — 30 Pix de uma loja com o gateway fora do ar não
 * ocupam mais a volta inteira das outras lojas.
 */
export const ESPERA_DEPOIS_DA_FALHA_DA_CONSULTA_S = 60;
/** O começo do `erro` que marca "a última consulta ao gateway falhou" (o pulo da espera; some na consulta que responde). */
export const MARCA_DA_FALHA_DA_CONSULTA = 'a consulta ao gateway falhou';
/** O estorno do adicional que não entrou: 3 tentativas; na 3ª falha, caso URGENTE no Atendimento (devolver à mão). */
export const TENTATIVAS_DO_ESTORNO_DO_ADICIONAL = 3;

/** As situações em que o Pix do adicional está ABERTO: o alerta da Central fica até sair delas. */
export const SITUACOES_ABERTAS = ['aguardando', 'pago', 'pedido_a_loja'] as const;
export type SituacaoDoAdicional =
  | 'aguardando'
  | 'pago'
  | 'pedido_a_loja'
  | 'aplicado'
  | 'expirado'
  | 'estornar'
  | 'estornando'
  | 'estornado'
  | 'falhou';

const valor = (v: number) => `R$ ${r2(v).toFixed(2).replace('.', ',')}`;
const maiusculo = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Os botões da conferência pelo Pix. */
export const OPCAO_MANDAR_PIX = 'Mandar o Pix';

/**
 * C9 (RE-2, protótipo `mockups/regem-retirada-entrega.html`): o Pix da TAXA DE ENTREGA da retirada já paga no Pix que vira
 * entrega. A descrição dele é "entrega na Rua Ipê, 45" — a do item sempre começa pela quantidade ("1x Coca lata",
 * `descricaoDoQueEntra`) —, e é por ela que cada texto (a conferência, o código, o pago, o vencido, o alerta, o estorno)
 * escolhe a versão da entrega.
 */
export const ehPixDaEntrega = (descricao: unknown) => String(descricao ?? '').startsWith('entrega');

/**
 * C14 P1b (FP-2, FP-7b — `mockups/regem-forma-pagamento-cpf.html`): o Pix AGORA do que falta pagar (ou de uma parte) do pedido
 * pago na entrega. A descrição dele começa por "pagamento" ("pagamento: tudo no Pix", "pagamento: Pix R$ 20,00 +
 * Dinheiro R$ 25,00") — é por ela que cada texto escolhe a versão do pagamento. Sem pagar: o pedido continua como estava.
 */
export const ehPixDoPagamento = (descricao: unknown) => String(descricao ?? '').startsWith('pagamento');
/** "tudo no Pix" ou a forma nova inteira, sem o "pagamento: " da frente. */
const formaDoPix = (descricao: unknown) => String(descricao ?? '').replace(/^pagamento:\s*/, '');
const tudoNoPix = (descricao: unknown) => formaDoPix(descricao) === 'tudo no Pix';

/** "do item novo", "da taxa de entrega" ou "do pagamento" — o que os casos do estorno e o gateway dizem do Pix. */
export const doQueOPixPaga = (descricao: unknown) =>
  ehPixDoPagamento(descricao) ? 'do pagamento' : ehPixDaEntrega(descricao) ? 'da taxa de entrega' : 'do item novo';

/**
 * A conferência da mudança no pedido já pago: as linhas da mudança (o cabeçalho de sempre) e o aviso do Pix — o valor, os
 * 5 minutos e o que acontece se não pagar ("o pedido pode sair sem o item", palavras do dono). Na entrega (C9): sem
 * pagar, o pedido continua para retirar.
 */
export function avisoDoPixNaConferencia(diferenca: number, o: { entrega?: boolean } = {}): string {
  if (o.entrega)
    return [
      `O pedido já foi pago no Pix. Para virar entrega, eu te mando um Pix da taxa de ${valor(diferenca)}.`,
      `Ele vale ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos: se não for pago a tempo, o código expira e o pedido continua para retirar.`,
    ].join('\n');
  return [
    `Este pedido já foi pago no Pix. Para pôr o item, eu te mando um Pix de ${valor(diferenca)}.`,
    `Ele vale ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos: se não for pago a tempo, o código expira e o pedido pode sair sem o item.`,
  ].join('\n');
}

/** A mensagem que vai com o código (o código vai SOZINHO na mensagem seguinte, para copiar com um toque). */
export function textoDoPix(numero: string | null, descricao: string, diferenca: number, linhaDaTrava = ''): string {
  if (ehPixDoPagamento(descricao))
    return [
      `Aqui está o Pix de ${valor(diferenca)} do ${noPedido(numero)} 👇`,
      `Vale por ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos. Assim que o pagamento cair, eu te aviso aqui.`,
      'Se não for pago a tempo, o código expira e o pedido continua como estava, para pagar na entrega.',
      ...(linhaDaTrava ? [linhaDaTrava] : []),
    ].join('\n');
  if (ehPixDaEntrega(descricao))
    return [
      `Aqui está o Pix de ${valor(diferenca)} da entrega do ${noPedido(numero)} 👇`,
      `Vale por ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos. Assim que o pagamento cair, o pedido vira entrega e eu te aviso aqui.`,
      'Se não for pago a tempo, o código expira e o pedido continua para retirar.',
    ].join('\n');
  return [
    `Aqui está o Pix de ${valor(diferenca)} para pôr ${descricao} no ${noPedido(numero)} 👇`,
    `Vale por ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos. Assim que o pagamento cair, o item entra no pedido e eu te aviso aqui.`,
    'Se não for pago a tempo, o código expira e o pedido pode sair sem o item.',
  ].join('\n');
}

/** Pago e a mudança entrou (loja sem servidor ligado: a nuvem aplicou). */
export function textoDoPagoAplicado(numero: string | null, descricao: string, total: number): string {
  if (ehPixDoPagamento(descricao))
    return tudoNoPix(descricao)
      ? `✅ Pix recebido! O ${noPedido(numero)} está pago: o entregador não cobra nada.`
      : `✅ Pix recebido! O pagamento do ${noPedido(numero)} agora é ${formaDoPix(descricao)}.`;
  if (ehPixDaEntrega(descricao)) return `✅ Pagamento recebido! O ${noPedido(numero)} agora é ${descricao}.\nTotal: ${valor(total)}.`;
  return `✅ Pagamento recebido! ${maiusculo(descricao)} entrou no ${noPedido(numero)}.\nTotal: ${valor(total)}.`;
}

/** Pago e a mudança foi ao servidor da loja (ele aplica; a confirmação vem depois). */
export function textoDoPagoPedido(numero: string | null, descricao: string): string {
  if (ehPixDoPagamento(descricao)) return `✅ Pix recebido! Pedi à loja para registrar o pagamento do ${noPedido(numero)} ⏳ Te confirmo aqui em instantes.`;
  if (ehPixDaEntrega(descricao)) return `✅ Pagamento recebido! Pedi à loja para o ${noPedido(numero)} virar ${descricao} ⏳ Te confirmo aqui em instantes.`;
  return `✅ Pagamento recebido! Pedi à loja para pôr ${descricao} no ${noPedido(numero)} ⏳ Te confirmo aqui em instantes.`;
}

/** O servidor da loja confirmou a mudança paga. */
export function textoDaLojaConfirmou(numero: string | null, descricao: string, total: number | null): string {
  const totalNovo = total != null ? `\nTotal: ${valor(total)}.` : '';
  if (ehPixDoPagamento(descricao))
    return tudoNoPix(descricao)
      ? `✅ A loja confirmou: o ${noPedido(numero)} está pago, e o entregador não cobra nada.`
      : `✅ A loja confirmou: o pagamento do ${noPedido(numero)} agora é ${formaDoPix(descricao)}.`;
  if (ehPixDaEntrega(descricao)) return `✅ A loja confirmou: o ${noPedido(numero)} agora é ${descricao}.${totalNovo}`;
  return `✅ A loja confirmou: ${descricao} entrou no ${noPedido(numero)}.${totalNovo}`;
}

/** O Pix venceu sem pagamento: o pedido segue como estava. */
export function textoDoVencido(numero: string | null, descricao: string): string {
  if (ehPixDoPagamento(descricao))
    return `O Pix do ${noPedido(numero)} expirou sem pagamento, e o pedido continua como estava, para pagar na entrega. Se ainda quiser pagar no Pix, é só me dizer.`;
  if (ehPixDaEntrega(descricao))
    return `O Pix da entrega do ${noPedido(numero)} expirou sem pagamento, e o pedido continua para retirar. Se ainda quiser a entrega, é só me dizer.`;
  return `O Pix para pôr ${descricao} no ${noPedido(numero)} expirou sem pagamento, e o pedido segue como estava. Se ainda quiser o item, é só me dizer.`;
}

/**
 * Pago, mas o item não entrou (o pedido já tinha saído, a loja recusou, não respondeu): o valor volta sozinho, como no
 * cancelamento (`texto-do-estorno.ts` da tela, mig 372).
 */
export function textoDoNaoEntrou(numero: string | null, descricao: string, diferenca: number): string {
  return [
    ehPixDoPagamento(descricao)
      ? `Recebi o Pix de ${valor(diferenca)}, mas não deu para registrar o pagamento do ${noPedido(numero)} agora: ele segue para pagar na entrega, como estava.`
      : ehPixDaEntrega(descricao)
        ? `Recebi o Pix de ${valor(diferenca)}, mas não deu para o ${noPedido(numero)} virar entrega agora.`
        : `Recebi o Pix de ${valor(diferenca)}, mas não deu para pôr ${descricao} no ${noPedido(numero)} (o pedido já estava saindo).`,
    'O valor será devolvido automaticamente para a mesma conta, pela instituição financeira — costuma cair em poucos minutos.',
  ].join('\n');
}

/** O alerta da Central (fora da fila): o que a equipe lê enquanto o Pix do adicional está aberto. */
export function textoDoAlerta(a: { numero: string | null; descricao: string; valor: number; situacao: string }): string {
  const n = a.numero ? `#${a.numero}` : '';
  if (ehPixDoPagamento(a.descricao))
    return a.situacao === 'aguardando'
      ? `Pedido ${n}: o cliente vai pagar ${valor(a.valor)} no Pix agora e o robô espera o pagamento. Segure o pedido: não despache até o pagamento cair (sem pagar, ele segue como estava).`
      : `Pedido ${n}: o Pix de ${valor(a.valor)} foi pago — o pagamento do pedido está mudando (a via "PEDIDO ALTERADO" diz o que cobrar).`;
  if (ehPixDaEntrega(a.descricao))
    return a.situacao === 'aguardando'
      ? `Pedido ${n}: a retirada vai virar ${a.descricao} e o robô espera o Pix da taxa (${valor(a.valor)}). Segure o pedido: não libere até a conclusão.`
      : `Pedido ${n}: o Pix da taxa de entrega (${valor(a.valor)}) foi pago — a mudança está entrando. Segure o pedido até a via "PEDIDO ALTERADO" sair.`;
  if (a.situacao === 'aguardando')
    return `Pedido ${n}: o robô está pondo ${a.descricao} (${valor(a.valor)}) e espera o Pix do cliente. Segure o pedido: não libere até a conclusão.`;
  return `Pedido ${n}: o Pix de ${a.descricao} (${valor(a.valor)}) foi pago — a mudança está entrando. Segure o pedido até a via "PEDIDO ALTERADO" sair.`;
}

/** O Pix que a equipe e o atendente ainda precisam enxergar no pedido: o aberto e o que fechou há pouco (o cliente diz "Pix enviado"). */
export const MINUTOS_DO_PIX_FECHADO_PARA_O_ATENDENTE = 30;

/**
 * O PIX DO PEDIDO COMO O ATENDENTE O LÊ (a noite de 30/12/2026, ERR-2133): a cliente escreveu "Pix enviado", o atendente consultou o
 * pedido, viu "pagar na entrega" e nada do Pix que ele mesmo tinha mandado — e perguntou de novo como ela queria pagar. O estado do Pix
 * vai junto do pedido, com o que dizer em cada caso. `null` = nada a dizer. `hora` = até quando ele vale (ou quando venceu).
 */
export function pixDoPedidoParaOAtendente(x: { situacao: string; descricao: string; valor: number; hora: string } | null | undefined): string | null {
  if (!x) return null;
  const pix = `Pix de ${valor(x.valor)} ${doQueOPixPaga(x.descricao)}`;
  switch (x.situacao) {
    case 'aguardando':
      return (
        `O ${pix} já foi mandado ao cliente, vale até ${x.hora} e ainda não caiu aqui. Se ele diz que pagou (ou "Pix enviado"): agradeça e diga que, ` +
        'assim que o pagamento cair, a confirmação chega nesta conversa; não diga que deu errado, não peça para pagar de novo e não pergunte a forma de pagamento. ' +
        'Quer o código de novo: mexer_no_pedido com acao = pedido_pagamento e observacao = "pix" (vai o MESMO código). ' +
        'Desistiu do Pix (vai pagar como estava): acao = desistir_da_mudanca.'
      );
    case 'pago':
    case 'pedido_a_loja':
      return `O ${pix} já caiu e a loja está registrando agora: diga que o pagamento foi recebido e que a confirmação chega aqui em instantes. Não peça outro pagamento.`;
    case 'estornar':
    case 'estornando':
    case 'estornado':
      return (
        `O cliente pagou o ${pix}, mas não deu para registrar no pedido (ele já estava saindo, ou o código tinha vencido): o valor volta sozinho para a mesma conta. ` +
        'O pedido continua com o pagamento de antes. Não peça outro Pix.'
      );
    case 'expirado':
      return (
        `O último ${pix} venceu (${x.hora}) sem o pagamento cair. Se ele diz que pagou, peça o comprovante aqui mesmo; o que for pago depois de vencido volta sozinho. ` +
        'Se ainda quer pagar no Pix e o pedido não saiu da loja: mexer_no_pedido com acao = pedido_pagamento e observacao = "pix" manda outro código.'
      );
    default:
      return null;
  }
}

/** O caso URGENTE quando o estorno do adicional não sai (a loja devolve à mão). */
export function textoDoCasoDoEstorno(a: { numero: string | null; descricao: string; valor: number; gateway: string; motivo: string }): string {
  const nome = ({ mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' } as Record<string, string>)[a.gateway] ?? a.gateway;
  const doQue = doQueOPixPaga(a.descricao);
  return (
    `O estorno do Pix ${doQue} do pedido #${a.numero ?? ''} (${a.descricao}, ${valor(a.valor)}) não saiu: devolva o valor ao ` +
    `cliente pelo app do ${nome}. Motivo do ${nome}: ${a.motivo}`
  );
}

/** A descrição curta do que entra ("1x Coca lata"), para o alerta e as mensagens. */
export function descricaoDoQueEntra(op: any): string {
  // C14 P1b: o Pix do pagamento — "pagamento: tudo no Pix" ou a forma nova inteira (`ehPixDoPagamento`).
  if (op?.tipo === 'forma') return `pagamento: ${!Array.isArray(op?.partes) || op.partes.length === 0 ? 'tudo no Pix' : String(op?.para ?? '')}`;
  // C9 (RE-2): a retirada que vira entrega — "entrega na Rua Ipê, 45" (`ehPixDaEntrega`).
  if (op?.tipo === 'endereco' && op?.virarEntrega === true) {
    const onde = [op?.para?.rua, op?.para?.numero].filter((x: unknown) => x && String(x).trim()).join(', ');
    return onde ? `entrega na ${onde}` : 'entrega';
  }
  const e = op?.entra;
  if (!e) return 'o item';
  const q = String(Number(e.quantidade) || 1).replace('.', ',');
  return `${q}x ${String(e.descricao ?? 'item')}`;
}
