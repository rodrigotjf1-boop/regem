// CLIENTE DA API DOS CANCELAMENTOS PARA CONTESTAR (`backend/src/modules/lojas-nos-aplicativos/cancelamentos`). Só nuvem e desligado de fábrica: a
// tela pergunta `disponivel` antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê, e o
// `npm run check:cancelamentos-para-contestar` compara. Nada daqui fala com o iFood nem com a 99.
import { api, ApiError } from './api';
import { semFraseInterna } from './api-lucro';
import type { Disponivel, Feito, GavetaDoCancelamento, MotivoDito, QuadroDosCancelamentos } from './cancelamentos-para-contestar';

const BASE = '/lojas-nos-aplicativos/cancelamentos';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}
const mandar = (id: string, passo: string, corpo: Record<string, unknown>) => pedir<Feito>(api.post(`${BASE}/${encodeURIComponent(id)}/${passo}`, corpo));

const DESLIGADA: Disponivel = { ligado: false, acordo: false, pedem: 0 };
/** A porta que não existe para esta pessoa ou neste servidor. O resto é "não consegui ler", e sobe (V37). */
const NAO_EXISTE: ReadonlySet<number> = new Set([401, 403, 404, 409]);
let emCurso: Promise<Disponivel> | null = null;
/** Quem pergunta junto espera a mesma leitura. */
export function lerCancelamentosDisponivel(): Promise<Disponivel> {
  emCurso ??= pedir<Partial<Disponivel> | null>(api.get(`${BASE}/disponivel`))
    .then((r) => ({ ligado: r?.ligado === true, acordo: r?.acordo === true, pedem: Number(r?.pedem) || 0 }))
    .catch((e: unknown) => {
      if (e instanceof ApiError && NAO_EXISTE.has(e.status)) return DESLIGADA;
      throw e;
    })
    .finally(() => {
      emCurso = null;
    });
  return emCurso;
}

export const apiCancelamentos = {
  quadro: () => pedir<QuadroDosCancelamentos>(api.get(BASE)),
  abrir: (id: string) => pedir<GavetaDoCancelamento>(api.get(`${BASE}/${encodeURIComponent(id)}`)),

  contestei: (id: string, { dia, protocolo, versao }: { dia: string; protocolo: string; versao: number }) => mandar(id, 'contestei', { dia, ...(protocolo.trim() ? { protocolo: protocolo.trim() } : {}), versao }),
  respondeu: (id: string, { resposta, motivo, versao }: { resposta: 'aceitou' | 'nao_aceitou'; motivo: string; versao: number }) =>
    mandar(id, 'respondeu', { resposta, ...(resposta === 'nao_aceitou' && motivo.trim() ? { motivo: motivo.trim() } : {}), versao }),
  voltou: (id: string, { dia, versao }: { dia: string; versao: number }) => mandar(id, 'voltou', { dia, versao }),
  largar: (id: string, versao: number) => mandar(id, 'largar', { versao }),
  motivo: (id: string, motivo: MotivoDito, versao: number) => mandar(id, 'motivo', { motivo, versao }),
  desfazer: (id: string, versao: number) => mandar(id, 'desfazer', { versao }),
};
