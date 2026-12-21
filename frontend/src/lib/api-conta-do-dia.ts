// CLIENTE DA API DA CONTA DO DIA (frente 3 da contratação, fase 8, mig 591; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia"). Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `req` dele, como o `api-convocacao.ts`: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a
// sessão expirada (401) que volta ao "Entrar", o 429 em português (ERR-514) e o erro com o `code` e o corpo do servidor.
//
// Os tipos espelham o que o servidor devolve (`backend/src/modules/conta-do-dia`). A tela NÃO refaz conta de dinheiro (V74):
// as parcelas, o INSS, o líquido e os textos vêm prontos. O `id` de todas as rotas é o da CONVOCAÇÃO (uma conta por
// convocação). O CPF e a chave Pix só chegam com a máscara. Só nuvem; presidente e gerente com a permissão "Admissões".
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import type { ResultadoDoEnvio } from './api-convocacao';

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
    res = await fetch(`${apiBase()}/contas-do-dia${caminho}`, {
      ...opcoes,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        // O formulário com o comprovante vai sem o Content-Type: o navegador põe o `multipart/form-data` com a fronteira.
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
    const padrao = res.status === 413 ? ARQUIVO_GRANDE : `Erro ${res.status}`;
    // O 409 `CONTA_INSS_MUDOU` traz a prévia nova no topo do corpo: o corpo inteiro chega em `details`.
    throw new ApiError({ status: res.status, message: msg || padrao, code: corpo?.code, details: corpo?.details ?? corpo });
  }
  return res;
}

const pedir = async <T>(caminho: string, opcoes?: RequestInit): Promise<T> => (await chamar(caminho, opcoes)).json() as Promise<T>;
const json = (corpo: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(corpo) });
const daConta = (id: string) => `/${encodeURIComponent(id)}`;
const consulta = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};
async function arquivo(caminho: string): Promise<{ blob: Blob; nome: string | null }> {
  const res = await chamar(caminho);
  return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) };
}

/** O limite do comprovante e as frases dele (as mesmas do servidor, que confere de novo pelos bytes). */
export const LIMITE_DO_COMPROVANTE = 5 * 1024 * 1024;
export const TIPOS_DO_COMPROVANTE = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const ARQUIVO_GRANDE = 'O arquivo passa de 5 MB. Mande o comprovante em PDF ou uma foto menor.';
export const ARQUIVO_DE_OUTRO_TIPO = 'O comprovante precisa ser PDF ou foto (JPG, PNG ou WebP).';

// ── a lista ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type SituacaoDaConta = 'esperando_ponto' | 'marcacao_faltando' | 'para_conferir' | 'conferida' | 'paga' | 'recibo_confirmado';
export type PeriodoDasContas = 'este_mes' | 'esta_semana' | 'mes_passado';
export type TipoDaConta = 'turno' | 'multa';
export type SexoDaPessoa = 'F' | 'M' | null;

export type LinhaDaConta = {
  convocacaoId: string;
  tipo: TipoDaConta;
  situacao: SituacaoDaConta;
  /** "Conferida · falta pagar", "Paga · a Ana tem uma dúvida"… */
  rotulo: string;
  /** "Ana Lima · ter., 19/01/2027 · 10h às 19h". */
  titulo: string;
  /** "Atendente de salão · dia de 8 h · bruto R$ 557,41 · líquido R$ 515,60". */
  detalhe: string;
  duvidaAberta: boolean;
  abrir: boolean;
  verConvocacao: boolean;
};

export type ListaDeContas = {
  periodo: { de: string; ate: string };
  situacoes: { id: SituacaoDaConta; rotulo: string }[];
  contagens: Record<SituacaoDaConta, number>;
  total: number;
  linhas: LinhaDaConta[];
  vazio: { titulo: string; texto: string };
  limite: number;
};

// ── o vale-transporte do turno ──────────────────────────────────────────────────────────────────────────────────────
export type ValeACreditar = {
  convocacaoId: string;
  nome: string;
  sexo: SexoDaPessoa;
  dia: string;
  horario: string;
  /** A estimativa pela ficha; nulo = sem o valor da condução na ficha (a tela pede o valor). */
  valorCentavos: number | null;
  descricao: string | null;
  ate: string;
  /** "Igor Campos · dom., 24/01, 11h às 19h · R$ 10,00 estimado (…). Crédito no cartão de transporte até sáb., 23/01, nunca no Pix." */
  texto: string;
};
export type ValeCreditado = {
  convocacaoId: string;
  creditadoPorNome: string | null;
  creditadoEm: string;
  /** "Igor Campos · dom., 24/01 · R$ 10,00 no cartão de transporte, marcado por Paula Nunes em qua., 20/01, 10h50." */
  texto: string;
};
export type ValesDosTurnos = { aCreditar: ValeACreditar[]; creditados: ValeCreditado[] };

// ── o vale-transporte do mês de quem é CLT (mig 600) ────────────────────────────────────────────────────────────────
// A conta vem pronta do servidor (V74): crédito = (dias da Escala − faltas do mês anterior) × valor do dia; desconto = até o
// percentual do salário básico (proporcional a quem começou no mês), nunca mais que o crédito; a parte da loja é o resto.
export type OrigemDoValorDoDia = 'loja' | 'ficha' | null;
export type LinhaDoValeDoMes = {
  admissaoId: string;
  nome: string;
  sexo: SexoDaPessoa;
  /** O nome da loja só em "Todas as lojas"; numa loja, `null`. */
  loja: string | null;
  vinculo: string;
  diasEscalados: number;
  faltasAntes: number;
  diasACreditar: number;
  valorDiaCentavos: number | null;
  /** Nulo = falta o valor do dia (sem ele, não há conta). */
  creditoCentavos: number | null;
  baseCentavos: number;
  percentual: number;
  descontoCentavos: number | null;
  lojaCentavos: number | null;
  valorDiaOrigem: OrigemDoValorDoDia;
  /** O que a loja informou (vence a ficha); `null` = segue a ficha. */
  valorDiaDaLojaCentavos: number | null;
  salarioMesCentavos: number;
  diasDeContrato: number;
  contaDoCredito: string;
  contaDoDesconto: string;
  origem: string;
  faltaOValor: boolean;
};
export type ValeDoMesLista = {
  mes: string;
  titulo: string;
  anterior: string;
  seguinte: string;
  linhas: LinhaDoValeDoMes[];
  totais: { pessoas: number; creditoCentavos: number; descontoCentavos: number; lojaCentavos: number; semValor: number } | null;
  cortada: boolean;
  nota: string;
};
export type ValorDoDiaInformado = { valorDiaCentavos: number | null; repetido: boolean };
export type ValeMarcado = {
  creditadoEm: string;
  creditadoPorNome: string | null;
  valorCentavos: number;
  descricao: string | null;
  estimado: boolean;
  repetido: boolean;
};

// ── o recibo (a mesma peça na gaveta, no PDF e na página da pessoa) ─────────────────────────────────────────────────
export type LinhasDoRecibo = {
  titulo: string;
  /** "Prévia: o recibo sai quando o pagamento for lançado." — nulo depois de pago. */
  previa: string | null;
  campos: { rotulo: string; valor: string }[];
  /** [rótulo, valor] — o "Bruto" e o "Líquido, no Pix" são os totais. */
  parcelas: [string, string][];
  fgts: string | null;
  pago: string | null;
  confirmado: string | null;
  rodape: string;
};

// ── a conta aberta ──────────────────────────────────────────────────────────────────────────────────────────────────
export type CodigoDaParcela = 'horas' | 'periculosidade' | 'adicional' | 'extra' | 'dsr' | 'ferias' | 'terco' | 'decimo' | 'bruto' | 'inss' | 'liquido' | 'fgts' | 'multa';
export type ParcelaDaConta = { codigo: CodigoDaParcela; rotulo: string; conta: string; valorCentavos: number | null; sinal: '+' | '-' };
/** Uma linha do INSS: o "Já retido em 16/01" vem com o valor negativo. */
export type LinhaDoInss = { rotulo: string; valorCentavos: number };
export type LinhaDoAcumulado = { n: number; brutoDoMes: number; inssDoMes: number; somaDosDias: number; acerto: number };
export type DuvidaDaConta = { id: string; texto: string; em: string; resposta: { texto: string; por: string | null; em: string } | null };

export type BotaoDaConta = 'abrir_ponto' | 'conferir' | 'lancar' | 'reenviar' | 'baixar' | 'corrigir';

export type ContaVista = {
  convocacaoId: string;
  tipo: TipoDaConta;
  situacao: SituacaoDaConta;
  /** O selo da gaveta: "Para conferir", "Paga", "Dúvida da Ana"… */
  rotulo: string;
  versao: string;
  /** O relógio da loja ("America/Sao_Paulo"): o formulário do pagamento nasce na hora de lá. */
  fuso: string;
  /** De onde vieram as marcações: a marcação errada se corrige lá. Ausente = o ponto do Regem. */
  fonte?: 'regem' | 'secullum' | null;
  pessoa: { nome: string; sexo: SexoDaPessoa; primeiroNome: string };
  turno: { dia: string; funcao: string; convocacao: string };
  marcacoes: { hora: string; rotulo: string; dia: string | null }[];
  faltaNaLista: { rotulo: string } | null;
  resumoDasHoras: string | null;
  falta: { titulo: string; texto: string; depois: string; avisoDoMister: string | null; ondeIncluir: 'regem' | 'secullum'; podeAbrirPonto: boolean } | null;
  avisos: { codigo: string; texto: string }[];
  horaNoturna: { titulo: string; texto: string } | null;
  parcelas: ParcelaDaConta[];
  notaDasParcelas: string | null;
  inss: {
    linhas: LinhaDoInss[];
    nota: string;
    porQue: { texto: string; tabela: LinhaDoAcumulado[]; frase: string };
    abaixoDoMinimo: string | null;
    ir: { aConfirmar: boolean; texto: string };
  } | null;
  vale: { texto: string; nota: string } | null;
  custo: { brutoMaisFgts: string; rotuloPorHora: string; porHora: string } | null;
  conferida: { titulo: string; texto: string } | null;
  /** Só na conta conferida. `chavePix` nulo = a admissão não tem a chave (o servidor recusa o lançamento). */
  formulario: { para: string; chavePix: string | null; chaveAviso: string | null; valorCentavos: number; valorTexto: string } | null;
  pagamento: {
    titulo: string;
    texto: string;
    lancamentoId: string;
    /** Quando a loja pagou, pelo relógio da loja ("2027-01-20T10:30"): o diálogo de corrigir parte dele. */
    pagoEm: string;
    comprovante: { mime: string; bytes: number };
  } | null;
  confirmacao: { titulo: string; texto: string } | null;
  duvidas: DuvidaDaConta[];
  recibo: { previa: boolean; linhas: LinhasDoRecibo } | null;
  mudouDepoisDePaga: string | null;
  multa: { texto: string } | null;
  /** `em` já escrito: "20/01 10h15". */
  historico: { em: string; texto: string }[];
  notaDoHistorico: string | null;
  /** A dica e os botões da situação, na ordem do servidor: a tela liga cada `id` à ação. */
  rodape: { dica: string; botoes: { id: BotaoDaConta; rotulo: string }[] };
};

// ── o pagamento ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type PreviaDoPagamento = {
  competencia: string;
  /** "janeiro". */
  mes: string;
  contasAntes: { dia: string; brutoCentavos: number; inssCentavos: number }[];
  brutoDoMesCentavos: number;
  inssDoMesCentavos: number;
  faixas: string;
  retidoAntesCentavos: number;
  inssCentavos: number;
  liquidoCentavos: number;
  fgtsCentavos: number;
  /** As contas já pagas no mês que a prévia viu: o servidor recusa se outra entrar no meio (`CONTA_INSS_MUDOU`). */
  marcaDoMes: string;
  ir: { aConfirmar: boolean; texto: string };
  tabela: { ano: number; daCompetencia: boolean };
  abaixoDoMinimo: boolean;
  /** O desconto do vale-transporte do turno, já fora do líquido (mig 600). */
  vale: { valeCentavos: number | null; percentual: number; baseCentavos: number; descontoCentavos: number };
};

export type EnvioDoRecibo = { envio: ResultadoDoEnvio | 'reservado'; motivo: string | null; waMe: string | null; enviadoEm: string | null };
export type PagamentoLancado = { situacao: 'paga' | 'recibo_confirmado'; pagoEm: string; valorCentavos: number; repetido: boolean; recibo: EnvioDoRecibo };

/** O recibo não saiu pelo WhatsApp da loja (o `reservado` ainda está saindo). */
export const reciboNaoSaiu = (r: Pick<EnvioDoRecibo, 'envio'>): boolean => r.envio !== 'enviado' && r.envio !== 'reservado';

export type PedidoDoPagamento = {
  arquivo: File;
  chave: string;
  /** "2027-01-20T10:30" — a parede da loja. */
  pagoEm: string;
  liquidoVistoCentavos: number;
  versaoVista: string;
  marcaDoMesVista: string;
};
export type PedidoDaCorrecao = { arquivo?: File; chave: string; lancamentoVistoId: string; motivo: string; pagoEm?: string };

/** O formulário com EXATAMENTE os campos da porta (V158): o campo vazio não vai. */
function formulario(campos: Record<string, string | File | undefined>): RequestInit {
  const corpo = new FormData();
  for (const [nome, valor] of Object.entries(campos)) if (valor !== undefined) corpo.append(nome, valor);
  return { method: 'POST', body: corpo };
}

export const apiContaDoDia = {
  lista: (q: { periodo: PeriodoDasContas; situacao?: SituacaoDaConta; busca?: string }) =>
    pedir<ListaDeContas>(consulta({ periodo: q.periodo, situacao: q.situacao, busca: q.busca?.trim() || undefined })),
  ver: (id: string) => pedir<ContaVista>(daConta(id)),
  vales: () => pedir<ValesDosTurnos>('/vales'),
  /** Sem o valor, vale a estimativa do servidor. */
  creditarVale: (id: string, valorCentavos?: number) => pedir<ValeMarcado>(`/vales${daConta(id)}`, json(valorCentavos === undefined ? {} : { valorCentavos })),
  /** Sem o mês, o servidor devolve o que vem (o vale se credita antes). */
  valeDoMes: (mes?: string) => pedir<ValeDoMesLista>(`/vale-do-mes${consulta({ mes })}`),
  /** `null` = voltar ao valor da ficha. O `id` aqui é o da ADMISSÃO. */
  informarValorDoDia: (admissaoId: string, valorDiaCentavos: number | null) =>
    pedir<ValorDoDiaInformado>(`/vale-do-mes${daConta(admissaoId)}`, json({ valorDiaCentavos })),
  conferir: (id: string, versaoVista: string) =>
    pedir<{ situacao: 'conferida'; conferidaEm: string; conferidaPorNome: string | null }>(`${daConta(id)}/conferir`, json({ versaoVista })),
  previa: (id: string, pagoEm: string) => pedir<PreviaDoPagamento>(`${daConta(id)}/previa-do-pagamento${consulta({ pagoEm })}`),
  pagar: (id: string, p: PedidoDoPagamento) =>
    pedir<PagamentoLancado>(
      `${daConta(id)}/pagamento`,
      formulario({
        arquivo: p.arquivo,
        chave: p.chave,
        pagoEm: p.pagoEm,
        liquidoVistoCentavos: String(p.liquidoVistoCentavos),
        versaoVista: p.versaoVista,
        marcaDoMesVista: p.marcaDoMesVista,
      }),
    ),
  corrigir: (id: string, p: PedidoDaCorrecao) =>
    pedir<PagamentoLancado>(
      `${daConta(id)}/correcao`,
      formulario({ arquivo: p.arquivo, chave: p.chave, lancamentoVistoId: p.lancamentoVistoId, motivo: p.motivo, pagoEm: p.pagoEm }),
    ),
  mandarDeNovo: (id: string) => pedir<{ recibo: EnvioDoRecibo }>(`${daConta(id)}/recibo/reenviar`, json({})),
  recibo: (id: string) => arquivo(`${daConta(id)}/recibo`),
  comprovante: (id: string) => arquivo(`${daConta(id)}/comprovante`),
  responderDuvida: (id: string, duvidaVistaId: string, texto: string) =>
    pedir<{ envio: ResultadoDoEnvio | 'reservado'; motivo: string | null; waMe: string | null }>(`${daConta(id)}/duvida/responder`, json({ duvidaVistaId, texto })),
};

/** Os 409 que trazem a prévia nova no corpo: outra conta do mês (o INSS) ou o vale do turno mudou (mig 600). */
export const MUDOU_A_PREVIA = ['CONTA_INSS_MUDOU', 'CONTA_VALE_MUDOU'];

/** A prévia nova que o 409 `CONTA_INSS_MUDOU` ou `CONTA_VALE_MUDOU` traz no corpo. */
export function previaDoErro(e: unknown): PreviaDoPagamento | null {
  if (!(e instanceof ApiError) || !MUDOU_A_PREVIA.includes(String(e.code))) return null;
  const p = (e.details as { previa?: PreviaDoPagamento } | null)?.previa;
  return p && typeof p.liquidoCentavos === 'number' && p.marcaDoMes ? p : null;
}
