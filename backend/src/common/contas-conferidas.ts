import { ConflictException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { ehServidorLocal } from './modo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CONTAS A PAGAR CONFERIDAS (fase C1 do protótipo `mockups/regem-contas-a-pagar.html`; mig 613, só nuvem) — a CHAVE e a PORTA.
//
// O módulo que confere, segura e guarda a prova da baixa é `modules/contas-a-pagar`, e só sobe na NUVEM. O Financeiro, o
// Recebimento, os Pedidos e os Fornecedores sobem também no servidor da loja: eles não importam aquele módulo (ERR-321) — só leem
// esta chave e, onde precisam, pedem a porta pelo símbolo `PORTA_DAS_CONTAS`, com `@Optional()`.
//
// DESLIGADA (o padrão), nada muda: a conta entra, é paga e é estornada como sempre.

/**
 * A conferência das contas a pagar está ligada NESTA instalação? Só na nuvem e só com `CONTAS_CONFERIDAS=1` (o dono liga). No
 * servidor da loja é sempre não (CB-15): a tela diz que precisa de internet.
 */
export const contasConferidasLigada = (): boolean => !ehServidorLocal() && process.env.CONTAS_CONFERIDAS === '1';

/**
 * Para o `where` de quem avisa dos vencimentos: a conta que a pessoa já disse que pagou espera o comprovante e para de avisar (CB-6).
 * Com a chave desligada a consulta não muda (a tabela é só da nuvem).
 */
export const semAsQueEsperamOComprovante = (tituloId: SQL, tenantId: SQL): SQL =>
  contasConferidasLigada()
    ? sql`and not exists (select 1 from conta_pagar_baixa cpb where cpb.tenant_id = ${tenantId} and cpb.titulo_id = ${tituloId} and cpb.situacao = 'esperando')`
    : sql``;

/** O que cada caminho antigo responde com a chave ligada: o motivo e por onde se faz. */
export const RECUSAS_DA_CONTA = {
  lancar: {
    code: 'CONTA_PEDE_CONFERENCIA',
    message: 'Antes de lançar uma conta a pagar, o Regem confere quem recebe e pede o seu PIN de aprovação. Lance em Financeiro › Contas a pagar.',
  },
  mudar: {
    code: 'CONTA_CONFERIDA_NAO_MUDA',
    message: 'O valor, o fornecedor e a foto de uma conta a pagar não mudam depois de conferidos. Desfaça o lançamento e lance de novo.',
  },
  baixar: {
    code: 'BAIXA_PEDE_PROVA',
    message: 'A baixa de uma conta a pagar fecha com o pagamento achado no extrato ou com o PIN de aprovação do presidente, em Financeiro › Contas a pagar.',
  },
  desfazer: {
    code: 'CONTA_PEDE_O_PRESIDENTE',
    message: 'Desfazer o lançamento ou a baixa de uma conta a pagar é do presidente, em Financeiro › Contas a pagar.',
  },
  fornecedor: {
    code: 'FORNECEDOR_PEDE_PIN',
    message: 'O CNPJ, o telefone e o e-mail do fornecedor mudam com o PIN de aprovação, em Cadastros › Fornecedores › Como ele recebe.',
  },
} as const;

/** O que o Financeiro acabou de gravar, para quem guarda a prova na mesma transação. */
export interface FeitoNaConta {
  tituloId: string;
  /** A baixa lançada, ou a que foi desfeita; nulo no cancelamento. */
  lancamentoId: string | null;
  centavos: number;
  /** A conta ficou quitada? */
  quitado: boolean;
}

/** Quem passa pela porta (o módulo das contas) diz que já conferiu. Os outros recebem o motivo e o caminho. */
export interface OpcoesDaPorta {
  /** Só `modules/contas-a-pagar` manda: quem recebe foi conferido e a pessoa deu o PIN (ou a prova). */
  conferida?: boolean;
  /** Com a linha do título travada e nada gravado ainda: a última conferência de quem chama (a exceção desfaz tudo). */
  aoTravar?: (tx: any, tituloId: string) => Promise<void>;
  /** Na mesma transação, depois de gravar e antes de confirmar: a prova entra junto, ou nada entra. */
  antesDeConfirmar?: (tx: any, feito: FeitoNaConta) => Promise<void>;
}

/**
 * Recusa a escrita de uma conta A PAGAR que não veio pela conferência. A conta a RECEBER segue como sempre; com a chave desligada,
 * tudo segue como sempre.
 */
export function exigirContaConferida(tipo: string | null | undefined, o: OpcoesDaPorta | undefined, recusa: keyof typeof RECUSAS_DA_CONTA): void {
  if ((tipo ?? 'pagar') !== 'pagar' || o?.conferida || !contasConferidasLigada()) return;
  throw new ConflictException({ ...RECUSAS_DA_CONTA[recusa] });
}

/** A conta que nasce da mercadoria conferida (Recebimento ou Pedidos). */
export interface ContaDaMercadoria {
  tenantId: string;
  unidadeId: string | null;
  fornecedorId: string;
  descricao: string;
  valorCentavos: number;
  vencimento: string | null;
  origem: 'recebimento' | 'compra';
  origemId: string;
  atorId: string | null;
  /** A foto do papel, quando a conta veio de uma. */
  fotoRef?: string | null;
}

/** A porta para os módulos que sobem dos dois lados. */
export interface PortaDasContas {
  /**
   * A conta da mercadoria passa pela conferência ANTES de ser lançada, na transação de quem chama. `true` = ficou segurada: nada
   * entra nas contas, e quem chama não insere o título.
   */
  segurarAContaDaMercadoria(tx: any, conta: ContaDaMercadoria): Promise<boolean>;
}

export const PORTA_DAS_CONTAS = Symbol('PORTA_DAS_CONTAS');
