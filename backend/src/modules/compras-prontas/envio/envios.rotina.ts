import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../../common/compras-prontas';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { linhas, lojasDaEmpresa, semOsDados, semTabela } from '../compras-prontas.comum';
import { DesfechoService } from './desfecho.service';

/** Quem acabou de mandar ainda está concluindo: só entra o que ficou parado. */
const ESPERA_MIN = 2;
const POR_PAGINA = 100;
const PRIMEIRO = '00000000-0000-0000-0000-000000000000';

// O QUE FICOU NO MEIO DO ENVIO: a mensagem foi, e o pedido não chegou a nascer (o banco recusou, o processo caiu), ou nasceu e não ficou
// como enviado em Estoque › Pedidos. Isto se completa sozinho, e só isto: a rotina NUNCA manda nada. A mensagem que não se sabe se foi
// espera a pessoa conferir com o fornecedor. DESLIGADA de fábrica: só com `COMPRAS_PRONTAS=1` no serviço da nuvem.
@Injectable()
export class EnviosRotina {
  private readonly log = new Logger('EnvioAoFornecedor');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly desfecho: DesfechoService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 623; a chave única `comprasProntasLigada` é sempre "não" no servidor da loja).
  // A cada 5 minutos pelo relógio, longe do segundo da conta dos pedidos.
  @Cron('20 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!comprasProntasLigada() || this.rodando) return;
    this.rodando = true;
    try {
      const { feitos, falharam } = await this.volta();
      if (feitos || falharam) this.log.log(`Envio ao fornecedor: ${feitos} pedido(s) completado(s), ${falharam} que não saiu(saíram).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 623 ainda
      this.log.error(`A volta dos envios falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Todos os que ficaram parados, um a um: o que falha não segura os outros, e volta na próxima vez. `soDaEmpresa`: só no teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<{ feitos: number; falharam: number }> {
    const total = { feitos: 0, falharam: 0 };
    let depoisDe = PRIMEIRO;
    for (;;) {
      const pagina = linhas(
        await this.db.execute(sql`
          select e.id::text as id, e.tenant_id::text as empresa, e.unidade_id::text as loja
            from compra_envio e
            join unidade u on u.id = e.unidade_id and u.tenant_id = e.tenant_id and u.deleted_at is null
            join empresa m on m.id = e.tenant_id and m.deleted_at is null
           where e.situacao = 'mandado' and e.fechou_em is null and e.id > ${depoisDe}::uuid
             and e.terminou_em < ${agora.toISOString()}::timestamptz - make_interval(mins => ${ESPERA_MIN}::int)
             ${soDaEmpresa ? sql`and e.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           order by e.id limit ${POR_PAGINA}`),
      );
      for (const e of pagina) {
        try {
          const loja = (await lojasDaEmpresa(this.db, e.empresa)).find((l) => l.id === e.loja);
          if (!loja) continue;
          await this.desfecho.completar(e.empresa, loja, e.id, agora);
          total.feitos++;
        } catch (erro) {
          total.falharam++;
          this.log.warn(`o pedido da mensagem ${e.id} não se completou: ${semOsDados(erro)}`);
        }
      }
      if (pagina.length < POR_PAGINA) return total;
      depoisDe = pagina[pagina.length - 1].id;
    }
  }
}
