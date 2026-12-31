import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../common/id-deterministico';
import type { Canal } from '../compras-prontas/envio/envio';
import { type Executor, linhas, UUID } from './contratos.comum';
import type { QualRecado } from './recados.textos';

// O RECADO QUE O MISTER MOSTROU E A PESSOA CONFIRMOU NA CONVERSA (CX5). O Mister guarda na proposta o que ela viu: a mensagem, com a versão, o contato e
// o texto. A porta do envio lê daqui, e não da conversa: só a proposta desta pessoa, confirmada por ela e em execução agora. Este arquivo não conhece o
// Mister: é ele que lê daqui o nome e a forma do que guarda.

export const PROCEDIMENTO_DO_RECADO = 'mandar_recado_do_contrato';
export const ehDoRecado = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DO_RECADO;

/** A mensagem como a pessoa a viu: é assim que ela volta à porta, e o que mudou no meio aparece. */
export interface ItemDoRecado {
  id: string;
  versao: number;
  canal: Canal;
  para: string;
  texto: string;
}

export interface PropostaDoRecado {
  /** Só esta pessoa confirma, e em nome dela a mensagem sai. */
  colaboradorId: string;
  nivel: string;
  loja: string;
  /** Nulo: o recado de uma compra do caixa dos próximos dias. */
  contratoId: string | null;
  qual: QualRecado;
  numero: number;
  /** O que ela digita: "enviar 9". */
  frase: string;
  item: ItemDoRecado;
  /** O que a página do PIN e a tela "Para você" mostram. */
  resumo: string;
}

export interface RecadoConfirmado extends Pick<PropostaDoRecado, 'frase' | 'item'> {
  /** Passou pelo PIN de aprovação, e não só pela frase. */
  comPin: boolean;
  /** Uma por confirmação: a mesma repetida não manda de novo; a mensagem mostrada outra vez, e confirmada de novo, pode ir. */
  tentativa: string;
}

export async function lerRecadoConfirmado(ex: Executor, tenantId: string, pessoa: string | null | undefined, id: string): Promise<RecadoConfirmado | null> {
  if (!pessoa || !UUID.test(pessoa) || !UUID.test(id)) return null;
  const [p] = linhas(
    await ex.execute(sql`
      select nivel, parametros, to_char(respondida_em at time zone 'utc', 'YYYYMMDDHH24MISSUS') as quando
        from mister_proposta
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_RECADO} and situacao = 'executando'
         and autorizada_por = ${pessoa}::uuid and parametros->>'colaboradorId' = ${pessoa}::text`),
  );
  const { frase, item } = (p?.parametros ?? {}) as Partial<PropostaDoRecado>;
  if (!p?.quando || !frase || !item) return null;
  return { frase, item, comPin: p.nivel === 'pin', tentativa: uuidDeChave('contratos:recado:mandar:', id, ':', String(p.quando)) };
}
