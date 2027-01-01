// CLIENTE DA API DAS MEDIDAS DA COZINHA (fase S1 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`;
// mig 622) e a fila deste aparelho. Fica fora do `api.ts` (arquivo de todos) e repete o essencial do `req` dele. Diferente dos clientes que
// só existem na nuvem, este roda também no servidor da loja: lá a sessão é o Bearer, e o CORS não aceita cookie (`same-origin`).
//
// Cada chamada tem prazo: na cozinha, o Wi-Fi que caiu deixa o pedido pendurado por minutos. A medida que não teve resposta fica guardada
// aqui (`fila-do-aparelho.ts`) e sobe depois; o resto pede de novo, com o mesmo id, e nada entra duas vezes.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getToken, getUnidadeAtual, getUnidadeFixa } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import { relogioDaContagem } from './contagem-leitura';
import type {
  AbaDaCozinha,
  Achado,
  AjustesNaTela,
  AlvoDaMedida,
  Anotado,
  corpoDaDecisao,
  corpoDosAjustes,
  corpoDoEquipamentoMudado,
  corpoDoEquipamentoNovo,
  EquipamentoAberto,
  LeituraDaFoto,
  MedidaAnotada,
  OleoAnotado,
  PainelDaMedida,
  PedidoDeConserto,
  PlanilhaAberta,
  TipoDoOleo,
  TurnoDaCozinha,
} from './cozinha';
import { armazemDoNavegador, criarFila, type AcertoDoRelogio, type Corpo, type PortaDaMedida } from './fila-do-aparelho';
import { lerComAbaVisivel } from './leitura-com-aba-visivel';

const NA_LOJA = process.env.NEXT_PUBLIC_EDGE === '1';
/** A pessoa está com a geladeira aberta: sem resposta em 8 s, a medida fica guardada e ela segue. */
const PRAZO_DA_MEDIDA = 8_000;
const PRAZO = 20_000;
/** A foto sobe e é lida antes da resposta. */
export const PRAZO_DA_FOTO = 45_000;

// ───────────────────────────────────────────── o relógio do servidor ─────────────────────────────────────────────

/** Cada resposta com a hora do servidor (`agora`) acerta o relógio deste aparelho, pelo meio da ida e volta. */
let acerto: AcertoDoRelogio | null = null;
export const acertoDoRelogio = (): AcertoDoRelogio | null => acerto;
/** O agora do servidor (ms), pelo relógio deste aparelho já acertado. */
export const agoraDoServidor = (): number => Date.now() + (acerto?.desvio ?? 0);

// ───────────────────────────────────────────── a chamada ─────────────────────────────────────────────

interface Opcoes {
  metodo?: 'POST' | 'PUT';
  corpo?: unknown;
  arquivo?: File;
  /** O nome do campo em que a porta espera o arquivo. Sem ele, `file`. */
  campoDoArquivo?: string;
  /** O que vai junto do arquivo, no mesmo envio. */
  campos?: Record<string, string>;
  /** A loja da anotação que esperou a rede: o seletor pode ter mudado. */
  lojaId?: string;
  /** O KDS que entra só com o código dele: sem pessoa e sem cookie. */
  aparelho?: string;
  prazo?: number;
}

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) window.location.href = '/entrar?expirada=1';
}

function cabecalhos({ corpo, lojaId, aparelho }: Opcoes): Record<string, string> {
  const tipo: Record<string, string> = corpo === undefined ? {} : { 'Content-Type': 'application/json' };
  if (aparelho) return { ...tipo, 'X-Device-Token': aparelho };
  const token = getJwt();
  const loja = lojaId ?? getUnidadeAtual();
  return { ...tipo, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(loja ? { 'X-Unidade-Id': loja } : {}) };
}

/** Faz a chamada e lê a resposta dentro do prazo. `ler`: o corpo certo (JSON ou arquivo) quando deu certo. */
async function chamar<T>(caminho: string, o: Opcoes, ler: (res: Response) => Promise<T>): Promise<T> {
  const parar = new AbortController();
  const relogio = setTimeout(() => parar.abort(), o.prazo ?? PRAZO);
  let form: FormData | undefined;
  if (o.arquivo) {
    form = new FormData();
    for (const [nome, valor] of Object.entries(o.campos ?? {})) form.append(nome, valor);
    form.append(o.campoDoArquivo ?? 'file', o.arquivo);
  }
  let res: Response;
  let corpo: { message?: unknown; code?: string; details?: unknown } | null = null;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      method: o.metodo ?? 'GET',
      signal: parar.signal,
      credentials: o.aparelho ? 'omit' : NA_LOJA ? 'same-origin' : 'include',
      headers: cabecalhos(o),
      body: form ?? (o.corpo === undefined ? undefined : JSON.stringify(o.corpo)),
    });
    if (res.ok) return await ler(res);
    corpo = await res.json().catch(() => null);
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK',
      message: o.metodo ? 'Sem conexão com o servidor. Não deu para confirmar: tente de novo, e nada entra duas vezes.' : 'Sem conexão com o servidor.',
    });
  } finally {
    clearTimeout(relogio);
  }
  if (res.status === 401 && !o.aparelho) {
    sessaoExpirou();
    throw new ApiError({ status: 401, code: 'AUTH_UNAUTHENTICATED', message: 'Sessão expirada. Entre novamente.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : String(corpo?.message ?? '');
  // A falha do servidor sem o motivo do serviço não vai à tela ("Ocorreu um erro interno.", que chega com o código `INTERNAL_ERROR`): cada uma
  // diz o que não deu.
  const semMotivo = res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR');
  throw new ApiError({ status: res.status, message: semMotivo ? '' : msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
}

// `pedir`, `enviar` e `consulta` servem também à Manutenção (`api-manutencao.ts`): as mesmas regras de prazo, de sessão e de loja.
export async function pedir<T>(caminho: string, o: Opcoes = {}): Promise<T> {
  const enviadoEm = Date.now();
  return chamar(caminho, o, async (res) => {
    const recebidoEm = Date.now();
    const v = await res.json();
    if (typeof v?.agora === 'number') acerto = relogioDaContagem(new Date(v.agora).toISOString(), enviadoEm, recebidoEm) ?? acerto;
    return v as T;
  });
}
export const enviar = <T>(metodo: 'POST' | 'PUT', caminho: string, corpo: unknown, o: Opcoes = {}) => pedir<T>(caminho, { ...o, metodo, corpo });
/** O PDF desce com a sessão: um link sozinho não a leva. `nome`: o do arquivo, quando o servidor não disser. */
export const baixar = (caminho: string, nome: string): Promise<{ blob: Blob; nome: string }> =>
  chamar(caminho, { prazo: PRAZO_DA_FOTO }, async (res) => ({ blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? nome }));
export const consulta = (campos: Record<string, string | null | undefined>): string => {
  const q = new URLSearchParams(Object.entries(campos).filter((c): c is [string, string] => !!c[1]));
  return q.size ? `?${q}` : '';
};
const id = encodeURIComponent;

/** O código do KDS que entra sem pessoa (`/kds?token=…`), do endereço desta tela. */
export function codigoDoAparelho(): string | null {
  if (typeof window === 'undefined' || !window.location.pathname.startsWith('/kds')) return null;
  return new URLSearchParams(window.location.search).get('token') || null;
}
/** As mesmas rotas, na porta de cada tela. */
const PORTAS: Record<PortaDaMedida, string> = { tela: '/cozinha/medidas', kds: '/kds/medidas', aparelho: '/producao/aparelho/medidas' };
const entrada = (porta: PortaDaMedida): Opcoes => (porta === 'aparelho' ? { aparelho: codigoDoAparelho() ?? '' } : {});
/** A porta da tela aberta agora. No KDS, a da pessoa que entrou nele; sem ninguém, a do código do aparelho. */
export function portaDestaTela(): PortaDaMedida {
  if (typeof window === 'undefined' || !window.location.pathname.startsWith('/kds')) return 'tela';
  return !getToken() && codigoDoAparelho() ? 'aparelho' : 'kds';
}

export const apiCozinha = {
  // Checklist & registros › Cozinha, e o bloco de Tarefas
  aba: (lojaId?: string | null) => pedir<AbaDaCozinha>(`/cozinha/medidas${consulta({ lojaId })}`),
  turno: () => pedir<TurnoDaCozinha>('/cozinha/medidas/turno'),
  equipamento: (eq: string) => pedir<EquipamentoAberto>(`/cozinha/medidas/equipamentos/${id(eq)}`),
  planilha: (q: { lojaId: string; mes?: string }) => pedir<PlanilhaAberta>(`/cozinha/medidas/planilha${consulta(q)}`),
  planilhaEmPdf: (q: { lojaId: string; mes: string }) => baixar(`/cozinha/medidas/planilha.pdf${consulta(q)}`, `medidas-da-cozinha-${q.mes}.pdf`),

  /** As lojas que quem está nesta porta vê, seja qual for a do seletor. A fila só mostra e manda o que é delas. */
  lojas: (porta: PortaDaMedida) => pedir<{ agora: number; lojas: string[] }>(`${PORTAS[porta]}/lojas`, entrada(porta)),
  /** A medida vai pela porta da tela em que foi feita. Quem chama é a fila (`filaDaCozinha`). */
  anotar: (porta: PortaDaMedida, corpo: Corpo, lojaId: string) => enviar<MedidaAnotada>('POST', PORTAS[porta], corpo, { ...entrada(porta), lojaId, prazo: PRAZO_DA_MEDIDA }),
  corrigir: (medida: string, corpo: { id: string; valor: string; motivo: string; confirmado?: true }) => enviar<MedidaAnotada>('POST', `/cozinha/medidas/${id(medida)}/corrigir`, corpo),
  decidir: (porta: PortaDaMedida, corpo: ReturnType<typeof corpoDaDecisao>) => enviar<Anotado>('POST', `${PORTAS[porta]}/decisao`, corpo, entrada(porta)),
  lerFoto: (arquivo: File) => pedir<LeituraDaFoto>('/cozinha/visor', { metodo: 'POST', arquivo, prazo: PRAZO_DA_FOTO }),

  esfriar: (corpo: { id: string; lojaId: string; nome: string; saiuHora?: string }) => enviar<Anotado>('POST', '/cozinha/esfriamentos', corpo),
  tirarDaLista: (esfriamento: string) => enviar<{ texto?: string }>('POST', `/cozinha/esfriamentos/${id(esfriamento)}/cancelar`, {}),
  oleo: (corpo: { id: string; lojaId: string; tipo: TipoDoOleo; quantidade?: number; unidade?: string }) => enviar<OleoAnotado>('POST', '/cozinha/oleo', corpo),
  amostras: (corpo: { id: string; lojaId: string; pratos: string[]; gramas?: number }) => enviar<Anotado>('POST', '/cozinha/amostras', corpo),
  descartarAmostras: (amostra: string) => enviar<{ texto?: string }>('POST', `/cozinha/amostras/${id(amostra)}/descartar`, {}),
  etiquetas: (amostra: string) => enviar<{ etiquetas: number; texto: string }>('POST', `/cozinha/amostras/${id(amostra)}/etiquetas`, {}),

  // O que o KDS abre no "Anotar" e no "Abrir"
  painel: (porta: Exclude<PortaDaMedida, 'tela'>, alvo: AlvoDaMedida, qual: string) => pedir<PainelDaMedida>(`${PORTAS[porta]}/${alvo}/${id(qual)}`, entrada(porta)),

  // Configurações › Cozinha e alimentos
  ajustes: (lojaId?: string | null) => pedir<AjustesNaTela>(`/cozinha/ajustes${consulta({ lojaId })}`),
  mudarAjustes: (corpo: NonNullable<ReturnType<typeof corpoDosAjustes>>) => enviar<AjustesNaTela>('PUT', '/cozinha/ajustes', corpo),
  procurar: (q: { que: 'produto' | 'insumo'; busca?: string; lojaId?: string }) => pedir<{ itens: Achado[]; temMais: boolean }>(`/cozinha/ajustes/procurar${consulta(q)}`),
  incluirEquipamento: (corpo: ReturnType<typeof corpoDoEquipamentoNovo>) => enviar<AjustesNaTela>('POST', '/cozinha/equipamentos', corpo),
  mudarEquipamento: (eq: string, corpo: NonNullable<ReturnType<typeof corpoDoEquipamentoMudado>> | { versao: string; emUso: boolean }) =>
    enviar<AjustesNaTela>('PUT', `/cozinha/equipamentos/${id(eq)}`, corpo),
};

/** O pedido de Tarefas › Manutenção, na loja do equipamento (a do seletor pode ser outra). O `id` é da tentativa: repetida, não abre outro. */
export const abrirConserto = (lojaId: string, pedido: Omit<PedidoDeConserto, 'aparelhoId'> & { id: string; aparelhoId?: string; prioridade?: string }) =>
  enviar<unknown>('POST', '/manutencao', pedido, { lojaId });

/**
 * A foto guardada no servidor da loja tem o endereço dele por dentro (`localhost`): de outro aparelho da loja, ela abre pelo mesmo servidor
 * que mandou esta tela.
 */
export function fotoNaTela(endereco: string): string {
  try {
    const u = new URL(endereco);
    if (!['localhost', '127.0.0.1'].includes(u.hostname) || !u.pathname.includes('/publico/midia/')) return endereco;
    return `${new URL(apiBase(), window.location.href).origin}${u.pathname}`;
  } catch {
    return endereco;
  }
}

// ───────────────────────────────────────────── a fila deste aparelho ─────────────────────────────────────────────

/** Esta tela tem com o que entrar? No KDS sem ninguém e sem código, a pergunta ao servidor levaria a tela ao login. */
const podeMandar = (porta: PortaDaMedida): boolean => (porta === 'aparelho' ? !!codigoDoAparelho() : !!getToken());

export const filaDaCozinha = criarFila({
  armazem: armazemDoNavegador(),
  enviar: (m, corpo) => apiCozinha.anotar(m.porta, corpo, m.loja.id),
  podeMandar,
  acerto: acertoDoRelogio,
  agora: () => Date.now(),
});

let usando = 0;
let desligar: (() => void) | null = null;
/**
 * Liga a fila enquanto houver tela que a use: manda o que ficou guardado, e tenta de novo quando a conexão volta ou a cada 30 segundos com a
 * aba à vista. Sem nada guardado, só confere o disco. Devolve a limpeza (para o `useEffect`).
 *
 * As lojas de quem está na tela: a fixa do cadastro vem com a sessão, e vale sem conexão. Só pergunta ao servidor quando há no disco medida de
 * loja que a tela não conhece: é a do presidente, que vê todas, a do KDS que entra pelo código, ou a de outra pessoa, que não aparece aqui.
 */
export function ligarAFila(): () => void {
  usando++;
  if (usando === 1) {
    let aberta = true;
    let perguntei = false;
    const porta = portaDestaTela();
    const fixa = porta === 'aparelho' ? null : getUnidadeFixa();
    const tentar = async () => {
      if (!perguntei && podeMandar(porta) && (await filaDaCozinha.temDeOutraLoja())) {
        const lidas = await apiCozinha.lojas(porta).catch(() => null);
        if (!aberta) return;
        perguntei = lidas !== null;
        if (lidas) await filaDaCozinha.conhecer(lidas.lojas);
      }
      if (aberta) await filaDaCozinha.subir();
    };
    const deNovo = () => void tentar();
    void filaDaCozinha.conhecer(fixa ? [fixa] : []).then(tentar);
    window.addEventListener('online', deNovo);
    const parar = lerComAbaVisivel(deNovo, 30_000);
    desligar = () => {
      aberta = false;
      window.removeEventListener('online', deNovo);
      parar();
      filaDaCozinha.esquecer();
    };
  }
  return () => {
    usando--;
    if (usando > 0) return;
    desligar?.();
    desligar = null;
  };
}
