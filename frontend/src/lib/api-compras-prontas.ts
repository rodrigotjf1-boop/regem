// CLIENTE DA API DAS COMPRAS PRONTAS (fases F1 a F4; `backend/src/modules/compras-prontas`). Só nuvem e desligadas de fábrica: a tela
// pergunta `disponivel` antes de mostrar qualquer coisa. Os corpos levam só os campos que a porta lê (V100, V158 — a tabela está no alto
// de cada arquivo de `dto/`, e o `npm run check:compras-prontas` compara).
import { ApiError, api } from './api';
import type { CotacaoNaLista, CotacaoNaTela, CotacaoNova, ParaCotar, PediuCom, PropostaAnotada, RespostaLida } from './cotacoes';
import type { corpoDoAbate, DiferencaNaGaveta, ListaDeDiferencas, RespostaPronta } from './diferencas-da-entrega';
import {
  corpoDaPrevia, type CorpoDoEnvio, type EnvioNaTela, type Mandado, type ModeloNaTela, type PreviaDoEnvio, type QualModelo, type QuemVai,
} from './envio-ao-fornecedor';
import type { ContatoMudado, CorpoDaLicenca, CorpoDoContato, FornecedorNaGaveta, ListaDeFornecedores } from './fornecedores-das-compras';
import type { PinDaPagina } from './mister-link';
import type {
  AjustesDasCompras,
  AjustesLidos,
  EntregaDoFornecedor,
  FonteDoMercado,
  ListaDosPrecos,
  ListaDosProntos,
  MarcaDoItem,
  PedidoNaGaveta,
  PrecoNaGaveta,
  ProcuraNoMercado,
  QuantoDoItem,
} from './compras-prontas';

const BASE = '/compras-prontas';

/** A falha do servidor sem código não tem frase para a pessoa ("Internal server error"): sem texto, cada tela diz o que não deu. */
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
let guardada: boolean | null = null;
let emCurso: Promise<boolean> | null = null;
/** A chave está ligada? A pergunta que não deu certo vira erro: só a página dos ajustes diz isso à pessoa. */
export function perguntarPelasCompras(): Promise<boolean> {
  if (guardada !== null) return Promise.resolve(guardada);
  emCurso ??= ler<{ ligado?: boolean } | null>('/disponivel')
    .then((r) => (guardada = r?.ligado === true))
    .finally(() => {
      emCurso = null;
    });
  return emCurso;
}
/** Para as outras telas, sem resposta é como desligada: elas seguem como sempre foram. */
export const lerComprasDisponiveis = (): Promise<boolean> => perguntarPelasCompras().catch(() => false);

export const apiCompras = {
  pedidos: () => ler<ListaDosProntos>('/pedidos'),
  refazer: () => mandar<ListaDosProntos>('/pedidos/refazer'),
  pedido: (id: string) => ler<PedidoNaGaveta>(`/pedidos/${no(id)}`),
  mudarQuantidades: (id: string, versao: number, itens: QuantoDoItem[]) => mandar<PedidoNaGaveta>(`/pedidos/${no(id)}/quantidades`, { versao, itens }),
  voltar: (id: string, versao: number) => mandar<PedidoNaGaveta>(`/pedidos/${no(id)}/voltar`, { versao }),
  abrir: (id: string, versao: number, marcas: MarcaDoItem[]) =>
    mandar<{ listaId: string; nome: string }>(`/pedidos/${no(id)}/abrir`, marcas.length ? { versao, marcas } : { versao }),

  // O envio (F2). O PIN de aprovação é o do Mister, lido por esta porta: quem manda pedido não tem o Financeiro.
  pin: () => ler<PinDaPagina>('/pin'),
  previa: (itens: readonly QuemVai[]) => mandar<PreviaDoEnvio>('/envios/previa', corpoDaPrevia(itens)),
  mandar: (corpo: CorpoDoEnvio) => mandar<Mandado>('/envios', corpo),
  /** Não se sabe se foi: a pessoa conferiu com o fornecedor, e diz. */
  resolver: (envioId: string, recebeu: boolean) => mandar<Mandado>(`/envios/${no(envioId)}/resolver`, { recebeu }),
  /** "Ele respondeu": a resposta veio por fora do Regem. */
  respondeu: (envioId: string, texto: string) => mandar<EnvioNaTela>(`/envios/${no(envioId)}/resposta`, texto ? { texto } : {}),
  pedirAoPresidente: (id: string, versao: number) => mandar<PedidoNaGaveta>(`/pedidos/${no(id)}/pedir-ao-presidente`, { versao }),
  modelo: (qual: QualModelo) => ler<ModeloNaTela>(`/modelo?qual=${qual}`),
  mandarOModelo: (qual: QualModelo) => mandar<ModeloNaTela>(`/modelo?qual=${qual}`),

  // A cotação (F3).
  cotacoes: () => ler<{ cotacoes: CotacaoNaLista[] }>('/cotacoes').then((r) => r.cotacoes),
  prepararCotacao: (itemId: string) => ler<ParaCotar>(`/cotacoes/preparar/${no(itemId)}`),
  criarCotacao: (nova: CotacaoNova) => mandar<CotacaoNaTela>('/cotacoes', { ...nova }),
  cotacao: (id: string) => ler<CotacaoNaTela>(`/cotacoes/${no(id)}`),
  lerResposta: (id: string, rascunhoId: string, texto: string) => mandar<RespostaLida>(`/cotacoes/${no(id)}/propostas/${no(rascunhoId)}/ler`, texto ? { texto } : {}),
  anotarProposta: (id: string, rascunhoId: string, p: PropostaAnotada) => mandar<CotacaoNaTela>(`/cotacoes/${no(id)}/propostas/${no(rascunhoId)}`, { ...p }),
  pedirCom: (id: string, versao: number, rascunhoId: string) => mandar<PediuCom>(`/cotacoes/${no(id)}/pedir`, { versao, rascunhoId }),
  encerrarCotacao: (id: string, versao: number) => mandar<CotacaoNaTela>(`/cotacoes/${no(id)}/encerrar`, { versao }),

  // O que chegou diferente (F4). Cada passo leva a versão que a tela mostrou e devolve a diferença como ficou.
  diferencas: () => ler<ListaDeDiferencas>('/diferencas'),
  diferenca: (id: string) => ler<DiferencaNaGaveta>(`/diferencas/${no(id)}`),
  conferirDiferenca: (id: string, resposta: RespostaPronta) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/conferir`, resposta),
  porFotoNaDiferenca: (id: string, versao: number, foto: string) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/foto`, { versao, foto }),
  /** "Eu falo com ele": nada sai pelo Regem. */
  faloComEle: (id: string, versao: number) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/falo`, { versao }),
  dizerOQueVale: (id: string, leitura: RespostaPronta) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/resposta`, leitura),
  acertarDiferenca: (id: string, versao: number, texto: string) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/acertar`, texto ? { versao, texto } : { versao }),
  reabrirDiferenca: (id: string, versao: number) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/reabrir`, { versao }),
  abaterNaConta: (id: string, abate: ReturnType<typeof corpoDoAbate>) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/abater`, abate),
  desfazerAbate: (id: string, versao: number, pin: string) => mandar<DiferencaNaGaveta>(`/diferencas/${no(id)}/desfazer-abate`, pin ? { versao, pin } : { versao }),

  // O fornecedor (F4). O contato é só do presidente, com o PIN.
  fornecedores: () => ler<ListaDeFornecedores>('/fornecedores'),
  fornecedor: (id: string) => ler<FornecedorNaGaveta>(`/fornecedores/${no(id)}`),
  mudarFicha: (id: string, versao: number, mudou: { vende?: 'alimento' | 'outro'; criterio?: string }) =>
    mandar<FornecedorNaGaveta>(`/fornecedores/${no(id)}/ficha`, { versao, ...mudou }),
  guardarLicenca: (id: string, licenca: CorpoDaLicenca) => mandar<FornecedorNaGaveta>(`/fornecedores/${no(id)}/licenca`, licenca),
  tirarLicenca: (id: string, licencaId: string) => mandar<FornecedorNaGaveta>(`/fornecedores/${no(id)}/licenca/tirar`, { licencaId }),
  /** Deixa o recado pronto. Quem manda é a pessoa, no diálogo de sempre. */
  prepararRecado: (id: string, recado: 'licenca' | 'hora', pede?: string) => mandar<{ id: string }>(`/fornecedores/${no(id)}/recado`, pede ? { recado, pede } : { recado }),
  mudarContato: (id: string, contato: CorpoDoContato) => mandar<ContatoMudado>(`/fornecedores/${no(id)}/contato`, contato),

  precos: () => ler<ListaDosPrecos>('/precos'),
  preco: (itemId: string) => ler<PrecoNaGaveta>(`/precos/${no(itemId)}`),
  procurarNoMercado: (itemId: string, busca: string) => ler<ProcuraNoMercado>(`/precos/${no(itemId)}/mercado?${new URLSearchParams({ busca: busca.slice(0, 80) })}`),
  /** `nenhum` = não tem preço público; `null` = desfaz a escolha. */
  ligarAoMercado: (itemId: string, escolha: { fonte: FonteDoMercado; chave: string } | { fonte: 'nenhum' | null }) =>
    mandar<PrecoNaGaveta>(`/precos/${no(itemId)}/mercado`, { ...escolha }),
  deProposito: (itemId: string, vale: boolean) => mandar<PrecoNaGaveta>(`/precos/${no(itemId)}/de-proposito`, { vale }),

  ajustes: () => ler<AjustesLidos>('/ajustes'),
  salvarAjustes: (mudou: Partial<AjustesDasCompras>, pin = '') => mandar<AjustesLidos>('/ajustes', { ...mudou, ...(pin ? { pin } : {}) }),
  entrega: (fornecedorId: string) => ler<EntregaDoFornecedor>(`/fornecedores/${no(fornecedorId)}/entrega`),
  salvarEntrega: (fornecedorId: string, e: Pick<EntregaDoFornecedor, 'versao' | 'dias' | 'entregaAs' | 'pedeAte'>) =>
    mandar<EntregaDoFornecedor>(`/fornecedores/${no(fornecedorId)}/entrega`, { versao: e.versao, dias: e.dias, entregaAs: e.entregaAs, pedeAte: e.pedeAte }),
  /** O dia em que ele aceitou receber pelo WhatsApp, no telefone que a tela mostrou; `em` nulo desfaz. */
  anotarAceite: (fornecedorId: string, em: string | null, telefone: string | null) =>
    mandar<EntregaDoFornecedor>(`/fornecedores/${no(fornecedorId)}/aceite`, { em, telefone }),
  /** A ficha nova em Cadastros › Fornecedores: a porta do cadastro, com a marca do toque (a ficha repetida não entra duas vezes). */
  cadastrarFornecedor: (f: { nome: string; email: string; telefone: string; chave: string }) =>
    pedir<{ id: string; nome: string }>(
      api.post('/fornecedores', { nome: f.nome, email: f.email || undefined, telefone: f.telefone || undefined, chave: f.chave }),
    ),
};
