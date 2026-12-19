// CLIENTE DA API DA ADMISSÃO — a gestão (frente 2 da contratação, migs 582 e 583; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Admissão"). Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `req` dele, como o `api-contratacao.ts`: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a
// sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` e os `details` do servidor.
// O 400 do "Contratar" traz a lista `itens` no corpo (o filtro de erros do servidor espalha o corpo da exceção): ela chega em
// `details`. Tudo só nuvem; presidente e gerente com a permissão "Admissões" — o servidor confere tudo de novo.
//
// Os tipos espelham o contrato do servidor (§2 da especificação da frente 2) ao pé da letra. A tela NÃO calcula a lista do
// que falta nem a conferência do "Contratar" (V74): mostra o que a rota devolve.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function pedir(caminho: string, opcoes: RequestInit = {}, comoArquivo = false): Promise<any> {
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
      throw new ApiError({ status: 413, code: 'ARQUIVO_GRANDE', message: 'O arquivo passa de 5 MB. Mande a foto ou o PDF com até 5 MB.' });
    }
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    // `details` do servidor quando houver; senão o corpo inteiro (o 400 do "Contratar" põe a lista `itens` no topo do corpo).
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details ?? corpo });
  }
  if (comoArquivo) return res.blob();
  return res.status === 204 ? null : res.json();
}

// ── os códigos comuns (§1) ──────────────────────────────────────────────────────────────────────────────────────────
export type VinculoDaAdmissao = 'intermitente' | 'clt_12x36' | 'clt_5x2';
export type SituacaoDaAdmissao = 'em_andamento' | 'pronta' | 'encerrada';
export type SituacaoDaLista = 'todas' | 'faltam' | 'prontas' | 'vencido';
export type CodigoDoItem = 'dados' | 'documento' | 'pix' | 'aso' | 'contrato' | 'esocial' | 'vt';
export type EstadoDoItem = 'feito' | 'falta' | 'trava' | 'espera';
export type ResultadoDoEnvio = 'enviado' | 'fora_da_janela' | 'equipe_na_conversa' | 'sem_telefone' | 'falhou';
export type MotivoDoEncerramento = 'desistiu' | 'sem_dados' | 'aso_inapto' | 'outro';
export type TipoDoDocumento = 'doc_frente' | 'doc_verso' | 'aso' | 'contrato_assinado' | 'termo_imagem_assinado';

/** A lista do que falta (`contaDaAdmissao` do servidor, `admissao/comum/itens-da-admissao.ts`). */
export type ItemDaAdmissao = { codigo: CodigoDoItem; titulo: string; estado: EstadoDoItem; detalhe: string };
export type ContaDaAdmissao = {
  itens: ItemDaAdmissao[];
  total: number;
  faltam: number;
  pronta: boolean;
  bloqueio: 'idade' | 'aso_inapto' | null;
  proximo: string | null;
  linkVencido: boolean;
};

// ── a prévia e o "Contratar" ────────────────────────────────────────────────────────────────────────────────────────
export type PedidoDaPrevia = { candidatoId: string; vinculo: VinculoDaAdmissao; horaDiaCentavos?: number; horaNoiteCentavos?: number };
export type ItemDaPrevia = { codigo: string; ok: boolean; titulo: string; detalhe: string };
export type PreviaDaContratacao = {
  candidato: { nome: string; funcao: string | null; decisao: string | null };
  vinculoSugerido: VinculoDaAdmissao | null;
  itens: ItemDaPrevia[];
  horaNoiteMinimaCentavos: number | null;
  vaga?: { id: string; escala: string; salarioMesCentavos: number | null; entrada: string | null; saida: string | null } | null;
};
export type PedidoDeContratar = { vinculo: VinculoDaAdmissao; horaDiaCentavos?: number; horaNoiteCentavos?: number };
/**
 * O link que a ação mandou. `resultado` nulo = esta chamada não mandou nada (outra ação já estava mandando o link — a
 * reserva do envio é do servidor); `venceEm` nulo só no duplo toque do "Contratar" de uma admissão sem link vivo.
 */
export type ResultadoDoLink = { resultado: ResultadoDoEnvio | null; venceEm: string | null; waMe: string | null };
/** `repetido` = o duplo toque: a 1ª vez já tinha contratado; esta devolve a admissão viva, sem mandar outro link (V149). */
export type RespostaDoContratar = {
  ok: boolean;
  colaboradorId: string;
  admissaoId: string;
  vinculo: VinculoDaAdmissao;
  link: ResultadoDoLink;
  repetido?: boolean;
};

// ── a lista e a gaveta ──────────────────────────────────────────────────────────────────────────────────────────────
export type LinhaDaAdmissao = {
  id: string;
  nome: string;
  funcao: string | null;
  vinculo: VinculoDaAdmissao;
  horaDiaCentavos: number | null;
  horaNoiteCentavos: number | null;
  salarioMesCentavos: number | null;
  menor18: boolean;
  situacao: SituacaoDaAdmissao;
  prontaEm: string | null;
  contratadaEm: string;
  faltam: number;
  total: number;
  proximo: string | null;
  linkVencido: boolean;
};
export type ListaDeAdmissoes = { itens: LinhaDaAdmissao[]; contagem: { todas: number; faltam: number; prontas: number; vencido: number } };

export type DocumentoDaAdmissao = { id: string; tipo: TipoDoDocumento; mime: string; bytes: number; enviadoEm: string };
export type GavetaDaAdmissao = {
  id: string;
  nome: string;
  vinculo: VinculoDaAdmissao;
  funcao: string | null;
  horaDiaCentavos: number | null;
  horaNoiteCentavos: number | null;
  salarioMesCentavos: number | null;
  /** `***.456.789-**`; nulo enquanto os dados não chegam pelo link. */
  cpfMascarado: string | null;
  contratadaEm: string;
  contratadaPorNome: string | null;
  situacao: SituacaoDaAdmissao;
  prontaEm: string | null;
  menor18: boolean;
  vagaPede18: boolean;
  conta: ContaDaAdmissao;
  /** Já mascarada pelo servidor (celular `(21) 9****-1234`, e-mail `ana***@***.com`…). */
  pixMascarado: string | null;
  documentos: DocumentoDaAdmissao[];
  termoImagemPedido: boolean | null;
  vt: { quer: boolean | null; meios: string[] };
  link: { venceEm: string | null; enviadoEm: string | null; envio: ResultadoDoEnvio | null; abertoEm: string | null };
  eventos: { em: string; texto: string }[];
  encerrada?: { em: string; motivo: MotivoDoEncerramento; detalhe: string | null } | null;
};

const json = (corpo: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(corpo) });

export const apiAdmissao = {
  /** A conferência do "Contratar", sem gravar (a cada mudança no diálogo). */
  previa: (corpo: PedidoDaPrevia) => pedir('/admissoes/previa', json(corpo)) as Promise<PreviaDaContratacao>,
  /** O "Contratar" com o módulo "Contratação" ligado. Desligado, a ficha usa o `api.vagasContratar` de sempre (corpo `{}`). */
  contratar: (candidatoId: string, corpo: PedidoDeContratar) =>
    pedir(`/vagas/candidatos/${encodeURIComponent(candidatoId)}/contratar`, json(corpo)) as Promise<RespostaDoContratar>,
  lista: (situacao: SituacaoDaLista, vinculo: VinculoDaAdmissao | '') =>
    pedir(`/admissoes?situacao=${situacao}${vinculo ? `&vinculo=${vinculo}` : ''}`) as Promise<ListaDeAdmissoes>,
  ler: (id: string) => pedir(`/admissoes/${encodeURIComponent(id)}`) as Promise<GavetaDaAdmissao>,
  linkNovo: (id: string) => pedir(`/admissoes/${encodeURIComponent(id)}/link`, { method: 'POST' }) as Promise<ResultadoDoLink>,
  /**
   * O arquivo de um documento, decifrado pelo servidor. Uma `<img src>` não leva o Bearer nem a loja: a tela lê o arquivo
   * por aqui e mostra pelo endereço local (`URL.createObjectURL`) — quem chama devolve o endereço (`revokeObjectURL`) ao fechar.
   */
  documentoUrl: async (id: string, docId: string): Promise<string> => {
    const arquivo: Blob = await pedir(`/admissoes/${encodeURIComponent(id)}/documentos/${encodeURIComponent(docId)}`, {}, true);
    return URL.createObjectURL(arquivo);
  },
  conferirDocumento: (id: string, conferencia: 'ok' | 'recusado') => pedir(`/admissoes/${encodeURIComponent(id)}/documento`, json({ conferencia })),
  conferirPix: (id: string, conferencia: 'ok' | 'recusado') => pedir(`/admissoes/${encodeURIComponent(id)}/pix`, json({ conferencia })),
  aso: (id: string, resultado: 'apto' | 'inapto', data: string, arquivo: File) => {
    const corpo = new FormData();
    corpo.append('resultado', resultado);
    corpo.append('data', data);
    corpo.append('arquivo', arquivo);
    return pedir(`/admissoes/${encodeURIComponent(id)}/aso`, { method: 'POST', body: corpo });
  },
  encerrar: (id: string, motivo: MotivoDoEncerramento, detalhe?: string) =>
    pedir(`/admissoes/${encodeURIComponent(id)}/encerrar`, json(motivo === 'outro' ? { motivo, detalhe } : { motivo })),
};

/** A lista `itens` que o 400 do "Contratar" devolve (a mesma régua da prévia, conferida de novo no servidor). */
export function itensDoErro(e: unknown): ItemDaPrevia[] | null {
  if (!(e instanceof ApiError)) return null;
  const itens = (e.details as any)?.itens;
  return Array.isArray(itens) ? (itens as ItemDaPrevia[]) : null;
}

/** O limite do arquivo do ASO (o servidor confere de novo, pelos bytes). */
export const LIMITE_DO_ARQUIVO = 5 * 1024 * 1024;
