import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { colunasDoEvento, comoEvento } from './detalhes-da-gaveta';
import type { AcaoDoEvento } from './eventos-dos-prazos';
import type { EventoGravado, TipoDoEvento } from './historico-dos-prazos';
import { conflito, linhas, listaPg, quemFaz, type Executor } from './prazos-pessoas.comum';
import type { AssuntoDoRecado } from './recados';

// GRAVAR NO HISTÓRICO: um lugar só, para os botões da gaveta, as férias, a proteção, a licença, o recado e a convenção. O histórico só
// cresce, e cada linha diz de quem é o prazo, quem fez e, quando é só do presidente, que é só dele.

export interface NovoEvento {
  tipo: TipoDoEvento;
  chave: string;
  acao: AcaoDoEvento;
  colaboradorId?: string | null;
  convencaoId?: string | null;
  /** O dia do que foi feito, na loja: nunca o relógio do banco (V46). */
  dia: string | null;
  ate?: string | null;
  assunto?: AssuntoDoRecado | null;
  campos?: readonly string[] | null;
  desfaz?: string | null;
  /** O toque da tela: a rede que repete não grava duas vezes. */
  pedido?: string | null;
  soPresidente?: boolean;
}

/** Sempre dentro da vez da empresa (`naVezDaEmpresa`), antes da trilha. */
export async function gravarEvento(tx: Executor, u: AuthUser, e: NovoEvento): Promise<string> {
  const quem = quemFaz(u);
  const [{ id }] = linhas(
    await tx.execute(sql`
      insert into prazo_pessoa_evento
             (tenant_id, colaborador_id, convencao_id, tipo, chave, acao, dia, ate, assunto, campos, desfaz, pedido, so_presidente, quem_id, quem_nome, perfil)
      values (${u.tenantId}::uuid, ${e.colaboradorId ?? null}::uuid, ${e.convencaoId ?? null}::uuid, ${e.tipo}, ${e.chave}, ${e.acao}, ${e.dia}::date, ${e.ate ?? null}::date,
              ${e.assunto ?? null}, ${e.campos ? sql`${listaPg(e.campos)}::text[]` : sql`null`}, ${e.desfaz ?? null}::uuid, ${e.pedido ?? null}::uuid, ${e.soPresidente === true},
              ${quem.id}::uuid, ${quem.nome}, ${quem.perfil})
      returning id::text as id`),
  );
  return id;
}

/** O que o mesmo toque já gravou. Nulo: é a primeira vez. */
export async function doMesmoToque(ex: Executor, u: AuthUser, pedido: string): Promise<EventoGravado | null> {
  const [l] = linhas(
    await ex.execute(sql`select ${colunasDoEvento(sql`e`, true)} from prazo_pessoa_evento e where e.tenant_id = ${u.tenantId}::uuid and e.pedido = ${pedido}::uuid`),
  );
  if (!l) return null;
  const e = comoEvento(l);
  if (e.por !== quemFaz(u).id) throw pedidoUsado();
  return e;
}
export const pedidoUsado = () => conflito('Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.', 'PEDIDO_USADO');

/** A linha da lista a que um evento pertence: toda chave é `<tipo>:<id>:…`. */
export const linhaDoEvento = (e: Pick<EventoGravado, 'tipo' | 'chave'>): string => `${e.tipo}_${e.chave.split(':')[1]}`;
