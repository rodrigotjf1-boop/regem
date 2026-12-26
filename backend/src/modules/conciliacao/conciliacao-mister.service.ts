import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, hojeISO, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ConciliacaoDecisoesService } from './conciliacao-decisoes.service';
import { ConciliacaoTaxasService } from './conciliacao-taxas.service';
import { noRetrato } from './conciliacao.comum';
import { calcularMes, lerAjustes, lerFontes, lerLojas, lerTrechos, linhasDe } from './conciliacao.fontes';
import { conciliacaoDisponivel, primeiroDiaDoMes, type Linha } from './conciliacao.regras';
import { mesesOlhados, montarRetrato, type RetratoDaConciliacao } from './conciliacao.retrato';
import { ConciliacaoService } from './conciliacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quantas empresas são calculadas de novo a cada volta. As outras esperam a seguinte: a volta é de um minuto. */
export const EMPRESAS_POR_VOLTA = 10;
/** A empresa cujo cálculo falhou espera isto antes de tentar outra vez, mesmo que algo nela mude no meio. */
export const ESPERA_DA_FALHA_MS = 10 * 60_000;
/** O extrato de até quantos dias atrás muda o que se avisa: os meses olhados e a folga dos créditos que chegam antes. */
const DIAS_DO_EXTRATO = 140;

type Guardado = { impressao: string; dia: string; retrato: RetratoDaConciliacao };

/**
 * A PORTA DO MISTER para a conciliação (fase CN5). Ele acha este serviço na hora, pelo `ModuleRef`: o módulo da conciliação é só da nuvem
 * e nenhum outro o importa. O que a conversa lê e grava é o que a tela lê e grava, pelos mesmos serviços: aqui não mora conta nenhuma.
 */
@Injectable()
export class ConciliacaoMisterService {
  private readonly logger = new Logger('Conciliacao');
  /** Memória deste processo: some no reinício, e a volta seguinte calcula de novo. */
  private readonly retratos = new Map<string, Guardado>();
  /** A fila: quando cada empresa foi tentada por último, da mais antiga à mais nova, e se deu certo. */
  private readonly tentativas = new Map<string, { em: number; falhou: boolean }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    readonly leitura: ConciliacaoService,
    readonly taxas: ConciliacaoTaxasService,
    readonly decisoes: ConciliacaoDecisoesService,
  ) {}

  /**
   * O que a volta dos avisos precisa de cada empresa que tem extrato ou repasse lido e alguém ligado ao Mister. A cada minuto, uma consulta
   * só diz se algo mudou; os meses só são calculados de novo na empresa que mudou, e uma vez por dia (a venda lançada depois entra ali).
   * `naoLidas`: não deu para calcular agora, e os avisos dela ficam como estão (V37).
   */
  async paraOMister(soEmpresas: string[] | undefined, agora: Date): Promise<{ retratos: RetratoDaConciliacao[]; naoLidas: string[] }> {
    if (!conciliacaoDisponivel()) return { retratos: [], naoLidas: [] };
    const hoje = dataNoFuso(agora);
    const empresas = await this.impressoes(soEmpresas, hoje);
    if (!soEmpresas) for (const memoria of [this.retratos, this.tentativas]) for (const id of memoria.keys()) if (!empresas.some((e) => e.id === id)) memoria.delete(id);

    const emDia = (e: { id: string; impressao: string }): boolean => {
      const g = this.retratos.get(e.id);
      return g?.impressao === e.impressao && g.dia === hoje;
    };
    const esperando = (id: string): boolean => {
      const t = this.tentativas.get(id);
      return !!t?.falhou && agora.getTime() - t.em < ESPERA_DA_FALHA_MS;
    };
    // Quem nunca foi tentada, ou foi há mais tempo, primeiro: nem a empresa que muda toda hora nem a que falha sempre segura as outras (V84).
    const ordem = [...this.tentativas.keys()];
    const aLer = empresas.filter((e) => !emDia(e) && !esperando(e.id)).sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id)).slice(0, EMPRESAS_POR_VOLTA);
    for (const e of aLer) {
      let falhou = false;
      try {
        this.retratos.set(e.id, { impressao: e.impressao, dia: hoje, retrato: await this.ler(e.id, hoje) });
      } catch (erro: any) {
        falhou = true;
        this.logger.warn(`a conciliação da empresa ${e.id} para os avisos falhou — ${erro?.message ?? erro}`);
      }
      this.tentativas.delete(e.id);
      this.tentativas.set(e.id, { em: agora.getTime(), falhou });
    }
    return {
      retratos: empresas.filter(emDia).map((e) => this.retratos.get(e.id)!.retrato),
      naoLidas: empresas.filter((e) => !emDia(e)).map((e) => e.id),
    };
  }

  /** Os avisos desta empresa saem? Só os de quem tem extrato ou repasse lido: sem isso, não há como prometer um. */
  async olha(tenantId: string): Promise<boolean> {
    return conciliacaoDisponivel() && (await this.impressoes([tenantId], hojeISO())).length > 0;
  }

  /** O que muda o retrato de cada empresa, num resumo só: o extrato, os repasses, o combinado, os ajustes e tudo o que a pessoa decidiu. */
  private async impressoes(soEmpresas: string[] | undefined, hoje: string): Promise<{ id: string; impressao: string }[]> {
    const temDado = sql`(exists (select 1 from banco_importacao x where x.tenant_id = e.id) or exists (select 1 from repasse_99_semana x where x.tenant_id = e.id)
      or exists (select 1 from conciliacao_informado x where x.tenant_id = e.id) or exists (select 1 from conciliacao_marca x where x.tenant_id = e.id))`;
    return linhasDe(
      await this.db.execute(sql`
        select e.id::text as id,
               md5(concat_ws('|', e.nome,
                 (select string_agg(concat_ws(':', u.id, u.nome, u.deleted_at is null), ',' order by u.id) from unidade u where u.tenant_id = e.id),
                 (select concat_ws(':', count(*), max(x.criado_em)) from banco_importacao x where x.tenant_id = e.id),
                 (select concat_ws(':', count(x.classificado_em), max(x.classificado_em)) from banco_lancamento x where x.tenant_id = e.id and x.data >= ${somarDias(hoje, -DIAS_DO_EXTRATO)}::date),
                 (select concat_ws(':', count(*), max(x.atualizado_em)) from repasse_99_semana x where x.tenant_id = e.id),
                 (select concat_ws(':', count(*), max(x.lido_em)) from conciliacao_informado x where x.tenant_id = e.id),
                 (select max(x.criado_em) from taxa_combinada x where x.tenant_id = e.id),
                 (select max(x.atualizado_em) from catalogo_taxas x where x.tenant_id = e.id),
                 (select max(x.atualizado_em) from conciliacao_mes x where x.tenant_id = e.id),
                 (select x.atualizado_em from conciliacao_config x where x.tenant_id = e.id))) as impressao
          from empresa e
         where e.deleted_at is null and ${temDado}
           and exists (select 1 from mister_vinculo g where g.tenant_id = e.id and g.ligado_em is not null and g.telefone is not null)
           ${soEmpresas ? sql`and e.id = any(${`{${soEmpresas.join(',')}}`}::uuid[])` : sql``}
         order by e.id`),
    ) as { id: string; impressao: string }[];
  }

  private ler(tenantId: string, hoje: string): Promise<RetratoDaConciliacao> {
    return noRetrato(this.db, async (ex) => {
      const meses = mesesOlhados(hoje);
      const fechados = linhasDe(
        await ex.execute(sql`select to_char(mes, 'YYYY-MM') as mes from conciliacao_mes where tenant_id = ${tenantId} and situacao = 'fechado' and mes >= ${primeiroDiaDoMes(meses[0])}::date`),
      ).map((m) => m.mes as string);
      const abertos: { mes: string; linhas: Linha[] }[] = [];
      for (const mes of meses.filter((m) => !fechados.includes(m))) abertos.push({ mes, linhas: (await calcularMes(ex, tenantId, mes, hoje)).linhas });
      const lojas = await lerLojas(ex, tenantId);
      const { contas } = await lerFontes(ex, tenantId, lojas);
      return montarRetrato({ tenantId, hoje, ajustes: await lerAjustes(ex, tenantId), lojas, trechos: await lerTrechos(ex, tenantId), contas, abertos });
    });
  }
}
