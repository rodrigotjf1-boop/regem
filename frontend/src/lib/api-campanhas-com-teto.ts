// CLIENTE DA API DAS CAMPANHAS COM TETO (`backend/src/modules/campanhas-com-teto`; mig 650). Só nuvem e desligada de fábrica: a tela só chama isto
// depois de `/modulos/meus` dizer `campanhas_com_teto`. Os corpos levam só os campos que a porta lê (V100, V158), e o `npm run
// check:campanhas-com-teto` compara. Nenhuma chamada daqui fala com a Meta nem com o Google sobre anúncio: o que se mostra dele é o que o Liame
// já mandou.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { AchadoDaLei, CaminhoDaMensagem, CampanhaAberta, MotivoDoNao, TelaDasPropostas, TelaDosResultados } from './campanhas-com-teto';
import type { PinDaPagina } from './mister-link';

const BASE = '/campanhas-com-teto';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    // A falha de dentro não tem frase para a pessoa: sem texto, cada tela diz o que não deu.
    throw semFraseInterna(e);
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T>(caminho: string, corpo: Record<string, unknown> = {}) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));
const no = (id: string) => encodeURIComponent(id);

export type OQueALeiDiz = { segura: AchadoDaLei | null; avisos: AchadoDaLei[] };
export type TextoGuardado = { id: string; versao: number; saiEm: number; soMaiores: boolean };

export const apiCampanhasComTeto = {
  tela: () => ler<TelaDasPropostas>(''),
  uma: (id: string) => ler<CampanhaAberta>(`/${no(id)}`),
  resultados: () => ler<TelaDosResultados>('/resultados'),
  /** Que PIN esta pessoa digita aqui, com a frase secreta dela. */
  pin: () => ler<PinDaPagina>('/aprovacao'),

  /** `centavos` nulo: sem teto. */
  mudarOTeto: ({ versao, centavos, pin }: { versao: number; centavos: number | null; pin: string }) => mandar<{ teto: number | null; versao: number }>('/teto', { versao, centavos, pin }),
  /** Só o que mudou. */
  salvarAjustes: (versao: number, mudou: { porSemana?: number; pctSemReceber?: number }) => mandar<{ versao: number; porSemana: number; pctSemReceber: number }>('/ajustes', { versao, ...mudou }),
  /** Pede à Meta que aprove a mensagem; já pedida, pergunta se ela respondeu. */
  pedirOModelo: () => mandar<{ whatsapp: CaminhoDaMensagem }>('/modelo'),
  /** Procura a proposta da semana agora, e devolve a tela. */
  montar: () => mandar<TelaDasPropostas>('/montar'),

  /** O texto passa na regra da lei? Nada é gravado. */
  conferir: (texto: string) => mandar<OQueALeiDiz>('/conferir', { texto }),
  /** `pedido`: o id do toque. Repetido, devolve a mesma campanha. */
  pedirNova: ({ pedido, texto, lojaId }: { pedido: string; texto: string; lojaId?: string }) => mandar<{ id: string; numero: number }>('/pedir', { pedido, texto, ...(lojaId ? { lojaId } : {}) }),

  /** `quantos`: quantas pessoas a tela mostrou. Ninguém além delas recebe. */
  mandar: (id: string, { pedido, versao, quantos, frase, pin }: { pedido: string; versao: number; quantos: number; frase: string; pin: string }) =>
    mandar<{ marcada: true; id: string; quantos: number; saiEm: number; versao: number }>(`/${no(id)}/mandar`, { pedido, versao, quantos, frase, pin }),
  desistir: (id: string, versao: number) => mandar<{ desmarcada: true }>(`/${no(id)}/desistir`, { versao }),
  mudarOTexto: (id: string, versao: number, texto: string) => mandar<TextoGuardado>(`/${no(id)}/texto`, { versao, texto }),
  /** O mesmo texto com o preço do cardápio de agora. `para`: o preço que a tela mostrou, em centavos. */
  usarOPreco: (id: string, versao: number, para: number) => mandar<TextoGuardado>(`/${no(id)}/preco`, { versao, para }),
  agoraNao: (id: string, versao: number, motivo: MotivoDoNao) => mandar<{ guardado: true; volta: string }>(`/${no(id)}/agora-nao`, { versao, motivo }),
  /** O texto que a regra propôs entra no lugar do segurado. */
  usar: (id: string, versao: number) => mandar<TextoGuardado>(`/${no(id)}/usar`, { versao }),
  /** O gerente pede ao presidente que mande esta. */
  pedirEsta: (id: string) => mandar<{ pedida: true; por: string | null }>(`/${no(id)}/pedir`),
};
