// CLIENTE DA API DA CONFERÊNCIA FISCAL (protótipo `mockups/regem-fiscal-do-restaurante.html`, fase FR2; mig 614). Fica fora do `api.ts`
// (arquivo de todos) e repete o essencial do `req` dele, como o dos vencimentos: o cookie da nuvem ou o Bearer, a loja em uso no
// `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` do servidor. Só nuvem.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/fiscal-conferencia/dto`).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import {
  consultaDaLista,
  type AjustesLidos,
  type BebidaEmJaneiro,
  type BuscaDoNcm,
  type Codigos,
  type CodigosNovos,
  type Conferencia,
  type Corrigidos,
  type DentroOuFora,
  type Filtros,
  type Mandado,
  type NotaDeMarco,
  type NotaDeTeste,
  type ProdutoAberto,
  type RegrasDaConferencia,
  type Resposta,
  type ValoresDosAjustes,
  type Visto,
} from './conferencia-fiscal';
import type { PinDaPagina } from './mister-link';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function chamar(caminho: string, opcoes: RequestInit): Promise<Response> {
  const token = getJwt();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/fiscal/conferencia${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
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
    const corpo: any = await res.json().catch(() => ({}));
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    const daTela = res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`;
    throw new ApiError({ status: res.status, message: daTela, code: corpo?.code, details: corpo?.details });
  }
  return res;
}

const ler = async <T>(caminho: string): Promise<T> => (await chamar(caminho, {})).json();
const postar = async <T>(caminho: string, corpo: Record<string, unknown>): Promise<T> =>
  (await chamar(caminho, { method: 'POST', body: JSON.stringify(corpo) })).json();

export type Planilha = { blob: Blob; nome: string };
/** A planilha exige a sessão: um `<a href>` não a leva, então a tela lê o arquivo e o entrega ao navegador. */
async function planilha(caminho: string, reserva: string, opcoes: RequestInit = {}): Promise<Planilha> {
  const res = await chamar(caminho, opcoes);
  return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? reserva };
}

const id = encodeURIComponent;
const vistos = (itens: readonly Visto[]) => itens.map((i) => ({ id: i.id, versao: i.versao }));

/**
 * O pedido saiu e a resposta não chegou (ou ficou pelo caminho): pode ter sido feito. A tela guarda a mesma chave e deixa repetir
 * (V149) — o servidor devolve o que a primeira fez.
 */
export function semResposta(e: unknown): boolean {
  return !(e instanceof ApiError) || e.status === 0 || e.status === 408 || e.status >= 500;
}
export const FALA_SEM_RESPOSTA = 'Não consegui confirmar se deu certo. Tente de novo: o que já foi feito não se repete.';

/** O código da recusa (`PRODUTO_MUDOU`, `PIN_ERRADO`…): é por ele, nunca pela frase, que a tela decide o que fazer. */
export const codigoDaRecusa = (e: unknown): string | undefined => (e instanceof ApiError ? e.code : undefined);

// A disponibilidade é lida UMA vez por sessão da tela (Notas fiscais e o cadastro do produto perguntam): a boa fica guardada, a
// leitura em curso serve a quem pedir junto, e a falha não fica guardada — as abas não aparecem, e a próxima abertura pergunta de novo.
let disponivelGuardado: boolean | null = null;
let disponivelEmCurso: Promise<boolean> | null = null;
export function lerConferenciaDisponivel(): Promise<boolean> {
  if (disponivelGuardado != null) return Promise.resolve(disponivelGuardado);
  if (!disponivelEmCurso)
    disponivelEmCurso = ler<{ disponivel?: boolean }>('/disponivel')
      .then((r) => (disponivelGuardado = r?.disponivel === true))
      .catch(() => false)
      .finally(() => {
        disponivelEmCurso = null;
      });
  return disponivelEmCurso;
}

export type RespostaDoContador = { id: string; versao: string; resposta: Resposta; codigos?: CodigosNovos; observacao?: string };

export const apiConferenciaFiscal = {
  lista: (f: Filtros, pagina: number): Promise<Conferencia> => ler(consultaDaLista(f, pagina)),
  produto: (produtoId: string): Promise<ProdutoAberto> => ler(`/produtos/${id(produtoId)}`),
  lojas: (): Promise<NotaDeMarco> => ler('/lojas'),
  bebidas: (): Promise<BebidaEmJaneiro> => ler('/bebidas'),
  regras: (): Promise<RegrasDaConferencia> => ler('/regras'),
  /** Os que a casa já usa primeiro (os da mesma categoria na frente), depois a tabela oficial. */
  ncm(busca: string, produtoId?: string): Promise<BuscaDoNcm> {
    const q = new URLSearchParams();
    if (busca.trim()) q.set('busca', busca.trim().slice(0, 80));
    if (produtoId) q.set('produtoId', produtoId);
    const s = q.toString();
    return ler(`/ncm${s ? `?${s}` : ''}`);
  },
  /** Qual PIN o diálogo pede e a frase secreta de quem está logado (só o presidente). */
  pin: (): Promise<PinDaPagina> => ler('/pin'),

  planilhaDasBebidas: () => planilha('/bebidas/planilha', 'bebidas.xlsx'),
  /** A planilha dos produtos que vão ao contador. Só baixa: nada fica marcado como mandado. */
  planilhaDosProdutos: (itens: readonly Visto[]) =>
    planilha('/contador/planilha', 'conferencia-fiscal.xlsx', { method: 'POST', body: JSON.stringify({ itens: vistos(itens) }) }),
  /** A planilha de uma lista que já foi: a mesma, como ela estava. */
  planilhaDaLista: (listaId: string) => planilha(`/contador/listas/${id(listaId)}/planilha`, 'conferencia-fiscal.xlsx'),

  mandar: (chave: string, por: 'whatsapp' | 'planilha', itens: readonly Visto[]): Promise<Mandado> =>
    postar('/contador/mandar', { chave, por, itens: vistos(itens) }),
  /** `contador`: quem respondeu, só quando a empresa ainda não tem o contador no cadastro. */
  responder: (r: { respondidoEm: string; contador?: string; respostas: RespostaDoContador[] }): Promise<{ mensagem: string }> =>
    postar('/contador/resposta', { respondidoEm: r.respondidoEm, ...(r.contador ? { contador: r.contador } : {}), respostas: r.respostas }),
  naoSeAplica: (p: Visto, motivo: string): Promise<{ mensagem: string }> =>
    postar(`/produtos/${id(p.id)}/nao-se-aplica`, { versao: p.versao, motivo }),
  voltar: (p: Visto): Promise<{ mensagem: string }> => postar(`/produtos/${id(p.id)}/voltar`, { versao: p.versao }),
  /** Do gerente ao presidente, pelo Mister. `avisado` falso: ninguém recebeu, e a mensagem diz o que fazer. */
  pedir: (p: Visto): Promise<{ avisado: boolean; mensagem: string }> => postar(`/produtos/${id(p.id)}/pedir`, { versao: p.versao }),
  corrigir: (produtoId: string, c: { chave: string; de: Codigos; para: CodigosNovos; pin: string }): Promise<Corrigidos> =>
    postar(`/produtos/${id(produtoId)}/corrigir`, { chave: c.chave, de: c.de, para: c.para, pin: c.pin }),
  corrigirVarios: (c: { chave: string; confirmacao: string; itens: readonly Visto[]; pin: string }): Promise<Corrigidos> =>
    postar('/corrigir-varios', { chave: c.chave, confirmacao: c.confirmacao, itens: vistos(c.itens), pin: c.pin }),

  notaDeTeste: (lojaId: string): Promise<NotaDeTeste> => ler(`/lojas/${id(lojaId)}/nota-de-teste`),
  /** Só no ambiente de teste da SEFAZ. A mesma chave não faz outra nota: devolve o que a primeira fez. */
  fazerNotaDeTeste: (lojaId: string, chave: string): Promise<NotaDeTeste> => postar(`/lojas/${id(lojaId)}/nota-de-teste`, { chave }),
  dentroOuFora: (): Promise<DentroOuFora> => ler('/dentro-ou-fora'),
  planilhaDaConta: () => planilha('/dentro-ou-fora/planilha', 'por-dentro-ou-por-fora.xlsx'),

  ajustes: (): Promise<AjustesLidos> => ler('/ajustes'),
  /** Só o que mudou: o ausente fica como está no servidor (V16). */
  salvarAjustes: (mudou: Partial<ValoresDosAjustes>): Promise<AjustesLidos> => postar('/ajustes', mudou),
};
