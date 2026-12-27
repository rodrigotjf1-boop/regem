import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { anotarNoPedido, linhas } from './dados.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A VOLTA DOS DADOS: a cópia que passou do prazo sai (o arquivo some, a linha fica para a prova). Cada uma na sua transação, com a condição na
 * própria gravação: a que falha não segura as outras, e a que alguém abriu ou fechou no meio não é mexida duas vezes (V84). Sem pedido nenhum, não faz
 * nada e não manda nada.
 */
@Injectable()
export class VoltaDosDadosService {
  private readonly log = new Logger('DadosDaLoja');
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** `soDaEmpresa`: só para os testes, que dividem o banco (V32). */
  async tirarAsVencidas(soDaEmpresa?: string): Promise<{ sairam: number; falharam: number }> {
    const vencidas = linhas(
      await this.db.execute(sql`
        select id::text as id from dados_arquivo
         where conteudo is not null and vence_em is not null and vence_em <= now()${soDaEmpresa ? sql` and tenant_id = ${soDaEmpresa}::uuid` : sql``} order by vence_em, id`),
    );
    let [sairam, falharam] = [0, 0];
    for (const { id } of vencidas) {
      try {
        sairam += await this.db.transaction(async (tx: any) => {
          const [a] = linhas(
            await tx.execute(sql`
              update dados_arquivo set conteudo = null, saiu_em = now() where id = ${id}::uuid and conteudo is not null and vence_em <= now()
              returning tenant_id::text as tenant_id, pedido_id::text as pedido_id, endereco_hash is not null as link, aberto_em is not null as aberta`),
          );
          if (!a) return 0;
          // A impressa espera um dia só para ser baixada: que ela saiu não é notícia. O link, sim, quando ninguém o abriu.
          if (a.link) await anotarNoPedido(tx, a.pedido_id, { tenantId: a.tenant_id, colaboradorId: null, categoria: null }, 'copia_venceu', { como: 'prazo', aberta: a.aberta === true });
          return 1;
        });
      } catch (e: any) {
        falharam++;
        this.log.warn(`uma cópia vencida não saiu nesta volta (${e?.code ?? 'erro'}); fica para a próxima`);
      }
    }
    return { sairam, falharam };
  }
}
