// A REGRA DE CADA APLICATIVO PARA CONTESTAR UM CANCELAMENTO (protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-9), num lugar só, com a
// fonte e o dia em que foi lida. Quem contesta é a pessoa, no Portal ou no aplicativo: aqui só se conta o prazo.
//
// iFood: até 7 dias depois do cancelamento; a resposta vem em até 72 horas, e o dinheiro, em até 48 horas depois do aceite. Não se contesta o
// pedido que a loja não confirmou, o acordo que ela aceitou ou não respondeu, nem o cancelamento que já devolve sozinho.
// 99: 72 horas (eram 7 dias) desde 07/08/2026. A página dela fala do pedido finalizado, e não do cancelado: a conta sai do cancelamento, que é o
// menor dos dois prazos. Em quanto tempo ela responde, a página não diz.

export type CanalQueContesta = 'ifood' | '99food';
/** Na trilha: o aplicativo aceitou o código que o cliente deu na entrega. */
export const ENTREGUE_COM_CODIGO = 'entregue_com_codigo';

export const CANAIS_QUE_CONTESTAM: readonly CanalQueContesta[] = ['ifood', '99food'];

type Regra = {
  /** Quantas horas depois do cancelamento ainda se contesta. */
  horas: number;
  /** Em quantos dias o aplicativo responde. Nulo: ele não diz. */
  respostaEmDias: number | null;
  /** Aceita a contestação, em quantas horas o dinheiro volta. Nulo: ele não diz. */
  dinheiroEmHoras: number | null;
  /** O que a loja lê ao lado do prazo. */
  deOnde: string;
  fonte: string;
  lidaEm: string;
};

export const REGRA_DA_CONTESTACAO: Readonly<Record<CanalQueContesta, Regra>> = {
  ifood: {
    horas: 7 * 24, respostaEmDias: 3, dinheiroEmHoras: 48, deOnde: 'O iFood dá 7 dias, contados do cancelamento.', fonte: 'https://blog-parceiros.ifood.com.br/contestacao-cancelamento/', lidaEm: '2026-12-30',
  },
  '99food': {
    horas: 72, respostaEmDias: null, dinheiroEmHoras: null, deOnde: 'A 99 dá 72 horas. O prazo certo de cada pedido está no portal dela, em "Regras de Contestação".',
    fonte: 'https://99app.com/99food/restaurantes/guias/notificacao-de-alteracao-no-prazo-de-contestacao-pos-venda/', lidaEm: '2026-12-30',
  },
};

const HORA = 3_600_000;
/** O último instante em que o aplicativo ainda aceita a contestação. */
export const prazoParaContestar = (canal: CanalQueContesta, canceladoEm: Date): Date => new Date(canceladoEm.getTime() + REGRA_DA_CONTESTACAO[canal].horas * HORA);

/** O cancelamento mais antigo que ainda pode estar na lista: 90 dias, os mesmos da soma. */
export const DIAS_DA_LISTA = 90;
