// CAMPANHAS COM TETO (protótipo `mockups/regem-campanhas-e-vagas.html`, fases CV1 a CV3; mig 650): os tipos do que o servidor manda e as frases das
// abas "Propostas" e "Resultados" de Delivery › Marketing. Só funções, sem leitura nem relógio: o "hoje" é o do servidor. Nenhuma conta de dinheiro
// nasce aqui: o custo, o que sobra e o que ainda cabe vêm prontos, e o que o gerente não vê nem chega. O `npm run check:campanhas-com-teto`
// compara os tipos com as respostas gravadas do serviço.
import { comMaiuscula, diaBr, diaComSemana, emLista, emReais, nomeDoMes, quantos, type Nomeada, type Tom } from './conciliacao';
import { quantidadeLegivel } from './totais-do-relatorio';

/** A chave da peça em `/modulos/meus`: desligada, as duas abas não existem. */
export const CHAVE_DO_TETO = 'campanhas_com_teto';

// ─── o que o servidor manda ──────────────────────────────────────────────

export type SituacaoDaCampanha = 'pedir' | 'nao_saiu' | 'segurada' | 'marcada' | 'mandada';
export type MotivoDaProposta = 'dia_fraco' | 'sobra' | 'data' | 'escrita' | 'pedida';
export type RegraDaLei = 'sorteio' | 'pressa' | 'avaliacao' | 'bebida' | 'ultima_chance';
/** O que a regra achou no texto: segura a mensagem, ou só pede que se confira. */
export interface AchadoDaLei {
  regra: RegraDaLei;
  nivel: 'segura' | 'avisa';
  trecho: string;
  motivo: string;
  troca: string;
  como: string;
  lei: { nome: string; url: string; lidaEm: string };
}

/** A mensagem já não diz o que a loja vende: o prato mudou de preço, ou saiu do cardápio digital. Os preços são os do cardápio, em centavos. */
export type OfertaMudou = { tipo: 'preco'; produto: string; de: number; para: number } | { tipo: 'fora'; produto: string | null };
/** Por que a marcada não saiu, ou parou no meio, e quantas pessoas ainda iam receber. */
export type Parou = OfertaMudou & { faltavam: number };

export interface MediaDoDia { diaDaSemana: number; media: number }
/** O gerente recebe só o dia, a queda e desde quando: as médias são receita. */
export interface DiaFraco { diaDaSemana: number; queda: number; semanas: number; media?: number; vizinhos?: number; porDia?: MediaDoDia[] }
export interface Porque {
  fraco?: DiaFraco;
  sobra?: { item: string; unidade: string; tem: number; usaPorDia: number; vence: string; sobra: number };
  data?: { nome: string; dia: string; variacao: number | null; vezes: number };
  horaDeCostume?: boolean;
}

export interface ItemDaLista {
  id: string;
  /** `campanha`: a que alguém criou na aba Campanhas. Ela gasta do mesmo teto. */
  de: 'proposta' | 'campanha';
  numero: number | null;
  sit: SituacaoDaCampanha;
  motivo: MotivoDaProposta | null;
  nome: string;
  lojaId: string | null;
  loja: string | null;
  quando: { dia: string; hora: string };
  quantos: number | null;
  escritaPor: string | null;
  pedidaPor: string | null;
  porque: Porque;
  sorteia: boolean;
  /** O que mudou no prato até agora: assim, ela não sai. */
  mudou: OfertaMudou | null;
  parou: Parou | null;
  /** Em centavos, só para o presidente. */
  custo?: number | null;
}

export interface CaminhoDaMensagem {
  caminho: 'oficial' | 'qrcode' | null;
  modelo: 'nao_precisa' | 'nao_enviado' | 'em_analise' | 'aprovado' | 'recusado';
}
export interface TetoDoMes {
  centavos: number;
  saiu: number;
  marcado: number;
  cabe: number;
  partes: { nome: string; mensagens: number; centavos: number; marcada: boolean }[];
  comAsPropostas: { quantas: number; centavos: number; sobra: number } | null;
}
export interface AjustesDasCampanhas { versao: number; porSemana: number; pctSemReceber: number; diasEntreOfertas: number }

export interface TelaDasPropostas {
  hoje: string;
  /** O primeiro dia do mês do teto, e o primeiro do seguinte, quando ele volta a valer inteiro. */
  mes: string;
  volta: string;
  /** Quem muda o teto é o presidente. É também quem manda, e quem vê dinheiro. */
  mudaOTeto: boolean;
  lojas: Nomeada[];
  semTeto: boolean;
  chegou: boolean;
  whatsapp: CaminhoDaMensagem;
  /** Quando o Regem procurou a última proposta. */
  olhou: { em: number; falhou: boolean } | null;
  ajustes: AjustesDasCampanhas;
  /** Só para o presidente. */
  teto?: TetoDoMes | null;
  campanhas: ItemDaLista[];
}

export interface QuemRecebe {
  combinam: number;
  sairam: number;
  semIdade: number;
  oferta: number;
  naoCabem: number;
  controle: number;
  recebem: number;
  diasEntreOfertas: number;
}
/** Quanto custa e com quantos pedidos a mais ela se paga. Só o presidente recebe. */
export interface ContaDaCampanha {
  mensagens: number;
  mes: string;
  outroMes: boolean;
  cabe: number | null;
  pedido: { preco: number; cheio: number; ingredientes: number | null; embalagem: number | null; impostoETaxa: number | null; sobra: number | null } | null;
  desconto: number | null;
  sePagaCom: number | null;
}
/** Quem recebeu (`r`, dos quais `p` pediram) e quem ficou sem receber (`c`, dos quais `q` pediram). */
export interface Medida { r: number; p: number; c: number; q: number; contaAte: string | null }

export interface PropostaAberta extends ItemDaLista {
  de: 'proposta';
  numero: number;
  mensagem: string;
  versao: number;
  publico: string;
  publicoDias: number;
  soMaiores: boolean;
  whatsapp: CaminhoDaMensagem;
  lei: AchadoDaLei | null;
  passou: boolean;
  decididaPor: string | null;
  podeDesistir: boolean;
  medida: Medida | null;
  idade: { combinam: number; disseram: number } | null;
  quem: QuemRecebe | null;
  conta?: ContaDaCampanha;
}
/** A da aba Campanhas: é lá que se pausa, se continua e se apaga. */
export interface CampanhaAvulsa extends ItemDaLista {
  de: 'campanha';
  numero: null;
  mensagem: string;
  versao: null;
  medida: Medida | null;
  podeDesistir: boolean;
}
export type CampanhaAberta = PropostaAberta | CampanhaAvulsa;

export type Veredito = 'valeu' | 'por_pouco' | 'nao_se_pagou' | 'nao_vendeu' | 'vendeu_mais' | 'sem_comparacao';
export interface ResultadoDaCampanha {
  id: string;
  de: 'proposta' | 'campanha';
  nome: string;
  lojaId: string | null;
  loja: string | null;
  dia: string;
  recebeu: { pessoas: number; pediram: number };
  ficouSem: { pessoas: number; pediram: number } | null;
  aMais: number | null;
  veredito: Veredito;
  contaAte: string | null;
  custo?: number;
  sobrou?: number | null;
}
export interface Juntas { r: number; p: number; c: number; q: number; campanhas: number; em100Com: number | null; em100Sem: number | null; daParaDecidir: boolean }
export interface Anuncio {
  nome: string;
  situacao: 'no_ar' | 'pausada' | 'terminou' | 'outra';
  desde: string;
  fim: string | null;
  link: string | null;
  verba: number | null;
  gasto: number;
  pedidos: number | null;
  porPedido: number | null;
  dias: number;
  acabaEm: string | null;
  sobraNoFim: number | null;
  porDia: number | null;
}
export interface AnunciosDaLoja {
  id: string;
  nome: string;
  situacao: 'sem_liame' | 'sem_permissao' | 'esperando_primeiro' | 'recebendo';
  lidoEm: string | null;
  velho: boolean;
  anuncios: Anuncio[];
}
export interface TelaDosResultados {
  hoje: string;
  veDinheiro: boolean;
  lojas: Nomeada[];
  desde: string | null;
  campanhas: ResultadoDaCampanha[];
  juntas: Juntas | null;
  /** Só para o presidente. */
  anuncio?: { naoLi: boolean; lojas: AnunciosDaLoja[]; deixa: { produto: string; centavos: number } | null };
}

// ─── o dia, a loja e a quantidade ────────────────────────────────────────

const DIAS = [
  { a: 'o domingo', nome: 'Domingo' }, { a: 'a segunda', nome: 'Segunda' }, { a: 'a terça', nome: 'Terça' }, { a: 'a quarta', nome: 'Quarta' }, { a: 'a quinta', nome: 'Quinta' },
  { a: 'a sexta', nome: 'Sexta' }, { a: 'o sábado', nome: 'Sábado' },
] as const;
/** De segunda a domingo, como a semana da loja. */
export const SEMANA = [1, 2, 3, 4, 5, 6, 0] as const;
export const nomeDoDia = (diaDaSemana: number): string => DIAS[diaDaSemana].nome;
/** Os dias comuns, que se comparam entre si. A sexta, o sábado e o domingo vendem de outro jeito. */
export const DIAS_COMUNS = [1, 2, 3, 4] as const;

const emDias = (dia: string): number => Date.parse(`${dia}T12:00:00Z`) / 86_400_000;
export const diasAte = (dia: string, hoje: string): number => Math.round(emDias(dia) - emDias(hoje));
/** "Amanhã, terça, 13/04". */
export function quandoEscrito(dia: string, hoje: string): string {
  const falta = diasAte(dia, hoje);
  return comMaiuscula(`${falta === 0 ? 'hoje, ' : falta === 1 ? 'amanhã, ' : ''}${diaComSemana(dia, hoje)}`);
}
/** "no domingo, 18/04", "na terça, 20/04". */
export const noDia = (dia: string, hoje: string): string => `${/^(domingo|sábado)/.test(diaComSemana(dia, hoje)) ? 'no' : 'na'} ${diaComSemana(dia, hoje)}`;

const daLoja = (nome: string): string => (/^(loja|filial|unidade)\b/i.test(nome) ? `da ${nome}` : `da loja ${nome}`);
/** De que lojas a tela fala: "Loja Norte", "As duas lojas". */
export const lojasDaTela = (lojas: readonly Nomeada[]): string => (lojas.length === 1 ? lojas[0].nome : lojas.length === 2 ? 'As duas lojas' : 'Todas as lojas');
/** A loja da campanha. A que vale para todas aparece assim também para o gerente, que só vê a dele. */
export function lojaDaCampanha(c: Pick<ItemDaLista, 'loja'>, lojas: readonly Nomeada[], presidente: boolean): string {
  if (c.loja) return c.loja;
  return presidente ? lojasDaTela(lojas) : 'Todas as lojas';
}
export const pessoas = (n: number): string => quantos(n, 'pessoa', 'pessoas');
export const pedidos = (n: number): string => quantos(n, 'pedido', 'pedidos');
export const aQuantidade = (n: number, unidade: string): string => `${quantidadeLegivel(n)}${unidade ? ` ${unidade.toLowerCase()}` : ''}`;
/** "R$ 3.120" nas barras, onde os centavos não dizem nada. */
export const semCentavos = (centavos: number): string => emReais(Math.round(centavos / 100) * 100).replace(/,00$/, '');

// ─── a lista ─────────────────────────────────────────────────────────────

export const SITUACOES: readonly { sit: SituacaoDaCampanha; plural: string; selo: string; tom: Tom }[] = [
  { sit: 'pedir', plural: 'Esperando você', selo: 'Esperando você', tom: 'aviso' },
  { sit: 'nao_saiu', plural: 'Não saíram', selo: 'Não saiu', tom: 'aviso' },
  { sit: 'segurada', plural: 'Seguradas', selo: 'Segurada', tom: 'critico' },
  { sit: 'marcada', plural: 'Marcadas', selo: 'Marcada', tom: 'info' },
  { sit: 'mandada', plural: 'Mandadas', selo: 'Mandada', tom: 'ok' },
];
/** Quem espera é o presidente: para o gerente, a mesma situação se chama pelo nome dele. */
export function situacaoNaTela(sit: SituacaoDaCampanha, presidente: boolean): { plural: string; selo: string; tom: Tom } {
  const { plural, selo, tom } = SITUACOES.find((s) => s.sit === sit)!;
  return sit === 'pedir' && !presidente ? { plural: 'Esperando o presidente', selo: 'Esperando o presidente', tom } : { plural, selo, tom };
}
const ORDEM: Record<SituacaoDaCampanha, number> = { pedir: 0, nao_saiu: 1, segurada: 2, marcada: 3, mandada: 4 };
const momento = (c: Pick<ItemDaLista, 'quando'>): string => `${c.quando.dia} ${c.quando.hora}`;
/** O que pede alguém primeiro, pela data; o que já saiu por último, do mais novo para o mais velho. */
export function naOrdem(campanhas: readonly ItemDaLista[]): ItemDaLista[] {
  return [...campanhas].sort((a, b) => {
    if (a.sit !== b.sit) return ORDEM[a.sit] - ORDEM[b.sit];
    const [x, y] = [momento(a), momento(b)];
    if (x !== y) return (x < y ? -1 : 1) * (a.sit === 'mandada' ? -1 : 1);
    return (a.numero ?? 0) - (b.numero ?? 0) || (a.id < b.id ? -1 : 1);
  });
}
/** "Amanhã, terça, 13/04" e "Às 17:30"; da segurada, quem escreveu e quando. */
export function celulaQuando(c: ItemDaLista, hoje: string): { linha: string; apoio: string | null } {
  if (c.sit === 'segurada') return { linha: quemEscreveu(c), apoio: comMaiuscula(diaComSemana(c.quando.dia, hoje)) };
  return { linha: quandoEscrito(c.quando.dia, hoje), apoio: c.sit === 'mandada' ? null : c.sit === 'nao_saiu' ? `Ia sair às ${c.quando.hora}` : `Às ${c.quando.hora}` };
}
export const quemEscreveu = (c: Pick<ItemDaLista, 'escritaPor'>): string => (c.escritaPor ? `Escrita por ${c.escritaPor}` : 'Escrita na loja');
export const celulaQuantos = (c: ItemDaLista): string => (c.sit === 'segurada' ? 'Não saiu' : c.sit === 'nao_saiu' ? 'Ninguém recebeu' : c.quantos === null ? 'Ainda não sei' : pessoas(c.quantos));
export const celulaCusto = (c: ItemDaLista, presidente: boolean): string =>
  !presidente ? 'Só o presidente vê' : c.sit === 'segurada' || c.sit === 'nao_saiu' ? 'Nada' : c.custo == null ? 'Ainda não sei' : emReais(c.custo);

/** "Praça Duplo passou de R$ 29,90 para R$ 31,90". */
export const oQueMudou = (m: OfertaMudou): string =>
  m.tipo === 'preco' ? `${m.produto} passou de ${emReais(m.de)} para ${emReais(m.para)}` : `${m.produto ?? 'O prato desta mensagem'} não está à venda no cardápio digital agora`;
/** O mesmo, contado depois. */
export const porQueParou = (m: OfertaMudou): string => (m.tipo === 'preco' ? oQueMudou(m) : `${m.produto ?? 'O prato desta mensagem'} saiu do cardápio digital`);
/** Na lista, embaixo da situação: o que mudou no prato. */
export function recadoDoPreco(c: Pick<ItemDaLista, 'sit' | 'mudou' | 'parou'>): string | null {
  if (c.parou) return c.sit === 'mandada' ? `Parou no meio: ${porQueParou(c.parou)}` : porQueParou(c.parou);
  return c.mudou && oQueMudou(c.mudou);
}

/** As que pedem uma resposta, na ordem da lista. */
export const oQuePede = (t: TelaDasPropostas): ItemDaLista[] => naOrdem(t.campanhas).filter((c) => c.sit === 'pedir' || c.sit === 'nao_saiu' || c.sit === 'segurada');
export const queEsperam = (t: TelaDasPropostas): ItemDaLista[] => naOrdem(t.campanhas).filter((c) => c.sit === 'pedir');
/** A linha de "O que pede você". */
export function fraseDoPedido(c: ItemDaLista, presidente: boolean): string {
  if (c.sit === 'segurada') return 'Segurei: a lei não deixa assim';
  if (c.sit === 'nao_saiu') return `Não saiu: ${recadoDoPreco(c) ?? 'o prato mudou'}`;
  if (c.mudou) return oQueMudou(c.mudou);
  const quem = c.quantos === null ? '' : c.quantos === 0 ? 'Ninguém pode receber agora' : pessoas(c.quantos);
  const partes = [quem, presidente && c.custo != null && c.quantos ? emReais(c.custo) : '', c.pedidaPor ? `pedida por ${c.pedidaPor}` : ''].filter(Boolean);
  return comMaiuscula(partes.join(', ')) || 'Ainda não contei quem recebe';
}

// ─── o teto e a proposta da semana ───────────────────────────────────────

export const mesEscrito = (t: Pick<TelaDasPropostas, 'mes' | 'hoje'>): string => nomeDoMes(t.mes, t.hoje);
/** "Com as 2 propostas de abril, sobram R$ 23,46." */
export function comAsPropostas(t: TelaDasPropostas): string | null {
  const c = t.teto?.comAsPropostas;
  if (!c) return null;
  const quais = c.quantas === 1 ? `Com a proposta de ${mesEscrito(t)}` : `Com as ${c.quantas} propostas de ${mesEscrito(t)}`;
  if (c.sobra < 0) return `${quais}, faltam ${emReais(-c.sobra)}: nem todas cabem.`;
  return c.sobra === 0 ? `${quais}, não sobra nada.` : `${quais}, sobram ${emReais(c.sobra)}.`;
}
/** Os valores oferecidos, em centavos. Quem quer outro escreve. */
export const OPCOES_DO_TETO = [20_000, 30_000, 40_000, 60_000] as const;
export const TETO_MINIMO = 1_000;
export const TETO_MAXIMO = 10_000_000;
/** O que o "Mudar o teto" vai fazer: um valor, ou `null` para tirar. `undefined`: ainda falta escolher, ou o valor não serve. */
export function tetoEscolhido(opcao: string, outro: string): number | null | undefined {
  if (opcao === 'sem') return null;
  const centavos = opcao === 'outro' ? Math.round(Number(outro || 'x') * 100) : Number(opcao || 'x');
  return Number.isInteger(centavos) && centavos >= TETO_MINIMO && centavos <= TETO_MAXIMO ? centavos : undefined;
}
/** O que muda agora com o teto novo, quando ele aperta o mês. */
export function oQueMudaComOTeto(t: TelaDasPropostas, novo: number | null | undefined): string | null {
  if (novo === undefined) return null;
  if (novo === null) return 'As campanhas e as automáticas voltam a sair sem limite, e eu paro de propor.';
  if (!t.teto) return null;
  const { saiu, marcado } = t.teto;
  if (saiu >= novo) return `Já saíram ${emReais(saiu)} este mês. Com este teto, nada mais sai até ${diaBr(t.volta, t.hoje)}.`;
  if (saiu + marcado > novo) return `Já saíram ${emReais(saiu)}, e há ${emReais(marcado)} marcados. O que está marcado sai só até o teto.`;
  return null;
}

export type EstadoDasPropostas =
  | { tipo: 'sem_teto' | 'falhou' | 'primeira' | 'nada' }
  | { tipo: 'chegou'; mes: string; volta: string }
  | { tipo: 'normal' };
/** O que a aba diz no alto, na ordem do que mais importa. */
export function estadoDasPropostas(t: TelaDasPropostas): EstadoDasPropostas {
  if (t.semTeto) return { tipo: 'sem_teto' };
  if (t.chegou) return { tipo: 'chegou', mes: mesEscrito(t), volta: diaBr(t.volta, t.hoje) };
  if (t.olhou?.falhou) return { tipo: 'falhou' };
  if (t.campanhas.some((c) => c.sit === 'pedir' || c.sit === 'nao_saiu')) return { tipo: 'normal' };
  return { tipo: t.olhou ? 'nada' : 'primeira' };
}
/** Por que as mensagens ainda não saem, e se dá para resolver daqui. */
export function oQueFaltaParaSair(w: CaminhoDaMensagem): { titulo: string; texto: string; botao: string | null } | null {
  if (!w.caminho) return { titulo: 'O número de marketing não está ligado', texto: 'Ligue em Delivery › WhatsApp. Sem ele, nenhuma campanha sai.', botao: null };
  if (w.modelo === 'nao_enviado') return { titulo: 'A Meta precisa aprovar a mensagem', texto: 'É uma vez só. Sem a aprovação dela, a campanha não sai.', botao: 'Pedir a aprovação' };
  if (w.modelo === 'em_analise') return { titulo: 'A Meta está conferindo a mensagem', texto: 'Costuma levar menos de um dia. Até lá, dá para escolher, mas não para mandar.', botao: 'Ver se já respondeu' };
  if (w.modelo === 'recusado') return { titulo: 'A Meta recusou a mensagem', texto: 'Fale com o suporte da DMS para mandar outra.', botao: null };
  return null;
}

// ─── por que agora ───────────────────────────────────────────────────────

/** O quadro ao lado do teto: o motivo da primeira que espera. */
export function quadroDoPorque(c: ItemDaLista, hoje: string): { titulo: string; frase: string; fraco: DiaFraco | null; pares: { rotulo: string; valor: string }[] } | null {
  const { fraco, sobra, data } = c.porque;
  if (fraco) {
    const outros = emLista(DIAS_COMUNS.filter((d) => d !== fraco.diaDaSemana).map((d) => DIAS[d].a));
    const dia = DIAS[fraco.diaDaSemana].a;
    return {
      titulo: `Por que ${dia}`, fraco, pares: [],
      frase: `Há ${quantos(fraco.semanas, 'semana', 'semanas')}, ${dia}${c.loja ? ` ${daLoja(c.loja)}` : ''} vende ${fraco.queda}% menos que ${outros}.`,
    };
  }
  if (sobra)
    return {
      titulo: `Por que agora: ${sobra.item}`, frase: '', fraco: null,
      pares: [
        { rotulo: 'No estoque', valor: aQuantidade(sobra.tem, sobra.unidade) }, { rotulo: 'Usa por dia', valor: aQuantidade(sobra.usaPorDia, sobra.unidade) },
        { rotulo: 'Vence', valor: comMaiuscula(diaComSemana(sobra.vence, hoje)) }, { rotulo: 'Vão sobrar', valor: aQuantidade(sobra.sobra, sobra.unidade) },
      ],
    };
  if (data) return { titulo: `Por que agora: ${data.nome}`, frase: fraseDaData(data, hoje), fraco: null, pares: [] };
  return null;
}
function fraseDaData(d: NonNullable<Porque['data']>, hoje: string): string {
  const falta = diasAte(d.dia, hoje);
  const quando = falta <= 0 ? '' : falta === 1 ? ' Falta 1 dia.' : ` Faltam ${falta} dias.`;
  const vendeu = d.variacao && d.variacao > 0 ? ` ${d.vezes === 1 ? 'Na última vez' : `Nas últimas ${d.vezes} vezes`}, a loja vendeu ${Math.round(d.variacao * 100)}% a mais.` : '';
  return `${d.nome} é ${diaComSemana(d.dia, hoje)}.${quando}${vendeu}`;
}
/** A faixa no alto da gaveta. */
export function porQueAgora(c: Pick<ItemDaLista, 'porque' | 'motivo' | 'escritaPor' | 'pedidaPor'>, hoje: string): string {
  const { fraco, sobra, data } = c.porque;
  if (fraco) return `${comMaiuscula(DIAS[fraco.diaDaSemana].a)} vende ${fraco.queda}% menos que os outros dias de semana, há ${quantos(fraco.semanas, 'semana', 'semanas')}.`;
  if (sobra) return `Vão sobrar ${aQuantidade(sobra.sobra, sobra.unidade)} de ${sobra.item.toLowerCase()}. Vence ${noDia(sobra.vence, hoje)}.`;
  if (data) return fraseDaData(data, hoje);
  return c.motivo === 'pedida' ? `Pedida por ${c.pedidaPor ?? c.escritaPor ?? 'uma pessoa da loja'}.` : `${quemEscreveu(c)}.`;
}

// ─── quem recebe, quanto custa ───────────────────────────────────────────

export const publicoEscrito = (nome: string, dias: number): string => `${nome} nos últimos ${dias >= 365 ? '12 meses' : `${dias} dias`}`;
/** Da conta inteira, o que tira gente. A linha que não tira ninguém só aparece quando é a do SAIR. */
export function linhasDeQuemRecebe(p: Pick<PropostaAberta, 'quem' | 'publico' | 'publicoDias'>): { rotulo: string; valor: string; total?: boolean }[] {
  const q = p.quem;
  if (!q) return [];
  const menos = (rotulo: string, n: number, sempre = false) => (n > 0 || sempre ? [{ rotulo, valor: n > 0 ? `Menos ${n}` : 'Ninguém' }] : []);
  return [
    { rotulo: publicoEscrito(p.publico, p.publicoDias), valor: pessoas(q.combinam) },
    ...menos('Pediram para sair', q.sairam, true),
    ...menos('Não disseram ter 18 anos ou mais', q.semIdade),
    ...menos(`Receberam oferta há menos de ${q.diasEntreOfertas} dias, ou já receberam duas no mês`, q.oferta),
    ...menos('Não cabem no teto', q.naoCabem),
    ...menos('Ficam sem receber, para medir', q.controle),
    { rotulo: 'Recebem', valor: q.recebem ? pessoas(q.recebem) : 'Ninguém', total: true },
  ];
}
/** O preço publicado da Meta para a mensagem de oferta, em reais. */
export const PRECO_DA_MENSAGEM = '0,3217';
export const comQuantosSePaga = (c: Pick<ContaDaCampanha, 'sePagaCom' | 'mensagens'>): string =>
  c.mensagens === 0 ? 'A mensagem não é cobrada' : c.sePagaCom === null ? 'Ainda não sei' : c.sePagaCom === 1 ? '1 pedido a mais' : `${c.sePagaCom} pedidos a mais`;

/** A frase que se escreve para mandar: o número é o da campanha, e não o de pessoas. */
export const fraseDeMandar = (numero: number): string => `enviar ${numero}`;

export type MotivoDoNao = 'nao_gostei' | 'hora' | 'por_fora';
/** O que acontece depois de cada um só vale para as que o Regem propõe: a que alguém escreveu sai da lista, e pronto. */
export const MOTIVOS_DO_NAO: readonly { motivo: MotivoDoNao; rotulo: string; depois: string }[] = [
  { motivo: 'nao_gostei', rotulo: 'Não gostei da ideia', depois: 'Não proponho parecida por 30 dias.' },
  { motivo: 'hora', rotulo: 'A hora não é boa', depois: 'Proponho de novo na semana que vem.' },
  { motivo: 'por_fora', rotulo: 'Já estou fazendo por fora', depois: 'Não proponho parecida por 14 dias.' },
];
export const doRegem = (c: Pick<ItemDaLista, 'motivo'>): boolean => c.motivo === 'dia_fraco' || c.motivo === 'sobra' || c.motivo === 'data';

export const LETRAS_NO_MINIMO = 10;
export const LETRAS_NO_MAXIMO = 300;
/** Como o servidor lê: numa linha só. */
export const numaLinha = (texto: string): string => texto.normalize('NFC').replace(/\s+/g, ' ').trim();
export const cabeNaMensagem = (texto: string): boolean => {
  const n = numaLinha(texto).length;
  return n >= LETRAS_NO_MINIMO && n <= LETRAS_NO_MAXIMO;
};

/** O texto em três pedaços, com o trecho que a lei não deixa no meio. Sem achar o trecho, vai inteiro e sem marca. */
export function comOTrecho(texto: string, trecho: string): { antes: string; trecho: string; depois: string } {
  const onde = trecho ? texto.indexOf(trecho) : -1;
  return onde < 0 ? { antes: texto, trecho: '', depois: '' } : { antes: texto.slice(0, onde), trecho, depois: texto.slice(onde + trecho.length) };
}

// ─── valeu a pena? ───────────────────────────────────────────────────────

export const VEREDITO: Record<Veredito, { nome: string; tom: Tom }> = {
  valeu: { nome: 'Valeu', tom: 'ok' },
  por_pouco: { nome: 'Valeu, por pouco', tom: 'info' },
  nao_se_pagou: { nome: 'Não se pagou', tom: 'aviso' },
  nao_vendeu: { nome: 'Não vendeu a mais', tom: 'critico' },
  vendeu_mais: { nome: 'Vendeu a mais', tom: 'info' },
  sem_comparacao: { nome: 'Sem comparação', tom: 'neutro' },
};
export const deTantos = (x: { pessoas: number; pediram: number } | null): string => (x ? `${x.pediram} de ${x.pessoas} pediram` : 'Ninguém ficou sem');
/** "Já dá para decidir", ou "é só uma pista": com pouca gente do outro lado, um pedido a mais muda tudo. */
export function fraseDasJuntas(j: Juntas): string {
  const somando = j.campanhas === 1 ? 'em 1 campanha' : `somando as ${j.campanhas} campanhas`;
  return j.daParaDecidir
    ? `São ${pessoas(j.c)} sem a mensagem, ${somando}. Já dá para decidir.`
    : `${j.c === 1 ? 'É só' : 'São só'} ${pessoas(j.c)} sem a mensagem, ${somando}. Por enquanto, é só uma pista.`;
}

// ─── o anúncio pago ──────────────────────────────────────────────────────

export type EstadoDoAnuncio = 'fora' | 'sem_medida' | 'nenhum_pedido' | 'sem_conta' | 'caro' | 'bem';
export function estadoDoAnuncio(a: Anuncio, deixa: number | null): EstadoDoAnuncio {
  if (a.situacao !== 'no_ar') return 'fora';
  if (a.pedidos === null) return 'sem_medida';
  if (a.porPedido === null) return a.gasto > 0 ? 'nenhum_pedido' : 'sem_medida';
  return deixa === null ? 'sem_conta' : a.porPedido > deixa ? 'caro' : 'bem';
}
export const SELO_DO_ANUNCIO: Record<EstadoDoAnuncio, { nome: string; tom: Tom }> = {
  fora: { nome: 'Fora do ar', tom: 'neutro' },
  sem_medida: { nome: 'Sem medida', tom: 'neutro' },
  nenhum_pedido: { nome: 'Nenhum pedido', tom: 'critico' },
  sem_conta: { nome: 'No ar', tom: 'info' },
  caro: { nome: 'Gasta mais do que traz', tom: 'critico' },
  bem: { nome: 'Está bem', tom: 'ok' },
};
const FORA_DO_AR: Record<Exclude<Anuncio['situacao'], 'no_ar'>, string> = {
  pausada: 'Está pausado no Liame.', terminou: 'Já terminou.', outra: 'Não está no ar. O motivo está no Liame.',
};
/** Quanto custou cada pedido, contra o que um pedido deixa. */
export function custoDoPedidoEscrito(a: Anuncio, deixa: { produto: string; centavos: number } | null): string {
  if (a.situacao !== 'no_ar') return FORA_DO_AR[a.situacao];
  if (a.pedidos === null) return 'O Liame ainda não mandou quantos pedidos ele trouxe.';
  if (a.porPedido === null) return a.gasto > 0 ? `Gastou ${emReais(a.gasto)}, e nenhum pedido veio dele.` : 'Ainda não gastou nada.';
  return `Cada pedido custou ${emReais(a.porPedido)}.${deixa ? ` Um pedido de ${deixa.produto} deixa ${emReais(deixa.centavos)}.` : ''}`;
}
/** O fim da verba, se o gasto seguir igual. Sem dia para acabar, ou com o resumo velho, não se diz. */
export function fimDaVerba(a: Anuncio, hoje: string): string | null {
  if (a.situacao !== 'no_ar') return null;
  if (a.acabaEm) return `A verba acaba ${noDia(a.acabaEm, hoje)}, antes do fim.`;
  return a.sobraNoFim !== null && a.sobraNoFim > 0 ? `Vão sobrar ${emReais(a.sobraNoFim)} no fim.` : null;
}
/** O que o Regem faria. Quem muda é o presidente, no Liame. */
export function oQueEuFaria(a: Anuncio, estado: EstadoDoAnuncio): string[] {
  const porDia = a.porDia === null ? '' : emReais(a.porDia);
  const baixar = a.acabaEm && porDia ? [`Baixar para ${porDia} por dia. Assim a verba chega ao fim.`] : [];
  if (estado === 'caro' || estado === 'nenhum_pedido') return ['Trocar a imagem do anúncio.', ...baixar, 'Se em 7 dias não melhorar, pausar.'];
  if (estado === 'bem') return baixar.length ? baixar : [`Deixar como está.${a.sobraNoFim && porDia ? ` Se quiser gastar toda a verba, dá para subir para ${porDia} por dia.` : ''}`];
  return baixar;
}
/** O que falta para o anúncio aparecer, loja por loja. `null`: está chegando. */
export const O_QUE_FALTA_DO_LIAME: Record<AnunciosDaLoja['situacao'], string | null> = {
  sem_liame: 'O anúncio do Instagram e do Google vem do Liame. Ele ainda não está ligado.',
  sem_permissao: 'O Liame está ligado, mas ainda não pode mandar o resumo do marketing ao Regem.',
  esperando_primeiro: 'O Liame está ligado. O primeiro resumo ainda não chegou.',
  recebendo: null,
};

/** As recusas que dizem que o que está na tela já é outro: o diálogo fecha, e a tela lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set(['PROPOSTA_MUDOU', 'PROPOSTA_NAO_ENCONTRADA', 'AJUSTES_MUDARAM', 'HORA_PASSOU', 'JA_SAIU', 'PEDIDO_USADO', 'PRECO_MUDOU', 'PRATO_FORA', 'CAMPANHAS_INDISPONIVEL']);
