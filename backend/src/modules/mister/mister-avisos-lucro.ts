// O PRATO QUE A NOTA APERTOU (LP-7), nas palavras do Mister. Só texto, sem banco nem relógio: os números são os da tela, e a IA não o escreve.
//
//  • `oQueSubiu` é a parte que todos podem ler: o insumo e quanto ele subiu. O custo, o preço e o que volta são só do presidente.
//  • Nada aqui muda preço: quem muda é o presidente, na tela, com o PIN.
//  • Os nomes do cadastro entram limpos. São dado, nunca ordem.
import { diaBr, emLista, emReais } from '../compras-prontas/quanto-pedir.textos';
import { TEXTO_DO_LUGAR, type Lugar } from '../lucro-do-prato/conta-do-prato';
import type { PratoQueApertou } from '../lucro-do-prato/lucro-para-avisar.service';
import { textoDeFora } from './mister-avisos-notas-compra';

export const MENU_DO_LUCRO = 'Delivery › Gestão do catálogo, em Lucro de cada prato';

const nome = (t: string): string => textoDeFora(t, 60);
const noInsumo = (t: string): string => textoDeFora(t, 40);
const onde = (lugares: readonly Lugar[]): string => emLista(lugares.map((l) => TEXTO_DO_LUGAR[l].onde));

/** Quem passou a dar prejuízo; depois o que mais volta com o preço novo; depois a maior alta. */
export const naOrdemDoAviso = (pratos: readonly PratoQueApertou[]): PratoQueApertou[] =>
  [...pratos].sort(
    (a, b) =>
      Number(b.perdeEm.length > 0) - Number(a.perdeEm.length > 0) || (b.sugestao?.volta ?? 0) - (a.sugestao?.volta ?? 0) || b.para / b.de - a.para / a.de || (a.id < b.id ? -1 : 1),
  );

export const tituloDosPratos = (pratos: readonly PratoQueApertou[]): string => `O custo de ${pratos.length > 1 ? `${pratos.length} pratos` : nome(pratos[0].nome)} subiu`;

const MAX_DE_INSUMOS = 3;
/** Os insumos que puxaram, cada um com a nota dele: os do primeiro prato na frente. */
export function oQueSubiu(pratos: readonly PratoQueApertou[]): string {
  const frases = new Map<string, string>();
  for (const { itemId, nome: insumo, dia, pct, contra } of pratos.flatMap((p) => p.causas)) {
    const quanto = pct >= 1 ? `${pct}%` : 'menos de 1%';
    if (!frases.has(`${itemId}|${dia}`))
      frases.set(`${itemId}|${dia}`, contra ? `O custo de ${noInsumo(insumo)} subiu ${quanto} com a nota de ${diaBr(dia)}.` : `${noInsumo(insumo)} subiu ${quanto} na nota de ${diaBr(dia)}.`);
  }
  if (!frases.size) return 'Vários insumos subiram um pouco nas últimas notas.';
  const mais = frases.size - MAX_DE_INSUMOS;
  return [...[...frases.values()].slice(0, MAX_DE_INSUMOS), ...(mais > 0 ? [`E mais ${mais} ${mais > 1 ? 'insumos' : 'insumo'}.`] : [])].join(' ');
}

/** Uma linha por prato, com o antes e o depois do custo dele. */
export function linhasDosPratos(pratos: readonly PratoQueApertou[]): string[] {
  if (pratos.length === 1) {
    const [p] = pratos;
    return [`${nome(p.nome)} passou a custar ${emReais(p.para)}; era ${emReais(p.de)}.${p.perdeEm.length ? ` E passou a dar prejuízo ${onde(p.perdeEm)}.` : ''}`];
  }
  return pratos.map((p) => `• ${nome(p.nome)}: custa ${emReais(p.para)}; era ${emReais(p.de)}${p.perdeEm.length ? `, e passou a dar prejuízo ${onde(p.perdeEm)}` : ''}.`);
}

/** O preço que resolve o primeiro da lista que tem um. Nulo: nenhum tem. */
export function oPrecoQueEuPoria(pratos: readonly PratoQueApertou[]): string | null {
  const p = pratos.find((x) => x.sugestao);
  if (!p) return null;
  const { lugar, de, para, volta, tambem } = p.sugestao!;
  const preco = `${tambem.length ? '' : 'só '}${onde([lugar, ...tambem])}, de ${emReais(de)} para ${emReais(para)}`;
  const ganha = volta > 0 ? `: volta ${emReais(volta)} por mês${p.loja.sozinha ? '' : ' nesta loja'}, se vender igual` : '';
  return `${pratos.length > 1 ? `Eu começaria por ${nome(p.nome)}, ` : 'Eu mudaria '}${preco}${ganha}.`;
}

/** Com um preço sugerido, quem muda e onde; sem ele, onde está a conta. */
export const ondeSeMuda = (temPreco: boolean, umaLojaSo: boolean): string =>
  temPreco ? `Quem muda o preço é você, com o PIN, em ${MENU_DO_LUCRO}.${umaLojaSo ? '' : ' Ele vale para todas as lojas.'}` : `A conta de cada lugar fica em ${MENU_DO_LUCRO}.`;
