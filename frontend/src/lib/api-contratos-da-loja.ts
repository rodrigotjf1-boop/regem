// CLIENTE DA API DOS CONTRATOS DA LOJA (fases CX3 e CX4; protótipo `mockups/regem-caixa-e-contratos.html`, CX-10 a CX-14; mig 660). Fica fora do `api.ts` (arquivo de
// todos) e repete o essencial do `req` dele, como o da fiscalização: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão expirada (401) que volta ao
// "Entrar" e o erro com o `code` do servidor. Só na nuvem: no servidor da loja a rota não existe.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/contratos-da-loja/dto/`). Nenhuma chamada daqui contrata, assina, renova ou paga.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeDoAnexo } from './anexo-do-servidor';
import type {
  AjustesDosContratos, ContratoNaLista, ContratosNaTela, DetalheDoContrato, GravadoNoContrato, OpcoesDosContratos, PastaMandada, PastaNaTela, PecaDaPasta, RecadoDoContrato, RecadoFoi, RecadoNaTela, Resposta,
  corpoDeGuardar, corpoDeMudar, corpoDoBoleto, corpoDosAjustes,
} from './contratos-da-loja';
import type { CorpoDoEnvio, EnvioNaTela } from './envio-ao-fornecedor';
import { semPartirValor } from './gorjeta';
import type { PinDaPagina } from './mister-link';

/* eslint-disable @typescript-eslint/no-explicit-any */

function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

async function chamar(caminho: string, metodo: 'GET' | 'POST' | 'PUT' = 'GET', corpo?: unknown): Promise<Response> {
  const token = getJwt();
  // O formulário com arquivo escreve o próprio cabeçalho, com a divisa das partes.
  const comArquivo = typeof FormData !== 'undefined' && corpo instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/contratos-da-loja${caminho}`, {
      method: metodo,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        ...(comArquivo ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
      },
      ...(corpo === undefined ? {} : { body: comArquivo ? (corpo as FormData) : JSON.stringify(corpo) }),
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
    const c: any = await res.json().catch(() => ({}));
    const msg = Array.isArray(c?.message) ? c.message.join('; ') : c?.message;
    // A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: cada uma diz o que não deu.
    throw new ApiError({ status: res.status, message: res.status >= 500 && (!c?.code || c.code === 'INTERNAL_ERROR') ? '' : msg || `Erro ${res.status}`, code: c?.code, details: c?.details });
  }
  return res;
}
const ler = async <T>(caminho: string): Promise<T> => (await (await chamar(caminho)).json()) as T;
/** O que só se lê na tela: o "R$" não se separa do número. O texto do recado fica como veio, porque a pessoa o muda e ele volta ao servidor. */
const lerParaMostrar = async <T>(caminho: string): Promise<T> => semPartirValor(await ler<T>(caminho));
const enviar = async <T>(metodo: 'POST' | 'PUT', caminho: string, corpo?: unknown): Promise<T> => (await (await chamar(caminho, metodo, corpo)).json()) as T;
const no = (id: string, acao = '') => `/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;
const recado = (envioId: string, acao: string) => `/recados/${encodeURIComponent(envioId)}/${acao}`;

export interface Anexo { blob: Blob; nome: string }

export const apiContratos = {
  /** Uma vez, quando Vencimentos abre, e depois de cada mudança. Desligada, a resposta diz, e a parte não aparece. */
  listar: () => lerParaMostrar<ContratosNaTela>(''),
  encerrados: () => lerParaMostrar<ContratoNaLista[]>('/encerrados'),
  opcoes: () => ler<OpcoesDosContratos>('/opcoes'),
  pin: () => ler<PinDaPagina>('/pin'),
  /** `preencher` fica como veio: é dele que nasce o formulário, e o que a pessoa escreveu volta ao servidor igual. */
  abrir: async (id: string): Promise<DetalheDoContrato> => {
    const d = await ler<DetalheDoContrato>(no(id));
    return { ...semPartirValor(d), preencher: d.preencher };
  },
  vendasPorAplicativo: (id: string) => ler<{ mes: string; vendas: { nome: string; centavos: number }[] }>(no(id, 'vendas-por-aplicativo')),
  resposta: (id: string, qual: Resposta) => ler<{ texto: string }>(no(id, `resposta?${new URLSearchParams({ qual })}`)),

  guardar: (corpo: ReturnType<typeof corpoDeGuardar>) => enviar<GravadoNoContrato>('POST', '', corpo),
  mudar: (id: string, corpo: ReturnType<typeof corpoDeMudar>) => enviar<GravadoNoContrato>('PUT', no(id), corpo),
  /** O papel do contrato: a foto ou o PDF, que fica guardado em Vencimentos. */
  papel: (id: string, arquivo: File, lojaId?: string) => {
    const f = new FormData();
    if (lojaId) f.append('lojaId', lojaId);
    f.append('arquivo', arquivo, arquivo.name);
    return enviar<GravadoNoContrato>('POST', no(id, 'papel'), f);
  },
  conferir: (id: string, versao: number, dia: string) => enviar<GravadoNoContrato>('POST', no(id, 'conferir'), { versao, dia }),
  data: (id: string, versao: number, c: { qual: 'fim' | 'comeco'; dia: string } | { qual: 'mes_reajuste'; mes: number }) =>
    enviar<GravadoNoContrato>('POST', no(id, 'data'), c.qual === 'mes_reajuste' ? { versao, qual: c.qual, mes: c.mes } : { versao, qual: c.qual, dia: c.dia }),
  lembrete: (id: string, versao: number, dia: string | null) => enviar<GravadoNoContrato>('POST', no(id, 'lembrete'), { versao, dia }),
  certificado: (id: string, versao: number, ate: string) => enviar<GravadoNoContrato>('POST', no(id, 'certificado'), { versao, ate }),
  reajuste: (id: string, corpo: ReturnType<typeof corpoDoBoleto>) => enviar<GravadoNoContrato>('POST', no(id, 'reajuste'), corpo),
  desfazerReajuste: (id: string, reajusteId: string, versao: number) => enviar<GravadoNoContrato>('POST', no(id, `reajuste/${encodeURIComponent(reajusteId)}/desfazer`), { versao }),
  conta: (id: string, versao: number, c: { ondeFica: string; vendeOndeFicaCentavos: number; ondeSai: string; vendeOndeSaiCentavos: number; sobraCentesimos: number; menosComissaoCentesimos: number }) =>
    enviar<GravadoNoContrato>('POST', no(id, 'exclusividade'), {
      versao, ondeFica: c.ondeFica, vendeOndeFicaCentavos: c.vendeOndeFicaCentavos, ondeSai: c.ondeSai, vendeOndeSaiCentavos: c.vendeOndeSaiCentavos, sobraCentesimos: c.sobraCentesimos,
      menosComissaoCentesimos: c.menosComissaoCentesimos,
    }),
  queda: (id: string, c: { id: string; dia: string; das: string; ate: string }) => enviar<GravadoNoContrato>('POST', no(id, 'quedas'), { id: c.id, dia: c.dia, das: c.das, ate: c.ate }),
  tirarQueda: (id: string, quedaId: string) => enviar<GravadoNoContrato>('POST', no(id, `quedas/${encodeURIComponent(quedaId)}/tirar`)),
  encerrar: (id: string, versao: number) => enviar<GravadoNoContrato>('POST', no(id, 'encerrar'), { versao }),
  voltar: (id: string, versao: number) => enviar<GravadoNoContrato>('POST', no(id, 'voltar'), { versao }),

  // Os recados: o texto pronto, e mandar só com "enviar" e o número (CX-13)
  recado: (id: string, qual: RecadoDoContrato) => enviar<RecadoNaTela>('POST', no(id, `recado/${qual}`)),
  recadoDaCompra: (chave: 'compra-1' | 'compra-2') => enviar<RecadoNaTela>('POST', '/recados/compra', { chave }),
  mandarRecado: (corpo: CorpoDoEnvio) => enviar<RecadoFoi>('POST', '/recados/mandar', corpo),
  resolverRecado: (envioId: string, recebeu: boolean) => enviar<RecadoFoi>('POST', recado(envioId, 'resolver'), { recebeu }),
  responderam: (envioId: string, texto: string) => enviar<{ envio: EnvioNaTela }>('POST', recado(envioId, 'resposta'), texto ? { texto } : {}),

  // A pasta do advogado: só o presidente
  pasta: (id: string) => lerParaMostrar<PastaNaTela>(no(id, 'pasta')),
  baixarPasta: async (id: string, itens: readonly PecaDaPasta[]): Promise<Anexo> => {
    const res = await chamar(no(id, 'pasta/arquivo'), 'POST', { itens });
    return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('content-disposition')) ?? 'pasta.zip' };
  },
  mandarPasta: (id: string, c: { itens: readonly PecaDaPasta[]; para: string; visto: string; escrito: string; pin: string; chave: string }) =>
    enviar<PastaMandada>('POST', no(id, 'pasta/mandar'), { itens: c.itens, para: c.para, visto: c.visto, escrito: c.escrito, pin: c.pin, chave: c.chave }),
  lembrarPasta: (id: string, pastaId: string) => enviar<{ feito: string }>('POST', no(id, `pasta/${encodeURIComponent(pastaId)}/lembrar`)),
  pararPasta: (id: string, pastaId: string) => enviar<{ feito: string }>('POST', no(id, `pasta/${encodeURIComponent(pastaId)}/parar`)),

  ajustes: () => ler<AjustesDosContratos>('/ajustes'),
  salvarAjustes: (corpo: ReturnType<typeof corpoDosAjustes>) => enviar<AjustesDosContratos>('PUT', '/ajustes', corpo),
};
