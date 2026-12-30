import { sql } from 'drizzle-orm';
import { conferirResposta, type ConferenciaDaResposta, type LugarPublico } from '../../common/resposta-publica';
import { delicadaNaAvaliacao } from './assunto-delicado';
import { linhas, type Executor } from './avaliacoes.comum';

// A CONFERÊNCIA ANTES DE A RESPOSTA IR AO AR (RC2), com os nomes que o Regem conhece: o cliente do pedido e a equipe não aparecem na
// resposta, e o nome da loja pode. Uma porta só para os três caminhos: o texto que a IA escreveu, o que a pessoa publica por Delivery ›
// Avaliações e o que ela responde pela Central de Atendimento. Sem o Nest, porque a Central também roda no servidor da loja.

export interface AResponder {
  lugar: LugarPublico;
  /** O número da avaliação no lugar: o caso da Central tem o nome de quem avaliou. */
  externoId: string | null;
  pedidoId: string | null;
  /** O que o cliente escreveu. */
  texto: string | null;
}

export async function nomesDaResposta(ex: Executor, tenantId: string, a: AResponder): Promise<{ conhecidos: string[]; daLoja: string[] }> {
  const achados = linhas(await ex.execute(sql`
    select true as pessoa, nome from colaborador where tenant_id = ${tenantId}::uuid and deleted_at is null
    union all select true, cliente_nome from pedido_externo where tenant_id = ${tenantId}::uuid and id = ${a.pedidoId}::uuid
    union all select true, cliente from atendimento_chamado
               where ${a.lugar} = 'ifood' and tenant_id = ${tenantId}::uuid and canal = 'ifood' and externo_id = ${`avaliacao:${a.externoId ?? ''}`}
    union all select false, nome from empresa where id = ${tenantId}::uuid
    union all select false, nome from unidade where tenant_id = ${tenantId}::uuid
    union all select false, nome_publico from cardapio_config where tenant_id = ${tenantId}::uuid`));
  const de = (pessoa: boolean) => achados.filter((x) => x.pessoa === pessoa && x.nome).map((x) => String(x.nome));
  return { conhecidos: de(true), daLoja: de(false) };
}

export async function conferirAntesDePublicar(ex: Executor, tenantId: string, a: AResponder, resposta: string): Promise<ConferenciaDaResposta> {
  return conferirResposta(resposta, a.lugar, { ...(await nomesDaResposta(ex, tenantId, a)), delicada: delicadaNaAvaliacao(a.texto ?? null) });
}
