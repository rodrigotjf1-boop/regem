// CLIENTE DA PÁGINA DO ESCRITÓRIO (`/k/<endereço>`; PC-3, PC-4, PC-9 e PC-10; mig 631). Rotas PÚBLICAS, sem login: a pessoa do escritório não é usuária do Regem. A prova são
// duas coisas que chegam por caminhos diferentes: o endereço, no e-mail, e o código, no WhatsApp.
//
// A SESSÃO que o código abre vai no cabeçalho `x-pacote-sessao`, e quem a guarda é só a memória da aba (`components/pacote-do-escritorio/pagina.tsx`): nunca o endereço,
// nunca o `localStorage` nem o `sessionStorage`. Recarregar a página pede outro código. A sessão do Regem também não vai daqui (`credentials: 'omit'`): o computador pode ser
// o de quem usa os dois.
import { nomeDoAnexo } from './anexo-do-servidor';
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase } from './api';
import type { Aberta, AbertaComPapel, Anotado, AnotadoNoPapel, CodigoNaPagina, Entregou, NaPagina, TipoDaVolta } from './pacote-contador';

/* eslint-disable @typescript-eslint/no-explicit-any */

async function chamar(endereco: string, caminho: string, o: { sessao?: string | null; corpo?: unknown; metodo?: 'POST' } = {}): Promise<Response> {
  // O tipo do envio com arquivo quem escreve é o navegador: ele põe a marca que separa uma parte da outra.
  const comArquivo = o.corpo instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/publico/pacote/${encodeURIComponent(endereco)}${caminho}`, {
      method: o.metodo ?? 'GET',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { ...(o.corpo === undefined || comArquivo ? {} : { 'Content-Type': 'application/json' }), ...(o.sessao ? { 'x-pacote-sessao': o.sessao } : {}) },
      ...(o.corpo === undefined ? {} : { body: comArquivo ? (o.corpo as FormData) : JSON.stringify(o.corpo) }),
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o Regem. Confira a internet e tente de novo.' });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const corpo: any = await res.json().catch(() => ({}));
    // O envio grande demais pode ser recusado antes do Regem, sem frase nenhuma.
    const msg = res.status === 413 && !corpo?.code ? 'Os arquivos passam do limite. Mande menos de uma vez.' : Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    throw new ApiError({ status: res.status, message: res.status >= 500 && (!corpo?.code || corpo.code === 'INTERNAL_ERROR') ? '' : msg || '', code: corpo?.code, details: corpo?.details });
  }
  return res;
}
const ler = async <T>(...a: Parameters<typeof chamar>): Promise<T> => (await chamar(...a)).json() as Promise<T>;
const arquivo = async (endereco: string, caminho: string, sessao: string, reserva: string): Promise<{ blob: Blob; nome: string }> => {
  const res = await chamar(endereco, caminho, { sessao });
  return { blob: await res.blob(), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? reserva };
};

export const apiPagina = {
  /** Sem efeito nenhum: diz em que pé o link está. Com a sessão, a página aberta. */
  ver: (endereco: string, sessao: string | null) => ler<NaPagina>(endereco, '', { sessao }),
  pedirCodigo: (endereco: string) => ler<CodigoNaPagina>(endereco, '/codigo', { metodo: 'POST' }),
  /** A mesma porta serve ao mês e ao papel avulso: quem diz qual dos dois é a resposta. */
  abrir: (endereco: string, codigo: string) => ler<Aberta | AbertaComPapel>(endereco, '/abrir', { metodo: 'POST', corpo: { codigo } }),
  /** "Pedir outro link", quando este não abre mais: quem manda o novo é a loja. */
  pedirOutro: (endereco: string) => ler<{ frase: string }>(endereco, '/outro-link', { metodo: 'POST' }),
  recebi: (endereco: string, sessao: string) => ler<Anotado | AnotadoNoPapel>(endereco, '/recebi', { metodo: 'POST', sessao }),
  perguntar: (endereco: string, sessao: string, corpo: { chave: string; texto: string }) => ler<Anotado>(endereco, '/pergunta', { metodo: 'POST', sessao, corpo }),
  baixar: (endereco: string, sessao: string, id: string) => arquivo(endereco, `/arquivos/${encodeURIComponent(id)}`, sessao, 'arquivo-do-pacote'),
  baixarTudo: (endereco: string, sessao: string) => arquivo(endereco, '/tudo', sessao, 'pacote.zip'),
  /** O que ela manda de volta. O tipo vai antes dos arquivos: quem recebe já sabe o que são quando eles chegam. */
  mandarDeVolta: (endereco: string, sessao: string, tipo: TipoDaVolta, arquivos: readonly File[]) => {
    const corpo = new FormData();
    corpo.append('tipo', tipo);
    for (const a of arquivos) corpo.append('arquivos', a, a.name);
    return ler<Entregou>(endereco, '/guias', { metodo: 'POST', sessao, corpo });
  },
  /** O contato novo digita os dois códigos, e só então passa a valer. */
  confirmarContato: (endereco: string, corpo: { codigoEmail: string; codigoWhatsapp: string }) => ler<{ confirmado: true; frase: string }>(endereco, '/contato', { metodo: 'POST', corpo }),
};
