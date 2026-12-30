import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { noFuso } from '../../common/fuso-sql';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { AJUSTES_DE_FABRICA, ANOS_GUARDADOS } from './regras-da-saude';
import { linhas, naVezDaEmpresa, oErro, saudeESegurancaDisponivel } from './saude-trabalho.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que é de uma pessoa. A foto do papel assinado sai junto, com o treino ou a entrega dela, e a do lugar, com o acidente. */
const DA_PESSOA = ['sst_exame', 'sst_mudanca', 'sst_treino', 'sst_entrega', 'sst_marcacao', 'sst_nomeacao', 'sst_acidente'] as const;

// O QUE FICOU ANOTADO DE QUEM SAIU vale como prova pelo prazo que o presidente escolheu (2, 5 ou 20 anos depois da saída, 5 de fábrica) e
// depois sai sozinho. Só de quem não trabalha mais: quem voltou guarda tudo, e quem está com o acesso bloqueado e sem a data da saída
// também, porque dele não se sabe se saiu.
@Injectable()
export class SaudeTrabalhoRotina {
  private readonly log = new Logger('SaudeTrabalho');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly avulso: PacoteAvulsoService,
  ) {}

  // ONDE RODA: só na nuvem, com a peça ligada (as tabelas são só nuvem, mig 632). De madrugada, pelo relógio: a condição olha o estado de
  // cada pessoa, e o que não saiu hoje sai amanhã.
  @Cron('0 10 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || !saudeESegurancaDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      const { pessoas } = await this.tirarOsAntigos();
      if (pessoas) this.log.log(`Saúde e segurança: saiu o que era de ${pessoas} pessoa(s) que deixaram a loja há mais tempo que o prazo.`);
    } catch (e: any) {
      if (semTabela(e)) return; // o banco sem a 632 ainda
      this.log.error(`O expurgo da saúde e segurança falhou: ${oErro(e)}`);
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
        this.log.warn(`O expurgo da saúde e segurança não saiu numa empresa nesta volta (${oErro(e)}); fica para a próxima.`);
      }
    }
    return { pessoas, falharam };
  }

  private daEmpresa(tenantId: string, passou: SQL): Promise<number> {
    const saem = DA_PESSOA.map((t) => sql`${sql.raw(`de_${t}`)} as (delete from ${sql.raw(t)} x using quem where x.tenant_id = ${tenantId}::uuid and x.colaborador_id = quem.id returning x.colaborador_id)`);
    const todas = DA_PESSOA.map((t) => sql`select colaborador_id from ${sql.raw(`de_${t}`)}`);
    return naVezDaEmpresa(this.db, tenantId, async (tx) => {
      // O que foi ao contador sai com o caso: a coluna que aponta para ele não é chave estrangeira.
      const casos = linhas(
        await tx.execute(sql`
          select x.id::text as id from sst_acidente x join colaborador c on c.id = x.colaborador_id and c.tenant_id = x.tenant_id left join sst_ajuste a on a.tenant_id = c.tenant_id
           where x.tenant_id = ${tenantId}::uuid and ${passou}`),
      );
      await this.avulso.apagar(tx, tenantId, 'acidente', casos.map((x) => x.id));
      const [{ pessoas, anos }] = linhas(
        await tx.execute(sql`
          with quem as materialized (
            select c.id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id where c.tenant_id = ${tenantId}::uuid and ${passou}),
          ${sql.join(saem, sql`, `)}
          select (select count(distinct colaborador_id)::int from (${sql.join(todas, sql` union all `)}) t) as pessoas,
                 coalesce((select guardar_anos from sst_ajuste where tenant_id = ${tenantId}::uuid), ${AJUSTES_DE_FABRICA.guardarAnos}::int)::int as anos`),
      );
      if (pessoas)
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId, atorId: null, atorPerfil: null, atorTipo: 'sistema', tipo: 'colaborador', acao: 'saude_trabalho_expurgo', detalhe: { pessoas, anos }, origem: 'rotina',
        });
      return pessoas;
    });
  }
}

/** `c` é a pessoa e `a`, os ajustes da empresa dela. O dia é o último de trabalho; sem ele, o da exclusão do cadastro. Sem nenhum, ninguém sai. */
export function passouDoPrazo(hoje: string): SQL {
  const limite = sql.join(ANOS_GUARDADOS.map((anos) => sql`when ${anos}::int then ${somarMeses(hoje, -12 * anos)}::date`), sql` `);
  return sql`(c.status <> 'ativo' or c.deleted_at is not null)
    and coalesce(c.desligamento_data, ${noFuso('c.deleted_at')}::date) < case coalesce(a.guardar_anos, ${AJUSTES_DE_FABRICA.guardarAnos}::int)::int ${limite} end`;
}
