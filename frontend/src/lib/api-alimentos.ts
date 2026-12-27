// A PORTA DAS TELAS DOS AVISOS DO PRATO, DO PRAZO DA ETIQUETA E DO PACOTE DA ENTREGA (fase S2 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`). As chamadas são as de `api.ts`, que valem na nuvem e no servidor da loja. Aqui se confere
// a forma de cada resposta: corpo sem a lista é leitura que falhou, e nunca "nada para conferir". A falha do servidor sem motivo escrito
// também não leva o texto dele à tela: quem chama dá a frase.
import { api, ApiError } from './api';
import { conferirPrazos, type FonteDoPrazo, type MudancaDoPrazo, type PrazosDaEtiqueta } from './prazo-da-etiqueta';

const semOTextoCru = (e: unknown): never => {
  throw e instanceof ApiError && e.status >= 500 && !e.code ? new Error('') : e;
};

export const apiAlimentos = {
  /** Os prazos das etiquetas ao lado do máximo do estado da loja. */
  prazos: async (): Promise<PrazosDaEtiqueta> => conferirPrazos(await api.get('/etiquetas-validade/prazos').catch(semOTextoCru)),
  /** Uma mudança por vez; a resposta é a lista nova. */
  mudarPrazo: async (fonte: FonteDoPrazo, id: string, corpo: MudancaDoPrazo): Promise<PrazosDaEtiqueta> =>
    conferirPrazos(await api.put(`/etiquetas-validade/prazos/${fonte}/${id}`, corpo).catch(semOTextoCru)),
};
