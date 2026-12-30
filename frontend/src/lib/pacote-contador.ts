// O PACOTE DO CONTADOR na tela (protótipo `mockups/regem-pacote-do-contador.html`, PC-1 a PC-13; mig 631; servidor em `backend/src/modules/pacote-contador`): o que a
// porta responde e as regras puras da tela, sem React e sem rede. Os tons, os filtros, o que falta em cada formulário e os corpos que vão à porta, só com os campos que
// ela lê.
//
// A situação de cada parte, o que falta, as contas e as frases saem do SERVIDOR: nada aqui decide de novo (V74). O que os dois lados precisam dizer igual é comparado por
// `npm run check:pacote-contador`.
import type { GuiaLida, GuiaMandada } from './agenda-obrigacoes';
import type { Tom } from './contas-a-pagar';
import { agoraNaLoja, hojeNaLoja } from './hoje-na-loja';
import type { PinDaPagina } from './mister-link';

// ─────────────────────────────── o que a porta responde ───────────────────────────────

/** Na ordem em que o pacote, a página do escritório e as pastas do arquivo mostram. */
export type ParteId = 'emitidas' | 'compra' | 'vendas' | 'bebida' | 'estoque' | 'areceber' | 'extrato' | 'ponto' | 'gorjeta' | 'equipe' | 'jornada';
export type Lado = 'fiscal' | 'folha';
export type Cuida = 'fiscal' | 'folha' | 'tudo';
export type Situacao = 'falta' | 'mudou' | 'pronta' | 'mandada' | 'recebida' | 'desligada';

export type OndeFica = { texto: string; rota: string };
export type Topo = { tom: 'ok' | 'ouro' | 'aviso' | 'info'; titulo: string; texto: string | null };
export type FaixaDoMes = Topo & { lista: { parte: ParteId; nome: string; texto: string }[] };

export type LinhaDaGaveta = {
  rotulo: string;
  /** Um texto do lado ou, no lugar dele, um valor em centavos. Nunca os dois. */
  valor: string | null;
  centavos: number | null;
  detalhe: string | null;
  marca: { tom: 'ok' | 'ouro' | 'aviso' | 'erro' | 'neutro'; texto: string } | null;
};
export type SecaoDaGaveta = { titulo: string; texto: string | null; linhas: LinhaDaGaveta[] };

export type ParaQuem = { id: string; nome: string; cuida: Cuida };
export type ParteNaLista = { id: ParteId; nome: string; vai: string[]; situacao: Situacao; rotulo: string; porque: string | null; para: ParaQuem[] };
export type LinhaDaCorrecao = { oQue: string; antes: string | null; depois: string | null; efeito: string | null };
export type Mudanca = LinhaDaCorrecao & { parte: ParteId; em: string };

type OMes = {
  mes: string;
  nome: string;
  situacao: 'primeira_vez' | 'falta' | 'pronto' | 'mandado';
  topo: string;
  lidoEm: string | null;
  faixas: FaixaDoMes[];
  partes: ParteNaLista[];
  /** Conta o que a busca e "Quem recebe" deixaram, seja qual for a situação escolhida. */
  contagens: Record<Situacao | 'todas', number>;
  /** O que mudou depois do envio e ainda não foi ao escritório. */
  mudou: Mudanca[];
};
/** Só a loja dele, e só o que falta: sem valor, sem contato e sem o envio. */
export type MesDoGerente = OMes & { quem: 'gerente' };

export type PessoaNoMandado = ParaQuem & {
  naLista: boolean;
  recebeu: string;
  abriu: { vezes: number; em: string } | null;
  confirmouEm: string | null;
  espera: 'mes' | 'correcao' | null;
  link: { situacao: 'vale' | 'venceu' | 'esgotou' | 'parou' | 'trocado'; valeAte: string; frase: string; pediuOutroEm: string | null; recado: string | null };
  /** Nulo: não há o que cobrar, ou ela não tem mais como abrir. */
  cobrar: { pode: boolean; porque: string | null; texto: string } | null;
  /** "Mandar outro link". Nulo: o contato dela não está conferido. */
  outro: { pedePin: boolean; partes: ParteId[]; frase: string } | null;
};
export type Pergunta = {
  id: string;
  pessoaId: string;
  nome: string;
  texto: string;
  em: string;
  resposta: string | null;
  respondidaEm: string | null;
  respondidaPor: string | null;
  versao: number;
};
export type SituacaoDoContato = 'conferido' | 'esperando' | 'venceu' | 'parou';
export type EnvioPrevisto = {
  quantas: number;
  /** "enviar 10": só no primeiro envio da empresa. */
  digite: string | null;
  pessoas: { id: string; nome: string; cuida: Cuida; partes: ParteId[]; frase: string; conferidoEm: string | null }[];
  esperando: { id: string; nome: string; situacao: SituacaoDoContato }[];
  valeAte: { dia: string; escrito: string };
  falta: { titulo: string; lista: FaixaDoMes['lista'] } | null;
  dica: string | null;
  naoLigadas: { parte: ParteId; nome: string; porque: string }[];
  semQuemReceba: { parte: ParteId; nome: string }[];
  impede: { code: 'SEM_QUEM_RECEBA' | 'SEM_CHAVE' | 'SEM_EMAIL' | 'SEM_WHATSAPP'; frase: string } | null;
  versao: string;
};
export type PedirAGerencia = {
  para: { lojaId: string; loja: string; gerentes: { id: string; nome: string }[]; itens: string[]; pedidoEm: string | null }[];
  comVoce: string | null;
};
/** O contador que a loja já tem no cadastro. `falta`: o que ele não tem lá, e a pessoa escreve aqui. */
export type Sugestao = { nome: string; email: string | null; finalDoWhatsapp: string | null; falta: ('email' | 'whatsapp')[]; marca: string };

export type Valor = { centavos: number; quantos: number };
export type LinhaDaSoma = {
  canal: string;
  nome: string;
  venda: Valor;
  notas: Valor;
  semNota: Valor;
  recebido: number;
  diferencaDaNota: number;
  diferencaDoRecebido: number;
};
export type ASoma = {
  venda: Valor;
  /** Nulo: a emissão de notas não está ligada, e não há com o que comparar. */
  notas: Valor | null;
  semNota: Valor | null;
  formas: { centavos: number; bate: boolean; diferenca: number };
  notaBate: boolean | null;
  diferencaDaNota: number | null;
  taxaDeServico: number;
  canais: LinhaDaSoma[];
};
export type MesDoPresidente = OMes & {
  quem: 'presidente';
  soma: ASoma | null;
  pin: PinDaPagina | null;
  primeiraVez: { sugestao: Sugestao | null } | null;
  envio: EnvioPrevisto | null;
  pedir: PedirAGerencia | null;
  mandado: {
    em: string;
    por: string | null;
    /** Até que dia o mês já foi comparado de novo. */
    vistoEm: string | null;
    pessoas: PessoaNoMandado[];
    /** Quem foi conferido depois do envio, e ainda não recebeu este mês. */
    faltaMandar: (ParaQuem & { partes: ParteId[]; frase: string })[];
  } | null;
  /** Com `para` vazio, falta alguém no escritório que cuide do que mudou. */
  correcao: { para: (ParaQuem & { novas: string | null })[]; versao: string } | null;
  perguntas: Pergunta[];
  avisos: { pessoaId: string; tom: 'erro' | 'aviso'; titulo: string; texto: string }[];
};
export type MesNaTela = MesDoPresidente | MesDoGerente;

export type ParteNaTela = {
  id: ParteId;
  nome: string;
  sub: string;
  situacao: Situacao;
  rotulo: string;
  topo: Topo;
  mudou: Mudanca[];
  secoes: SecaoDaGaveta[];
  faltas: { texto: string; onde: OndeFica | null }[];
  arquivos: { nome: string; detalhe: string }[];
  acao: { texto: string; onde: OndeFica } | null;
};
export type SemNotaNaTela = {
  mes: string;
  titulo: string;
  topo: Topo;
  grupos: { chave: string; motivo: string; lojaId: string; loja: string; vendas: number; centavos: number; fazer: string }[];
  onde: OndeFica;
  /** Uma a uma, em páginas. Nulo depois do envio: ali elas estão na relação das notas. */
  vendas: { loja: string; em: string; canal: string; centavos: number; motivo: string; nota: { serie: number; numero: number; codigo: string | null } | null }[] | null;
  pagina: number;
  paginas: number;
};

export type Mandado = { mes: string; frase: string; links: { pessoaId: string; nome: string; recado: string | null }[] };
export type Cobrada = { mes: string; frase: string; recado: string | null };
export type Pedida = { mes: string; frase: string; para: { lojaId: string; loja: string; gerentes: string[]; quantas: number }[] };
export type Respondida = { frase: string; pergunta: Pergunta };

export type FiltroDosMeses = 'todos' | 'a_mandar' | 'esperando' | 'recebido' | 'com_correcao';
export type MesNaLista = {
  mes: string;
  nome: string;
  situacao: 'a_mandar' | 'esperando' | 'recebido';
  comCorrecao: boolean;
  rotulo: string;
  mandadoEm: string | null;
  mudou: string | null;
};
export type MesesNaTela = {
  faixa: FaixaDoMes | null;
  vazio: { mes: string; titulo: string; texto: string } | null;
  meses: MesNaLista[];
  contagens: Record<FiltroDosMeses, number>;
};
export type MesPorDentro = {
  mes: string;
  nome: string;
  sub: string;
  situacao: MesNaLista['situacao'];
  topo: Topo;
  quem: { id: string; nome: string; cuida: Cuida; naLista: boolean; recebeu: string; confirmou: boolean; frase: string; dica: string | null }[];
  correcoes: { numero: number; em: string; linhas: LinhaDaCorrecao[]; frase: string }[];
  partes: { id: ParteId; nome: string; vai: string[] }[];
  copia: { tem: boolean; semArquivo: string | null };
  trilha: { em: string; frase: string }[];
};

export type PessoaNaTela = {
  id: string;
  nome: string;
  cuida: Cuida;
  recebe: string;
  email: string;
  finalDoWhatsapp: string;
  situacao: SituacaoDoContato;
  conferidoEm: string | null;
  esperaAte: string | null;
  codigos: { canal: 'email' | 'whatsapp'; situacao: 'na_fila' | 'mandando' | 'mandado' | 'nao_se_sabe' | 'desistiu'; frase: string | null }[];
  doCadastro: boolean;
  versao: number;
};
/** `antigo`: o aviso ao endereço que deixou de valer. Nulo: não havia ninguém para avisar. */
export type RespostaDaPessoa = { pessoa: PessoaNaTela; frase: string; antigo: 'avisado' | 'ainda_nao' | null };
export type AjustesGravados = {
  compra: boolean;
  bebida: boolean;
  extrato: boolean;
  ponto: boolean;
  regime: 'nao_sei' | 'caixa' | 'competencia';
  diaDeMontar: number;
  cobranca: '3_e_7' | '5' | 'nunca';
  pedirGerencia: boolean;
  guias: boolean;
  validade: number;
  versao: number;
};
export type AjustesNaTela = {
  ajustes: AjustesGravados;
  pessoas: PessoaNaTela[];
  sugestao: Sugestao | null;
  canais: { email: boolean; whatsapp: 'cloud' | 'qr' | 'sem_whatsapp' };
  pin: PinDaPagina;
  mudou: { por: string | null; em: string } | null;
};

// ─── A página do escritório (`/k/<endereço>`), e o "Ver como o contador vê" ───

export type CodigoNaPagina = { saiu: boolean; frase: string | null; oi: { link: string; numero: string } | null };
/** O contato novo, que ainda não digitou os dois códigos. */
export type ConferenciaNaPagina = { tipo: 'contato'; empresa: string; nome: string; finalDoWhatsapp: string; valeAte: string; restam: number; codigo: CodigoNaPagina };
export type LinkNaPagina = {
  tipo: 'mes';
  estado: 'codigo' | 'venceu' | 'esgotou' | 'parou' | 'trocado';
  empresa: string;
  mes: string;
  topo: string;
  titulo: string;
  texto: string;
  final: string | null;
  outro: { pode: boolean; feito: boolean };
};
/** `id` nulo: a prévia do presidente, de onde não se baixa. */
export type ArquivoNaPagina = { id: string | null; parte: string; nome: string; detalhe: string; bytes: number | null; refeitoEm: string | null };
export type PaginaDoEscritorio = {
  empresa: string;
  mes: string;
  topo: string;
  valeAte: string;
  faixas: Topo[];
  correcoes: { numero: number; em: string; confirmouEm: string | null; linhas: LinhaDaCorrecao[] }[];
  partes: { id: ParteId; nome: string; faltas: string[] }[];
  naoVao: string | null;
  arquivos: ArquivoNaPagina[];
  avisos: string[];
  recibo: { rotulo: 'Recebi' | 'Recebi a correção' | null; confirmouEm: string | null };
  perguntas: { texto: string; em: string; resposta: string | null; respondidaEm: string | null }[];
  /** "Mandar as guias de volta". Nulo: a loja não recebe por aqui. */
  deVolta: DeVolta | null;
};
export type PaginaAberta = { tipo: 'mes'; estado: 'aberta'; pagina: PaginaDoEscritorio };
/** `sessao` volta em cada pedido, no cabeçalho. Ela mora só na memória da aba. */
export type Aberta = { sessao: string; ate: string; pagina: PaginaDoEscritorio };
export type Anotado = { frase: string; pagina: PaginaDoEscritorio };

// ─── O que o escritório manda de volta (PC-11; mig 643) ───

export type TipoDaVolta = 'guia' | 'contracheques';
export type DeVolta = {
  /** "O DAS de dezembro. Vence em 20/01." */
  espera: string;
  /** Com um só, a página não pergunta o que é. */
  tipos: { tipo: TipoDaVolta; nome: string }[];
  /** Para quem manda os dois: onde vai o contracheque, e quem o vê. */
  dica: string | null;
  porVez: number;
  megas: number;
  /** O que esta pessoa já mandou, do mais novo para o mais antigo. Nunca "lançada" nem "paga": isso é da loja. */
  jaChegou: { nome: string; em: string; situacao: 'chegou' | 'conferida' | 'devolvida'; frase: string }[];
};
/** O que houve com cada arquivo, na ordem em que foram escolhidos. */
export type Entregue = { nome: string; chegou: boolean; frase: string };
export type Entregou = { frase: string; arquivos: Entregue[]; pagina: PaginaDoEscritorio };

/** O que chegou, na mesa do presidente. Nada disto o gerente recebe. */
export type VoltaParaConferir = {
  id: string;
  versao: number;
  tipo: TipoDaVolta;
  nome: string;
  tamanho: string;
  quem: string;
  mes: string;
  /** Quem mandou, quando e pela página de que mês. */
  frase: string;
  situacao: 'a_conferir' | 'conferida' | 'recusada';
  /** Até quando fica guardado. `perto`: faltam poucos dias. */
  sai: { dia: string; texto: string; perto: boolean } | null;
  motivo: string | null;
};
export type OQueChegou = {
  /** `false`: a agenda de impostos não está ligada, e a guia só se baixa. */
  confere: boolean;
  guias: VoltaParaConferir[];
  contracheques: VoltaParaConferir[];
};
export type GuiaAberta = {
  volta: VoltaParaConferir;
  lida: GuiaLida;
  /** Era papel de saúde, e o arquivo já saiu do Regem. */
  apagou: boolean;
  /** Não é uma guia, e quem mandou também cuida da folha: o que acontece se ele for guardado com os contracheques. Nulo: não se oferece. */
  daFolha: string | null;
};
export type Conferida = { frase: string; guia: GuiaMandada; chegou: OQueChegou };
export type Mexida = { frase: string; chegou: OQueChegou };

/** `desfeito`: a loja cancelou o papel, e não há outro para pedir. */
export type EstadoDoPapel = LinkNaPagina['estado'] | 'desfeito';
/** O papel que a loja mandou fora do pacote do mês (mig 642). Antes do código, só de que loja veio. */
export type LinkDoPapel = Omit<LinkNaPagina, 'tipo' | 'mes' | 'estado'> & { tipo: 'avulso'; estado: EstadoDoPapel };
export type PapelNaPagina = {
  empresa: string;
  topo: string;
  valeAte: string;
  /** Até quando resolver e, depois do toque, a confirmação. */
  faixas: Topo[];
  titulo: string;
  /** De outra pessoa: só como texto, com as quebras de linha dela. */
  texto: string;
  /** O arquivo que a loja mandou junto, quando há (a pasta da fiscalização): baixa pela mesma porta dos arquivos do mês. */
  arquivo: { id: string; nome: string; bytes: number } | null;
  mandado: string;
  recibo: { rotulo: 'Recebi' | null; confirmouEm: string | null };
};
export type PapelAberto = { tipo: 'avulso'; estado: 'aberta'; papel: PapelNaPagina };
export type AbertaComPapel = { sessao: string; ate: string; papel: PapelNaPagina };
export type AnotadoNoPapel = { frase: string; papel: PapelNaPagina };

export type NaPagina = ConferenciaNaPagina | LinkNaPagina | PaginaAberta | LinkDoPapel | PapelAberto;
/** O que o código e o "Recebi" devolvem vira a página aberta: o mês, ou o papel. */
export const abertaCom = (r: { pagina: PaginaDoEscritorio } | { papel: PapelNaPagina }): PaginaAberta | PapelAberto =>
  'papel' in r ? { tipo: 'avulso', estado: 'aberta', papel: r.papel } : { tipo: 'mes', estado: 'aberta', pagina: r.pagina };

// ─────────────────────────────── a porta ───────────────────────────────

/** A aba só existe com a chave ligada neste ambiente. O que não for a resposta dela não liga nada. */
export const pacoteLigado = (r: unknown): boolean => (r as { disponivel?: unknown } | null | undefined)?.disponivel === true;

/** O que a leitura trouxe é mesmo o que chegou do escritório? O bloco mora em telas de outros assuntos, e fora do formato ele não aparece (ERR-2062). */
export const ehOQueChegou = (r: unknown): r is OQueChegou => {
  const x = r as Partial<OQueChegou> | null | undefined;
  return typeof x?.confere === 'boolean' && Array.isArray(x.guias) && Array.isArray(x.contracheques);
};
/** O que se abre e se baixa é sempre um PDF: a foto vira um antes de ser guardada. */
export const nomeDoPdf = (nome: string): string => (/\.pdf$/i.test(nome) ? nome : `${nome.replace(/\.(jpe?g|png)$/i, '')}.pdf`);
/** O nome do arquivo para mostrar: o comprido perde o meio, porque é o fim que costuma dizer o mês. O inteiro vai no `title` e no rótulo dos botões. */
export const nomeQueCabe = (nome: string): string => (nome.length <= 36 ? nome : `${nome.slice(0, 19).trimEnd()}…${nome.slice(-15).trimStart()}`);
/** As guias que ainda esperam por ele. As devolvidas continuam guardadas, e não pedem nada. */
export const aConferir = (v: readonly VoltaParaConferir[]): VoltaParaConferir[] => v.filter((x) => x.situacao === 'a_conferir');

// ─────────────────────────────── os tons e os filtros ───────────────────────────────

export const TOM_DA_FAIXA: Record<Topo['tom'], Tom> = { ok: 'ok', ouro: 'aviso', aviso: 'aviso', info: 'info' };
export const TOM_DA_MARCA: Record<'ok' | 'ouro' | 'aviso' | 'erro' | 'neutro', Tom> = { ok: 'ok', ouro: 'aviso', aviso: 'aviso', erro: 'critico', neutro: 'neutro' };
export const TOM_DA_SITUACAO: Record<Situacao, Tom> = { falta: 'aviso', mudou: 'aviso', pronta: 'ok', mandada: 'info', recebida: 'ok', desligada: 'neutro' };

/** Na ordem da porta. A situação sem nenhuma parte some do filtro. */
export const SITUACOES: readonly { situacao: Situacao; rotulo: string; tom?: 'aviso' }[] = [
  { situacao: 'falta', rotulo: 'Falta alguma coisa', tom: 'aviso' },
  { situacao: 'mudou', rotulo: 'Mudou depois', tom: 'aviso' },
  { situacao: 'pronta', rotulo: 'Prontas' },
  { situacao: 'mandada', rotulo: 'Mandadas' },
  { situacao: 'recebida', rotulo: 'Recebidas' },
  { situacao: 'desligada', rotulo: 'Ainda não ligadas' },
];
export const MESES: readonly { filtro: FiltroDosMeses; rotulo: string }[] = [
  { filtro: 'todos', rotulo: 'Todos' },
  { filtro: 'a_mandar', rotulo: 'A mandar' },
  { filtro: 'esperando', rotulo: 'Esperando' },
  { filtro: 'recebido', rotulo: 'Recebidos' },
  { filtro: 'com_correcao', rotulo: 'Com correção' },
];

export type FiltroDoMes = { situacao: Situacao | ''; busca: string; lado: Lado | '' };
export const SEM_FILTRO: FiltroDoMes = { situacao: '', busca: '', lado: '' };
export const comFiltro = (f: FiltroDoMes): boolean => !!(f.situacao || f.busca.trim() || f.lado);

/** O filtro "Quem recebe": o lado, com o nome de quem cuida só dele. Quem recebe tudo já está em "Para todos do escritório". */
export function opcoesDeQuemRecebe(pessoas: readonly { nome: string; cuida: Cuida }[]): { v: Lado; rotulo: string }[] {
  const rotulo = (lado: Lado, semNinguem: string): string => {
    const nomes = pessoas.filter((q) => q.cuida === lado).map((q) => q.nome);
    return nomes.length ? `${emLista(nomes)}, ${lado}` : semNinguem;
  };
  return [
    { v: 'fiscal', rotulo: rotulo('fiscal', 'Notas, vendas e banco') },
    { v: 'folha', rotulo: rotulo('folha', 'Folha e equipe') },
  ];
}

// ─────────────────────────────── as palavras de um dia e de uma lista ───────────────────────────────

const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "segunda, 04/01", com o ano quando não é o de hoje: as mesmas palavras das frases do servidor. */
export const diaEscrito = (dia: string, hoje: string): string =>
  `${DIAS_DA_SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${dia.slice(8, 10)}/${dia.slice(5, 7)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
/** "segunda, 04/01, às 09:00", no relógio da loja. */
export function quandoFoi(em: string, hoje: string): string {
  const instante = new Date(em);
  return `${diaEscrito(hojeNaLoja(instante), hoje)}, às ${agoraNaLoja(instante).slice(11)}`;
}
export const quantos = (n: number, um: string, varios: string): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
/** "a", "a e b", "a, b e c". */
export const emLista = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
/** "dezembro", de "Dezembro de 2026". */
export const soOMes = (nome: string): string => (nome.split(' ')[0] ?? '').toLowerCase();

/** Como chamar cada pessoa num botão: o primeiro nome; o nome inteiro, quando outra da lista tem o mesmo primeiro nome. */
export function comoChamarCada(pessoas: readonly { id: string; nome: string }[]): (id: string) => string {
  const primeiro = (nome: string): string => nome.trim().split(/\s+/)[0] ?? '';
  const igual = (nome: string): string => primeiro(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nomes = new Map(pessoas.map((p) => [p.id, p.nome]));
  return (id) => {
    const nome = nomes.get(id) ?? '';
    return [...nomes].some(([outra, dela]) => outra !== id && igual(dela) === igual(nome)) ? nome.trim() : primeiro(nome);
  };
}

/** A largura da barra de um canal, em porcentagem do maior. */
export const larguraDaBarra = (valor: number, maior: number): number => (maior > 0 ? Math.round((Math.max(valor, 0) / maior) * 1000) / 10 : 0);

// ─────────────────────────────── o PIN e o "enviar 10" ───────────────────────────────

/** O que a pessoa escreveu confere com o "enviar 10" da tela? Maiúscula e espaço a mais não atrapalham. */
export function confereOEnviar(escrito: string, digite: string): boolean {
  const m = /^\s*enviar\s+(\d{1,4})\s*$/i.exec(escrito);
  return !!m && `enviar ${Number(m[1])}` === digite;
}

/** O que a tela mostrava já não é o de agora: ela lê de novo, e a pessoa confere antes de repetir. */
const JA_E_OUTRO = ['MUDOU', 'JA_MANDADO', 'NADA_MUDOU', 'MUDOU_DEPOIS', 'AINDA_NAO_FOI', 'CHAVE_USADA', 'NADA_A_PEDIR', 'NADA_A_COBRAR', 'JA_COBROU_HOJE', 'LINK_PARADO', 'JA_CONFERIDO', 'PESSOA_NAO_ENCONTRADA', 'PERGUNTA_NAO_ENCONTRADA', 'SEM_CADASTRO', 'ARQUIVO_NAO_ENCONTRADO', 'ARQUIVO_APAGADO', 'JA_CONFERIDA'];
export const pedeReler = (code: string | undefined): boolean => !!code && JA_E_OUTRO.includes(code);

// ─────────────────────────────── quem recebe ───────────────────────────────

/** Ao lado do nome de quem recebe. */
export const DO_QUE_CUIDA: Record<Cuida, string> = { fiscal: 'fiscal', folha: 'folha', tudo: 'fiscal e folha' };
export const CUIDAS: readonly { v: Cuida; rotulo: string }[] = [
  { v: 'fiscal', rotulo: 'Notas, vendas e banco' },
  { v: 'folha', rotulo: 'Folha e equipe' },
  { v: 'tudo', rotulo: 'Tudo' },
];
/** Quantas pessoas do escritório cabem na lista. */
export const PESSOAS_NO_MAXIMO = 5;

export type FormularioDaPessoa = { nome: string; cuida: Cuida; email: string; whatsapp: string };
export type CampoDaPessoa = 'nome' | 'email' | 'whatsapp';
export const LIMITES = { nome: 80, email: 160, whatsapp: 30, busca: 60, cobranca: 600, resposta: 1000, pergunta: 1000, motivo: 300 } as const;

const EMAIL = /^[^\s@<>,;:"'?&#%]+@[^\s@<>,;:"'?&#%]+\.[^\s@<>,;:"'?&#%]+$/;
/** As mesmas conferências da porta, para dizer o que falta antes de pedir o PIN. Nulo: está certo. */
const PROBLEMA: Record<CampoDaPessoa, (v: string) => string | null> = {
  nome: (v) => (v.trim().length < 2 ? 'Escreva o nome da pessoa.' : null),
  email: (v) => (EMAIL.test(v.trim()) && v.trim().length >= 6 && v.trim().length <= LIMITES.email ? null : 'Confira o e-mail.'),
  whatsapp: (v) => (ehWhatsapp(v) ? null : 'Confira o WhatsApp, com o DDD.'),
};
/** Com DDD, com ou sem o 55. O de outro país vem com o "+" na frente. */
function ehWhatsapp(v: string): boolean {
  const numeros = v.replace(/\D/g, '').replace(/^0+/, '');
  if (v.trim().startsWith('+')) return numeros.length >= 10 && numeros.length <= 15;
  return numeros.length === 10 || numeros.length === 11 || ((numeros.length === 12 || numeros.length === 13) && numeros.startsWith('55'));
}
export const problemaDoCampo = (campo: CampoDaPessoa, v: string): string | null => PROBLEMA[campo](v);
export const formularioCompleto = (f: FormularioDaPessoa, campos: readonly CampoDaPessoa[]): boolean => campos.every((c) => !PROBLEMA[c](f[c]));

/** Os campos que a pessoa escreve: do contador do cadastro, só o que ele não tem lá. */
export const camposDaPessoa = (sugestao: Sugestao | null): readonly CampoDaPessoa[] => (sugestao ? sugestao.falta : ['nome', 'email', 'whatsapp']);

export function corpoDaPessoaNova(f: FormularioDaPessoa, sugestao: Sugestao | null, chave: string, pin: string) {
  const escritos = Object.fromEntries(camposDaPessoa(sugestao).map((c) => [c, f[c].trim()])) as Partial<Record<CampoDaPessoa, string>>;
  return { chave, cuida: f.cuida, ...escritos, ...(sugestao ? { cadastro: sugestao.marca } : {}), pin };
}

/** O que a pessoa mudou no formulário. O WhatsApp começa em branco, e em branco fica o de hoje. */
export function oQueMudou(p: PessoaNaTela, f: FormularioDaPessoa): Partial<FormularioDaPessoa> {
  return {
    ...(f.nome.trim() !== p.nome ? { nome: f.nome.trim() } : {}),
    ...(f.cuida !== p.cuida ? { cuida: f.cuida } : {}),
    ...(f.email.trim().toLowerCase() !== p.email ? { email: f.email.trim() } : {}),
    ...(f.whatsapp.trim() ? { whatsapp: f.whatsapp.trim() } : {}),
  };
}
/** O nome se corrige sem o PIN; para onde o pacote vai e o que a pessoa abre, só com ele. */
export const pedeOPin = (mudou: Partial<FormularioDaPessoa>): boolean => 'cuida' in mudou || 'email' in mudou || 'whatsapp' in mudou;
export const corpoDaMudanca = (p: PessoaNaTela, f: FormularioDaPessoa, pin: string) => {
  const mudou = oQueMudou(p, f);
  return { versao: p.versao, ...mudou, ...(pedeOPin(mudou) ? { pin } : {}) };
};

// ─────────────────────────────── os arquivos que o escritório escolhe ───────────────────────────────

export type ArquivoEscolhido = { name: string; size: number; type: string };
/** O que o seletor do aparelho oferece. Quem decide pelo conteúdo é o servidor. */
export const ACEITA_DE_VOLTA = 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png';
const SERVE = /\.(pdf|jpe?g|png)$/i;
const TIPOS_QUE_SERVEM = ['application/pdf', 'image/jpeg', 'image/png'];
const oMesmo = (a: ArquivoEscolhido, b: ArquivoEscolhido): boolean => a.name === b.name && a.size === b.size;

/** Os que já estavam escolhidos mais os de agora, com o que ficou de fora e por quê. Um arquivo que não serve não derruba os outros. */
export function juntarArquivos<T extends ArquivoEscolhido>(ja: readonly T[], novos: readonly T[], d: Pick<DeVolta, 'porVez' | 'megas'>): { arquivos: T[]; fora: string[] } {
  const arquivos = [...ja];
  const fora: string[] = [];
  let semVaga = 0;
  for (const a of novos) {
    if (arquivos.some((x) => oMesmo(x, a))) continue;
    if (!TIPOS_QUE_SERVEM.includes(a.type) && !SERVE.test(a.name)) fora.push(`${a.name}: mande em PDF, JPG ou PNG.`);
    else if (!a.size) fora.push(`${a.name}: o arquivo está vazio.`);
    else if (a.size > d.megas * 1024 * 1024) fora.push(`${a.name}: passa de ${d.megas} MB. Mande um menor.`);
    else if (arquivos.length >= d.porVez) semVaga++;
    else arquivos.push(a);
  }
  if (semVaga) fora.push(`São até ${d.porVez} arquivos por vez. Mande estes, e depois ${semVaga === 1 ? 'o que ficou de fora' : `os ${semVaga} que ficaram de fora`}.`);
  return { arquivos, fora };
}

// ─────────────────────────────── os ajustes ───────────────────────────────

export const DIAS_DE_MONTAR = [
  { v: '1', rotulo: 'No dia 1º' },
  { v: '2', rotulo: 'No dia 2' },
  { v: '3', rotulo: 'No dia 3' },
];
export const COBRANCAS: { v: AjustesGravados['cobranca']; rotulo: string }[] = [
  { v: '3_e_7', rotulo: 'Em 3 e em 7 dias' },
  { v: '5', rotulo: 'Só em 5 dias' },
  { v: 'nunca', rotulo: 'Não cobrar' },
];
export const REGIMES: { v: AjustesGravados['regime']; rotulo: string }[] = [
  { v: 'nao_sei', rotulo: 'Ainda não sei' },
  { v: 'caixa', rotulo: 'Regime de caixa' },
  { v: 'competencia', rotulo: 'Regime de competência' },
];
export const VALIDADES = [
  { v: '3', rotulo: '3 dias' },
  { v: '7', rotulo: '7 dias' },
  { v: '15', rotulo: '15 dias' },
];

/** Os ajustes como o formulário os mostra: o número vira o texto da opção. */
export type ValoresDosAjustes = Omit<AjustesGravados, 'versao' | 'diaDeMontar' | 'validade'> & { diaDeMontar: string; validade: string };
export function valoresDosAjustes({ versao: _, ...a }: AjustesGravados): ValoresDosAjustes {
  return { ...a, diaDeMontar: String(a.diaDeMontar), validade: String(a.validade) };
}
/** Só o que mudou vai à porta, com a versão que a pessoa viu. */
export const corpoDosAjustes = (versao: number, mexidos: Partial<ValoresDosAjustes>) => {
  const { diaDeMontar, validade, ...resto } = mexidos;
  return { versao, ...resto, ...(diaDeMontar ? { diaDeMontar: Number(diaDeMontar) } : {}), ...(validade ? { validade: Number(validade) } : {}) };
};
