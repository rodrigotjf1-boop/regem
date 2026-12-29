import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../../common/id-deterministico';
import { linhas, UUID, type Executor } from '../compras-prontas.comum';
import type { Canal } from './envio';
import type { TipoDaMensagem } from './mensagens';

// A MENSAGEM QUE O MISTER MOSTROU E A PESSOA CONFIRMOU NA CONVERSA (fase F5). O Mister guarda na proposta o que ela viu: cada mensagem com a
// versão, o contato e o texto. A porta do envio lê daqui, e não da conversa: só a proposta desta pessoa, confirmada por ela e em execução
// agora. Este arquivo não conhece o Mister; quem o conhece lê daqui o nome e a forma do que guarda.

export const PROCEDIMENTO_DE_MANDAR = 'mandar_ao_fornecedor';
export const ehDasCompras = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DE_MANDAR;

/** Uma mensagem, como a pessoa a viu: é assim que ela volta à porta, e o que mudou no meio aparece. */
export type ItemMostrado = { id: string; versao: number; canal: Canal; para: string; texto: string };

export type PropostaDeMandar = {
  /** De quem é: só esta pessoa confirma, e em nome dela a mensagem sai. */
  colaboradorId: string;
  nivel: string;
  loja: string;
  tipo: TipoDaMensagem;
  numeros: number[];
  /** O que ela digita: "enviar 1 e 2". */
  frase: string;
  itens: ItemMostrado[];
  /** O que a página do PIN e a tela "Para você" mostram. */
  resumo: string;
  valorCentavos: number | null;
};

export type Confirmada = Pick<PropostaDeMandar, 'frase' | 'itens' | 'loja'> & {
  /** Passou pelo PIN de aprovação, e não só pela frase. */
  comPin: boolean;
  /** Uma por confirmação: a mesma repetida não manda de novo, e a mensagem mostrada outra vez e confirmada de novo pode ir. */
  tentativa: string;
};

export async function lerPropostaConfirmada(ex: Executor, tenantId: string, pessoa: string | null | undefined, id: string): Promise<Confirmada | null> {
  if (!pessoa || !UUID.test(pessoa) || !UUID.test(id)) return null;
  const [p] = linhas(
    await ex.execute(sql`
      select nivel, parametros, to_char(respondida_em at time zone 'utc', 'YYYYMMDDHH24MISSUS') as quando
        from mister_proposta
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and procedimento = ${PROCEDIMENTO_DE_MANDAR} and situacao = 'executando'
         and autorizada_por = ${pessoa}::uuid and parametros->>'colaboradorId' = ${pessoa}::text`),
  );
  const par = (p?.parametros ?? {}) as Partial<PropostaDeMandar>;
  if (!p?.quando || !par.frase || !par.loja || !par.itens?.length) return null;
  return { frase: par.frase, itens: par.itens, loja: par.loja, comPin: p.nivel === 'pin', tentativa: uuidDeChave('compras:mandar:', id, ':', p.quando) };
}
