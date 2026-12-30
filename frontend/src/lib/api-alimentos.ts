// A PORTA DAS TELAS DOS AVISOS DO PRATO, DO PRAZO DA ETIQUETA E DO PACOTE DA ENTREGA (fase S2 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`). As chamadas são as de `api.ts`, que valem na nuvem e no servidor da loja. Aqui se confere
// a forma de cada resposta: corpo sem a lista é leitura que falhou, e nunca "nada para conferir". A falha do servidor sem motivo escrito
// também não leva o texto dele à tela: quem chama dá a frase.
import { api, ApiError } from './api';
import { conferirAvisos, conferirLeituraDoRotulo, type AvisosDoCardapio, type CorpoDoPrato, type CorpoDoRotulo, type FotoDoRotulo } from './avisos-ao-cliente';
import { conferirPacote, conferirTeste, type PacoteDaEntrega, type TesteDoPacote } from './pacote-da-entrega';
import { conferirPrazos, type FonteDoPrazo, type MudancaDoPrazo, type PrazosDaEtiqueta } from './prazo-da-etiqueta';

const semOTextoCru = (e: unknown): never => {
  throw e instanceof ApiError && e.status >= 500 && (!e.code || e.code === 'INTERNAL_ERROR') ? new Error('') : e;
};

export const apiAlimentos = {
  /** O que o cardápio avisa de cada prato, com o que falta conferir. */
  avisos: async (): Promise<AvisosDoCardapio> => conferirAvisos(await api.get('/produtos/alergenos').catch(semOTextoCru)),
  /** Um prato só, para o editor do produto. */
  avisosDoPrato: async (id: string): Promise<AvisosDoCardapio> => conferirAvisos(await api.get(`/produtos/${id}/alergenos`).catch(semOTextoCru)),
  /** A foto do rótulo é só lida: nada fica marcado nem guardado por ela. */
  lerRotulo: async (foto: File): Promise<FotoDoRotulo> => conferirLeituraDoRotulo(await api.fotoDoRotulo(foto).catch(semOTextoCru)),
  /** O rótulo de um insumo, conferido por uma pessoa. */
  conferirInsumo: async (itemId: string, corpo: CorpoDoRotulo): Promise<void> => {
    await api.post(`/estoque/itens/${itemId}/rotulo`, { ...corpo }).catch(semOTextoCru);
  },
  /** As marcas do próprio prato: só o que mudou. */
  mudarPrato: async (id: string, corpo: CorpoDoPrato): Promise<void> => {
    await api.patch(`/produtos/${id}`, corpo).catch(semOTextoCru);
  },
  /** O cartão "O pacote da entrega", e o papel de teste. */
  pacote: async (): Promise<PacoteDaEntrega> => conferirPacote(await api.get('/pacote-da-entrega').catch(semOTextoCru)),
  testarPacote: async (lojaId: string): Promise<TesteDoPacote> => conferirTeste(await api.post('/pacote-da-entrega/teste', { lojaId }).catch(semOTextoCru)),
  /** Os prazos das etiquetas ao lado do máximo do estado da loja. */
  prazos: async (): Promise<PrazosDaEtiqueta> => conferirPrazos(await api.get('/etiquetas-validade/prazos').catch(semOTextoCru)),
  /** Uma mudança por vez; a resposta é a lista nova. */
  mudarPrazo: async (fonte: FonteDoPrazo, id: string, corpo: MudancaDoPrazo): Promise<PrazosDaEtiqueta> =>
    conferirPrazos(await api.put(`/etiquetas-validade/prazos/${fonte}/${id}`, corpo).catch(semOTextoCru)),
};
