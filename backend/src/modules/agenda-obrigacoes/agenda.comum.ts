import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { conflito, type Executor, type QuemFaz } from '../contas-a-pagar/contas.comum';
import type { AcaoDaAgenda } from './agenda.textos';

// As peças que os serviços da agenda dividem: a chave, a vez de quem grava e a trilha. Quem está pedindo, as lojas que a pessoa vê e as
// recusas são as de Contas a pagar (`contas.comum.ts`): a agenda mora no mesmo Financeiro, com o mesmo PIN.

export const TEXTOS_DA_AGENDA = {
  desligada: 'A agenda de impostos e obrigações ainda não está disponível nesta empresa.',
  naoAchei: 'Obrigação não encontrada.',
  guiaNaoAchei: 'Guia não encontrada.',
  mudou: 'Esta obrigação mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
  guiaMudou: 'Esta guia mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
  ajustesMudaram: 'Os ajustes mudaram enquanto você olhava. Veja como estão agora e tente de novo.',
} as const;

/** Toda porta confere antes de ler o corpo e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirAgenda(): void {
  if (!agendaObrigacoesLigada()) throw conflito(TEXTOS_DA_AGENDA.desligada, 'AGENDA_DESLIGADA');
}

/** Uma gravação da agenda por vez em cada empresa, até o fim da transação. Sempre a PRIMEIRA instrução dela. */
export async function pegarAVez(tx: Executor, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`agenda-obrigacoes:${tenantId}`}, 0))`);
}

/** "O que aconteceu". Sem a obrigação, é da empresa (uma pergunta respondida, um ajuste) ou do mês inteiro. */
export async function anotarNaAgenda(
  ex: Executor, quem: QuemFaz, acao: AcaoDaAgenda, o: { obrigacaoId?: string; guiaId?: string; mes?: string; detalhe?: Record<string, unknown> } = {},
): Promise<void> {
  await ex.execute(sql`
    insert into obrigacao_evento (tenant_id, obrigacao_id, guia_id, mes, acao, quem_id, quem_nome, perfil, detalhe)
    values (${quem.tenantId}::uuid, ${o.obrigacaoId ?? null}::uuid, ${o.guiaId ?? null}::uuid, ${o.mes ?? null}, ${acao}, ${quem.colaboradorId}::uuid,
            ${nomeDeQuem(quem)}, ${quem.categoria}, ${JSON.stringify(o.detalhe ?? {})}::jsonb)`);
}

/** O nome de quem fez, como fica gravado: o do acesso ou, sem ele, o do cadastro. */
export const nomeDeQuem = (quem: QuemFaz) =>
  sql`coalesce(${quem.nome}::text, (select nome from colaborador where id = ${quem.colaboradorId}::uuid and tenant_id = ${quem.tenantId}::uuid))`;
