// CLIENTE DA API DO PAPEL DE FISCAL (fases QF1 e QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-1 a QF-14; mig 633). Fica fora do `api.ts` (arquivo de
// todos) e repete o essencial do `req` dele, como o dos pedidos de dados: o cookie da nuvem ou o Bearer, a loja em uso no `X-Unidade-Id`, a sessão expirada (401) que
// volta ao "Entrar" e o erro com o `code` do servidor. Só na nuvem: no servidor da loja a rota não existe.
//
// Os corpos levam só os campos que a porta lê (V100, V158 — `backend/src/modules/fiscalizacao/dto/`). No formulário com arquivo todo campo vai como texto.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase, clearToken, getJwt, getUnidadeAtual } from './api';
import { nomeNoCabecalho } from './api-prazos-pessoas';
import { LETRAS } from './fiscalizacao';
import type {
  AjustesDaFiscalizacao, CasoAberto, ComoDecidiu, ComoEntregou, ComoVemOPrazo, CorpoDoCaso, corpoDosAjustes, FiltroDaSituacao, Guardado, ListaDosPapeis, Mandado, Orgao, Responde,
} from './fiscalizacao';
import type { CampoDoCliente, CopiaDoEnvio, Gaveta, GavetaDaPasta, Liberou, MudancaNaPasta, PastaNaTela, PreparoDaPasta, Saiu } from './pasta-do-fiscal';
import type { MostrarNaTela, VisitasNaTela } from './visita-do-fiscal';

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
    res = await fetch(`${apiBase()}/fiscalizacao${caminho}`, {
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
const enviar = async <T>(metodo: 'POST' | 'PUT', caminho: string, corpo?: unknown): Promise<T> => (await (await chamar(caminho, metodo, corpo)).json()) as T;
const no = (onde: 'casos' | 'pontos' | 'visitas', id: string, acao = '') => `/${onde}/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;

/** O formulário: o campo que não veio não vai. */
function formulario(campos: Readonly<Record<string, string | number | boolean | undefined>>, arquivos: readonly { campo: string; arquivo: File }[]): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) if (v !== undefined) f.append(k, String(v));
  for (const a of arquivos) f.append(a.campo, a.arquivo, a.arquivo.name);
  return f;
}
const comFoto = (foto: File | null) => (foto ? [{ campo: 'arquivo', arquivo: foto }] : []);

export interface Anexo { blob: Blob; nome: string }
/** O final do nome de cada tipo de arquivo, para o navegador que não mostra o cabeçalho do nome à página. */
const FINAL: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/zip': 'zip',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};
async function anexo(caminho: string, nome: string): Promise<Anexo> {
  const res = await chamar(caminho);
  const blob = await res.blob();
  return { blob, nome: nomeNoCabecalho(res.headers.get('content-disposition')) ?? `${nome}.${FINAL[blob.type.split(';')[0]] ?? 'pdf'}` };
}

export interface FiltroDosPapeis { situacao: FiltroDaSituacao; busca: string; lojaId: string }
export interface OPapelQueChegou { recebidoDia: string; recebidoHora?: string; lojaId?: string; visitaId?: string; orgao?: Orgao; orgaoNome?: string }
interface PrazoNovo { prazoComo?: ComoVemOPrazo; prazoQuantos?: number; prazoAte?: string }

export const apiFiscal = {
  /** Uma vez, quando a tela de Vencimentos abre. Desligada, ou para quem não é da loja, o servidor recusa. */
  disponivel: () => ler<{ ligada: true; papel: 'presidente' | 'gerente' }>('/disponivel'),

  listar: (f: Partial<FiltroDosPapeis> = {}): Promise<ListaDosPapeis> => {
    const q = new URLSearchParams();
    if (f.situacao && f.situacao !== 'todos') q.set('situacao', f.situacao);
    if (f.busca) q.set('busca', f.busca.slice(0, LETRAS.busca));
    if (f.lojaId) q.set('lojaId', f.lojaId);
    const consulta = q.toString();
    return ler(`/papeis${consulta ? `?${consulta}` : ''}`);
  },
  mandar: (c: OPapelQueChegou, paginas: readonly File[]) =>
    enviar<Mandado>('POST', '/papeis', formulario({ recebidoDia: c.recebidoDia, recebidoHora: c.recebidoHora, lojaId: c.lojaId, visitaId: c.visitaId, orgao: c.orgao, orgaoNome: c.orgaoNome }, paginas.map((arquivo) => ({ campo: 'fotos', arquivo })))),
  abrir: (id: string) => ler<CasoAberto>(no('casos', id)),
  arquivo: (id: string) => anexo(no('casos', id, 'arquivo'), 'papel-do-fiscal'),
  conferir: (id: string, corpo: CorpoDoCaso) => enviar<Guardado>('POST', no('casos', id, 'conferir'), corpo),
  corrigir: (id: string, corpo: CorpoDoCaso) => enviar<Guardado>('PUT', no('casos', id), corpo),
  descartar: (id: string, versao: number) => enviar<{ ok: true }>('POST', no('casos', id, 'descartar'), { versao }),

  protocolo: (id: string, c: { versao: number; como: ComoEntregou; numero?: string; semNumero?: true; dia: string; quem?: Responde }, foto: File | null) =>
    enviar<Guardado>('POST', no('casos', id, 'protocolo'), formulario({ versao: c.versao, como: c.como, numero: c.numero, semNumero: c.semNumero, dia: c.dia, quem: c.quem }, comFoto(foto))),
  decisao: (id: string, c: { versao: number; como: ComoDecidiu; dia: string; valor?: number } & PrazoNovo, foto: File | null) =>
    enviar<Guardado>(
      'POST', no('casos', id, 'decisao'),
      formulario({ versao: c.versao, como: c.como, dia: c.dia, valor: c.valor, prazoComo: c.prazoComo, prazoQuantos: c.prazoQuantos, prazoAte: c.prazoAte }, comFoto(foto)),
    ),
  desfazer: (id: string, versao: number) => enviar<Guardado>('POST', no('casos', id, 'desfazer'), { versao }),

  porNaLista: (id: string, c: { chave: string; texto: string; ate?: string }) => enviar<{ ok: true; novos: number }>('POST', no('casos', id, 'pontos'), { chave: c.chave, texto: c.texto, ...(c.ate ? { ate: c.ate } : {}) }),
  feito: (id: string, dia: string, foto: File | null) => enviar<{ ok: true }>('POST', no('pontos', id, 'feito'), formulario({ dia }, comFoto(foto))),
  desfazerFeito: (id: string) => enviar<{ ok: true }>('POST', no('pontos', id, 'desfazer')),
  tirarDaLista: (id: string) => enviar<{ ok: true }>('POST', no('pontos', id, 'tirar')),
  foto: (id: string) => anexo(`/fotos/${encodeURIComponent(id)}`, 'foto'),

  // A pasta de um papel: só o presidente, e ela só sai por `mandarPasta`
  pasta: (id: string) => ler<PastaNaTela>(no('casos', id, 'pasta')),
  mudarPasta: (id: string, versao: number, mudanca: MudancaNaPasta) => enviar<Guardado>('PUT', no('casos', id, 'pasta'), { versao, ...mudanca }),
  baixarPasta: (id: string) => anexo(no('casos', id, 'pasta/arquivo'), 'pasta'),
  gavetaDaPasta: (id: string, qual: Gaveta) => ler<GavetaDaPasta>(no('casos', id, `pasta/papeis/${qual}`)),
  papelDaPasta: (id: string, chave: string, peca?: string) =>
    anexo(no('casos', id, `pasta/papeis/${encodeURIComponent(chave)}/arquivo${peca ? `?${new URLSearchParams({ peca })}` : ''}`), 'papel'),
  oQueSaiu: (id: string, envio: string) => ler<CopiaDoEnvio>(no('casos', id, `pasta/envios/${encodeURIComponent(envio)}`)),
  baixarACopia: (id: string, envio: string) => anexo(no('casos', id, `pasta/envios/${encodeURIComponent(envio)}/arquivo`), 'pasta'),
  /** O número do "enviar" e a frase secreta de quem vai digitar o PIN. */
  prepararPasta: (id: string, para: 'pasta' | 'cliente') => enviar<PreparoDaPasta>('POST', no('casos', id, 'pasta/preparo'), { para }),
  mandarPasta: (id: string, c: { versao: number; visto: string; pessoas: string[]; escrito: string; pin: string; chave: string; tudo?: true }) =>
    enviar<Saiu>('POST', no('casos', id, 'pasta/saida'), { versao: c.versao, visto: c.visto, pessoas: c.pessoas, escrito: c.escrito, pin: c.pin, chave: c.chave, ...(c.tudo ? { tudo: true } : {}) }),
  liberarCliente: (id: string, c: { versao: number; campos: CampoDoCliente[]; de: string; ate: string; pedidos: string[]; motivo: string; pin: string; chave: string }) =>
    enviar<Liberou>('POST', no('casos', id, 'pasta/cliente'), {
      versao: c.versao, campos: c.campos, de: c.de, ate: c.ate, ...(c.pedidos.length ? { pedidos: c.pedidos } : {}), motivo: c.motivo, pin: c.pin, chave: c.chave,
    }),

  // "O fiscal está aqui"
  visitas: () => ler<VisitasNaTela>('/visitas'),
  mostrar: (orgao: Orgao, lojaId: string | null) => ler<MostrarNaTela>(`/mostrar?${new URLSearchParams({ orgao, ...(lojaId ? { lojaId } : {}) })}`),
  comecar: (c: { chave: string; orgao: Orgao; lojaId?: string }) => enviar<Guardado & { jaEstava: boolean }>('POST', '/visitas', { chave: c.chave, orgao: c.orgao, lojaId: c.lojaId }),
  corrigirQuemVeio: (id: string, versao: number, orgao: Orgao) => enviar<Guardado>('PUT', no('visitas', id), { versao, orgao }),
  quemEOFiscal: (id: string, c: { versao: number; nome?: string | null; matricula?: string | null }) =>
    enviar<Guardado>('POST', no('visitas', id, 'fiscal'), { versao: c.versao, nome: c.nome, matricula: c.matricula }),
  perguntou: (id: string, c: { chave: string; texto: string }) => enviar<{ ok: true }>('POST', no('visitas', id, 'perguntas'), { chave: c.chave, texto: c.texto }),
  fotoDaVisita: (id: string, foto: File) => enviar<{ ok: true }>('POST', no('visitas', id, 'fotos'), formulario({}, comFoto(foto))),
  saiu: (id: string, versao: number, saiu: boolean) => enviar<Guardado>('POST', no('visitas', id, 'saiu'), { versao, saiu }),
  soOrientou: (id: string, c: { versao: number; texto?: string; ate?: string }) => enviar<Guardado>('POST', no('visitas', id, 'orientou'), { versao: c.versao, texto: c.texto, ate: c.ate }),
  foiEngano: (id: string, versao: number) => enviar<Guardado>('POST', no('visitas', id, 'engano'), { versao }),

  ajustes: () => ler<AjustesDaFiscalizacao>('/ajustes'),
  salvarAjustes: (corpo: ReturnType<typeof corpoDosAjustes>) => enviar<AjustesDaFiscalizacao>('PUT', '/ajustes', corpo),
};
