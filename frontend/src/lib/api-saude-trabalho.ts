// CLIENTE DA API DA SAÚDE E SEGURANÇA DO TRABALHO (protótipo `mockups/regem-saude-e-seguranca.html`; mig 632), e a chamada que o da parte
// "Loja" (`api-saude-loja.ts`) e o dos acidentes (`api-saude-acidentes.ts`) usam. Fica fora do `api.ts` (arquivo
// de todos) e repete o essencial do `req` dele, como o dos prazos das pessoas: o cookie da nuvem ou o Bearer, a loja em uso no
// `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o `code` e os `details` do servidor. Só na nuvem.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/saude-trabalho/dto/saude-trabalho.dto.ts`): nenhum deles é
// lugar de escrever sobre a saúde de alguém. O `pedido` é a chave do toque, a mesma numa nova tentativa sem resposta
// (`components/prazos-pessoas/use-envio.ts`).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import type {
  AjustesNaTela,
  Anotado,
  ClinicaDaLoja,
  Confirmou,
  DatasGravadas,
  DatasNaTela,
  FuncoesNaTela,
  GavetaDaPessoa,
  Grupo,
  GrupoParaMudar,
  ItemParaConfirmar,
  ListaDaEquipe,
  Mandado,
  Maquina,
  MotivoDaTroca,
  OrigemDoPrazo,
  ParaEla,
  PedidoMandado,
  PedidoNaTela,
  QueSeAnota,
  TipoDeExame,
  Treino,
  ValoresDosAjustes,
} from './saude-trabalho';

/* eslint-disable @typescript-eslint/no-explicit-any */

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

/** A recusa de um campo vem com o nome técnico dele ("ensinou: o nome de quem ensinou…"): a pessoa lê só a frase. */
const semONomeDoCampo = (msg: string): string => {
  const frase = msg.replace(/(^|[.!?] )[a-z][A-Za-z]*: /g, '$1');
  return frase.charAt(0).toUpperCase() + frase.slice(1);
};

async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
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
    const dito = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    const msg = corpo?.code === 'CORPO_INVALIDO' && typeof dito === 'string' ? semONomeDoCampo(dito) : dito;
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    throw new ApiError({ status: res.status, message: res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  return res;
}
export const pedir = async <T>(caminho: string, opcoes: RequestInit = {}): Promise<T> => (await (await chamar(caminho, opcoes)).json()) as T;
export const enviar = <T>(caminho: string, corpo: unknown): Promise<T> => pedir<T>(caminho, { method: 'POST', body: JSON.stringify(corpo) });
/** Uma foto ou um papel guardado. `nome`: o que o arquivo leva se o servidor não disser outro. */
export const arquivoDa = async (caminho: string, nome: string): Promise<{ blob: Blob; nome: string }> => {
  const res = await chamar(caminho);
  return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? nome };
};

const BASE = '/saude-trabalho';
const daPessoa = (id: string, acao = '') => `${BASE}/pessoas/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;
export const comConsulta = (caminho: string, q: Record<string, string | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const texto = p.toString();
  return texto ? `${caminho}?${texto}` : caminho;
};

export interface FiltroDaEquipe { situacao?: string; loja?: string; busca?: string }
/** O estado que a pessoa viu e a chave do toque. */
export interface Toque { versao: string; pedido: string }

export const apiSaude = {
  /** A leitura leve do menu. */
  disponivel: () => pedir<{ disponivel: boolean }>(`${BASE}/disponivel`),
  listar: (f: FiltroDaEquipe = {}) => pedir<ListaDaEquipe>(comConsulta(BASE, { ...f })),
  ver: (id: string) => pedir<GavetaDaPessoa>(daPessoa(id)),

  exame: (id: string, c: Toque & { dia: string; tipo: TipoDeExame; pode: boolean }) => enviar<Anotado>(daPessoa(id, 'exame'), c),
  mudanca: (id: string, c: Toque & { dia: string; funcao: string }) => enviar<Anotado>(daPessoa(id, 'mudanca'), c),
  treino: (id: string, c: Toque & { treino: Treino; dia: string; ensinou: string }) => enviar<Anotado>(daPessoa(id, 'treino'), c),
  entrega: (id: string, c: Toque & { peca: string; dia: string; ca?: string; quantidade: number; trocaMotivo?: MotivoDaTroca }) => enviar<Anotado>(daPessoa(id, 'entrega'), c),
  /** `motivo` nulo: não precisa mais trocar. */
  trocar: (id: string, c: { versao: string; entrega: string; motivo: MotivoDaTroca | null }) => enviar<Anotado>(daPessoa(id, 'trocar'), c),
  desfazer: (id: string, c: { que: QueSeAnota; anotacao: string }) => enviar<Anotado>(daPessoa(id, 'desfazer'), c),
  /** Para o celular da pessoa: o texto do extintor, e o que espera ela confirmar. O link nunca volta. */
  extintor: (id: string, c: { pedido: string }) => enviar<Mandado>(daPessoa(id, 'extintor'), c),
  pedir: (id: string) => enviar<Mandado>(daPessoa(id, 'pedir'), {}),
  /** `anotacao`: "treino/<id>" ou "entrega/<id>", como o servidor a chama. */
  guardarPapel: (id: string, anotacao: string, arquivo: File) => {
    const [que, linha] = anotacao.split('/');
    const f = new FormData();
    f.append('arquivo', arquivo, arquivo.name);
    return pedir<Anotado>(`${daPessoa(id, 'papel')}/${encodeURIComponent(que)}/${encodeURIComponent(linha)}`, { method: 'POST', body: f });
  },
  papel: (id: string, papel: string) => arquivoDa(`${daPessoa(id, 'papel')}/${encodeURIComponent(papel)}`, 'papel-assinado'),

  /** A mensagem à clínica, como sairia agora. Sem o dia, o que a loja tem de mais calmo. */
  marcar: (pessoas: readonly string[], dia?: string) => pedir<PedidoNaTela>(comConsulta(`${BASE}/marcar`, { pessoas: pessoas.join(','), dia })),
  mandar: (c: Toque & { pessoas: string[]; dia: string; confirmacao: string }) => enviar<PedidoMandado>(`${BASE}/marcar`, c),

  datas: () => pedir<DatasNaTela>(`${BASE}/datas`),
  gravarDatas: (c: { pessoas: { id: string; dia: string }[]; pedido: string }) => enviar<DatasGravadas>(`${BASE}/datas`, c),

  // Só do presidente.
  funcoes: () => pedir<FuncoesNaTela>(`${BASE}/funcoes`),
  dizerOGrupo: (c: { funcoes: { id: string; grupo: Grupo }[] }) => enviar<FuncoesNaTela & { feito: true; gravadas: number; repetido: boolean }>(`${BASE}/funcoes`, c),
  mudarGrupo: (grupo: Grupo, c: { meses: number; origem: OrigemDoPrazo; maquinas: Maquina[]; equipamento: string[]; versao: string }) =>
    enviar<{ feito: true; repetido: boolean; grupo: GrupoParaMudar }>(`${BASE}/grupos/${grupo}`, c),
  ajustes: () => pedir<AjustesNaTela>(`${BASE}/ajustes`),
  gravarAjustes: (c: { versao: string } & Partial<ValoresDosAjustes>) => enviar<{ feito: true; repetido: boolean; ajustes: AjustesNaTela }>(`${BASE}/ajustes`, c),
  /** Um dos dois contatos, o outro nulo. */
  guardarClinica: (loja: string, c: { nome: string; telefone: string | null; email: string | null; versao: string }) =>
    enviar<{ feito: true; repetido: boolean; clinica: ClinicaDaLoja }>(`${BASE}/clinicas/${encodeURIComponent(loja)}`, c),
};

/** O que espera quem entrou confirmar, em Tarefas. Ninguém confirma por outra pessoa: a rota não recebe de quem é. */
export const apiMinhaSaude = {
  ler: () => pedir<ParaEla>('/minha-saude'),
  confirmar: (que: ItemParaConfirmar['que'], id: string) => enviar<Confirmou>(`/minha-saude/${que}/${encodeURIComponent(id)}/confirmar`, {}),
};
