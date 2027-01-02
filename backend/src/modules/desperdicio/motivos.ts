import { BadRequestException } from '@nestjs/common';

// Motivos de desperdício — LISTA FECHADA (decisão do dono em 07/10/2026, pela mesma razão das
// unidades de medida: em texto livre, "forno", "queimou" e "preparo" viram três motivos e o
// relatório por motivo não soma nada). A tela busca a lista em `GET /desperdicios/motivos`.
// "Cancelamento" (28/10/2026): a perda dos itens de um pedido ou venda cancelado (`VendasService.registrarPerdaDosItens`).
export const MOTIVOS_DESPERDICIO = ['Validade', 'Preparo', 'Queda', 'Transporte', 'Cancelamento', 'Outro'] as const;
export type MotivoDesperdicio = (typeof MOTIVOS_DESPERDICIO)[number];
export const MOTIVO_PERDA_CANCELAMENTO: MotivoDesperdicio = 'Cancelamento';

// A SOBRA DO DIA (mig 673): a resposta da pergunta do fim do dia. O motivo gravado é um dos de hoje; quem diz que foi a sobra é a `origem`.
// Quando o dono aprovar o motivo próprio (QP-8), ponha 'Sobra do dia' na lista acima e troque só a linha de baixo.
export const MOTIVO_DA_SOBRA: MotivoDesperdicio = 'Outro';
export const ORIGEM_DA_SOBRA = 'sobra_do_dia';
export type OrigemDaPerda = typeof ORIGEM_DA_SOBRA;
export const ROTULO_DA_SOBRA = 'Sobra do dia';
/** O motivo como a pessoa o lê, na lista e em toda conta do lixo. */
export const motivoDito = (d: { motivo?: string | null; origem?: string | null }): string =>
  d.origem === ORIGEM_DA_SOBRA ? ROTULO_DA_SOBRA : (normalizarMotivo(d.motivo) ?? (d.motivo?.trim() || 'Sem motivo'));

// Outras formas de dizer o mesmo: o que o próprio sistema já gravava ("validade", da perda por
// etiqueta) e os jeitos comuns de escrever.
const APELIDOS: Record<string, MotivoDesperdicio> = {
  vencido: 'Validade', vencida: 'Validade', vencimento: 'Validade', 'validade vencida': 'Validade',
  'erro de preparo': 'Preparo', queimou: 'Preparo', queimado: 'Preparo',
  quebra: 'Queda', quebrou: 'Queda', caiu: 'Queda', derramou: 'Queda',
  entrega: 'Transporte',
  outros: 'Outro',
};

const chave = (texto: string) =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const POR_CHAVE = new Map<string, MotivoDesperdicio>([
  ...MOTIVOS_DESPERDICIO.map((m) => [chave(m), m] as [string, MotivoDesperdicio]),
  ...Object.entries(APELIDOS),
]);

/** O motivo da lista que corresponde ao texto; `null` se não há. */
export function normalizarMotivo(texto: unknown): MotivoDesperdicio | null {
  if (typeof texto !== 'string') return null;
  return POR_CHAVE.get(chave(texto)) ?? null;
}

/** Idem, recusando (400) o que não é da lista. */
export function exigirMotivo(texto: unknown): MotivoDesperdicio {
  const m = normalizarMotivo(texto);
  if (!m)
    throw new BadRequestException(
      `Motivo do desperdício desconhecido. Escolha um da lista: ${MOTIVOS_DESPERDICIO.join(', ')}.`,
    );
  return m;
}
