import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { proibido } from './conciliacao.comum';
import { EH_UUID, linhasDe, type Executor } from './conciliacao.fontes';
import { ehMes } from './conciliacao.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O PRESIDENTE AUTORIZA PELO MISTER (fase CN5): aceitar uma diferença e fechar o mês, os dois na página do PIN de aprovação. A
// execução chega aqui só com o ID da proposta gravada, e o que se faz é o que está escrito NELA — o recebível, a versão e o motivo que a
// mensagem mostrou —, nunca o que veio na chamada. As outras decisões são só na tela.

export type ProcedimentoDaConciliacao = 'aceitar_diferenca' | 'fechar_conciliacao';
export interface AceiteDaProposta {
  mes: string;
  chave: string;
  versao: string;
  motivo: string;
}
export interface FechamentoDaProposta {
  mes: string;
  versao: string;
}
interface DaProposta {
  aceitar_diferenca: AceiteDaProposta;
  fechar_conciliacao: FechamentoDaProposta;
}

const semAutorizacao = () => proibido('Esta autorização não vale mais. Nada foi feito: peça de novo.', 'SEM_AUTORIZACAO');
const texto = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * A proposta que esta pessoa autorizou e que está sendo executada AGORA: a de outra pessoa, de outra empresa, vencida ou já feita não
 * serve. E só de quem já tinha o PIN de aprovação ao responder: a página do link também aceita o PIN do dia a dia, que aqui não vale (V169).
 */
export async function lerPropostaAutorizada<P extends ProcedimentoDaConciliacao>(ex: Executor, u: AuthUser, id: string, qual: P): Promise<DaProposta[P]> {
  if (!EH_UUID.test(texto(id)) || !EH_UUID.test(texto(u.colaboradorId))) throw semAutorizacao();
  let p: any = null;
  try {
    p = linhasDe(
      await ex.execute(sql`
        select p.parametros
          from mister_proposta p
         where p.id = ${id}::uuid and p.tenant_id = ${u.tenantId}::uuid and p.autorizada_por = ${u.colaboradorId}::uuid
           and p.procedimento = ${qual} and p.nivel = 'pin' and p.situacao = 'executando' and p.executada_em > now() - interval '10 minutes'
           and exists (select 1 from mister_aprovacao a
                        where a.tenant_id = p.tenant_id and a.colaborador_id = p.autorizada_por and a.criado_em <= p.respondida_em)`),
    )[0];
  } catch (e: any) {
    if ((e?.code ?? e?.cause?.code) !== '42P01') throw e;
  }
  const x = p?.parametros ?? {};
  const [mes, versao, chave, motivo] = [texto(x.mes), texto(x.versao), texto(x.chave), texto(x.motivo).trim()];
  if (!ehMes(mes) || !/^[0-9a-f]{16}$/.test(versao)) throw semAutorizacao();
  if (qual === 'fechar_conciliacao') return { mes, versao } as DaProposta[P];
  if (!chave || motivo.length < 3 || motivo.length > 300) throw semAutorizacao();
  return { mes, versao, chave, motivo } as unknown as DaProposta[P];
}
