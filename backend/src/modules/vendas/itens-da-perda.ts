import { BadRequestException } from '@nestjs/common';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Uma PARTE de um item na perda do cancelamento (pedido do dono, 06/12/2026: "o trio [burguer + batata + refri]: tem momentos que
 * a perda é somente a batata"): `base` (o lanche — a ficha ou o item do próprio produto), `combo:<produto_combo_item.id>` (um
 * componente do combo) ou `comp:<comanda_item_complemento.id>` (uma escolha gravada na venda: a batata, a bebida, o bacon).
 * `quantidade`: em quantas unidades do item a parte se perdeu (sem ela, em todas).
 */
export type ParteDaPerda = { chave: string; quantidade?: number | null };

/**
 * Um item da venda na perda do cancelamento: qual (`comanda_item`) e quanto (sem `quantidade`, o item inteiro). Com `partes`, só
 * aquelas partes se perderam; o resto do item volta ao estoque.
 */
export type ItemDaPerda = { comandaItemId: string; quantidade?: number | null; partes?: ParteDaPerda[] | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** As três formas da chave de uma parte. */
export const CHAVE_DA_PARTE = new RegExp(`^(base|combo:${ID}|comp:${ID})$`, 'i');
/** Os campos que a tela manda em cada parte (V158): o resto é recusado com o motivo. */
const CAMPOS_DA_PARTE = new Set(['chave', 'quantidade']);

const quantidadeValida = (q: unknown) => q == null || (Number.isFinite(Number(q)) && Number(q) > 0);

/**
 * A lista da perda como a tela manda (`perdaItens`/`itens`). Ausente = null (a tela antiga, que não manda a lista).
 * Formato errado = 400 — a conferência contra a venda (o item é dela? a parte é do item? a quantidade cabe?) é do `VendasService`.
 */
export function lerItensDaPerda(v: unknown): ItemDaPerda[] | null {
  if (v == null) return null;
  if (!Array.isArray(v)) throw new BadRequestException('A lista dos itens perdidos veio num formato inválido.');
  if (v.length > 200) throw new BadRequestException('A lista dos itens perdidos é grande demais.');
  return v.map((x: any) => {
    const comandaItemId = String(x?.comandaItemId ?? '');
    if (!UUID.test(comandaItemId)) throw new BadRequestException('Um item da lista da perda veio sem identificação.');
    const q = x?.quantidade;
    if (!quantidadeValida(q)) throw new BadRequestException('A quantidade perdida de um item veio inválida.');
    const partes = x?.partes == null ? null : lerPartes(x.partes);
    if (partes && q != null)
      throw new BadRequestException('Um item da lista da perda veio com a quantidade e as partes: mande só as partes que se perderam.');
    return { comandaItemId, quantidade: q == null ? null : Number(q), ...(partes ? { partes } : {}) };
  });
}

function lerPartes(v: unknown): ParteDaPerda[] {
  if (!Array.isArray(v) || !v.length) throw new BadRequestException('As partes perdidas de um item vieram num formato inválido.');
  if (v.length > 50) throw new BadRequestException('A lista das partes perdidas de um item é grande demais.');
  const vistas = new Set<string>();
  return v.map((p: any) => {
    if (p == null || typeof p !== 'object' || Array.isArray(p))
      throw new BadRequestException('Uma parte da lista da perda veio num formato inválido.');
    const sobra = Object.keys(p).filter((k) => !CAMPOS_DA_PARTE.has(k));
    if (sobra.length) throw new BadRequestException(`Uma parte da lista da perda veio com campo que não existe: ${sobra.join(', ')}.`);
    const chave = String(p.chave ?? '').toLowerCase();
    if (!CHAVE_DA_PARTE.test(chave)) throw new BadRequestException('Uma parte da lista da perda veio sem identificação.');
    if (vistas.has(chave)) throw new BadRequestException('Uma parte veio duas vezes na lista da perda.');
    vistas.add(chave);
    if (!quantidadeValida(p.quantidade)) throw new BadRequestException('A quantidade perdida de uma parte veio inválida.');
    return { chave, quantidade: p.quantidade == null ? null : Number(p.quantidade) };
  });
}
