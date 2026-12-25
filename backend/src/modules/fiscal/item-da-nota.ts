// O PRODUTO DO CADASTRO NA LINHA DA NFC-e. Um lugar só, com dois usos: a venda (`itensFiscaisDaComanda`) e a nota de teste com o IBS e a
// CBS (`emitirNotaDeTeste`). O teste só prova a nota de verdade se a linha dele nascer da mesma conta.
import { produto } from '../../db/schema';
import { cClassTribDoProduto } from './ibscbs-simples';
import type { NfceItem } from './nfce-xml.builder';

/** O que a nota lê do cadastro do produto. */
export const COLUNAS_DO_PRODUTO_NA_NOTA = {
  codigo: produto.codigo,
  ncm: produto.ncm,
  cfop: produto.cfop,
  cest: produto.cest,
  origem: produto.origem,
  csosn: produto.csosn,
  cstIcms: produto.cstIcms,
  unidadeTrib: produto.unidadeTrib,
  aliqIcms: produto.aliqIcms,
  gtin: produto.gtin,
  cstPis: produto.cstPis,
  aliqPis: produto.aliqPis,
  cstCofins: produto.cstCofins,
  aliqCofins: produto.aliqCofins,
  // IBS/CBS (mig 601): a classificação escolhida, ou a sugestão pela família (a ficha, a revenda, o NCM, o CSOSN).
  ibscbsCClassTrib: produto.ibscbsCClassTrib,
  fichaId: produto.fichaId,
  itemId: produto.itemId,
};

type Colunas = typeof COLUNAS_DO_PRODUTO_NA_NOTA;
export type ProdutoNaNota = { [K in keyof Colunas]: Colunas[K]['_']['data'] | null };

/** A linha `i` (a partir do 0) da nota: o cadastro do produto e o que foi vendido. */
export function itemDaNota(
  p: ProdutoNaNota,
  venda: { descricao: string; quantidade: string | number; precoUnitario: string | number },
  i: number,
): NfceItem {
  return {
    codigo: p.codigo || String(i + 1),
    descricao: venda.descricao,
    ncm: p.ncm ?? undefined,
    cfop: p.cfop ?? undefined,
    cest: p.cest ?? undefined,
    origem: p.origem ?? '0',
    csosn: p.csosn ?? '102',
    cstIcms: p.cstIcms ?? undefined,
    unidadeTrib: p.unidadeTrib ?? 'UN',
    quantidade: Number(venda.quantidade),
    precoUnitario: Number(venda.precoUnitario),
    aliqIcms: p.aliqIcms != null ? Number(p.aliqIcms) : undefined,
    gtin: p.gtin ?? undefined,
    cstPis: p.cstPis ?? undefined,
    aliqPis: p.aliqPis != null ? Number(p.aliqPis) : undefined,
    cstCofins: p.cstCofins ?? undefined,
    aliqCofins: p.aliqCofins != null ? Number(p.aliqCofins) : undefined,
    cClassTrib: cClassTribDoProduto(p),
  };
}
