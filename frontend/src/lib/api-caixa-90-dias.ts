// CLIENTE DA API DO CAIXA DOS PRÓXIMOS DIAS E DO CUSTO DO DINHEIRO (protótipo `mockups/regem-caixa-e-contratos.html`; mig 648). Fica fora do
// `api.ts` (arquivo de todos) e repete o essencial do `req` dele, como o da agenda de impostos: o cookie da nuvem ou o Bearer, a loja em uso no
// `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o `code` do servidor. Só na nuvem e só do presidente: no servidor
// da loja a rota não existe, e a tela fica como sempre foi.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/caixa-90-dias/dto/caixa-90-dias.dto.ts`). Nenhuma chamada daqui
// paga, antecipa, contrata nem manda mensagem: elas leem, anotam e refazem a previsão.
import type { ApoioDoCaixa, AjustesDoCaixa, ChaveDaSaida, corpoDaProposta, corpoDaRetirada, corpoDosAjustes, CustoDoDinheiro, ProvaDoCaixa, RespostaDoCaixa } from './caixa-90-dias';
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { semPartirValor } from './gorjeta';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function pedir<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
  const token = getJwt();
  const unidade = getUnidadeAtual();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(unidade ? { 'X-Unidade-Id': unidade } : {}),
      },
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
  }
  if (res.status === 401) {
    sessaoExpirou();
    throw new ApiError({ status: 401, code: 'AUTH_UNAUTHENTICATED', message: 'Sessão expirada. Entre novamente.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const corpo = (await res.json().catch(() => ({}))) as { message?: string | string[]; code?: string; details?: unknown };
    const msg = Array.isArray(corpo.message) ? corpo.message.join('; ') : corpo.message;
    // A falha de dentro do servidor não vai à tela com o texto dela: cada quadro diz o que não deu.
    const deDentro = res.status >= 500 && (!corpo.code || corpo.code === 'INTERNAL_ERROR');
    throw new ApiError({ status: res.status, message: deDentro ? '' : msg || `Erro ${res.status}`, code: corpo.code, details: corpo.details });
  }
  return (res.status === 204 ? null : await res.json()) as T;
}
const enviar = <T>(metodo: 'POST' | 'PUT', caminho: string, corpo?: unknown): Promise<T> =>
  pedir<T>(caminho, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });

const BASE = '/caixa-90-dias';
const do_ = (parte: string, id: string, acao = ''): string => `${BASE}/${parte}/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;

/** Gravado. `repetido`: o mesmo pedido outra vez, e nada foi feito de novo. A tela lê de novo depois. */
export interface GravadoNoCaixa { ok: true; repetido?: true }

/** As leituras com frases do servidor: o valor escrito nelas não se parte entre o "R$" e o número. */
export const apiCaixa = {
  ler: (se: ChaveDaSaida | '' = '') => pedir<RespostaDoCaixa>(`${BASE}${se ? `?se=${encodeURIComponent(se)}` : ''}`).then(semPartirValor),
  apoio: () => pedir<ApoioDoCaixa>(`${BASE}/apoio`).then(semPartirValor),
  credito: () => pedir<CustoDoDinheiro>(`${BASE}/credito`).then(semPartirValor),
  previsao: () => pedir<ProvaDoCaixa>(`${BASE}/previsao`).then(semPartirValor),
  ajustes: () => pedir<AjustesDoCaixa>(`${BASE}/ajustes`),
  mudarAjustes: (corpo: ReturnType<typeof corpoDosAjustes>) => enviar<GravadoNoCaixa & { versao: number }>('PUT', `${BASE}/ajustes`, corpo),

  dizerSaldo: (corpo: { id: string; centavos: number }) => enviar<GravadoNoCaixa>('POST', `${BASE}/saldo`, corpo),
  mudarData: (corpo: { id: string; opcao: ChaveDaSaida; chave: string; para: string; centavos: number }) => enviar<GravadoNoCaixa>('POST', `${BASE}/mudancas`, corpo),
  desfazerData: (id: string) => enviar<GravadoNoCaixa>('POST', do_('mudancas', id, 'desfazer')),
  porProposta: (corpo: ReturnType<typeof corpoDaProposta>) => enviar<GravadoNoCaixa>('POST', `${BASE}/propostas`, corpo),
  tirarProposta: (id: string) => enviar<GravadoNoCaixa>('POST', do_('propostas', id, 'tirar')),
  dizerRetirada: (id: string, corpo: ReturnType<typeof corpoDaRetirada>) => enviar<GravadoNoCaixa>('POST', do_('retiradas', id), corpo),
  lembrete: (qual: 'registrato' | 'protege') => enviar<GravadoNoCaixa>('POST', `${BASE}/lembretes`, { qual }),
};
