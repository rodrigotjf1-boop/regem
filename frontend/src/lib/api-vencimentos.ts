// CLIENTE DA API DE VENCIMENTOS (fases V1 e V3; protótipo `mockups/regem-vencimentos.html`, VD-1 a VD-9; mig 602 e 605). Fica fora do
// `api.ts` (arquivo de todos) e repete o essencial do `req` dele, como o da contratação: o cookie da nuvem ou o Bearer, a loja
// em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514), o 413 do arquivo e o
// erro com o `code` do servidor. Só nuvem (VD-8).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type { AditivoDoPapel, Encerrado, FichaDoPapel, OpcoesDoLeitor } from './api-leitor';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

/** O que a recusa traz além da mensagem e do código (a conta do mês que já existe, o desfecho que já está anotado). */
function doErro(corpo: any): unknown {
  if (corpo?.details !== undefined) return corpo.details;
  const { message: _mensagem, code: _codigo, statusCode: _status, error: _erro, requestId: _pedido, ...resto } = corpo ?? {};
  return Object.keys(resto).length ? resto : undefined;
}

/** Uma chamada à API. O leitor de documentos e o afastamento (`api-leitor.ts`, `api-afastamento.ts`) usam a mesma. */
export async function pedir(caminho: string, opcoes: RequestInit = {}, comoArquivo = false): Promise<any> {
  const token = getJwt();
  const ehFormulario = typeof FormData !== 'undefined' && opcoes.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        // O envio do arquivo vai sem o Content-Type: o navegador põe o `multipart/form-data` com a fronteira.
        ...(ehFormulario || comoArquivo ? {} : { 'Content-Type': 'application/json' }),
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
    if (res.status === 413) {
      throw new ApiError({ status: 413, code: 'VENCIMENTO_ARQUIVO_GRANDE', message: 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.' });
    }
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: doErro(corpo) });
  }
  if (comoArquivo) return res.blob();
  return res.status === 204 ? null : res.json();
}

/** As duas últimas só existem com o leitor de documentos ligado (LEITOR_DE_PAPEIS). */
export type SituacaoDoPapel = 'vencido' | 'passou' | 'chegando' | 'andamento' | 'faltando' | 'em_dia' | 'para_conferir' | 'sem_ler';

export type PapelDaLista = {
  id: string;
  unidadeId: string;
  loja: string;
  tipo: string;
  categoria: string;
  categoriaNome: string;
  nome: string;
  numero: string | null;
  orgao: string | null;
  /** Só no papel de saúde: de quem é (VD-9 — nunca qual exame). */
  pessoa: string | null;
  venceEm: string | null;
  diaSeguro: string | null;
  folgaDias: number;
  situacao: SituacaoDoPapel;
  quemAbre: 'loja' | 'presidente';
  quemCuidaId: string | null;
  quemCuida: string | null;
  emAndamento: boolean;
  temArquivo: boolean;
  /** O "hoje" da loja do papel (o fuso dela). */
  hoje: string;
  // Com o leitor de documentos ligado:
  /** A próxima data que sai do papel, e não só o vencimento. */
  proximaData?: { nome: string; dia: string } | null;
  temFicha?: boolean;
  suspeito?: boolean;
  /** Quantos aditivos este papel tem (cada um mora dentro dele). */
  aditivos?: number;
  /** Quantas cláusulas esperam o advogado. */
  paraOAdvogado?: number;
  /** O auto de infração já resolvido: a defesa entregue ou a multa paga. */
  encerrado?: Encerrado | null;
};

export type ListaDePapeis = {
  itens: PapelDaLista[];
  total: number;
  contagens: Record<'todos', number> & Partial<Record<SituacaoDoPapel, number>>;
  lojas: { id: string; nome: string }[];
};

export type TipoDePapel = { tipo: string; nome: string; categoria: string; folga: number; soPresidente: boolean };

/** A regra da cidade que está valendo para um papel (fase V3): só sugestão — a data que vale é a escrita no papel. */
export type RegraDaCidade = {
  /** "Rio de Janeiro, RJ", "SP (estado)" ou "Brasil". */
  onde: string;
  prazoTipo: 'meses' | 'dia_fixo' | 'ultimo_dia_util' | 'sem_validade' | 'texto';
  prazo: string;
  folga: number | null;
  norma: string;
  /** O endereço oficial da norma (só `https`). */
  normaUrl: string | null;
  observacao: string | null;
  conferidaEm: string;
  /** A próxima data que a regra propõe para o papel renovado hoje. */
  proxima: string | null;
};

export type OpcoesDeVencimentos = {
  nivel: 'presidente' | 'gerente';
  lojas: { id: string; nome: string; hoje: string; cidade?: string | null; regras?: Record<string, RegraDaCidade> }[];
  tipos: TipoDePapel[];
  categorias: { id: string; nome: string }[];
  pessoas: { id: string; nome: string; unidadeId: string | null }[];
  limiteDoArquivo: number;
  /** Só com o leitor de documentos ligado: sem ele, a tela é a de antes. */
  leitor?: OpcoesDoLeitor;
};

export type PapelDetalhe = {
  id: string;
  unidadeId: string;
  loja: string;
  hoje: string;
  tipo: string;
  categoria: string;
  categoriaNome: string;
  nome: string;
  numero: string | null;
  orgao: string | null;
  observacao: string | null;
  pessoa: string | null;
  colaboradorId: string | null;
  venceEm: string | null;
  diaSeguro: string | null;
  folgaDias: number;
  folgaDaDms: number | null;
  situacao: SituacaoDoPapel | null;
  marca: 'guardado' | 'faltando' | 'nao_se_aplica';
  quemAbre: 'loja' | 'presidente';
  quemAbreNaTela: string;
  quemCuidaId: string | null;
  quemCuida: string | null;
  andamentoDesde: string | null;
  andamentoPorNome: string | null;
  arquivo: { nome: string; mime: string; bytes: number } | null;
  manutencaoPedida: boolean;
  substituidoEm: string | null;
  deOndeVemOPrazo: string;
  regra?: RegraDaCidade | null;
  /** Por que não há regra da cidade para este papel (sem cidade, sem regra, conferência vencida). */
  semRegra?: string | null;
  historico: { id: string; venceEm: string | null; substituidoEm: string | null; temArquivo: boolean; apagado: boolean }[];
  trilha: { acao: string; frase: string; quem: string | null; em: string }[];
  // Com o leitor de documentos ligado:
  encerrado?: Encerrado | null;
  /** Este papel é um aditivo: o contrato que ele completa. */
  aditivoDe?: { id: string; nome: string } | null;
  /** As datas deste contrato são as que o aditivo escreveu. */
  datasDoAditivo?: { id: string; nome: string } | null;
  aditivos?: AditivoDoPapel[];
  /** `null` = papel sem campos próprios, sem arquivo ou renovado. */
  leitura?: FichaDoPapel | null;
};

export type ItemQueAPrecisa = {
  tipo: string;
  nome: string;
  estado: 'guardado' | 'faltando' | 'nao_se_aplica' | null;
  regra?: RegraDaCidade | null;
  semRegra?: string | null;
};

export type OQueALojaPrecisa = {
  loja: { id: string; nome: string; cidade?: string | null };
  /** O Regem não sabe a cidade da loja: onde preencher. */
  semCidade?: string | null;
  itens: ItemQueAPrecisa[];
};

/** O corpo de guardar e de editar — só os campos que o servidor aceita (V158). */
export type CamposDoPapel = Partial<{
  unidadeId: string;
  tipo: string;
  nome: string;
  numero: string;
  orgao: string;
  observacao: string;
  venceEm: string;
  folgaDias: string;
  quemCuidaId: string;
  quemAbre: 'loja' | 'presidente';
  colaboradorId: string;
}>;

/**
 * O que a leitura da foto devolve (fase V2). Nada é gravado: os campos lidos só preenchem a gaveta. O papel de saúde e o
 * reservado (para quem não é o presidente) voltam sem nenhum campo.
 */
export type PapelLido =
  | {
      situacao: 'lido';
      tipo: string;
      numero: string | null;
      orgao: string | null;
      venceEm: string | null;
      dataEscrita: string | null;
      ondeLeu: string | null;
      motivo: string | null;
    }
  | { situacao: 'saude' }
  | { situacao: 'so_presidente'; motivo: string }
  | { situacao: 'nao_e_papel'; motivo: string | null }
  | { situacao: 'sem_leitura'; motivo: string };

export function formulario(campos: Record<string, string | undefined>, arquivo?: File | null): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) if (v !== undefined) f.append(k, v);
  if (arquivo) f.append('arquivo', arquivo);
  return f;
}

export const apiVencimentos = {
  listar: (q: { situacao?: string; categoria?: string; unidadeId?: string; busca?: string; limite?: number; deslocamento?: number }): Promise<ListaDePapeis> => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
    return pedir(`/vencimentos${p.size ? `?${p.toString()}` : ''}`);
  },
  opcoes: (): Promise<OpcoesDeVencimentos> => pedir('/vencimentos/opcoes'),
  detalhe: (id: string): Promise<PapelDetalhe> => pedir(`/vencimentos/${encodeURIComponent(id)}`),
  /** Lê a foto ou o PDF para preencher a gaveta (só `unidadeId` e o arquivo — V158). Nada é gravado. */
  ler: (unidadeId: string | undefined, arquivo: File): Promise<PapelLido> =>
    pedir('/vencimentos/ler', { method: 'POST', body: formulario({ unidadeId }, arquivo) }) as Promise<PapelLido>,
  guardar: (campos: CamposDoPapel, arquivo?: File | null) =>
    pedir('/vencimentos', { method: 'POST', body: formulario(campos, arquivo) }) as Promise<{ id: string; venceEm: string | null; diaSeguro: string | null; folgaDias: number; nome: string; avisoEm: string | null }>,
  editar: (id: string, campos: CamposDoPapel, arquivo?: File | null) =>
    pedir(`/vencimentos/${encodeURIComponent(id)}`, { method: 'PUT', body: formulario(campos, arquivo) }) as Promise<{ id: string; mudou: string[] }>,
  resolvendo: (id: string) => pedir(`/vencimentos/${encodeURIComponent(id)}/resolvendo`, { method: 'POST', body: JSON.stringify({}) }),
  renovar: (id: string, venceEm: string, arquivo?: File | null) =>
    pedir(`/vencimentos/${encodeURIComponent(id)}/renovar`, { method: 'POST', body: formulario({ venceEm }, arquivo) }) as Promise<{ id: string; venceEm: string; diaSeguro: string | null }>,
  manutencao: (id: string) => pedir(`/vencimentos/${encodeURIComponent(id)}/manutencao`, { method: 'POST' }) as Promise<{ jaAberto: boolean }>,
  apagar: (id: string) => pedir(`/vencimentos/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  arquivo: (id: string): Promise<Blob> => pedir(`/vencimentos/${encodeURIComponent(id)}/arquivo`, {}, true),
  precisa: (unidadeId?: string): Promise<OQueALojaPrecisa> =>
    pedir(`/vencimentos/precisa${unidadeId ? `?unidadeId=${encodeURIComponent(unidadeId)}` : ''}`),
  marcarPrecisa: (corpo: { unidadeId?: string; tipo: string; marca: 'faltando' | 'nao_se_aplica' | null }) =>
    pedir('/vencimentos/precisa', { method: 'POST', body: JSON.stringify(corpo) }) as Promise<{ tipo: string; estado: string | null }>,
};
