// AS LEITURAS DE DELIVERY › CONFIGURAÇÕES POR SEÇÃO (auditoria de Desempenho R1, DES-R1-11).
//
// A tela lia, ao abrir, a configuração da loja e as listas de QUATRO seções que ninguém tinha aberto (bairros, banners,
// cupons, regras do sinal da encomenda) — e lia tudo DE NOVO quando reconhecia o gestor (o perfil chega depois do primeiro
// desenho), mais as integrações: 11 chamadas para o gestor que só olha a primeira aba. Agora a configuração da loja é lida
// uma vez (todas as seções a usam) e cada lista só quando a seção dela abre, uma vez — voltar à seção reaproveita a leitura.
//
// Regra que vem junto (V16, ERR-1367): uma lista que se grava INTEIRA (os bairros, as regras do sinal) só se grava depois de
// LIDA — "ainda lendo" ou "a leitura falhou" nunca vira lista vazia gravada por cima da que está no banco.
//
// Sem React: o `config-panel.tsx` usa; o `check:desempenho-delivery` testa.

export type ListaDaSecao = 'bairros' | 'banners' | 'cupons' | 'regrasSinal' | 'integracoes';

/** As listas que cada seção mostra (a configuração da loja vale para todas e é lida à parte, uma vez). */
export function listasDaSecao(secao: string, isGestor: boolean): ListaDaSecao[] {
  switch (secao) {
    case 'area':
      return ['bairros'];
    case 'banners':
      return ['banners'];
    case 'cupons':
      return ['cupons'];
    case 'encomenda':
      return ['regrasSinal'];
    case 'integracoes':
      // As integrações só para o gestor (como antes): quem não é gestor não as lê.
      return isGestor ? ['integracoes'] : [];
    default:
      return [];
  }
}

/** O que já foi pedido nesta abertura da tela: cada lista uma vez; a que falhou volta a ser lida ao abrir a seção de novo. */
export class ListasPorSecao {
  private readonly pedidas = new Set<ListaDaSecao>();

  /** As listas desta seção que ainda não foram pedidas — já marcadas como pedidas. */
  abrir(secao: string, isGestor: boolean): ListaDaSecao[] {
    const faltam = listasDaSecao(secao, isGestor).filter((l) => !this.pedidas.has(l));
    for (const l of faltam) this.pedidas.add(l);
    return faltam;
  }

  /** A leitura falhou: a próxima abertura da seção lê de novo. */
  falhou(lista: ListaDaSecao): void {
    this.pedidas.delete(lista);
  }
}

export type SituacaoDaLista = 'lendo' | 'ok' | 'falhou';
export type EstadoDaLista = { situacao: SituacaoDaLista; erro?: string };

/** Lista que se grava inteira: só com a leitura feita. Não lida (nem pedida), lendo ou com a leitura falha → não grava. */
export function podeGravarLista(estado: EstadoDaLista | undefined): boolean {
  return estado?.situacao === 'ok';
}
