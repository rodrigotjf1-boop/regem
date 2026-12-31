import { somarDias } from '../../../common/data';

// AS CONTAS DE QUEM TEVE PROBLEMA (RC3 e RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`): a situação de cada pessoa, a ordem da
// lista, o que cabe no limite da loja, quem voltou a pedir e a demora de cada resposta. Tudo aqui é puro: a tela, a gravação e o Mister
// perguntam a ESTAS funções, para o que se mostra ser o que se faz (V74).

export const MOTIVOS_DO_PROBLEMA = ['atraso', 'faltou', 'errado', 'murcha', 'frio', 'embalagem', 'entregador', 'cobranca'] as const;
export type MotivoDoProblema = (typeof MOTIVOS_DO_PROBLEMA)[number];
export const NOME_DO_PROBLEMA: Readonly<Record<MotivoDoProblema, string>> = {
  atraso: 'Atraso', faltou: 'Faltou algo', errado: 'Veio trocado', murcha: 'Batata murcha', frio: 'Chegou frio', embalagem: 'Embalagem', entregador: 'Entregador', cobranca: 'Cobrança',
};
export const ehProblema = (m: unknown): m is MotivoDoProblema => (MOTIVOS_DO_PROBLEMA as readonly unknown[]).includes(m);

// ─── os prazos ───────────────────────────────────────────────────────

/** A compra pela internet: a loja responde em até 5 dias (Decreto 7.962/2013). */
export const DIAS_DA_LEI = 5;
export const prazoDaLei = (dia: string): string => somarDias(dia, DIAS_DA_LEI);
/** Até 24 horas depois da última mensagem do cliente, a conversa está aberta e a mensagem é de graça. */
export const JANELA_MS = 24 * 3_600_000;
export const fechaEm = (ultimaMensagem: number): number => ultimaMensagem + JANELA_MS;
/** Quem pediu de novo em até 30 dias voltou. */
export const DIAS_PARA_VOLTAR = 30;
/** O brinde vale 30 dias. */
export const DIAS_DO_BRINDE = 30;
/** A tela e a conta de "Valeu a pena?" olham 90 dias para trás. */
export const DIAS_DOS_PROBLEMAS = 90;

// ─── a situação ─────────────────────────────────────────────────────────

/** `nao`: não se manda, e a linha diz por quê. */
export const SITUACOES_DO_PROBLEMA = ['mandar', 'conferir', 'fechada', 'mandada', 'voltou', 'nao'] as const;
export type SituacaoDoProblema = (typeof SITUACOES_DO_PROBLEMA)[number];
export const NOME_DA_SITUACAO_DO_PROBLEMA: Readonly<Record<SituacaoDoProblema, string>> = {
  mandar: 'Mandar a desculpa', conferir: 'Falta conferir', fechada: 'Conversa fechada', mandada: 'Mandada', voltou: 'Voltou a pedir', nao: 'Não mandada',
};

/** Por que esta pessoa não recebe mensagem. */
export type PorQueNao = 'falei' | 'nao_foi_erro' | 'outro' | 'no_atendimento' | 'sair' | 'sem_telefone' | 'sem_whatsapp' | 'prazo';
/** Por onde a mensagem sai: a conversa aberta é de graça; fechada, só com modelo aprovado e paga. No QR Code não há janela. */
export type Conversa = { como: 'aberta'; ate: number | null } | { como: 'fechada' } | { como: 'nenhuma' };

export interface ParaASituacaoDoProblema {
  dia: string;
  confirmado: boolean;
  /** A desculpa que vale (mandada, saindo ou sem a certeza de ter saído). */
  desculpa: boolean;
  voltou: boolean;
  /** O que a equipe decidiu, aqui ou no caso do Atendimento. */
  decidido: 'falei' | 'nao_foi_erro' | 'outro' | 'no_atendimento' | null;
  pediuSair: boolean;
  temTelefone: boolean;
  conversa: Conversa;
}

export function situacaoDoProblema(p: ParaASituacaoDoProblema, hoje: string): { sit: SituacaoDoProblema; porQueNao: PorQueNao | null } {
  const nao = (porQueNao: PorQueNao) => ({ sit: 'nao' as const, porQueNao });
  const e = (sit: SituacaoDoProblema) => ({ sit, porQueNao: null });
  if (p.desculpa) return e(p.voltou ? 'voltou' : 'mandada');
  if (p.decidido) return nao(p.decidido);
  if (hoje > prazoDaLei(p.dia)) return nao('prazo');
  if (p.pediuSair) return nao('sair');
  if (!p.confirmado) return e('conferir');
  if (!p.temTelefone) return nao('sem_telefone');
  if (p.conversa.como === 'nenhuma') return nao('sem_whatsapp');
  return e(p.conversa.como === 'aberta' ? 'mandar' : 'fechada');
}

const VEZ: Readonly<Record<SituacaoDoProblema, number>> = { mandar: 0, conferir: 1, fechada: 2, mandada: 3, voltou: 4, nao: 5 };
type NaLista = { id: string; sit: SituacaoDoProblema; emMs: number; conversaAte: number | null };
const SEM_FIM = Number.MAX_SAFE_INTEGER;
/** A conversa que fecha antes vem antes. O id desempata (V168). */
export const porQuemFechaAntes = (a: NaLista, b: NaLista): number => (a.conversaAte ?? SEM_FIM) - (b.conversaAte ?? SEM_FIM) || maisNovo(a, b);
const maisNovo = (a: NaLista, b: NaLista): number => b.emMs - a.emMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const pedeResposta = (x: { sit: SituacaoDoProblema }): boolean => x.sit === 'mandar' || x.sit === 'conferir';
/** A ordem da lista: o que espera a pessoa primeiro, e o resto do mais novo para o mais antigo. */
export const ordemDosProblemas = (a: NaLista, b: NaLista): number => VEZ[a.sit] - VEZ[b.sit] || (pedeResposta(a) ? porQuemFechaAntes(a, b) : maisNovo(a, b));

// ─── o limite da loja ─────────────────────────────────────────────────────

/** Em centavos, pelo preço do cardápio: é o que o cliente ganha, e é fácil de conferir. */
export interface Limites {
  caso: number;
  /** Um brinde a cada tantos dias, para a mesma pessoa. */
  diasPorCliente: number;
  /** Em cada loja. */
  dia: number;
  /** Na empresa inteira. */
  mes: number;
}
export const OPCOES_DO_LIMITE = { caso: [1000, 1500, 2500], diasPorCliente: [30, 60, 90], dia: [4000, 6000, 10000], mes: [20000, 40000, 80000] } as const;
/** O que a janela do limite mostra marcado na primeira vez. Nada disso vale antes de o presidente guardar. */
export const LIMITE_SUGERIDO: Limites = { caso: 1500, diasPorCliente: 30, dia: 6000, mes: 40000 };

/** O valor que um prêmio do Clube pode chegar a ter, em centavos. Nulo: não dá para dizer antes de a pessoa pedir (frete grátis, porcentagem sem teto). */
export function valorDoPremio(p: { tipo: string; valor: number; teto: number | null }): number | null {
  if (p.tipo === 'valor') return Math.round(p.valor * 100);
  return p.tipo === 'percentual' && p.teto ? Math.round(p.teto * 100) : null;
}

/** O que já saiu, e o dia do último brinde desta pessoa. */
export interface JaSaiu {
  dia: number;
  mes: number;
  ultimaDoCliente: string | null;
}
export type NaoCabe = 'sem_limite' | 'caso' | 'cliente' | 'dia' | 'mes';

/** Cabe no limite? Nulo: cabe. A mesma conta na tela, na troca do brinde e na gravação, onde a linha do limite está travada. */
export function naoCabe(l: Limites | null, s: JaSaiu, valor: number, hoje: string): NaoCabe | null {
  if (!l) return 'sem_limite';
  if (!(valor > 0) || valor > l.caso) return 'caso';
  if (s.ultimaDoCliente && hoje < somarDias(s.ultimaDoCliente, l.diasPorCliente)) return 'cliente';
  if (s.dia + valor > l.dia) return 'dia';
  return s.mes + valor > l.mes ? 'mes' : null;
}

// ─── valeu a pena? ───────────────────────────────────────────────────────

/** Com menos gente que isto, a porcentagem engana: a tela mostra só os números. */
export const GENTE_PARA_DIZER = 10;
export interface Conta {
  gente: number;
  voltaram: number;
  /** "68%". Vazio: ainda não dá para dizer. */
  parte: string;
}
export const contaDe = (l: readonly { voltou: boolean }[]): Conta => {
  const voltaram = l.filter((x) => x.voltou).length;
  return { gente: l.length, voltaram, parte: l.length < GENTE_PARA_DIZER ? '' : `${Math.round((100 * voltaram) / l.length)}%` };
};
/** Só quem teve o problema confirmado entra, com e sem a desculpa. */
export function valeuAPena(l: readonly { confirmado: boolean; desculpa: boolean; voltou: boolean }[]): { com: Conta; sem: Conta } {
  const confirmados = l.filter((x) => x.confirmado);
  return { com: contaDe(confirmados.filter((x) => x.desculpa)), sem: contaDe(confirmados.filter((x) => !x.desculpa)) };
}

// ─── quem é a pessoa ─────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
/** De quanto em quanto tempo pede. Pelo primeiro e pelo último pedido, sem contar valores. */
export function costumeDe(pedidos: number, primeiro: number | null, ultimo: number | null): string {
  if (pedidos <= 1) return 'Primeiro pedido';
  if (pedidos === 2) return 'Segundo pedido';
  if (primeiro == null || ultimo == null || ultimo <= primeiro) return 'Já pediu outras vezes';
  const cada = (ultimo - primeiro) / DIA_MS / (pedidos - 1);
  if (cada <= 10) return 'Pede toda semana';
  if (cada <= 20) return 'Pede a cada 15 dias';
  return cada <= 45 ? 'Pede uma vez por mês' : 'Pede de vez em quando';
}

// ─── o registro do mês ─────────────────────────────────────────────────────

/** Uma reclamação do registro: o dia em que chegou e o dia em que foi resolvida. */
export interface DoRegistro {
  dia: string;
  resolvida: string | null;
}
const emDias = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DIA_MS;
/** Quantos dias entre um e outro. No mesmo dia, zero. */
export const diasEntre = (de: string, ate: string): number => Math.max(0, emDias(ate) - emDias(de));
export interface ContasDoMes {
  total: number;
  abertas: number;
  resolvidas: number;
  /** Em dias, com uma casa ("1,3"). Vazio: nenhuma resolvida, e zero não é a média de ninguém (V117). */
  demora: string;
}
export function contasDoMes(l: readonly DoRegistro[]): ContasDoMes {
  const feitas = l.filter((x) => x.resolvida);
  const media = feitas.length ? feitas.reduce((t, x) => t + diasEntre(x.dia, x.resolvida!), 0) / feitas.length : null;
  return { total: l.length, abertas: l.length - feitas.length, resolvidas: feitas.length, demora: media === null ? '' : media.toFixed(1).replace('.', ',') };
}
/** O último dia de cada reclamação da compra pelo cardápio que ainda espera resposta, da que vence antes para a que vence depois. */
export const relogioDaLei = (l: readonly DoRegistro[]): string[] => l.filter((x) => !x.resolvida).map((x) => prazoDaLei(x.dia)).sort();

/** O mês civil, do primeiro ao último dia. */
export function mesCivil(mes: string): { de: string; ate: string } {
  const de = `${mes}-01`;
  const [ano, m] = mes.split('-').map(Number);
  return { de, ate: new Date(Date.UTC(ano, m, 0)).toISOString().slice(0, 10) };
}
