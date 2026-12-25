import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ConciliacaoMisterService } from '../conciliacao/conciliacao-mister.service';
import { conciliacaoDisponivel } from '../conciliacao/conciliacao.regras';
import { comoEsta } from './mister-avisos-fiscal';
import { situacoesDaConciliacao, TIPOS_DA_CONCILIACAO } from './mister-avisos-recebiveis';
import type { Situacao } from './mister-avisos.regras';
import { avisosVistos, semTabela } from './mister-fiscal-avisos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A FONTE DOS AVISOS DA CONCILIAÇÃO (fase CN5), lida a cada volta de `mister-avisos.service.ts`. O retrato de cada empresa vem da
 * conciliação (`ConciliacaoMisterService`, que só calcula de novo quem mudou); as regras de cada aviso estão em
 * `mister-avisos-recebiveis.ts`. A empresa que não deu para ler agora fica com os avisos como estão (V37): não fecham e não lembram.
 */
@Injectable()
export class MisterRecebiveisAvisosService {
  private readonly logger = new Logger('MisterAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Achado na hora: o módulo da conciliação é só da nuvem e não entra no do Mister (ERR-321). */
  private servico(): ConciliacaoMisterService | null {
    if (!conciliacaoDisponivel()) return null;
    try {
      return this.moduleRef?.get(ConciliacaoMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** Com a conciliação desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = this.servico();
    if (!s) return [];
    const comoEstao = async (empresas: string[] | undefined) =>
      (await avisosVistos(this.db, TIPOS_DA_CONCILIACAO, empresas)).filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
    try {
      const { retratos, naoLidas } = await s.paraOMister(soEmpresas, agora);
      const vistos = await avisosVistos(this.db, TIPOS_DA_CONCILIACAO, retratos.map((r) => r.tenantId));
      const fora = await comoEstao(naoLidas);
      for (const r of retratos) {
        const daEmpresa = vistos.filter((v) => v.tenantId === r.tenantId);
        try {
          fora.push(...situacoesDaConciliacao(r, daEmpresa, agora));
        } catch (e: any) {
          this.logger.error(`os avisos da conciliação da empresa ${r.tenantId} não foram montados — ${e?.message ?? e}`, e?.stack);
          fora.push(...daEmpresa.filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v)));
        }
      }
      return fora;
    } catch (e: any) {
      if (semTabela(e)) return [];
      this.logger.warn(`a conciliação: não li nesta volta — ${e?.message ?? e}`);
      return comoEstao(soEmpresas);
    }
  }
}
