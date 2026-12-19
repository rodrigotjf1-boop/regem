// CLIENTE DA API DO eSOCIAL (frente 2 da contratação, mig 585; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "eSocial"). Fica fora do `api.ts` (arquivo de todos), como o `api-contrato.ts`: para a LOJA, o cookie da nuvem ou o Bearer, a
// loja em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o
// `code` do servidor; para o CONSOLE DA DMS, o token da distribuição (outro reino de entrada — o da loja nunca vai junto).
// Tudo só nuvem. Nenhuma resposta traz o CPF inteiro (só o arquivo de "Baixar os dados para a contabilidade") nem o certificado.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getDistToken, getJwt, getUnidadeAtual } from './api';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function erroDaResposta(res: Response): Promise<ApiError> {
  const corpo: any = await res.json().catch(() => ({}));
  const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
  return new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
}

async function pedir(caminho: string, opcoes: RequestInit = {}, comoArquivo = false): Promise<any> {
  const token = getJwt();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        ...(comoArquivo ? {} : { 'Content-Type': 'application/json' }),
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
  if (!res.ok) throw await erroDaResposta(res);
  if (comoArquivo) return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) };
  return res.status === 204 ? null : res.json();
}

/** O nome que o servidor deu ao arquivo (`attachment; filename="…"`). */
function nomeDoAnexo(cabecalho: string | null): string | null {
  const m = /filename="([^"]+)"/.exec(cabecalho ?? '');
  return m ? m[1] : null;
}

// O console da DMS: o token da distribuição. Sem ele (ou vencido), a tela do console volta ao "Entrar" dela.
async function pedirDist(caminho: string, opcoes: RequestInit = {}): Promise<any> {
  const token = getDistToken();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opcoes.headers || {}),
      },
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) throw await erroDaResposta(res);
  return res.status === 204 ? null : res.json();
}

export type EventoDoEsocial = 'S-2190' | 'S-2200';
export type SituacaoDoEnvioEsocial = 'enviando' | 'a_confirmar' | 'aceito' | 'recusado';

/** Uma ocorrência como o eSocial mandou (o código e a frase oficial; sem dado da pessoa) ou criada pelo Regem (`regem-…`). */
export type OcorrenciaDoEsocial = { codigo: string; descricao: string; tipo: string | null; localizacao: string | null };

/** A recusa em linguagem de dono (o servidor traduz; a tela escolhe o desenho pelo `motivo`). */
export type TraducaoDoEsocial = {
  motivo: 'procuracao' | 'dado' | 'formato' | 'certificado' | 'ordem' | 'nao_saiu' | 'sem_resposta' | 'outro';
  titulo: string;
  texto: string;
  oQueFazer: string[];
  dado: string | null;
};

export type EnvioDoEsocial = {
  id: string;
  evento: EventoDoEsocial;
  /** `regem` = o Regem enviou; `contabilidade` = o recibo lançado à mão. */
  origem: 'regem' | 'contabilidade';
  ambiente: 'producao' | 'restrita';
  situacao: SituacaoDoEnvioEsocial;
  recibo: string | null;
  ocorrencias: OcorrenciaDoEsocial[] | null;
  temProtocolo: boolean;
  consultas: number;
  enviadoEm: string | null;
  respondidoEm: string | null;
  conferidoEm: string | null;
  conferidoPorNome: string | null;
  atualizadoEm: string | null;
  erro: string | null;
  /** Só no recusado. */
  traducao?: TraducaoDoEsocial | null;
};

export type ItemDoRegistro = {
  codigo: 'pessoa' | 'contrato' | 'matricula' | 'outros';
  titulo: string;
  origem: string;
  pronto: boolean;
  falta: string[];
};

/** O registro no eSocial de uma admissão (a gaveta). Só os envios da produção; o CPF só mascarado no resumo. */
export type EsocialDaAdmissaoResposta = {
  envioLigado: boolean;
  situacaoDaAdmissao: 'em_andamento' | 'pronta' | 'encerrada';
  vinculo: string;
  primeiroNome: string;
  lojaNome: string;
  /** O que falta para a admissão (S-2200). */
  oQueFalta: string[];
  oQueFaltaPorEvento: Record<EventoDoEsocial, string[]>;
  itens: ItemDoRegistro[];
  matricula: string | null;
  /** AAAA-MM-DD. */
  dataInicio: string | null;
  envios: EnvioDoEsocial[];
  resumo: { rotulo: string; valor: string | null }[];
};

export type AjustesDoEsocialResposta = {
  envioLigado: boolean;
  ligadoEm: string | null;
  ligadoPorNome: string | null;
  procuracao: { estado: 'falta' | 'informada' | 'conferida'; informadaEm: string | null; informadaPorNome: string | null; conferidaEm: string | null };
  dados: {
    pronto: boolean;
    informadosEm: string | null;
    informados: string[];
    faltam: string[];
    cnpjSindicato: string | null;
    lojas: { unidadeId: string; nome: string; cnpj: string | null }[];
    funcoes: { funcaoId: string; nome: string; cbo: string | null; nomeCargo: string | null; emAdmissao: boolean }[];
  };
  teste: { estado: 'esperando' | 'pronto'; em: string | null };
  podeLigar: boolean;
  oQueFaltaParaLigar: string[];
  /** O CNPJ da DMS (o do certificado que assina), para o passo 3 da procuração. */
  cnpjDaDms: string | null;
  /** Só o presidente muda (o servidor confere de novo). */
  podeMudar: boolean;
};

/** O que vai no "Salvar" dos ajustes: só o que mudou (V16). */
export type MudancaDosAjustesDoEsocial = {
  cnpjSindicato?: string | null;
  lojas?: { unidadeId: string; cnpj: string | null }[];
  funcoes?: { funcaoId: string; cbo: string | null; nomeCargo: string | null }[];
  envioLigado?: boolean;
};

// ── Console da DMS ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type CertificadoDaDms = {
  enviado: boolean;
  cnpj: string | null;
  titular: string | null;
  validoDe: string | null;
  validoAte: string | null;
  enviadoPor: string | null;
  enviadoEm: string | null;
};

export type EmpresaNoEsocialDist = {
  tenantId: string;
  nome: string;
  envioLigado: boolean;
  procuracaoInformadaEm: string | null;
  procuracaoConferidaEm: string | null;
  procuracaoConferidaPor: string | null;
  testeRestritaEm: string | null;
  testeRestritaRecibo: string | null;
  testeRestritaPor: string | null;
  ultimoTeste: SituacaoDoEnvioEsocial | null;
};

export type VisaoDoEsocialDist = {
  certificado: CertificadoDaDms;
  empresas: EmpresaNoEsocialDist[];
  recusas: { id: string; tenantId: string; empresa: string; evento: EventoDoEsocial; ambiente: string; quando: string | null; motivo: string; codigos: string[] }[];
  /** A chave de segredos do servidor está configurada (sem ela, o certificado não pode ser guardado). */
  chaveDeSegredos: boolean;
};

export type AdmissaoParaTesteDist = { admissaoId: string; primeiroNome: string; funcaoNome: string; faltasS2190: string[]; faltasS2200: string[] };

const id = (v: string) => encodeURIComponent(v);

export const apiEsocial = {
  daAdmissao: (admissaoId: string): Promise<EsocialDaAdmissaoResposta> => pedir(`/admissoes/${id(admissaoId)}/esocial`),
  gravarDados: (admissaoId: string, dados: { matricula?: string; dataInicio?: string }): Promise<EsocialDaAdmissaoResposta> =>
    pedir(`/admissoes/${id(admissaoId)}/esocial/dados`, { method: 'PUT', body: JSON.stringify(dados) }),
  /** `conferi` vai sempre `true`: a tela só chama com a caixa marcada (o servidor recusa sem ela). */
  enviar: (admissaoId: string, evento: EventoDoEsocial): Promise<EsocialDaAdmissaoResposta> =>
    pedir(`/admissoes/${id(admissaoId)}/esocial/enviar`, { method: 'POST', body: JSON.stringify({ evento, conferi: true }) }),
  consultar: (admissaoId: string): Promise<EsocialDaAdmissaoResposta> => pedir(`/admissoes/${id(admissaoId)}/esocial/consultar`, { method: 'POST' }),
  lancarRecibo: (admissaoId: string, evento: EventoDoEsocial, recibo: string): Promise<EsocialDaAdmissaoResposta> =>
    pedir(`/admissoes/${id(admissaoId)}/esocial/recibo`, { method: 'POST', body: JSON.stringify({ evento, recibo }) }),
  /** O arquivo de texto para a contabilidade (com o CPF inteiro): baixado na hora, nada fica guardado no navegador. */
  paraAContabilidade: (admissaoId: string): Promise<{ blob: Blob; nome: string | null }> =>
    pedir(`/admissoes/${id(admissaoId)}/esocial/para-a-contabilidade`, {}, true),
  ajustes: (): Promise<AjustesDoEsocialResposta> => pedir('/esocial/ajustes'),
  gravarAjustes: (mudanca: MudancaDosAjustesDoEsocial): Promise<AjustesDoEsocialResposta> =>
    pedir('/esocial/ajustes', { method: 'PUT', body: JSON.stringify(mudanca) }),
  informarProcuracao: (): Promise<AjustesDoEsocialResposta> => pedir('/esocial/ajustes/procuracao', { method: 'POST' }),
};

export const apiEsocialDist = {
  visao: (): Promise<VisaoDoEsocialDist> => pedirDist('/distribuicao/esocial'),
  /** O `.pfx` em base64 e a senha: conferidos, guardados cifrados e nunca devolvidos (volta só o público). */
  enviarCertificado: (arquivoBase64: string, senha: string): Promise<CertificadoDaDms> =>
    pedirDist('/distribuicao/esocial/certificado', { method: 'POST', body: JSON.stringify({ arquivoBase64, senha }) }),
  conferirProcuracao: (tenantId: string): Promise<VisaoDoEsocialDist> =>
    pedirDist(`/distribuicao/esocial/empresas/${id(tenantId)}/procuracao-conferida`, { method: 'POST' }),
  admissoesParaTeste: (tenantId: string): Promise<AdmissaoParaTesteDist[]> => pedirDist(`/distribuicao/esocial/empresas/${id(tenantId)}/admissoes`),
  testeNaRestrita: (tenantId: string, admissaoId: string, evento?: EventoDoEsocial): Promise<{ envio: EnvioDoEsocial; visao: VisaoDoEsocialDist }> =>
    pedirDist(`/distribuicao/esocial/empresas/${id(tenantId)}/teste-restrita`, {
      method: 'POST',
      body: JSON.stringify(evento ? { admissaoId, evento } : { admissaoId }),
    }),
  consultarTeste: (tenantId: string): Promise<{ envio: EnvioDoEsocial | null; visao: VisaoDoEsocialDist }> =>
    pedirDist(`/distribuicao/esocial/empresas/${id(tenantId)}/teste-restrita/consultar`, { method: 'POST' }),
};
