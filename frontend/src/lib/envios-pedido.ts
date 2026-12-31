// REGISTRO DOS ENVIOS DO PEDIDO — os nomes legíveis do que o Regem manda ao canal e ao cliente a
// cada mudança de status. Usado na linha do tempo do pedido e no aviso de falhas do painel.

export interface EnvioDoPedido {
  id: string;
  destino: string;
  acao: string;
  resultado: 'enviado' | 'falhou' | 'nao_enviado';
  motivo: string | null;
  httpStatus: number | null;
  servidor?: 'nuvem' | 'loja';
  criadoEm: string;
}

const CANAL: Record<string, string> = {
  ifood: 'iFood',
  '99food': '99Food',
  anotaai: 'Anota AI',
  cardapio_web: 'Cardápio Web',
  rappi: 'Rappi',
  keeta: 'Keeta',
};
const CLIENTE: Record<string, string> = {
  cliente_whatsapp: 'cliente, pelo WhatsApp',
  cliente_cardapio: 'cliente, no cardápio',
  nuvem: 'nuvem, para avisar o cliente',
};
// O que foi dito ao CANAL.
const ACAO_CANAL: Record<string, string> = {
  confirm: 'pedido aceito',
  // Cardápio Web: o agendado sai do "agendado e aceito" para "em preparo" antes do pronto (INT-R1-78).
  start_preparation: 'preparo do agendado iniciado',
  ready: 'pedido pronto',
  dispatch: 'saiu para entrega',
  delivered: 'pedido entregue',
  finalize: 'pedido concluído',
  finalizar: 'pedido concluído',
  cancel: 'pedido cancelado',
};
// O aviso mandado ao CLIENTE.
const AVISO: Record<string, string> = {
  confirmado: 'pedido em produção',
  pronto_retirada: 'pronto para retirada',
  saiu_entrega: 'saiu para entrega',
  entregue: 'pedido entregue',
  cancelado: 'pedido cancelado',
  atrasado: 'pedido atrasado',
  codigo_entrega: 'código de entrega',
  chegando: 'entregador chegando',
  sem_contato: 'entregador sem contato',
  // A confirmação ao cliente que respondeu ao "sem contato" (Onda 0, 01/11/2026): "avisei o entregador e a loja".
  sem_contato_resposta: 'resposta recebida, entregador e loja avisados',
  // A pergunta do perfil (mig 665): "Posso guardar um resumo dos seus pedidos?".
  perguntar_perfil: 'pergunta se pode guardar o resumo dos pedidos',
};

// As marcas do SERVIDOR DA LOJA (ERR-1921): não são um envio a alguém — dizem com quem o pedido está, e que a nuvem avisou o canal
// ou o cliente no lugar da loja que ficou sem sinal. O motivo gravado explica, embaixo.
const SERVIDOR_DA_LOJA = 'servidor_da_loja';
const DA_LOJA: Record<string, string> = {
  na_loja: 'Pedido no servidor da loja',
  avisado_pela_loja: 'Aviso em nome da loja',
};

// A marca da entrega que o aplicativo deu por terminada antes de a loja conferir o pagamento (ERR-2110): também não é um envio — é o
// que o canal disse, e o pedido fica "entregue" até o "Finalizar". O motivo gravado explica, embaixo.
const FIM_PELO_CANAL = 'fim_pelo_canal';

export const ehCliente = (destino: string) => destino in CLIENTE;
export const nomeDestino = (destino: string) => CANAL[destino] ?? CLIENTE[destino] ?? destino;
export const nomeAcao = (destino: string, acao: string) =>
  (ehCliente(destino) ? AVISO[acao] : ACAO_CANAL[acao]) ?? acao.replace(/_/g, ' ');

/** "Enviado ao iFood: pedido aceito" · "Falhou ao enviar ao iFood: pedido pronto" · "Não enviado ao…". */
export function fraseEnvio(e: Pick<EnvioDoPedido, 'destino' | 'acao' | 'resultado'>): string {
  if (e.destino === SERVIDOR_DA_LOJA) return DA_LOJA[e.acao] ?? 'Servidor da loja';
  if (e.acao === FIM_PELO_CANAL) return `${nomeDestino(e.destino)} deu a entrega por terminada`;
  const para = `${ehCliente(e.destino) ? 'à' : 'ao'} ${nomeDestino(e.destino)}`.replace('à cliente', 'ao cliente');
  const oQue = nomeAcao(e.destino, e.acao);
  if (e.resultado === 'enviado') return `Enviado ${para}: ${oQue}`;
  if (e.resultado === 'falhou') return `Falhou ao enviar ${para}: ${oQue}`;
  return `Não enviado ${para}: ${oQue}`;
}
