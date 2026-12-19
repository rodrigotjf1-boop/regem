// CLIENTE DA PÁGINA DO TRABALHADOR (`/t/<código>`; frente 3 da contratação, fases 6 e 7, migs 588 e 589; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação", seção 6). O intermitente não tem login no Regem: ele abre o
// link com código que chegou no WhatsApp, e a página mostra só o que é dele — as convocações e os turnos oferecidos. Fica
// fora do `api.ts` (arquivo de todos) e repete o essencial do `pub` dele, como o `api-admissao-publica.ts`: a origem da API
// pela MESMA função (`apiBase`, V58), sem cookie nem cabeçalho de sessão (`credentials: 'omit'` — a página não é de quem está
// logado no Regem), sem cache e sem `Referer`, o 429 em português (ERR-514).
//
// O link errado, vencido, de outra pessoa ou de quem saiu: a MESMA resposta (404 `{ vencido: true }`) — a página diz "Este
// link venceu" e ninguém descobre se o código existe. Nada fica guardado no aparelho.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase } from './api';

export type SituacaoNaPagina = 'esperando' | 'aceita' | 'nao_aceita' | 'sem_resposta' | 'desmarcada';

export type ConvocacaoNaPagina = {
  id: string;
  data: string;
  /** "sáb., 23/01". */
  dia: string;
  /** "19h às 3h". */
  horario: string;
  /** "atendente de salão". */
  funcao: string;
  texto: string;
  /** "Intervalo das 21h às 22h · hora de R$ 50,00". */
  detalhe: string;
  situacao: SituacaoNaPagina;
  /** "Responda até o fim de qui., 21/01. Sem resposta, vale como recusa." / "Você aceitou em 20/01, 11h03" / … */
  situacaoTexto: string;
  podeResponder: boolean;
};

export type OfertaNaPagina = { id: string; data: string; dia: string; horario: string; funcao: string; texto: string };

export type PaginaDoTrabalhador = {
  loja: string;
  primeiroNome: string | null;
  convocacoes: ConvocacaoNaPagina[];
  ofertas: OfertaNaPagina[];
};

export type RespostaDaConvocacao = 'aceito' | 'nao_aceito';
export type RespostaDaOferta = 'posso' | 'nao_posso';

/** O resultado do "Aceito" / "Não aceito": a frase que volta e a situação que vale depois. */
export type ConvocacaoRespondida = {
  estado: 'anotada' | 'ja_respondida' | 'prazo_passou' | 'desmarcada';
  situacao: SituacaoNaPagina | null;
  texto: string | null;
};

export type OfertaRespondida = { estado: 'anotada' | 'ja_respondida'; resposta: RespostaDaOferta | null; texto: string | null };

const MSG_SEM_CONEXAO = 'Sem conexão com o Regem. Confira a internet e tente de novo.';

/** O link venceu (o 404 do servidor, o mesmo para todo código que não abre). */
export function linkVenceu(e: unknown): boolean {
  return e instanceof ApiError && e.status === 404;
}

async function pedir<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/publico/trabalhador/${caminho}`, {
      ...opcoes,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: MSG_SEM_CONEXAO });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const corpo: any = await res.json().catch(() => ({}));
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    throw new ApiError({
      status: res.status,
      message: typeof msg === 'string' && msg ? msg : `Erro ${res.status}`,
      code: typeof corpo?.code === 'string' ? corpo.code : undefined,
    });
  }
  return (await res.json()) as T;
}

const doCodigo = (codigo: string) => encodeURIComponent(codigo);
const postar = (corpo: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(corpo),
});

/** Abre a página: a loja, o primeiro nome, as convocações e os turnos oferecidos que ainda esperam a resposta. */
export function lerPaginaDoTrabalhador(codigo: string): Promise<PaginaDoTrabalhador> {
  return pedir<PaginaDoTrabalhador>(doCodigo(codigo));
}

/** O "Aceito" / "Não aceito" da convocação (a mesma gravação do botão do WhatsApp). */
export function responderConvocacao(codigo: string, id: string, resposta: RespostaDaConvocacao): Promise<ConvocacaoRespondida> {
  return pedir<ConvocacaoRespondida>(`${doCodigo(codigo)}/convocacoes/${encodeURIComponent(id)}`, postar({ resposta }));
}

/** O "Posso" / "Não posso" do turno oferecido. O turno que já não está em aberto: 409 (`OFERTA_ENCERRADA`). */
export function responderOferta(codigo: string, avisoId: string, resposta: RespostaDaOferta): Promise<OfertaRespondida> {
  return pedir<OfertaRespondida>(`${doCodigo(codigo)}/ofertas/${encodeURIComponent(avisoId)}`, postar({ resposta }));
}
