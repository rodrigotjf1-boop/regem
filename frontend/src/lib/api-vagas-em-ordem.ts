// CLIENTE DA API DAS VAGAS EM ORDEM (`backend/src/modules/vagas-em-ordem`; mig 664). Só nuvem e desligada de fábrica: a tela só chama isto depois de
// `/modulos/meus` dizer `vagas_em_ordem`. Os corpos levam só os campos que a porta lê (V100, V158), e o `npm run check:vagas-em-ordem` compara.
// Nenhuma chamada daqui aprova ou recusa alguém: a decisão continua na ficha, com o PIN.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { AjustesDasVagas, AvisoAoBanco, Convidadas, FichaAberta, Lembrete, Peso, TelaDasVagas, TextosDaVaga } from './vagas-em-ordem';

const BASE = '/vagas/em-ordem';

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

export type HorarioDaVaga = { dias: string[]; entrada: string; saida: string };

export const apiVagasEmOrdem = {
  tela: () => ler<TelaDasVagas>(''),
  /** A ficha com a conta desta vaga. */
  ficha: (id: string, vagaId: string) => ler<FichaAberta>(`/fichas/${no(id)}?vaga=${no(vagaId)}`),

  abrirVaga: ({ lojaId, funcao, dias, entrada, saida }: { lojaId: string; funcao: string } & HorarioDaVaga) => mandar<{ id: string; versao: number }>('/vagas', { lojaId, funcao, dias, entrada, saida }),
  mudarVaga: (id: string, versao: number, { dias, entrada, saida }: HorarioDaVaga) => mandar<{ versao: number }>(`/vagas/${no(id)}`, { versao, dias, entrada, saida }),
  fecharVaga: (id: string, versao: number) => mandar<{ fechada: true }>(`/vagas/${no(id)}/fechar`, { versao }),

  textos: (id: string) => ler<TextosDaVaga>(`/vagas/${no(id)}/texto`),
  /** `texto` vazio: volta o pronto. */
  guardarTexto: (id: string, versao: number, texto: string) => mandar<{ versao: number }>(`/vagas/${no(id)}/texto`, { versao, texto }),

  /** O convite como sai, com quantos horários vão junto. `mudar`: para quem já tinha horário. */
  convite: (id: string, mudar: boolean) => ler<{ mensagem: string; livres: number }>(`/vagas/${no(id)}/convite${mudar ? '?mudar=sim' : ''}`),
  /** `pedido`: o id do toque. Repetido, devolve o que o primeiro fez. */
  convidar: (id: string, { pedido, candidatoIds, mudar, mensagem }: { pedido: string; candidatoIds: string[]; mudar: boolean; mensagem: string }) =>
    mandar<Convidadas>(`/vagas/${no(id)}/convidar`, { pedido, candidatoIds, mensagem, ...(mudar ? { mudar } : {}) }),
  responder: (id: string, { pedido, candidatoId, texto, aMao }: { pedido: string; candidatoId: string; texto: string; aMao: boolean }) =>
    mandar<{ saiu: boolean; waMe: string | null }>(`/vagas/${no(id)}/responder`, { pedido, candidatoId, texto, ...(aMao ? { aMao } : {}) }),
  /** O link do convite que não saiu, para mandar do próprio WhatsApp. */
  linkDoConvite: (conviteId: string) => mandar<{ waMe: string }>(`/convites/${no(conviteId)}/link`),
  mandei: (conviteId: string) => mandar<{ ok: true }>(`/convites/${no(conviteId)}/mandei`),

  abrirHorarios: ({ lojaId, dia, aPartir, quantas }: { lojaId: string; dia: string; aPartir: string; quantas: number }) =>
    mandar<{ abertos: number; jaHavia: number }>('/horarios', { lojaId, dia, aPartir, quantas }),
  tirarHorario: (id: string) => mandar<{ tirado: true }>(`/horarios/${no(id)}/tirar`),

  /** Só o que mudou. */
  salvarAjustes: (versao: number, mudou: { peso?: Peso; diasSemResposta?: number; lembrete?: Lembrete }) => mandar<AjustesDasVagas>('/ajustes', { versao, ...mudou }),

  /** Quantas pessoas do banco de talentos recebem, quanto custa e que PIN se digita. */
  banco: (id: string) => ler<AvisoAoBanco>(`/vagas/${no(id)}/banco`),
  avisarOBanco: (id: string, { pessoas, frase, pin }: { pessoas: number; frase: string; pin: string }) => mandar<{ entraram: number }>(`/vagas/${no(id)}/banco`, { pessoas, frase, pin }),
};
