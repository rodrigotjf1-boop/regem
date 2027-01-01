import { lerCorpoAte } from './ssrf-guard';

// A LEITURA DOS DADOS ABERTOS DO BANCO CENTRAL (os juros, mig 648; o dólar, mig 672): pede o endereço público, confere o tamanho e devolve o JSON. Nada
// das empresas vai no pedido. O motivo da falha é sempre uma frase daqui, nunca o texto que o site devolveu. Cada leitor confere o formato do que pediu.

const PRAZO_MS = 30_000;
/** As listas têm umas centenas de linhas. Muito maior que isto, não é a que se pediu. */
const MAIOR_RESPOSTA = 2_000_000;

/** Quem pede pela rede. O de verdade é o `buscarUrlPublica`; só o teste troca. */
export type Buscar = (url: string, init: RequestInit) => Promise<Response | null>;

/** @param oQueE a lista pedida, como a frase da recusa a chama: "a lista de juros", "a cotação do dólar". */
export async function lerDoBancoCentral(buscar: Buscar, url: string, oQueE: string): Promise<unknown> {
  const res = await buscar(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(PRAZO_MS) });
  if (!res) throw new Error('o endereço não é público ou mudou de lugar');
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`o site respondeu ${res.status}`);
  }
  const corpo = await lerCorpoAte(res, MAIOR_RESPOSTA);
  if (!corpo) throw new Error(`a resposta é grande demais para ser ${oQueE}`);
  try {
    return JSON.parse(corpo.toString('utf8'));
  } catch {
    throw new Error(`a resposta não é ${oQueE}`); // sem o texto do site no log
  }
}
