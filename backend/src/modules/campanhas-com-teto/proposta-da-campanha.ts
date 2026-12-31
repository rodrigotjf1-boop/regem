import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../common/id-deterministico';
import { linhas, UUID, type Executor } from './campanhas.comum';

// A CAMPANHA QUE O PRESIDENTE CONFIRMOU PELA CONVERSA (CV5; CV-5). O Mister guarda na proposta o que a pessoa viu: a campanha, a versão, para quantas
// pessoas e a frase digitada. A porta do envio lê daqui, e não da conversa: só a proposta desta pessoa, autorizada por ela com o PIN e em execução agora.
// Este arquivo não conhece o Mister: é ele que lê daqui o nome e a forma do que guarda.

export const PROCEDIMENTO_DA_CAMPANHA = 'mandar_campanha';
export const ehDaCampanha = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DA_CAMPANHA;

export interface PropostaDaCampanha {
  /** Só esta pessoa confirma, e em nome dela a campanha sai. */
  colaboradorId: string;
  nivel: string;
  loja: string | null;
  propostaId: string;
  numero: number;
  versao: number;
  /** Para quantas pessoas: nunca saem mais do que as que ela viu. */
  quantos: number;
  /** O que ela digitou: "enviar 1". */
  frase: string;
  /** O que a página do PIN e a tela "Para você" mostram. */
  resumo: string;
}

export interface CampanhaConfirmada extends Pick<PropostaDaCampanha, 'propostaId' | 'versao' | 'quantos' | 'frase'> {
  /** Uma por confirmação: a mesma repetida não manda de novo. */
  tentativa: string;
}

export async function lerCampanhaConfirmada(ex: Executor, tenantId: string, pessoa: string | null | undefined, id: string): Promise<CampanhaConfirmada | null> {
  if (!pessoa || !UUID.test(pessoa) || !UUID.test(id)) return null;
  const [p] = linhas(
    await ex.execute(sql`
      select parametros, to_char(respondida_em at time zone 'utc', 'YYYYMMDDHH24MISSUS') as quando
        from mister_proposta
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and procedimento = ${PROCEDIMENTO_DA_CAMPANHA} and nivel = 'pin' and situacao = 'executando'
         and autorizada_por = ${pessoa}::uuid and parametros->>'colaboradorId' = ${pessoa}::text`),
  );
  const { propostaId, versao, quantos, frase } = (p?.parametros ?? {}) as Partial<PropostaDaCampanha>;
  if (!p?.quando || !propostaId || !UUID.test(propostaId) || !versao || !quantos || !frase) return null;
  return { propostaId, versao, quantos, frase, tentativa: uuidDeChave('campanhas:mandar:', id, ':', String(p.quando)) };
}
