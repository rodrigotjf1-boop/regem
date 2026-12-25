// CLIENTE DA API DO LEITOR DE DOCUMENTOS (fase LD2; protótipo `mockups/regem-leitor-de-documentos.html`; mig 617). Só nuvem. A
// tela só usa isto quando as opções de Vencimentos trazem o bloco `leitor` (LEITOR_DE_PAPEIS): sem ele, nada daqui é chamado.
//
// QUEM FAZ A CONTA É O SERVIDOR: as datas, os últimos dias seguros, o que conferir e o preço chegam prontos. A tela devolve a ficha
// COMO VEIO (com os selos), só com o que a pessoa mudou por cima, e nunca manda um vencimento que sai dos campos do papel.
import { formulario, pedir, type CamposDoPapel } from './api-vencimentos';

export type ValorDaParte = string | number | boolean | null;
export type Partes = Record<string, ValorDaParte>;

export type TipoDaParte = 'texto' | 'dia' | 'mes' | 'inteiro' | 'valor' | 'numero' | 'sim' | 'opcao';
export type ParteDoCampo = {
  chave: string;
  nome: string;
  tipo: TipoDaParte;
  min: number | null;
  max: number | null;
  opcoes: { valor: string; nome: string }[] | null;
};

/** Um campo que o tipo de papel pode ter. `lista`: um por cobertura ou por função — a chave é o prefixo mais o item. */
export type CampoDoCatalogo = {
  chave: string;
  rotulo: string;
  decide: boolean;
  lista: { parte: string; prefixo: string } | null;
  partes: ParteDoCampo[];
};

export type OpcoesDoLeitor = {
  versaoDaFicha: number;
  /** O ajuste da empresa: desligado, a leitura é a de antes (tipo, número, órgão e validade). */
  lerInteiro: boolean;
  precoAcima: number;
  limiteDePaginas: number;
  /** Os campos de cada tipo de papel. Tipo que não está aqui não tem ficha. */
  familias: Record<string, CampoDoCatalogo[]>;
  /** Quantos papéis esperam na caixa do presidente; `null` para o gerente. */
  mandados: number | null;
  /** Só para o gerente, e só com o ajuste ligado: o que ele manda ao presidente. */
  mandaAoPresidente: { tipo: string; nome: string }[];
};

export type CampoLido = {
  chave: string;
  rotulo: string;
  partes: Partes;
  texto: string;
  pagina: number | null;
  clausula: string | null;
  /** "Página 3" ou, na convenção, "Cláusula 14ª, página 9". */
  onde: string | null;
  trecho: string | null;
  duasVezes: boolean;
  origem: 'papel' | 'pessoa';
  noArquivo: boolean | null;
  selo?: string | null;
};

export type PerguntaDoPapel = {
  chave: string;
  rotulo: string;
  motivo: 'nao_deu' | 'nao_achei' | 'trecho_nao_achado' | 'duas_leituras' | 'sem_segunda_leitura';
  texto: string;
  pagina: number | null;
  clausula: string | null;
  onde: string | null;
  decide: boolean;
  leituras?: { texto: string; partes: Partes }[];
};

export type FichaNaTela = {
  versao: number;
  campos: CampoLido[];
  perguntas: PerguntaDoPapel[];
  /** O papel traz uma ordem escrita: tratada como texto, sem obedecer. */
  mandaFazer: boolean;
  paginasLidas: number[] | null;
};

export type DataDoPapel = {
  chave: string;
  nome: string;
  dia: string;
  conta: string;
  folgaDias: number | null;
  diaSeguro: string | null;
  decide: boolean;
};

export type ParaConferir = { chave: string; titulo: string; texto: string; advogado: boolean; marca: string };
export type ContaAConferir = { descricao: string; valor: number | null; vencimento: string | null; naoPodeAtrasar: boolean };
export type ContaDoMes = { mes: string; frase: string };
export type TextoParaMandar = { para: 'advogado' | 'corretor' | 'empresa' | 'contabilidade'; titulo: string; texto: string };

export type LeituraNaTela = {
  /** `null` = o tipo não tem campos próprios (alvará, taxa…). */
  familia: string | null;
  ficha: FichaNaTela | null;
  datas: DataDoPapel[];
  ultimoDiaSeguro: string | null;
  folgaDias: number;
  conferir: ParaConferir[];
  aoGuardar: string[];
  contaAConferir: ContaAConferir | null;
  contaDoMes: ContaDoMes | null;
  mandar: TextoParaMandar | null;
};

export type ArquivoNaTela = { paginas: number; lidas: number[] | null; sha256: string };

export type PapelLidoInteiro = {
  situacao: 'lido';
  tipo: string;
  numero: string | null;
  orgao: string | null;
  venceEm: string | null;
  dataEscrita: string | null;
  ondeLeu: string | null;
  motivo: string | null;
  /** Sem estes dois: o tipo não tem campos próprios, ou "ler por inteiro" está desligado. */
  leitura?: LeituraNaTela;
  arquivo?: ArquivoNaTela;
};

export type PrecoDaLeitura = {
  situacao: 'preco';
  frase: string;
  paginas: number;
  aLer: number;
  centavos: number;
  preco: string;
  ateQuantas: number;
  podeLer: boolean;
  limiteDePaginas: number;
};

export type PapelJaGuardado = {
  situacao: 'ja_guardado';
  frase: string;
  papel: { id: string; tipo: string; nome: string; guardadoEm: string | null; aceitaAditivo: boolean };
};

export type PapelSuspeito = {
  situacao: 'suspeito';
  tipo: string;
  numero: string | null;
  orgao: string | null;
  titulo: string;
  linhas: string[];
  arquivo: ArquivoNaTela;
};

export type PapelNaCaixa = { situacao: 'mandado'; frase: string; repetido: boolean; aviso: string | null };
export type PapelQueNaoFica = { situacao: 'saude' } | { situacao: 'so_presidente'; motivo: string };

/** O que a leitura devolve. Nada é gravado: quem grava é "Guardar". */
export type LeituraDoPapel =
  | PapelLidoInteiro
  | PrecoDaLeitura
  | PapelJaGuardado
  | PapelSuspeito
  | PapelNaCaixa
  | PapelQueNaoFica
  | { situacao: 'nao_e_papel'; motivo: string | null }
  | { situacao: 'sem_leitura'; motivo: string };

export type LinhaDoPapel = ParaConferir & { campo: string | null };

/** A ficha do papel já guardado, na gaveta dele. */
export type FichaDoPapel =
  | {
      situacao: 'lida';
      sha256: string | null;
      versaoLida: string | null;
      suspeito: boolean;
      ficha: FichaNaTela | null;
      datas: DataDoPapel[];
      vale: { nome: string; dia: string; diaSeguro: string | null; folgaDias: number } | null;
      conferir: LinhaDoPapel[];
      conferidas: { chave: string; marca: string; titulo: string; quem: string | null; em: string }[];
      mandar: TextoParaMandar | null;
      paginas: number | null;
    }
  | {
      situacao: 'sem_ler';
      sha256: string | null;
      versaoLida: string | null;
      datas: DataDoPapel[];
      vale: { nome: string; dia: string; diaSeguro: string | null; folgaDias: number } | null;
      paginas: number | null;
      preco: string | null;
      podeLer: boolean;
      frase: string;
    };

export type AditivoDoPapel = {
  id: string;
  nome: string;
  venceEm: string | null;
  pedeConferir: boolean;
  mudou: { chave: string; rotulo: string; antes: string | null; texto: string; onde: string | null }[];
};

/** O auto de infração resolvido. `em` é a marca exata: é ela que o "Desfazer" devolve. */
export type Encerrado = { como: 'defesa' | 'multa'; dia: string; protocolo: string | null; quem: string | null; em: string; frase: string };

export type AjustesDoLeitor = {
  lerInteiro: boolean;
  precoAcima: 0 | 5 | 10;
  avisoAluguelMeses: 18 | 13;
  avisoSeguroDias: 60 | 30;
  consumoAcima: 15 | 25 | null;
  gerenteManda: boolean;
};
export type RespostaDosAjustes = {
  ajustes: AjustesDoLeitor;
  opcoes: { precoAcima: number[]; avisoAluguelMeses: number[]; avisoSeguroDias: number[]; consumoAcima: (number | null)[] };
  limites: { paginas: number; bytes: number };
};

export type PapelMandado = {
  id: string;
  unidadeId: string;
  loja: string;
  tipo: string;
  tipoNome: string;
  arquivo: { nome: string; mime: string; bytes: number };
  porOnde: 'web' | 'whatsapp';
  mandadoPor: string | null;
  mandadoEm: string;
};

export type MesDeConsumo = {
  mes: string;
  nome: string;
  dias: number;
  de: string | null;
  ate: string | null;
  consumo: number;
  medida: string;
  consumoEmTexto: string;
  porDia: number;
  porDiaEmTexto: string;
  valor: number | null;
  mudou: number | null;
  papelId: string | null;
};
export type SerieDeConsumo = {
  unidadeId: string;
  loja: string;
  tipo: 'luz' | 'agua' | 'gas';
  nome: string;
  meses: MesDeConsumo[];
  frase: string | null;
  acimaDoNormal: boolean;
};

/** O que vai na conta de novo. Com `papelId`, o servidor já sabe a loja, o tipo e o arquivo. */
export type PedidoDaConta = Partial<{
  unidadeId: string;
  tipo: string;
  papelId: string;
  ficha: FichaNaTela | null;
  folgaDias: number;
  sha256: string;
  aditivoDe: string;
}>;

/** O corpo de "Guardar": os campos do papel, mais o que só o leitor manda. Com a ficha, `venceEm` não vai: a data sai dela. */
export type GuardarComFicha = CamposDoPapel &
  Partial<{ mandadoId: string; renovaDe: string; aditivoDe: string; suspeito: 'true'; trocarConta: 'true' | 'false' }>;

export type PapelGravado = {
  id: string;
  nome?: string;
  venceEm: string | null;
  diaSeguro: string | null;
  folgaDias?: number;
  avisoEm?: string | null;
  /** O mesmo arquivo já estava guardado: nada novo nasceu. */
  jaGuardado?: true;
  anterior?: string;
  datas: DataDoPapel[];
  contaAConferir: ContaAConferir | null;
  aditivoDe?: { id: string; nome: string } | string | null;
};

const id = (v: string) => encodeURIComponent(v);
const corpo = (v: unknown) => JSON.stringify(v);

export const apiLeitor = {
  /** A foto ou o PDF, para ler. `confirmo` = o número de páginas que o preço mostrou; `paginas` = "1-9, 12". */
  ler: (q: { unidadeId?: string; tipo?: string; paginas?: string; confirmo?: number; aditivoDe?: string }, arquivo: File): Promise<LeituraDoPapel> =>
    pedir('/vencimentos/ler', {
      method: 'POST',
      body: formulario({ ...q, confirmo: q.confirmo === undefined ? undefined : String(q.confirmo) }, arquivo),
    }),
  /** As fotos das páginas, na ordem, viram um PDF só: é ele que se lê e se guarda. */
  juntar: async (fotos: File[]): Promise<File> => {
    const f = new FormData();
    for (const foto of fotos) f.append('fotos', foto);
    const pdf: Blob = await pedir('/vencimentos/leitor/juntar', { method: 'POST', body: f }, true);
    return new File([pdf], 'papel.pdf', { type: 'application/pdf' });
  },
  conta: (q: PedidoDaConta): Promise<LeituraNaTela> => pedir('/vencimentos/leitor/conta', { method: 'POST', body: corpo(q) }),
  guardar: (campos: GuardarComFicha, ficha: FichaNaTela | null | undefined, arquivo?: File | null): Promise<PapelGravado> => {
    const f = formulario(campos as Record<string, string | undefined>, arquivo);
    if (ficha) f.append('ficha', corpo(ficha));
    return pedir('/vencimentos/leitor/guardar', { method: 'POST', body: f });
  },
  /** O gerente que não conseguiu ler manda assim mesmo, com o tipo que ele diz. */
  mandar: (unidadeId: string | undefined, tipo: string, arquivo: File): Promise<PapelNaCaixa | PapelQueNaoFica> =>
    pedir('/vencimentos/leitor/mandar', { method: 'POST', body: formulario({ unidadeId, tipo }, arquivo) }),

  mandados: (): Promise<{ total: number; itens: PapelMandado[] }> => pedir('/vencimentos/leitor/mandados'),
  arquivoDoMandado: (m: string): Promise<Blob> => pedir(`/vencimentos/leitor/mandados/${id(m)}/arquivo`, {}, true),
  lerMandado: (m: string, q: { tipo?: string; paginas?: string; confirmo?: number }): Promise<LeituraDoPapel & { mandadoId: string; unidadeId: string; mandadoPor: string | null }> =>
    pedir(`/vencimentos/leitor/mandados/${id(m)}/ler`, { method: 'POST', body: corpo(q) }),
  descartarMandado: (m: string): Promise<{ id: string; descartado: true }> => pedir(`/vencimentos/leitor/mandados/${id(m)}`, { method: 'DELETE' }),

  /** "Ler agora", do papel que já está guardado. É proposta: quem grava é `gravarFicha`. */
  lerPapel: (p: string, q: { paginas?: string; confirmo?: number }): Promise<LeituraDoPapel & { papelId: string; versaoLida: string | null }> =>
    pedir(`/vencimentos/leitor/papeis/${id(p)}/ler`, { method: 'POST', body: corpo(q) }),
  gravarFicha: (
    p: string,
    /** `sha256` e `versaoLida` como vieram da leitura: o papel que mudou no meio recusa (o que não tem arquivo vai sem o resumo). */
    q: { sha256: string | null; versaoLida: string | null; ficha?: FichaNaTela | null; folgaDias?: number; suspeito?: true; trocarConta?: boolean },
  ): Promise<PapelGravado> => pedir(`/vencimentos/leitor/papeis/${id(p)}/ficha`, { method: 'PUT', body: corpo(q) }),
  conferi: (p: string, q: { chave: string; marca: string; conferi: boolean }): Promise<{ id: string; jaEstava: boolean }> =>
    pedir(`/vencimentos/leitor/papeis/${id(p)}/conferi`, { method: 'POST', body: corpo(q) }),
  encerrar: (
    p: string,
    q: { como: 'defesa' | 'multa'; dia: string; protocolo?: string; semProtocolo?: true },
  ): Promise<{ id: string; jaEstava: boolean; encerrado: Encerrado }> => pedir(`/vencimentos/leitor/papeis/${id(p)}/encerrar`, { method: 'POST', body: corpo(q) }),
  reabrir: (p: string, encerradoEm: string): Promise<{ id: string; jaEstava: boolean }> =>
    pedir(`/vencimentos/leitor/papeis/${id(p)}/reabrir`, { method: 'POST', body: corpo({ encerradoEm }) }),

  consumo: (q: { tipo?: 'luz' | 'agua' | 'gas'; meses?: number } = {}): Promise<{ meses: number; series: SerieDeConsumo[] }> => {
    const p = new URLSearchParams();
    if (q.tipo) p.set('tipo', q.tipo);
    if (q.meses) p.set('meses', String(q.meses));
    return pedir(`/vencimentos/leitor/consumo${p.size ? `?${p.toString()}` : ''}`);
  },
  ajustes: (): Promise<RespostaDosAjustes> => pedir('/vencimentos/leitor/ajustes'),
  mudarAjustes: (mudou: Partial<AjustesDoLeitor>): Promise<RespostaDosAjustes> => pedir('/vencimentos/leitor/ajustes', { method: 'PUT', body: corpo(mudou) }),
};
