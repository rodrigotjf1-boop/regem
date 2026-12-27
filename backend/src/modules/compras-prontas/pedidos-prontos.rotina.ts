import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linhas, lojasDaEmpresa, semOsDados, semTabela } from './compras-prontas.comum';
import { ContaDaLojaService } from './conta-da-loja.service';

/** Enquanto uma loja é refeita, ninguém mais a pega; se o processo cair no meio, ela volta sozinha. */
const MINUTOS_DA_VEZ = 15;
/** A que falha espera cada vez mais: 30 minutos, 1 hora, 2 horas… até 6. As outras não esperam por ela. */
const ESPERA_MAXIMA = 6 * 60;
const AO_MESMO_TEMPO = 2;

// A CONTA DE CADA LOJA, SOZINHA: às 07:00 no relógio dela, quando passa a hora de um rascunho, e logo depois de o presidente mudar um
// ajuste ou alguém mudar um dia de entrega. A hora de cada loja está no banco (`compra_rascunho_loja.proxima_em`), e não no relógio do
// processo: um deploy não pula nem repete ninguém (V104). DESLIGADA de fábrica: só com `COMPRAS_PRONTAS=1` no serviço da nuvem.
@Injectable()
export class PedidosProntosRotina {
  private readonly log = new Logger('PedidoPronto');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly conta: ContaDaLojaService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 623; a chave única `comprasProntasLigada` é sempre "não" no servidor da loja).
  // A cada 5 minutos pelo relógio: é o quanto a hora de pedir pode passar antes de o rascunho se fechar.
  @Cron('40 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!comprasProntasLigada() || this.rodando) return;
    this.rodando = true;
    try {
      const { feitas, falharam } = await this.volta();
      if (feitas || falharam) this.log.log(`Pedido pronto: ${feitas} loja(s) refeita(s), ${falharam} que não saiu(saíram).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 623 ainda
      this.log.error(`A volta do pedido pronto falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Todas as lojas que passaram da hora, uma de cada vez por braço. `soDaEmpresa`: só no teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<{ feitas: number; falharam: number }> {
    await this.incluirLojasNovas(agora, soDaEmpresa);
    const total = { feitas: 0, falharam: 0 };
    const braco = async () => {
      for (let vez = await this.pegar(agora, soDaEmpresa); vez; vez = await this.pegar(agora, soDaEmpresa)) {
        const loja = (await lojasDaEmpresa(this.db, vez.tenantId)).find((l) => l.id === vez!.lojaId);
        if (!loja) continue;
        if (await this.conta.tentar(vez.tenantId, loja, agora)) total.feitas++;
        else {
          total.falharam++;
          await this.adiar(vez.lojaId, agora);
        }
      }
    };
    await Promise.all(Array.from({ length: AO_MESMO_TEMPO }, braco));
    return total;
  }

  /** A loja aberta depois de os dias de entrega já estarem marcados. */
  private async incluirLojasNovas(agora: Date, soDaEmpresa?: string): Promise<void> {
    await this.db.execute(sql`
      insert into compra_rascunho_loja (unidade_id, tenant_id, proxima_em)
      select u.id, u.tenant_id, ${agora.toISOString()}::timestamptz
        from unidade u join empresa e on e.id = u.tenant_id and e.deleted_at is null
       where u.deleted_at is null ${soDaEmpresa ? sql`and u.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         and exists (select 1 from compra_fornecedor c where c.tenant_id = u.tenant_id and cardinality(c.dias) > 0)
         and not exists (select 1 from compra_rascunho_loja l where l.unidade_id = u.id)
      on conflict (unidade_id) do nothing`);
  }

  /** A próxima da fila, já reservada: a que mais espera primeiro. Loja ou empresa encerrada, e a de quem desligou, nem entram. */
  private async pegar(agora: Date, soDaEmpresa?: string): Promise<{ lojaId: string; tenantId: string } | null> {
    const instante = agora.toISOString();
    const [l] = linhas(
      await this.db.execute(sql`
        update compra_rascunho_loja x set proxima_em = ${instante}::timestamptz + make_interval(mins => ${MINUTOS_DA_VEZ}::int)
         where x.unidade_id = (
           select l.unidade_id
             from compra_rascunho_loja l
             join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
             join empresa e on e.id = l.tenant_id and e.deleted_at is null
             left join compra_ajuste a on a.tenant_id = l.tenant_id
            where l.proxima_em <= ${instante}::timestamptz and coalesce(a.deixar_pronto, true)
              ${soDaEmpresa ? sql`and l.tenant_id = ${soDaEmpresa}::uuid` : sql``}
            order by l.proxima_em, l.unidade_id limit 1
              for update of l skip locked)
        returning x.unidade_id::text as loja, x.tenant_id::text as empresa`),
    );
    return l ? { lojaId: String(l.loja), tenantId: String(l.empresa) } : null;
  }

  private async adiar(lojaId: string, agora: Date): Promise<void> {
    await this.db.execute(sql`
      update compra_rascunho_loja
         set falhas = falhas + 1,
             proxima_em = ${agora.toISOString()}::timestamptz + make_interval(mins => least(${MINUTOS_DA_VEZ}::int * power(2, least(falhas + 1, 10))::int, ${ESPERA_MAXIMA}::int))
       where unidade_id = ${lojaId}::uuid`);
  }
}
