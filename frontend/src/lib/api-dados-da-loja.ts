// CLIENTE DA API DE DADOS E CÂMERAS (protótipo `mockups/regem-dados-da-loja.html`, CD-1 a CD-14; mig 624 e 634). Fica fora do `api.ts` (arquivo de
// todos) e repete o essencial do `req` dele, como o das contas a pagar: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão
// expirada (401) que volta ao "Entrar" e o erro com o `code` do servidor. Só na nuvem: no servidor da loja a rota não existe.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/dados-da-loja/dto/`). O PIN e o código vão uma vez, no corpo, e não
// ficam guardados aqui.
import { nomeDoAnexo } from './anexo-do-servidor';
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import type { CamerasGuardadas, CamerasNaTela, corpoDasCameras, corpoDoAcerto } from './cameras-da-loja';
import type { CasoNaTela, ContatoDoAdvogado, corpoDaCorrecao, corpoDoAviso, corpoDoCaso, corpoDoPasso, ListaDeCasos, Mandado, OpcoesDoCaso, PassoDaLoja, respostasQueMudaram } from './casos-da-loja';
import type {
  AjustesDosDados, Apagado, CashbackAvisado, CodigoMandado, CopiaEntregue, corpoDoPedido, corpoDosAjustes, Fecho, FiltroDaSituacao, FolhaDaLoja, Guardado, ListaDosPedidos, PedidoAberto,
  PedidoNoAtendimento, PessoaDaEquipe,
} from './dados-da-loja';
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
    res = await fetch(`${apiBase()}/dados-da-loja${caminho}`, {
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
const enviar = async <T>(metodo: 'POST' | 'PUT', caminho: string, corpo: unknown): Promise<T> => (await (await chamar(caminho, metodo, corpo)).json()) as T;
const doPedido = <T>(id: string, acao: string, corpo: unknown): Promise<T> => enviar<T>('POST', `/pedidos/${encodeURIComponent(id)}/${acao}`, corpo);
const doCaso = <T = Guardado>(id: string, acao: string, corpo: unknown): Promise<T> => enviar<T>('POST', `/casos/${encodeURIComponent(id)}/${acao}`, corpo);

export interface Papel { blob: Blob; nome: string }
/** O final do nome de cada tipo de arquivo, para o navegador que não mostra o cabeçalho do nome à página. */
const FINAL: Readonly<Record<string, string>> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
async function papel(caminho: string, nome: string): Promise<Papel> {
  const res = await chamar(caminho);
  const blob = await res.blob();
  return { blob, nome: nomeDoAnexo(res.headers.get('content-disposition')) ?? `${nome}.${FINAL[blob.type.split(';')[0]] ?? 'pdf'}` };
}
const papelDoPedido = (id: string, qual: 'copia' | 'prova' | 'pedido-assinado', nome: string): Promise<Papel> => papel(`/pedidos/${encodeURIComponent(id)}/${qual}`, nome);
/** Os campos num formulário, com o arquivo no campo que a porta espera. */
function comArquivo(campos: Record<string, string>, arquivo: File | null): FormData {
  const f = new FormData();
  for (const [campo, valor] of Object.entries(campos)) f.append(campo, valor);
  if (arquivo) f.append('arquivo', arquivo, arquivo.name);
  return f;
}

export interface FiltroDosPedidos { situacao: FiltroDaSituacao; busca: string; unidadeId: string; pagina: number }

export const apiDados = {
  listar: (f: Partial<FiltroDosPedidos> = {}): Promise<ListaDosPedidos> => {
    const q = new URLSearchParams();
    if (f.situacao && f.situacao !== 'todos') q.set('situacao', f.situacao);
    if (f.busca) q.set('busca', f.busca);
    if (f.unidadeId) q.set('unidadeId', f.unidadeId);
    if (f.pagina && f.pagina > 1) q.set('pagina', String(f.pagina));
    const consulta = q.toString();
    return ler(`/pedidos${consulta ? `?${consulta}` : ''}`);
  },
  abrir: (id: string) => ler<PedidoAberto>(`/pedidos/${encodeURIComponent(id)}`),
  abrirSaida: (id: string) => ler<PedidoAberto>(`/saidas/${encodeURIComponent(id)}`),
  noAtendimento: () => ler<{ itens: PedidoNoAtendimento[] }>('/no-atendimento'),
  equipe: (busca: string) => ler<{ itens: PessoaDaEquipe[] }>(`/equipe${busca ? `?${new URLSearchParams({ busca }).toString()}` : ''}`),
  pin: () => ler<PinDaPagina>('/pin'),

  criar: (corpo: ReturnType<typeof corpoDoPedido>) => enviar<Guardado & { achou?: boolean }>('POST', '/pedidos', corpo),
  cadastro: (id: string, c: { versao: number; telefone?: string; colaboradorId?: string }) =>
    doPedido<Guardado>(id, 'cadastro', { versao: c.versao, ...(c.colaboradorId ? { colaboradorId: c.colaboradorId } : { telefone: c.telefone }) }),
  codigo: (id: string, versao: number) => doPedido<CodigoMandado>(id, 'codigo', { versao }),
  conferirCodigo: (id: string, codigo: string) => doPedido<Guardado>(id, 'conferir-codigo', { codigo }),
  documento: (id: string, c: { versao: number; ehEla: boolean; dia: string }) => doPedido<Guardado>(id, 'documento', { versao: c.versao, ehEla: c.ehEla, dia: c.dia }),
  separei: (id: string, c: { versao: number; onde: string; dia: string }) => doPedido<Guardado>(id, 'separei', { versao: c.versao, onde: c.onde, dia: c.dia }),
  lembrar: (id: string, versao: number) => doPedido<Guardado>(id, 'lembrar', { versao }),
  fechar: (id: string, c: { versao: number; como: Fecho; nome?: string }) => doPedido<Guardado>(id, 'fechar', { versao: c.versao, como: c.como, ...(c.nome ? { nome: c.nome } : {}) }),
  cashback: (id: string, c: { versao: number; texto: string; escrito: string }) => doPedido<CashbackAvisado>(id, 'cashback', { versao: c.versao, texto: c.texto, escrito: c.escrito }),
  apagar: (id: string, c: { versao: number; visto: Record<string, number>; escrito: string; pin: string }) =>
    doPedido<Apagado>(id, 'apagar', { versao: c.versao, visto: c.visto, escrito: c.escrito, pin: c.pin }),
  copia: (id: string, c: { versao: number; como: 'impressa' | 'link'; escrito: string; pin: string }) =>
    doPedido<CopiaEntregue>(id, 'copia', { versao: c.versao, como: c.como, escrito: c.escrito, pin: c.pin }),
  entregarGravacao: (id: string, c: { versao: number; a: 'policia' | 'justica'; papel: string; recebeu: string; dia: string; pin: string }, foto: File | null) =>
    doPedido<Guardado>(id, 'entregar-gravacao', comArquivo({ versao: String(c.versao), a: c.a, papel: c.papel, recebeu: c.recebeu, dia: c.dia, pin: c.pin }, foto)),

  baixarCopia: (id: string, numero: number) => papelDoPedido(id, 'copia', `copia-dos-dados-pedido-${numero}`),
  baixarProva: (id: string, numero: number) => papelDoPedido(id, 'prova', `prova-pedido-${numero}`),
  baixarPedidoAssinado: (id: string, numero: number) => papelDoPedido(id, 'pedido-assinado', `pedido-assinado-${numero}`),

  // As câmeras de cada loja: só o que a loja combinou. A foto é a da câmera no teto ou a da placa na parede.
  cameras: (lojaId: string | null) => ler<CamerasNaTela>(`/cameras${lojaId ? `?${new URLSearchParams({ lojaId }).toString()}` : ''}`),
  mudarCameras: (corpo: ReturnType<typeof corpoDasCameras>) => enviar<CamerasGuardadas>('PUT', '/cameras', corpo),
  acertarCamera: (campos: ReturnType<typeof corpoDoAcerto>, foto: File | null) => enviar<CamerasGuardadas>('POST', '/cameras/acerto', comArquivo(campos, foto)),
  conferiCameras: (lojaId: string, versao: number) => enviar<CamerasGuardadas>('POST', '/cameras/conferi', { lojaId, versao }),
  fotoDaCamera: (id: string) => papel(`/cameras/fotos/${encodeURIComponent(id)}`, 'foto'),
  baixarPlaca: () => papel('/placa', 'placa-das-cameras-30x30cm'),

  // O que a loja guarda: a folha, conferida uma vez por ano.
  folha: () => ler<FolhaDaLoja>('/folha'),
  conferiFolha: (visto: string) => enviar<{ dia: string; deNovo: string }>('POST', '/folha/conferi', { visto }),
  baixarFolha: () => papel('/folha/pdf', 'o-que-a-loja-guarda'),

  // Se vazar: o caso e os passos, do presidente e do gerente; a decisão, só do presidente.
  casos: () => ler<ListaDeCasos>('/casos'),
  opcoesDoCaso: (lojaId: string) => ler<OpcoesDoCaso>(`/casos/opcoes?${new URLSearchParams({ lojaId }).toString()}`),
  abrirCaso: (corpo: ReturnType<typeof corpoDoCaso>) => enviar<Guardado>('POST', '/casos', corpo),
  caso: (id: string) => ler<CasoNaTela>(`/casos/${encodeURIComponent(id)}`),
  passoFeito: (id: string, campos: ReturnType<typeof corpoDoPasso>, foto: File | null) => doCaso(id, 'passo', comArquivo(campos, foto)),
  desmarcarPasso: (id: string, versao: number, passo: PassoDaLoja) => doCaso(id, 'desmarcar', { versao, passo }),
  /** `voce`: quem tocou era quem usava o aparelho, e sai daqui também. */
  tirarDosAparelhos: (id: string, versao: number) => doCaso<Guardado & { voce?: boolean }>(id, 'sessoes', { versao }),
  desligarAparelho: (id: string, versao: number, nome?: string) => doCaso(id, 'aparelho', { versao, ...(nome ? { nome } : {}) }),
  conferirOPin: (id: string, versao: number) => doCaso(id, 'pins', { versao }),
  fotosDoAparelho: (id: string, versao: number, tem: boolean) => doCaso(id, 'fotos', { versao, tem }),

  responderPerguntas: (id: string, versao: number, respostas: ReturnType<typeof respostasQueMudaram>) => doCaso(id, 'respostas', { versao, respostas }),
  corrigirCaso: (id: string, corpo: ReturnType<typeof corpoDaCorrecao>) => doCaso(id, 'corrigir', corpo),
  avisarADms: (id: string, versao: number) => doCaso<Mandado>(id, 'dms', { versao }),
  mandarPorEmail: (id: string, c: { versao: number; texto: string; escrito: string; pin: string }) =>
    doCaso<Mandado>(id, 'advogado', { versao: c.versao, porOnde: 'email', texto: c.texto, escrito: c.escrito, pin: c.pin }),
  /** Só abre a conversa de quem tocou, com o texto escrito: quem manda é a pessoa. */
  abrirNoWhatsapp: (id: string, versao: number, texto: string) => doCaso<Mandado>(id, 'advogado', { versao, porOnde: 'whatsapp', texto }),
  jaAvisei: (id: string, campos: ReturnType<typeof corpoDoAviso>, prova: File | null) => doCaso(id, 'avisei', comArquivo(campos, prova)),
  naoAvisar: (id: string, c: { versao: number; motivo: string; quemAjudou?: string; pin: string }) =>
    doCaso(id, 'nao-avisar', { versao: c.versao, motivo: c.motivo, ...(c.quemAjudou ? { quemAjudou: c.quemAjudou } : {}), pin: c.pin }),
  jaDeclarei: (id: string, versao: number, dia: string, comprovante: File | null) => doCaso(id, 'declarei', comArquivo({ versao: String(versao), dia }, comprovante)),
  jaCompletei: (id: string, versao: number, dia: string) => doCaso(id, 'completei', { versao, dia }),
  baixarRegistro: (id: string, numero: number) => papel(`/casos/${encodeURIComponent(id)}/registro`, `registro-caso-${numero}`),
  baixarAnexoDoCaso: (id: string, anexoId: string, nome: string) => papel(`/casos/${encodeURIComponent(id)}/anexos/${encodeURIComponent(anexoId)}`, nome),

  // Quem ajuda a decidir: o mesmo contato usado em Vencimentos.
  advogado: () => ler<ContatoDoAdvogado>('/advogado'),
  salvarAdvogado: (c: ContatoDoAdvogado & { pin: string }) => enviar<ContatoDoAdvogado>('PUT', '/advogado', { escritorio: c.escritorio, whatsapp: c.whatsapp, email: c.email, visto: c.visto, pin: c.pin }),

  ajustes: () => ler<AjustesDosDados>('/ajustes'),
  salvarAjustes: (corpo: ReturnType<typeof corpoDosAjustes>) => enviar<AjustesDosDados>('PUT', '/ajustes', corpo),
};
