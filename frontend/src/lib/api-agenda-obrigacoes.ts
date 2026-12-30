// CLIENTE DA API DA AGENDA DE IMPOSTOS E OBRIGAÇÕES (protótipo `mockups/regem-agenda-obrigacoes.html`, AO-1 a AO-16; mig 620). Fica fora do
// `api.ts` (arquivo de todos) e repete o essencial do `req` dele, como o das contas a pagar: o cookie da nuvem ou o Bearer, a loja em uso
// no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o `code` do servidor. Só na nuvem (AO-16): no servidor da
// loja a rota não existe, e a aba não aparece.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/agenda-obrigacoes/dto/agenda-obrigacoes.dto.ts`), montados
// em `lib/agenda-obrigacoes.ts`. Nenhuma chamada daqui paga nem entrega declaração: elas leem, anotam, conferem e registram o que já foi feito.
import type {
  AjustesDaAgenda,
  Caixa,
  ContaDaJanela,
  corpoDaBaixa,
  corpoDaFolha,
  corpoDaGuia,
  corpoDoContador,
  corpoDoRecibo,
  DecimoTerceiro,
  FiltroDaAgenda,
  GuiaLida,
  GuiaMandada,
  MesDoContador,
  ObrigacaoAberta,
  PerguntaDaAgenda,
  respostasNovas,
  RespostaDaAgenda,
  SaidaDaAgenda,
} from './agenda-obrigacoes';
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type { RespostaDoPedido } from './contas-a-pagar';
import type { PinDaPagina } from './mister-link';

/* eslint-disable @typescript-eslint/no-explicit-any */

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
        // Com arquivo, quem escreve o tipo é o navegador, que sabe a divisa das partes.
        ...(opcoes.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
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
    // O arquivo grande demais pode ser recusado antes do serviço, sem frase nenhuma.
    const doTamanho = res.status === 413 && !corpo?.code ? 'O arquivo passa do limite de 8 MB. Mande uma foto menor ou o PDF só da guia.' : null;
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    throw new ApiError({ status: res.status, message: doTamanho ?? (res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`), code: corpo?.code, details: corpo?.details });
  }
  return (res.status === 204 ? null : await res.json()) as T;
}
const enviar = <T>(metodo: 'POST' | 'PUT', caminho: string, corpo?: unknown): Promise<T> =>
  pedir<T>(caminho, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });
const comArquivo = <T>(caminho: string, arquivo: File, campos: Record<string, string> = {}): Promise<T> => {
  const corpo = new FormData();
  // Os campos vão antes do arquivo: quem recebe já os tem quando ele chega.
  for (const [nome, valor] of Object.entries(campos)) corpo.append(nome, valor);
  corpo.append('arquivo', arquivo, arquivo.name);
  return pedir<T>(caminho, { method: 'POST', body: corpo });
};

const BASE = '/agenda-obrigacoes';
const da = (id: string, acao = ''): string => `${BASE}/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;
const daGuia = (id: string, acao: string): string => `${BASE}/guias/${encodeURIComponent(id)}/${acao}`;
const doMes = (mes: string, acao = ''): string => `${BASE}/mes/${encodeURIComponent(mes)}${acao ? `/${acao}` : ''}`;

export const apiAgenda = {
  listar: (f: Partial<FiltroDaAgenda> = {}): Promise<RespostaDaAgenda> => {
    const q = new URLSearchParams();
    if (f.busca) q.set('busca', f.busca);
    if (f.periodo) q.set('periodo', f.periodo);
    if (f.quem) q.set('quem', f.quem);
    if (f.loja) q.set('loja', f.loja);
    if (f.situacao && f.situacao !== 'todas') q.set('situacao', f.situacao);
    if (f.pagina && f.pagina > 1) q.set('pagina', String(f.pagina));
    const consulta = q.toString();
    return pedir(`${BASE}${consulta ? `?${consulta}` : ''}`);
  },
  ver: (id: string) => pedir<ObrigacaoAberta>(da(id)),
  conta: (id: string) => pedir<{ conta: ContaDaJanela | null }>(da(id, 'conta')),
  pin: () => pedir<PinDaPagina>(`${BASE}/pin`),
  decimoTerceiro: () => pedir<DecimoTerceiro>(`${BASE}/decimo-terceiro`),
  caixa: () => pedir<Caixa>(`${BASE}/caixa`),

  informarFolha: (id: string, corpo: ReturnType<typeof corpoDaFolha>) => enviar<SaidaDaAgenda>('PUT', da(id, 'folha'), corpo),
  darBaixa: (id: string, corpo: ReturnType<typeof corpoDaBaixa>) => enviar<SaidaDaAgenda>('POST', da(id, 'baixa'), corpo),
  desfazerBaixa: (id: string, versao: string) => enviar<SaidaDaAgenda>('POST', da(id, 'desfazer-baixa'), { versao }),
  juntarRecibo: (id: string, corpo: ReturnType<typeof corpoDoRecibo>) => enviar<SaidaDaAgenda>('POST', da(id, 'recibo'), corpo),
  desfazerRecibo: (id: string, versao: string) => enviar<SaidaDaAgenda>('POST', da(id, 'desfazer-recibo'), { versao }),
  perguntar: (id: string, texto: string) => enviar<SaidaDaAgenda & { link: string }>('POST', da(id, 'perguntar'), { texto }),
  mandarPergunta: (id: string, texto: string, contato: string) => enviar<SaidaDaAgenda & { para: string | null; anotada: boolean }>('POST', da(id, 'mandar-pergunta'), { texto, contato }),
  avisarPresidente: (id: string) => enviar<RespostaDoPedido>('POST', da(id, 'avisar-presidente')),

  lerGuia: (arquivo: File, obrigacaoId: string) => comArquivo<GuiaLida>(`${BASE}/guias/ler`, arquivo, obrigacaoId ? { obrigacaoId } : {}),
  guardarArquivo: (arquivo: File) => comArquivo<{ ok: true; ref: string }>(`${BASE}/arquivos`, arquivo),
  registrarGuia: (corpo: ReturnType<typeof corpoDaGuia>) => enviar<GuiaMandada>('POST', `${BASE}/guias`, corpo),
  lancarGuia: (id: string, c: { contadorConfirmou: boolean; versao: string; pin: string }) =>
    enviar<SaidaDaAgenda & { conta: { id: string | null; jaEstava: boolean } }>('POST', daGuia(id, 'lancar'), { versao: c.versao, pin: c.pin, ...(c.contadorConfirmou ? { contadorConfirmou: true } : {}) }),
  descartarGuia: (id: string, versao: string) => enviar<SaidaDaAgenda>('POST', daGuia(id, 'descartar'), { versao }),

  ajustes: () => pedir<AjustesDaAgenda>(`${BASE}/ajustes`),
  mudarAjustes: (corpo: { versao: string } & Record<string, unknown>) => enviar<{ ok: true; repetido?: true; ajustes: AjustesDaAgenda }>('PUT', `${BASE}/ajustes`, corpo),
  mudarContador: (corpo: ReturnType<typeof corpoDoContador>) => enviar<{ ok: true; repetido?: true; ajustes: AjustesDaAgenda }>('PUT', `${BASE}/contador`, corpo),
  responder: (corpo: { lugar: string; pergunta: string; resposta: string; contadorConfirmou: boolean }) =>
    enviar<{ ok: true; repetido?: true; perguntas: PerguntaDaAgenda[] }>('PUT', `${BASE}/perguntas`, corpo),

  mes: (mes: string) => pedir<MesDoContador>(doMes(mes)),
  mandeiOMes: (mes: string) => enviar<MesDoContador & { ok: true }>('POST', doMes(mes, 'mandei')),
  conferirOMes: (mes: string, itens: ReturnType<typeof respostasNovas>, versao: string) => enviar<MesDoContador & { ok: true; concluida: boolean }>('POST', doMes(mes, 'conferir'), { itens, versao }),
};
