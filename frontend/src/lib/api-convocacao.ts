// CLIENTE DA API DO TURNO OFERECIDO E DA CONVOCAÇÃO (frente 3 da contratação, fases 6 e 7, migs 589 e 590; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação"). Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `req` dele, como o `api-admissao.ts`: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão
// expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` e os `details` do servidor.
//
// Os tipos espelham o que o servidor devolve (`backend/src/modules/convocacao`). A tela NÃO calcula as conferências, a
// antecedência, o prazo nem a multa (V74): mostra o que a rota devolve. Só nuvem; presidente e gerente com a permissão
// "Admissões" — o servidor confere tudo de novo.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function pedir(caminho: string, opcoes: RequestInit = {}): Promise<any> {
  const token = getJwt();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      cache: 'no-store',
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
    // O 400 da convocação traz a conferência que travou no topo do corpo (`conferencia`): ela chega em `details`.
    throw new ApiError({ status: res.status, message: msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details ?? corpo });
  }
  return res.status === 204 ? null : res.json();
}

const json = (corpo: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(corpo) });
const consulta = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

// ── O turno (o mesmo nas duas gavetas: `turnoDaResposta` do servidor) ───────────────────────────────────────────────
export type TurnoDaGaveta = {
  alocacaoId: string;
  unidadeId: string;
  data: string;
  /** "sáb., 30/01/2027". */
  dia: string;
  /** "19h às 3h, com 1 h de intervalo (21h às 22h)". */
  horario: string;
  /** "sáb., 30/01/2027 · 19h às 3h". */
  titulo: string;
  inicio: string;
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  funcao: string | null;
  setor: string | null;
};

/** Por que a mensagem não saiu pelo WhatsApp da loja (a tela mostra o motivo e o `wa.me`, por pessoa). */
export type ResultadoDoEnvio = 'enviado' | 'fora_da_janela' | 'equipe_na_conversa' | 'sem_telefone' | 'sem_modelo' | 'falhou';

// ── O turno oferecido (fase 6) ───────────────────────────────────────────────────────────────────────────────────────
export type PreviaDaOferta = {
  turno: TurnoDaGaveta;
  antecedencia: { dias: number; ok: true | 'aviso' | false; texto: string; frase: string | null };
  prazo: { texto: string; oferecerAte: string; convocarAte: string };
  quemRecebe: { colaboradorId: string; nome: string; detalhe: string; temCelular: boolean }[];
  nota: string;
  /** A mensagem com as variáveis no lugar (o aviso "Turno disponível"). */
  mensagem: string;
  botoes: string[];
  custo: string;
  /** "O aviso sai para 1 pessoa." */
  rodape: string;
  /** O aviso do canal ANTES de oferecer (QR Code, sem WhatsApp, o modelo sem a aprovação da Meta), ou nulo. */
  aviso: string | null;
  /** A frase que impede oferecer (a antecedência, ninguém para receber), ou nula. */
  bloqueio: string | null;
  podeOferecer: boolean;
};

export type EnvioDoAviso = { colaboradorId: string; nome: string; resultado: ResultadoDoEnvio; motivo: string | null; waMe: string | null };

export type ResultadoDaOferta = {
  id: string;
  avisados: number;
  nomes: string[];
  enviadoEm: string;
  /** "O aviso saiu para 1 pessoa (Ana Lima) às 10h20. As respostas aparecem aqui no turno e em Pessoas › …" */
  faixa: string;
  envios: EnvioDoAviso[];
};

export type OfertaVista = {
  id: string;
  alocacaoId: string;
  unidadeId: string;
  oferecidoEm: string | null;
  oferecidoPorNome: string | null;
  avisados: number;
  pode: number;
  naoPode: number;
  semResposta: number;
  /** Quem disse "Posso", na ordem da resposta. */
  quemPode: { colaboradorId: string; nome: string; respondidoEm: string | null }[];
  pessoas: {
    colaboradorId: string;
    nome: string;
    resposta: 'posso' | 'nao_posso' | null;
    respondidoEm: string | null;
    respondidoPor: string | null;
    envio: string;
    motivo: string | null;
  }[];
};

// ── A convocação (fase 7) ────────────────────────────────────────────────────────────────────────────────────────────
export type CodigoDaConferencia = 'antecedencia' | 'contrato' | 'esocial' | 'aso' | 'ferias' | 'idade' | 'piso' | 'escala' | 'repeticao' | 'relogio' | 'motofrete';

/** Uma linha do "O que o Regem confere": ✓ (`true`), ✕ (`false`) ou "!" (`'aviso'`). */
export type Conferencia = { codigo: CodigoDaConferencia; ok: true | false | 'aviso'; titulo: string; detalhe: string; frase: string | null };

export type GavetaDeConvocar = {
  turno: TurnoDaGaveta;
  pessoa: { id: string; nome: string };
  linhas: Conferencia[];
  pode: boolean;
  pedeMotivo: boolean;
  /** O estado do rodapé: "Tudo certo para convocar a Ana.", a frase que trava, "O Regem recusa: menos de 3 dias corridos." */
  mensagem: string;
  /** A recusa da antecedência (a faixa vermelha), só quando ela trava. */
  recusa: string | null;
  perguntaDoMotivo: string | null;
  notaDoMotivo: string | null;
  /** "Convocar a Ana". */
  botao: string;
  /** "3 dias corridos · hoje é o último dia para convocar". */
  antecedencia: string;
  prazo: { diaUtil: string; texto: string };
  quemDissePode: { colaboradorId: string; nome: string; texto: string }[];
  mensagemQueVai: { texto: string; botoes: string[]; nota: string };
  aviso: string | null;
};

export type ResultadoDeConvocar = {
  id: string;
  situacao: SituacaoDaConvocacao;
  convocadaEm: string;
  prazoRespostaEm: string | null;
  envio: ResultadoDoEnvio | 'reservado';
  motivo: string | null;
  waMe: string | null;
  /** "Mandada às 10h40." ou "Gravada às 10h40: mande pelo seu WhatsApp." */
  estado: string;
  /** "A Ana recebeu às 10h40. Ela responde até o fim de qui., 21/01 (1 dia útil); …" (só quando saiu). */
  resumo: string | null;
  prazo: { diaUtil: string; texto: string };
  repetida: boolean;
};

export type SituacaoDaConvocacao = 'esperando' | 'aceita' | 'nao_aceita' | 'sem_resposta' | 'desmarcada' | 'trabalhada';
export type PeriodoDaLista = 'esta_e_proxima' | 'este_mes' | 'mes_passado';

export type LinhaDaConvocacao = {
  id: string;
  alocacaoId: string | null;
  unidadeId: string;
  colaboradorId: string;
  nome: string;
  data: string;
  inicio: string;
  fim: string;
  /** "Ana Lima · sáb., 23/01/2027 · 19h às 3h". */
  titulo: string;
  /** "Atendente de salão · convocada qua., 20/01, 10h40 · responder até o fim de qui., 21/01". */
  detalhe: string;
  /** "Esperando resposta", "Aceita em 20/01, 11h03", "Não aceita", "Sem resposta: vale como recusa", "Desmarcada", "Trabalhada". */
  rotulo: string;
  situacao: SituacaoDaConvocacao;
  envio: string;
  motivoDoEnvio: string | null;
  podeDesmarcar: boolean;
  motivoRepeticao: string | null;
  pedeMotivo: boolean;
  /** O turno trabalhado já tem a conta do dia: a linha ganha "Ver a conta do dia" (fase 8). */
  verConta?: boolean;
};

export type ListaDeConvocacoes = {
  periodo: { de: string; ate: string };
  situacoes: { id: SituacaoDaConvocacao; rotulo: string }[];
  contagens: Record<SituacaoDaConvocacao, number>;
  total: number;
  linhas: LinhaDaConvocacao[];
  vazio: { titulo: string; texto: string };
  limite: number;
};

export type MotivoDoDesmarcar = 'loja_fecha' | 'evento_cancelado' | 'movimento_menor' | 'outro';

export type ContaDoDesmarcar = {
  texto: string;
  contaCentavos: number;
  baseCentavos: number;
  multaCentavos: number;
  baseAlternativa: { centavos: number; multaCentavos: number };
  motivos: { id: MotivoDoDesmarcar; rotulo: string }[];
};

export type ConvocacaoVista = LinhaDaConvocacao & {
  /** O sexo do cadastro (o artigo da frase); nulo = não informado, e a frase sai sem artigo. */
  sexo: 'F' | 'M' | null;
  pausaInicio: string | null;
  pausaFim: string | null;
  funcao: string | null;
  convocadaPorNome: string | null;
  prazoRespostaEm: string | null;
  diaUtil: string | null;
  respondidaPor: string | null;
  conferencias: Conferencia[];
  repeticaoSemanas: number | null;
  desmarcarMotivo: MotivoDoDesmarcar | null;
  desmarcarTexto: string | null;
  justoMotivo: boolean | null;
  multaBaseCentavos: number | null;
  multaCentavos: number | null;
  historico: { tipo: string; em: string; dia: string; hora: string; texto: string }[];
  desmarcar: ContaDoDesmarcar | null;
};

export type ResultadoDoDesmarcar = {
  situacao: 'desmarcada';
  multaCentavos: number | null;
  multaBaseCentavos: number | null;
  /** "A Ana recebeu o aviso no WhatsApp" ou o "mande pelo seu WhatsApp". */
  aviso: string;
  envio: ResultadoDoEnvio;
  motivo: string | null;
  waMe: string | null;
  /** A multa virou uma conta a pagar em Contas do dia (fase 8). */
  contaDaMulta?: boolean;
};

export type LinhaDaRepeticao = {
  colaboradorId: string;
  nome: string;
  funcao: string | null;
  noite: boolean;
  datas: string[];
  /** "Igor Campos · auxiliar de cozinha". */
  titulo: string;
  /** "3 sábados seguidos à noite: 02, 09 e 16/01 · o motivo de cada um fica gravado". */
  detalhe: string;
  /** As convocações da sequência ainda sem o motivo gravado. */
  semMotivo: { convocacaoId: string; data: string }[];
};

export const apiOferta = {
  /** A gaveta "Oferecer aos intermitentes" (sem gravar). */
  previa: (alocacaoId: string) => pedir(`/turnos-oferecidos/previa${consulta({ alocacaoId })}`) as Promise<PreviaDaOferta>,
  /** "Oferecer o turno": grava e manda o aviso (o que não sai volta com o `wa.me` de cada pessoa). */
  oferecer: (alocacaoId: string) => pedir('/turnos-oferecidos', json({ alocacaoId })) as Promise<ResultadoDaOferta>,
  ver: (id: string) => pedir(`/turnos-oferecidos/${encodeURIComponent(id)}`) as Promise<OfertaVista>,
};

export const apiConvocacao = {
  conferir: (alocacaoId: string, colaboradorId: string) =>
    pedir('/convocacoes/conferir', json({ alocacaoId, colaboradorId })) as Promise<GavetaDeConvocar>,
  /** `chave`: o uuid da tentativa (a repetição do mesmo "Convocar" devolve o que a 1ª gravou — V149). */
  convocar: (corpo: { alocacaoId: string; colaboradorId: string; chave: string; motivoRepeticao?: string }) =>
    pedir('/convocacoes', json(corpo)) as Promise<ResultadoDeConvocar>,
  lista: (q: { periodo?: PeriodoDaLista; situacao?: SituacaoDaConvocacao | ''; busca?: string }) =>
    pedir(`/convocacoes${consulta({ periodo: q.periodo, situacao: q.situacao || undefined, busca: q.busca?.trim() || undefined })}`) as Promise<ListaDeConvocacoes>,
  ver: (id: string) => pedir(`/convocacoes/${encodeURIComponent(id)}`) as Promise<ConvocacaoVista>,
  desmarcar: (id: string, corpo: { motivo: MotivoDoDesmarcar; texto?: string; justoMotivo: boolean; situacaoVista: 'aceita' }) =>
    pedir(`/convocacoes/${encodeURIComponent(id)}/desmarcar`, json(corpo)) as Promise<ResultadoDoDesmarcar>,
  motivo: (id: string, motivo: string) => pedir(`/convocacoes/${encodeURIComponent(id)}/motivo`, json({ motivo })) as Promise<{ ok: true }>,
  repeticoes: () => pedir('/convocacoes/repeticoes') as Promise<{ linhas: LinhaDaRepeticao[] }>,
};

/** R$ 308,57 — o valor que o servidor calculou, só formatado. */
export function reais(centavos: number | null | undefined): string {
  const c = Math.abs(Math.round(Number(centavos ?? 0)));
  const inteiro = Math.floor(c / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${inteiro},${String(c % 100).padStart(2, '0')}`;
}
