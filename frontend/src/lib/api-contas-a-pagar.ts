// CLIENTE DA API DAS CONTAS A PAGAR com a conferência de quem recebe (fase C2; protótipo `mockups/regem-contas-a-pagar.html`, CB-1 a
// CB-15; mig 613). Fica fora do `api.ts` (arquivo de todos) e repete o essencial do `req` dele, como o dos vencimentos: o cookie da
// nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao "Entrar" e o erro com o `code` do servidor.
// Só na nuvem (CB-15): no servidor da loja a rota não existe, e a tela fica a de sempre.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/contas-a-pagar/dto/contas-a-pagar.dto.ts`), montados
// em `lib/contas-a-pagar.ts`. Nenhuma chamada daqui paga: elas anotam, conferem e dão baixa.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type {
  ComoRecebe,
  ContaAberta,
  ContaDeTodoMes,
  ContaQueFalta,
  corpoDeQuemCobra,
  corpoDeTodoMes,
  corpoDoLancar,
  corpoDoRecebe,
  LinhaDeQuemCobra,
  Nomeado,
  Primeiro,
  RespostaDaLista,
  RespostaDoPedido,
  SaidaDaConta,
} from './contas-a-pagar';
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
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    throw new ApiError({ status: res.status, message: res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`, code: corpo?.code, details: corpo?.details });
  }
  return (res.status === 204 ? null : await res.json()) as T;
}
const enviar = <T>(metodo: 'POST' | 'PUT', caminho: string, corpo: unknown): Promise<T> => pedir<T>(caminho, { method: metodo, body: JSON.stringify(corpo) });
const daConta = (id: string, acao: string, corpo: unknown) => enviar<SaidaDaConta>('POST', `/contas-a-pagar/${encodeURIComponent(id)}/${acao}`, corpo);

export interface FiltroDasContas { situacao?: string; busca?: string; categoria?: string; unidadeId?: string; pagina?: number }

export const apiContas = {
  listar: (f: FiltroDasContas = {}): Promise<RespostaDaLista> => {
    const q = new URLSearchParams();
    if (f.situacao && f.situacao !== 'todas') q.set('situacao', f.situacao);
    if (f.busca) q.set('busca', f.busca);
    if (f.categoria) q.set('categoria', f.categoria);
    if (f.unidadeId) q.set('unidadeId', f.unidadeId);
    if (f.pagina && f.pagina > 1) q.set('pagina', String(f.pagina));
    const consulta = q.toString();
    return pedir(`/contas-a-pagar${consulta ? `?${consulta}` : ''}`);
  },
  primeiro: () => pedir<Primeiro>('/contas-a-pagar/primeiro'),
  naoChegaram: () => pedir<{ contas: ContaQueFalta[] }>('/contas-a-pagar/nao-chegaram'),
  pin: () => pedir<PinDaPagina>('/contas-a-pagar/pin'),
  ver: (id: string) => pedir<ContaAberta>(`/contas-a-pagar/${encodeURIComponent(id)}`),

  lancarAMao: (corpo: ReturnType<typeof corpoDoLancar>) => enviar<SaidaDaConta>('POST', '/contas-a-pagar/lancar-a-mao', corpo),
  lancar: (id: string, c: { categoria: string; cadastrarFornecedor: boolean; versao: string; pin: string }) =>
    daConta(id, 'lancar', { categoria: c.categoria, versao: c.versao, pin: c.pin, ...(c.cadastrarFornecedor ? { cadastrarFornecedor: true } : {}) }),
  liberar: (id: string, c: { motivo: string; versao: string; pin: string }) => daConta(id, 'liberar', { liguei: true, motivo: c.motivo, versao: c.versao, pin: c.pin }),
  descartar: (id: string, c: { motivo: string; versao: string }) => daConta(id, 'descartar', { motivo: c.motivo, versao: c.versao }),
  desfazerLancamento: (id: string, versao: string) => daConta(id, 'desfazer-lancamento', { versao }),
  jaPaguei: (id: string, versao: string) => daConta(id, 'ja-paguei', { versao }),
  desfazerJaPaguei: (id: string, versao: string) => daConta(id, 'desfazer-ja-paguei', { versao }),
  baixaPeloExtrato: (id: string, c: { linhaId: string; versao: string }) => daConta(id, 'baixa-pelo-extrato', { linhaId: c.linhaId, versao: c.versao }),
  baixaComPin: (id: string, c: { chave: string; pagoEm: string; comprovante: string; versao: string; pin: string }) =>
    daConta(id, 'baixa-com-pin', { chave: c.chave, pagoEm: c.pagoEm, versao: c.versao, pin: c.pin, ...(c.comprovante ? { comprovanteRef: c.comprovante } : {}) }),
  desfazerBaixa: (id: string, versao: string) => daConta(id, 'desfazer-baixa', { versao }),
  avisarPresidente: (id: string, versao: string) => enviar<RespostaDoPedido>('POST', `/contas-a-pagar/${encodeURIComponent(id)}/avisar-presidente`, { versao }),
  abrirFoto: (id: string, qual: 'conta' | 'comprovante') => enviar<{ url: string }>('POST', `/contas-a-pagar/${encodeURIComponent(id)}/abrir-foto`, { qual }),

  quemCobra: () => pedir<{ linhas: LinhaDeQuemCobra[] }>('/contas-a-pagar/quem-cobra'),
  incluirQuemCobra: (corpo: ReturnType<typeof corpoDeQuemCobra>) => enviar<{ ok: true; id: string }>('POST', '/contas-a-pagar/quem-cobra', corpo),
  mudarQuemCobra: (id: string, corpo: ReturnType<typeof corpoDeQuemCobra>) => enviar<{ ok: true; id: string }>('PUT', `/contas-a-pagar/quem-cobra/${encodeURIComponent(id)}`, corpo),
  deTodoMes: () => pedir<{ lojas: Nomeado[]; contas: ContaDeTodoMes[] }>('/contas-a-pagar/de-todo-mes'),
  incluirDeTodoMes: (corpo: ReturnType<typeof corpoDeTodoMes>) => enviar<{ ok: true; id: string; jaEstava?: true }>('POST', '/contas-a-pagar/de-todo-mes', corpo),
  naoVemMais: (id: string) => enviar<{ ok: true }>('POST', `/contas-a-pagar/de-todo-mes/${encodeURIComponent(id)}/nao-vem-mais`, {}),

  pinDoFornecedor: () => pedir<PinDaPagina>('/fornecedores/recebe/pin'),
  comoRecebe: (id: string) => pedir<ComoRecebe>(`/fornecedores/${encodeURIComponent(id)}/recebe`),
  mudarComoRecebe: (id: string, corpo: ReturnType<typeof corpoDoRecebe>) => enviar<ComoRecebe>('PUT', `/fornecedores/${encodeURIComponent(id)}/recebe`, corpo),
  mudarContato: (id: string, c: { telefone: string; email: string; versao: string; pin: string }) =>
    enviar<ComoRecebe>('PUT', `/fornecedores/${encodeURIComponent(id)}/contato`, { telefone: c.telefone, email: c.email, versao: c.versao, pin: c.pin }),
  /** Pediram para mudar a conta dele. Vai sem corpo: o número que veio no pedido não se guarda. */
  avisarQuePediram: (id: string) => enviar<RespostaDoPedido>('POST', `/fornecedores/${encodeURIComponent(id)}/avisar-presidente`, {}),
};
