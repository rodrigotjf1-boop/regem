import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { comoEsta } from './mister-avisos-fiscal';
import { situacoesDoGoverno, TIPOS_DO_GOVERNO } from './mister-avisos-governo';
import type { Situacao } from './mister-avisos.regras';
import { avisosVistos, semTabela } from './mister-fiscal-avisos.service';
import { linhas, servicoDoGoverno } from './mister-governo.comum';

/**
 * A FONTE DOS AVISOS DAS CERTIDÕES, DAS CAIXAS E DO DIÁRIO (fase G3), lida a cada volta de `mister-avisos.service.ts`. O retrato de cada
 * empresa vem do governo (`GovernoMisterService`, que só relê quem mudou); as regras de cada aviso estão em `mister-avisos-governo.ts`. A
 * empresa que não deu para ler agora fica com os avisos como estão (V37): não fecham e não lembram.
 */
@Injectable()
export class MisterGovernoAvisosService {
  private readonly logger = new Logger('MisterAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Com a frente desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return [];
    const comoEstao = async (empresas: string[] | undefined) =>
      (await avisosVistos(this.db, TIPOS_DO_GOVERNO, empresas)).filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
    try {
      const { retratos, naoLidas } = await s.paraOMister(soEmpresas, agora);
      const vistos = await avisosVistos(this.db, TIPOS_DO_GOVERNO, retratos.map((r) => r.tenantId));
      const fora = await comoEstao(naoLidas);
      for (const r of retratos) {
        const daEmpresa = vistos.filter((v) => v.tenantId === r.tenantId);
        try {
          fora.push(...situacoesDoGoverno(r, daEmpresa, agora));
        } catch (e) {
          this.logger.error(`os avisos das certidões e das caixas da empresa ${r.tenantId} não foram montados — ${codigoDoErro(e)}`, pilhaSemOsDados(e));
          fora.push(...daEmpresa.filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v)));
        }
      }
      return fora;
    } catch (e) {
      if (semTabela(e)) return [];
      this.logger.warn(`as certidões e as caixas do governo: não li nesta volta — ${codigoDoErro(e)}`);
      return comoEstao(soEmpresas);
    }
  }

  /**
   * As empresas em que a caixa do Ministério do Trabalho já é lembrada por aqui: nelas, o lembrete semanal da mesma caixa (`det_semanal`)
   * cala. A que desligou os avisos das caixas continua com ele, e sem conseguir ler ninguém fica sem lembrete.
   */
  async lembramDoTrabalho(soEmpresas?: string[]): Promise<ReadonlySet<string>> {
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return new Set();
    try {
      const usam = await s.queUsam(soEmpresas);
      if (!usam.length) return new Set();
      const desligaram = new Set(
        linhas(
          await this.db.execute(sql`
            select tenant_id::text as "tenantId" from mister_aviso_regra
             where tipo = 'governo_caixa' and ligado = false and tenant_id in (${sql.join(usam.map((t) => sql`${t}::uuid`), sql`, `)})`),
        ).map((l) => l.tenantId as string),
      );
      return new Set(usam.filter((t) => !desligaram.has(t)));
    } catch (e) {
      if (!semTabela(e)) this.logger.warn(`não deu para ver quem já é lembrado da caixa do Trabalho — ${codigoDoErro(e)}`);
      return new Set();
    }
  }
}
