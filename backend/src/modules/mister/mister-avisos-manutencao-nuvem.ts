import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { ParaAvisar, QueAvisa } from '../manutencao-nuvem/pede/para-avisar';
import type { Situacao } from './mister-avisos.regras';

// OS TRÊS AVISOS DA PARTE DA NUVEM DA MANUTENÇÃO (M4; protótipo `mockups/regem-manutencao-preventiva.html`, "No celular"): a queda de luz com os
// prazos da distribuidora, os orçamentos, e "consertar ou trocar". Aqui ficam as regras puras; quem lê é o
// `mister-avisos-manutencao-nuvem.leitura.ts`, e os botões estão em `mister-toques-da-manutencao.ts`.
//
//  • UM AVISO POR EPISÓDIO, sem lembrete e sem "resolvido": fecha quando a situação muda ou quando alguém responde.
//  • A HORA é a da loja. A pergunta da queda sai na hora, com a loja aberta; a da loja que já fechou e a vistoria que vence hoje, a partir das
//    8h30; o resto, a partir das 9h. Nada começa depois das 21h.
//  • O TEXTO é sempre o do código, e o que fica gravado não tem valor: ele vai à parte (`detalheComValor`), só a quem vê quanto custou.
//  • SÃO AVISOS COMUNS, ligados de fábrica: a pessoa desliga em Mister › Avisos e relatórios.

export const TIPOS_DA_MANUTENCAO_NA_NUVEM = ['manutencao_luz', 'manutencao_orcamento', 'manutencao_conta'] as const;
export type TipoDaManutencaoNaNuvem = (typeof TIPOS_DA_MANUTENCAO_NA_NUVEM)[number];
export const ehAvisoDaManutencaoNaNuvem = (t: unknown): t is TipoDaManutencaoNaNuvem => (TIPOS_DA_MANUTENCAO_NA_NUVEM as readonly unknown[]).includes(t);
/** Consertar ou trocar é conta de dinheiro: o aviso vai só ao presidente. */
export const soDoPresidenteNaManutencao = (t: unknown): boolean => t === 'manutencao_conta';

const TIPO_DE: Record<QueAvisa, TipoDaManutencaoNaNuvem> = {
  queda: 'manutencao_luz',
  caso: 'manutencao_luz',
  dia_marcado: 'manutencao_orcamento',
  falta_anotar: 'manutencao_orcamento',
  chegaram: 'manutencao_orcamento',
  sem_resposta: 'manutencao_orcamento',
  conta: 'manutencao_conta',
};

/** O que o aviso leva consigo: a régua, os botões e o "Para você" leem daqui. */
export type DadosDaManutencao = {
  que: QueAvisa;
  /** A queda, o caso, o orçamento ou o aparelho. */
  alvo: string;
  momento: ParaAvisar['momento'];
  /** Até quando faz diferença responder. */
  data: string | null;
  gerenteVe: boolean;
  anotou: string | null;
  detalheComValor?: string;
  semResolvido: true;
};
type OAviso = { tipo: string; dados?: unknown };
const dadosDe = (a: OAviso): Partial<DadosDaManutencao> => (a.dados ?? {}) as Partial<DadosDaManutencao>;

const CEDO = '08:30';
const DE = '09:00';
const ATE = '21:00';

/** Um aviso novo sai agora? O que já está aberto continua, a qualquer hora. */
export function naHoraDaManutencao(a: Pick<ParaAvisar, 'que' | 'fuso' | 'momento' | 'desde' | 'lojaAberta'>, agora: number): boolean {
  if (a.que === 'queda' && a.lojaAberta) return true;
  const relogio = relogioDaLoja(a.fuso);
  const hhmm = relogio.hora(agora);
  return hhmm >= (a.que === 'queda' || a.momento === 'vistoria' ? CEDO : DE) && hhmm < ATE && (a.desde === null || a.desde <= relogio.dia(agora));
}

const situacao = (tenantId: string, a: ParaAvisar): Situacao => {
  const dados: DadosDaManutencao = {
    que: a.que,
    alvo: a.id,
    momento: a.momento,
    data: a.ate,
    gerenteVe: a.gerenteVe,
    anotou: a.anotou,
    ...(a.comValor ? { detalheComValor: a.comValor } : {}),
    semResolvido: true,
  };
  return { tenantId, unidadeId: a.lojaId, tipo: TIPO_DE[a.que], chave: a.episodio, titulo: a.titulo, detalhe: a.texto, dados };
};

export interface AVoltaDeUmaEmpresa {
  tenantId: string;
  avisos: readonly ParaAvisar[];
  /** As chaves já abertas. */
  abertas: ReadonlySet<string>;
  /** As que alguém já respondeu por um botão: não voltam, nem com a leitura de minutos atrás. */
  respondidas: ReadonlySet<string>;
  agora: number;
}
export const situacoesDeUmaEmpresa = (v: AVoltaDeUmaEmpresa): Situacao[] =>
  v.avisos.filter((a) => !v.respondidas.has(a.episodio) && (v.abertas.has(a.episodio) || naHoraDaManutencao(a, v.agora))).map((a) => situacao(v.tenantId, a));

/** Quem anotou o preço que gerou o aviso acabou de ver a novidade na tela: não recebe a mensagem. */
export const jaSabeDaManutencao = (a: OAviso, colaboradorId: string | null | undefined): boolean =>
  ehAvisoDaManutencaoNaNuvem(a.tipo) && !!colaboradorId && dadosDe(a).anotou === colaboradorId;

/**
 * Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque, na resposta e no "Para você". A permissão de Manutenção é conferida à parte.
 * Os orçamentos para comparar são de quem vê os preços: o gerente, só na loja que deixou (MT-13) e com "Ver valores em R$".
 */
export function manutencaoPodeIrA(a: OAviso, quem: { nivel: string | null | undefined; veValores: boolean }): boolean {
  if (!ehAvisoDaManutencaoNaNuvem(a.tipo) || quem.nivel === 'presidente') return true;
  if (soDoPresidenteNaManutencao(a.tipo)) return false;
  const d = dadosDe(a);
  return d.que !== 'chegaram' || (d.gerenteVe === true && quem.veValores);
}

export const TEXTOS_DA_MANUTENCAO_NOS_AVISOS = {
  /** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": o prazo também passa sem ninguém fazer nada. */
  saiu: 'Este aviso já saiu: alguém respondeu, ou algo mudou. Veja em Tarefas › Manutenção.',
  naoESeu: 'O seu acesso à manutenção desta loja mudou, e este aviso não é mais para você.',
  falhou: 'Não consegui anotar agora. Tente daqui a pouco, ou anote em Tarefas › Manutenção.',
} as const;

const SEM_RESPOSTA: Record<Exclude<QueAvisa, 'caso'>, string> = {
  queda: 'a pergunta sai daqui em 3 dias, e nada é anotado',
  dia_marcado: 'nada muda: é só para você saber',
  falta_anotar: 'o preço e o dia continuam por anotar',
  chegaram: 'os orçamentos continuam lá, sem nenhum escolhido',
  sem_resposta: 'ninguém é cobrado, e o pedido continua aberto',
  conta: 'nada muda: a conta continua na ficha do aparelho',
};
/** "Se ninguém responder", no "Para você". Nulo = o aviso não é daqui. */
export function semRespostaNaManutencao(a: OAviso): string | null {
  const { que, momento } = dadosDe(a);
  if (!ehAvisoDaManutencaoNaNuvem(a.tipo) || !que) return null;
  if (que !== 'caso') return SEM_RESPOSTA[que] ?? null;
  return momento === 'vistoria' ? 'amanhã o caso conta como se ninguém tivesse vindo' : 'nada é pedido nem anotado sozinho: o caso continua aberto';
}
