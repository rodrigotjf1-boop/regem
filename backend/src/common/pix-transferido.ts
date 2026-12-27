import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PIX TRANSFERIDO (pedido do dono, 27/12/2026): quando a maquininha trava ou não gera o QR Code, o cliente manda o Pix direto
// para a chave do dono. "O colaborador confere pedindo visualização e confirmação do dono (…) esse pagamento como vai direto na
// conta do dono, não entra no caixa para cálculo." Protótipo `mockups/regem-caixa-que-bate.html`, PX-1 a PX-8.
//
// A forma tem um NOME FIXO: a venda, o lançamento do caixa e a nota guardam a forma pelo nome, e é por ele que o caixa sabe que
// aquele dinheiro não passou pela loja. Por isso nenhuma outra forma pode ter este nome, e o cadastro não deixa trocá-lo.

/** O tipo no cadastro das formas e a chave de conferência no caixa (`formaDoCaixa`). */
export const PIX_TRANSFERIDO = 'pix_transferido';
export const NOME_DO_PIX_TRANSFERIDO = 'Pix transferido';

/** Quantas letras cabem no nome de quem pagou (opcional). */
export const PAGADOR_MAX_LETRAS = 80;

/** A forma é o Pix transferido? Pelo nome fixo ("Pix transferido", "pix transferido" do delivery) ou pelo tipo do cadastro. */
export function ehPixTransferido(forma: unknown): boolean {
  return /^pix transferido$/i.test(String(forma ?? '').replace(/[\s_-]+/g, ' ').trim());
}

/** O que quem recebeu disse na hora, gravado no lançamento (`lancamento_caixa.conferencia`, mig 638). Nada de quem pagou. */
export type ConferenciaDoPixTransferido = {
  /** Viu o comprovante no celular do cliente: obrigatório para receber (PX-3). */
  viuComprovante: true;
  /** O dono já confirmou que caiu na conta? `false` = a venda fecha e fica esperando por ele (PX-2). */
  donoConfirmou: boolean;
};

export type PixTransferidoConferido = {
  conferencia: ConferenciaDoPixTransferido;
  /** Quem pagou, se foi dito. Vai para o nome da venda que ainda não tem um, e nunca para o livro do caixa, que não se apaga. */
  pagador: string | null;
};

const recusa = (message: string) => new BadRequestException({ message, code: 'PIX_TRANSFERIDO_SEM_CONFERENCIA' });

/**
 * A conferência de UMA forma recebida: `null` para qualquer outra forma (o que a tela mandar a mais não é gravado); no Pix
 * transferido, o comprovante visto é obrigatório e o resto é conferido no valor exato.
 */
export function conferenciaDoPixTransferido(forma: unknown, bruta: unknown): PixTransferidoConferido | null {
  if (!ehPixTransferido(forma)) return null;
  const c = bruta && typeof bruta === 'object' && !Array.isArray(bruta) ? (bruta as Record<string, unknown>) : {};
  if (c.viuComprovante !== true)
    throw recusa('Olhe o comprovante no celular do cliente e marque que viu, para receber em Pix transferido.');
  if (typeof c.donoConfirmou !== 'boolean')
    throw recusa('Diga se o dono já confirmou que o Pix caiu na conta, ou se ainda não respondeu.');
  if (c.pagador != null && typeof c.pagador !== 'string') throw recusa('O nome de quem pagou chegou num formato inválido.');
  const pagador = String(c.pagador ?? '').replace(/\s+/g, ' ').trim();
  if (pagador.length > PAGADOR_MAX_LETRAS) throw recusa(`O nome de quem pagou tem mais de ${PAGADOR_MAX_LETRAS} letras.`);
  return { conferencia: { viuComprovante: true, donoConfirmou: c.donoConfirmou }, pagador: pagador || null };
}

/**
 * As partes de um recebimento, conferidas ANTES de qualquer gravação (V86): toda porta que recebe na loja (balcão, comanda, mesa,
 * retirada, delivery, totem pago no caixa) chama isto primeiro. O Pix transferido só passa com a forma ATIVA no cadastro: é ela que
 * o dono cria para aceitar um dinheiro que não entra na contagem do turno.
 */
export async function conferirPixTransferido(
  db: any,
  tenantId: string,
  partes: readonly { forma?: unknown; conferencia?: unknown }[],
): Promise<(PixTransferidoConferido | null)[]> {
  const conferidas = partes.map((p) => conferenciaDoPixTransferido(p?.forma, p?.conferencia));
  if (!conferidas.some(Boolean)) return conferidas;
  const r: any = await db.execute(sql`
    select 1 from forma_pagamento where tenant_id = ${tenantId}::uuid and tipo = ${PIX_TRANSFERIDO} and ativo limit 1`);
  if (!(r.rows ?? r).length)
    throw new BadRequestException({
      message: 'O Pix transferido não está ligado nesta empresa. Quem liga é o dono, em Financeiro › Formas de pagamento.',
      code: 'PIX_TRANSFERIDO_DESLIGADO',
    });
  return conferidas;
}
