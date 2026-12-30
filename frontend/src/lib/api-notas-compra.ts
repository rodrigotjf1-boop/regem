// CLIENTE DA API DAS NOTAS DE COMPRA (fases N1 e N2; protótipo `mockups/regem-notas-de-compra-sefaz.html`, NS-1 a NS-13; mig 612).
// Fica fora do `api.ts` (arquivo de todos) e repete o essencial do `req` dele, como o dos vencimentos: o cookie da nuvem ou o
// Bearer, a loja em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o `code` do servidor. A
// diferença: o 429 com `code` do servidor (LIMITE_DA_CHAVE — o limite de 20 por hora da SEFAZ na busca pela chave) chega com a
// frase dele, com a hora em que libera; o 429 da porta continua a frase geral (ERR-514). Só nuvem (NS-12).
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/notas-compra/dto/notas-compra.dto.ts`).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type { PinDaPagina } from './mister-link';
import type {
  ListaDeNotas,
  LojaDasNotas,
  NotaDetalhe,
  PeriodoDaLista,
  RespostaDaTela,
  ResultadoDaResposta,
  ResultadoDoLote,
  SituacaoDaLista,
  SituacaoDasNotas,
  CienciaDaEmpresa,
} from './notas-compra';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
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
  if (!res.ok) {
    const corpo: any = await res.json().catch(() => ({}));
    // O 429 só leva a frase do servidor quando ele diz qual limite é (o da SEFAZ); o freio da porta fica com a frase geral.
    if (res.status === 429 && corpo?.code !== 'LIMITE_DA_CHAVE') throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu
    // (`handleApiError` com a frase dela). O 503 da SEFAZ (SEFAZ_SEM_RESPOSTA, com `code`) continua com a frase do servidor.
    const daTela = res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`;
    throw new ApiError({ status: res.status, message: daTela, code: corpo?.code, details: corpo?.details });
  }
  return res.status === 204 ? null : res.json();
}

const postar = (caminho: string, corpo: Record<string, unknown> = {}) => pedir(caminho, { method: 'POST', body: JSON.stringify(corpo) });

export type FiltroDasNotas = { situacao?: SituacaoDaLista; busca?: string; unidadeId?: string; periodo?: PeriodoDaLista; pagina?: number };

// A faixa do Estoque pergunta UMA vez por sessão da tela se a busca existe neste ambiente (a aba "Notas de compra" só aparece com
// ela), nunca a cada troca de aba: a resposta boa fica guardada aqui; a leitura em curso serve a quem pedir junto; a falha não fica
// guardada — a aba não aparece, e a próxima abertura da tela pergunta de novo.
let disponivelGuardado: boolean | null = null;
let disponivelEmCurso: Promise<boolean> | null = null;

/** GET /notas-compra/disponivel, lido uma vez por sessão da tela; falhou = false (a aba não aparece). */
export function lerNotasDisponiveis(): Promise<boolean> {
  if (disponivelGuardado != null) return Promise.resolve(disponivelGuardado);
  if (!disponivelEmCurso)
    disponivelEmCurso = pedir('/notas-compra/disponivel')
      .then((r) => {
        disponivelGuardado = r?.disponivel === true;
        return disponivelGuardado;
      })
      .catch(() => false)
      .finally(() => {
        disponivelEmCurso = null;
      });
  return disponivelEmCurso;
}

export const apiNotasCompra = {
  /** GET /notas-compra — a lista, com as contagens e (para o presidente) as notas prontas para o lote. */
  listar(f: FiltroDasNotas): Promise<ListaDeNotas> {
    const q = new URLSearchParams();
    if (f.situacao && f.situacao !== 'todas') q.set('situacao', f.situacao);
    if (f.busca) q.set('busca', f.busca.slice(0, 80));
    if (f.unidadeId) q.set('unidadeId', f.unidadeId);
    if (f.periodo) q.set('periodo', f.periodo);
    if (f.pagina && f.pagina > 1) q.set('pagina', String(f.pagina));
    const s = q.toString();
    return pedir(`/notas-compra${s ? `?${s}` : ''}`);
  },
  situacao: (): Promise<SituacaoDasNotas> => pedir('/notas-compra/situacao'),
  detalhe: (id: string): Promise<NotaDetalhe> => pedir(`/notas-compra/${encodeURIComponent(id)}`),
  /** Qual PIN o diálogo pede e a frase secreta de quem está logado (só o presidente). */
  pin: (): Promise<PinDaPagina> => pedir('/notas-compra/pin'),
  responder(id: string, c: { resposta: RespostaDaTela; pin: string; motivo?: string; justificativa?: string }): Promise<ResultadoDaResposta> {
    const corpo: Record<string, unknown> = { resposta: c.resposta, pin: c.pin };
    if (c.resposta === 'desconhecimento' && c.motivo !== undefined) corpo.motivo = c.motivo;
    if (c.resposta === 'nao_realizada' && c.justificativa !== undefined) corpo.justificativa = c.justificativa;
    return postar(`/notas-compra/${encodeURIComponent(id)}/responder`, corpo);
  },
  /** O que a loja diz da nota que cobra a mais (NS-5), com a versão que a tela mostrou: fica no Regem, nada vai à SEFAZ. */
  anotar: (id: string, anotacao: 'chegou' | 'faltou', versao: string): Promise<{ frase: string }> =>
    postar(`/notas-compra/${encodeURIComponent(id)}/anotar`, { anotacao, versao }),
  /** "Avisar o presidente" (NS-3): o Mister leva o recado; a frase diz se ele recebe. */
  avisarPresidente: (id: string): Promise<{ avisado: boolean; frase: string }> => postar(`/notas-compra/${encodeURIComponent(id)}/avisar-presidente`),
  confirmarLote: (notas: { id: string; versao: string }[], pin: string): Promise<{ confirmadas: number; resultados: ResultadoDoLote[] }> =>
    postar('/notas-compra/confirmar-lote', { notas: notas.map((n) => ({ id: n.id, versao: n.versao })), pin }),
  buscarPelaChave: (chave: string, unidadeId?: string): Promise<{ achou: boolean; frase: string; nota: NotaDetalhe | null }> =>
    postar('/notas-compra/buscar-pela-chave', unidadeId ? { chave, unidadeId } : { chave }),
  ligarLoja: (unidadeId: string): Promise<LojaDasNotas> => postar(`/notas-compra/lojas/${encodeURIComponent(unidadeId)}/ligar`, { soORegemBusca: true }),
  desligarLoja: (unidadeId: string): Promise<LojaDasNotas> => postar(`/notas-compra/lojas/${encodeURIComponent(unidadeId)}/desligar`),
  autorizarCiencia: (pin: string): Promise<CienciaDaEmpresa & { repetido?: boolean }> => postar('/notas-compra/ciencia/autorizar', { pin }),
  desligarCiencia: (): Promise<CienciaDaEmpresa> => postar('/notas-compra/ciencia/desligar'),
};
