import type { Permissoes } from '../../auth/permissoes';
import { somarDias } from '../../common/data';
import { somarExpedientes } from '../governo/governo.dias';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { DIAS_A_FRENTE, EventoDoPrazo, compararEventos, diasParados, utilAntes } from './dados.regras';
import { abre } from './quem-abre';

// SE VAZAR — as contas puras da fase CD3 (protótipo `mockups/regem-dados-da-loja.html`, aba "Vazou", CD-11 e CD-12): os prazos, a situação do
// caso, os passos, o que o aparelho alcançava e as perguntas da lei. Sem banco aqui: a lista, a gaveta, o aviso e o Mister leem daqui (V74). A
// prova é o próprio script do protótipo.
//
// O PRAZO CONTA DE QUANDO A LOJA SOUBE, no calendário dela: 3 dias úteis para as pessoas e para a ANPD (Resolução CD/ANPD 15/2024, arts. 6º e
// 9º, lida em 27/12/2026). Dia útil aqui é o do governo: segunda a sexta, fora do feriado nacional (`governo.dias.ts`; o sábado NÃO conta). O
// Carnaval, Corpus Christi e o feriado da cidade não esticam o prazo: só puxam o dia seguro para trás, porque há pouca gente para atender.
//
// O QUE ESTE ARQUIVO NUNCA DECIDE: se a loja precisa avisar. Ele mostra as perguntas da lei com o que o Regem sabe, e a decisão é do presidente.

/** Os dias úteis da lei: avisar; depois, dizer à ANPD que as pessoas receberam; e completar o que ficou sem resposta. */
export const UTEIS_PARA_AVISAR = 3;
export const UTEIS_PARA_DECLARAR = 3;
export const UTEIS_PARA_COMPLETAR = 20;
/** O contrato da DMS com o iFood pede o aviso em 24 horas: a loja avisa a DMS assim que sabe. */
export const HORAS_PARA_A_DMS = 24;
/** O registro fica 5 anos, mesmo quando a loja decide não avisar (art. 10). */
export const MESES_DO_REGISTRO = 60;

/** O que houve. */
export type OQueHouve = 'aparelho' | 'whatsapp' | 'pessoa_errada' | 'outro';
export const O_QUE_HOUVE: readonly OQueHouve[] = ['aparelho', 'whatsapp', 'pessoa_errada', 'outro'];
export const NOME_DO_QUE_HOUVE: Record<OQueHouve, string> = {
  aparelho: 'Celular, tablet ou computador da loja',
  whatsapp: 'WhatsApp da loja clonado',
  pessoa_errada: 'Dado mandado à pessoa errada',
  outro: 'Outra coisa',
};
/** Que aparelho sumiu. */
export type Aparelho = 'celular' | 'tablet' | 'computador';

// ── os prazos ─────────────────────────────────────────────────────────────────
export type Decisao = 'avisar' | 'nao_avisar';
/** O que as contas precisam saber de um caso — nunca o nome de ninguém. */
export interface CasoParaAConta {
  /** O dia em que a loja soube, no calendário dela (AAAA-MM-DD), e o instante. */
  soubeDia: string;
  soubeEm: Date;
  decisao: Decisao | null;
  decididoDia: string | null;
  avisouPessoasDia: string | null;
  avisouAnpdDia: string | null;
  declarouDia: string | null;
  completouDia: string | null;
}
export interface PrazosDoCaso {
  /** O último dia para avisar, e o dia seguro (o último dia com gente antes dele). */
  ultimo: string;
  seguro: string;
  /** Até quando a empresa pequena PODERIA ter. Só se mostra: tem exceção, e a conta não usa. */
  dobro: string;
  dmsAte: Date;
  /** Dizer à ANPD que as pessoas receberam: 3 dias úteis depois do último dia. */
  declararAte: string;
  /** Completar o que ficou sem resposta: 20 dias úteis depois do aviso à ANPD. Nulo enquanto ela não foi avisada. */
  completarAte: string | null;
  /** Até quando o registro fica guardado. */
  guardarAte: string;
}

export function prazosDoCaso(c: CasoParaAConta, feriadosDaLoja: readonly string[] = []): PrazosDoCaso {
  const ultimo = somarExpedientes(c.soubeDia, UTEIS_PARA_AVISAR);
  const vespera = somarDias(ultimo, -1);
  const seguro = utilAntes(vespera, diasParados(somarDias(vespera, -40), vespera, feriadosDaLoja));
  // Os 5 anos contam do último registro: o que se anotou por último fica o tempo inteiro.
  const registro = [c.soubeDia, c.decididoDia, c.avisouPessoasDia, c.avisouAnpdDia, c.declarouDia, c.completouDia].filter((d): d is string => !!d).sort().pop()!;
  return {
    ultimo,
    // Soube na sexta à noite de um feriado: o dia seguro nunca vem antes do dia em que a loja soube.
    seguro: seguro < c.soubeDia ? c.soubeDia : seguro,
    dobro: somarExpedientes(c.soubeDia, UTEIS_PARA_AVISAR * 2),
    dmsAte: new Date(c.soubeEm.getTime() + HORAS_PARA_A_DMS * 3_600_000),
    declararAte: somarExpedientes(ultimo, UTEIS_PARA_DECLARAR),
    completarAte: c.avisouAnpdDia ? somarExpedientes(c.avisouAnpdDia, UTEIS_PARA_COMPLETAR) : null,
    guardarAte: somarMeses(registro, MESES_DO_REGISTRO),
  };
}

/** Avisou quem precisava? As pessoas E a ANPD. */
export const avisouTodos = (c: CasoParaAConta): boolean => !!c.avisouPessoasDia && !!c.avisouAnpdDia;

/**
 * Onde o caso está: falta decidir; decidiu (ou já começou a) avisar e ainda falta alguém; avisou e falta dizer à ANPD ou completar; ou guardado.
 * O caso guardado continua com os passos que faltam à mostra: guardar é a decisão, não o fim do trabalho.
 */
export type SituacaoDoCaso = 'decidir' | 'avisar' | 'completar' | 'guardado';
export function situacaoDoCaso(c: CasoParaAConta, p: PrazosDoCaso, hoje: string): SituacaoDoCaso {
  if (c.decisao === 'nao_avisar') return 'guardado';
  if (!avisouTodos(c)) return c.decisao === 'avisar' ? 'avisar' : 'decidir';
  return c.declarouDia && (c.completouDia || (p.completarAte !== null && p.completarAte < hoje)) ? 'guardado' : 'completar';
}
/** O prazo de avisar ainda corre? */
export const prazoCorrendo = (s: SituacaoDoCaso): boolean => s === 'decidir' || s === 'avisar';

/** O que cai em "Os próximos dias": decidir se avisa, dizer à ANPD, completar. */
export interface EventoDoCaso extends EventoDoPrazo { oQue: 'avisar' | 'declarar' | 'completar' }
export function eventosDoCaso(id: string, c: CasoParaAConta, p: PrazosDoCaso, hoje: string): EventoDoCaso[] {
  const s = situacaoDoCaso(c, p, hoje);
  const datas: [string | null, EventoDoPrazo['qual'], EventoDoCaso['oQue']][] = prazoCorrendo(s)
    ? [[p.seguro, 'seguro', 'avisar'], [p.ultimo, 'ultimo', 'avisar']]
    : s === 'completar'
      ? [[c.declarouDia ? null : p.declararAte, 'ultimo', 'declarar'], [c.completouDia ? null : p.completarAte, 'ultimo', 'completar']]
      : [];
  return datas.flatMap(([dia, qual, oQue]) => {
    const faltam = dia ? diasEntre(hoje, dia) : -1;
    return dia && faltam >= 0 && faltam <= DIAS_A_FRENTE ? [{ id, dia, qual, oQue, faltam }] : [];
  });
}
/** Os dias dos casos e os dos pedidos numa lista só. No mesmo dia e no mesmo tipo, o caso vem antes. */
export const juntarEventos = <A extends EventoDoPrazo, B extends EventoDoPrazo>(casos: readonly A[], pedidos: readonly B[]): (A | B)[] =>
  [...casos, ...pedidos].sort(compararEventos);

/** O caso que vence primeiro em cima; os guardados, do mais novo ao mais antigo. O id desempata (V168). */
export function compararCasos(a: { id: string; situacao: SituacaoDoCaso; soubeDia: string; seguro: string }, b: typeof a): number {
  const peso = { decidir: 0, avisar: 0, completar: 1, guardado: 2 };
  if (peso[a.situacao] !== peso[b.situacao]) return peso[a.situacao] - peso[b.situacao];
  const [x, y] = a.situacao === 'guardado' ? [b.soubeDia, a.soubeDia] : [a.seguro, b.seguro];
  return x !== y ? (x < y ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ── os passos ─────────────────────────────────────────────────────────────────
/**
 * Os passos. Os três do Regem só contam como feitos pelo que o BANCO mostra (a sessão cortada, o aparelho desligado, o PIN que mudou): nunca
 * porque alguém disse (V142). Os outros são da loja, e a prova é o dia e a hora que ela marca.
 */
export type PassoDoRegem = 'sessoes' | 'aparelho' | 'pins';
export type PassoDaLoja =
  | 'whatsapp' | 'chip' | 'senhas' | 'boletim' | 'aparelhos_ligados' | 'duas_etapas' | 'operadora' | 'pedir_apagar' | 'tirar_acesso' | 'parar';
export type PassoId = PassoDoRegem | PassoDaLoja;
export const PASSOS_DO_REGEM: readonly PassoDoRegem[] = ['sessoes', 'aparelho', 'pins'];
export const ehDoRegem = (p: PassoId): p is PassoDoRegem => (PASSOS_DO_REGEM as readonly string[]).includes(p);
export interface Passo { id: PassoId; titulo: string; detalhe: string; botao: string }

const JA_FIZ = 'Já fiz';
const P = (id: PassoId, titulo: string, detalhe: string, botao = JA_FIZ): Passo => ({ id, titulo, detalhe, botao });
const DO_APARELHO: readonly Passo[] = [
  P('sessoes', 'Tirar o Regem do aparelho', 'O botão "Perdi o celular"', 'Perdi o celular'),
  P('aparelho', 'Desligar o aparelho da loja', 'Ele só volta com um código novo', 'Desligar'),
  P('whatsapp', 'Pôr o WhatsApp da loja em outro aparelho', 'O do que sumiu cai na hora'),
  P('chip', 'Bloquear o chip na operadora', 'Por telefone'),
  P('pins', 'Trocar o PIN de quem usava', 'Em Cadastros › Colaboradores, na ficha da pessoa', 'Já troquei'),
  P('senhas', 'Trocar as senhas salvas nele', 'E-mail da loja e iFood'),
  P('boletim', 'Fazer o boletim de ocorrência', 'Pela internet ou na delegacia'),
];
/**
 * Num computador não há chip: mandar bloquear deixaria a loja sem o próprio número. E o WhatsApp dele é uma conexão do celular da loja, que continua com
 * ela: é por esse celular que ele sai. O tablet pode ter chip, ou não.
 */
const DO_COMPUTADOR: readonly Passo[] = DO_APARELHO.flatMap((p) =>
  p.id === 'chip' ? [] : [p.id === 'whatsapp' ? P('aparelhos_ligados', 'Tirar o computador do WhatsApp da loja', 'No celular da loja: Configurações, Aparelhos conectados') : p],
);
const DO_TABLET: readonly Passo[] = DO_APARELHO.map((p) => (p.id === 'chip' ? { ...p, detalhe: 'Por telefone, se ele tinha chip' } : p));
const DO_CASO: Record<OQueHouve, readonly Passo[]> = {
  aparelho: DO_APARELHO,
  whatsapp: [
    P('aparelhos_ligados', 'Tirar os outros aparelhos do WhatsApp', 'No celular da loja: Configurações, Aparelhos conectados'),
    P('duas_etapas', 'Ligar a confirmação em duas etapas', 'No celular da loja: Configurações, Conta'),
    P('operadora', 'Falar com a operadora', 'Pergunte se alguém pediu outro chip com o número da loja'),
    P('senhas', 'Trocar a senha do e-mail da loja', 'É por ele que se recupera a conta'),
    P('boletim', 'Fazer o boletim de ocorrência', 'Pela internet ou na delegacia'),
  ],
  pessoa_errada: [
    P('pedir_apagar', 'Pedir para a pessoa apagar', 'Por escrito, e guarde a resposta'),
    P('tirar_acesso', 'Tirar o acesso ao que foi mandado', 'Apague a mensagem para todos, ou desligue o link'),
  ],
  outro: [
    P('parar', 'Parar o que está vazando', 'Feche o acesso, tire do ar ou desligue'),
    P('senhas', 'Trocar as senhas que alguém pode ter visto', 'E-mail da loja, iFood e banco'),
    P('boletim', 'Fazer o boletim de ocorrência', 'Se foi crime, pela internet ou na delegacia'),
  ],
};
/** Os que a loja marca à mão, em qualquer caso. */
export const PASSOS_DA_LOJA: readonly PassoDaLoja[] = [...new Set(Object.values(DO_CASO).flatMap((l) => l.map((p) => p.id)))].filter((id): id is PassoDaLoja => !ehDoRegem(id));
/** O que o caso tem, para saber que passos cabem. */
export interface OQueOCasoTem {
  oQue: OQueHouve;
  aparelho: Aparelho | null;
  /** Quem usava o Regem no aparelho foi escolhido? Essa pessoa tinha PIN quando o caso abriu? E há um aparelho pareado? */
  temQuemUsava: boolean;
  temPin: boolean;
  temAparelho: boolean;
  /** O WhatsApp da loja estava nele? Nulo: não se sabe, e o passo aparece. */
  whatsappNele: boolean | null;
}
const osDaLista = (c: OQueOCasoTem): readonly Passo[] => (c.aparelho === 'computador' ? DO_COMPUTADOR : c.aparelho === 'tablet' ? DO_TABLET : DO_CASO[c.oQue]);
/** Os passos deste caso, na ordem de fazer. Passo que não tem em quem agir não aparece. */
export const passosDoCaso = (c: OQueOCasoTem): Passo[] =>
  osDaLista(c).filter((p) => {
    if (p.id === 'sessoes') return c.temQuemUsava;
    if (p.id === 'pins') return c.temQuemUsava && c.temPin;
    if (p.id === 'aparelho') return c.temAparelho;
    const oWhatsappDele = c.oQue === 'aparelho' && (p.id === 'whatsapp' || p.id === 'aparelhos_ligados');
    return !oWhatsappDele || c.whatsappNele !== false;
  });
/** Que passos a loja marca à mão neste caso (os do Regem se provam sozinhos). */
export const marcaDaLoja = (c: OQueOCasoTem, passo: unknown): passo is PassoDaLoja => passosDoCaso(c).some((p) => p.id === passo && !ehDoRegem(p.id));

/**
 * O corte vale para este caso? Só o que veio depois de o aparelho sumir. Sem a hora em que sumiu, vale o das 24 horas antes de a loja saber: quem
 * tocou "Perdi o celular" antes de abrir o caso não precisa tocar de novo.
 */
export const valeParaOCaso = (feitoEm: Date | null, c: { foiEm: Date | null; soubeEm: Date }): boolean =>
  !!feitoEm && feitoEm.getTime() >= (c.foiEm ? c.foiEm.getTime() : c.soubeEm.getTime() - 24 * 3_600_000);

/** Por quantos minutos o Regem ficou aberto no aparelho: do sumiço ao corte. Nulo sem uma das pontas. */
export const minutosAberto = (foiEm: Date | null, fechouEm: Date | null): number | null =>
  foiEm && fechouEm && fechouEm >= foiEm ? Math.floor((fechouEm.getTime() - foiEm.getTime()) / 60_000) : null;

// ── o que estava nele ─────────────────────────────────────────────────────────
/** Os grupos de dado de pessoa que um acesso alcança. Só contagem: nenhum nome, nenhum conteúdo. */
export type GrupoDeDado = 'clientes' | 'conversas' | 'equipe' | 'candidatos' | 'notas';
export const GRUPOS: readonly GrupoDeDado[] = ['clientes', 'conversas', 'equipe', 'candidatos', 'notas'];
export const NOME_DO_GRUPO: Record<GrupoDeDado, string> = {
  clientes: 'Clientes', conversas: 'Conversas do WhatsApp', equipe: 'Quem trabalha na loja', candidatos: 'Candidatos', notas: 'Notas com CPF',
};
/** O que o acesso de uma pessoa alcança: tudo, para o presidente; o que o perfil dela abre, para os outros. */
export const alcancaPeloPerfil = (nivel: string | null, permissoes: Permissoes | null | undefined): GrupoDeDado[] => GRUPOS.filter((g) => abre(g, nivel, permissoes));
/** O que um aparelho pareado mostra sem ninguém entrar. O computador do servidor guarda a base da loja. */
const DO_TIPO: Record<string, readonly GrupoDeDado[]> = {
  servidor_local: ['clientes', 'equipe', 'notas'], pdv: ['clientes'], salao: ['clientes'], estacao_impressao: ['clientes'], terminal_ponto: ['equipe'],
};
export const alcancaPeloAparelho = (tipo: string | null): GrupoDeDado[] => [...(DO_TIPO[String(tipo)] ?? [])];

/** O que se contou no dia em que o caso nasceu (gravado nele: a conta de depois já seria outra). Só grupo e número. */
export interface Alcance {
  /** Que dado dava para ver. Vazio: ninguém sabe ainda. */
  grupos: readonly GrupoDeDado[];
  /** Quantos em cada grupo. Nulo: ninguém sabe. */
  clientes: number | null;
  conversas: number | null;
  /** Quantas conversas falam de alergia: dado de saúde. */
  saude: number | null;
  equipe: number | null;
  candidatos: number | null;
  notas: number | null;
  /** Entre a equipe e os candidatos, quem tem menos de 18 ou 60 anos ou mais. Do cliente, o Regem só tem o dia e o mês. */
  idade: number | null;
  /** Quantas pessoas, quando foi alguém que contou (o dado mandado à pessoa errada). Vale por cima da soma. */
  dito: number | null;
}
export const SEM_ALCANCE: Alcance = { grupos: [], clientes: null, conversas: null, saude: null, equipe: null, candidatos: null, notas: null, idade: null, dito: null };
/** Quantas pessoas, somando os grupos que se conhecem. As conversas e as notas são de clientes: não somam de novo. */
export function quantasPessoas(a: Alcance): number | null {
  if (a.dito !== null) return a.dito;
  const l = [a.clientes ?? a.conversas ?? a.notas, a.equipe, a.candidatos].filter((n): n is number => n !== null);
  return l.length ? l.reduce((s, n) => s + n, 0) : null;
}

// ── precisa avisar? ───────────────────────────────────────────────────────────
/** As perguntas da lei (Resolução CD/ANPD 15/2024, art. 5º). Quem responde é o presidente; aqui só vai o que o Regem sabe de cada uma. */
export type PerguntaId = 'prejudicar' | 'saude' | 'senha' | 'muita_gente' | 'idade' | 'cartao' | 'abriu';
export const PERGUNTAS: readonly PerguntaId[] = ['prejudicar', 'saude', 'senha', 'muita_gente', 'idade', 'cartao', 'abriu'];
export const TEXTO_DA_PERGUNTA: Record<PerguntaId, string> = {
  prejudicar: 'Pode prejudicar alguém?',
  saude: 'Tem dado de saúde?',
  senha: 'Tem senha?',
  muita_gente: 'É muita gente?',
  idade: 'Tem criança, adolescente ou idoso?',
  cartao: 'Tem número de cartão?',
  abriu: 'Alguém abriu o Regem?',
};
/** "Sim" pesa para avisar; "não" ajuda a não avisar; sem resposta, vale o que o Regem sabe. */
export type Resposta = 'sim' | 'nao';
export type Peso = 'pesa' | 'ajuda' | 'falta';
export type Respostas = Partial<Record<PerguntaId, Resposta>>;
export const pesoDaResposta = (r: Resposta): Peso => (r === 'sim' ? 'pesa' : 'ajuda');

/** O que o Regem sabe, sem interpretar: o número dele e o peso que ele sugere. Sem o dado, "falta saber" (nunca "não"). */
export function pesoDoFato(id: PerguntaId, f: { oQue: OQueHouve; alcance: Alcance }): Peso {
  const a = f.alcance;
  const conta = (n: number | null): Peso => (n === null ? 'falta' : n > 0 ? 'pesa' : 'ajuda');
  switch (id) {
    case 'prejudicar': return a.grupos.length ? 'pesa' : 'falta';
    // Nenhuma conversa com a palavra não prova que não há dado de saúde: as fichas da equipe também contam.
    case 'saude': return a.saude ? 'pesa' : 'falta';
    case 'senha': return f.oQue === 'aparelho' ? 'pesa' : 'falta';
    case 'muita_gente': return conta(quantasPessoas(a));
    // Só o que se achou pesa: do cliente, ninguém sabe o ano.
    case 'idade': return a.idade ? 'pesa' : 'falta';
    // O Regem não guarda número de cartão. No que foi mandado por engano, ou num WhatsApp clonado, só a loja sabe.
    case 'cartao': return f.oQue === 'aparelho' ? 'ajuda' : 'falta';
    // O Regem anota o que se MUDA, não o que se olha: nunca responde sozinho que ninguém abriu.
    case 'abriu': return 'falta';
  }
}
