// CLIENTE DA API DE "ARRUMAR NOS APLICATIVOS" (`backend/src/modules/lojas-nos-aplicativos`). Só nuvem e desligado de fábrica: a tela pergunta
// `disponivel` antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê, e o `npm run check:lojas-nos-aplicativos` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { AjustesDosAplicativos, AjustesLidos, Aplicativo, CorpoDaFoto, CorpoDaPausa, CorpoDoAcerto, Prazo, QuandoNaoAbre, Quadro, Resposta } from './lojas-nos-aplicativos';
import type { PinDaPagina } from './mister-link';

const BASE = '/lojas-nos-aplicativos';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T = Resposta>(caminho: string, corpo: Record<string, unknown> = {}) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));

// A resposta boa vale até recarregar a página, e quem pergunta junto espera a mesma leitura. A falha não fica guardada: a próxima
// abertura pergunta de novo.
let guardada: boolean | null = null;
let emCurso: Promise<boolean> | null = null;
/** A chave está ligada? Sem resposta é como desligada: a Gestão do catálogo e o Mister seguem como sempre foram. */
export function lerAplicativosDisponivel(): Promise<boolean> {
  if (guardada !== null) return Promise.resolve(guardada);
  emCurso ??= ler<{ ligado?: boolean } | null>('/disponivel')
    .then((r) => (guardada = r?.ligado === true))
    .catch(() => false)
    .finally(() => {
      emCurso = null;
    });
  return emCurso;
}

export const apiAplicativos = {
  /** O que já foi lido: não chama os aplicativos. */
  quadro: () => ler<Quadro>(''),
  /** "Olhar agora": a única que lê os aplicativos na hora. */
  reler: () => mandar<Quadro>('/reler'),

  arrumar: (ids: readonly string[]) => mandar('/arrumar', { ids: [...ids] }),
  /** Só olha se o aplicativo respondeu, e nunca pede de novo. */
  acompanhar: (ids: readonly string[]) => mandar('/acompanhar', { ids: [...ids] }),
  acertar: ({ id, de, para, pin }: CorpoDoAcerto) => mandar('/acertar', { id, de, para, pin }),
  foto: ({ ids, temFoto, imagemRef, quadrada, pin }: CorpoDaFoto) => mandar('/foto', { ids: [...ids], temFoto, ...(imagemRef ? { imagemRef } : {}), ...(quadrada ? { quadrada } : {}), pin }),

  deProposito: (ids: readonly string[], prazo: Prazo) => mandar('/de-proposito', { ids: [...ids], prazo }),
  /** Do gerente: o preço, a foto e o horário são do presidente, e ele recebe o pedido pelo Mister. */
  pedir: (ids: readonly string[]) => mandar('/pedir', { ids: [...ids] }),
  voltarAAvisar: (ids: readonly string[]) => mandar('/voltar-a-avisar', { ids: [...ids] }),
  /** O PIN só vai em "nunca neste dia", que muda o horário da loja. */
  hojeNaoAbre: (id: string, quando: QuandoNaoAbre, pin?: string) => mandar('/hoje-nao-abre', { id, quando, ...(pin ? { pin } : {}) }),
  jaMudei: (id: string, em: string) => mandar('/ja-mudei', { id, em }),

  pausarLoja: ({ aplicativos, motivo, motivoTexto, tempo, pin }: CorpoDaPausa) => mandar('/pausar-loja', { aplicativos: [...aplicativos], motivo, ...(motivoTexto ? { motivoTexto } : {}), tempo, pin }),
  reabrirLoja: (aplicativo: Aplicativo) => mandar('/reabrir-loja', { aplicativo }),

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela. */
  pin: () => ler<PinDaPagina>('/pin'),
  ajustes: () => ler<AjustesLidos>('/ajustes'),
  /** Só o que mudou. */
  salvarAjustes: (mudou: Partial<AjustesDosAplicativos>) => pedir<AjustesLidos>(api.put(`${BASE}/ajustes`, mudou)),
};
