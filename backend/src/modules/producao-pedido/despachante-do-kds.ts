import { BadRequestException } from '@nestjs/common';
import type { SituacaoDaPasta } from '../../common/motofrete';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O "QUEM LEVA?" NO KDS DE DESPACHO (AE-8 — `mockups/regem-acerto-entregador.html`, aprovado em 07/12/2026). O cartão do pedido de
// entrega da loja mostra o que há a receber na porta ("A receber: R$ 55,00 · dinheiro · levar troco R$ 45,00") e, no "Entregue ao
// entregador", o KDS pergunta quem leva: o pedido sai com ele pelo MESMO `despachar` do Painel (a regra do pedido a receber, a
// trava do cliente, a gravação condicional e os avisos). Quem sabe do pedido do canal é o `DeliveryService`, que depende do
// `ProducaoPedidoService` — o contrário seria circular. Então ele se apresenta ao subir (`definirDespachante`, no `onModuleInit`,
// o padrão da previsão de chegada). Sem ele (um teste que monta só a produção), a fila vem sem o "a receber" e o KDS recusa o
// "Quem leva?" antes de gravar.

/**
 * O pedido de entrega da loja ligado à comanda, como o despacho mostra. Sem nome de pessoa (a fila do despacho é lida pela
 * cozinha e pelo Mister como leitura sem dado pessoal): quem leva se escolhe na lista própria (`entregadores`).
 */
export interface EntregaNoDespacho {
  /** A etapa do pedido do canal: confirmado/pronto (pergunta quem leva) ou despachado (já saiu — o QR do entregador). */
  status: string;
  /**
   * O pedido só sai com um entregador escolhido (a MESMA régua do "Despachar" do servidor, `pedeQuemLeva` — V74): não pago e com
   * algo a receber na porta. `false` = pode sair "Sem entregador (de fora)". A loja sem nenhum entregador cadastrado despacha como
   * sempre: a tela sabe pela lista vazia.
   */
  pedeQuemLeva: boolean;
  /**
   * O pedido já tem quem leva: o entregador leu o QR do cupom antes do despacho (a reserva da fila — só ela grava o entregador num
   * pedido que ainda não saiu, e desfazer a reserva limpa os dois juntos). O "Entregue ao entregador" não pergunta: os cartões
   * saem e o pedido segue com quem o reservou, como antes (AE-8). A MESMA régua do "Despachar" do servidor (`exigirQuemLeva`: o
   * pedido com entregador não pede a escolha — V74). Sem o nome: a fila do despacho não leva dado pessoal.
   */
  jaTemQuemLeva: boolean;
  /** O que o entregador recebe na porta (0 = nada: pago antes). */
  aReceber: number;
  /** O troco que a loja manda junto (a nota do cliente menos a parte em dinheiro). */
  troco: number;
  /** As formas na porta, na ordem ("Dinheiro", "Crédito"). */
  formas: string[];
  /** O pedido saiu de graça (o prêmio do plano, o cupom ou o cashback cobriu tudo): "Sem custo", nunca "Pago online". */
  semCusto?: true;
}

/** Um entregador no "Quem leva?": "na loja" (nada em rota) ou "em rota com 2 pedidos (saiu 18:30)". */
export interface EntregadorNoDespacho {
  id: string;
  nome: string;
  emRota: number;
  saiuEm: string | null;
  /** O vínculo do cadastro. O MEI prestador aparece desligado no KDS: o pedido é oferecido a ele pelo Painel (409 se vier). */
  vinculo: string | null;
  /** Só do MEI: está disponível para pedido oferecido (`null` = não é MEI, ou o servidor da loja não falou com a nuvem). */
  disponivel: boolean | null;
  /** A pasta do motofrete (`null` = não li). */
  pasta: SituacaoDaPasta | null;
}

/** O que aconteceu com o pedido do canal depois que o KDS entregou os cartões. */
export interface ResultadoDoDespachoNoKds {
  ok: boolean;
  /** O pedido já tinha saído com este entregador (outra tela, o QR): a mesma intenção, já cumprida. */
  jaFeito?: boolean;
  entregadorNome: string | null;
  code?: string | null;
  erro?: string;
}

export interface DespachanteDoKds {
  /** O "a receber" dos pedidos de entrega da loja das comandas do despacho (uma leitura só). Sem pedido de entrega: fora do mapa. */
  entregasDasComandas(tenantId: string, comandaIds: string[]): Promise<Map<string, EntregaNoDespacho>>;
  /** Os entregadores do "Quem leva?" (os da empresa, com o que está em rota com cada um). */
  entregadores(tenantId: string): Promise<EntregadorNoDespacho[]>;
  /**
   * ANTES de o KDS gravar (V86): o pedido de entrega da comanda que sai agora e as recusas (o pedido a receber sem quem leva, o
   * entregador de outra empresa, a trava do cliente). `null` = nada a despachar por aqui (sem pedido de entrega da loja, ou ele
   * já saiu): o KDS só entrega os cartões.
   */
  conferirQuemLeva(tenantId: string, comandaId: string, entregadorId: string | null): Promise<{ pedidoId: string } | null>;
  /** DEPOIS de o KDS entregar os cartões: o pedido sai com quem leva. Nunca lança: o resultado diz o que foi feito. */
  despacharPeloKds(tenantId: string, pedidoId: string, entregadorId: string | null): Promise<ResultadoDoDespachoNoKds>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Quem leva, como o "Entregue ao entregador" do KDS manda (V158): `entregadorId` (o uuid de quem leva) OU `semEntregador: true`
 * ("Sem entregador (de fora)", só no pedido pago — o servidor confere). `undefined` = a tela não mandou nenhum dos dois (o KDS
 * de antes, o pedido do balcão): os cartões são entregues como sempre. Os dois juntos, ou um valor fora da regra, recusam.
 */
export function lerQuemLeva(dto: any): { entregadorId: string | null } | undefined {
  const id = dto?.entregadorId;
  const sem = dto?.semEntregador;
  if (sem !== undefined && sem !== null && typeof sem !== 'boolean') throw new BadRequestException('"Sem entregador" inválido.');
  const temId = id !== undefined && id !== null;
  if (temId && sem === true) throw new BadRequestException('Escolha um entregador ou "sem entregador", não os dois.');
  if (temId) {
    if (typeof id !== 'string' || !UUID.test(id)) throw new BadRequestException('Entregador inválido.');
    return { entregadorId: id.toLowerCase() };
  }
  return sem === true ? { entregadorId: null } : undefined;
}
