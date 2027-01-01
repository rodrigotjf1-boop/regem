// CLIENTE DA API DO PONTO OFICIAL PELA SECULLUM (fase P1, mig 588; protótipo `mockups/regem-ponto-secullum.html`). Fica fora
// do `api.ts` (arquivo de todos), como o `api-esocial.ts`: para a LOJA, o cookie da nuvem ou o Bearer, a loja em uso no
// `X-Unidade-Id` (o gerente só lê a dele — o servidor recorta), a sessão expirada (401) que volta ao "Entrar", o 429 em
// português (ERR-514) e o erro com o `code` do servidor; para o CONSOLE DA DMS, o token da distribuição (o da loja nunca vai
// junto). Tudo só na nuvem (`@CloudOnly`). A senha da Secullum vai uma vez no corpo do "Ligar" e do "Religar" e nunca volta.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getDistToken, getJwt, getUnidadeAtual } from './api';
import {
  CAMINHO_DA_ACAO,
  corpoDaAcao,
  corpoDasLojas,
  corpoDoBanco,
  corpoDoDesligar,
  corpoDoLogin,
  pontoNaLoja,
  situacaoLegivel,
  type AcaoDoConsole,
  type DetalheNoConsole,
  type MinhasBatidas,
  type LojaDaLigacao,
  type NaoGravadaDaLoja,
  type PontoNaLoja,
  type PassoDaLigacao,
  type PessoasDoPonto,
  type PontoDeHoje,
  type PontoDoMes,
  type PontoNoConsole,
  type SituacaoDoPonto,
  type TipoDoRelogio,
} from './ponto-oficial';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function erroDaResposta(res: Response): Promise<ApiError> {
  const corpo: any = await res.json().catch(() => ({}));
  const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
  return new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
}

async function pedir(caminho: string, opcoes: RequestInit = {}): Promise<any> {
  const token = getJwt();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
        ...(opcoes.headers || {}),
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
  if (!res.ok) throw await erroDaResposta(res);
  return res.status === 204 ? null : res.json();
}

// O console da DMS: o token da distribuição. Também é por aqui que a aba da Lalamove pede (`api-lalamove-no-console.ts`).
export async function pedirDist(caminho: string, corpo?: unknown): Promise<any> {
  const token = getDistToken();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...(corpo === undefined ? {} : { method: 'POST', body: JSON.stringify(corpo) }),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) throw await erroDaResposta(res);
  return res.json();
}

const post = (caminho: string, corpo: unknown) => pedir(caminho, { method: 'POST', body: JSON.stringify(corpo) });

export const apiPontoOficial = {
  situacao: async (): Promise<SituacaoDoPonto> => {
    const r = await pedir('/ponto-oficial/situacao');
    if (!situacaoLegivel(r)) throw new ApiError({ status: 0, code: 'RESPOSTA_INESPERADA', message: 'O servidor respondeu num formato que esta tela não conhece.' });
    return r;
  },
  hoje: (): Promise<PontoDeHoje> => pedir('/ponto-oficial/hoje'),
  mes: (competencia: string, colaboradorId?: string): Promise<PontoDoMes> => {
    const q = new URLSearchParams({ competencia });
    if (colaboradorId) q.set('colaboradorId', colaboradorId);
    return pedir(`/ponto-oficial/mes?${q.toString()}`);
  },
  pessoas: (): Promise<PessoasDoPonto> => pedir('/ponto-oficial/pessoas'),
  /** Só o presidente. As lojas do passo 3 (também para continuar a ligação que ficou pela metade). */
  lojasDaLigacao: (): Promise<{ estado: string; banco: { id: number; nome: string | null }; lojas: LojaDaLigacao[] }> => pedir('/ponto-oficial/ligacao/lojas'),
  ligar: (email: string, senha: string): Promise<PassoDaLigacao> => post('/ponto-oficial/ligacao', corpoDoLogin(email, senha)),
  escolherBanco: (bancoId: number): Promise<PassoDaLigacao> => post('/ponto-oficial/ligacao/banco', corpoDoBanco(bancoId)),
  gravarLojas: (lojas: { unidadeId: string; usar: boolean; tipoRelogio: TipoDoRelogio | null }[], ciente: boolean): Promise<{ estado: string; lojas: LojaDaLigacao[] }> =>
    post('/ponto-oficial/ligacao/lojas', corpoDasLojas(lojas, ciente)),
  religar: (email: string, senha: string): Promise<{ estado: string }> => post('/ponto-oficial/ligacao/religar', corpoDoLogin(email, senha)),
  desligar: (terminalVoltaAMarcar: boolean): Promise<{ estado: string }> => post('/ponto-oficial/ligacao/desligar', corpoDoDesligar(terminalVoltaAMarcar)),
  console: (): Promise<PontoNoConsole> => pedirDist('/distribuicao/ponto-oficial'),
  /** A gaveta de uma empresa no console: os blocos, as divergências (contagens) e a trilha — sem pessoa. */
  consoleDetalhe: (tenantId: string): Promise<DetalheNoConsole> => pedirDist(`/distribuicao/ponto-oficial/${encodeURIComponent(tenantId)}`),
  /** Uma ação do console, com a situação que a gaveta mostrou (409 se mudou). */
  consoleAgir: (tenantId: string, acao: AcaoDoConsole, corpo: { situacaoVista: string; motivo?: string }): Promise<{ ok: boolean; jaEstava: boolean; situacao: string }> =>
    pedirDist(`/distribuicao/ponto-oficial/${encodeURIComponent(tenantId)}/${CAMINHO_DA_ACAO[acao]}`, corpoDaAcao(acao, corpo)),
  /** "Conferir de novo" (presidente e gerente): a lista de pessoas da Secullum relida na próxima leitura (uma por minuto). */
  conferirPessoas: (): Promise<{ pedido: boolean }> => post('/ponto-oficial/pessoas/conferir', {}),
  /** O "Meu ponto" na loja da Secullum: as minhas batidas dos últimos 7 dias (só na nuvem). */
  minhasBatidas: (): Promise<MinhasBatidas> => pedir('/ponto-oficial/meu/batidas'),
  /** Presidente e gerente, a loja em uso: as marcações do Regem que não foram gravadas (30 dias, até 100). */
  naoGravadas: (): Promise<{ total: number; maisDeCem: boolean; itens: NaoGravadaDaLoja[] }> => pedir('/ponto-oficial/marcacoes-nao-gravadas'),
  /** O "Meu ponto" antes de marcar: a loja em uso bate o ponto na Secullum? (nuvem e servidor da loja; PS-4). */
  pontoNaLoja: async (): Promise<PontoNaLoja> => pontoNaLoja(await pedir('/ponto/situacao')),
};
