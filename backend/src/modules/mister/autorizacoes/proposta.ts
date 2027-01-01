import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../../common/id-deterministico';
import type { AcaoDaAssinatura } from './autorizacoes.service';
import { CATALOGO, ehTipo, type Tipo } from './catalogo';
import { linhas, UUID, type Executor } from './comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ASSINATURA PEDIDA PELA CONVERSA (AG12, fase SQ3). O "autorizo" escrito não assina nada: o Mister guarda na proposta a frase que a pessoa leu, e a página
// do Regem a mostra inteira e pede o PIN. Quem grava a autorização lê daqui, e não da conversa: só a proposta desta pessoa, autorizada por ela com o
// PIN e em execução agora. Este arquivo não conhece o Mister: é ele que lê daqui o nome e a forma do que guarda.
//
// A chave `autorizacaoId` é do USO de uma frase (`uso.service.ts`): aqui a de antes se chama `antigaId`.

export const PROCEDIMENTO_DE_ASSINAR = 'assinar_autorizacao';
export const ehDaAssinatura = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DE_ASSINAR;
export const PRAZO_DA_ASSINATURA_MIN = 30;

export const TEXTOS_DE_ASSINAR = {
  semPin: 'Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, peça a frase de novo.',
  emAndamento: 'Essa mesma frase está sendo assinada agora. Espere um instante.',
  paraValer: (ate: string): string => `Para valer, assine com o seu PIN nesta página, até as ${ate}.`,
  recusada: 'Certo, nada foi assinado. Continuo perguntando toda vez.',
  soDeQuemPediu: 'só quem pediu a frase assina. Nada foi assinado.',
  indisponivel: 'as autorizações não estão disponíveis aqui. Nada foi assinado.',
  mudouOAcesso: 'só o presidente autoriza. Nada foi assinado.',
  mudou: 'alguma coisa mudou desde que você leu a frase. Nada foi assinado: peça de novo, se ainda quiser.',
  naoConfirmado: 'não consegui confirmar a assinatura. Confira em Mister › Autorizações antes de pedir de novo.',
} as const;

export interface PropostaDaAssinatura {
  /** Só esta pessoa assina. */
  colaboradorId: string;
  nivel: string;
  acao: AcaoDaAssinatura;
  tipo: Tipo;
  lojas: string[];
  antigaId: string | null;
  versao: number | null;
  limite: number;
  valor: number | null;
  dias: number;
  marca: string;
  frase: string;
  fica: string;
}

export interface AssinaturaConfirmada {
  /** Uma por confirmação: a mesma repetida não assina de novo. É o id da autorização. */
  tentativa: string;
  marca: string;
  /** O que a pessoa escolheu, na forma que a porta da tela aceita. */
  pedido: Record<string, unknown>;
}

export async function lerAssinaturaConfirmada(ex: Executor, tenantId: string, pessoa: string | null | undefined, id: string): Promise<AssinaturaConfirmada | null> {
  if (!pessoa || !UUID.test(pessoa) || !UUID.test(id)) return null;
  const [l] = linhas(
    await ex.execute(sql`
      select parametros, to_char(respondida_em at time zone 'utc', 'YYYYMMDDHH24MISSUS') as quando
        from mister_proposta
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and procedimento = ${PROCEDIMENTO_DE_ASSINAR} and nivel = 'pin' and situacao = 'executando'
         and autorizada_por = ${pessoa}::uuid and parametros->>'colaboradorId' = ${pessoa}::text`),
  );
  const p = (l?.parametros ?? {}) as Partial<PropostaDaAssinatura>;
  if (!l?.quando || !p.marca || !p.acao) return null;
  const escolhas = { acao: p.acao, limite: p.limite, dias: p.dias, ...(p.valor ? { valor: p.valor } : {}) };
  return {
    tentativa: uuidDeChave('mister:assinar:', id, ':', String(l.quando)), marca: p.marca,
    pedido: p.acao === 'nova' ? { ...escolhas, tipo: p.tipo, lojas: p.lojas } : { ...escolhas, autorizacaoId: p.antigaId, versao: p.versao },
  };
}

/** A página do PIN e o cartão de "Para você". Nulo: não é uma assinatura. */
export function apresentacaoDaAssinatura(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string; valor: null; botao: string } | null {
  if (!ehDaAssinatura(p.procedimento)) return null;
  const { frase, fica } = (p.parametros ?? {}) as Partial<PropostaDaAssinatura>;
  return {
    titulo: 'Assinar esta autorização?', itens: [frase, fica].filter((t): t is string => !!t), valor: null, botao: 'Assinar',
    detalhe: 'O Mister faz só o que está escrito aqui. Para parar, não precisa do PIN: é na hora, em Mister › Autorizações.',
  };
}
/** O pedido que venceu sem o PIN: "O pedido de autorização para assinar "…" venceu às …". */
export const nomeDaAssinaturaVencida = (par: Partial<PropostaDaAssinatura> | null | undefined): string =>
  `para assinar "${ehTipo(par?.tipo) ? CATALOGO[par!.tipo as Tipo].nome : 'uma autorização'}"`;
