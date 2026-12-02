import { and, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { equipamento, impressaoJob } from '../../db/schema';
import { documentoDoTrabalho } from './documento-da-impressora';
import { VERSAO_DO_TRABALHO } from './fila-impressao-regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FILA DE IMPRESSÃO DO PAINEL NUM RETRATO SÓ (IMP-R6-11, auditoria da Impressão, rodada 6, 01/12/2026).
//
// O painel lia cada grupo da fila (na fila, falharam, impressas, descartadas) numa consulta À PARTE — em paralelo, cada uma numa
// conexão do pool, com o seu próprio retrato do banco — e buscava os totais DEPOIS. Entre duas leituras, um "Reimprimir" de outra
// tela (erro → pendente) ou a falha que o PC informa (enviando → erro) mudava o trabalho de grupo: a mesma resposta trazia a lista
// VAZIA com "1 na fila" nos totais, ou o MESMO id duas vezes (enviando e erro) com uma falha só nos totais. Agora os grupos e os
// totais são lidos em sequência dentro de UMA transação `repeatable read` só de leitura: todos veem o banco no mesmo instante. Os
// tetos de cada situação (ERR-1114) e o filtro de loja continuam os mesmos.

/** A transação do retrato: o Postgres fixa o retrato na 1ª leitura e todas as seguintes o enxergam; só leitura. */
export const RETRATO_DO_PAINEL = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Quantas vagas cada situação que pede ação tem no painel (ERR-1114: cada uma o seu teto). */
export const LIMITE_VIVAS = 300;

const daLoja = (tenantId: string, unidadeId: string | null) =>
  and(eq(impressaoJob.tenantId, tenantId), unidadeId ? or(eq(impressaoJob.unidadeId, unidadeId), isNull(impressaoJob.unidadeId)) : undefined);

const HISTORICO = ['impresso', 'descartado'];
const NA_FILA = ['pendente', 'enviando'];

/**
 * A lista do painel pela conexão `q` (a transação do retrato). O que PEDE AÇÃO não divide limite com o histórico (IMP-R4-12):
 * na fila e com erro, cada uma com o seu teto; das impressas e descartadas, as `limite` mais recentes. Em SEQUÊNCIA (V136: na
 * transação, tudo pelo `tx`, uma de cada vez).
 */
export async function lerFilaRecente(q: any, tenantId: string, unidadeId: string | null, limite: number) {
  const campos = {
    id: impressaoJob.id,
    unidadeId: impressaoJob.unidadeId, // o "Imprimir em…" do painel oferece só as da loja do job
    via: impressaoJob.via,
    status: impressaoJob.status,
    tentativas: impressaoJob.tentativas,
    erro: impressaoJob.erro,
    criadoEm: impressaoJob.criadoEm,
    impressoEm: impressaoJob.impressoEm,
    impressora: equipamento.nome,
    versao: VERSAO_DO_TRABALHO,
    // IMP-R5-01 (rodada 5): a impressora e o DOCUMENTO de cada trabalho — o "Reimprimir" da tela só oferece as impressoras
    // que o imprimem (a mesma regra do servidor, `documento-da-impressora.ts`). `inicio` sai da resposta (vira `documento`).
    equipamentoId: impressaoJob.equipamentoId,
    inicio: sql<string>`left(${impressaoJob.conteudo}, 9)`,
  };
  const ler = (situacao: SQL, quantas: number) =>
    q
      .select(campos)
      .from(impressaoJob)
      .leftJoin(equipamento, eq(equipamento.id, impressaoJob.equipamentoId))
      .where(and(daLoja(tenantId, unidadeId), situacao))
      .orderBy(desc(impressaoJob.criadoEm))
      .limit(quantas);
  // A situação "falhou" é a MESMA do total (`lerTotaisDaFila`: nem impressa, nem descartada, nem na fila).
  const naFila: any[] = await ler(inArray(impressaoJob.status, NA_FILA), LIMITE_VIVAS);
  const falharam: any[] = await ler(notInArray(impressaoJob.status, [...HISTORICO, ...NA_FILA]), LIMITE_VIVAS);
  const impressas: any[] = await ler(eq(impressaoJob.status, 'impresso'), limite);
  const descartadas: any[] = await ler(eq(impressaoJob.status, 'descartado'), limite);
  return [...naFila, ...falharam, ...impressas, ...descartadas]
    .sort((a, b) => new Date(b.criadoEm as any).getTime() - new Date(a.criadoEm as any).getTime())
    .map(({ inicio, ...j }) => ({ ...j, documento: documentoDoTrabalho(inicio, j.via) }));
}

/** Os totais REAIS de cada situação (IMP-R4-12), com o mesmo filtro de loja da lista — uma consulta, pela conexão `q`. */
export async function lerTotaisDaFila(q: any, tenantId: string, unidadeId: string | null) {
  const [t] = await q
    .select({
      naFila: sql<number>`(count(*) filter (where ${impressaoJob.status} in ('pendente', 'enviando')))::int`,
      falharam: sql<number>`(count(*) filter (where ${notInArray(impressaoJob.status, [...HISTORICO, ...NA_FILA])}))::int`,
      descartadas: sql<number>`(count(*) filter (where ${impressaoJob.status} = 'descartado'))::int`,
      impressas: sql<number>`(count(*) filter (where ${impressaoJob.status} = 'impresso'))::int`,
    })
    .from(impressaoJob)
    .where(daLoja(tenantId, unidadeId));
  return {
    naFila: Number(t?.naFila ?? 0),
    falharam: Number(t?.falharam ?? 0),
    descartadas: Number(t?.descartadas ?? 0),
    impressas: Number(t?.impressas ?? 0),
  };
}
