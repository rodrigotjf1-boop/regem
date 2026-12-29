import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../../common/id-deterministico';
import { UUID } from '../../compras-prontas/compras-prontas.comum';
import type { Canal } from '../../compras-prontas/envio/envio';
import { type Executor, linhas } from '../../manutencao/manutencao.comum';

// O PEDIDO DE ORÇAMENTO QUE O MISTER MOSTROU E A PESSOA CONFIRMOU NA CONVERSA (M4). O Mister guarda na proposta o que ela viu: cada mensagem com a
// versão, o contato e o texto. A porta do envio lê daqui, e não da conversa: só a proposta desta pessoa, confirmada por ela e em execução agora. Este
// arquivo não conhece o Mister: é ele que lê daqui o nome e a forma do que guarda.

export const PROCEDIMENTO_DO_ORCAMENTO = 'mandar_orcamento_da_manutencao';
export const ehDoOrcamento = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DO_ORCAMENTO;

/** Uma mensagem como a pessoa a viu: é assim que ela volta à porta, e o que mudou no meio aparece. */
export interface ItemMostrado {
  id: string;
  versao: number;
  canal: Canal;
  para: string;
  texto: string;
}

export interface PropostaDoOrcamento {
  /** Só esta pessoa confirma, e em nome dela a mensagem sai. */
  colaboradorId: string;
  nivel: string;
  loja: string;
  orcamentoId: string;
  numeros: number[];
  /** O que ela digita: "enviar 7, 8 e 9". */
  frase: string;
  itens: ItemMostrado[];
  /** O que a página do PIN e a tela "Para você" mostram. */
  resumo: string;
}

export interface OrcamentoConfirmado extends Pick<PropostaDoOrcamento, 'orcamentoId' | 'loja' | 'frase' | 'itens'> {
  /** Passou pelo PIN de aprovação, e não só pela frase. */
  comPin: boolean;
  /** Uma por confirmação: a mesma repetida não manda de novo; a mensagem mostrada outra vez, e confirmada de novo, pode ir. */
  tentativa: string;
}

export async function lerOrcamentoConfirmado(ex: Executor, tenantId: string, pessoa: string | null | undefined, id: string): Promise<OrcamentoConfirmado | null> {
  if (!pessoa || !UUID.test(pessoa) || !UUID.test(id)) return null;
  const [p] = linhas(
    await ex.execute(sql`
      select nivel, parametros, to_char(respondida_em at time zone 'utc', 'YYYYMMDDHH24MISSUS') as quando
        from mister_proposta
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_ORCAMENTO} and situacao = 'executando'
         and autorizada_por = ${pessoa}::uuid and parametros->>'colaboradorId' = ${pessoa}::text`),
  );
  const par = (p?.parametros ?? {}) as Partial<PropostaDoOrcamento>;
  if (!p?.quando || !par.orcamentoId || !par.loja || !par.frase || !par.itens?.length) return null;
  const { orcamentoId, loja, frase, itens } = par;
  return { orcamentoId, loja, frase, itens, comPin: p.nivel === 'pin', tentativa: uuidDeChave('manutencao:orcamento:mandar:', id, ':', String(p.quando)) };
}
