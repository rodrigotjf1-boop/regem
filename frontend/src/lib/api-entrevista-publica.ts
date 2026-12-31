// CLIENTE DA PÁGINA EM QUE A PESSOA ESCOLHE O HORÁRIO DA ENTREVISTA (`/h/<código>`; fase CV4, mig 664). Sem login: a prova é o código do link que
// chegou no WhatsApp dela. Fica fora do `api.ts` pelo mesmo motivo da admissão (`api-admissao-publica.ts`): sem cookie nem cabeçalho de sessão, sem
// cache, sem mandar o endereço a outro site, e o 429 em português. Nada fica guardado no aparelho, e a página não recebe nenhum dado da pessoa.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase } from './api';
import type { PaginaDaEscolha } from './vagas-em-ordem';

async function pedir(caminho: string, corpo?: Record<string, unknown>): Promise<PaginaDaEscolha> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/publico/entrevista/${caminho}`, {
      ...(corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {}),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o Regem. Confira a internet e tente de novo.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const r = (await res.json().catch(() => ({}))) as { message?: unknown; code?: unknown; details?: unknown };
    // A falha de dentro não tem frase para a pessoa.
    const doRegem = res.status < 500 && typeof r.message === 'string' && r.message;
    throw new ApiError({
      status: res.status, message: doRegem || 'Não deu certo agora. Tente de novo em um instante.', code: typeof r.code === 'string' ? r.code : undefined, details: r.details,
    });
  }
  return (await res.json()) as PaginaDaEscolha;
}
const no = (codigo: string) => encodeURIComponent(codigo);

export const lerEntrevista = (codigo: string) => pedir(no(codigo));
export const escolherHorario = (codigo: string, horarioId: string) => pedir(no(codigo), { horarioId });
export const naoVouPoder = (codigo: string) => pedir(`${no(codigo)}/nao-posso`, {});

/** Outra pessoa escolheu antes: os horários que sobraram vêm na própria recusa. Nulo: a recusa é outra. */
export function osQueSobraram(e: unknown): PaginaDaEscolha['horarios'] | null {
  if (!(e instanceof ApiError) || e.code !== 'HORARIO_TOMADO') return null;
  const h = (e.details as { horarios?: unknown } | undefined)?.horarios;
  return Array.isArray(h) ? (h as PaginaDaEscolha['horarios']) : [];
}
