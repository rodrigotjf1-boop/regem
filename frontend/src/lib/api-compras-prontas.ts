// CLIENTE DA API DAS COMPRAS PRONTAS (fase F1; `backend/src/modules/compras-prontas`). Só nuvem e desligadas de fábrica: a tela pergunta
// `disponivel` antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê (V100, V158 — a tabela está no alto de
// `dto/compras-prontas.dto.ts`, e o `npm run check:compras-prontas` compara).
import { ApiError, api } from './api';
import type {
  AjustesDasCompras,
  AjustesLidos,
  EntregaDoFornecedor,
  FonteDoMercado,
  ListaDosPrecos,
  ListaDosProntos,
  MarcaDoItem,
  PedidoNaGaveta,
  PrecoNaGaveta,
  ProcuraNoMercado,
  QuantoDoItem,
} from './compras-prontas';

const BASE = '/compras-prontas';

/** A falha do servidor sem código não tem frase para a pessoa ("Internal server error"): sem texto, cada tela diz o que não deu. */
async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    if (e instanceof ApiError && e.status >= 500 && !e.code) throw new ApiError({ status: e.status, message: '', requestId: e.requestId });
    throw e;
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T>(caminho: string, corpo: Record<string, unknown> = {}) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));
const no = (id: string) => encodeURIComponent(id);

// A resposta boa vale até recarregar a página, e quem pergunta junto espera a mesma leitura. A falha não fica guardada: a próxima
// abertura pergunta de novo.
let guardada: boolean | null = null;
let emCurso: Promise<boolean> | null = null;
/** A chave está ligada? A pergunta que não deu certo vira erro: só a página dos ajustes diz isso à pessoa. */
export function perguntarPelasCompras(): Promise<boolean> {
  if (guardada !== null) return Promise.resolve(guardada);
  emCurso ??= ler<{ ligado?: boolean } | null>('/disponivel')
    .then((r) => (guardada = r?.ligado === true))
    .finally(() => {
      emCurso = null;
    });
  return emCurso;
}
/** Para as outras telas, sem resposta é como desligada: elas seguem como sempre foram. */
export const lerComprasDisponiveis = (): Promise<boolean> => perguntarPelasCompras().catch(() => false);

export const apiCompras = {
  pedidos: () => ler<ListaDosProntos>('/pedidos'),
  refazer: () => mandar<ListaDosProntos>('/pedidos/refazer'),
  pedido: (id: string) => ler<PedidoNaGaveta>(`/pedidos/${no(id)}`),
  mudarQuantidades: (id: string, versao: number, itens: QuantoDoItem[]) => mandar<PedidoNaGaveta>(`/pedidos/${no(id)}/quantidades`, { versao, itens }),
  voltar: (id: string, versao: number) => mandar<PedidoNaGaveta>(`/pedidos/${no(id)}/voltar`, { versao }),
  abrir: (id: string, versao: number, marcas: MarcaDoItem[]) =>
    mandar<{ listaId: string; nome: string }>(`/pedidos/${no(id)}/abrir`, marcas.length ? { versao, marcas } : { versao }),

  precos: () => ler<ListaDosPrecos>('/precos'),
  preco: (itemId: string) => ler<PrecoNaGaveta>(`/precos/${no(itemId)}`),
  procurarNoMercado: (itemId: string, busca: string) => ler<ProcuraNoMercado>(`/precos/${no(itemId)}/mercado?${new URLSearchParams({ busca: busca.slice(0, 80) })}`),
  /** `nenhum` = não tem preço público; `null` = desfaz a escolha. */
  ligarAoMercado: (itemId: string, escolha: { fonte: FonteDoMercado; chave: string } | { fonte: 'nenhum' | null }) =>
    mandar<PrecoNaGaveta>(`/precos/${no(itemId)}/mercado`, { ...escolha }),
  deProposito: (itemId: string, vale: boolean) => mandar<PrecoNaGaveta>(`/precos/${no(itemId)}/de-proposito`, { vale }),

  ajustes: () => ler<AjustesLidos>('/ajustes'),
  salvarAjustes: (mudou: Partial<AjustesDasCompras>) => mandar<AjustesLidos>('/ajustes', { ...mudou }),
  entrega: (fornecedorId: string) => ler<EntregaDoFornecedor>(`/fornecedores/${no(fornecedorId)}/entrega`),
  salvarEntrega: (fornecedorId: string, e: Pick<EntregaDoFornecedor, 'versao' | 'dias' | 'entregaAs' | 'pedeAte'>) =>
    mandar<EntregaDoFornecedor>(`/fornecedores/${no(fornecedorId)}/entrega`, { versao: e.versao, dias: e.dias, entregaAs: e.entregaAs, pedeAte: e.pedeAte }),
};
