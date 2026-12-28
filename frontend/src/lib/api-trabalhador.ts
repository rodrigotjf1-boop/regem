// CLIENTE DA PÁGINA DO TRABALHADOR (`/t/<código>`; frente 3 da contratação, fases 6 a 8, migs 589 a 591; protótipo
// `mockups/regem-contratacao-intermitente.html`, abas "Convocação", seção 6, e "Conta do dia", seção 3). O intermitente não tem login no Regem: ele abre o
// link com código que chegou no WhatsApp, e a página mostra só o que é dele — as convocações, os turnos oferecidos, as contas e, desde a
// mig 632, o treino e o equipamento que só ele confirma (também de quem não é intermitente e não tem login). Fica
// fora do `api.ts` (arquivo de todos) e repete o essencial do `pub` dele, como o `api-admissao-publica.ts`: a origem da API
// pela MESMA função (`apiBase`, V58), sem cookie nem cabeçalho de sessão (`credentials: 'omit'` — a página não é de quem está
// logado no Regem), sem cache e sem `Referer`, o 429 em português (ERR-514).
//
// O link errado, vencido, de outra pessoa ou de quem saiu: a MESMA resposta (404 `{ vencido: true }`) — a página diz "Este
// link venceu" e ninguém descobre se o código existe. Nada fica guardado no aparelho.
import { nomeDoAnexo } from './anexo-do-servidor';
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase } from './api';
import type { LinhasDoRecibo } from './api-conta-do-dia';
import type { Confirmou, ItemParaConfirmar, ParaEla } from './saude-trabalho';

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
  /** Ausente na API de antes da fase 8 (a tela e a API sobem em paralelo). */
  contas?: ItemDeConta[];
};

/** Uma linha de "Suas contas" (fase 8). O `id` é o da convocação. */
export type ItemDeConta = {
  id: string;
  /** "2027-01-19": o dia do turno. */
  data: string;
  /** "ter., 19/01 · R$ 515,60 · pago em 20/01" / "ter., 19/01 · a loja está conferindo". */
  texto: string;
};

/** A conta aberta. Os valores em centavos; nulos enquanto a loja confere. */
export type ContaDoTrabalhador = {
  /** "ter., 19/01". */
  dia: string;
  situacao: 'conferindo' | 'paga' | 'confirmada';
  /** "Conta de ter., 19/01" / "Recibo de ter., 19/01". */
  titulo: string;
  /** "O recibo aparece aqui quando a loja pagar." */
  detalhe: string | null;
  bruto: number | null;
  inss: number | null;
  liquido: number | null;
  /** "pago no Pix às 10h30". */
  pagoTexto: string | null;
  /** As linhas do recibo, as mesmas do PDF. */
  parcelas: LinhasDoRecibo | null;
  /** "20/01, 10h52". */
  confirmadaEm: string | null;
  duvidas: { texto: string; em: string; resposta: string | null }[];
  podeConfirmar: boolean;
  podeDuvidar: boolean;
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

async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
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
  return res;
}
const pedir = async <T>(caminho: string, opcoes?: RequestInit): Promise<T> => (await chamar(caminho, opcoes)).json() as Promise<T>;

const doCodigo = (codigo: string) => encodeURIComponent(codigo);
const postar = (corpo: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(corpo),
});

/** Abre a página: a loja, o primeiro nome, as convocações, os turnos oferecidos que esperam a resposta e as contas. */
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

const daConta = (codigo: string, id: string) => `${doCodigo(codigo)}/contas/${encodeURIComponent(id)}`;

/** Uma conta da pessoa do link. */
export function lerContaDoTrabalhador(codigo: string, id: string): Promise<ContaDoTrabalhador> {
  return pedir<ContaDoTrabalhador>(daConta(codigo, id));
}

/** O PDF do recibo, o mesmo que foi ao WhatsApp. */
export async function baixarReciboDoTrabalhador(codigo: string, id: string): Promise<{ blob: Blob; nome: string | null }> {
  const res = await chamar(`${daConta(codigo, id)}/recibo`);
  return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) };
}

/** "Confirmo que recebi" (repetir devolve a hora da 1ª vez). A conta se relê depois. */
export function confirmarRecibo(codigo: string, id: string): Promise<unknown> {
  return pedir(`${daConta(codigo, id)}/confirmar`, postar({}));
}

/** O treino e o equipamento que esperam a confirmação dela. O 404 vale como nenhum: a API de antes não tem a rota, e do link vencido quem fala é a página. */
export async function lerSaudeDoTrabalhador(codigo: string): Promise<ItemParaConfirmar[]> {
  try {
    return (await pedir<ParaEla>(`${doCodigo(codigo)}/saude`))?.itens ?? [];
  } catch (e) {
    if (linkVenceu(e)) return [];
    throw e;
  }
}

/** "Li e entendi", "Fiz este treino", "Recebi" (repetir devolve a hora da 1ª vez). O que não espera mais por ela: 404 `ANOTACAO_NAO_ENCONTRADA`. */
export function confirmarSaudeDoTrabalhador(codigo: string, que: ItemParaConfirmar['que'], id: string): Promise<Confirmou> {
  return pedir<Confirmou>(`${doCodigo(codigo)}/saude/${que}/${encodeURIComponent(id)}/confirmar`, postar({}));
}

/** "Tenho uma dúvida": de 3 a 500 letras; a loja responde pelo WhatsApp. */
export function mandarDuvida(codigo: string, id: string, texto: string): Promise<unknown> {
  return pedir(`${daConta(codigo, id)}/duvida`, postar({ texto }));
}
