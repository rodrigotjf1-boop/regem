// A REVISÃO DO CONTEÚDO do cartão da cozinha e do pedido do despacho (auditoria do KDS, rodada 6 — KDS-R6-01).
//
// O toque levava a etapa que a tela viu (`de`) e o destino, mas não o CONTEÚDO: uma estação lia o cartão com o hambúrguer,
// a alteração do pedido punha a batata no MESMO cartão (mesma etapa, mesmo destino) e o "Pronto" confirmava as duas linhas —
// a batata que a cozinha nunca viu saía como pronta, e a ficha preparada antes da gravação só tinha o hambúrguer. A revisão
// do cartão é o `alterado_em` (a mesma do recibo do Visto, mig 533): toda mudança de item (posto ou tirado) e a troca de tipo
// o regravam na mesma transação (`aplicarAlteracaoNaCozinha`, `trocarOrigemDaVenda`). O avanço confere a revisão que a tela
// viu e a grava na condição junto com a etapa e o destino; o despacho confere a revisão do pedido inteiro.

import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { ehLadoDaTela, type LadoDaTela } from '../../common/fluxo-kds';

/** A mensagem do 409 quando o conteúdo mudou depois da leitura: a tela relê e a cozinha confirma de novo. */
export const CARTAO_ALTERADO = 'O pedido foi alterado depois que a tela leu (item novo, tirado ou troca de tipo). A tela vai atualizar: confira e toque de novo.';

const ms = (d: Date | string | null | undefined): number | null => {
  if (d == null || d === '') return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : t;
};

/** As duas revisões são a mesma? (nula = o cartão nunca foi alterado). Até o milissegundo — o JSON leva ms. */
export function mesmaRevisao(a: Date | string | null | undefined, b: Date | string | null | undefined): boolean {
  const x = ms(a);
  const y = ms(b);
  if (x == null || y == null) return x == null && y == null;
  return Math.abs(x - y) < 1;
}

/**
 * A condição da gravação: o `alterado_em` do cartão ainda é o lido. O banco guarda microssegundos e o lido tem
 * milissegundos — vale a mesma alteração com menos de 1 ms de diferença (duas alterações nunca caem no mesmo ms).
 */
export function sqlMesmaRevisao(coluna: unknown, lida: Date | string | null | undefined): SQL {
  const t = ms(lida);
  if (t == null) return sql`${coluna} is null`;
  const iso = new Date(t).toISOString();
  return sql`(${coluna} > ${iso}::timestamptz - interval '1 millisecond' and ${coluna} < ${iso}::timestamptz + interval '1 millisecond')`;
}

/**
 * A revisão do cartão que a TELA mandou no toque (`revisao`: o `alteradoEm` do cartão que ela mostrava; `null` = ele não
 * tinha alteração). Ausente = a tela antiga, que não manda (a gravação ainda confere a revisão lida pelo servidor). Valor
 * que não é data nem nulo: 400 (V158 — só o que a tela manda de fato).
 */
export function lerRevisaoDoCartao(dto: unknown): string | null | undefined {
  if (!dto || typeof dto !== 'object' || !Object.prototype.hasOwnProperty.call(dto, 'revisao')) return undefined;
  const v = (dto as Record<string, unknown>).revisao;
  if (v === null) return null;
  if (typeof v !== 'string' || v.length > 40 || ms(v) == null) throw new BadRequestException('Revisão do cartão inválida.');
  return v;
}

/**
 * O lado da tela dividida em que o cartão estava no toque (`lado`: 'par' ou 'impar'). Ausente ou nulo = a tela inteira, ou a
 * tela antiga, que não manda. Outro valor: 400 (V158 — só o que a tela manda de fato).
 */
export function lerLadoDoToque(dto: unknown): LadoDaTela | undefined {
  const v = dto && typeof dto === 'object' ? (dto as Record<string, unknown>).lado : undefined;
  if (v === undefined || v === null) return undefined;
  if (!ehLadoDaTela(v)) throw new BadRequestException('Lado da tela inválido.');
  return v;
}

/** A revisão do PEDIDO que a tela do despacho mandou (a `revisao` da fila do despacho). Ausente = a tela antiga. */
export function lerRevisaoDoPedido(dto: unknown): string | undefined {
  if (!dto || typeof dto !== 'object' || !Object.prototype.hasOwnProperty.call(dto, 'revisao')) return undefined;
  const v = (dto as Record<string, unknown>).revisao;
  if (typeof v !== 'string' || !/^[0-9a-f]{16}$/.test(v)) throw new BadRequestException('Revisão do pedido inválida.');
  return v;
}

/**
 * A revisão do PEDIDO no despacho: o conjunto de cartões da venda (os de KDS em qualquer situação e os de papel que
 * seguem vivos), cada um com a sua revisão e a marca de cancelado. Item posto ou tirado, cartão novo, cartão cancelado ou
 * troca de tipo mudam o resumo; avançar de etapa e o Visto, não (a etapa tem a sua conferência).
 */
export function revisaoDoPedido(cartoes: readonly { id: string; alteradoEm?: Date | string | null; status: string; destinoTipo?: string | null }[]): string {
  const linhas = cartoes
    // o mesmo conjunto que a fila do despacho mostra: os de KDS (qualquer situação) e os de papel vivos
    .filter((c) => (c.destinoTipo ?? 'kds') === 'kds' || (c.destinoTipo === 'impressora' && c.status !== 'cancelado'))
    .map((c) => `${c.id}:${ms(c.alteradoEm ?? null) ?? '-'}:${c.status === 'cancelado' ? 'c' : ''}`)
    .sort();
  return createHash('sha1').update(linhas.join('|')).digest('hex').slice(0, 16);
}
