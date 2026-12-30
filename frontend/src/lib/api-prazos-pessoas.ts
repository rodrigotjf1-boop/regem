// CLIENTE DA API DOS PRAZOS DAS PESSOAS E DO SINDICATO (protótipo `mockups/regem-prazos-das-pessoas.html`; mig 625). Fica fora do `api.ts`
// (arquivo de todos) e repete o essencial do `req` dele, como o das contas a pagar: o cookie da nuvem ou o Bearer, a loja em uso no
// `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o `code` e os `details` do servidor. Só na nuvem.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/prazos-pessoas/dto/prazos-pessoas.dto.ts`). Toda gravação
// leva a `versao` que a pessoa viu e o `pedido`, a chave do toque: a mesma numa nova tentativa sem resposta (`components/prazos-pessoas/use-envio.ts`).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import type { PinDaPagina } from './mister-link';
import type {
  AjustesNaTela,
  CartaoDaPessoa,
  ConvencaoGravada,
  CorpoDaConvencao,
  DadosDaPessoa,
  DadosDeTodos,
  Feito,
  FeriasCombinadas,
  FeriasNaTela,
  GavetaDoPrazo,
  LicencaAnotada,
  LicencasNaTela,
  ListaDosPrazos,
  MesesDeMovimento,
  Papel,
  PreviaDaPlanilha,
  ProtecaoAnotada,
  QualRecado,
  RecadoMandado,
  RecadoNaTela,
  SaidaNaTela,
  SindicatoNaTela,
  ValoresDosAjustes,
} from './prazos-pessoas';

/* eslint-disable @typescript-eslint/no-explicit-any */

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

export async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
  const token = getJwt();
  const ehFormulario = typeof FormData !== 'undefined' && opcoes.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        // O envio do arquivo vai sem o Content-Type: o navegador põe o `multipart/form-data` com a fronteira.
        ...(ehFormulario ? {} : { 'Content-Type': 'application/json' }),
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
export async function pedir<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
  const res = await chamar(caminho, opcoes);
  return (res.status === 204 ? null : await res.json()) as T;
}

const BASE = '/prazos-pessoas';
export const enviar = <T>(caminho: string, corpo: unknown, headers?: Record<string, string>): Promise<T> => pedir<T>(caminho, { method: 'POST', body: JSON.stringify(corpo), ...(headers ? { headers } : {}) });
const doPrazo = (id: string, acao = '') => `${BASE}/prazos/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;
export const comConsulta = (caminho: string, q: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v != null && v !== '') p.set(k, String(v));
  const texto = p.toString();
  return texto ? `${caminho}?${texto}` : caminho;
};

/** O nome que o servidor deu ao arquivo, com os acentos (`filename*`); sem ele, o nome simples do cabeçalho. */
export function nomeNoCabecalho(cabecalho: string | null): string | null {
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cabecalho ?? '');
  if (m) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      /* o cabeçalho veio cortado: vale o nome simples */
    }
  }
  return nomeDoAnexo(cabecalho);
}

export interface FiltroDosPrazos { situacao?: string; tipo?: string; loja?: string; busca?: string }
export interface Toque { versao: string; pedido: string }

export const apiPrazos = {
  /** A leitura leve do menu. */
  disponivel: () => pedir<{ disponivel: boolean }>(`${BASE}/disponivel`),
  pin: () => pedir<PinDaPagina>(`${BASE}/pin`),

  listar: (f: FiltroDosPrazos = {}) => pedir<ListaDosPrazos>(comConsulta(BASE, { ...f })),
  ver: (id: string) => pedir<GavetaDoPrazo>(doPrazo(id)),
  papel: (id: string) => pedir<Papel>(doPrazo(id, 'papel')),
  comprovante: async (id: string): Promise<{ blob: Blob; nome: string }> => {
    const res = await chamar(doPrazo(id, 'comprovante'));
    return { blob: await res.blob(), nome: nomeNoCabecalho(res.headers.get('Content-Disposition')) ?? 'comprovante' };
  },
  anotar: (id: string, c: Toque & { acao: string; dia?: string }) => enviar<Feito>(doPrazo(id, 'anotar'), c),
  adiar: (id: string, c: Toque & { ate: string }) => enviar<Feito>(doPrazo(id, 'adiar'), c),
  decidir: (id: string, c: Toque & { decisao: string; dia?: string; pin: string }) => enviar<Feito>(doPrazo(id, 'decidir'), c),
  nasceu: (id: string, c: Toque & { dia: string }) => enviar<Feito>(doPrazo(id, 'nasceu'), c),
  desfazerFerias: (id: string, c: Toque) => enviar<Feito>(doPrazo(id, 'desfazer-ferias'), c),
  pagamento: (id: string, c: Toque & { dia: string; arquivo: File }) => {
    const f = new FormData();
    f.append('dia', c.dia);
    f.append('versao', c.versao);
    f.append('pedido', c.pedido);
    f.append('arquivo', c.arquivo, c.arquivo.name);
    return pedir<Feito>(doPrazo(id, 'pagamento'), { method: 'POST', body: f });
  },
  /** Desfaz o que acabou de ser anotado (o corpo vai vazio). */
  desfazer: (eventoId: string) => enviar<{ feito: true; repetido: boolean; gaveta: GavetaDoPrazo | null }>(`${BASE}/eventos/${encodeURIComponent(eventoId)}/desfazer`, {}),

  dados: () => pedir<DadosDeTodos>(`${BASE}/dados`),
  gravarDados: (c: { origem?: 'planilha'; pessoas: DadosDaPessoa[] }) => enviar<DadosDeTodos & { gravados: number }>(`${BASE}/dados`, c),
  previa: (arquivo: File) => {
    const f = new FormData();
    f.append('arquivo', arquivo, arquivo.name);
    return pedir<PreviaDaPlanilha>(`${BASE}/dados/planilha/previa`, { method: 'POST', body: f });
  },

  ferias: (pessoa: string, q: { comeca?: string; dias?: number } = {}) => pedir<FeriasNaTela>(comConsulta(`${BASE}/ferias/${encodeURIComponent(pessoa)}`, q)),
  meses: (pessoa: string) => pedir<MesesDeMovimento>(`${BASE}/ferias/${encodeURIComponent(pessoa)}/meses`),
  combinar: (pessoa: string, c: Toque & { comeca: string; dias: number }) => enviar<FeriasCombinadas>(`${BASE}/ferias/${encodeURIComponent(pessoa)}/combinar`, c),

  pessoasDaSaida: () => pedir<{ pessoas: CartaoDaPessoa[] }>(`${BASE}/antes-de-desligar/pessoas`),
  /** Com o dia, a consulta fica anotada na trilha: a tela só chama pelo botão "Ver a conta". */
  saida: (pessoa: string, dia?: string) => pedir<SaidaNaTela>(comConsulta(`${BASE}/antes-de-desligar/${encodeURIComponent(pessoa)}`, { dia })),
  proteger: (pessoa: string, c: Toque & { ate: string | null }) => enviar<ProtecaoAnotada>(`${BASE}/protecao/${encodeURIComponent(pessoa)}`, c),

  licencas: () => pedir<LicencasNaTela>(`${BASE}/licenca-pai`),
  anotarLicenca: (pessoa: string, c: Toque & { dia: string | null }) => enviar<LicencaAnotada>(`${BASE}/licenca-pai/${encodeURIComponent(pessoa)}`, c),

  recado: (q: QualRecado) => pedir<RecadoNaTela>(comConsulta(`${BASE}/recado`, { ...q })),
  mandarRecado: (c: QualRecado & Toque & { texto: string; pin: string }) => enviar<RecadoMandado>(`${BASE}/recado`, c),

  ajustes: () => pedir<AjustesNaTela>(`${BASE}/ajustes`),
  gravarAjustes: (c: { versao: string } & Partial<ValoresDosAjustes>) => enviar<{ feito: true; repetido: boolean; ajustes: AjustesNaTela }>(`${BASE}/ajustes`, c),

  sindicato: () => pedir<SindicatoNaTela>(`${BASE}/sindicato`),
  guardarConvencao: (c: CorpoDaConvencao) => enviar<ConvencaoGravada>(`${BASE}/sindicato`, c),
  mudarConvencao: (id: string, c: CorpoDaConvencao & { versao: string }) => enviar<ConvencaoGravada>(`${BASE}/sindicato/${encodeURIComponent(id)}`, c),
  conferirConvencao: (id: string, c: Toque & { conferidos: string[] }) => enviar<ConvencaoGravada>(`${BASE}/sindicato/${encodeURIComponent(id)}/conferir`, c),
  confirmadaConvencao: (id: string, c: Toque) => enviar<ConvencaoGravada>(`${BASE}/sindicato/${encodeURIComponent(id)}/confirmada`, c),
  apagarConvencao: (id: string, c: Toque) => enviar<ConvencaoGravada>(`${BASE}/sindicato/${encodeURIComponent(id)}/apagar`, c),
  /** O piso continua na Contratação: a mesma rota dos Ajustes de lá, uma loja por vez. */
  guardarPiso: (loja: string, c: { funcaoId: string; valorMes: string; vigenciaInicio: string; fonte: string }) =>
    enviar<{ id: string; repetido: boolean }>('/contratacao/pisos', c, { 'X-Unidade-Id': loja }),
};
