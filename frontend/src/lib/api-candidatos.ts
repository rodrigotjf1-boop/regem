// CLIENTE DA API DE PESSOAS › CANDIDATOS (frente 1 da contratação; migs 580 e 581). Fica fora do `api.ts` (arquivo de
// todos) e repete o essencial do `req` dele: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão
// expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` do servidor. Tudo só na nuvem
// (o servidor da loja não tem as tabelas das vagas). Os tipos são os que o servidor devolve (`vagas.service.ts`, `lista` e
// `ficha`; `decisao/decisao.service.ts`).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function pedir<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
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
    const corpo: { message?: unknown; code?: string; details?: unknown } = await res.json().catch(() => ({}));
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : typeof corpo?.message === 'string' ? corpo.message : '';
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

// ── os tipos ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uma pendência da ficha: o chip curto da lista, o rótulo e o que fazer da gaveta (`pendencias.ts` no servidor). */
export interface PendenciaDaFicha {
  codigo: 'menor_noite' | 'sem_volta_noite' | 'sem_ctps' | 'so_fixa' | 'sem_conta' | 'adaptacao';
  curto: string;
  rotulo: string;
  fazer: string | null;
}

/** A vaga CLT da ficha (a escolhida na decisão). */
export interface VagaCltDaFicha {
  id: string;
  funcao: string | null;
  escala: '12x36' | '5x2';
  aberta: boolean;
  entrada?: string;
  saida?: string;
}

/** Uma ficha na lista. CI-14: sem idade, nascimento, sexo, endereço, CEP nem distância. */
export interface CandidatoNaLista {
  id: string;
  protocolo: string;
  situacao: string;
  /** null enquanto a pré-entrevista não chegou ao nome. */
  nome: string | null;
  /** Só com o nome; sem ele, o `contato` mascarado. */
  telefone: string | null;
  contato: string | null;
  funcoes: string[];
  setores: string[];
  tipoVaga: string | null;
  escala: string | null;
  dias: string[];
  turno: string | null;
  meios: string[];
  conducoes: number | null;
  valorIda: number | null;
  valorVolta: number | null;
  experiencia: string | null;
  estuda: boolean | null;
  turnoEstudo: string | null;
  trabalhando: boolean | null;
  comeca: string | null;
  origem: string | null;
  origemNome: string | null;
  entrevistaEm: string | null;
  recebidoEm: string;
  unidadeId: string;
  loja: string;
  comunicacao: boolean;
  noBanco: boolean;
  preConcluidaEm: string | null;
  preIniciadaEm: string | null;
  pessoaPedida: boolean;
  decisao: string | null;
  vagaId: string | null;
  funcaoNome: string | null;
  vagaClt: VagaCltDaFicha | null;
  /** Na pré-entrevista em andamento: a pergunta em que parou (1 a 16, ou 1 a 11 sem as da condução). */
  parouNa: number | null;
  preCompleta: boolean;
  pendencias: PendenciaDaFicha[];
  experiencias: number;
  temCarteira: boolean;
  jaLiderou: boolean;
}

export type Decisao = 'intermitente' | 'clt_12x36' | 'clt_5x2' | 'nao_seguir';
export type MotivoDoNao = 'horario' | 'vaga_preenchida' | 'impedimento_legal';
export type RetornoDaDecisao = 'enviando' | 'enviado' | 'fora_da_janela' | 'falhou' | 'equipe_na_conversa' | null;

/** Uma decisão do histórico da ficha, com o retorno ao candidato e o link quando ele não saiu. */
export interface DecisaoDaFicha {
  id: string;
  decisao: Decisao;
  motivo: MotivoDoNao | null;
  vagaId: string | null;
  vagaFuncao: string | null;
  decididoPorNome: string | null;
  decididoEm: string;
  retorno: RetornoDaDecisao;
  retornoEm: string | null;
  explicacaoPedidaEm: string | null;
  expurgoEm: string | null;
  link: string | null;
}

/** Uma vaga CLT aberta da loja, com a trava da CI-17 para esta ficha. */
export interface VagaAberta {
  id: string;
  funcao: string;
  escala: '12x36' | '5x2';
  dias: string[] | null;
  primeiroDia: string | null;
  entrada: string;
  saida: string;
  travada: boolean;
}

export interface ExperienciaDaFicha {
  tipo: string;
  empresa: string | null;
  funcao: string | null;
  cargo: string | null;
  equipe: string | null;
  tempo: string | null;
  vinculo: string | null;
  atual: boolean | null;
  descricao: string | null;
}

export interface EventoDaFicha {
  tipo: string;
  de: string | null;
  para: string | null;
  texto: string;
  autorNome: string | null;
  criadoEm: string;
}

/** A ficha inteira (a gaveta). CI-14: sem idade, nascimento, sexo, endereço, CEP nem distância — do endereço, só o bairro. */
export interface FichaDoCandidato {
  id: string;
  protocolo: string;
  situacao: string;
  colaboradorId: string | null;
  nome: string | null;
  contato: string | null;
  telefone: string;
  email: string | null;
  unidadeId: string;
  loja: string | null;
  funcaoNome: string | null;
  vagaClt: VagaCltDaFicha | null;
  horarioDoIntermitente: { inicio: string; fim: string } | null;
  maiorDe18: boolean | null;
  turno: string | null;
  tempoAteLoja: string | null;
  voltaNoite: string | null;
  gastoDia: number | null;
  ctpsDigital: string | null;
  contaBanco: boolean | null;
  adaptacao: string | null;
  preRespostas: Record<string, string | null>;
  preConcluidaEm: string | null;
  preIniciadaEm: string | null;
  parouNa: number | null;
  bairro: string | null;
  pendencias: PendenciaDaFicha[];
  resumo: { ligado: boolean; texto: string | null; em: string | null };
  banco: { aceitoEm: string | null; versao: string | null; canceladoEm: string | null };
  pessoa: { pedidaEm: string | null; motivo: string | null; respondidaEm: string | null; aberta: boolean };
  decisaoVale: boolean;
  decisoes: DecisaoDaFicha[];
  vagasAbertas: VagaAberta[];
  travaDoIntermitente: boolean;
  meios: string[];
  conducoes: number | null;
  uberMotivo: string | null;
  uberObs: string | null;
  valorIda: number | null;
  valorVolta: number | null;
  funcoes: string[];
  setores: string[];
  tipoVaga: string | null;
  escala: string | null;
  dias: string[];
  obsHorarios: string | null;
  experiencia: string | null;
  liderou: boolean | null;
  estuda: boolean | null;
  grauEstudo: string | null;
  escola: string | null;
  turnoEstudo: string | null;
  cursosSituacao: string | null;
  trabalhando: boolean | null;
  comeca: string | null;
  respostas: Record<string, string>;
  origem: string | null;
  origemNome: string | null;
  entrevistaEm: string | null;
  comunicacao: { aceitaEm: string | null; canceladaEm: string | null };
  recebidoEm: string;
  expurgoEm: string | null;
  experiencias: ExperienciaDaFicha[];
  cursos: { nome: string; onde: string; situacao: string }[];
  historico: EventoDaFicha[];
}

/** A resposta da decisão (`repetida`: o mesmo pedido já estava gravado — a tela mostra o gravado). */
export interface DecisaoGravada {
  ok: true;
  repetida: boolean;
  decisao: {
    id: string;
    decisao: Decisao;
    motivo: MotivoDoNao | null;
    vagaId: string | null;
    situacao: string;
    decididoPorNome: string | null;
    retorno: RetornoDaDecisao;
  };
}

/** "A conversa" da ficha: as mensagens do WhatsApp dos últimos 90 dias. `lida: false` = não deu para ler agora (≠ vazia). */
export interface ConversaDaFicha {
  lida: boolean;
  guardaDias: number;
  mensagens: { id: string; deLoja: boolean; texto: string; midia: unknown; em: number }[];
}

// ── as chamadas ──────────────────────────────────────────────────────────────────────────────────────────────────────
const daFicha = (id: string) => `/vagas/candidatos/${encodeURIComponent(id)}`;

export const apiCandidatos = {
  lista: () => pedir<CandidatoNaLista[]>('/vagas/candidatos'),
  ficha: (id: string) => pedir<FichaDoCandidato>(daFicha(id)),
  /** A decisão com o PIN (só presidente e gerente). Só os quatro campos que o servidor aceita (V158). */
  decidir: (id: string, corpo: { decisao: Decisao; motivo?: MotivoDoNao; vagaId?: string; pin: string }) =>
    pedir<DecisaoGravada>(`${daFicha(id)}/decisao`, { method: 'POST', body: JSON.stringify(corpo) }),
  /** "Já respondi": o pedido de falar com uma pessoa foi atendido pela gerente. */
  pessoaRespondida: (id: string) => pedir<{ ok: boolean; respondidaEm: string | null }>(`${daFicha(id)}/pessoa-respondida`, { method: 'POST', body: '{}' }),
  conversa: (id: string) => pedir<ConversaDaFicha>(`${daFicha(id)}/conversa`),
};
