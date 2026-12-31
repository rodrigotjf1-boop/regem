import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../../common/data';
import { uuidDeChave } from '../../../common/id-deterministico';
import { lucroDoPratoLigado } from '../../../common/lucro-do-prato';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { BURACO_DA_ROTINA_MS, foraDoAr, nossoLadoParou } from '../../manutencao-nuvem/luz/queda.regras';
import { emMs } from '../../manutencao/manutencao.comum';
import { linhas, semOsDados, semTabela } from '../lucro.comum';
import { conclusaoDaQueda, MINUTOS_PARA_SER_QUEDA, type ConclusaoDaQueda } from '../quedas-da-internet';

/** O servidor parado há mais que isto não é queda de agora: a loja trocou de computador, ou fechou por uns dias. */
const SUMICO_DE_AGORA_MS = 24 * 3_600_000;
/** O servidor voltou, mas o primeiro ciclo dele não acaba (a cópia a baixar, o banco lento): sem o ciclo inteiro não se sabe há quanto tempo está ligado. */
export const ESPERA_DO_CICLO_MS = 15 * 60_000;
/** A soma do ano passado ainda serve de prova; mais que isto, não. */
const DIAS_GUARDADOS = 400;

/** O que se leu do servidor que voltou a dar sinal. */
export interface VoltaLida {
  id: string;
  caiuEm: number;
  /** O servidor que parou e o que deu sinal agora: outro computador não responde pelo primeiro. */
  servidor: string | null;
  quemVoltou: string;
  ultimoSinal: number;
  /** A última batida completa (a do fim do ciclo) e, nela, há quantos segundos o servidor estava ligado. */
  cicloEm: number | null;
  ligadoHaS: number | null;
}

/**
 * O que se conclui da volta, ou nulo enquanto falta a batida completa. A primeira batida depois da queda é só de presença: o tempo ligado que está
 * guardado nela ainda é o de ANTES da queda, e contaria como internet o computador que reiniciou.
 */
export function concluir(v: VoltaLida, voltouEm: number, agora: number, naoVi: boolean): ConclusaoDaQueda | null {
  if (naoVi || (v.servidor !== null && v.quemVoltou !== v.servidor)) return 'sem_saber';
  const depoisDaQueda = v.cicloEm !== null && v.cicloEm > v.caiuEm + (MINUTOS_PARA_SER_QUEDA / 2) * 60_000;
  if (depoisDaQueda) return conclusaoDaQueda({ ultimoSinal: new Date(v.caiuEm), voltouEm: new Date(v.cicloEm!), ligadoHaS: v.ligadoHaS });
  return agora - voltouEm >= ESPERA_DO_CICLO_MS ? 'sem_saber' : null;
}

export interface VoltaDasQuedas {
  novas: number;
  voltaram: number;
}

/**
 * AS QUEDAS DA INTERNET (LP4). A cada minuto, em toda loja com servidor cuja empresa soma as quedas: o que está há 10 minutos sem dar sinal vira UMA
 * linha, com o instante do último sinal; quando ele volta, entram a hora e o que se concluiu. A batida é a que já existe (`edge_status`): aqui não
 * nasce outro vigia, e a pergunta "faltou luz?" da Manutenção é outra coisa.
 *
 *  • A MESMA QUEDA LIDA DUAS VEZES é a mesma linha: o id sai do servidor e do instante do último sinal.
 *  • SÓ O QUE É DA INTERNET ENTRA NA SOMA: quem voltou diz há quanto tempo está ligado. Ligado desde antes da queda, a internet é que faltou.
 *  • O NOSSO LADO TAMBÉM CAI: logo depois que o Regem sobe, ninguém é dado como fora do ar, e a volta que ele não viu fica "não deu para saber".
 *  • Tudo em lote: uma leitura e uma gravação por volta, com qualquer número de lojas.
 */
@Injectable()
export class QuedasDaInternetRotina {
  private readonly log = new Logger('QuedasDaInternet');
  private rodando = false;
  private nosso: { subiuEm: number; ultimaVoltaEm: number | null; voltouEm: number | null } = { subiuEm: Date.now(), ultimaVoltaEm: null, voltouEm: null };
  /** Quando cada servidor deu o primeiro sinal depois da queda, enquanto se espera a batida completa dele. */
  private readonly vistos = new Map<string, number>();
  private limpouEm = '';

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem — é ela que recebe a batida dos servidores das lojas, e as tabelas da mig 659 são só dela.
  @Interval(60_000)
  async rodar(): Promise<void> {
    if (!lucroDoPratoLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.volta();
      if (v.novas || v.voltaram) this.log.log(`Quedas da internet: ${v.novas} nova(s), ${v.voltaram} com a volta.`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 659 ainda
      this.log.error(`A volta das quedas da internet falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta. `soDaEmpresa` e `subiuEm`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string, subiuEm = this.nosso.subiuEm): Promise<VoltaDasQuedas> {
    // A volta que apareceu enquanto o Regem não olhava: a hora dela é a da nossa volta, não a do servidor.
    const naoVi = this.nosso.ultimaVoltaEm === null || agora - this.nosso.ultimaVoltaEm > BURACO_DA_ROTINA_MS;
    const { espera, voltouEm } = nossoLadoParou({ ...this.nosso, subiuEm }, agora);
    this.nosso = { subiuEm, ultimaVoltaEm: agora, voltouEm };
    const da = (coluna: string) => (soDaEmpresa ? sql`and ${sql.raw(coluna)} = ${soDaEmpresa}::uuid` : sql``);

    const voltaram = await this.asQueVoltaram(agora, naoVi, da('q.tenant_id'));
    const novas = espera ? 0 : await this.asNovas(agora, da('l.tenant_id'));
    await this.limpar(agora);
    return { novas, voltaram };
  }

  private async asQueVoltaram(agora: number, naoVi: boolean, daEmpresa: ReturnType<typeof sql>): Promise<number> {
    const lidas = linhas(
      await this.db.execute(sql`
        select q.id::text as id, q.servidor_id::text as servidor, ${emMs(sql`q.caiu_em`)} as caiu, s.quem, ${emMs(sql`s.recebido_em`)} as sinal, s.ligado, s.ciclo
          from lucro_internet_queda q
          join lateral (
            select es.equipamento_id::text as quem, es.recebido_em, es.saude->>'uptimeS' as ligado, es.saude->>'fimDeCicloEm' as ciclo
              from edge_status es
              join equipamento e on e.id = es.equipamento_id and e.tenant_id = es.tenant_id and e.tipo = 'servidor_local' and e.integrador is null
             where es.tenant_id = q.tenant_id and coalesce(es.unidade_id, e.unidade_id) = q.unidade_id and es.recebido_em > q.caiu_em + interval '1 second'
             order by es.recebido_em desc, es.equipamento_id limit 1) s on true
         where q.voltou_em is null ${daEmpresa}`),
    );
    const prontas: { id: string; voltou: string; conclusao: ConclusaoDaQueda }[] = [];
    for (const l of lidas) {
      const v: VoltaLida = {
        id: l.id, caiuEm: Number(l.caiu), servidor: l.servidor ?? null, quemVoltou: l.quem, ultimoSinal: Number(l.sinal),
        cicloEm: Number.isFinite(Date.parse(l.ciclo ?? '')) ? Date.parse(l.ciclo) : null, ligadoHaS: /^\d{1,10}$/.test(l.ligado ?? '') ? Number(l.ligado) : null,
      };
      const voltouEm = this.vistos.get(v.id) ?? v.ultimoSinal;
      const conclusao = concluir(v, voltouEm, agora, naoVi && !this.vistos.has(v.id));
      if (conclusao) prontas.push({ id: v.id, voltou: new Date(voltouEm).toISOString(), conclusao });
      else this.vistos.set(v.id, voltouEm);
    }
    if (!prontas.length) return 0;
    const gravadas = linhas(
      await this.db.execute(sql`
        update lucro_internet_queda q set voltou_em = greatest(x.voltou, q.caiu_em), conclusao = x.conclusao
          from jsonb_to_recordset(${JSON.stringify(prontas)}::jsonb) as x(id uuid, voltou timestamptz, conclusao text)
         where q.id = x.id and q.voltou_em is null returning q.id`),
    );
    for (const p of prontas) this.vistos.delete(p.id);
    return gravadas.length;
  }

  private async asNovas(agora: number, daEmpresa: ReturnType<typeof sql>): Promise<number> {
    // Com dois servidores, a loja só está fora quando os dois estão: vale o que deu sinal por último. A que já tem uma queda aberta fica de fora.
    const lojas = linhas(
      await this.db.execute(sql`
        select distinct on (l.id) l.tenant_id::text as tenant, l.id::text as loja, e.id::text as servidor, ${emMs(sql`es.recebido_em`)} as sinal
          from edge_status es
          join equipamento e on e.id = es.equipamento_id and e.tenant_id = es.tenant_id and e.tipo = 'servidor_local' and e.ativo and e.integrador is null
          join unidade l on l.id = coalesce(es.unidade_id, e.unidade_id) and l.tenant_id = es.tenant_id and l.deleted_at is null
          join empresa t on t.id = l.tenant_id and t.deleted_at is null
          left join lucro_ajuste a on a.tenant_id = l.tenant_id
         where es.recebido_em is not null and coalesce(a.somar_quedas, true) ${daEmpresa}
           and not exists (select 1 from lucro_internet_queda q where q.unidade_id = l.id and q.voltou_em is null)
         order by l.id, es.recebido_em desc, e.id`),
    );
    const caidas = lojas
      .map((l) => ({ ...l, sinal: Number(l.sinal) }))
      .filter((l) => foraDoAr(l.sinal, agora, MINUTOS_PARA_SER_QUEDA) && agora - l.sinal <= SUMICO_DE_AGORA_MS)
      .map((l) => ({ id: uuidDeChave('queda-da-internet', l.servidor, String(l.sinal)), tenant: l.tenant, loja: l.loja, servidor: l.servidor, caiu: new Date(l.sinal).toISOString() }));
    if (!caidas.length) return 0;
    return linhas(
      await this.db.execute(sql`
        insert into lucro_internet_queda (id, tenant_id, unidade_id, servidor_id, caiu_em)
        select x.id, x.tenant, x.loja, x.servidor, x.caiu
          from jsonb_to_recordset(${JSON.stringify(caidas)}::jsonb) as x(id uuid, tenant uuid, loja uuid, servidor uuid, caiu timestamptz)
        on conflict do nothing returning id`),
    ).length;
  }

  private async limpar(agora: number): Promise<void> {
    const dia = dataNoFuso(new Date(agora));
    if (this.limpouEm === dia) return;
    await this.db.execute(sql`delete from lucro_internet_queda where caiu_em < ${new Date(agora - DIAS_GUARDADOS * 86_400_000).toISOString()}::timestamptz`);
    this.limpouEm = dia;
  }
}
