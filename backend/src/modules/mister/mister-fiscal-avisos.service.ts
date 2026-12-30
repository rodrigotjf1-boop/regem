import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { FiscalConferenciaMisterService } from '../fiscal-conferencia/fiscal-conferencia-mister.service';
import { conferenciaFiscalDisponivel } from '../fiscal-conferencia/fiscal-conferencia.comum';
import { comoEsta, datasDaVez, situacoesDoFiscal, TIPOS_DO_FISCAL, type AvisoVisto, type DatasDoFiscal } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
export const semTabela = (e: any): boolean => ['42P01', '42703'].includes(e?.code ?? e?.cause?.code);

export type VistoDaEmpresa = AvisoVisto & { tenantId: string };

/** O aviso que a volta ainda precisa ver: o aberto, tenha a idade que tiver, e o resolvido dos últimos 120 dias. */
export const sqlAindaVisto = sql`(situacao = 'aberto' or aberto_em > now() - interval '120 days')`;

/** Os avisos e as marcas destes tipos que ainda contam. Sem as empresas, de todas. */
export async function avisosVistos(db: DrizzleDB, tipos: readonly string[], empresas: string[] | undefined): Promise<VistoDaEmpresa[]> {
  if (empresas && !empresas.length) return [];
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
             coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
        from mister_aviso
       where tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)}) and ${sqlAindaVisto}
         ${empresas ? sql`and tenant_id = any(${`{${empresas.join(',')}}`}::uuid[])` : sql``}`),
  ).map((v) => ({ ...v, unidadeId: v.unidadeId ?? null, detalhe: v.detalhe ?? null, dados: v.dados ?? {} }) as VistoDaEmpresa);
}

/**
 * A FONTE DOS AVISOS DO FISCAL (fase FR4), lida a cada volta de `mister-avisos.service.ts`. O retrato de cada empresa e as contas das datas
 * vêm da conferência (`FiscalConferenciaMisterService`, que guarda o que não mudou); as regras de cada aviso estão em
 * `mister-avisos-fiscal.ts`. A empresa que não deu para ler agora fica com os avisos como estão (V37): não fecham e não lembram.
 */
@Injectable()
export class MisterFiscalAvisosService {
  private readonly logger = new Logger('MisterAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Achado na hora: o módulo da conferência é só da nuvem e não entra no do Mister (ERR-321). */
  private servico(): FiscalConferenciaMisterService | null {
    if (!conferenciaFiscalDisponivel()) return null;
    try {
      return this.moduleRef?.get(FiscalConferenciaMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** Com a conferência desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = this.servico();
    if (!s) return [];
    try {
      const { retratos, naoLidas } = await s.paraOMister(soEmpresas, agora);
      const vistos = await avisosVistos(this.db, TIPOS_DO_FISCAL, [...retratos.map((r) => r.tenantId), ...naoLidas]);
      const daEmpresa = (tenantId: string) => vistos.filter((v) => v.tenantId === tenantId);
      const comoEstao = (tenantId: string) => daEmpresa(tenantId).filter((v) => v.aberto).map((v) => comoEsta(tenantId, v));
      const fora = naoLidas.flatMap(comoEstao);
      for (const r of retratos) {
        try {
          const datas: DatasDoFiscal = { marco: null, bebida: null, conta: null };
          for (const qual of datasDaVez(r.ajustes, agora)) Object.assign(datas, { [qual]: await s.paraAData(r.tenantId, qual, agora) });
          fora.push(...situacoesDoFiscal(r, datas, daEmpresa(r.tenantId), agora));
        } catch (e: any) {
          this.logger.error(`os avisos do fiscal da empresa ${r.tenantId} não foram montados — ${e?.message ?? e}`, e?.stack);
          fora.push(...comoEstao(r.tenantId));
        }
      }
      return fora;
    } catch (e: any) {
      if (semTabela(e)) return [];
      this.logger.warn(`o fiscal: não li nesta volta — ${e?.message ?? e}`);
      return (await avisosVistos(this.db, TIPOS_DO_FISCAL, soEmpresas)).filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
    }
  }
}
