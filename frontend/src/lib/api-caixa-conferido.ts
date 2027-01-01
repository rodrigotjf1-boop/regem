// CLIENTE DA API DO CAIXA (fases OL2 e OL3; migs 654 e 667): os turnos que fugiram do comum e o recorte do balcão. Só na nuvem, só com o recurso ligado
// e só para o presidente: para os outros, a porta recusa. As câmeras, sem imagem, também para o gerente da loja.
import type { AbaDoCaixa, AjustesDoCaixa, MotivoDito, ResultadoDaConversa, UmCaso, ValoresDoCaixa } from './caixa-conferido';
import { baixar, consulta, enviar, pedir, PRAZO_DA_FOTO } from './api-cozinha';
import type { CamerasDoFarol, RecorteNaTela } from './recorte-do-caixa';

const BASE = '/camera-e-foto/caixa';
const id = encodeURIComponent;
const mandar = <T>(caminho: string, corpo: unknown) => enviar<T>('POST', `${BASE}${caminho}`, corpo);
/** Só o presidente chega a estes ajustes: quem os lê também muda. */
const seus = (a: AjustesDoCaixa) => ({ ...a, podeMudar: true });

type Anotacao = { id: string; versao: number; texto?: string };

export const apiCaixa = {
  aba: () => pedir<AbaDoCaixa>(BASE),
  um: (caso: string) => pedir<UmCaso>(`${BASE}/casos/${id(caso)}`),
  explicar: (caso: string, corpo: Anotacao & { linhas: string[]; motivo: MotivoDito }) => mandar<UmCaso>(`/casos/${id(caso)}/explicar`, corpo),
  conversar: (caso: string, corpo: Anotacao & { resultado: ResultadoDaConversa }) => mandar<UmCaso>(`/casos/${id(caso)}/conversa`, corpo),

  /** Dois toques são o mesmo pedido: o caso e a linha vão no endereço. */
  pedirRecorte: (caso: string, linha: string) => mandar<RecorteNaTela>(`/casos/${id(caso)}/recortes/${id(linha)}`, {}),
  verRecorte: (caso: string, linha: string) => pedir<RecorteNaTela>(`${BASE}/casos/${id(caso)}/recortes/${id(linha)}`),
  /** A imagem só sai com a sessão do presidente: não existe endereço que a abra sozinho. */
  imagemDoRecorte: (caso: string, linha: string) => baixar(`${BASE}/casos/${id(caso)}/recortes/${id(linha)}/imagem`, 'recorte').then((r) => r.blob),

  ajustes: () => pedir<AjustesDoCaixa>(`${BASE}/ajustes`).then(seus),
  mudarAjustes: (corpo: { versao: number } & Partial<ValoresDoCaixa>) => mandar<AjustesDoCaixa>('/ajustes', corpo).then(seus),
  usarDocumento: (corpo: { versao: number; documentoId: string }) => mandar<AjustesDoCaixa>('/ciencia', corpo),
  publicarAviso: (corpo: { versao: number; id: string; texto: string }) => mandar<AjustesDoCaixa>('/ciencia', corpo),
  guardarImpacto: (arquivo: File) => pedir<AjustesDoCaixa>(`${BASE}/impacto`, { metodo: 'POST', arquivo, campoDoArquivo: 'arquivo', prazo: PRAZO_DA_FOTO }),
};
export const apiCamerasDoFarol = {
  /** Como estão as câmeras de uma loja, pelo que o Farol viu. */
  ver: (lojaId: string) => pedir<CamerasDoFarol>(`/camera-e-foto/cameras${consulta({ lojaId })}`),
};
