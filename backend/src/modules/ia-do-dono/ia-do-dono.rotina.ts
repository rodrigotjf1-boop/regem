import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { FUSO_OPERACAO } from '../../common/data';
import { iaDoDonoAberta } from '../../common/ia-do-dono';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { acessosDaEmpresa, alcanceDaLigacao } from './acesso';
import { linhas, semOsDados, semTabela } from './comum';
import { CAMPOS_DA_LIGACAO, comoLigacao, LigacoesDaIaService } from './ligacoes.service';

/** Por quanto tempo "O que ela leu" fica guardado. */
export const REGISTRO_VALE_DIAS = 90;

/**
 * O que envelhece na porta (fase VI3): o registro com mais de 90 dias, os códigos e os acessos que já venceram, e a ligação de quem não entra mais no
 * Regem. Nada disto é a trava: quem saiu já não lê nada na consulta seguinte, com ou sem esta volta.
 */
@Injectable()
export class IaDoDonoRotina {
  private readonly logger = new Logger('IaDoDono');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ligacoes: LigacoesDaIaService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 655). Uma vez por dia, também com a porta fechada: o que já foi guardado envelhece do mesmo jeito.
  @Cron('0 40 4 * * *', { timeZone: FUSO_OPERACAO })
  async rodar(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.logger.error(`a volta diária da porta da IA falhou: ${semOsDados(e)}`);
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(soDaEmpresa?: string): Promise<{ consultas: number; fechadas: number }> {
    const so = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const apagadas = linhas(await this.db.execute(sql`
      with velhas as (delete from ia_dono_consulta where em < clock_timestamp() - make_interval(days => ${REGISTRO_VALE_DIAS}) ${so} returning 1) select count(*)::int as n from velhas`));
    // Um dia de folga: o código e a renovação usados de novo logo depois do fim ainda dizem que alguém os tem.
    await this.db.execute(sql`delete from ia_dono_codigo where vence_em < clock_timestamp() - interval '1 day' ${so}`);
    await this.db.execute(sql`delete from ia_dono_token where renova_ate < clock_timestamp() - interval '1 day' ${so}`);
    if (!iaDoDonoAberta()) return { consultas: Number(apagadas[0]?.n ?? 0), fechadas: 0 };

    let fechadas = 0;
    const vivas = linhas(await this.db.execute(sql`select ${CAMPOS_DA_LIGACAO} from ia_dono_ligacao l where l.desligada_em is null ${soDaEmpresa ? sql`and l.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by l.tenant_id, l.id`)).map(comoLigacao);
    const porEmpresa = new Map<string, typeof vivas>();
    for (const l of vivas) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), l]);
    for (const [tenantId, dela] of porEmpresa) {
      try {
        const acesso = new Map((await acessosDaEmpresa(this.db, tenantId)).map((a) => [a.colaboradorId, a]));
        for (const l of dela) if (!alcanceDaLigacao(l, acesso.get(l.colaboradorId) ?? null) && (await this.ligacoes.fecharSemAcesso(tenantId, l.id))) fechadas++;
      } catch (e) {
        this.logger.warn(`a conferência das ligações da empresa ${tenantId.slice(0, 8)} falhou: ${semOsDados(e)}`);
      }
    }
    return { consultas: Number(apagadas[0]?.n ?? 0), fechadas };
  }
}
