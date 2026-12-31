// CLIENTE DA API DO QUANTO PREPARAR (`backend/src/modules/quanto-preparar`). Só nuvem e desligado de fábrica: a tela pergunta `disponivel`
// antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê, e o `npm run check:quanto-preparar` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { AjustesLidos, AsOrdens, DiaPedido, ItemDoPreparo, ListaDoPreparo, MudancaDoItem, OrdemPedida, PrevistoEReal, UmaOrdem, UmaOrdemPedida, ValoresDosAjustes } from './quanto-preparar';

const BASE = '/quanto-preparar';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T>(caminho: string, corpo: Record<string, unknown>) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));
const no = (id: string) => encodeURIComponent(id);

// A resposta boa vale até recarregar a página, e quem pergunta junto espera a mesma leitura. A falha não fica guardada.
let guardada: boolean | null = null;
let emCurso: Promise<boolean> | null = null;
/** A chave está ligada? Sem resposta é como desligada: Pedidos de produção segue como sempre foi. */
export function lerPreparoDisponivel(): Promise<boolean> {
  if (guardada !== null) return Promise.resolve(guardada);
  emCurso ??= ler<{ ligado?: boolean } | null>('/disponivel')
    .then((r) => (guardada = r?.ligado === true))
    .catch(() => false)
    .finally(() => {
      emCurso = null;
    });
  return emCurso;
}

export const apiPreparo = {
  lista: () => ler<ListaDoPreparo>(''),
  /** A conta de um item, linha por linha, e o que ela errou. */
  item: (loja: string, item: string) => ler<ItemDoPreparo>(`/item?loja=${no(loja)}&item=${no(item)}`),
  previstoEReal: () => ler<PrevistoEReal>('/previsto-e-real'),

  /** As ordens da lista. O segundo toque encontra as do primeiro. */
  abrir: (itens: readonly OrdemPedida[]) => mandar<AsOrdens>('/ordens', { itens: itens.map(({ loja, item, fazer, quantidade }) => ({ loja, item, fazer, quantidade })) }),
  /** Uma ordem com a quantidade que a pessoa decidiu. */
  abrirUma: ({ loja, item, quantidade, motivo, soHoje }: UmaOrdemPedida) => mandar<UmaOrdem>('/ordem', { loja, item, quantidade, motivo, soHoje }),
  /** Nulo: esquece o que foi dito, e volta a valer o estoque. */
  tem: (loja: string, item: string, quanto: number | null) => mandar<{ quanto: number | null }>('/tem', { loja, item, quanto }),
  /** Só o que veio muda. */
  mudarItem: (corpo: MudancaDoItem) => pedir<{ ok: true }>(api.put(`${BASE}/item`, { ...corpo })),
  anotarDia: (corpo: DiaPedido) => mandar<{ id: string }>('/dias', { ...corpo }),
  desfazerDia: (id: string) => pedir<{ ok: true }>(api.del(`${BASE}/dias/${no(id)}`)),

  ajustes: () => ler<AjustesLidos>('/ajustes'),
  /** Só o que mudou. */
  salvarAjustes: (mudou: Partial<ValoresDosAjustes>) => pedir<{ valores: ValoresDosAjustes }>(api.put(`${BASE}/ajustes`, mudou)),
};
