// CLIENTE DA PÁGINA DA CÓPIA (`/d/<endereço>`; fase CD1, CD-7; mig 624; protótipo `mockups/regem-dados-da-loja.html`, "Pedidos"). Quem pediu os próprios
// dados abre o link que a loja passou, e o arquivo só sai com o código, que foi por outro caminho. Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `pub` dele, como o `api-trabalhador.ts`: a origem pela MESMA função (`apiBase`, V58), sem cookie nem sessão, sem cache e sem `Referer`,
// que levaria o endereço a outro site. Nada fica guardado no aparelho além do arquivo que a pessoa baixa.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase } from './api';

export interface PaginaDaCopia {
  loja: string;
  /** "qui., 29/04": o último dia em que o link abre. */
  ate: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

async function chamar(caminho: string, opcoes: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/publico/dados/${caminho}`, { ...opcoes, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão. Confira a internet e tente de novo.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const c: any = await res.json().catch(() => ({}));
    const msg = Array.isArray(c?.message) ? c.message.join('; ') : c?.message;
    throw new ApiError({ status: res.status, code: typeof c?.code === 'string' ? c.code : undefined, message: res.status < 500 && typeof msg === 'string' && msg ? msg : 'Não consegui abrir agora. Tente de novo.' });
  }
  return res;
}

/** De qual loja é e até quando vale. Nunca diz de quem é, nem o que tem dentro. */
export const verCopia = async (endereco: string): Promise<PaginaDaCopia> => (await chamar(encodeURIComponent(endereco))).json() as Promise<PaginaDaCopia>;

/** O arquivo, com o código certo. O errado conta: cinco fecham o link. */
export const abrirCopia = async (endereco: string, codigo: string): Promise<Blob> =>
  (await chamar(`${encodeURIComponent(endereco)}/abrir`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo }) })).blob();

/** O link que não abre mais: vencido, fechado por erro, já trocado por outro, ou torto. */
export const linkFechou = (e: unknown): e is ApiError => e instanceof ApiError && (e.status === 404 || e.code === 'CODIGO_FECHOU');
