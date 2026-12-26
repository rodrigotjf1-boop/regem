import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { dataNoFusoDaLoja } from '../../common/data';
import { conflito, linhas, type Executor, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { eventoNaTela, type AcaoDaAgenda } from './agenda.textos';

// As peças que os serviços da agenda dividem: a chave, a vez de quem grava e a trilha. Quem está pedindo, as lojas que a pessoa vê e as
// recusas são as de Contas a pagar (`contas.comum.ts`): a agenda mora no mesmo Financeiro, com o mesmo PIN.

export const TEXTOS_DA_AGENDA = {
  desligada: 'A agenda de impostos e obrigações ainda não está disponível nesta empresa.',
  naoAchei: 'Obrigação não encontrada.',
  guiaNaoAchei: 'Guia não encontrada.',
  mudou: 'Esta obrigação mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
  guiaMudou: 'Esta guia mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
  mesMudou: 'A agenda deste mês mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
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

/** Sem a obrigação, é da empresa (uma pergunta respondida, um ajuste) ou do mês inteiro. */
export type Anotacao = { acao: AcaoDaAgenda; obrigacaoId?: string; guiaId?: string; mes?: string; detalhe?: Record<string, unknown> };
/** "O que aconteceu", numa instrução só, quantas forem. */
export async function anotarVarias(ex: Executor, quem: QuemFaz, L: readonly Anotacao[]): Promise<void> {
  await ex.execute(sql`
    insert into obrigacao_evento (tenant_id, obrigacao_id, guia_id, mes, acao, quem_id, quem_nome, perfil, detalhe)
    select ${quem.tenantId}::uuid, x."obrigacaoId", x."guiaId", x.mes, x.acao, ${quem.colaboradorId}::uuid, ${nomeDeQuem(quem)}, ${quem.categoria}, coalesce(x.detalhe, '{}'::jsonb)
      from jsonb_to_recordset(${JSON.stringify(L)}::jsonb) as x(acao text, "obrigacaoId" uuid, "guiaId" uuid, mes text, detalhe jsonb)`);
}
export const anotarNaAgenda = (ex: Executor, quem: QuemFaz, acao: AcaoDaAgenda, o: Omit<Anotacao, 'acao'> = {}): Promise<void> => anotarVarias(ex, quem, [{ acao, ...o }]);

/** A trilha de uma obrigação, ou o que mudou na empresa inteira (os ajustes, o contador, as perguntas e o mês), das últimas 30. */
export async function lerATrilha(
  ex: Executor, u: { tenantId: string; colaboradorId: string }, de: { obrigacaoId: string } | 'empresa', o: { fuso: string | null; veValores: boolean },
): Promise<{ em: string; texto: string }[]> {
  const quais = de === 'empresa' ? sql`e.obrigacao_id is null order by e.criado_em desc, e.id desc limit 30` : sql`e.obrigacao_id = ${de.obrigacaoId}::uuid`;
  const r = linhas(
    await ex.execute(sql`
      select x.* from (
        select e.id, e.acao, e.quem_id::text as "quemId", e.quem_nome as "quemNome", e.detalhe, e.criado_em as em from obrigacao_evento e where e.tenant_id = ${u.tenantId}::uuid and ${quais}
      ) x order by x.em, x.id`),
  );
  return r.map((e) => {
    const em = new Date(e.em);
    return eventoNaTela({ ...e, detalhe: e.detalhe ?? {}, em: em.toISOString(), dia: dataNoFusoDaLoja(em, o.fuso) }, { eu: u.colaboradorId, veValores: o.veValores });
  });
}

/** "Avisar o presidente", tocado pelo gerente: a chave da linha que guarda o pedido entre os avisos do Mister. */
export const chaveDoPedido = (obrigacaoId: string): string => `pediu:${obrigacaoId}`;
/** Quanto tempo o pedido fica nos avisos, e quanto tempo o mesmo pedido não se repete. */
export const DIAS_DO_PEDIDO = 2;

/** O nome de quem fez, como fica gravado: o do acesso ou, sem ele, o do cadastro. */
export const nomeDeQuem = (quem: QuemFaz) =>
  sql`coalesce(${quem.nome}::text, (select nome from colaborador where id = ${quem.colaboradorId}::uuid and tenant_id = ${quem.tenantId}::uuid))`;
