// CLIENTE DA API DOS ENTREGADORES E DO MOTOFRETE (frente 5 da contratação, fase 11, migs 594 e 596; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Entregadores"). Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `req` dele, como o `api-conta-do-dia.ts`: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a
// sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` e o corpo do servidor.
//
// SÓ NA NUVEM: a pasta, o km e a NFS-e não existem no servidor da loja. A lista é do presidente, do gerente e da supervisão; a
// gaveta e as gravações, do presidente e do gerente. O CNPJ só chega com a máscara, e os valores em reais vêm nulos para quem não
// tem "Ver valores em R$". A tela não refaz regra nenhuma (V74): a situação da pasta, a da NFS-e e o valor a pagar vêm prontos.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import type { SexoDaPessoa } from './api-conta-do-dia';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
  const token = getJwt();
  const ehFormulario = typeof FormData !== 'undefined' && opcoes.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/entregador/motofrete${caminho}`, {
      ...opcoes,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        // O formulário com o arquivo vai sem o Content-Type: o navegador põe o `multipart/form-data` com a fronteira.
        ...(opcoes.body && !ehFormulario ? { 'Content-Type': 'application/json' } : {}),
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
    const padrao = res.status === 413 ? ARQUIVO_PASSA_DO_LIMITE : `Erro ${res.status}`;
    // O 400 `NFSE_VALOR` traz o total em aberto no topo do corpo: o corpo inteiro chega em `details`.
    throw new ApiError({ status: res.status, message: msg || padrao, code: corpo?.code, details: corpo?.details ?? corpo });
  }
  return res;
}

/** O corpo da resposta (nulo quando a gravação não devolve nada). */
async function pedir<T>(caminho: string, opcoes?: RequestInit): Promise<T> {
  const texto = await (await chamar(caminho, opcoes)).text();
  return (texto ? JSON.parse(texto) : null) as T;
}
const json = (method: 'POST' | 'PUT', corpo: unknown): RequestInit => ({ method, body: JSON.stringify(corpo) });
const de = (id: string) => `/${encodeURIComponent(id)}`;
const comSubstituto = (id?: string) => (id ? `?${new URLSearchParams({ substitutoId: id }).toString()}` : '');
/** O formulário com EXATAMENTE os campos da porta (V158): o campo que não existe não vai. */
function formulario(method: 'POST' | 'PUT', campos: Record<string, string | File | undefined>): RequestInit {
  const corpo = new FormData();
  for (const [nome, valor] of Object.entries(campos)) if (valor !== undefined) corpo.append(nome, valor);
  return { method, body: corpo };
}
async function arquivo(caminho: string): Promise<ArquivoDoServidor> {
  const res = await chamar(caminho);
  return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) };
}
export type ArquivoDoServidor = { blob: Blob; nome: string | null };

/** O limite dos arquivos (o documento da pasta e a NFS-e) e as frases dele: o servidor confere de novo, pelos bytes. */
export const LIMITE_DO_ARQUIVO = 5 * 1024 * 1024;
export const TIPOS_DO_ARQUIVO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const ARQUIVO_PASSA_DO_LIMITE = 'O arquivo passa de 5 MB. Mande em PDF ou uma foto menor.';
export const ARQUIVO_NAO_SERVE = 'O arquivo precisa ser PDF ou foto (JPG, PNG ou WebP).';

// ── o que vem do servidor ───────────────────────────────────────────────────────────────────────────────────────────
export type VinculoDoEntregador = 'clt' | 'intermitente' | 'horista' | 'diarista' | 'pj' | 'autonomo' | 'mei';
export type Veiculo = 'moto' | 'bicicleta' | 'carro' | 'a_pe';
export type ItemDaPasta = 'idade' | 'cnh' | 'curso' | 'colete' | 'moto' | 'inspecao';
export type SituacaoDoItem = 'em_dia' | 'vencendo' | 'vencido' | 'falta';
/** `nao_se_aplica`: quem entrega sem moto não tem a pasta do motofrete. */
export type SituacaoDaPasta = SituacaoDoItem | 'nao_se_aplica';
export type SituacaoDaNfse = 'nao_se_aplica' | 'nada_a_pagar' | 'falta' | 'anexada';

export type EntregadorNaLista = {
  colaboradorId: string;
  nome: string;
  vinculo: VinculoDoEntregador;
  veiculo: Veiculo;
  veiculoInformado: boolean;
  horaDiaCentavos: number | null;
  /** 30 (o empregado que entrega de moto) ou 0. */
  periculosidadePct: number;
  pasta: { situacao: SituacaoDaPasta; itens: { item: ItemDaPasta; situacao: SituacaoDoItem; venceEm: string | null }[] };
  /** Falso: a loja está com a Contratação desligada e o km das saídas não é medido (o servidor antigo não manda). */
  kmMedido?: boolean;
  /** O último dia com saída medida ou convocação trabalhada. `metros` nulo = nenhuma saída medida; `pendentes` = as que esperam o km. */
  ultimoTurno: { data: string; inicio: string | null; fim: string | null; saidas: number; metros: number | null; pendentes: number } | null;
  nfse: SituacaoDaNfse;
};
export type ListaDeEntregadores = {
  /** O dia da loja. */
  hoje: string;
  documentosTravam: boolean;
  /** Presidente e gerente: abrem a gaveta e gravam. */
  podeEditar: boolean;
  verFinanceiro: boolean;
  entregadores: EntregadorNaLista[];
};

export type DocumentoDoMotofrete = {
  item: ItemDaPasta;
  nome: string;
  situacao: SituacaoDoItem;
  venceEm: string | null;
  conferidoEm: string | null;
  conferidoPorNome: string | null;
  temArquivo: boolean;
};
export type PastaDoMotofrete = { situacao: SituacaoDaPasta; itens: DocumentoDoMotofrete[] };
export type SubstitutoDoMei = { id: string; nome: string; indicadoEm: string; indicadoPor: 'app' | 'loja'; pasta: PastaDoMotofrete };
export type SaidaDoEntregador = { id: string; saiuEm: string | null; voltouEm: string | null; paradas: number; metros: number | null; motivo: string | null };
export type DiaDeSaidas = { data: string; saidas: SaidaDoEntregador[]; metros: number; pendentes: number; ressarcirCentavos: number | null; contaId: string | null };
export type NotaDoMei = { id: string; numero: string; emitidaEm: string; cnpjMascarado: string; valorCentavos: number | null; anexadaEm: string; anexadaPorNome: string | null };
export type PagamentoDoMei = {
  situacao: 'falta' | 'anexada' | 'nada_a_pagar';
  periodo: { inicio: string; fim: string };
  entregas: number;
  /** Com a nota anexada, o período, as entregas e o valor são os que ELA cobre (da entrega mais antiga em diante). */
  aPagarCentavos: number | null;
  nota: NotaDoMei | null;
  /** As entregas recebidas depois das que a nota cobre: ficam para a próxima. Sem valor para quem não vê valores em R$. */
  depois?: { entregas: number; centavos: number | null } | null;
  /** `id`: a nota guardada, para abrir de novo (o servidor que não manda deixa a tela sem o "Ver a NFS-e"). */
  ultimaPaga: { id?: string; pagoEm: string; numero: string; valorCentavos: number | null } | null;
};
export type EntregadorAberto = {
  colaboradorId: string;
  nome: string;
  /** Para "o Diego" e "a Ana"; sem ele na ficha, a tela escreve só o nome. */
  sexo?: SexoDaPessoa;
  funcao: string | null;
  vinculo: VinculoDoEntregador;
  veiculo: Veiculo;
  veiculoInformado: boolean;
  periculosidadePct: number;
  hoje: string;
  documentosTravam: boolean;
  horaDiaCentavos: number | null;
  kmCentavos: number | null;
  /** "**.345.678/0001-**" — só do MEI. */
  cnpjMascarado: string | null;
  modeloDePagamento: string;
  pasta: PastaDoMotofrete;
  substituto: SubstitutoDoMei | null;
  diasComEntrega: { mes: string; dias: string[] };
  /** Os últimos 5 dias com saída, do mais novo ao mais antigo. */
  dias: DiaDeSaidas[];
  /** Falso: a Contratação está desligada na loja da pessoa e o km das saídas não é medido (o servidor antigo não manda). */
  kmMedido?: boolean;
  nfse: PagamentoDoMei | null;
};

export type MudancaDoCadastro = { veiculo?: Veiculo; kmCentavos?: number | null; cnpj?: string | null };

export const apiEntregadores = {
  /** Fora do formato combinado é "não li" (ERR-1828): a página guarda a última lista e avisa, nunca cai. */
  lista: async () => {
    const r = await pedir<ListaDeEntregadores | null>('');
    if (!Array.isArray(r?.entregadores)) throw new Error('A resposta do servidor veio fora do formato esperado.');
    return r as ListaDeEntregadores;
  },
  ver: (id: string) => pedir<EntregadorAberto>(de(id)),
  /** O campo ausente fica como está (V16). */
  salvarCadastro: (id: string, corpo: MudancaDoCadastro) => pedir<unknown>(de(id), json('PUT', corpo)),
  salvarAjuste: (documentosTravam: boolean) => pedir<{ documentosTravam: boolean } | null>('/ajustes', json('PUT', { documentosTravam })),

  conferirDocumento: (id: string, item: ItemDaPasta, p: { venceEm?: string; substitutoId?: string; arquivo?: File }) =>
    pedir<unknown>(`${de(id)}/documentos/${item}`, formulario('PUT', { arquivo: p.arquivo, venceEm: p.venceEm, substitutoId: p.substitutoId })),
  tirarDocumento: (id: string, item: ItemDaPasta, substitutoId?: string) =>
    pedir<unknown>(`${de(id)}/documentos/${item}${comSubstituto(substitutoId)}`, { method: 'DELETE' }),
  arquivoDoDocumento: (id: string, item: ItemDaPasta, substitutoId?: string) => arquivo(`${de(id)}/documentos/${item}/arquivo${comSubstituto(substitutoId)}`),

  indicarSubstituto: (id: string, nome: string) => pedir<unknown>(`${de(id)}/substituto`, json('PUT', { nome })),
  retirarSubstituto: (id: string, substitutoId: string) => pedir<unknown>(`${de(id)}/substituto${de(substitutoId)}`, { method: 'DELETE' }),

  anexarNfse: (id: string, p: { arquivo: File; numero: string; emitidaEm: string; cnpj: string; valorCentavos: number }) =>
    pedir<unknown>(
      `${de(id)}/nfse`,
      formulario('POST', { arquivo: p.arquivo, numero: p.numero, emitidaEm: p.emitidaEm, cnpj: p.cnpj, valorCentavos: String(p.valorCentavos) }),
    ),
  tirarNfse: (id: string, notaId: string) => pedir<unknown>(`${de(id)}/nfse${de(notaId)}`, { method: 'DELETE' }),
  arquivoDaNfse: (id: string, notaId: string) => arquivo(`${de(id)}/nfse${de(notaId)}/arquivo`),
};

/** O total em aberto que a recusa `NFSE_VALOR` traz no corpo (o valor da nota não fecha com nenhum corte das entregas). */
export function aPagarDoErro(e: unknown): number | null {
  if (!(e instanceof ApiError) || e.code !== 'NFSE_VALOR') return null;
  const v = (e.details as { aPagarCentavos?: number } | null)?.aPagarCentavos;
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}
