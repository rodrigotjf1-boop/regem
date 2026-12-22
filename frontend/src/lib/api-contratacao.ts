// CLIENTE DA API DA CONTRATAÇÃO (frente 1: a vaga CLT que nasce da Escala e Pessoas › Contratação › Ajustes; migs 580 e
// 581). Fica fora do `api.ts` (arquivo de todos) e repete o essencial do `req` dele: o cookie da nuvem ou o Bearer, a loja
// em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o
// `code` e os `details` do servidor (a lista "O que o Regem confere" do 400 da publicação vem neles). Tudo só nuvem.
import type { UniformeDaLoja } from './uniforme-da-loja';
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
      throw new ApiError({ status: 413, code: 'ACORDO_ARQUIVO_GRANDE', message: 'O arquivo passa de 5 MB. Mande o PDF com até 5 MB.' });
    }
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  if (comoArquivo) return res.blob();
  return res.status === 204 ? null : res.json();
}

// ── a vaga CLT ──────────────────────────────────────────────────────────────────────────────────────────────────────
export type DiaDaSemana = 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab' | 'dom';
export const DIAS_DA_SEMANA: DiaDaSemana[] = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

export type TurnoEmAberto = {
  id: string;
  unidadeId: string;
  loja: string;
  dias: DiaDaSemana[];
  semanas: number;
  abertoDesde: string;
  ate: string;
  vistoEm: string;
  funcao: string;
  turno: string;
  entrada: string;
  saida: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  diasTexto: string;
  horarioTexto: string;
};

export type VagaClt = {
  id: string;
  unidadeId: string;
  loja: string | null;
  funcaoNome: string;
  escala: '5x2' | '12x36';
  dias: DiaDaSemana[];
  primeiroDia: string | null;
  entrada: string;
  saida: string;
  intervaloMin: number;
  intervaloPago: boolean;
  salarioMes: number;
  divisor: number;
  horaValor: number;
  pisoMes: number | null;
  origem: 'escala' | 'manual';
  situacao: 'aberta' | 'preenchida' | 'fechada';
  publicadaPorNome: string | null;
  publicadaEm: string;
  publicadaHoje: boolean;
  diasTexto: string;
  horarioTexto: string;
  /** O código da função na página de vagas da loja (para o "Avisar o banco de talentos"); sem ela, `null`. */
  funcaoDaPagina?: string | null;
};

/** O corpo do conferir e do publicar — só os campos que o servidor aceita (V158). O salário vai em número ("2100.00"). */
export type EntradaDaVaga = {
  turnoEmAbertoId: string;
  escala: '5x2' | '12x36';
  dias: DiaDaSemana[];
  primeiroDia: string | null;
  entrada: string;
  saida: string;
  intervaloMin: number;
  intervaloPago: boolean;
  salarioMes: string | null;
};

export type ItemDaConferencia = {
  codigo: string;
  ok: boolean;
  tipo: 'regra' | 'aviso' | 'info';
  titulo: string;
  detalhe: string;
  motivo?: string;
  conserto?: { rotulo: string; muda: Partial<Omit<EntradaDaVaga, 'turnoEmAbertoId' | 'salarioMes'>> & { salarioCentavos?: number } };
};

export type ConferenciaDaVaga = {
  itens: ItemDaConferencia[];
  contas: { trabalho: string; linhas: { rotulo: string; valor: string }[] };
  publicavel: boolean;
  motivos: string[];
  rodape: string;
  divisor: number;
  horaCentavos: number | null;
  pisoCentavos: number | null;
  /** 5x2: as horas da semana; 12x36: `null` (vale a média do mês). */
  semanaHoras: number | null;
};

export const apiVagaClt = {
  turnosEmAberto: (): Promise<{ turnos: TurnoEmAberto[]; publicadas: VagaClt[] }> => pedir('/vagas-clt/turnos-em-aberto'),
  conferir: (e: EntradaDaVaga): Promise<ConferenciaDaVaga> => pedir('/vagas-clt/conferir', { method: 'POST', body: JSON.stringify(e) }),
  publicar: (e: EntradaDaVaga): Promise<{ vaga: VagaClt; repetido: boolean }> =>
    pedir('/vagas-clt', { method: 'POST', body: JSON.stringify(e) }),
  abertas: (): Promise<{ vagas: VagaClt[] }> => pedir('/vagas-clt?situacao=aberta'),
};

// ── Pessoas › Contratação › Ajustes ─────────────────────────────────────────────────────────────────────────────────
export type AjustesDaContratacao = {
  loja: { id: string; nome: string };
  /** `valeDescontoPct`: o desconto do vale-transporte, de 0 a 6% do salário básico (mig 600; 6 = o da lei). */
  valores: { resumoIa: boolean; atendenteIa: boolean; valeDescontoPct: number };
  quemRecebe: string;
  atualizadoEm: string | null;
  /** O grupo "Assinatura eletrônica" e as regras da loja (frente 2, mig 584). */
  assinatura: AssinaturaDosAjustes;
  /** O uniforme da loja, que vai no termo do envelope (mig 607); `null` = a loja não escreveu. */
  uniforme?: UniformeDaLoja | null;
};

/** O que o servidor diz da assinatura do contrato nesta loja (frente 2, mig 584). */
export type AssinaturaDosAjustes = {
  /** "Assinar pela internet" gravado (nasce desligado). */
  eletronica: boolean;
  /** A conta da DMS na assinatura pela internet: sem ela, a chave fica travada. */
  contaDaDms: boolean;
  /** Quem está na tela pode ligar e desligar (só o presidente; o servidor confere de novo). */
  podeLigar: boolean;
  /** Quem assina pela loja, escolhido; `null` = o padrão (o presidente). */
  assinanteLojaId: string | null;
  /** O escolhido saiu, mudou de cargo ou de loja: o envelope não se monta até escolher outro. */
  assinanteNaoVale: boolean;
  assinantePadrao: { id: string; nome: string } | null;
  /** Os presidentes da empresa e os gerentes desta loja, ativos. */
  opcoesAssinante: { id: string; nome: string; papel: 'presidente' | 'gerente' }[];
  prazoDias: 3 | 7 | 15;
  /** O texto das regras da loja (a ciência vai no envelope); `null` = sem regras. */
  regrasTexto: string | null;
  /** A versão das regras = o dia da última mudança do texto (AAAA-MM-DD). */
  regrasVersao: string | null;
};

/** O que o "Salvar alterações" dos ajustes manda — só as chaves que mudaram (V16). */
export type MudancaDosAjustes = Partial<AjustesDaContratacao['valores']> & {
  assinaturaEletronica?: boolean;
  /** `null` = voltar ao padrão (o presidente). */
  assinanteLojaId?: string | null;
  assinaturaPrazoDias?: 3 | 7 | 15;
  /** Vazio = sem regras. Até 20.000 letras. */
  regrasLojaTexto?: string;
  /** Vai inteiro; `null` = sem o termo do uniforme. */
  uniforme?: UniformeDaLoja | null;
};

/** O limite do texto das regras da loja (o mesmo do servidor). */
export const LIMITE_DAS_REGRAS = 20_000;

export type PisoDaFuncao = {
  id: string;
  funcaoId: string;
  funcaoNome: string;
  unidadeId: string | null;
  loja: string | null;
  valorMes: number;
  vigenciaInicio: string;
  fonte: string | null;
  criadoPorNome: string | null;
  criadoEm: string;
  vigente: boolean;
};

export type AcordoColetivo = {
  id: string;
  tipo: 'convencao' | 'acordo';
  permite12x36: boolean;
  vigenciaInicio: string;
  vigenciaFim: string | null;
  arquivoNome: string;
  arquivoBytes: number;
  unidadeId: string | null;
  loja: string | null;
  enviadoPorNome: string | null;
  enviadoEm: string;
  vigente: boolean;
};

export const apiContratacao = {
  ajustes: (): Promise<AjustesDaContratacao> => pedir('/contratacao/ajustes'),
  /** Só o que mudou: o ausente o servidor mantém (V16). */
  salvarAjustes: (m: MudancaDosAjustes): Promise<AjustesDaContratacao> =>
    pedir('/contratacao/ajustes', { method: 'PUT', body: JSON.stringify(m) }),
  pisos: (): Promise<{ pisos: PisoDaFuncao[]; funcoes: { id: string; nome: string }[] }> => pedir('/contratacao/pisos'),
  criarPiso: (p: { funcaoId: string; valorMes: string; vigenciaInicio: string; fonte: string | null }): Promise<{ id: string; repetido: boolean }> =>
    pedir('/contratacao/pisos', { method: 'POST', body: JSON.stringify(p) }),
  excluirPiso: (id: string): Promise<{ ok: true }> => pedir(`/contratacao/pisos/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  acordos: (): Promise<{ acordos: AcordoColetivo[] }> => pedir('/contratacao/acordos'),
  enviarAcordo: (a: { tipo: 'convencao' | 'acordo'; permite12x36: boolean; vigenciaInicio: string; vigenciaFim: string | null; arquivo: File }): Promise<{ id: string }> => {
    const fd = new FormData();
    fd.append('tipo', a.tipo);
    fd.append('permite12x36', a.permite12x36 ? 'true' : 'false');
    fd.append('vigenciaInicio', a.vigenciaInicio);
    if (a.vigenciaFim) fd.append('vigenciaFim', a.vigenciaFim);
    fd.append('file', a.arquivo, a.arquivo.name);
    return pedir('/contratacao/acordos', { method: 'POST', body: fd });
  },
  /** O PDF pela rota do servidor (com a sessão): devolve o arquivo para o navegador salvar. */
  baixarAcordo: (id: string): Promise<Blob> => pedir(`/contratacao/acordos/${encodeURIComponent(id)}/arquivo`, {}, true),
  excluirAcordo: (id: string): Promise<{ ok: true }> => pedir(`/contratacao/acordos/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** O limite do PDF do acordo (o mesmo do servidor e da migration). A tela confere antes de mandar. */
export const LIMITE_DO_ACORDO = 5 * 1024 * 1024;

/** "R$ 2.100,00" — o dinheiro na tela. */
export function reais(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
}

/** "04/01/2027" a partir de "2027-01-04" (sem fuso: a data já é do dia da loja). */
export function dataCurta(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '—';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

/** "04/01" a partir de "2027-01-04". */
export function diaMes(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
}
