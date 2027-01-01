// CLIENTE DA API DO CAIXA (fase OL2; mig 654): os turnos que fugiram do comum. Só na nuvem, só com o recurso ligado e só para o presidente: para os
// outros, a porta recusa.
import type { AbaDoCaixa, AjustesDoCaixa, MotivoDito, ResultadoDaConversa, UmCaso, ValoresDoCaixa } from './caixa-conferido';
import { enviar, pedir, PRAZO_DA_FOTO } from './api-cozinha';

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

  ajustes: () => pedir<AjustesDoCaixa>(`${BASE}/ajustes`).then(seus),
  mudarAjustes: (corpo: { versao: number } & Partial<ValoresDoCaixa>) => mandar<AjustesDoCaixa>('/ajustes', corpo).then(seus),
  usarDocumento: (corpo: { versao: number; documentoId: string }) => mandar<AjustesDoCaixa>('/ciencia', corpo),
  publicarAviso: (corpo: { versao: number; id: string; texto: string }) => mandar<AjustesDoCaixa>('/ciencia', corpo),
  guardarImpacto: (arquivo: File) => pedir<AjustesDoCaixa>(`${BASE}/impacto`, { metodo: 'POST', arquivo, campoDoArquivo: 'arquivo', prazo: PRAZO_DA_FOTO }),
};
