// CLIENTE DA API DO CARDÁPIO DE PAPEL (mig 616; protótipo `mockups/regem-cardapio-de-papel.html`). Fica fora do `api.ts` e repete o
// essencial do `req` dele, como o de Vencimentos: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id` (o nome e o
// logotipo da folha são os dela), a sessão expirada (401) que volta ao "Entrar" e o 429 em português (ERR-514). Só nuvem (PA-10).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { baixarAnexo } from './anexo-do-servidor';
import { nomeDoArquivo, type DadosDaGaveta, type FolhaVelha, type OpcoesDaFolha } from './cardapio-de-papel';

async function chamar(caminho: string, corpo?: unknown): Promise<Response> {
  const token = getJwt();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/cardapio-papel${caminho}`, {
      ...(corpo === undefined ? {} : { method: 'POST', body: JSON.stringify(corpo) }),
      credentials: 'include',
      cache: 'no-store',
      headers: {
        ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
      },
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
  }
  if (res.status === 401) {
    clearToken();
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) window.location.href = '/entrar?expirada=1';
    throw new ApiError({ status: 401, code: 'AUTH_UNAUTHENTICATED', message: 'Sessão expirada. Entre novamente.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const erro: any = await res.json().catch(() => ({}));
    const msg = Array.isArray(erro?.message) ? erro.message.join('; ') : erro?.message;
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: erro?.code, details: erro?.details });
  }
  return res;
}

export const apiCardapioDePapel = {
  /** As folhas que saíram e estão com preço antigo. A faixa é um aviso à parte: resposta sem a lista nunca derruba Cadastros. */
  situacao: async (): Promise<{ folhas: FolhaVelha[] }> => {
    const r: any = await (await chamar('')).json();
    return { folhas: Array.isArray(r?.folhas) ? r.folhas : [] };
  },
  opcoes: async (): Promise<DadosDaGaveta> => (await chamar('/opcoes')).json(),
  /** Pede a folha e entrega o arquivo ao navegador. */
  baixar: async (o: OpcoesDaFolha): Promise<void> => baixarAnexo(await (await chamar('/folha', o)).blob(), nomeDoArquivo(o.tipo)),
  /** "Não uso mais o papel": estas folhas param de avisar. */
  dispensar: async (ids: string[]): Promise<{ dispensadas: number }> => (await chamar('/dispensar', { ids })).json(),
};
