// CLIENTE DA API DO PACOTE DO CONTADOR (protótipo `mockups/regem-pacote-do-contador.html`, PC-1 a PC-13; mig 631). Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `req` dele, como o da agenda: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o
// `code` do servidor. Só na nuvem: no servidor da loja a rota não existe, e a aba não aparece.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/pacote-contador/dto/pacote.dto.ts`), e os que dependem do formulário são montados em
// `lib/pacote-contador.ts`. A página do escritório, sem login, tem o cliente dela em `api-pacote-publico.ts`.
import { nomeDoAnexo } from './anexo-do-servidor';
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type { corpoDaGuia } from './agenda-obrigacoes';
import type {
  AjustesGravados,
  AjustesNaTela,
  Cobrada,
  Conferida,
  corpoDaMudanca,
  corpoDaPessoaNova,
  corpoDosAjustes,
  FiltroDoMes,
  FiltroDosMeses,
  GuiaAberta,
  Mandado,
  MesesNaTela,
  MesNaTela,
  MesPorDentro,
  Mexida,
  OQueChegou,
  PaginaDoEscritorio,
  ParteId,
  ParteNaTela,
  Pedida,
  Respondida,
  RespostaDaPessoa,
  SemNotaNaTela,
} from './pacote-contador';

/* eslint-disable @typescript-eslint/no-explicit-any */

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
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
  if (!res.ok) {
    const corpo: any = await res.json().catch(() => ({}));
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    throw new ApiError({ status: res.status, message: res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  return res;
}
const ler = async <T>(caminho: string): Promise<T> => (await chamar(caminho)).json() as Promise<T>;
const enviar = async <T>(metodo: 'POST' | 'PATCH', caminho: string, corpo: unknown): Promise<T> => (await chamar(caminho, { method: metodo, body: JSON.stringify(corpo) })).json() as Promise<T>;

const BASE = '/pacote-contador';
const doMes = (mes: string, acao: string): string => `${BASE}/mes/${encodeURIComponent(mes)}/${acao}`;
const daPessoa = (id: string, acao = ''): string => `${BASE}/pessoas/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;
const doQueChegou = (id: string, acao: string): string => `${BASE}/guias/${encodeURIComponent(id)}/${acao}`;
const comConsulta = (caminho: string, campos: Record<string, string | null | undefined>): string => {
  const q = new URLSearchParams();
  for (const [campo, valor] of Object.entries(campos)) if (valor) q.set(campo, valor);
  const consulta = q.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
};

export const apiPacote = {
  disponivel: () => ler<{ disponivel: boolean }>(`${BASE}/disponivel`),

  /** Sem `mes`, o último que fechou. */
  mes: (mes: string | null, f: Partial<FiltroDoMes> = {}) => ler<MesNaTela>(comConsulta(`${BASE}/mes`, { mes, situacao: f.situacao, busca: f.busca?.trim(), lado: f.lado })),
  parte: (mes: string, parte: ParteId) => ler<ParteNaTela>(doMes(mes, `partes/${parte}`)),
  semNota: (mes: string, pagina = 1) => ler<SemNotaNaTela>(comConsulta(doMes(mes, 'sem-nota'), { pagina: pagina > 1 ? String(pagina) : null })),
  comoOContadorVe: (mes: string, pessoaId: string) => ler<PaginaDoEscritorio>(doMes(mes, `contador/${encodeURIComponent(pessoaId)}`)),
  /** "Baixar tudo", antes do envio, e "Baixar a cópia", depois dele. */
  baixar: async (mes: string): Promise<{ blob: Blob; nome: string }> => {
    const res = await chamar(doMes(mes, 'baixar'));
    return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? `pacote-${mes}.zip` };
  },

  mandar: (mes: string, corpo: { chave: string; versao: string; pin: string; confirmacao?: string }) => enviar<Mandado>('POST', doMes(mes, 'mandar'), corpo),
  outroLink: (mes: string, corpo: { chave: string; pessoaId: string; partes: ParteId[]; pin?: string }) => enviar<Mandado>('POST', doMes(mes, 'link'), corpo),
  cobrar: (mes: string, corpo: { chave: string; pessoaId: string; texto: string }) => enviar<Cobrada>('POST', doMes(mes, 'cobrar'), corpo),
  corrigir: (mes: string, corpo: { chave: string; versao: string; pin: string }) => enviar<Mandado>('POST', doMes(mes, 'correcao'), corpo),
  pedir: (mes: string, corpo: { chave: string }) => enviar<Pedida>('POST', doMes(mes, 'pedir'), corpo),
  responder: (mes: string, id: string, corpo: { versao: number; texto: string }) => enviar<Respondida>('POST', doMes(mes, `perguntas/${encodeURIComponent(id)}/responder`), corpo),

  meses: (situacao: FiltroDosMeses) => ler<MesesNaTela>(comConsulta(`${BASE}/meses`, { situacao: situacao === 'todos' ? null : situacao })),
  porDentro: (mes: string) => ler<MesPorDentro>(`${BASE}/meses/${encodeURIComponent(mes)}`),

  /** As guias e os contracheques que o escritório mandou pela página dele. */
  oQueChegou: () => ler<OQueChegou>(`${BASE}/guias`),
  /** Sempre um PDF: a foto vira um antes de ser guardada. */
  baixarOQueChegou: async (id: string): Promise<{ blob: Blob; nome: string }> => {
    const res = await chamar(doQueChegou(id, 'arquivo'));
    return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? 'arquivo-do-escritorio.pdf' };
  },
  /** A primeira vez lê a guia; as outras mostram o que já foi lido. */
  abrirGuia: async (id: string): Promise<GuiaAberta> => (await chamar(doQueChegou(id, 'abrir'), { method: 'POST' })).json(),
  /** O mesmo registro de "Enviar a guia", com o arquivo que chegou. */
  conferirGuia: (id: string, corpo: { versao: number; guia: ReturnType<typeof corpoDaGuia> }) => enviar<Conferida>('POST', doQueChegou(id, 'conferir'), corpo),
  devolver: (id: string, corpo: { versao: number; motivo: string }) => enviar<Mexida>('POST', doQueChegou(id, 'devolver'), corpo),
  guardarNaFolha: (id: string, versao: number) => enviar<Mexida>('POST', doQueChegou(id, 'da-folha'), { versao }),
  /** "Voltar para conferir", o que foi devolvido por engano. */
  reabrir: (id: string, versao: number) => enviar<Mexida>('POST', doQueChegou(id, 'reabrir'), { versao }),

  ajustes: () => ler<AjustesNaTela>(`${BASE}/ajustes`),
  mudarAjustes: (corpo: ReturnType<typeof corpoDosAjustes>) => enviar<AjustesGravados>('PATCH', `${BASE}/ajustes`, corpo),
  novaPessoa: (corpo: ReturnType<typeof corpoDaPessoaNova>) => enviar<RespostaDaPessoa>('POST', `${BASE}/pessoas`, corpo),
  mudarPessoa: (id: string, corpo: ReturnType<typeof corpoDaMudanca>) => enviar<RespostaDaPessoa>('PATCH', daPessoa(id), corpo),
  /** "Mandar os códigos de novo", ao contato que ainda não confirmou. */
  mandarCodigos: (id: string, versao: number) => enviar<RespostaDaPessoa>('POST', daPessoa(id, 'codigos'), { versao }),
  tirarPessoa: (id: string, versao: number) => enviar<{ removida: true }>('POST', daPessoa(id, 'remover'), { versao }),
};
