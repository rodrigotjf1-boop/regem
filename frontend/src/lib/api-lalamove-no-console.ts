// CLIENTE DO CONSOLE DA DMS PARA A LALAMOVE DE CADA LOJA (`backend/src/modules/entregador-de-fora/entregador-de-fora-console.controller.ts`): o token da
// distribuição, nunca o da loja. A chave e o segredo vão uma vez no corpo do "Guardar" e não voltam.
import { semFraseInterna } from './api-lucro';
import { pedirDist } from './api-ponto-oficial';
import type { ChaveNova, LojaNoConsole, LojasNoConsole, SituacaoDaChave } from './lalamove-no-console';

const BASE = '/distribuicao/entregador-de-fora';
/** A falha de dentro do servidor vem sem a frase dela: a tela diz o que não deu. */
const pedir = <T>(caminho: string, corpo?: unknown): Promise<T> =>
  pedirDist(`${BASE}${caminho}`, corpo).catch((e: unknown) => {
    throw semFraseInterna(e);
  });

export const apiLalamoveNoConsole = {
  /** As lojas com a chave da Lalamove; com `busca`, as que têm aquele nome, com ou sem chave. */
  lojas: (busca: string) => pedir<LojasNoConsole>(busca ? `?busca=${encodeURIComponent(busca)}` : ''),
  /** Guarda a chave, ou troca a de antes, com a situação que a tela mostrou (409 se mudou). */
  guardar: (unidadeId: string, c: ChaveNova, situacaoVista: SituacaoDaChave) =>
    pedir<{ loja: LojaNoConsole }>(`/lojas/${encodeURIComponent(unidadeId)}/lalamove`, { chave: c.chave, segredo: c.segredo, ambiente: c.ambiente, situacaoVista }),
  tirar: (unidadeId: string, situacaoVista: SituacaoDaChave) => pedir<{ loja: LojaNoConsole }>(`/lojas/${encodeURIComponent(unidadeId)}/lalamove/tirar`, { situacaoVista }),
};
