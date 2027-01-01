// CLIENTE DA API DAS FOTOS (fase OL1; mig 654): a foto da tarefa ao lado da foto certa da casa. Só existe na nuvem, e só com o recurso ligado: sem
// ele, a porta responde que não existe. A foto repetida não passa por aqui: quem a vê é a porta das tarefas, na nuvem e na loja.
import { consulta, enviar, pedir } from './api-cozinha';
import type { AbaDasFotos, AjustesDasFotos, FeitoNasFotos, TarefaComFoto, TipoDaFoto, UmaFoto, ValoresDasFotos } from './padrao-por-foto';

const BASE = '/camera-e-foto/fotos';
const id = encodeURIComponent;
/** "O jeito mudou" copia a foto antes de responder, e a foto nova sobe inteira. */
const PRAZO_DA_FOTO = 45_000;
const mandar = <T>(caminho: string, corpo: unknown, prazo?: number) => enviar<T>('POST', `${BASE}${caminho}`, corpo, prazo ? { prazo } : {});

type DaLoja = { lojaId: string };

export const apiFotos = {
  aba: () => pedir<AbaDasFotos>(BASE),
  uma: (foto: string, lojaId: string) => pedir<UmaFoto>(`${BASE}/${id(foto)}${consulta({ lojaId })}`),
  tarefas: (lojaId: string) => pedir<TarefaComFoto[]>(`${BASE}/tarefas${consulta({ lojaId })}`),

  /** A foto certa nova sobe antes de salvar, que leva só o endereço dela. */
  subirFoto: (arquivo: File) => pedir<{ url: string }>('/midia/upload', { metodo: 'POST', arquivo, prazo: PRAZO_DA_FOTO }),
  guardarCerta: (corpo: DaLoja & { id: string; tarefaId: string; nome: string; tipo: TipoDaFoto; fotoRef: string; pontos: string[]; versao: number }) => mandar<FeitoNasFotos>('/certas', corpo),
  copiarCerta: (certa: string, corpo: DaLoja & { id: string; paraLojaId: string; paraTarefaId: string; versao: number }) => mandar<FeitoNasFotos>(`/certas/${id(certa)}/copiar`, corpo),
  tirarCerta: (certa: string, corpo: DaLoja) => mandar<FeitoNasFotos>(`/certas/${id(certa)}/tirar`, corpo),
  /** `pontos`: a posição, na certa de agora, dos que faltam. */
  mandarCerta: (certa: string, corpo: DaLoja & { id: string; quando: 'agora' | 'turno'; pontos: number[] }) => mandar<FeitoNasFotos>(`/certas/${id(certa)}/mandar`, corpo),

  pedirOutra: (foto: string, corpo: DaLoja) => mandar<FeitoNasFotos>(`/${id(foto)}/outra`, corpo),
  leuErrado: (foto: string, corpo: DaLoja) => mandar<FeitoNasFotos>(`/${id(foto)}/certo`, { ...corpo, porque: 'leu_errado' }),
  mudouOJeito: (foto: string, corpo: DaLoja & { id: string; pontos: string[]; versao: number }) => mandar<FeitoNasFotos>(`/${id(foto)}/certo`, { ...corpo, porque: 'mudou' }, PRAZO_DA_FOTO),

  ajustes: () => pedir<AjustesDasFotos>(`${BASE}/ajustes`),
  mudarAjustes: (corpo: { versao: number } & Partial<ValoresDasFotos>) => mandar<AjustesDasFotos>('/ajustes', corpo),
};
