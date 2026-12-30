// CLIENTE DA API DA CONCILIAÇÃO (fase CN2; protótipo `mockups/regem-conciliacao.html`, CN-1 a CN-18; mig 619). Fica fora do `api.ts`
// (arquivo de todos) e repete o essencial do `req` dele, como o das contas a pagar: o cookie da nuvem ou o Bearer, a sessão expirada
// (401) que volta ao "Entrar" e o erro com o `code` do servidor. Só na nuvem (CN-17): no servidor da loja a rota não existe.
//
// A LOJA: o presidente escolhe na própria tela, e "Todas as lojas" é o que ela mostra de fábrica (CN-2, o mês é da empresa). O seletor do
// alto sempre tem uma loja escolhida quando há mais de uma, e o cabeçalho com ela esconderia as outras: para ele, o cabeçalho não vai.
//
// Nenhuma chamada daqui paga, transfere, antecipa ou contesta: elas leem, anotam e gravam o que a pessoa decidiu. Os corpos levam só os
// campos que a porta lê (`backend/src/modules/conciliacao/dto/conciliacao.dto.ts`).
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getCategoria, getJwt, getUnidadeAtual } from './api';
import type { AjustesLidos, corpoDoCombinado, corpoDosAjustes, Feito, FiltroDoMes, MarcaQueSeTira, MesDaConciliacao, MesNaLista, PixAchado, RecebivelAberto, TaxasDoMes } from './conciliacao';
import { nomeDoAnexo } from './anexo-do-servidor';
import type { PinDaPagina } from './mister-link';

/* eslint-disable @typescript-eslint/no-explicit-any */

const RAIZ = '/conciliacao';

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
  const token = getJwt();
  const loja = getCategoria() === 'presidente' ? null : getUnidadeAtual();
  const ehFormulario = typeof FormData !== 'undefined' && opcoes.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${caminho}`, {
      ...opcoes,
      credentials: 'include',
      headers: {
        // Com arquivo, sem o Content-Type: o navegador põe o `multipart/form-data` com a fronteira.
        ...(ehFormulario ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(loja ? { 'X-Unidade-Id': loja } : {}),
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
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    throw new ApiError({ status: res.status, message: res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  return res;
}
const ler = async <T>(caminho: string, sinal?: AbortSignal): Promise<T> => (await chamar(`${RAIZ}${caminho}`, sinal ? { signal: sinal } : {})).json() as Promise<T>;
const enviar = async <T>(metodo: 'POST' | 'PUT', caminho: string, corpo: unknown): Promise<T> => (await chamar(`${RAIZ}${caminho}`, { method: metodo, body: JSON.stringify(corpo) })).json() as Promise<T>;
const consulta = (q: Record<string, string | number | null | undefined>): string => {
  const s = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v ? [[k, String(v)]] : []))).toString();
  return s ? `?${s}` : '';
};

/** O recebível como a pessoa o viu: a versão volta em toda decisão que mexe na conta (V141). */
export interface Visto { mes: string; chave: string; versao: string }

export const apiConciliacao = {
  mes: (f: FiltroDoMes) =>
    ler<MesDaConciliacao>(`/${consulta({ mes: f.mes, situacao: f.situacao === 'todas' ? null : f.situacao, canal: f.canal, loja: f.loja, busca: f.busca, pagina: f.pagina > 1 ? f.pagina : null })}`),
  recebivel: (mes: string, chave: string) => ler<RecebivelAberto>(`/recebivel${consulta({ mes, chave })}`),
  meses: () => ler<{ hoje: string; meses: MesNaLista[] }>('/meses'),
  pix: (busca: string) => ler<{ pedidos: PixAchado[] }>(`/pix${consulta({ busca })}`),
  pin: () => ler<PinDaPagina>('/pin'),
  taxas: (q: { mes?: string | null; loja?: string }) => ler<TaxasDoMes>(`/taxas${consulta({ mes: q.mes, loja: q.loja })}`),
  ajustes: () => ler<AjustesLidos>('/ajustes'),
  async contrato(id: string): Promise<{ blob: Blob; nome: string }> {
    const res = await chamar(`${RAIZ}/taxas/${encodeURIComponent(id)}/contrato`);
    return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) || 'contrato.pdf' };
  },

  aceitar: (v: Visto, motivo: string, pin: string) => enviar<Feito>('POST', '/aceitar', { mes: v.mes, chave: v.chave, versao: v.versao, motivo, pin }),
  reconhecer: (v: Visto, pin: string) => enviar<Feito>('POST', '/reconhecer', { mes: v.mes, chave: v.chave, versao: v.versao, pin }),
  casar: (v: Visto, c: { lancamentoId: string; motivo: string; pin: string }) =>
    enviar<Feito>('POST', '/casar', { mes: v.mes, chave: v.chave, versao: v.versao, lancamentoId: c.lancamentoId, ...(c.motivo ? { motivo: c.motivo } : {}), pin: c.pin }),
  desfazer: (v: Pick<Visto, 'mes' | 'chave'>, c: { tipo: 'ajuste' | 'casamento'; id: string; motivo: string; pin: string }) =>
    enviar<Feito>('POST', '/desfazer', { mes: v.mes, chave: v.chave, tipo: c.tipo, id: c.id, motivo: c.motivo, pin: c.pin }),
  anotar: (v: Pick<Visto, 'mes' | 'chave'>, tipo: MarcaQueSeTira, tirar = false) => enviar<Feito>('POST', '/anotar', { mes: v.mes, chave: v.chave, tipo, ...(tirar ? { tirar: true } : {}) }),
  /** O Pix do cardápio que voltou a quem pagou: com a linha do extrato em que ele saiu ou, sem ela, o dia. */
  marcarGolpe: (pedidoId: string, quando: { lancamentoId: string } | { devolvidoEm: string }) =>
    enviar<Feito>('POST', '/golpe', 'lancamentoId' in quando ? { pedidoId, lancamentoId: quando.lancamentoId } : { pedidoId, devolvidoEm: quando.devolvidoEm }),
  desmarcarGolpe: (v: Pick<Visto, 'mes' | 'chave'>) => enviar<Feito>('POST', '/golpe/desfazer', { mes: v.mes, chave: v.chave }),
  /**
   * "Isso é o quê?": a mesma marca de Banco e repasses, pela mesma rota. Vai por aqui porque a função comum leva a loja do alto da tela, e o
   * dinheiro que entrou pode ser de outra.
   */
  async classificar(lancamentoId: string, tipo: string, lembrar: boolean): Promise<{ feito: string }> {
    await chamar(`/banco-repasses/lancamentos/${encodeURIComponent(lancamentoId)}`, { method: 'PATCH', body: JSON.stringify({ tipo, lembrar }) });
    return { feito: 'Anotado. A linha sai de "Sem venda".' };
  },
  fechar: (mes: string, versao: string, pin: string) => enviar<Feito>('POST', `/meses/${encodeURIComponent(mes)}/fechar`, { versao, pin }),
  reabrir: (mes: string, motivo: string, pin: string) => enviar<Feito>('POST', `/meses/${encodeURIComponent(mes)}/reabrir`, { motivo, pin }),
  salvarAjustes: (corpo: ReturnType<typeof corpoDosAjustes>) => enviar<AjustesLidos & { feito: string }>('PUT', '/ajustes', corpo),
  async salvarTaxa(campos: ReturnType<typeof corpoDoCombinado>, contrato: File | null): Promise<{ unidadeId: string; forma: string; feito: string }> {
    const fd = new FormData();
    for (const [campo, valor] of Object.entries(campos)) fd.append(campo, valor);
    if (contrato) fd.append('file', contrato);
    return (await chamar(`${RAIZ}/taxas`, { method: 'POST', body: fd })).json();
  },
};

// ─── A conciliação existe neste ambiente? ───

const PRAZO_MS = 8_000;
let guardado: boolean | null = null;
let emCurso: Promise<boolean> | null = null;
/**
 * Lida uma vez e guardada até recarregar a página: Banco e repasses, Formas de pagamento e o cadastro da contabilidade perguntam o mesmo.
 * A falha e a demora valem "não" sem guardar: a tela fica a de sempre, e a próxima entrada pergunta de novo.
 */
export function lerConciliacaoDisponivel(): Promise<boolean> {
  if (guardado !== null) return Promise.resolve(guardado);
  if (!emCurso)
    emCurso = (async () => ler<{ disponivel?: boolean }>('/disponivel', AbortSignal.timeout(PRAZO_MS)))()
      .then((r) => (guardado = r?.disponivel === true))
      .catch(() => false)
      .finally(() => {
        emCurso = null;
      });
  return emCurso;
}
