// CLIENTE DA API DO ENTREGADOR DE FORA (`backend/src/modules/entregador-de-fora`). Só nuvem e desligado de fábrica: a tela pergunta
// `disponivel` antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê, e o `npm run check:entregador-de-fora` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type {
  AjustesLidos, AsCorridas, Chamada, ComoFoi, Corrida, Espera, IdDoServico, Motivos, OfertaDoPix, Porque, QuantoCusta, QuemLeva, ServicoNosAjustes, ValoresDosAjustes,
} from './entregador-de-fora';
import type { PinDaPagina } from './mister-link';

const BASE = '/entregador-de-fora';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T>(caminho: string, corpo: Record<string, unknown>) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));
const no = (id: string) => encodeURIComponent(id);

export type Disponivel = { ligado: boolean; podeChamar: boolean };
const DESLIGADO: Disponivel = { ligado: false, podeChamar: false };
// A resposta boa vale até recarregar a página, e quem pergunta junto espera a mesma leitura. A falha não fica guardada.
let guardada: Disponivel | null = null;
let emCurso: Promise<Disponivel> | null = null;
/** A chave está ligada para esta pessoa? Sem resposta é como desligada: o Painel segue como sempre foi. */
export function lerDeForaDisponivel(): Promise<Disponivel> {
  if (guardada) return Promise.resolve(guardada);
  emCurso ??= ler<Partial<Disponivel> | null>('/disponivel')
    .then((r) => (guardada = { ligado: r?.ligado === true, podeChamar: r?.ligado === true && r.podeChamar === true }))
    .catch(() => DESLIGADO)
    .finally(() => {
      emCurso = null;
    });
  return emCurso;
}

/** `junto`: o outro pedido, quando os dois vão na mesma corrida. Sem ele, o campo não vai. */
export type ParaChamar = { chave: string; pedidoId: string; junto?: string; precoId: string; centavos: number; pin: string };

export const apiDeFora = {
  lista: () => ler<QuemLeva>(''),
  /** Pergunta ao serviço os preços que faltam, e devolve a lista. Não chama ninguém. Com o pedido, pergunta só o dele, e diz por que não deu. */
  precos: (pedidoId?: string) => mandar<{ perguntou: number; lista: QuemLeva }>('/precos', pedidoId ? { pedidoId } : {}),
  /** A mesma `chave` é a mesma corrida: tentar de novo nunca chama duas. */
  chamar: ({ chave, pedidoId, junto, precoId, centavos, pin }: ParaChamar) => mandar<Chamada>('/chamar', { chave, pedidoId, ...(junto && { junto }), precoId, centavos, pin }),
  pedir: (pedidoId: string, precoId: string, junto?: string) => mandar<{ ok: true; jaFoi: boolean }>('/pedir', { pedidoId, precoId, ...(junto && { junto }) }),
  fecharRecado: (pedidoId: string) => mandar<{ ok: true; jaFoi: boolean }>('/recado/fechar', { pedidoId }),
  esperar: (pedidoId: string, colaboradorId: string, avisarCliente: boolean) => mandar<Espera>('/esperar', { pedidoId, colaboradorId, avisarCliente }),
  oferecerPix: (pedidoId: string) => mandar<OfertaDoPix>('/pix', { pedidoId }),
  completarCep: (pedidoId: string, cep: string) => mandar<{ ok: true; jaFoi: boolean }>('/cep', { pedidoId, cep }),
  frase: () => ler<PinDaPagina>('/frase'),

  corridas: (dias: number) => ler<AsCorridas>(`/corridas?dias=${dias}`),
  /** Os motivos vêm do serviço, na hora. A Lalamove não pede nenhum. */
  motivos: (id: string) => ler<Motivos>(`/corridas/${no(id)}/motivos`),
  cancelar: (id: string, motivoId: number | null, porque: Porque) => mandar<{ corrida: Corrida }>(`/corridas/${no(id)}/cancelar`, motivoId == null ? { porque } : { motivoId, porque }),
  conferir: (id: string, foi: ComoFoi) => mandar<{ corrida: Corrida }>(`/corridas/${no(id)}/conferir`, { foi }),

  quantoCusta: (semanas: number) => ler<QuantoCusta>(`/quanto-custa?semanas=${semanas}`),

  ajustes: () => ler<AjustesLidos>('/ajustes'),
  /** Só o que mudou. */
  salvarAjustes: (mudou: Partial<ValoresDosAjustes>) => pedir<{ valores: ValoresDosAjustes }>(api.put(`${BASE}/ajustes`, mudou)),
  /** "Já contratei" e "Ligar": pergunta ao serviço, e liga só com a resposta dele. Não chama ninguém. */
  conferirServico: (unidadeId: string, servico: IdDoServico) => mandar<{ servico: ServicoNosAjustes }>(`/servicos/${servico}/conferir`, { unidadeId }),
  desligarServico: (unidadeId: string, servico: IdDoServico) => mandar<{ servico: ServicoNosAjustes }>(`/servicos/${servico}/desligar`, { unidadeId }),
};
