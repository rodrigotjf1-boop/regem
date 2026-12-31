import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../../common/id-deterministico';
import type { Canal } from '../../compras-prontas/envio/envio';
import { linhas, UUID, type Executor } from '../lucro.comum';

// A PERGUNTA À OPERADORA DO VALE QUE O MISTER MOSTROU E A PESSOA CONFIRMOU NA CONVERSA (LP5). O Mister guarda na proposta o que ela viu: a mensagem com a
// versão, o contato e o texto. A porta do envio lê daqui, e não da conversa: só a proposta desta pessoa, confirmada por ela e em execução agora. Este
// arquivo não conhece o Mister: é ele que lê daqui o nome e a forma do que guarda.

export const PROCEDIMENTO_DA_PERGUNTA = 'mandar_pergunta_a_operadora';
export const ehDaPergunta = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DA_PERGUNTA;

/** A mensagem como a pessoa a viu: é assim que ela volta à porta, e o que mudou no meio aparece. */
export interface PerguntaMostrada {
  id: string;
  versao: number;
  canal: Canal;
  para: string;
  texto: string;
}

export interface PropostaDaPergunta {
  /** Só esta pessoa confirma, e em nome dela a mensagem sai. */
  colaboradorId: string;
  nivel: string;
  loja: string;
  perguntaId: string;
  /** O nome dela, como a mensagem mostrou: é o que se diz no que deu. */
  operadora: string;
  numeros: number[];
  /** O que ela digita: "enviar 71". */
  frase: string;
  itens: PerguntaMostrada[];
  /** O que a página do PIN e a tela "Para você" mostram. */
  resumo: string;
}

export interface PerguntaConfirmada extends Pick<PropostaDaPergunta, 'perguntaId' | 'loja' | 'frase' | 'itens'> {
  /** Passou pelo PIN de aprovação, e não só pela frase. */
  comPin: boolean;
  /** Uma por confirmação: a mesma repetida não manda de novo. */
  tentativa: string;
}

export async function lerPerguntaConfirmada(ex: Executor, tenantId: string, pessoa: string | null | undefined, id: string): Promise<PerguntaConfirmada | null> {
  if (!pessoa || !UUID.test(pessoa) || !UUID.test(id)) return null;
  const [p] = linhas(
    await ex.execute(sql`
      select nivel, parametros, to_char(respondida_em at time zone 'utc', 'YYYYMMDDHH24MISSUS') as quando
        from mister_proposta
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and procedimento = ${PROCEDIMENTO_DA_PERGUNTA} and situacao = 'executando'
         and autorizada_por = ${pessoa}::uuid and parametros->>'colaboradorId' = ${pessoa}::text`),
  );
  const par = (p?.parametros ?? {}) as Partial<PropostaDaPergunta>;
  if (!p?.quando || !par.perguntaId || !par.loja || !par.frase || !par.itens?.length) return null;
  const { perguntaId, loja, frase, itens } = par;
  return { perguntaId, loja, frase, itens, comPin: p.nivel === 'pin', tentativa: uuidDeChave('lucro:pergunta:mandar:', id, ':', String(p.quando)) };
}
