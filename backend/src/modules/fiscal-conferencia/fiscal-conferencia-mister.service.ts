import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { DatasDoFiscal, QualData } from '../mister/mister-avisos-fiscal';
import { lerAjustes } from './fiscal-conferencia-ajustes.service';
import { FiscalConferenciaCorrecaoService } from './fiscal-conferencia-correcao.service';
import { FiscalConferenciaDentroForaService } from './fiscal-conferencia-dentro-fora.service';
import { FiscalConferenciaEnvioService } from './fiscal-conferencia-envio.service';
import { FiscalConferenciaPedidoService } from './fiscal-conferencia-pedido.service';
import { conferenciaFiscalDisponivel, emiteDeVerdade, empresaEContador, linhas, listaPg } from './fiscal-conferencia.comum';
import { lerConferencia } from './fiscal-conferencia.leitura';
import { diaDaConferencia, montarRetrato, type RetratoFiscal } from './fiscal-conferencia.retrato';
import { FiscalConferenciaService } from './fiscal-conferencia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quantas empresas são conferidas de novo a cada volta. As outras esperam a seguinte: a volta é de um minuto. */
const EMPRESAS_POR_VOLTA = 10;
/** Quanto vale a conta de uma data. As que leem a venda, mais; a que não deu para ler, pouco. */
const VALE_MIN: Record<QualData | 'falhou', number> = { marco: 60, bebida: 360, conta: 360, falhou: 10 };

type Guardado = { impressao: string; dia: string; retrato: RetratoFiscal };

/**
 * A PORTA DO MISTER para a conferência fiscal (fase FR4). Ele acha este serviço na hora, pelo `ModuleRef`: o módulo da conferência é só da
 * nuvem e nenhum outro o importa. O que a conversa lê e faz é o que a tela lê e faz, pelos mesmos serviços.
 */
@Injectable()
export class FiscalConferenciaMisterService {
  private readonly logger = new Logger('FiscalConferencia');
  /** Memória deste processo: some no reinício, e a volta seguinte confere de novo. */
  private readonly retratos = new Map<string, Guardado>();
  private readonly contas = new Map<string, { ate: number; lida: unknown }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    readonly telas: FiscalConferenciaService,
    readonly correcao: FiscalConferenciaCorrecaoService,
    readonly envio: FiscalConferenciaEnvioService,
    readonly conta: FiscalConferenciaDentroForaService,
    readonly pedido: FiscalConferenciaPedidoService,
  ) {}

  // ─── O retrato de cada empresa, para os avisos ─────────────────────────────────────────────────────────────────────────

  /**
   * O que a volta dos avisos precisa de cada empresa que emite nota de verdade e tem alguém ligado ao Mister. A cada minuto, uma consulta só
   * diz se algo mudou; a conferência inteira só é refeita na empresa que mudou, e uma vez por dia. `naoLidas`: não deu para conferir agora,
   * e os avisos dela ficam como estão (V37).
   */
  async paraOMister(soEmpresas: string[] | undefined, agora: Date): Promise<{ retratos: RetratoFiscal[]; naoLidas: string[] }> {
    if (!conferenciaFiscalDisponivel()) return { retratos: [], naoLidas: [] };
    const empresas = await this.impressoes(soEmpresas);
    if (!soEmpresas) for (const id of this.retratos.keys()) if (!empresas.some((e) => e.id === id)) this.retratos.delete(id);

    const dia = diaDaConferencia(agora);
    const emDia = (e: { id: string; impressao: string }): boolean => {
      const g = this.retratos.get(e.id);
      return g?.impressao === e.impressao && g.dia === dia;
    };
    // Quem nunca foi conferida, ou foi há mais tempo, primeiro: a empresa que muda toda hora não segura a fila das outras (V84).
    const ordem = [...this.retratos.keys()];
    const aConferir = empresas.filter((e) => !emDia(e)).sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id)).slice(0, EMPRESAS_POR_VOLTA);
    for (const e of aConferir) {
      try {
        const retrato = await this.conferir(e.id, agora);
        this.retratos.delete(e.id);
        this.retratos.set(e.id, { impressao: e.impressao, dia, retrato });
      } catch (erro: any) {
        this.logger.warn(`a conferência da empresa ${e.id} para os avisos falhou — ${erro?.message ?? erro}`);
      }
    }
    return {
      retratos: empresas.filter(emDia).map((e) => this.retratos.get(e.id)!.retrato),
      naoLidas: empresas.filter((e) => !emDia(e)).map((e) => e.id),
    };
  }

  /** O que muda a conferência de cada empresa, num resumo só: o cadastro, as respostas, a configuração, os ajustes e o contador. */
  private async impressoes(soEmpresas?: string[]): Promise<{ id: string; impressao: string }[]> {
    return linhas(await this.db.execute(sql`
      select e.id::text as id,
             md5(concat_ws('|', e.nome,
               coalesce((select max(p.updated_at)::text from produto p where p.tenant_id = e.id), '-'),
               coalesce((select max(v.ordem)::text from fiscal_conferencia_evento v where v.tenant_id = e.id), '-'),
               coalesce((select string_agg(concat_ws(':', fc.id, coalesce(fc.unidade_id::text, '-'), fc.uf, fc.crt, fc.ambiente, fc.ativo), ',' order by fc.id)
                           from fiscal_config fc where fc.tenant_id = e.id), '-'),
               coalesce((select a.updated_at::text from fiscal_conferencia_ajuste a where a.tenant_id = e.id), '-'),
               coalesce((select string_agg(concat_ws(':', c.id, c.nome, c.whatsapp), ',' order by c.created_at desc, c.id)
                           from contador c where c.tenant_id = e.id and c.ativo), '-'))) as impressao
        from empresa e
       where e.deleted_at is null and ${emiteDeVerdade(sql`e.id`)}
         and exists (select 1 from mister_vinculo g where g.tenant_id = e.id and g.ligado_em is not null and g.telefone is not null)
         ${soEmpresas ? sql`and e.id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
       order by e.id`)) as { id: string; impressao: string }[];
  }

  private async conferir(tenantId: string, agora: Date): Promise<RetratoFiscal> {
    const lida = await lerConferencia(this.db, tenantId, agora);
    const ajustes = await lerAjustes(this.db, tenantId);
    return montarRetrato(tenantId, lida, ajustes, (await empresaEContador(this.db, tenantId)).contador);
  }

  // ─── As contas das datas ───────────────────────────────────────────────────────────────────────────────────────────────

  /** O que falta para 01/03, a bebida em janeiro ou a conta por dentro × por fora, como a tela mostra ao presidente, em todas as lojas. */
  async paraAData<Q extends QualData>(tenantId: string, qual: Q, agora: Date): Promise<DatasDoFiscal[Q]> {
    const chave = `${tenantId}:${qual}:${dataNoFuso(agora)}`;
    const guardada = this.contas.get(chave);
    if (guardada && guardada.ate > agora.getTime()) return guardada.lida as DatasDoFiscal[Q];
    let lida: unknown;
    try {
      lida = await this.lerAData(tenantId, qual, agora);
    } catch (e: any) {
      this.logger.warn(`a conta "${qual}" da empresa ${tenantId} para os avisos falhou — ${e?.message ?? e}`);
      lida = 'falhou';
    }
    for (const [k, g] of this.contas) if (g.ate <= agora.getTime()) this.contas.delete(k);
    this.contas.set(chave, { ate: agora.getTime() + VALE_MIN[lida === 'falhou' ? 'falhou' : qual] * 60_000, lida });
    return lida as DatasDoFiscal[Q];
  }

  private lerAData(tenantId: string, qual: QualData, agora: Date): Promise<unknown> {
    const u = {
      tenantId, colaboradorId: '00000000-0000-0000-0000-000000000000', categoria: 'presidente', unidadeId: null, origem: 'mister',
    } as AuthUser;
    if (qual === 'marco') return this.telas.lojas(u, null, agora);
    return qual === 'bebida' ? this.telas.bebidas(u, null, agora) : this.conta.ler(u, null, agora);
  }
}
