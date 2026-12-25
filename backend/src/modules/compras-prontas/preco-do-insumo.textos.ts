import { NOME_DA_UF } from '../vencimento-regras/vencimento-regras';
import { diaBr, emLista, emReais, porUnidade } from './quanto-pedir.textos';
import { ALTA_SEM_MERCADO, pontosAcima, porCento, type Mercado, type Mudanca, type Publicado, type Situacao } from './preco-do-insumo';

// O que a pessoa lê sobre cada preço. As frases moram aqui, e a tela só as mostra.

/** "R$ 39,90". O que custa menos de dez centavos sai com as casas de que precisa ("R$ 0,0042"), e nunca como "R$ 0,00". */
export const precoPorExtenso = (reais: number): string =>
  reais >= 0.1 ? emReais(Math.round(reais * 100)) : `R$ ${reais.toLocaleString('pt-BR', { maximumSignificantDigits: 2 })}`;
/** "R$ 32,00 o kg" */
export const precoDe = (reais: number, unidade: string): string => `${precoPorExtenso(reais)} ${porUnidade(unidade)}`;
export const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** "3 pontos", "1 ponto" */
const pontos = (n: number): string => `${n} ${Math.abs(n) === 1 ? 'ponto' : 'pontos'}`;

const COM_DO = ['AC', 'AM', 'AP', 'CE', 'DF', 'ES', 'MA', 'PA', 'PI', 'PR', 'RJ', 'RN', 'RS', 'TO'];
/** "do Rio de Janeiro", "da Bahia", "de São Paulo" */
export const doEstado = (uf: string): string => `${COM_DO.includes(uf) ? 'do' : ['BA', 'PB'].includes(uf) ? 'da' : 'de'} ${NOME_DA_UF[uf] ?? uf}`;

/** "Subiu 12%", "Caiu 4%", "Igual", "Subiu menos de 1%"; com uma nota só, "Primeira nota". */
export function mudouPorExtenso(muda: number | null): string {
  if (muda === null) return 'Primeira nota';
  if (muda === 0) return 'Igual';
  const n = Math.abs(porCento(muda));
  return `${muda > 0 ? 'Subiu' : 'Caiu'} ${n ? `${n}%` : 'menos de 1%'}`;
}

/** O que cada situação quer dizer nesta linha. A primeira é a que aparece na lista. */
export function porQueDaSituacao(s: Situacao, p: { mudanca: Mudanca | null; mercado: Pick<Mercado, 'muda'> | null; peso: number }): string {
  const m = p.mudanca;
  if (s === 'um_so') return `É ${porCento(p.peso)}% do que a loja gasta com insumos`;
  if (!m) return 'O preço começa a ser comparado na segunda nota';
  if (s === 'subiu') return p.mercado ? `${pontos(pontosAcima(m.muda, p.mercado.muda))} acima do mercado` : 'Sem mercado para comparar';
  if (s === 'aos_poucos') return `${m.seguidas} notas seguidas, ${porCento(m.total)}% no total`;
  if (s === 'barato') return Math.abs(porCento(m.muda) + 50) <= 5 ? 'Metade do que a loja pagava' : `${Math.abs(porCento(m.muda))}% abaixo da nota anterior`;
  return p.mercado && porCento(m.muda) > 0 ? 'Subiu para todo mundo' : 'Dentro do esperado';
}

/** A frase da faixa, depois do nome: "subiu 12% em uma nota. 9 pontos acima do mercado." Nula: nada a olhar. */
export function avisoDoPreco(s: Situacao, p: { mudanca: Mudanca | null; mercado: Pick<Mercado, 'muda'> | null; peso: number }): string | null {
  if (s === 'sem_novidade' || !p.mudanca) return null;
  const porque = porQueDaSituacao(s, p);
  if (s === 'um_so') return `um fornecedor só. ${porque}.`;
  if (s === 'aos_poucos') return `subiu em ${minuscula(porque)}.`;
  return `${minuscula(mudouPorExtenso(p.mudanca.muda))} em uma nota. ${porque}.`;
}

/** O alto da gaveta: a primeira situação, com o que ela quer dizer. */
export type Topo = { tom: 'critico' | 'aviso' | 'ouro' | 'ok'; titulo: string; texto: string };
export function topoDoPreco(
  s: Situacao, p: { mudanca: Mudanca | null; mercado: Pick<Mercado, 'muda'> | null; peso: number; uf: string | null; vendem: readonly string[]; ligado: boolean },
): Topo {
  const m = p.mudanca;
  if (!m) return { tom: 'ok', titulo: 'Primeira nota', texto: 'O preço começa a ser comparado na segunda.' };
  const noMercado = p.mercado && p.uf ? `No mercado ${doEstado(p.uf)}, ${minuscula(mudouPorExtenso(p.mercado.muda))} no mesmo período` : null;
  const semMercado = p.ligado ? 'Não há preço de mercado novo para comparar.' : 'Sem um preço público ligado a ele, comparo só com as suas notas.';
  switch (s) {
    case 'barato':
      return { tom: 'critico', titulo: porQueDaSituacao(s, p), texto: 'Confira o produto e a nota antes de comprar de novo. Preço assim costuma ser nota errada, produto trocado ou coisa pior.' };
    case 'subiu':
      return {
        tom: 'aviso',
        titulo: `${mudouPorExtenso(m.muda)} em uma nota`,
        texto: noMercado && p.mercado ? `${noMercado}. Diferença de ${pontos(pontosAcima(m.muda, p.mercado.muda))}.` : `${semMercado} Assim, aviso a partir de ${ALTA_SEM_MERCADO}%.`,
      };
    case 'aos_poucos':
      return { tom: 'aviso', titulo: `${porCento(m.total)}% em ${m.seguidas} notas`, texto: 'Nenhuma subiu muito sozinha. Por isso ninguém viu.' };
    case 'um_so':
      return { tom: 'ouro', titulo: 'Um fornecedor só', texto: `${porQueDaSituacao(s, p)}. Se ${p.vendem[0] ?? 'ele'} não entregar, não há outro no cadastro.` };
    default:
      return { tom: 'ok', titulo: m.muda === 0 ? 'Igual à nota anterior' : `${mudouPorExtenso(m.muda)} em uma nota`, texto: noMercado ? `${noMercado}.` : semMercado };
  }
}

/** "Só a Boa Mesa"… sem adivinhar o artigo: "Só Distribuidora Boa Mesa". */
export const quemVende = (nomes: readonly string[]): string => (nomes.length > 1 ? emLista(nomes) : nomes.length ? `Só ${nomes[0]}` : 'Ninguém no cadastro');

/**
 * A coluna "No mercado": o quanto mudou e o dia do preço, sempre juntos. Sem o que comparar (a primeira nota) e com preço novo
 * publicado, o próprio preço. `unidade`: a da publicação; nula sem produto ligado.
 */
export function mercadoPorExtenso(m: Mercado | null, ultimo: (Publicado & { velho: boolean }) | null, unidade: string | null): { texto: string; de: string } {
  if (m) return { texto: mudouPorExtenso(m.muda), de: `preço de ${diaBr(m.agora.data)}` };
  if (unidade === null) return { texto: 'Sem preço público', de: 'só as suas notas' };
  if (ultimo && !ultimo.velho) return { texto: precoDe(ultimo.preco, unidade), de: `preço de ${diaBr(ultimo.data)}` };
  return { texto: 'Sem dado novo', de: ultimo ? `o último é de ${diaBr(ultimo.data)}` : 'nenhum publicado para o estado da loja' };
}
