// CLIENTE DA API DA SEGURANÇA DOS ALIMENTOS (fases S3 e S4; mig 637): a equipe da cozinha, os procedimentos, a pasta do fiscal, os recolhidos
// da Anvisa, o caso "passei mal" e o prato tirado de venda. Só existe na nuvem, e só com a peça ligada: sem ela, a porta recusa com o
// código `ALIMENTOS_INDISPONIVEL`. A chamada, o prazo e a sessão são os do cliente da cozinha.
import { baixar, consulta, enviar, pedir, PRAZO_DA_FOTO } from './api-cozinha';
import type { PinDaPagina } from './mister-link';
import type {
  AbaDaEquipe,
  AjustesDosAlimentos,
  AnotadoNaPessoa,
  CasoPassouMal,
  CertificadoLido,
  DeOnde,
  FuncaoNaTela,
  GavetaDaPessoa,
  GavetaDoProcedimento,
  GavetaDoRecolhido,
  ItemForaDeVenda,
  LoteLido,
  MarcaDoCaso,
  MesesDoTreino,
  ParaMim,
  Peca,
  PiasNaTela,
  ProcedimentoGravado,
  QuemChama,
  RecolhidosNaTela,
  RespostaDoLote,
  Retirada,
  RetratoDoPrato,
  Secao,
} from './seguranca-alimentos';

const BASE = '/seguranca-alimentos';
const id = encodeURIComponent;
const mandar = <T>(caminho: string, corpo: unknown) => enviar<T>('POST', `${BASE}${caminho}`, corpo);

type DaLoja = { lojaId: string };
type ComPedido = DaLoja & { pedido: string };
type ComVersao = DaLoja & { versao: string };
type PiaGravada = { feito: string; repetido: boolean; pias: PiasNaTela };

export const apiEquipe = {
  aba: (lojaId?: string | null) => pedir<AbaDaEquipe>(`${BASE}/equipe${consulta({ lojaId })}`),
  pessoa: (pessoa: string, lojaId: string) => pedir<GavetaDaPessoa>(`${BASE}/pessoas/${id(pessoa)}${consulta({ lojaId })}`),
  anotarCurso: (pessoa: string, corpo: ComPedido & { dia: string; horas: number; certificado: 'sim' | 'nao'; escola?: string; versao: string }) =>
    mandar<AnotadoNaPessoa>(`/pessoas/${id(pessoa)}/curso`, corpo),
  /** A foto do certificado: só propõe o que preencher. Nada é gravado, nem a foto. */
  lerCertificado: (lojaId: string, arquivo: File) =>
    pedir<CertificadoLido>(`${BASE}/cursos/ler`, { metodo: 'POST', arquivo, campos: { lojaId }, prazo: PRAZO_DA_FOTO }),
  desfazerCurso: (curso: string, corpo: ComVersao) => mandar<AnotadoNaPessoa>(`/cursos/${id(curso)}/desfazer`, corpo),
  mandarCurso: (corpo: ComPedido & { pessoas: string[]; onde: string; prazo: string }) => mandar<{ feito: string; repetido: boolean }>('/cursos/mandar', corpo),
  /** Só o dia de hoje. Não há campo de motivo. */
  tirarDaComida: (pessoa: string, corpo: ComPedido) => mandar<AnotadoNaPessoa>(`/pessoas/${id(pessoa)}/fora-da-comida`, corpo),
  voltou: (pessoa: string, corpo: DaLoja & { fora: string }) => mandar<AnotadoNaPessoa>(`/pessoas/${id(pessoa)}/voltou`, corpo),

  procedimento: (peca: Peca, lojaId: string) => pedir<GavetaDoProcedimento>(`${BASE}/procedimentos/${id(peca)}${consulta({ lojaId })}`),
  responder: (peca: Peca, corpo: ComVersao & { respostas: Record<string, string> }) => mandar<ProcedimentoGravado>(`/procedimentos/${id(peca)}/respostas`, corpo),
  /** `texto` nulo: volta o texto pronto. */
  mudarTexto: (peca: Peca, corpo: ComVersao & { texto: Secao[] | null }) => mandar<ProcedimentoGravado>(`/procedimentos/${id(peca)}/texto`, corpo),
  assinar: (peca: Peca, corpo: ComPedido & { versao: string; pin: string }) => mandar<ProcedimentoGravado>(`/procedimentos/${id(peca)}/assinar`, corpo),
  mandarProcedimento: (peca: Peca, corpo: ComPedido) => mandar<ProcedimentoGravado>(`/procedimentos/${id(peca)}/mandar`, corpo),
  /** A página do PIN de aprovação: a mesma para assinar e para voltar a vender. */
  pin: () => pedir<PinDaPagina>(`${BASE}/fora-de-venda/aprovacao`),

  incluirPia: (corpo: DaLoja & { nome: string }) => mandar<PiaGravada>('/pias', corpo),
  mudarPia: (pia: string, corpo: ComVersao & { nome: string }) => mandar<PiaGravada>(`/pias/${id(pia)}`, corpo),
  fotoDaPia: (pia: string, corpo: ComVersao & { fotoRef: string }) => mandar<PiaGravada>(`/pias/${id(pia)}/foto`, corpo),
  tirarPia: (pia: string, corpo: ComVersao) => mandar<PiaGravada>(`/pias/${id(pia)}/tirar`, corpo),
  cartaz: (lojaId: string) => baixar(`${BASE}/cartaz.pdf${consulta({ lojaId })}`, 'cartaz-lavar-as-maos.pdf'),
  pasta: (lojaId: string) => baixar(`${BASE}/pasta.pdf${consulta({ lojaId })}`, 'pasta-do-fiscal.pdf'),

  funcoes: () => pedir<{ funcoes: FuncaoNaTela[] }>(`${BASE}/funcoes`),
  responderFuncoes: (corpo: { funcoes: { id: string; mexe: 'sim' | 'nao' }[] }) => mandar<{ feito: string; repetido: boolean; funcoes: FuncaoNaTela[] }>('/funcoes', corpo),
  ajustes: (lojaId?: string | null) => pedir<AjustesDosAlimentos>(`${BASE}/ajustes${consulta({ lojaId })}`),
  mudarAjustes: (corpo: ComVersao & { responsavelId?: string | null; repetir?: MesesDoTreino; cursoOnde?: string | null; lerAnvisa?: boolean; quemChama?: QuemChama }) =>
    mandar<{ feito: string; repetido: boolean; ajustes: AjustesDosAlimentos }>('/ajustes', corpo),

  // Em Tarefas, de cada pessoa
  paraMim: () => pedir<ParaMim>(`${BASE}/para-mim`),
  li: (corpo: { documento: string; versao: number }) => mandar<{ feito: string; repetido: boolean } & ParaMim>('/para-mim/li', corpo),
};

export const apiRecolhidos = {
  lista: (lojaId?: string | null) => pedir<RecolhidosNaTela>(`${BASE}/recolhidos${consulta({ lojaId })}`),
  lerAgora: (lojaId?: string) => mandar<{ feito: string; lista: RecolhidosNaTela }>('/recolhidos/ler-agora', { ...(lojaId ? { lojaId } : {}) }),
  abrir: (recolhido: string) => pedir<GavetaDoRecolhido>(`${BASE}/recolhidos/${id(recolhido)}`),
  conferir: (recolhido: string, corpo: { resposta: RespostaDoLote; lote?: string; fotoRef?: string; versao: string; pedido: string }) =>
    mandar<{ feito: string; repetido: boolean; gaveta: GavetaDoRecolhido }>(`/recolhidos/${id(recolhido)}/lote`, corpo),
  lerLote: (recolhido: string, arquivo: File) => pedir<LoteLido>(`${BASE}/recolhidos/${id(recolhido)}/lote/ler`, { metodo: 'POST', arquivo, prazo: PRAZO_DA_FOTO }),
  etiquetas: (recolhido: string, quantas: number) => mandar<{ feito: string; etiquetas: number }>(`/recolhidos/${id(recolhido)}/etiquetas`, { quantas }),
};

export const apiForaDeVenda = {
  lista: () => pedir<{ itens: ItemForaDeVenda[]; podeVoltar: boolean }>(`${BASE}/fora-de-venda`),
  retrato: (produto: string, de: DeOnde) => pedir<RetratoDoPrato>(`${BASE}/fora-de-venda/${id(produto)}${consulta({ ...de })}`),
  tirar: (corpo: DeOnde & { produtoId: string; pedido: string }) => mandar<Retirada>('/fora-de-venda', corpo),
  voltar: (produto: string, corpo: { lojaIds: string[]; visto: string; pin: string }) => mandar<{ repetido: boolean; frase: string }>(`/fora-de-venda/${id(produto)}/voltar`, corpo),
};

export const apiPassouMal = {
  abrir: (caso: string) => pedir<CasoPassouMal>(`${BASE}/casos/${id(caso)}`),
  pdf: (caso: string) => baixar(`${BASE}/casos/${id(caso)}/pdf`, 'caso-passou-mal.pdf'),
  marcar: (caso: string, corpo: { passo: MarcaDoCaso; pedido: string }) => mandar<{ feito: string; repetido: boolean; caso: CasoPassouMal }>(`/casos/${id(caso)}/passos`, corpo),
  desfazer: (caso: string, marca: string) => mandar<{ feito: string; repetido: boolean; caso: CasoPassouMal }>(`/casos/${id(caso)}/passos/${id(marca)}/desfazer`, {}),
  etiquetas: (caso: string, copias: number) => mandar<{ feito: string; etiquetas: number }>(`/casos/${id(caso)}/etiquetas`, { copias }),
};
