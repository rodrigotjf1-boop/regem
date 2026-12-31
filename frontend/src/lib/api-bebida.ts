// CLIENTE DA API DA BEBIDA ALCOÓLICA PELA INTERNET (`backend/src/modules/lojas-nos-aplicativos/bebida`). Só nuvem, e sem chave: a regra vale para
// toda empresa. Cada gravação devolve a tela inteira de novo. O `npm run check:bebida-pela-internet` compara os corpos com a porta.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { EscolhaDaBebida, QuadroDaBebida, RespostaDaBebida } from './bebida-pela-internet';
import type { PinDaPagina } from './mister-link';

const BASE = '/lojas-nos-aplicativos/bebida';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}

export const apiBebida = {
  quadro: () => pedir<QuadroDaBebida>(api.get(BASE)),
  pin: () => pedir<PinDaPagina>(api.get(`${BASE}/pin`)),
  escolher: ({ escolha, versao, pin }: { escolha: EscolhaDaBebida; versao: number; pin: string }) => pedir<QuadroDaBebida>(api.post(`${BASE}/escolha`, { escolha, versao, pin })),
  /** `visto`: a resposta que a tela mostrava. Sem nenhuma, o campo não vai. */
  marcar: (id: string, { resposta, visto }: { resposta: RespostaDaBebida; visto: RespostaDaBebida | null }) =>
    pedir<QuadroDaBebida>(api.post(`${BASE}/produtos/${encodeURIComponent(id)}`, { resposta, ...(visto ? { visto } : {}) })),
  via: (ligado: boolean) => pedir<QuadroDaBebida>(api.post(`${BASE}/via`, { ligado })),
};
