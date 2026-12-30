import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { semBanco } from '../perfil-cliente/calendario-regra';
import { BaseDoCaixaService } from './base-do-caixa.service';
import { lerODito } from './caixa-90-dias.comum';
import { prever } from './e-se';
import { aProva, saldosDeVerdade, type ExtratoDaConta, type Foto, type Prova } from './previsto-e-real';

/** Quanto tempo a previsão fica guardada: o mês que ela previu, e mais dois para olhar para trás. */
const DIAS_GUARDADOS = 120;
/** O arquivo do banco costuma acabar no último dia que teve movimento, antes do dia do saldo. */
const FOLGA_DO_PERIODO = 7;

/**
 * A PREVISÃO GUARDADA DE CADA DIA, contra o que o extrato mostrou depois: é o que diz se a conta serve. Uma por empresa e dia, com o saldo do
 * fim de cada um dos 90 dias; depois de gravada, não muda. Aqui nada se corrige: o erro aparece como erro.
 */
@Injectable()
export class PrevisaoGuardadaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoCaixaService,
  ) {}

  /** Guarda a de hoje, se der para fazer a conta e se ainda não houver uma. Diz se guardou. */
  async guardar(tenantId: string, agora = this.base.agora()): Promise<boolean> {
    const l = await this.base.ler(tenantId, await lerODito(this.db, tenantId), agora);
    if (!l.base || !l.saldo.em || !l.saldo.de) return false;
    const saldos = prever(l.base).dias.map((d) => d.saldoCentavos);
    const feitas = linhas(
      await this.db.execute(sql`
        insert into caixa_dias_previsao (tenant_id, feita_em, saldo_em, saldo_de, saldos)
        values (${tenantId}::uuid, ${l.hoje}::date, ${l.saldo.em}::date, ${l.saldo.de}, ${`{${saldos.join(',')}}`}::bigint[])
        on conflict (tenant_id, feita_em) do nothing returning 1 as feita`),
    );
    return feitas.length > 0;
  }

  /** As empresas que já abriram o caixa e ainda não têm a previsão deste dia. A que não tem saldo recente nem entra: a conta não sairia. */
  async semADeHoje(hoje: string, soDaEmpresa?: string): Promise<string[]> {
    const recente = somarDias(hoje, -10);
    const L = linhas(
      await this.db.execute(sql`
        select a.tenant_id::text as t
          from caixa_dias_ajuste a join empresa e on e.id = a.tenant_id and e.deleted_at is null
         where not exists (select 1 from caixa_dias_previsao p where p.tenant_id = a.tenant_id and p.feita_em = ${hoje}::date)
           and (exists (select 1 from banco_importacao i where i.tenant_id = a.tenant_id and i.saldo_em >= ${recente}::date)
             or exists (select 1 from caixa_dias_saldo s where s.tenant_id = a.tenant_id and s.dia >= ${recente}::date))
           ${soDaEmpresa ? sql`and a.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by a.tenant_id`),
    );
    return L.map((l) => String(l.t));
  }

  async apagarAsVelhas(hoje: string, soDaEmpresa?: string): Promise<void> {
    await this.db.execute(sql`
      delete from caixa_dias_previsao where feita_em < ${somarDias(hoje, -DIAS_GUARDADOS)}::date ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
  }

  /** O que a conta disse e o que o extrato mostrou. */
  async prova(tenantId: string): Promise<Prova> {
    const fotos: Foto[] = linhas(
      await this.db.execute(sql`select feita_em::text as dia, saldos from caixa_dias_previsao where tenant_id = ${tenantId}::uuid order by feita_em desc`),
    ).map((l) => ({ feitaEm: l.dia, dias: (l.saldos as unknown[]).map((c, i) => ({ dia: somarDias(l.dia, i), saldoCentavos: Number(c) })) }));
    if (!fotos.length) return aProva([], new Map());
    const de = fotos[fotos.length - 1].feitaEm;
    return aProva(fotos, saldosDeVerdade(await this.extratos(tenantId, de), de));
  }

  /**
   * O extrato de cada conta das lojas abertas, com tudo o que passou por ela: aqui conta também o que só mudou de conta e o que não é da loja,
   * porque o saldo do banco conta. Se uma delas não tem saldo, não dá para dizer o da empresa.
   */
  private async extratos(tenantId: string, de: string): Promise<ExtratoDaConta[]> {
    const contas = linhas(
      await this.db.execute(sql`
        select c.id::text as id, s.saldo_centavos as centavos, s.saldo_em::text as em
          from banco_conta c join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id and u.deleted_at is null
          left join lateral (
            select i.saldo_centavos, i.saldo_em from banco_importacao i
             where i.conta_id = c.id and i.tenant_id = c.tenant_id and i.saldo_centavos is not null and i.saldo_em is not null order by i.saldo_em desc, i.criado_em desc limit 1) s on true
         where c.tenant_id = ${tenantId}::uuid`),
    );
    if (contas.some((c) => !c.em)) return [];
    const ids = listaPg(contas.map((c) => c.id));
    const periodos = linhas(
      await this.db.execute(sql`
        select conta_id::text as conta, periodo_de::text as de, periodo_ate::text as ate from banco_importacao
         where tenant_id = ${tenantId}::uuid and conta_id = any(${ids}::uuid[]) and periodo_de is not null and periodo_ate >= ${de}::date`),
    );
    const movimento = linhas(
      await this.db.execute(sql`
        select conta_id::text as conta, data::text as dia, sum(valor_centavos)::bigint as centavos from banco_lancamento
         where tenant_id = ${tenantId}::uuid and conta_id = any(${ids}::uuid[]) and data >= ${de}::date and situacao <> 'esperado' and retificado_em is null
         group by 1, 2`),
    );
    return contas.map((c) => {
      const dela = periodos.filter((p) => p.conta === c.id);
      const coberto = dela.reduce((maior, p) => (p.ate > maior ? p.ate : maior), '');
      const comFolga = coberto && somarDias(coberto, FOLGA_DO_PERIODO) >= c.em ? c.em : coberto;
      return {
        saldoCentavos: Number(c.centavos), saldoEm: c.em, porDia: new Map(movimento.filter((m) => m.conta === c.id).map((m) => [m.dia, Number(m.centavos)])),
        cobre: (dia) => dela.some((p) => p.de <= dia && dia <= p.ate) || (dia > coberto && dia <= comFolga) || (semBanco(dia) && dia <= comFolga),
      };
    });
  }
}
