// CLIENTE DA API DAS CERTIDÕES, DAS CAIXAS DO GOVERNO E DO DIÁRIO DA JUSTIÇA (fase G2; protótipo `mockups/regem-certidoes-e-caixas.html`,
// CG-1 a CG-16; mig 621). As formas são as que o servidor devolve (`modules/governo/`), e cada corpo leva só os campos da porta dele: `npm
// run check:governo` compara os dois lados. Só a nuvem responde (CG-15), e só ao presidente; o gerente lê as certidões que ele liberou.
import type { PinDaPagina } from './mister-link';
import { formulario, pedir } from './api-vencimentos';

export type TipoDeCertidao = 'federal' | 'trabalhista' | 'fgts' | 'estado' | 'cidade';
export type SituacaoDaCertidao = 'pendencia' | 'vencido' | 'passou' | 'chegando' | 'faltando' | 'andamento' | 'pedir' | 'em_dia';
export type Modo = 'sempre' | 'pedir';
/** "efeito_negativa": positiva com efeito de negativa. A positiva nunca é guardada. */
export type ResultadoLido = 'negativa' | 'efeito_negativa' | 'positiva';

export type Faixa = { titulo: string; texto: string };
export type Passo = { texto: string; detalhe: string | null };
export type Acontecimento = { em: string; quem: string | null; frase: string };
/** `endereco` nulo: cada estado e cada cidade tem o seu site, e a pessoa procura. */
export type Caminho = { endereco: string | null; passos: Passo[]; aviso: string };
export type OndeFica = { texto: string; rota: string };
/** Sem o nome, ninguém cadastrou: `onde` diz a tela. */
export type Contador = { nome: string | null; temWhatsapp: boolean; onde: OndeFica };
export type Advogado = { nome: string | null; temWhatsapp: boolean };
/** Quem manda é a pessoa: o link abre o WhatsApp dela com o texto pronto. */
export type MensagemPronta = { mensagem: string; link: string; para: { quem: 'contador' | 'advogado'; nome: string | null; temWhatsapp: boolean } };

// ─── As certidões ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uma linha: as mesmas chaves do papel de Vencimentos, porque as duas listas aparecem juntas. */
export type CertidaoDaLista = {
  id: string;
  unidadeId: string | null;
  /** `null` = vale para a empresa toda. */
  loja: string | null;
  tipo: TipoDeCertidao;
  categoria: 'certidao';
  categoriaNome: string;
  nome: string;
  numero: string | null;
  orgao: string;
  pessoa: null;
  venceEm: string | null;
  diaSeguro: string | null;
  /** `null` = nenhum documento guardado. */
  folgaDias: number | null;
  situacao: SituacaoDaCertidao;
  quemAbre: 'loja' | 'presidente';
  quemCuidaId: null;
  quemCuida: null;
  emAndamento: boolean;
  temArquivo: boolean;
  /** O "hoje" do servidor. */
  hoje: string;
  emitidaEm: string | null;
  quemTira: string;
  // Daqui para baixo, o gerente recebe em branco (CG-12).
  modo: Modo | null;
  alguemDepende: boolean;
  dependeAte: string | null;
  andamentoAte: string | null;
  pendencia: { dia: string; motivo: string | null } | null;
  liberadaEm: string | null;
  versao: number;
};

/** Uma certidão num quadro ou numa escolha. */
export type CertidaoCurta = { id: string; tipo: TipoDeCertidao; nome: string; loja: string | null };
export type SituacaoDoQueDepende = 'nao_saiu' | 'andamento' | 'falta' | 'vale' | 'vence_antes';
export type Dependencia = {
  id: string;
  nome: string;
  ate: string;
  versao: number;
  marcadaEm: string;
  marcadaPor: string | null;
  itens: { certidaoId: string; nome: string; loja: string | null; situacao: SituacaoDoQueDepende; frase: string }[];
};

export type ListaDeCertidoes = {
  hoje: string;
  empresa: string;
  itens: CertidaoDaLista[];
  total: number;
  contagens: Record<'todos' | SituacaoDaCertidao, number>;
  lojas: { id: string; nome: string }[];
  pedeVoce: (CertidaoCurta & { situacao: SituacaoDaCertidao; frase: string })[];
  dependencias: Dependencia[];
  /** As que a pessoa disse que a empresa não precisa ter. */
  naoPrecisa: (CertidaoCurta & { versao: number })[];
  contador: Contador | null;
};

export type DocumentoDaCertidao = {
  id: string;
  emitidaEm: string;
  valeAte: string;
  numero: string | null;
  resultado: Exclude<ResultadoLido, 'positiva'> | null;
  cnpjConferido: boolean;
  arquivo: string;
  mime: string;
  guardadaEm: string;
  quem: string | null;
};
export type PendenciaDaCertidao = {
  id: string;
  dia: string;
  motivo: string;
  /** A loja que segurou, nas da empresa toda. */
  loja: string | null;
  quem: string | null;
  em: string;
  resolvidaEm: string | null;
  resolvidaComo: 'saiu' | 'resolvida' | null;
};

export type CertidaoAberta = CertidaoDaLista & {
  cnpj: string | null;
  faixa: Faixa;
  valePara: string;
  validadeDias: number | null;
  /** O vencimento menos a folga caiu em dia sem expediente. */
  recuou: boolean;
  modoTravado: boolean;
  precisa: boolean;
  documento: DocumentoDaCertidao | null;
  regra: string;
  historico: Acontecimento[];
  anteriores: DocumentoDaCertidao[];
  pendencias: PendenciaDaCertidao[];
  dependencias: { id: string; nome: string; ate: string }[];
  /** Nulo para o gerente. */
  comoTirar: Caminho | null;
  seNaoSair: string[];
  contador: Contador | null;
};

export type OQueSeConfere = 'certidao' | 'resultado' | 'cnpj' | 'validade' | 'mais_nova';
/** `confira`: não deu para conferir daqui. `recusa`: assim não guarda. */
export type Conferencia = { oQue: OQueSeConfere; estado: 'ok' | 'confira' | 'recusa'; frase: string; code: string | null };

/** O que a leitura do arquivo devolve. Nada foi gravado: é proposta, e quem guarda é a pessoa. */
export type CertidaoLida = {
  situacao: 'lida' | 'nao_saiu' | 'nao_e_certidao' | 'sem_leitura';
  /** `false`: papel de saúde. Ele não entra nem com os campos preenchidos à mão. */
  digitar: boolean;
  motivo: string | null;
  /** Só em `nao_saiu`: o dia da consulta. */
  dia: string | null;
  leitura: {
    tipo: TipoDeCertidao | null;
    tipoNome: string | null;
    resultado: ResultadoLido | null;
    cnpj: string | null;
    emitidaEm: string | null;
    valeAte: string | null;
    numero: string | null;
  } | null;
  /** A certidão a que o arquivo responde: a que a pessoa abriu, ou a que ele achou. */
  certidao: CertidaoCurta | null;
  /** O arquivo é de outra: a certidão dele. */
  outra: CertidaoCurta | null;
  confere: Conferencia[];
};

export type CamposDaCertidao = {
  chave: string;
  emitidaEm: string;
  valeAte?: string;
  numero?: string;
  tipo?: TipoDeCertidao;
  cnpj?: string;
  resultado?: ResultadoLido;
};
export type SaidaDaCertidao = { certidao: CertidaoAberta; repetido: boolean };

// ─── As caixas ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Caixa = 'receita' | 'simples' | 'justica' | 'trabalho' | 'banco_central';
export type SituacaoDaCaixa = 'chegou' | 'pede' | 'falta_procuracao' | 'em_dia';
export type QuemOlha = 'presidente' | 'contador' | 'advogado';
export type ResultadoDaOlhada = 'nada' | 'abri' | 'outro_abre';

export type CaixaDaLista = {
  caixa: Caixa;
  nome: string;
  sistema: string;
  /** O do Banco Central é um relatório: não há mensagem, nem pior caso. */
  relatorio: boolean;
  situacao: SituacaoDaCaixa;
  quem: QuemOlha;
  quemNome: string | null;
  ultima: { dia: string; resultado: ResultadoDaOlhada | 'estranho'; prazo: string | null; quem: QuemOlha; nome: string | null } | null;
  piorCaso: string | null;
  diaSeguro: string | null;
  diaSeguroChegou: boolean;
  lembrete: string | null;
};
export type ListaDeCaixas = {
  hoje: string;
  procuracao: boolean;
  itens: CaixaDaLista[];
  total: number;
  contagens: Record<'todos' | SituacaoDaCaixa, number>;
  chegou: { caixa: Caixa; nome: string; faixa: Faixa }[];
  contador: Contador;
  advogado: Advogado | null;
};

export type ItemDoRelatorio = { especie: 'conta' | 'divida'; banco: string; tipo: string; desde: string | null; conhecida: boolean };
export type Tarefa = {
  id: string;
  origem: 'caixa' | 'publicacao';
  origemId: string;
  caixa: Caixa | null;
  titulo: string;
  prazo: string | null;
  responsavel: string | null;
  situacao: 'aberta' | 'feita';
  feitaEm: string | null;
  quemFez: string | null;
  versao: number;
  criadaEm: string;
};
export type CaixaAberta = CaixaDaLista & {
  hoje: string;
  faixa: Faixa;
  regra: string;
  sabe: string;
  recesso: string | null;
  porQueNaoAbre: string | null;
  comoOlhar: Caminho;
  resultados: string[];
  outroAbre: { quem: QuemOlha; nome: string | null } | null;
  tarefas: Tarefa[];
  historico: Acontecimento[];
  bancoCentral: {
    /** O dia em que a lista foi anotada. */
    listaDe: string | null;
    itens: ItemDoRelatorio[];
    guarda: string;
    passosDaDesconhecida: Passo[];
    protege: { ligadoEm: string | null; endereco: string };
    meses: number;
  } | null;
  contador: Contador;
  advogado: Advogado | null;
};
export type SaidaDaCaixa = { caixa: CaixaAberta; repetido: boolean };

// ─── O Diário ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SituacaoDaPublicacao = 'a_confirmar' | 'da_empresa' | 'nao_e';
export type SituacaoDaLeitura = 'completa' | 'nome_comum' | 'nao_li' | 'nunca_li' | 'sem_nomes' | 'desligada';

export type PublicacaoDaLista = {
  id: string;
  dia: string;
  tribunal: string;
  orgao: string | null;
  tipo: string | null;
  classe: string | null;
  processo: string | null;
  nomeAchado: string;
  porque: string;
  igual: boolean;
  situacao: SituacaoDaPublicacao;
  conhecida: boolean;
  herdada: boolean;
  motivo: string | null;
  decididaEm: string | null;
  quemDecidiu: string | null;
  advogadoEm: string | null;
  versao: number;
};
export type LeituraDoDiario = {
  ligado: boolean;
  nomes: string[];
  completaEm: string | null;
  lidaAte: string | null;
  proximaEm: string | null;
  falha: string | null;
  /** A lista vazia só quer dizer "nada achado" com `completa`. */
  situacao: SituacaoDaLeitura;
  nomesComuns: string[];
  frase: string;
};
export type ListaDoDiario = {
  hoje: string;
  leitura: LeituraDoDiario;
  cuidado: string;
  itens: PublicacaoDaLista[];
  total: number;
  contagens: Record<'todos' | SituacaoDaPublicacao, number>;
  pagina: number;
  paginas: number;
};
export type PublicacaoAberta = PublicacaoDaLista & {
  faixa: Faixa;
  trecho: string;
  nomesProcurados: string[];
  endereco: string | null;
  tarefa: Tarefa | null;
  outrasDoProcesso: number;
  cuidado: string;
  historico: Acontecimento[];
  advogado: Advogado | null;
};
export type SaidaDaPublicacao = { publicacao: PublicacaoAberta; repetido: boolean };

// ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ValoresDosAjustes = {
  folgaLonga: number;
  folgaCurta: number;
  modoFgts: Modo;
  modoEstado: Modo;
  modoCidade: Modo;
  quemReceita: QuemOlha;
  quemSimples: QuemOlha;
  quemJustica: QuemOlha;
  quemTrabalho: QuemOlha;
  domicilio: 'tem' | 'nao_tem' | 'nao_sei';
  respostaDoContador: boolean;
  diarioLigado: boolean;
  razaoSocial: string | null;
  fantasia: string | null;
  outroNome: string | null;
  bcMeses: number;
  bcProtegeEm: string | null;
};
export type RespostaDosAjustes = {
  versao: number;
  valores: ValoresDosAjustes;
  nomesDoCadastro: { razaoSocial: string | null; fantasia: string | null };
  nomesConfirmadosEm: string | null;
  advogado: { escritorio: string | null; whatsapp: string | null; email: string | null } | null;
  contador: Contador;
};
/** Só o que mudou vai. O nulo tira: o nome que não se procura, o contato do advogado. */
export type CorpoDosAjustes = Partial<Omit<ValoresDosAjustes, 'bcProtegeEm'>> & {
  bcProtege?: boolean;
  escritorio?: string | null;
  whatsapp?: string | null;
  email?: string | null;
};

// ─── As chamadas ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const seg = encodeURIComponent;
const ver = (caminho: string, consulta: Record<string, string | undefined> = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(consulta)) if (v) p.set(k, v);
  return pedir(`/governo/${caminho}${p.size ? `?${p.toString()}` : ''}`);
};
const mandar = (caminho: string, corpo: object = {}) => pedir(`/governo/${caminho}`, { method: 'POST', body: JSON.stringify(corpo) });
const comArquivo = (caminho: string, campos: Record<string, string | undefined>, arquivo: File) =>
  pedir(`/governo/${caminho}`, { method: 'POST', body: formulario(campos, arquivo) });

export const apiGoverno = {
  disponivel: (): Promise<{ disponivel: boolean }> => ver('disponivel'),
  pin: (): Promise<PinDaPagina> => ver('pin'),

  certidoes: (q: { busca?: string; loja?: string } = {}): Promise<ListaDeCertidoes> => ver('certidoes', q),
  certidao: (id: string): Promise<CertidaoAberta> => ver(`certidoes/${seg(id)}`),
  arquivo: (id: string, documentoId: string): Promise<Blob> => pedir(`/governo/certidoes/${seg(id)}/documentos/${seg(documentoId)}/arquivo`, {}, true),
  /** Lê o arquivo para preencher os campos. Nada é gravado. */
  lerCertidao: (arquivo: File, certidaoId?: string): Promise<CertidaoLida> => comArquivo('certidoes/ler', { certidaoId }, arquivo),
  enviar: (id: string, campos: CamposDaCertidao, arquivo: File): Promise<SaidaDaCertidao> => comArquivo(`certidoes/${seg(id)}/enviar`, campos, arquivo),
  apagarDocumento: (id: string, documentoId: string, corpo: { versao: number }): Promise<SaidaDaCertidao> =>
    mandar(`certidoes/${seg(id)}/documentos/${seg(documentoId)}/apagar`, corpo),
  tirando: (id: string, corpo: { versao: number; ate: string | null }): Promise<SaidaDaCertidao> => mandar(`certidoes/${seg(id)}/tirando`, corpo),
  modo: (id: string, corpo: { versao: number; modo: Modo }): Promise<SaidaDaCertidao> => mandar(`certidoes/${seg(id)}/modo`, corpo),
  liberar: (id: string, corpo: { versao: number; liberar: boolean }): Promise<SaidaDaCertidao> => mandar(`certidoes/${seg(id)}/liberar`, corpo),
  precisa: (id: string, corpo: { versao: number; precisa: boolean }): Promise<SaidaDaCertidao> => mandar(`certidoes/${seg(id)}/precisa`, corpo),
  naoSaiu: (id: string, corpo: { chave: string; dia: string; motivo: string; unidadeId?: string }): Promise<SaidaDaCertidao> =>
    mandar(`certidoes/${seg(id)}/pendencia`, corpo),
  resolvida: (id: string, pendenciaId: string): Promise<SaidaDaCertidao> => mandar(`certidoes/${seg(id)}/pendencia/${seg(pendenciaId)}/resolvida`),
  perguntarAoContador: (id: string): Promise<MensagemPronta> => mandar(`certidoes/${seg(id)}/contador`),
  marcarQuemDepende: (corpo: { chave: string; nome: string; ate: string; certidoes: string[] }): Promise<{ dependencia: Dependencia; repetido: boolean }> =>
    mandar('dependencias', corpo),
  naoDependeMais: (id: string, corpo: { versao: number }): Promise<{ id: string; encerrada: true; repetido: boolean }> =>
    mandar(`dependencias/${seg(id)}/encerrar`, corpo),

  caixas: (q: { situacao?: string; quem?: string; busca?: string } = {}): Promise<ListaDeCaixas> => ver('caixas', q),
  caixa: (caixa: Caixa): Promise<CaixaAberta> => ver(`caixas/${seg(caixa)}`),
  olhada: (caixa: Caixa, corpo: { chave: string; resultado: ResultadoDaOlhada; prazo?: string; quem?: QuemOlha }): Promise<SaidaDaCaixa> =>
    mandar(`caixas/${seg(caixa)}/olhada`, corpo),
  perguntarDaCaixa: (caixa: Caixa): Promise<MensagemPronta> => mandar(`caixas/${seg(caixa)}/perguntar`),
  relatorio: (corpo: { chave: string; resultado: 'nada' | 'estranho'; itens?: ItemDoRelatorio[] }): Promise<SaidaDaCaixa> =>
    mandar('banco-central/relatorio', corpo),

  diario: (q: { situacao?: string; busca?: string; dias?: string; pagina?: string } = {}): Promise<ListaDoDiario> => ver('diario', q),
  publicacao: (id: string): Promise<PublicacaoAberta> => ver(`diario/${seg(id)}`),
  daEmpresa: (id: string, corpo: { versao: number; mandarAoAdvogado: boolean }): Promise<SaidaDaPublicacao & { advogado: MensagemPronta | null; faltaAdvogado: boolean }> =>
    mandar(`diario/${seg(id)}/da-empresa`, corpo),
  naoE: (id: string, corpo: { versao: number; motivo: string }): Promise<SaidaDaPublicacao & { outras: number }> => mandar(`diario/${seg(id)}/nao-e`, corpo),
  perguntarDeNovo: (id: string, corpo: { versao: number }): Promise<SaidaDaPublicacao> => mandar(`diario/${seg(id)}/perguntar-de-novo`, corpo),
  aoAdvogado: (id: string): Promise<MensagemPronta> => mandar(`diario/${seg(id)}/advogado`),

  tarefas: (): Promise<{ hoje: string; itens: Tarefa[] }> => ver('tarefas'),
  feita: (id: string, corpo: { versao: number; feita: boolean }): Promise<{ tarefa: Tarefa | null; repetido: boolean }> => mandar(`tarefas/${seg(id)}/feita`, corpo),

  ajustes: (): Promise<RespostaDosAjustes> => ver('ajustes'),
  salvarAjustes: (corpo: CorpoDosAjustes & { versao: number; pin?: string }): Promise<RespostaDosAjustes> => mandar('ajustes', corpo),
};
