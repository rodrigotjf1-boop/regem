// O PRAZO DO ESTORNO DO PIX (06/11/2026, pedido do dono: "verificar até quando o cancelamento pode ser feito e gerar o
// estorno"). O Pix só aceita devolução até 90 DIAS depois do pagamento — Regulamento do Pix (Resolução BCB nº 103/2021: a
// devolução tem de ser iniciada em até 90 dias da transação original); o PagBank diz o mesmo na documentação oficial
// ("prazo máximo de 90 dias para devolução de uma cobrança com Pix, após sua autorização"); o Mercado Pago aceita reembolso
// até 180 dias em geral, mas o Pix segue a regra do Banco Central. A Rede (Pix) também.
//
// Regra única, dos dois lados: o CANCELAMENTO da loja trava 1 dia antes do fim (89 dias — a rotina da nuvem pede o estorno
// no minuto seguinte); a ROTINA do estorno (`cardapio/estorno-pix.service.ts`) não tenta depois dos 90 e chama uma pessoa.

export const PRAZO_DEVOLUCAO_PIX_DIAS = 90;
export const PRAZO_CANCELAR_PAGO_PIX_DIAS = 89;
const DIA_MS = 86_400_000;

export const GATEWAYS_DO_PIX = ['mercadopago', 'pagseguro', 'rede'] as const;

/**
 * Dias que se espera o desfecho de um estorno EM PROCESSAMENTO no provedor (a Rede fecha em D+1) antes de passar o caso a uma
 * pessoa — a fila do estorno, a do Pix do adicional e a conciliação do Mister usam o mesmo prazo (rodada 3 do Financeiro).
 */
export const PRAZO_DO_DESFECHO_DIAS = 3;

const NOME_DO_GATEWAY: Record<string, string> = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' };

/**
 * O caso urgente do estorno que ficou sem desfecho no prazo (a fila do estorno e a do Pix do adicional). `doQue` = "do Pix do
 * pedido #12 (R$ 25,00)". O artigo segue o gateway: "à Rede … ela", "ao Mercado Pago … ele".
 */
export function mensagemSemDesfecho(doQue: string, provedor: string, protocolo: string): string {
  const nome = NOME_DO_GATEWAY[provedor] ?? provedor;
  const a = provedor === 'rede' ? { ao: 'à', do: 'da', ele: 'ela' } : { ao: 'ao', do: 'do', ele: 'ele' };
  return (
    `O estorno ${doQue} foi pedido ${a.ao} ${nome}, mas ${a.ele} não confirmou a devolução em ${PRAZO_DO_DESFECHO_DIAS} dias: ` +
    `confira no portal ${a.do} ${nome} se o dinheiro voltou ao cliente e, se não voltou, devolva pelo app ${a.do} ${nome}. ` +
    `Protocolo da devolução: ${protocolo}`
  );
}

/**
 * ESTORNO A CONFIRMAR (FIN-R5-04, rodada 6 do Financeiro): as tentativas do estorno acabaram e as consultas "já foi devolvido?"
 * também — sem RESPOSTA do provedor. Não é "falhou": o pedido de estorno pode ter sido aceito com a resposta perdida (o PagBank
 * aceitou os dois de R$ 10 e o caso mandava devolver à mão). A linha fica esperando a CONFIRMAÇÃO — a rotina só LÊ, a cada 5 min,
 * nunca pede o estorno de novo (a loja pode ter devolvido à mão) — e o caso manda conferir ANTES de qualquer devolução à mão.
 * A marca é a contagem: `tentativas` ≥ o limite + 2 (as 2 voltas a mais da consulta) e sem protocolo.
 */
export const VOLTAS_DA_CONSULTA_DEPOIS_DAS_TENTATIVAS = 2;
export const RELER_A_CONFIRMACAO_MIN = 5;
/** As tentativas do estorno do Pix do pedido (a fila `pedido_estorno`); na última, o caso urgente. */
export const TENTATIVAS_DO_ESTORNO_DO_PIX = 3;
/** A marca do estorno do pedido A CONFIRMAR (a fila e a conciliação do Mister leem a mesma — V74). */
export const A_CONFIRMAR_DO_ESTORNO = TENTATIVAS_DO_ESTORNO_DO_PIX + VOLTAS_DA_CONSULTA_DEPOIS_DAS_TENTATIVAS;

const artigos = (provedor: string) =>
  provedor === 'rede' ? { o: 'a', ao: 'à', do: 'da', ele: 'ela' } : { o: 'o', ao: 'ao', do: 'do', ele: 'ele' };
/** "R$ 12,00" com espaço comum (o `toLocaleString` põe o espaço que não quebra — o caso e o teste leem o texto como ele é). */
export const emReais = (v: number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
const reais = emReais;

/** O caso URGENTE do estorno sem resposta: conferir antes de devolver à mão. `doQue` = "do Pix do pedido #12 (R$ 25,00)". */
export function mensagemEstornoAConfirmar(doQue: string, provedor: string, motivo: string): string {
  const nome = NOME_DO_GATEWAY[provedor] ?? provedor;
  const a = artigos(provedor);
  return (
    `Não deu para confirmar se o estorno ${doQue} saiu: ${a.o} ${nome} não respondeu às consultas. ANTES de devolver à mão, confira ` +
    `no app ${a.do} ${nome} se a devolução já aparece — se aparece, não devolva de novo. O Regem continua conferindo e avisa aqui ` +
    `quando ${a.o} ${nome} responder. Último erro: ${motivo}`
  );
}

/** A confirmação chegou: o estorno SAIU (o caso anterior mandava conferir) — nada a devolver à mão. */
export function mensagemEstornoConfirmado(doQue: string, provedor: string, devolvido: number | null): string {
  const nome = NOME_DO_GATEWAY[provedor] ?? provedor;
  const a = artigos(provedor);
  const quanto = devolvido != null ? `${a.o} ${nome} devolveu ${reais(devolvido)} ao cliente` : `${a.o} ${nome} confirmou a devolução`;
  return `Confirmado: o estorno ${doQue} saiu — ${quanto}. Não devolva à mão.`;
}

/** A confirmação chegou: o estorno NÃO saiu (o provedor respondeu que não há devolução). */
export function mensagemEstornoNaoSaiu(doQue: string, provedor: string): string {
  const nome = NOME_DO_GATEWAY[provedor] ?? provedor;
  const a = artigos(provedor);
  return (
    `Confirmado: o estorno ${doQue} NÃO saiu — ${a.o} ${nome} respondeu que a devolução não aparece. Se ainda não devolveu à mão, ` +
    `devolva o valor ao cliente pelo app ${a.do} ${nome}.`
  );
}

/** O pedido foi pago ONLINE (Pix aprovado por um gateway) — o que o cancelamento tem de estornar (fora encomenda com sinal). */
export function pagoNoPixOnline(p: {
  pago?: boolean | null;
  statusPagamento?: string | null;
  gatewayPaymentId?: string | null;
  gatewayProvider?: string | null;
  sinalStatus?: string | null;
}): boolean {
  return (
    !!p.pago &&
    p.statusPagamento === 'aprovado' &&
    !!p.gatewayPaymentId &&
    (GATEWAYS_DO_PIX as readonly string[]).includes(String(p.gatewayProvider)) &&
    !p.sinalStatus
  );
}

/** Quantos dias desde o pagamento (o pedido do cardápio é pago na hora: o Pix vence em 10 min — vale a criação). */
export function diasDesdeOPagamento(criadoEm: Date | string, agora = new Date()): number {
  return (agora.getTime() - new Date(criadoEm).getTime()) / DIA_MS;
}

/** A loja ainda pode cancelar o pedido pago no Pix (com o estorno garantido)? */
export function podeCancelarPagoNoPix(criadoEm: Date | string, agora = new Date()): boolean {
  return diasDesdeOPagamento(criadoEm, agora) <= PRAZO_CANCELAR_PAGO_PIX_DIAS;
}

export const MENSAGEM_PRAZO_DO_PIX =
  `Não dá mais para cancelar este pedido: ele foi pago no Pix há mais de ${PRAZO_CANCELAR_PAGO_PIX_DIAS} dias e o Pix só aceita ` +
  `devolver o valor até ${PRAZO_DEVOLUCAO_PIX_DIAS} dias depois do pagamento (regra do Banco Central). ` +
  'Se precisar devolver, combine com o cliente e devolva pelo app do banco ou do gateway.';
