// CLIENTE DA API DO LIXO (`backend/src/modules/lixo`, só na nuvem) E DA PERGUNTA DO FIM DO DIA COM A DOAÇÃO (`backend/src/modules/sobra-do-dia`,
// também no computador do Regem na loja). Só se chama depois de `/modulos/meus` dizer `o_lixo` ou `sobra_do_dia`. Os corpos levam só os campos que
// a porta lê (V100, V158), e o `npm run check:o-lixo` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { AjustesDoLixo, AjustesDoLixoLidos, AsDoacoes, DoacaoPedida, ItemDoLixo, LixoNaTela, LotesParaDoar, OQueVence, PratosDoItem, RespostaDaSobra, Sobrou, TelaDaSobra } from './o-lixo';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}
const no = (id: string) => encodeURIComponent(id);
const doItem = (loja: string, item: string) => `?loja=${no(loja)}&item=${no(item)}`;

export const apiLixo = {
  tela: () => pedir<LixoNaTela>(api.get('/lixo')),
  item: (loja: string, item: string) => pedir<ItemDoLixo>(api.get(`/lixo/item${doItem(loja, item)}`)),
  /** À parte: se ela falhar, o resto da tela continua. */
  vencendo: () => pedir<OQueVence>(api.get('/lixo/vencendo')),
  pratos: (loja: string, item: string) => pedir<PratosDoItem>(api.get(`/lixo/pratos${doItem(loja, item)}`)),

  /** `menos`: o que a gaveta propôs. Se a conta mudou, a recusa traz a de agora, e nada é gravado. */
  testar: (loja: string, item: string, menos: number) => pedir<{ id: string; datas: string[]; menos: number; repetida: boolean }>(api.post('/lixo/mudancas', { loja, item, menos })),
  decidir: (id: string, fim: 'ficou' | 'voltou', versao: number) => pedir<{ fim: 'ficou' | 'voltou'; repetida: boolean }>(api.post(`/lixo/mudancas/${no(id)}`, { fim, versao })),
  seiOMotivo: (loja: string, item: string, texto: string) => pedir<{ ate: string }>(api.post('/lixo/motivo', { loja, item, texto })),
  /** `vale` falso: volta atrás. */
  usarPrimeiro: (loja: string, lote: string, naoPreparar: boolean, vale: boolean) => pedir<{ vale: boolean; avisou: boolean; repetida: boolean }>(api.post('/lixo/usar-primeiro', { loja, lote, naoPreparar, vale })),

  ajustes: () => pedir<AjustesDoLixoLidos>(api.get('/lixo/ajustes')),
  /** Só o que mudou. */
  salvarAjustes: (mudou: Partial<AjustesDoLixo>) => pedir<{ valores: AjustesDoLixo }>(api.put('/lixo/ajustes', mudou)),
};

export const apiSobra = {
  tela: () => pedir<TelaDaSobra>(api.get('/sobra-do-dia')),
  /** O segundo toque igual encontra o primeiro: nada baixa duas vezes. */
  responder: ({ loja, dia, item, fim, quanto, foto }: Sobrou) => pedir<RespostaDaSobra & { repetida: boolean }>(api.post('/sobra-do-dia', { loja, dia, item, fim, quanto, foto })),
  nada: (loja: string, dia: string) => pedir<{ feito: true }>(api.post('/sobra-do-dia/nada', { loja, dia })),

  doacoes: () => pedir<AsDoacoes>(api.get('/doacoes')),
  lotes: (loja: string, item: string) => pedir<LotesParaDoar>(api.get(`/doacoes/lotes${doItem(loja, item)}`)),
  doar: ({ chave, loja, item, lote, quanto, quemLevou, naValidade, naTemperatura }: DoacaoPedida) =>
    pedir<{ id: string; repetida: boolean }>(api.post('/doacoes', { chave, loja, item, lote, quanto, quemLevou, naValidade, naTemperatura })),
};
