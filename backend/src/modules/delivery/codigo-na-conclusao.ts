import { ForbiddenException } from '@nestjs/common';
import { modoEntrega } from '../entregador/modo-entrega';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CÓDIGO DE ENTREGA NA CONCLUSÃO PELA TELA (pedido do dono, 07/12/2026 — o teste do pedido nº 22: "finalizei o pedido mesmo
// sem o código de finalização"). O cliente da entrega da loja tem um código (o de 4 dígitos do Regem, ou o que o iFood e a 99
// mandam a ele) e o entregador o pede na porta. O app do entregador sempre exigiu o código; o FINALIZAR do painel concluía o
// pedido em rota sem ele. Agora, pela tela:
//  • com o código do cliente — qualquer um conclui (`POST pedidos/:id/confirmar-codigo`);
//  • sem o código — só o presidente direto; o gerente com a senha de gerência; os outros só com a senha de um gerente
//    (`POST pedidos/:id/entregue-sem-codigo`, `NIVEIS_QUE_LIBERAM_SEM_CODIGO`).
// O pedido que o app do entregador já marcou "entregue" passou pelo código (ou pela conferência do local, sem código): a
// conclusão dele segue livre. O que o canal conclui sozinho (a logística do iFood e da 99) e a retirada não têm código da loja.

/** O pedido pede o código do cliente na entrega? (a entrega da loja com o código do Regem, ou a do iFood/99 com o deles) */
export function pedeCodigoNaEntrega(p: { tipo?: unknown; canal?: unknown; raw?: unknown; codigoEntrega?: unknown }): boolean {
  const modo = modoEntrega(p);
  if (modo === 'propria_canal') return true;
  return modo === 'propria_loja' && !!String(p.codigoEntrega ?? '').trim();
}

/** Concluir este pedido AGORA pularia o código? (em rota: o app do entregador ainda não conferiu) */
export function concluirPulaOCodigo(p: { status?: unknown; tipo?: unknown; canal?: unknown; raw?: unknown; codigoEntrega?: unknown }): boolean {
  return String(p.status ?? '') === 'despachado' && pedeCodigoNaEntrega(p);
}

/** A linha do pedido SEM o código de entrega do cliente: o quadro do Delivery não o recebe (só `pedeCodigoNaEntrega`). */
export function semOCodigoDeEntrega<T extends Record<string, any>>(r: T): Omit<T, 'codigoEntrega'> {
  const copia: Record<string, any> = { ...r };
  delete copia.codigoEntrega;
  return copia as Omit<T, 'codigoEntrega'>;
}

/** A recusa do FINALIZAR/AVANÇAR sem o código para quem não é o presidente — a tela abre o código e a senha do gerente. */
export const RECUSA_SEM_CODIGO = {
  code: 'CODIGO_DE_ENTREGA',
  message: 'Este pedido pede o código de entrega do cliente. Digite o código ou finalize sem ele com a senha de um gerente.',
} as const;

/** A mesma recusa no "Entregar" do balcão (PDV › Retirada / Encomendas), que não tem o código nem a senha na tela. */
export const RECUSA_SEM_CODIGO_NO_BALCAO = {
  code: 'CODIGO_DE_ENTREGA',
  message: 'Este pedido saiu para entrega e pede o código do cliente: conclua em Delivery › Painel, no "Finalizar".',
} as const;

/** A senha que não é de gerente nem do presidente (a da supervisão também não libera aqui). */
export const SENHA_SEM_CODIGO_INVALIDA = 'Senha inválida. Só a senha de um gerente ou do presidente libera a entrega sem o código.';

/** Quem conclui pela tela (o painel do Delivery, o balcão): o nível decide a entrega sem o código. */
export type QuemConclui = { colaboradorId: string | null; nivel: string | null };

/**
 * A conclusão pela tela de um pedido EM ROTA que pede o código (antes de qualquer gravação — V86): o presidente conclui
 * sem ele (devolve `true`: a auditoria registra `concluiu_sem_codigo`); os outros recebem 403 `CODIGO_DE_ENTREGA` e a tela
 * abre o código e a senha do gerente. Sem `quem` (as rotinas internas: o app do entregador já conferiu, a avaliação do
 * atendente monta os pedidos dela) e o pedido que não pede o código: `false`, nada a conferir.
 */
export function presidenteConcluiSemCodigo(
  p: { status?: unknown; tipo?: unknown; canal?: unknown; raw?: unknown; codigoEntrega?: unknown },
  quem: QuemConclui | null | undefined,
  recusa: { code: string; message: string } = RECUSA_SEM_CODIGO,
): boolean {
  if (!quem || !concluirPulaOCodigo(p)) return false;
  if (quem.nivel === 'presidente') return true;
  throw new ForbiddenException({ ...recusa });
}
