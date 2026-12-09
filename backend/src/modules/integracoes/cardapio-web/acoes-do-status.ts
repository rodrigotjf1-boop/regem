// O QUE O REGEM DIZ AO CARDÁPIO WEB EM CADA ETAPA DO PEDIDO (INT-R1-13, auditoria de Integrações, 28/11/2026).
//
// O vocabulário é o da documentação oficial (docs.cardapioweb.com › Pedidos):
//   start_preparation — "Iniciar preparação (agendamento)": o agendado sai de scheduled_confirmed para confirmed (INT-R1-78);
//   ready     — "Pedido preparado": a cozinha terminou; o pedido NÃO está liberado para retirada nem saiu (confirmed → ready).
//               É o nome da ETAPA no Regem; a OPERAÇÃO na API chama-se `prepared` (`operacaoDoCardapioWeb`, INT-R1-71);
//   dispatch  — "Despachar pedido": libera a retirada (waiting_to_catch) ou a saída para entrega (released);
//   delivered — "Pedido entregue": só o delivery que já está released;
//   finalize  — "Finalizar pedido": estado final.
// Antes o Regem mandava `ready` no despacho (o pedido nunca chegava a "saiu para entrega" no Cardápio Web) e mandava
// `ready` na retirada pronta (o cliente não via "pronto para retirar"); o `delivered` de um pedido que lá ainda não estava
// released era recusado. A sequência sai daqui, numa função só, e o DeliveryService manda NA ORDEM.

export type AcaoCardapioWeb = 'confirm' | 'start_preparation' | 'ready' | 'dispatch' | 'delivered' | 'finalize' | 'cancel';

/**
 * A OPERAÇÃO da API do Cardápio Web para cada ação do Regem — o último pedaço de `POST /api/partner/v1/orders/{order_id}/…`,
 * conferido página a página em docs.cardapioweb.com › Pedidos (lido em 09/12/2026): Aceitar pedido = `confirm`; Iniciar
 * preparação (agendamento) = `start_preparation`; Pedido preparado = `prepared`; Despachar pedido = `dispatch`; Pedido
 * entregue = `delivered`; Finalizar pedido = `finalize`; Cancelar pedido = `cancel`.
 *
 * INT-R1-71 (auditoria de Integrações R1, d8e23ffe): o caminho era montado com o nome da ETAPA — `POST /orders/481/ready`, uma
 * operação que a API não tem (404) —, e o pedido ficava `confirmed` lá enquanto o Regem o dava por pronto; a retirada pronta
 * mandava o mesmo `ready` antes do `dispatch`. O nome da etapa (`ready`, o que a linha do tempo e o servidor da loja usam)
 * fica; o caminho sai só daqui.
 */
const OPERACAO_DO_CARDAPIO_WEB: Readonly<Record<AcaoCardapioWeb, string>> = {
  confirm: 'confirm',
  start_preparation: 'start_preparation',
  ready: 'prepared',
  dispatch: 'dispatch',
  delivered: 'delivered',
  finalize: 'finalize',
  cancel: 'cancel',
};

/** A operação da API para a ação; `null` = ação que o Cardápio Web não tem (nada sai). */
export function operacaoDoCardapioWeb(acao: string): string | null {
  return Object.prototype.hasOwnProperty.call(OPERACAO_DO_CARDAPIO_WEB, acao)
    ? OPERACAO_DO_CARDAPIO_WEB[acao as AcaoCardapioWeb]
    : null;
}

/**
 * O pedido do Cardápio Web é AGENDADO lá? O agendado é aceito para `scheduled_confirmed` ("Aceitar pedido": "Pedidos agendados
 * irão para o status scheduled_confirmed") e só chega a `confirmed` — de onde sai o "Pedido preparado" — por "Iniciar
 * preparação". O Regem guarda o início da janela em `agendamento` (`agendamentoCardapioWeb`, INT-R2-03); o bruto confirma.
 */
export function agendadoNoCardapioWeb(row: { agendamento?: unknown; raw?: unknown } | null | undefined): boolean {
  if (!row) return false;
  if (row.agendamento != null && String(row.agendamento) !== '') return true;
  const raw = row.raw as { order_timing?: unknown } | null | undefined;
  return String(raw?.order_timing ?? '').trim().toLowerCase() === 'scheduled';
}

/**
 * As ações a mandar, na ordem, quando o pedido do Cardápio Web sai de `anterior` e chega a `novo` no Regem.
 * `tipo` = 'retirada' (inclui consumo no local) ou entrega. Etapa que o Regem pulou (despacho direto de um pedido ainda
 * em produção) leva as ações que faltaram antes, porque o Cardápio Web só aceita a transição do estado vizinho.
 * `agendado` (INT-R1-78): o pedido agendado no Cardápio Web está em `scheduled_confirmed` até "Iniciar preparação" — o
 * "Pedido preparado" exige `confirmed`. Antes do primeiro `ready` vai o `start_preparation`; o serviço do canal só o manda
 * se o pedido ainda estiver em `scheduled_confirmed` lá (a repetição não duplica a operação).
 */
export function acoesDoCardapioWeb(
  tipo: string | null | undefined,
  anterior: string | null | undefined,
  novo: string,
  agendado = false,
): AcaoCardapioWeb[] {
  const acoes = acoesSemOAgendamento(tipo, anterior, novo);
  if (!agendado) return acoes;
  const i = acoes.indexOf('ready');
  return i < 0 ? acoes : [...acoes.slice(0, i), 'start_preparation', ...acoes.slice(i)];
}

function acoesSemOAgendamento(tipo: string | null | undefined, anterior: string | null | undefined, novo: string): AcaoCardapioWeb[] {
  const retirada = tipo === 'retirada';
  const jaPronto = anterior === 'pronto';
  const jaSaiu = anterior === 'despachado' || anterior === 'entregue';
  if (retirada) {
    // Pronto na retirada = o cliente já pode buscar: preparado E liberado.
    if (novo === 'pronto') return ['ready', 'dispatch'];
    if (novo === 'concluido') return ['finalize'];
    return [];
  }
  if (novo === 'pronto') return ['ready'];
  if (novo === 'despachado') return jaPronto ? ['dispatch'] : ['ready', 'dispatch'];
  if (novo === 'concluido') {
    if (jaSaiu) return ['delivered'];
    return jaPronto ? ['dispatch', 'delivered'] : ['ready', 'dispatch', 'delivered'];
  }
  return [];
}
