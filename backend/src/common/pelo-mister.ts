import type { AuthUser } from '../auth/auth-user';

// O QUE UMA ÁREA OFERECE AO MISTER — só os tipos. Quem decide quem pode, o que sai e o motivo da recusa é a área, pelo serviço "pelo Mister"
// dela; o Mister leva a pergunta, mostra a proposta e, com o toque no botão ou o PIN conferido, pede que ela faça. A área não importa o Mister,
// e o Mister não consulta o banco da área (`modules/mister/pecas/`).

type Dados = Record<string, unknown>;

/** O que a pessoa vê agora: sem os valores em reais, a área não os põe nem na resposta nem na recusa. */
export type VistaDoMister = { valores: boolean };

/** Por que não deu, nos nomes que a conversa usa (`mister-motivo.ts`). */
export type PorqueNaoDeu = 'perfil' | 'so_na_tela' | 'falta_dado' | 'nao_tem' | 'seguranca';
/** `rota`: a tela onde se resolve o que a conversa não faz. `caminhos`: o que dá para fazer no lugar. */
export interface SemPronto {
  erro: string;
  porque?: PorqueNaoDeu;
  quemPode?: string;
  caminhos?: string[];
  rota?: string;
}

/** A resposta de uma consulta: só leitura. */
export interface LidoPeloMister {
  dados: Dados;
  rota?: string;
  /** O que o link diz. Sem ele, "Abrir no Regem". */
  rotulo?: string;
}

/** O que a mensagem vai mostrar inteiro, e o que se grava para fazer depois: a mensagem e o `ditado` dizem a mesma coisa (V125). */
export interface ProntoPeloMister {
  /** Nulo: é da empresa inteira. */
  lojaId: string | null;
  titulo: string;
  linhas: string[];
  ditado: Dados;
  /** O assunto do pedido: dois pedidos do mesmo assunto, da mesma pessoa, são um só. */
  alvo: string;
  /** Alguém pediu isto antes, e fica sabendo da resposta. `oQue`: sem valores em reais. `negado`: fazer isto é dizer não ao pedido. */
  quemPediu?: { id: string; nome: string; oQue: string; negado?: true };
}

export interface FeitoPeloMister {
  feito: boolean;
  texto: string;
}

export interface AreaPeloMister {
  consultar(u: AuthUser, unidade: string | null, pedido: Dados, vista: VistaDoMister, agora?: Date): Promise<LidoPeloMister | SemPronto>;
  /** Confere com a situação de agora. Não grava nada. */
  preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Dados, vista: VistaDoMister, agora?: Date): Promise<ProntoPeloMister | SemPronto>;
  /** Faz o que foi mostrado, pelo serviço da tela. `chave`: a mesma em cada repetição do mesmo toque. */
  fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Dados }, chave: string, agora?: Date): Promise<FeitoPeloMister>;
  /** Os turnos do caixa em que quem estava não pode ser dito em nenhuma consulta, do abrir ao fechar, em milissegundos. */
  turnosSemNome?(u: AuthUser): Promise<{ id: string; de: number; ate: number }[]>;
}

// ─── Os avisos ───────────────────────────────────────────────────────────────

/**
 * O botão de um aviso: o que ele faz vai escrito com ele, igual ao que a mensagem mostrou; ou a tela que ele abre. `fora`: outro sistema da DMS, pelo nome, e
 * o endereço dele é do código.
 */
export type BotaoDoAviso = { titulo: string } & ({ faz: { acao: string; pronto: ProntoPeloMister } } | { rota: string; diz: string } | { fora: 'regemcast'; diz: string } | { responde: string });

export interface AvisoPeloMister {
  tipo: string;
  /** O mesmo marco nunca avisa duas vezes. */
  marco: string;
  lojaId: string | null;
  titulo: string;
  detalhe: string;
  /** O que acontece se ninguém responder. */
  semResposta: string;
  prazo?: string;
  /** Falso: o aviso aberto se renova, e um novo não abre. */
  podeAbrir: boolean;
  /** Verdadeiro: a hora é a do que se avisa, e não espera o horário comercial. O horário de ficar quieto de cada pessoa continua valendo. */
  aQualquerHora: boolean;
  /** Nesta empresa, agora, só o presidente cuida disto: o gerente não recebe, nem com o aviso marcado para ele. */
  soPresidente?: true;
  fuso: string;
  botoes: BotaoDoAviso[];
}

export interface AvisosDaEmpresa {
  tenantId: string;
  lidaEm: number;
  avisos: AvisoPeloMister[];
}

export interface AreaQueAvisa {
  /** Avisa também a empresa em que ninguém ligou o WhatsApp ao Mister: o aviso aparece em Mister › Para você. Sem ela, só as que alguém ligou. */
  semWhatsapp?: true;
  /** Nulo: a área está desligada, e o que estava aberto fecha calado. `naoLidas`: ficam como estão. */
  ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null>;
  /** A mesma empresa, lida agora: antes de uma mensagem nova. Nulo: não deu para ler. */
  reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null>;
}
