import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql, type SQL } from 'drizzle-orm';
import { comprasProntasLigada } from '../../../common/compras-prontas';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { linhas, lojasDaEmpresa, naVezDaLoja, semOsDados, semTabela } from '../compras-prontas.comum';
import { fecharCotacao } from '../cotacao/cotacao.banco';
import { DesfechoService } from './desfecho.service';

/** Quem acabou de mandar ainda está concluindo: só entra o que ficou parado. */
const ESPERA_MIN = 2;
const POR_PAGINA = 100;
const PRIMEIRO = '00000000-0000-0000-0000-000000000000';

type DaVolta = { id: string; empresa: string; loja: string };
type Conta = { feitos: number; falharam: number };

// O QUE FICOU NO MEIO DO ENVIO: a mensagem foi, e o pedido não chegou a nascer (o banco recusou, o processo caiu), ou nasceu e não ficou
// como enviado em Estoque › Pedidos. Isto se completa sozinho, e a cotação que passou do dia se fecha. Mais nada: a rotina NUNCA manda
// mensagem. A que não se sabe se foi espera a pessoa conferir com o fornecedor. DESLIGADA de fábrica: só com `COMPRAS_PRONTAS=1` na nuvem.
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
      const pedidos = await this.volta();
      const cotacoes = await this.vencer();
      const falharam = pedidos.falharam + cotacoes.falharam;
      if (pedidos.feitos || cotacoes.feitos || falharam)
        this.log.log(`Envio ao fornecedor: ${pedidos.feitos} pedido(s) completado(s), ${cotacoes.feitos} cotação(ões) vencida(s), ${falharam} que falhou(falharam).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 623 ainda
      this.log.error(`A volta dos envios falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** As mensagens que foram e ficaram sem o pedido inteiro. `soDaEmpresa`: só no teste (V32). */
  volta(agora = new Date(), soDaEmpresa?: string): Promise<Conta> {
    return this.cadaUm(
      sql`compra_envio x`,
      sql`x.situacao = 'mandado' and x.fechou_em is null and x.terminou_em < ${agora.toISOString()}::timestamptz - make_interval(mins => ${ESPERA_MIN}::int)`,
      soDaEmpresa,
      async (e) => {
        const loja = (await lojasDaEmpresa(this.db, e.empresa)).find((l) => l.id === e.loja);
        if (!loja) return false;
        await this.desfecho.completar(e.empresa, loja, e.id, agora);
        return true;
      },
    );
  }

  /** As cotações que passaram do dia: o preço de duas semanas atrás não vale mais. `soDaEmpresa`: só no teste (V32). */
  vencer(agora = new Date(), soDaEmpresa?: string): Promise<Conta> {
    return this.cadaUm(sql`compra_cotacao x`, sql`x.situacao = 'aberta' and x.vence_em <= ${agora.toISOString()}::timestamptz`, soDaEmpresa, (c) =>
      naVezDaLoja(this.db, c.loja, (tx) => fecharCotacao(tx, c.empresa, c.id, 'venceu', agora)),
    );
  }

  /** Página por página, um a um: o que falha não segura os outros, e volta na próxima vez. */
  private async cadaUm(de: SQL, quais: SQL, soDaEmpresa: string | undefined, fazer: (x: DaVolta) => Promise<boolean>): Promise<Conta> {
    const total = { feitos: 0, falharam: 0 };
    let depoisDe = PRIMEIRO;
    for (;;) {
      const pagina: DaVolta[] = linhas(
        await this.db.execute(sql`
          select x.id::text as id, x.tenant_id::text as empresa, x.unidade_id::text as loja
            from ${de}
            join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id and u.deleted_at is null
            join empresa m on m.id = x.tenant_id and m.deleted_at is null
           where ${quais} and x.id > ${depoisDe}::uuid ${soDaEmpresa ? sql`and x.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           order by x.id limit ${POR_PAGINA}`),
      );
      for (const x of pagina) {
        try {
          if (await fazer(x)) total.feitos++;
        } catch (erro) {
          total.falharam++;
          this.log.warn(`${x.id} não se completou: ${semOsDados(erro)}`);
        }
      }
      if (pagina.length < POR_PAGINA) return total;
      depoisDe = pagina[pagina.length - 1].id;
    }
  }
}
