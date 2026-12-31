// A TELA LIMPA DO ATENDIMENTO (protótipo `mockups/regem-atendimento-limpo.html`, desenho do dono de 30/12/2026): a fila simples à esquerda, a conversa
// ocupando a tela, e o resto em gavetas que abrem ao tocar. Aqui, o que as peças combinam entre si.

/** O que a tela passa a cada conversa do caso (WhatsApp, chat do iFood e da 99, Direct, Messenger). */
export type ConversaNaTela = {
  /** A conversa ocupa a altura do painel: as mensagens rolam por dentro e a barra de escrever fica embaixo, sempre à vista. */
  cheia?: boolean;
  /** O texto que a pessoa já tinha começado neste caso (fica na memória da tela enquanto ela troca de caso). */
  textoGuardado?: string;
  aoMudarTexto?: (texto: string) => void;
  /** Chamado antes de mandar: assume o caso que ninguém pegou. `false` = outra pessoa pegou, nada sai e o texto fica. */
  antesDeEnviar?: () => Promise<boolean>;
  /** Só com o entregador na rua: "Encaminhar" na mensagem do cliente abre a gaveta do entregador com o texto para a pessoa conferir. */
  aoEncaminhar?: (texto: string) => void;
};

/** As gavetas da faixa de contexto do caso. */
export type GavetaDoCaso = 'problema' | 'pedido' | 'entregador';

/** O pedido ligado ao caso, como `GET /atendimento/:id/pedido` devolve (`backend/src/modules/atendimento/pedido-do-caso.service.ts`). */
export type PedidoDoCaso = {
  id: string;
  numero: string | null;
  canal: string;
  tipo: string;
  situacao: string;
  agendadoPara: string | null;
  recebidoEm: string;
  previstoPara: string | null;
  prontoEm: string | null;
  saiuEm: string | null;
  entregueEm: string | null;
  canceladoEm: string | null;
  motivoCancelamento: string | null;
  cliente: string | null;
  endereco: string | null;
  referencia: string | null;
  observacao: string | null;
  entregador: string | null;
  itens: { descricao: string; quantidade: number; complementos: string | null; observacao: string | null; valor: number | null; temOpcoes: boolean }[];
  taxaEntrega: number;
  descontos: { rotulo: string; valor: number }[];
  total: number;
  pagamento: { forma: string | null; situacao: 'pago' | 'sem_custo' | 'aguardando' | 'na_entrega'; aReceber: number; trocoPara: number | null };
};
