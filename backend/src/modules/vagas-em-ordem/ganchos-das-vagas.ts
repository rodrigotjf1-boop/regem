import { sql } from 'drizzle-orm';
import { instante, linhas, listaPg, type Executor } from '../cozinha/cozinha.comum';

// O que o cadastro antigo das vagas (a Página de vagas e a ficha) precisa fazer com a chave ligada, para as duas portas não se contradizerem
// (V43): fechar a vaga por lá fecha a daqui, e marcar a entrevista à mão solta o horário que a pessoa tinha escolhido. Funções soltas, para o
// serviço de vagas não depender do módulo desta peça. Quem chama confere a chave.

/**
 * Encerra o convite vivo da pessoa e devolve o horário que ainda não chegou, com a entrevista que ele marcava. A conversa que já passou fica com ela.
 * Quem chama já travou a ficha.
 */
export async function soltarOConvite(tx: Executor, tenantId: string, candidatoIds: readonly string[], agora: Date): Promise<void> {
  if (!candidatoIds.length) return;
  const encerrados = linhas(await tx.execute(sql`
    update entrevista_convite set encerrado_em = ${instante(agora.getTime())}
     where tenant_id = ${tenantId}::uuid and candidato_id = any(${listaPg(candidatoIds)}::uuid[]) and encerrado_em is null returning id::text as id`));
  if (!encerrados.length) return;
  await tx.execute(sql`
    with soltos as (
      select h.id, h.inicio, k.candidato_id from entrevista_horario h join entrevista_convite k on k.id = h.convite_id and k.tenant_id = h.tenant_id
       where h.tenant_id = ${tenantId}::uuid and h.convite_id = any(${listaPg(encerrados.map((e) => e.id))}::uuid[]) and h.inicio > ${instante(agora.getTime())} for update of h),
    livres as (update entrevista_horario h set convite_id = null, tomado_em = null from soltos s where h.id = s.id)
    update candidato c set entrevista_em = null, atualizado_em = clock_timestamp() from soltos s where c.id = s.candidato_id and c.tenant_id = ${tenantId}::uuid and c.entrevista_em = s.inicio`);
}

/**
 * A entrevista marcada à mão na ficha: o horário que a pessoa tinha escolhido pelo link volta a ficar livre, e a meia hora que a loja acabou de usar
 * deixa de ser oferecida. Marcada de novo na mesma hora, nada muda.
 */
export async function marcadaAMao(
  tx: Executor, c: { id: string; tenantId: string; lojaId: string; entrevistaEm: Date | string | null }, quando: Date, agora: Date,
): Promise<void> {
  if (c.entrevistaEm && new Date(c.entrevistaEm).getTime() === quando.getTime()) return;
  await soltarOConvite(tx, c.tenantId, [c.id], agora);
  await tx.execute(sql`
    update entrevista_horario set cancelado_em = ${instante(agora.getTime())}
     where tenant_id = ${c.tenantId}::uuid and unidade_id = ${c.lojaId}::uuid and inicio = ${instante(quando.getTime())} and convite_id is null and cancelado_em is null`);
}

/** Os convites que ninguém respondeu, de uma vaga que fechou: o link deles passa a dizer que a vaga foi preenchida. Quem já marcou, mantém. */
export async function encerrarConvitesDaVaga(tx: Executor, tenantId: string, vagaIds: readonly string[], agora: Date): Promise<void> {
  if (!vagaIds.length) return;
  await tx.execute(sql`
    update entrevista_convite set encerrado_em = ${instante(agora.getTime())}
     where tenant_id = ${tenantId}::uuid and vaga_id = any(${listaPg(vagaIds)}::uuid[]) and encerrado_em is null and escolheu_em is null`);
}

/** A Página de vagas foi salva: a função que saiu dela, ou fechou, fecha aqui também. Aberta de novo, começa do zero. */
export async function fecharAsQueSairam(tx: Executor, tenantId: string, lojaId: string, abertas: readonly string[], agora: Date): Promise<void> {
  const fechadas = linhas(await tx.execute(sql`
    update vaga_aberta set fechada_em = ${instante(agora.getTime())}, versao = versao + 1, mudou_em = ${instante(agora.getTime())}
     where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and fechada_em is null
       and not (funcao = any(coalesce((select array_agg(x) from jsonb_array_elements_text(${JSON.stringify(abertas)}::jsonb) x), '{}'))) returning id::text as id`));
  await encerrarConvitesDaVaga(tx, tenantId, fechadas.map((f) => f.id), agora);
}
