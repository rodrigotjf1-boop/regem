// SE VAZAR, na tela (fase CD3; protótipo `mockups/regem-dados-da-loja.html`, aba "Vazou", CD-11 e CD-12; mig 634): os formatos que o servidor devolve,
// as listas dos formulários e as contas sem tela. A faixa, os passos, os prazos, as perguntas e a decisão vêm prontos do servidor, e a resposta da
// gerência já vem sem o que é do presidente (CD-13). O `check:dados-da-loja` compara as listas e os corpos daqui com os do servidor.
import { maisDias, type FaixaDoPedido, type Guardado, type LinhaDeDados, type LinhaMarcada, type TomDoServidor } from './dados-da-loja';

// ── as escolhas ──────────────────────────────────────────────────────────────

export type OQueHouve = 'aparelho' | 'whatsapp' | 'pessoa_errada' | 'outro';
export const O_QUE_HOUVE: readonly { v: OQueHouve; rotulo: string }[] = [
  { v: 'aparelho', rotulo: 'Celular, tablet ou computador da loja' },
  { v: 'whatsapp', rotulo: 'WhatsApp da loja clonado' },
  { v: 'pessoa_errada', rotulo: 'Dado mandado à pessoa errada' },
  { v: 'outro', rotulo: 'Outra coisa' },
];
export type Aparelho = 'celular' | 'tablet' | 'computador';
export const APARELHOS: readonly { v: Aparelho; rotulo: string }[] = [
  { v: 'celular', rotulo: 'Celular' },
  { v: 'tablet', rotulo: 'Tablet' },
  { v: 'computador', rotulo: 'Computador' },
];
export type Como = 'furtado' | 'perdido';
export const COMOS: readonly { v: Como; rotulo: string }[] = [
  { v: 'furtado', rotulo: 'Furtado ou roubado' },
  { v: 'perdido', rotulo: 'Perdido' },
];
export type GrupoDeDado = 'clientes' | 'conversas' | 'equipe' | 'candidatos' | 'notas';
export const GRUPOS: readonly { v: GrupoDeDado; rotulo: string }[] = [
  { v: 'clientes', rotulo: 'Clientes' },
  { v: 'conversas', rotulo: 'Conversas do WhatsApp' },
  { v: 'equipe', rotulo: 'Quem trabalha na loja' },
  { v: 'candidatos', rotulo: 'Candidatos' },
  { v: 'notas', rotulo: 'Notas com CPF' },
];
export type AvisouPor = 'whatsapp' | 'email' | 'telefone' | 'pessoalmente' | 'varios';
export const AVISOU_POR: readonly { v: AvisouPor; rotulo: string }[] = [
  { v: 'whatsapp', rotulo: 'Pelo WhatsApp' },
  { v: 'email', rotulo: 'Por e-mail' },
  { v: 'telefone', rotulo: 'Por telefone' },
  { v: 'pessoalmente', rotulo: 'Pessoalmente' },
  { v: 'varios', rotulo: 'Por mais de um caminho' },
];

// ── o que o servidor devolve ─────────────────────────────────────────────────

/** Agora, no relógio de uma loja. */
export interface AgoraNaLoja { hoje: string; hora: string }
export interface LojaDosCasos extends AgoraNaLoja { id: string; nome: string }
export interface CasoNaLista { id: string; numero: number; titulo: string; loja: string | null; quando: string; pede: string; tom: TomDoServidor }
export interface ListaDeCasos { papel: 'presidente' | 'gerente'; lojas: LojaDosCasos[]; casos: CasoNaLista[] }
/** O que cada caso pede, em Pedidos: o nome dele e a frase. */
export interface CasoEmPedidos { id: string; nome: string; texto: string }

export interface PessoaDoCaso { id: string; nome: string; detalhe: string; voce: boolean }
export interface AparelhoDaLoja { id: string; nome: string; tipo: string; detalhe: string }
export interface OpcoesDoCaso extends AgoraNaLoja {
  lojaId: string;
  equipe: PessoaDoCaso[];
  /** Vazio também para quem não abre os aparelhos da loja. */
  aparelhos: AparelhoDaLoja[];
  /** O Mister avisa o presidente quando este caso for aberto? Nulo: quem abre é ele. */
  avisa: boolean | null;
}

/** Os passos do Regem, que só contam como feitos quando o banco mostra, e os que a loja marca à mão. */
export type PassoDoRegem = 'sessoes' | 'aparelho' | 'pins';
export type PassoDaLoja = 'whatsapp' | 'chip' | 'senhas' | 'boletim' | 'aparelhos_ligados' | 'duas_etapas' | 'operadora' | 'pedir_apagar' | 'tirar_acesso' | 'parar';
export interface PassoNaTela {
  id: PassoDoRegem | PassoDaLoja | 'equipe';
  titulo: string;
  texto: string;
  feito: boolean;
  tom: TomDoServidor;
  marca: string;
  /** Nulo: esta pessoa não tem o que fazer neste passo. */
  botao: string | null;
  primeiro: boolean;
  /** Marcado pela loja: dá para desfazer. */
  desfaz: boolean;
}
export interface PrazoNaTela extends LinhaMarcada { botao: 'dms' | null }
export interface OQueTinha extends LinhaMarcada { botao: 'fotos' | 'corrigir' | null }

export type PerguntaId = 'prejudicar' | 'saude' | 'senha' | 'muita_gente' | 'idade' | 'cartao' | 'abriu';
export type Resposta = 'sim' | 'nao';
export interface PerguntaNaTela extends LinhaMarcada { id: PerguntaId; resposta: Resposta | null }

export type AcaoDoCaso = 'advogado' | 'rascunhos' | 'avisei' | 'nao_avisar' | 'responder' | 'declarei' | 'completei' | 'registro' | 'corrigir' | 'dms';
/** Estas ficam no quadro delas, ao lado da pergunta e do prazo. As outras vão no pé do caso, a principal na frente. */
const NO_QUADRO: readonly AcaoDoCaso[] = ['responder', 'dms'];
export const acoesDoPeDoCaso = (acoes: readonly AcaoDoCaso[]): AcaoDoCaso[] => acoes.filter((a) => !NO_QUADRO.includes(a));

export interface Rascunho { id: string; para: string; texto: string }
export interface AnexoDoCaso { id: string; tipo: 'boletim' | 'aviso' | 'declaracao'; quando: string }
export interface EnvioDoCaso { id: string; para: 'dms' | 'advogado'; porOnde: 'email' | 'whatsapp'; situacao: 'mandando' | 'mandado' | 'nao_saiu' | 'nao_sei' | 'aberto'; quando: string }
/** Os fatos como estão, para "Corrigir". */
export interface FatosDoCaso {
  oQue: OQueHouve;
  aparelho: Aparelho | null;
  como: Como | null;
  lojaId: string | null;
  foiDia: string | null;
  foiHora: string | null;
  soubeDia: string;
  soubeHora: string;
  descricao: string | null;
  usavaId: string | null;
  equipamentoId: string | null;
  whatsappNele: boolean | null;
  dados: GrupoDeDado[];
  quantas: number | null;
}

interface DoCasoNaTela {
  id: string;
  numero: number;
  versao: number;
  titulo: string;
  cabeca: string;
  faixa: FaixaDoPedido;
  passos: PassoNaTela[];
  /** Tinha foto de cliente nele? Nulo em `tem`: ninguém disse. Só existe quando um aparelho sumiu. */
  fotos: { tem: boolean | null } | null;
  quemUsava: { nome: string; voce: boolean } | null;
  aparelho: { nome: string; tipo: string } | null;
  anexos: AnexoDoCaso[];
  /** `desde`: o primeiro dia que "Já fiz" aceita. */
  dias: AgoraNaLoja & { desde: string };
}
/** A gerência recebe só os passos. O prazo, o que estava nele, as perguntas, a decisão e os rascunhos não vêm (CD-13). */
export interface CasoDaGerencia extends DoCasoNaTela { papel: 'gerente' }
export interface CasoDoPresidente extends DoCasoNaTela {
  papel: 'presidente';
  situacao: 'decidir' | 'avisar' | 'completar' | 'guardado';
  prazos: PrazoNaTela[];
  dica: string | null;
  tinha: { titulo: string; itens: OQueTinha[] };
  perguntas: PerguntaNaTela[];
  dicaDasPerguntas: string;
  /** Vazio enquanto falta decidir. */
  decisao: LinhaDeDados[];
  acoes: AcaoDoCaso[];
  rascunhos: Rascunho[];
  advogado: { nome: string | null; email: boolean; whatsapp: boolean } | null;
  aoAdvogado: string;
  aDms: LinhaDeDados[];
  envios: EnvioDoCaso[];
  aconteceu: { quando: string; texto: string }[];
  /** O primeiro dia que cada diálogo aceita. */
  marcos: { soube: string; pessoas: string | null; anpd: string | null };
  fatos: FatosDoCaso;
}
export type CasoNaTela = CasoDaGerencia | CasoDoPresidente;

/** O que saiu da loja por aqui. `aberto`: a conversa abriu no WhatsApp de quem clicou, e quem manda é ele. */
export interface Mandado extends Guardado {
  situacao: 'mandado' | 'nao_saiu' | 'nao_sei' | 'aberto';
  link?: string;
  /** Os rascunhos não couberam no endereço do WhatsApp. */
  semRascunhos?: boolean;
}
/** Quem ajuda a decidir. `visto` volta como veio, junto com a mudança. */
export interface ContatoDoAdvogado { escritorio: string | null; whatsapp: string | null; email: string | null; visto: string }

// ── "Sumiu ou vazou" e "Corrigir o caso" ─────────────────────────────────────

/** Ninguém entrava no Regem nele, ou ninguém sabe: o caso segue sem essa resposta. */
export const NINGUEM = 'ninguem';
export type SimNaoOuNaoSei = 'sim' | 'nao' | 'nao_sei';
export interface FormDoCaso {
  lojaId: string;
  oQue: OQueHouve | null;
  aparelho: Aparelho | null;
  como: Como | null;
  descricao: string;
  soubeDia: string;
  soubeHora: string;
  foiDia: string;
  foiHora: string;
  /** Vazio: falta escolher. É por essa pessoa que o Regem sai do aparelho. */
  usavaId: string;
  equipamentoId: string;
  whatsappNele: SimNaoOuNaoSei;
  dados: GrupoDeDado[];
  quantas: string;
}
export type CampoDoCaso = 'lojaId' | 'oQue' | 'aparelho' | 'como' | 'descricao' | 'soube' | 'foi' | 'usavaId' | 'quantas';

export const casoEmBranco = (lojas: readonly { id: string }[]): FormDoCaso => ({
  lojaId: lojas.length === 1 ? lojas[0].id : '', oQue: null, aparelho: null, como: null, descricao: '', soubeDia: '', soubeHora: '', foiDia: '', foiHora: '',
  usavaId: '', equipamentoId: '', whatsappNele: 'nao_sei', dados: [], quantas: '',
});
/** O caso como está, no formulário de corrigir. */
export const formDoCaso = (f: FatosDoCaso): FormDoCaso => ({
  lojaId: f.lojaId ?? '', oQue: f.oQue, aparelho: f.aparelho, como: f.como, descricao: f.descricao ?? '', soubeDia: f.soubeDia, soubeHora: f.soubeHora, foiDia: f.foiDia ?? '', foiHora: f.foiHora ?? '',
  usavaId: f.usavaId ?? NINGUEM, equipamentoId: f.equipamentoId ?? '', whatsappNele: f.whatsappNele === null ? 'nao_sei' : f.whatsappNele ? 'sim' : 'nao', dados: [...f.dados],
  quantas: f.quantas === null ? '' : String(f.quantas),
});

/** Num aparelho e no WhatsApp clonado, quem conta o que dava para ver é o Regem. No resto, só a loja sabe. */
export const soALojaSabe = (f: Pick<FormDoCaso, 'oQue'>): boolean => f.oQue === 'pessoa_errada' || f.oQue === 'outro';
/** O registro vale por 5 anos, e um caso mais antigo do que isso não abre. */
export const primeiroDiaDoCaso = (hoje: string): string => maisDias(hoje, -5 * 365);

/** O que falta, campo a campo. A hora que passa de agora quem recusa é o servidor, pelo relógio da loja. */
export function faltaNoCaso(f: FormDoCaso, hoje: string): Partial<Record<CampoDoCaso, string>> {
  const e: Partial<Record<CampoDoCaso, string>> = {};
  const escrito = f.descricao.trim().length;
  if (!f.lojaId) e.lojaId = 'Escolha a loja.';
  if (!f.oQue) e.oQue = 'Diga o que houve.';
  if (f.oQue === 'aparelho') {
    if (!f.aparelho) e.aparelho = 'Diga qual é o aparelho.';
    if (!f.como) e.como = 'Diga se foi furtado ou perdido.';
    if (!f.usavaId) e.usavaId = 'Escolha quem usava, ou a última opção da lista.';
  }
  if (f.oQue === 'outro' && escrito < 3) e.descricao = 'Conte o que houve.';
  else if (soALojaSabe(f) && escrito > 0 && escrito < 3) e.descricao = 'Escreva um pouco mais.';
  if (!f.soubeDia || !f.soubeHora) e.soube = 'Diga o dia e a hora em que a loja soube.';
  else if (f.soubeDia > hoje) e.soube = 'O dia vai até hoje.';
  if (!f.foiDia !== !f.foiHora) e.foi = 'Diga o dia e a hora, ou deixe os dois em branco.';
  else if (f.foiDia && f.soubeDia && f.soubeHora && `${f.foiDia} ${f.foiHora}` > `${f.soubeDia} ${f.soubeHora}`) e.foi = 'Foi antes de a loja saber.';
  if (soALojaSabe(f) && f.quantas && Number(f.quantas) < 1) e.quantas = 'Uma pessoa ou mais. Se não sabe, deixe em branco.';
  return e;
}

/** O corpo de "Ver os passos": só o que cabe no que houve. A chave nasce com o formulário aberto, e o toque repetido leva a mesma. */
export function corpoDoCaso(f: FormDoCaso, chave: string) {
  const sumiu = f.oQue === 'aparelho';
  const daLoja = soALojaSabe(f);
  return {
    chave,
    lojaId: f.lojaId,
    oQue: f.oQue as OQueHouve,
    soubeDia: f.soubeDia,
    soubeHora: f.soubeHora,
    ...(f.foiDia && f.foiHora ? { foiDia: f.foiDia, foiHora: f.foiHora } : {}),
    ...(sumiu ? { aparelho: f.aparelho as Aparelho, como: f.como as Como } : {}),
    ...(sumiu && f.usavaId && f.usavaId !== NINGUEM ? { usavaId: f.usavaId } : {}),
    ...(sumiu && f.equipamentoId ? { equipamentoId: f.equipamentoId } : {}),
    ...(sumiu && f.whatsappNele !== 'nao_sei' ? { whatsappNele: f.whatsappNele === 'sim' } : {}),
    ...(daLoja && f.descricao.trim() ? { descricao: f.descricao.trim() } : {}),
    ...(daLoja && f.dados.length ? { dados: f.dados } : {}),
    ...(daLoja && f.quantas ? { quantas: Number(f.quantas) } : {}),
  };
}
/** O corpo de "Corrigir": os fatos inteiros, como vão ficar. O nulo é "ninguém sabe", ou "nenhum". */
export const corpoDaCorrecao = (f: FormDoCaso, versao: number) => ({
  versao,
  foiDia: f.foiDia || null,
  foiHora: f.foiHora || null,
  soubeDia: f.soubeDia,
  soubeHora: f.soubeHora,
  descricao: f.descricao.trim() || null,
  usavaId: f.usavaId && f.usavaId !== NINGUEM ? f.usavaId : null,
  equipamentoId: f.equipamentoId || null,
  whatsappNele: f.whatsappNele === 'nao_sei' ? null : f.whatsappNele === 'sim',
  dados: f.dados,
  quantas: f.quantas ? Number(f.quantas) : null,
});

// ── os corpos dos diálogos ───────────────────────────────────────────────────

/** "Já fiz": num formulário com arquivo, todo campo vai como texto. */
export const corpoDoPasso = (versao: number, passo: PassoDaLoja, f: { dia: string; hora: string; numero: string }): Record<string, string> => ({
  versao: String(versao), passo, dia: f.dia, hora: f.hora, ...(f.numero.trim() ? { numero: f.numero.trim() } : {}),
});

export interface FormDoAviso {
  pessoas: boolean;
  anpd: boolean;
  dia: string;
  /** O que a ANPD deu quando recebeu. */
  numero: string;
  receberam: string;
  porOnde: AvisouPor | '';
}
/** "Já avisei": o que é das pessoas só vai com elas marcadas; o número, com a ANPD. */
export const corpoDoAviso = (versao: number, f: FormDoAviso): Record<string, string> => ({
  versao: String(versao), pessoas: String(f.pessoas), anpd: String(f.anpd), dia: f.dia,
  ...(f.anpd && f.numero.trim() ? { numero: f.numero.trim() } : {}),
  ...(f.pessoas && f.receberam ? { receberam: f.receberam } : {}),
  ...(f.pessoas && f.porOnde ? { porOnde: f.porOnde } : {}),
});

/** Das respostas marcadas na tela, só as que mudaram. O nulo tira a resposta. */
export function respostasQueMudaram(perguntas: readonly PerguntaNaTela[], agora: Readonly<Partial<Record<PerguntaId, Resposta | null>>>): Partial<Record<PerguntaId, Resposta | null>> {
  return Object.fromEntries(perguntas.flatMap((p) => (p.id in agora && (agora[p.id] ?? null) !== p.resposta ? [[p.id, agora[p.id] ?? null]] : [])));
}
