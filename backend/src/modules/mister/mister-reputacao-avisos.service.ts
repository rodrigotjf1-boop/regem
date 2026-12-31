import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../common/avaliacoes-com-resposta';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { CasoParaAvisar } from '../avaliacoes-resposta/pelo-mister/avisos-da-reputacao';
import { ReputacaoParaAvisarService } from '../avaliacoes-resposta/pelo-mister/reputacao-para-avisar.service';
import { listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import type { AvisoVisto } from './mister-avisos-fiscal';
import { comoEstavam, ehAvisoDaReputacao, situacoesDaReputacao, TIPOS_DA_REPUTACAO } from './mister-avisos-reputacao';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas } from './mister-governo.comum';
import { Memoria } from './mister-prazos-avisos.service';

const MIN_MS = 60_000;
const DIA_MS = 86_400_000;
type VistoDaEmpresa = AvisoVisto & { tenantId: string };
/** Um aviso já gravado, com o que ele diz. */
export type AvisoParaConferir = { tenantId: string; tipo: string; dados?: unknown };

/**
 * A FONTE DOS AVISOS DAS AVALIAÇÕES E DE QUEM TEVE PROBLEMA (fase RC5), lida a cada volta de `mister-avisos.service.ts`. O que há para avisar vem do módulo das telas,
 * pelas mesmas contas. As regras de cada aviso estão em `mister-avisos-reputacao.ts`. Só das empresas com alguém ligado ao Mister. O que não deu para ler agora fica como
 * está (V37): não fecha e não lembra.
 */
@Injectable()
export class MisterReputacaoAvisosService {
  private readonly logger = new Logger('MisterAvisos');
  private readonly casos = new Memoria<CasoParaAvisar>({ relerEmMs: 2 * MIN_MS, porVolta: 20 });

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Com a peça desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = this.leitura();
    if (!s) return [];
    try {
      const empresas = await this.comAlguemLigado(soEmpresas);
      if (!empresas.length) return [];
      const ids = empresas.map((e) => e.id);
      const vistos = new Map<string, VistoDaEmpresa[]>(ids.map((id) => [id, []]));
      for (const v of await this.jaAvisados(ids, agora)) vistos.get(v.tenantId)!.push(v);
      const semVersao = new Map<string, number>();
      await this.casos.reler(ids, agora, semVersao, async (id) => ({ versao: 0, avisos: await this.tentar(() => s.paraAvisar(id, agora)) }));
      return empresas.flatMap(({ id, unica }) => {
        const casos = this.casos.de(id, agora, semVersao);
        return casos ? situacoesDaReputacao({ tenantId: id, vistos: vistos.get(id)!, agora, reabreDias: DIAS_PARA_REABRIR, casos, unica }) : comoEstavam(id, vistos.get(id)!);
      });
    } catch (e) {
      if (semTabela(e)) return [];
      this.logger.warn(`as avaliações e quem teve problema: não li nesta volta, e os avisos abertos continuam como estão — ${semOsDados(e)}`);
      return (await this.jaAvisados(soEmpresas, agora)).flatMap((v) => comoEstavam(v.tenantId, [v]));
    }
  }

  /**
   * O que cada aviso diz ainda pede alguém AGORA? Entre a leitura e a mensagem, alguém pode ter respondido pela tela. Um lugar para cada um, na mesma ordem; o aviso de
   * outra frente é sempre sim. O que não deu para conferir não sai como certo.
   */
  async aindaPedem(avisos: readonly AvisoParaConferir[]): Promise<boolean[]> {
    const r = avisos.map((a) => !ehAvisoDaReputacao(a.tipo));
    const s = this.leitura();
    if (!s) return r;
    const dela = new Map<string, number[]>();
    avisos.forEach((a, i) => !r[i] && dela.set(a.tenantId, [...(dela.get(a.tenantId) ?? []), i]));
    for (const [tenantId, lugares] of dela) {
      try {
        const pedem = await s.aindaPedem(tenantId, lugares.map((i) => (avisos[i].dados ?? {}) as { casos?: unknown }));
        lugares.forEach((i, n) => (r[i] = pedem[n]));
      } catch (e) {
        if (!semTabela(e)) this.logger.warn(`as avaliações e quem teve problema: não conferi se o aviso ainda vale, e ele não foi mostrado — ${semOsDados(e)}`);
      }
    }
    return r;
  }
  async aindaPede(a: AvisoParaConferir): Promise<boolean> {
    return (await this.aindaPedem([a]))[0];
  }

  private leitura(): ReputacaoParaAvisarService | null {
    if (!avaliacoesComResposta()) return null;
    try {
      return this.moduleRef?.get(ReputacaoParaAvisarService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private async tentar(ler: () => Promise<CasoParaAvisar[]>): Promise<CasoParaAvisar[] | null> {
    try {
      return await ler();
    } catch (e) {
      this.logger.warn(`as avaliações e quem teve problema: não li uma empresa nesta volta, e os avisos abertos dela continuam como estão — ${semOsDados(e)}`);
      return null;
    }
  }

  private async comAlguemLigado(so: readonly string[] | undefined): Promise<{ id: string; unica: boolean }[]> {
    const lidas = await this.db.execute(sql`
      select emp.id::text as id, (select count(*) from unidade u where u.tenant_id = emp.id and u.deleted_at is null) = 1 as unica
        from empresa emp
       where emp.deleted_at is null ${so?.length ? sql`and emp.id = any(${listaPg(so)}::uuid[])` : sql``}
         and exists (select 1 from mister_vinculo g where g.tenant_id = emp.id and g.ligado_em is not null and g.telefone is not null) order by 1`);
    return linhas(lidas).map((l) => ({ id: String(l.id), unica: l.unica === true }));
  }

  /** Os abertos, por mais antigos que sejam, e os que abriram há pouco. */
  private async jaAvisados(empresas: readonly string[] | undefined, agora: Date): Promise<VistoDaEmpresa[]> {
    return linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
               coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
          from mister_aviso
         where tipo in (${sql.join(TIPOS_DA_REPUTACAO.map((t) => sql`${t}`), sql`, `)}) ${empresas?.length ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (situacao = 'aberto' or aberto_em > ${new Date(agora.getTime() - (DIAS_PARA_REABRIR + 1) * DIA_MS).toISOString()}::timestamptz)`),
    ) as VistoDaEmpresa[];
  }
}
