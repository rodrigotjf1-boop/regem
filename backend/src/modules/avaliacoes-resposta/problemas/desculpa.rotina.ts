import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../../common/avaliacoes-com-resposta';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { semTabela } from '../../contas-a-pagar/contas.comum';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { instante, linhas, oErro } from '../avaliacoes.comum';
import { desfazerDesculpa, subirAVersao } from './livro-da-desculpa';

const MIN = 60_000;
/** O envio leva segundos. Depois disto, quem mandava caiu no meio, e não se sabe se a mensagem saiu. */
const MINUTOS_PARA_SAIR = 2;
/** A Meta avisa a recusa em minutos; um dia cobre a fila dela. */
const HORAS_DA_RECUSA = 24;
const POR_VOLTA = 100;

/**
 * O QUE ACONTECEU COM CADA DESCULPA DEPOIS DO ENVIO. A que ficou "mandando" porque o servidor caiu no meio vira "sem confirmação", e a pessoa
 * diz se chegou. A que o WhatsApp aceitou e depois recusou não chegou: o brinde e o limite dela voltam.
 */
@Injectable()
export class DesculpaRotina {
  private readonly log = new Logger('AvaliacoesComResposta');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem, e só com a peça ligada (a tabela é só nuvem, mig 662). A cada minuto; duas consultas curtas, por índice.
  @Interval(MIN)
  async rodar(): Promise<void> {
    if (!avaliacoesComResposta() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`a conferência das desculpas mandadas falhou: ${oErro(e)}`); // o banco sem a 662 ainda
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string): Promise<{ semConfirmacao: number; devolvidas: number }> {
    if (!avaliacoesComResposta()) return { semConfirmacao: 0, devolvidas: 0 };
    const da = soDaEmpresa ? sql`and d.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const paradas = linhas(await this.db.execute(sql`
      update avaliacao_desculpa d set situacao = 'incerta', falha = 'O WhatsApp não confirmou o envio.'
       where d.situacao = 'mandando' and d.dada_em < ${instante(agora - MINUTOS_PARA_SAIR * MIN)} ${da} returning d.tenant_id::text as "tenantId", d.pedido_id::text as pedido`));
    for (const p of paradas) if (p.pedido) await subirAVersao(this.db, p.tenantId, p.pedido);

    const recusadas = linhas(await this.db.execute(sql`
      select d.tenant_id::text as "tenantId", d.id::text as id, d.pedido_id::text as pedido
        from avaliacao_desculpa d join whatsapp_mensagem m on m.tenant_id = d.tenant_id and m.wamid = d.wamid
       where d.situacao = 'mandada' and d.wamid is not null and d.dada_em >= ${instante(agora - HORAS_DA_RECUSA * 60 * MIN)} and m.status like 'failed%' ${da}
       order by d.dada_em, d.id limit ${POR_VOLTA}`)) as { tenantId: string; id: string; pedido: string | null }[];
    let devolvidas = 0;
    await porEmpresaComLimite(recusadas, EMPRESAS_EM_PARALELO, async ({ tenantId, id, pedido }) => {
      try {
        const foi = await repetirNoImpasse(() => this.db.transaction(async (tx) => {
          const desfeita = await desfazerDesculpa(tx, tenantId, id, 'O WhatsApp não entregou a mensagem.');
          // Abriu ou usou o brinde: chegou por outro caminho. Sem o id da mensagem, ela não volta a esta fila.
          if (!desfeita) await tx.execute(sql`update avaliacao_desculpa set wamid = null where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
          if (pedido) await subirAVersao(tx, tenantId, pedido);
          return desfeita;
        }));
        if (foi) devolvidas += 1;
      } catch (e) {
        this.log.warn(`uma desculpa que o WhatsApp recusou não foi acertada: ${oErro(e)}`);
      }
    });
    return { semConfirmacao: paradas.length, devolvidas };
  }
}
