// O CARDÁPIO EM IMAGEM entre os módulos (pedido do dono de 11/12/2026). Quem desenha e guarda as folhas mora no módulo do
// cardápio (`modules/cardapio/cardapio-em-imagem/`); quem as manda — o botão "Enviar cardápio" da caixa de conversas (PC-3) e
// a resposta do atendente (PC-4, a linha `CARDAPIO: imagem`) — mora no do WhatsApp, que o do cardápio já importa. Para não
// fechar o ciclo, o WhatsApp acha o serviço pelo `ModuleRef` com este nome, e só o tipo (este arquivo) é importado.

import type { ModuleRef } from '@nestjs/core';

/** O nome do provedor no módulo do cardápio. */
export const CARDAPIO_EM_IMAGEM = 'CARDAPIO_EM_IMAGEM';

export interface ImagensDoCardapio {
  /** O endereço público de cada folha (https), na ordem. */
  urls: string[];
  /** A legenda de cada folha ("Cardápio · Loja (1 de 2)"; a última com o link do cardápio). */
  legendas: string[];
  /** Quantos itens as folhas mostram. */
  itens: number;
  /** Quantos ficaram de fora (cardápio enorme): a última folha e a última legenda mandam ao link. */
  fora: number;
}

export interface CardapioEmImagem {
  /**
   * As folhas do cardápio da loja — o escolhido (conferido na empresa) ou o da empresa. Desenha só quando o cardápio mudou
   * desde a última vez; senão devolve as guardadas. Lança com o motivo (cardápio desligado, sem itens, sem o armazenamento).
   */
  imagens(tenantId: string, cardapioId?: string | null): Promise<ImagensDoCardapio>;
}

/** O serviço pelo nome, ou `null` (o app montado sem o módulo do cardápio — os testes do WhatsApp sozinhos). */
export function acharCardapioEmImagem(modulos?: ModuleRef | null): CardapioEmImagem | null {
  if (!modulos) return null;
  try {
    return modulos.get<CardapioEmImagem>(CARDAPIO_EM_IMAGEM, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/**
 * Manda as folhas na ordem, uma mensagem por folha com a sua legenda. A primeira que falha: se nenhuma saiu, o erro da via
 * sobe como veio (o mesmo de qualquer envio — número, conexão); se alguma já saiu, o erro diz quantas saíram, para a tela
 * não dizer "não enviado" com parte do cardápio já no celular do cliente. Devolve quantas saíram.
 */
export async function mandarAsFolhas(
  f: ImagensDoCardapio,
  enviar: (url: string, legenda: string) => Promise<unknown>,
): Promise<number> {
  let saiu = 0;
  for (let i = 0; i < f.urls.length; i++) {
    try {
      await enviar(f.urls[i], f.legendas[i] ?? '');
    } catch (e) {
      if (!saiu) throw e;
      throw new FolhasPelaMetade(saiu, f.urls.length, e instanceof Error ? e.message : String(e));
    }
    saiu++;
  }
  return saiu;
}

/** Parte das folhas saiu e a seguinte falhou. */
export class FolhasPelaMetade extends Error {
  constructor(
    readonly saiu: number,
    readonly total: number,
    readonly motivo: string,
  ) {
    super(`Saíram ${saiu} de ${total} imagens do cardápio; a ${saiu + 1}ª não foi: ${motivo}`);
  }
}
