import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { hojeISO, horaAgora } from '../../common/data';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { emailLigado } from '../../common/mailer';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { codigoDoErro, linhas } from '../governo/governo.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { AJUSTES_DE_FABRICA, lerAjustes } from './pacote-ajustes.service';
import { PacoteComparacaoService } from './pacote-comparacao.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { PacoteVoltaService } from './pacote-volta.service';
import { quantasFaltam } from './pacote.composicao';
import { apagarArquivosDosPapeis } from './pacote.arquivo-do-papel';
import { anotar, naVezDaEmpresa, O_REGEM, pacoteDisponivel } from './pacote.comum';
import { A_APAGAR, apagarOsVencidos, EM_DIA, gravarLeitura, gravarRetratos, lerMes, mesPara, resumirOPonto, soEstasPartes } from './pacote.guardado';
import { partesDoMes } from './pacote.partes';
import { aindaCompara, cobrancaDevida, diaDeCobrar, diasEntre, HORA_DE_MONTAR, jaNaoCompara, mesAMontar, mesFechado, somarDias, type Cobranca } from './pacote.prazos';
import { retratar } from './pacote.retrato';

// O DIA DO PACOTE: o que o Regem faz sozinho. O que já foi feito está no banco, e a volta seguinte não repete (V104).
//
//  • De manhã, o mês que fechou é lido, uma vez por dia. Antes do envio, o retrato dele é refeito; depois, o que mudou aparece com o antes e o depois, até o dia 20.
//  • O recibo que falta é cobrado no dia certo, por e-mail.
//  • O dado da equipe não fica além do prazo: o arquivo sai quando nenhum link vale mais, e do ponto fica só o total de cada pessoa. Isto continua com o pacote desligado:
//    o que já foi guardado tem prazo do mesmo jeito.
//  • A falha de uma empresa é só dela: as outras seguem, e ela volta mais tarde (V84).

/** O que uma volta fez. */
export type Volta = { apagados: number; papeis: number; voltasApagadas: number; resumidos: number; montados: number; comparados: number; cobrancas: number; recados: number; falhas: number };
type Dela = (coluna: 'a.tenant_id' | 'm.tenant_id' | 'e.id' | 'v.tenant_id') => SQL;

/** Um mês inteiro pesa: dois de cada vez, e quem está vendendo não espera. */
const EMPRESAS_AO_MESMO_TEMPO = 2;
/** A espera depois de cada leitura seguida que não deu certo. */
const ESPERAS_MIN = '{5,15,60,240}';
/** O link mais antigo que isto já passou do último dia de cobrar, com folga para uma rotina que ficou parada. */
const COBRA_ATE_DIAS = 14;
const RECADOS_POR_VOLTA = 100;

@Injectable()
export class PacoteDiaService {
  private readonly log = new Logger('PacoteDoContador');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly comparacao: PacoteComparacaoService,
    private readonly envio: PacoteEnvioService,
    private readonly recados: PacoteRecadosService,
    private readonly volta: PacoteVoltaService,
  ) {}

  /** `soDaEmpresa`: só nas specs (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<Volta> {
    const v: Volta = { apagados: 0, papeis: 0, voltasApagadas: 0, resumidos: 0, montados: 0, comparados: 0, cobrancas: 0, recados: 0, falhas: 0 };
    const dela: Dela = (coluna) => (soDaEmpresa ? sql`and ${sql.raw(coluna)} = ${soDaEmpresa}::uuid` : sql``);
    await this.passo(v, 'apagar os arquivos vencidos', () => this.apagar(v, dela));
    await this.passo(v, 'apagar os arquivos dos papéis', async () => { v.papeis = await apagarArquivosDosPapeis(this.db, dela('a.tenant_id')); });
    await this.passo(v, 'apagar o que o escritório mandou', () => this.apagarVoltas(v, dela));
    await this.passo(v, 'resumir o ponto', () => this.resumir(v, dela));
    if (!pacoteDisponivel()) return v;
    if (horaAgora() >= HORA_DE_MONTAR) {
      await this.passo(v, 'ler o mês', () => this.lerOMes(v, dela));
      await this.passo(v, 'cobrar o recibo', () => this.cobrar(v, dela));
    }
    await this.passo(v, 'levar os recados', async () => { v.recados = await this.recados.levarOsQueFicaram(RECADOS_POR_VOLTA, soDaEmpresa); });
    return v;
  }

  /** Um passo que falha não leva os outros junto. Sem as tabelas não há o que fazer: quem chamou é que sabe. */
  private async passo(v: Volta, oQue: string, fazer: () => Promise<void>): Promise<void> {
    try {
      await fazer();
    } catch (e) {
      if (semTabela(e)) throw e;
      this.falhou(v, oQue, e);
    }
  }
  private deCadaUma<T extends { tenantId: string }>(L: readonly T[], v: Volta, oQue: string, fazer: (x: T) => Promise<void>): Promise<void> {
    return porEmpresaComLimite([...L], EMPRESAS_AO_MESMO_TEMPO, (x) => fazer(x).catch((e) => this.falhou(v, `${oQue} da empresa ${x.tenantId}`, e)));
  }
  /** A recusa com frase já foi ao log de quem a deu. */
  private falhou(v: Volta, oQue: string, e: unknown): void {
    v.falhas++;
    if (!(e instanceof HttpException)) this.log.error(`Não deu para ${oQue}, no pacote do contador: ${codigoDoErro(e)}`);
  }

  // ─── O que tem prazo ──────────────────────────────────────────────────────────────────────────────

  private async apagar(v: Volta, dela: Dela): Promise<void> {
    const L = linhas(await this.db.execute(sql`
      select distinct a.tenant_id::text as "tenantId", a.mes_id::text as "mesId" from pacote_arquivo a where ${A_APAGAR} ${dela('a.tenant_id')}`));
    await this.deCadaUma(L as { tenantId: string; mesId: string }[], v, 'apagar os arquivos vencidos', async ({ tenantId, mesId }) => {
      const apagou = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
        const partes = await apagarOsVencidos(tx, tenantId, mesId);
        if (partes.length) await anotar(tx, tenantId, O_REGEM, { acao: 'arquivos_apagados', mesId, detalhe: { partes } });
        return partes.length > 0;
      });
      if (apagou) v.apagados++; // depois da espera: duas empresas andam juntas
    });
  }

  /** A guia que ninguém conferiu em trinta dias e o contracheque sem link no prazo. */
  private async apagarVoltas(v: Volta, dela: Dela): Promise<void> {
    const L = linhas(await this.db.execute(sql`
      select distinct v.tenant_id::text as "tenantId", v.mes_id::text as "mesId" from pacote_volta v where ${PacoteVoltaService.aApagar()} ${dela('v.tenant_id')}`));
    await this.deCadaUma(L as { tenantId: string; mesId: string }[], v, 'apagar o que o escritório mandou', async ({ tenantId, mesId }) => {
      const n = await this.volta.apagarVencidas(tenantId, mesId);
      v.voltasApagadas += n; // depois da espera: duas empresas andam juntas
    });
  }

  /**
   * Os meses que já não se comparam e que nenhum link com o ponto leva mais. O que mudou e ainda não foi ao escritório segura o resumo por um mês, para a correção sair dia por dia.
   * As linhas são cifradas, e o banco não vê se já são o resumo: quem diz é a trilha.
   */
  private async resumir(v: Volta, dela: Dela): Promise<void> {
    const ate = jaNaoCompara(hojeISO());
    const L = linhas(await this.db.execute(sql`
      select m.tenant_id::text as "tenantId", m.id::text as "mesId"
        from pacote_mes m join pacote_parte p on p.mes_id = m.id and p.tenant_id = m.tenant_id and p.parte = 'ponto' and p.linhas is not null
       where m.mes <= ${ate} and (m.mes < ${ate} or not exists (select 1 from pacote_mudanca x where x.mes_id = m.id and x.parte = 'ponto' and x.correcao_id is null))
         and not exists (select 1 from pacote_envio v where v.mes_id = m.id and 'ponto' = any(v.partes) and v.vence_em > clock_timestamp())
         and not exists (select 1 from pacote_evento o where o.mes_id = m.id and o.acao = 'ponto_resumido') ${dela('m.tenant_id')}`));
    await this.deCadaUma(L as { tenantId: string; mesId: string }[], v, 'resumir o ponto', async ({ tenantId, mesId }) => {
      const resumiu = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
        if (!(await resumirOPonto(tx, tenantId, mesId))) return false;
        await anotar(tx, tenantId, O_REGEM, { acao: 'ponto_resumido', mesId });
        return true;
      });
      if (resumiu) v.resumidos++;
    });
  }

  // ─── A leitura da manhã ─────────────────────────────────────────────────────────────────────────────

  /** O mês que fechou, em cada empresa que tem alguém para receber ou que já mandou. Quem diz se a leitura de hoje já foi feita é o banco. */
  private async lerOMes(v: Volta, dela: Dela): Promise<void> {
    const [hoje, hora] = [hojeISO(), horaAgora()];
    const mes = mesFechado(hoje);
    const L = linhas(await this.db.execute(sql`
      select e.id::text as "tenantId", m.mandado_em is not null as mandado, coalesce(a.dia_de_montar, ${AJUSTES_DE_FABRICA.diaDeMontar}::int) as "diaDeMontar"
        from empresa e
        left join pacote_mes m on m.tenant_id = e.id and m.mes = ${mes}
        left join pacote_ajuste a on a.tenant_id = e.id
       where e.deleted_at is null and (m.lido_dia is null or m.lido_dia < ${hoje}::date) and (m.proxima_em is null or m.proxima_em <= clock_timestamp())
         and (m.mandado_em is not null or exists (select 1 from pacote_pessoa p where p.tenant_id = e.id and p.removida_em is null)) ${dela('e.id')}
       order by e.id`)) as { tenantId: string; mandado: boolean; diaDeMontar: number }[];
    const deHoje = L.filter((x) => (x.mandado ? aindaCompara(mes, hoje) : mesAMontar({ dia: hoje, hora }, Number(x.diaDeMontar)) === mes));
    await this.deCadaUma(deHoje, v, 'ler o mês', async ({ tenantId }) => {
      try {
        const m = await lerMes(this.db, tenantId, mes);
        if (m?.mandadoEm) {
          if (await this.comparacao.gravar(tenantId, await this.comparacao.comparar(tenantId, m), hoje)) v.comparados++;
        } else if (await this.montar(tenantId, mes, hoje)) v.montados++;
      } catch (e) {
        await this.maisTarde(tenantId, mes);
        throw e;
      }
    });
  }

  /** O retrato do mês que ainda não foi, sem as linhas: não há com o que comparar. Falso: o mês foi mandado, ou os ajustes mudaram, enquanto ela lia. */
  private async montar(tenantId: string, mes: string, hoje: string): Promise<boolean> {
    const ajustes = await lerAjustes(this.db, tenantId);
    const { lido, compostas, soma } = await this.mes.aoVivo({ tenantId, mes, partes: partesDoMes(mes, ajustes) });
    const faltas = quantasFaltam(compostas);
    return naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const m = await mesPara(tx, tenantId, mes);
      if (m.mandadoEm || m.lidoDia === hoje || (await lerAjustes(tx, tenantId)).versao !== ajustes.versao) return false;
      await soEstasPartes(tx, tenantId, m.id, compostas.map((c) => c.id));
      await gravarRetratos(tx, tenantId, m.id, compostas.map((c) => retratar(c, lido, false)), lido.lidoEm);
      await gravarLeitura(tx, tenantId, m.id, { em: lido.lidoEm, dia: hoje, faltas, soma, empresa: null });
      if (!m.lidoEm) await anotar(tx, tenantId, O_REGEM, { acao: 'montado', mesId: m.id, detalhe: { faltas } });
      return true;
    });
  }

  private async maisTarde(tenantId: string, mes: string): Promise<void> {
    await this.db.execute(sql`
      insert into pacote_mes as m (tenant_id, mes, erros, proxima_em) values (${tenantId}::uuid, ${mes}, 1, clock_timestamp() + make_interval(mins => (${ESPERAS_MIN}::int[])[1]))
      on conflict (tenant_id, mes) do update
         set erros = m.erros + 1, proxima_em = clock_timestamp() + make_interval(mins => (${ESPERAS_MIN}::int[])[least(m.erros + 1, 4)]), atualizado_em = clock_timestamp()`);
  }

  // ─── A cobrança do recibo (PC-10) ────────────────────────────────────────────────────────────────────────

  /** Conta do último link de cada pessoa: quem recebeu outro, ou uma correção, tem os dias dela de novo. */
  private async cobrar(v: Volta, dela: Dela): Promise<void> {
    const hoje = hojeISO();
    if (!diaDeCobrar(hoje) || !emailLigado()) return;
    const dia = (coluna: string): SQL => sql`to_char(${noFuso(coluna)}, 'YYYY-MM-DD')`;
    const L = linhas(await this.db.execute(sql`
      select v.tenant_id::text as "tenantId", v.mes_id::text as "mesId", m.mes, v.pessoa_id::text as "pessoaId", v.id::text as "envioId", ${dia('v.criado_em')} as "mandadoEm",
             coalesce(a.cobranca, ${AJUSTES_DE_FABRICA.cobranca}) as cobranca,
             coalesce((select json_agg(${dia('r.criado_em')}) from pacote_recado r where r.tenant_id = v.tenant_id and r.envio_id = v.id and r.tipo = 'cobranca'), '[]') as feitas
        from pacote_envio v
        join pacote_mes m on m.id = v.mes_id and m.tenant_id = v.tenant_id
        join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id and p.removida_em is null and p.confirmado_em is not null
        join empresa e on e.id = v.tenant_id and e.deleted_at is null
        left join pacote_ajuste a on a.tenant_id = v.tenant_id
       where v.parado_em is null and ${noPeriodoDeDias(sql`v.criado_em`, somarDias(hoje, -COBRA_ATE_DIAS), hoje)} and not ${EM_DIA} ${dela('v.tenant_id')}
       order by v.criado_em, v.id`)) as { tenantId: string; mesId: string; mes: string; pessoaId: string; envioId: string; mandadoEm: string; cobranca: Cobranca; feitas: string[] }[];
    const deHoje = L.flatMap(({ mandadoEm, cobranca, feitas, ...c }) => {
      const dias = cobrancaDevida({ mandadoEm, hoje, cobranca, feitas: feitas.map((f) => diasEntre(mandadoEm, f)) });
      return dias === null ? [] : [{ ...c, dias }];
    });
    await this.deCadaUma(deHoje, v, 'cobrar o recibo', async ({ tenantId, ...c }) => { if (await this.envio.cobrarNoDia(tenantId, c)) v.cobrancas++; });
  }
}
