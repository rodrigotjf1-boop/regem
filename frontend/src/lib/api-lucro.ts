// CLIENTE DA API DO LUCRO DE CADA PRATO (`backend/src/modules/lucro-do-prato`). Só nuvem e desligado de fábrica: a tela pergunta
// `disponivel` antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê, e o `npm run check:lucro-do-prato` compara.
import { ApiError, api } from './api';
import type { ContratoDaInternet, FotoLida, RelogioNaTela, TelaDoConsumo } from './contas-de-consumo';
import type { CorpoDoEnvio } from './envio-ao-fornecedor';
import { semPartirValor } from './gorjeta';
import type { AjustesDoLucro, AjustesLidos, CorpoDaMudanca, Mudanca, MudancaVista, Pedida, Previa, PreviaDaVolta, Reajuste, TelaDoGerente, TelaDoLucro } from './lucro-do-prato';
import type { PinDaPagina } from './mister-link';
import type { DaOperadora, Desfecho, PerguntaMandada, PerguntaNaTela, PreviaDaPergunta, ProvaDoVale, TaxasDoGerente, TelaDasTaxas } from './taxas-do-vale';

const BASE = '/lucro-do-prato';

/** A falha de dentro do servidor não tem frase para a pessoa ("Ocorreu um erro interno."): sem texto, cada tela diz o que não deu. */
export const semFraseInterna = (e: unknown): unknown =>
  e instanceof ApiError && e.status >= 500 && (!e.code || e.code === 'INTERNAL_ERROR') ? new ApiError({ status: e.status, message: '', requestId: e.requestId }) : e;
async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e);
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T>(caminho: string, corpo: Record<string, unknown> = {}) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));
const no = (id: string) => encodeURIComponent(id);

// A resposta boa vale até recarregar a página, e quem pergunta junto espera a mesma leitura. A falha não fica guardada: a próxima
// abertura pergunta de novo.
function perguntarUmaVez(caminho: string): () => Promise<boolean> {
  let guardada: boolean | null = null;
  let emCurso: Promise<boolean> | null = null;
  return () => {
    if (guardada !== null) return Promise.resolve(guardada);
    emCurso ??= ler<{ ligado?: boolean } | null>(caminho)
      .then((r) => (guardada = r?.ligado === true))
      .catch(() => false)
      .finally(() => {
        emCurso = null;
      });
    return emCurso;
  };
}
/** A chave está ligada? Sem resposta é como desligada: a Gestão do catálogo e o Mister seguem como sempre foram. */
export const lerLucroDisponivel = perguntarUmaVez('/disponivel');
/** A mesma chave, na porta que o gerente sem o acesso à loja também abre. */
export const lerConsumoDisponivel = perguntarUmaVez('/consumo/disponivel');

export const apiLucro = {
  tela: () => ler<TelaDoLucro | TelaDoGerente>(''),
  /** "Está certo": o preço da nota é aquele mesmo. */
  conferirNota: (itemId: string, dia: string) => mandar<{ itemId: string; dia: string }>('/notas/conferir', { itemId, dia }),
  /** "Deixar assim": o prato volta a pedir em `ate`. */
  deixar: (prato: string) => mandar<{ prato: string; ate: string }>('/deixar', { prato }),

  /** O que muda em cada lugar com estes preços. Nada é gravado. */
  previa: (mudancas: readonly Pedida[]) => mandar<Previa>('/previa', { mudancas: mudancas.map(({ prato, lugar, para }) => ({ prato, lugar, para })) }),
  mudar: (corpo: CorpoDaMudanca) => mandar<MudancaVista>('/mudancas', corpo),
  /** As dos últimos 30 dias, 20 por vez; `antes`, a última que a tela já tem. */
  mudancas: (antes?: string) => ler<{ mudancas: Mudanca[]; haMais: boolean }>(`/mudancas${antes ? `?antes=${no(antes)}` : ''}`),
  /** Uma mudança, com o que cada aplicativo fez com o preço. */
  mudanca: (id: string) => ler<MudancaVista>(`/mudancas/${no(id)}`),
  /** `pratos`: só alguns dos que mudaram juntos. */
  previaDaVolta: (id: string, pratos?: readonly string[]) => mandar<PreviaDaVolta>(`/mudancas/${no(id)}/volta/previa`, pratos ? { pratos: [...pratos] } : {}),
  voltar: (id: string, corpo: CorpoDaMudanca) => mandar<MudancaVista>(`/mudancas/${no(id)}/volta`, corpo),
  /** Que PIN esta pessoa digita aqui, com a frase secreta dela. */
  pin: () => ler<PinDaPagina>('/pin'),

  reajuste: () => ler<Reajuste>('/reajuste'),
  ajustes: () => ler<AjustesLidos>('/ajustes'),
  /** Só o que mudou. */
  salvarAjustes: (mudou: Partial<AjustesDoLucro>) => pedir<AjustesLidos>(api.put(`${BASE}/ajustes`, mudou)),
};

/** "?mes=2026-12&loja=…", só com o que tem valor. */
const consulta = (campos: Record<string, string | null | undefined>): string => {
  const cheios = Object.entries(campos).filter((c): c is [string, string] => !!c[1]);
  return cheios.length ? `?${cheios.map(([k, v]) => `${k}=${no(v)}`).join('&')}` : '';
};
/** "VALE E MAQUININHA" (LP3), dentro de "Taxas do mês". Nada daqui muda taxa, paga nem desliga: a única coisa que sai é a pergunta à operadora. */
export const apiTaxasDoVale = {
  tela: (f: { mes: string | null; loja: string }) => ler<TelaDasTaxas | TaxasDoGerente>(`/taxas${consulta(f)}`).then(semPartirValor),
  /** As vendas de uma operadora no mês, para a planilha. */
  prova: ({ loja, mes, operadora }: DaOperadora) => ler<ProvaDoVale>(`/taxas/prova${consulta({ loja, mes, operadora })}`),
  pin: () => ler<PinDaPagina>('/taxas/pin'),
  /** A mensagem pronta, ou o que falta para ela. Nada sai. */
  previa: ({ loja, mes, operadora }: DaOperadora) => mandar<PreviaDaPergunta>('/taxas/perguntas/previa', { loja, mes, operadora }),
  enviar: (id: string, corpo: CorpoDoEnvio) => mandar<PerguntaMandada>(`/taxas/perguntas/${no(id)}/enviar`, corpo),
  /** A pessoa conferiu com a operadora se a mensagem chegou. */
  resolver: (id: string, envioId: string, recebeu: boolean) => mandar<PerguntaNaTela>(`/taxas/perguntas/${no(id)}/resolver`, { envioId, recebeu }),
  porFora: (id: string) => mandar<PerguntaNaTela>(`/taxas/perguntas/${no(id)}/por-fora`),
  /** Nulo: desfaz o que ela tinha dito. */
  desfecho: (id: string, desfecho: Desfecho | null) => mandar<PerguntaNaTela>(`/taxas/perguntas/${no(id)}/desfecho`, { desfecho }),
};
/** "CONTAS DE CONSUMO" (LP4), em Financeiro. Os valores e os pedidos são do presidente; o gerente lê a loja dele e manda as fotos do relógio. */
export const apiConsumo = {
  tela: (loja: string) => ler<TelaDoConsumo>(`/consumo${consulta({ loja })}`).then(semPartirValor),
  /** Nulo: apaga o que tinha sido dito. */
  iluminacao: (loja: string, mes: string, centavos: number | null) => mandar<{ loja: string; mes: string; centavos: number | null }>('/consumo/iluminacao', { loja, mes, centavos }),
  internet: ({ loja, mensalCentavos, fidelidadeAte, versao }: ContratoDaInternet) => mandar<ContratoDaInternet>('/consumo/internet', { loja, mensalCentavos, fidelidadeAte, versao }),
  pedirFotos: (loja: string) => mandar<RelogioNaTela & { repetido: boolean }>('/consumo/relogio', { loja }),
  /** A foto só propõe o número, e não fica guardada. */
  foto: (id: string, arquivo: File) => pedir<FotoLida>(api.mandarFoto(`${BASE}/consumo/relogio/${no(id)}/foto`, arquivo)),
  numero: (id: string, qual: 'fechou' | 'abriu', numero: string, versao: number) => mandar<RelogioNaTela>(`/consumo/relogio/${no(id)}/${qual}`, { numero, versao }),
  cancelar: (id: string, versao: number) => mandar<RelogioNaTela>(`/consumo/relogio/${no(id)}/cancelar`, { versao }),
  resolver: (id: string, versao: number) => mandar<RelogioNaTela>(`/consumo/relogio/${no(id)}/resolver`, { versao }),
};
