import type { Linha } from '../conferencia/conferencia.regras';
import type { ItensGuardados } from '../conferencia/conferencia.service';
import type { CardapioNoApp } from './perceber';

// O CARDÁPIO DE UM APLICATIVO, pela última leitura de "Conferir com os apps": só as linhas que se sabe de qual produto são. A comparação é a
// daquela tela (`comparar`), e aqui não se refaz. Funções puras.

const centavos = (reais: number | null | undefined): number | null => (reais == null ? null : Math.round(reais * 100));

/** O preço que o cliente vê lá, para comparar com o do cadastro: na promoção, o "de". Quem diz se ele é diferente é a conferência. */
function precoLa(l: Linha, noRegem: number | null): number | null {
  if (l.situacao !== 'preco' && l.situacao !== 'ignorada') return noRegem;
  const la = (l.promoDe != null ? [l.promoDe] : l.precos).map(centavos);
  return la.find((p) => p !== null && p !== noRegem) ?? la[0] ?? null;
}

/** Nulo: o aplicativo não se lê nesta loja, ou ainda não foi lido. */
export function cardapioNoApp(g: ItensGuardados): CardapioNoApp | null {
  if (!g.ligado || !g.lidoEm) return null;
  const itens: CardapioNoApp['itens'] = [];
  const duvida: string[] = [];
  for (const l of g.itens) {
    // "Só no Regem": a leitura não achou o produto lá, e não há o que arrumar nele por aqui.
    if (!l.regem || l.chave.startsWith('regem:')) continue;
    if (l.ambigua || l.ligaPeloId || l.outros?.length || l.pausado === null) {
      duvida.push(l.regem.id);
      continue;
    }
    const noRegem = centavos(l.regem.preco);
    itens.push({
      produtoId: l.regem.id, chave: l.chave, pausado: l.pausado, noRegem, noApp: precoLa(l, noRegem), ignorado: l.situacao === 'ignorada', semFoto: l.imagem === undefined ? null : l.imagem === null,
    });
  }
  return { lidoEm: g.lidoEm, itens, duvida };
}
