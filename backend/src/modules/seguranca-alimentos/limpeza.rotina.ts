import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { passouDoPrazo } from '../saude-trabalho/saude-trabalho.rotina';
import { linhas, naVezDaEmpresa, oErro, segurancaDosAlimentosDisponivel } from './alimentos.comum';

/** O que é de uma pessoa. O texto assinado e quem leu ficam: são o documento da loja. */
const DA_PESSOA = ['sst_curso', 'alimentos_mandado', 'alimentos_fora_da_comida'] as const;

// O CURSO, O QUE FOI MANDADO E OS DIAS FORA DA COMIDA DE QUEM SAIU valem como prova pelo mesmo prazo do exame e do treino (o ajuste da Saúde e
// segurança: 2, 5 ou 20 anos depois da saída, 5 de fábrica) e depois saem sozinhos. Quem trabalha, ou voltou, guarda tudo.
@Injectable()
export class AlimentosLimpezaRotina {
  private readonly log = new Logger('SegurancaDosAlimentos');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly auditoria: AuditoriaService) {}

  // ONDE RODA: só na nuvem, com a peça ligada (as tabelas são só nuvem, mig 637). De madrugada, pelo relógio: a condição olha o estado de cada
  // pessoa, e o que não saiu hoje sai amanhã.
  @Cron('0 25 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || !segurancaDosAlimentosDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      const { pessoas } = await this.tirarOsAntigos();
      if (pessoas) this.log.log(`Segurança dos alimentos: saiu o que era de ${pessoas} pessoa(s) que deixaram a loja há mais tempo que o prazo.`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 637 ainda
      this.log.error(`A limpeza da segurança dos alimentos falhou: ${oErro(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma transação por empresa: a que falha não segura as outras e fica para o dia seguinte. `soDaEmpresa`: só para os testes (V32). */
  async tirarOsAntigos(agora = new Date(), soDaEmpresa?: string): Promise<{ pessoas: number; falharam: number }> {
    const passou = passouDoPrazo(dataNoFuso(agora));
    const temAlgo = sql.join(DA_PESSOA.map((t) => sql`exists (select 1 from ${sql.raw(t)} x where x.tenant_id = c.tenant_id and x.colaborador_id = c.id)`), sql` or `);
    const empresas = linhas(
      await this.db.execute(sql`
        select distinct c.tenant_id::text as id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id
         where ${passou} and (${temAlgo})${soDaEmpresa ? sql` and c.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by 1`),
    );
    let [pessoas, falharam] = [0, 0];
    for (const { id } of empresas) {
      try {
        pessoas += await this.daEmpresa(id, passou);
      } catch (e) {
        falharam++;
        this.log.warn(`A limpeza da segurança dos alimentos não saiu numa empresa nesta volta (${oErro(e)}); fica para a próxima.`);
      }
    }
    return { pessoas, falharam };
  }

  private daEmpresa(tenantId: string, passou: SQL): Promise<number> {
    const saem = DA_PESSOA.map((t) => sql`${sql.raw(`de_${t}`)} as (delete from ${sql.raw(t)} x using quem where x.tenant_id = ${tenantId}::uuid and x.colaborador_id = quem.id returning x.colaborador_id)`);
    const todas = DA_PESSOA.map((t) => sql`select colaborador_id from ${sql.raw(`de_${t}`)}`);
    return naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const [l] = linhas(
        await tx.execute(sql`
          with quem as materialized (
            select c.id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id where c.tenant_id = ${tenantId}::uuid and ${passou}),
          ${sql.join(saem, sql`, `)}
          select count(distinct colaborador_id)::int as pessoas from (${sql.join(todas, sql` union all `)}) t`),
      );
      const pessoas = Number(l.pessoas);
      if (pessoas)
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId, atorId: null, atorPerfil: null, atorTipo: 'sistema', tipo: 'colaborador', acao: 'alimentos_expurgo', detalhe: { pessoas }, origem: 'rotina',
        });
      return pessoas;
    });
  }
}
