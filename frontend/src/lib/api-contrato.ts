// CLIENTE DA API DO CONTRATO (frente 2 da contratação: o envelope do contrato e o termo de imagem e voz, mig 584; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Contrato e assinatura"). Fica fora do `api.ts` (arquivo de todos) e
// repete o essencial do `req` dele, como o `api-contratacao.ts`: o cookie da nuvem ou o Bearer, a loja em uso no
// `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` do
// servidor. O 413 do anexar (o papel assinado passa de 5 MB) vira a frase da tela. Tudo só nuvem.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type { ResultadoDoEnvio } from './api-admissao';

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
      throw new ApiError({ status: 413, code: 'CONTRATO_ARQUIVO_GRANDE', message: 'O arquivo passa de 5 MB. Mande a foto ou o PDF com até 5 MB.' });
    }
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  if (comoArquivo) return res.blob();
  return res.status === 204 ? null : res.json();
}

export type TipoDoEnvelope = 'admissao' | 'termo_imagem';
export type ModoDoEnvelope = 'papel' | 'eletronico';
/** No papel: pronto → impresso → anexado. Pela internet: rascunho → enviado → assinado (ou recusado, só o termo; ou vencido). */
export type SituacaoDoEnvelope = 'pronto' | 'impresso' | 'anexado' | 'rascunho' | 'enviado' | 'assinado' | 'recusado' | 'vencido' | 'cancelado';

/** Um envelope como o servidor manda à gaveta (nunca o CPF nem o texto do contrato: só o resumo de cada documento). */
export type EnvelopeDoContrato = {
  id: string;
  tipo: TipoDoEnvelope;
  modelo: string;
  modo: ModoDoEnvelope;
  situacao: SituacaoDoEnvelope;
  versaoTexto: string;
  conteudoSha256: string;
  criadoEm: string | null;
  /** Os documentos do envelope, na ordem ("Contrato de trabalho intermitente", "Declaração do vale-transporte"…). */
  resumo: { codigo: string; titulo: string; detalhe: string }[];
  assinante: { id: string; nome: string | null } | null;
  impressoEm: string | null;
  impressoPorNome: string | null;
  anexadoEm: string | null;
  anexadoPorNome: string | null;
  enviadoEm: string | null;
  venceEm: string | null;
  lembreteEm: string | null;
  assinadoPessoaEm: string | null;
  assinadoLojaEm: string | null;
  assinadoEm: string | null;
  recusadoEm: string | null;
  abertoPelaPessoaEm: string | null;
  /** Se o link de assinatura saiu pelo WhatsApp da loja (e, se não saiu, por quê). */
  envioAoTrabalhador: ResultadoDoEnvio | null;
  /** Se o PDF assinado foi ao WhatsApp da pessoa. */
  pdfAoTrabalhador: ResultadoDoEnvio | null;
  /** Quem está na tela é quem assina pela loja neste envelope. */
  souQuemAssina: boolean;
  /** O link da assinatura pela loja — só para quem assina, e só enquanto falta a assinatura dele. */
  linkLoja: string | null;
  /** Há a cópia guardada (o papel anexado ou o PDF assinado). */
  temArquivo: boolean;
  pdfSha256: string | null;
  provas: { codigoPorWhatsapp: boolean; ipEHorarios: boolean; resumoDoPdf: boolean };
  trilha: { em: string; texto: string }[];
  /** O último problema com o envelope (já em português, para a tela). */
  erro: string | null;
};

export type GavetaDoContrato = {
  admissaoId: string;
  situacaoDaAdmissao: string;
  vinculo: string;
  /** O nome do cadastro (`null` antes de a pessoa mandar os dados); o primeiro nome sempre vem. */
  pessoa: { nome: string | null; primeiroNome: string };
  /** Vale assinar pela internet agora: o ajuste ligado E a conta da DMS. */
  assinaturaEletronica: boolean;
  /** Menos de 18 anos: o envelope sai só para o papel, com a linha do responsável legal (o servidor já tira a internet). */
  menor18?: boolean;
  ajusteLigado: boolean;
  contaDaDms: boolean;
  assinante: { id: string; nome: string; papel: 'presidente' | 'gerente' } | null;
  assinanteNaoVale: boolean;
  prazoDias: 3 | 7 | 15;
  /** A pessoa marcou no link que quer o termo de imagem e voz. */
  termoPedido: boolean;
  faltaParaMontar: string[];
  faltaParaOTermo: string[];
  regrasDaLoja: { versao: string } | null;
  /** A loja escreveu o uniforme nos Ajustes (mig 607): o envelope leva o termo dele. */
  uniformeDaLoja?: boolean;
  /** Os envelopes da admissão, os mais novos primeiro (os cancelados e vencidos também, para o histórico). */
  envelopes: EnvelopeDoContrato[];
};

/** O resultado de mandar o link (ou o lembrete): o envelope de agora e, se o WhatsApp da loja não levou, o `wa.me` pronto. */
export type EnvioDoContrato = { envelope: EnvelopeDoContrato; envio: ResultadoDoEnvio | null; waMe: string | null; repetido?: boolean };

/** O limite da cópia do papel assinado (o mesmo do servidor). A tela confere antes de mandar. */
export const LIMITE_DO_PAPEL_ASSINADO = 5 * 1024 * 1024;

const base = (admissaoId: string) => `/admissoes/${encodeURIComponent(admissaoId)}/contrato`;
const doEnvelope = (admissaoId: string, envId: string, acao: string) => `${base(admissaoId)}/${encodeURIComponent(envId)}/${acao}`;

export const apiContrato = {
  ler: (admissaoId: string): Promise<GavetaDoContrato> => pedir(base(admissaoId)),
  /** Monta o envelope com os dados de agora. Sem `modo`, o servidor escolhe (a internet quando vale, senão o papel). */
  montar: (admissaoId: string, tipo: TipoDoEnvelope, modo?: ModoDoEnvelope): Promise<{ envelope: EnvelopeDoContrato; repetido: boolean }> =>
    pedir(base(admissaoId), { method: 'POST', body: JSON.stringify(modo ? { tipo, modo } : { tipo }) }),
  /** O PDF do envelope (para ler e imprimir). */
  pdf: (admissaoId: string, envId: string): Promise<Blob> => pedir(doEnvelope(admissaoId, envId, 'pdf'), {}, true),
  /** A ficha de entregas do uniforme, em branco, para imprimir (a do papel já sai no envelope). */
  fichaDoUniforme: (admissaoId: string, envId: string): Promise<Blob> => pedir(doEnvelope(admissaoId, envId, 'ficha-do-uniforme'), {}, true),
  /** A cópia guardada: o papel assinado que a loja anexou ou o PDF assinado pela internet. */
  arquivo: (admissaoId: string, envId: string): Promise<Blob> => pedir(doEnvelope(admissaoId, envId, 'arquivo'), {}, true),
  impresso: (admissaoId: string, envId: string): Promise<{ envelope: EnvelopeDoContrato }> =>
    pedir(doEnvelope(admissaoId, envId, 'impresso'), { method: 'POST' }),
  anexar: (admissaoId: string, envId: string, arquivo: File): Promise<{ envelope: EnvelopeDoContrato }> => {
    const fd = new FormData();
    fd.append('arquivo', arquivo, arquivo.name);
    return pedir(doEnvelope(admissaoId, envId, 'anexar'), { method: 'POST', body: fd });
  },
  cancelar: (admissaoId: string, envId: string): Promise<{ envelope: EnvelopeDoContrato }> => pedir(doEnvelope(admissaoId, envId, 'cancelar'), { method: 'POST' }),
  enviar: (admissaoId: string, envId: string): Promise<EnvioDoContrato> => pedir(doEnvelope(admissaoId, envId, 'enviar'), { method: 'POST' }),
  lembrete: (admissaoId: string, envId: string): Promise<EnvioDoContrato> => pedir(doEnvelope(admissaoId, envId, 'lembrete'), { method: 'POST' }),
  /** "Conferir agora": o servidor pergunta à ZapSign já (no máximo uma vez a cada 30 s por envelope). */
  conferir: (admissaoId: string, envId: string): Promise<{ envelope: EnvelopeDoContrato }> => pedir(doEnvelope(admissaoId, envId, 'conferir'), { method: 'POST' }),
};
