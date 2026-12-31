import { sql } from 'drizzle-orm';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, type Executor } from './campanhas.comum';
import { ofertaDaCampanha, type OfertaMudou } from './oferta-de-agora';
import type { TetoService } from './teto.service';

// A CAMPANHA MARCADA QUE NÃO SAI, OU QUE PARA NO MEIO. Quem envia as campanhas pergunta aqui antes de cada mensagem: o preço que ela anuncia ainda é
// o que a loja cobra, e o prato ainda está à venda? Se não, nada mais sai, o lugar no teto volta, e a proposta fica na lista dizendo por quê. Só
// funções: o módulo das campanhas não importa o da peça.

/** Por que ela parou, e quantas pessoas ainda iam receber. */
export type Parou = OfertaMudou & { faltavam: number };
type OTeto = Pick<TetoService, 'soltarNaTransacao'>;

/** O lugar que esta campanha ainda guarda no teto volta para o mês dela. */
async function soltar(tx: Executor, teto: OTeto | undefined, tenantId: string, campanhaId: string): Promise<void> {
  const [r] = linhas(await tx.execute(sql`select to_char(mes, 'YYYY-MM-DD') as mes from campanha_teto_reserva where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid`));
  if (r) await teto?.soltarNaTransacao(tx, tenantId, campanhaId, r.mes);
}

/**
 * Desfaz a campanha que ainda não mandou nada: o lugar no teto volta e ela deixa de existir. Falso quando alguma mensagem já saiu, ou tentou sair:
 * aí nada é desfeito. Com a linha travada, a volta do envio não a pega no meio.
 */
export async function desfazerSeNadaSaiu(tx: Executor, teto: OTeto | undefined, tenantId: string, campanhaId: string): Promise<boolean> {
  await tx.execute(sql`select 1 from campanha where id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid for update`);
  const [saiu] = linhas(await tx.execute(sql`
    select 1 from campanha_gasto where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid union all
    select 1 from campanha_envio where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid and status in ('enviado', 'falha') limit 1`));
  if (saiu) return false;
  await soltar(tx, teto, tenantId, campanhaId);
  await tx.execute(sql`delete from campanha where id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid`);
  return true;
}

/** Verdadeiro: a mensagem anuncia o que já não vale, e esta campanha não manda mais nada. */
export async function pararSeAOfertaMudou(db: DrizzleDB, teto: OTeto | undefined, tenantId: string, campanhaId: string): Promise<boolean> {
  const mudou = await ofertaDaCampanha(db, tenantId, campanhaId);
  if (!mudou) return false;
  await repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      const [p] = linhas(await tx.execute(sql`
        select id::text as id from campanha_proposta where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'marcada' for update`));
      // O presidente desistiu dela neste instante.
      if (!p) return;
      const [{ faltavam }] = linhas(await tx.execute(sql`
        select count(*)::int as faltavam from campanha_envio where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid and status = 'pendente'`));
      const nadaSaiu = await desfazerSeNadaSaiu(tx, teto, tenantId, campanhaId);
      if (!nadaSaiu) {
        await tx.execute(sql`update campanha set status = 'concluida', atualizado_em = clock_timestamp() where id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid`);
        await tx.execute(sql`
          update campanha_envio set status = 'excluido', erro = ${mudou.tipo === 'preco' ? 'o preço da mensagem mudou' : 'o prato da mensagem saiu do cardápio'}
           where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid and status = 'pendente'`);
        await soltar(tx, teto, tenantId, campanhaId);
      }
      const parou: Parou = { ...mudou, faltavam: Number(faltavam) };
      await tx.execute(sql`
        update campanha_proposta set parou = ${JSON.stringify(parou)}::jsonb, versao = versao + 1 ${nadaSaiu ? sql`, situacao = 'nao_saiu', envio_pedido = null` : sql``}
         where id = ${p.id}::uuid and tenant_id = ${tenantId}::uuid`);
    }),
  );
  return true;
}
