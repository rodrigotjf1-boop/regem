import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { diasAteOUltimoDia } from '../../common/bebida-pela-internet';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { AplicativosParaAvisarService } from '../lojas-nos-aplicativos/aplicativos-para-avisar.service';
import { DIAS_DA_BEBIDA, type AchadoParaAvisar, type BebidaParaAvisar, type ContestarDaLoja } from '../lojas-nos-aplicativos/avisos-dos-aplicativos';
import { comoEstavam, ehAvisoDosAplicativos, situacoesDaBebida, situacoesDoContestar, situacoesDosAchados, TIPOS_DOS_APLICATIVOS } from './mister-avisos-aplicativos';
import type { AvisoVisto } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas } from './mister-governo.comum';
import { Memoria } from './mister-prazos-avisos.service';

const MIN_MS = 60_000;
const DIA_MS = 86_400_000;
type VistoDaEmpresa = AvisoVisto & { tenantId: string };
type Empresa = { id: string; unica: boolean };
/** Um aviso já gravado, com o que ele diz. */
export type AvisoParaConferir = { tenantId: string; tipo: string; dados?: unknown };

/**
 * A FONTE DOS AVISOS DAS LOJAS NOS APLICATIVOS (fase AP5), lida a cada volta de `mister-avisos.service.ts`. O que há para avisar vem do módulo das telas, do que ele já
 * guardou: aqui não se chama aplicativo nenhum. As regras de cada aviso estão em `mister-avisos-aplicativos.ts`. Só das empresas com alguém ligado ao Mister. O que não
 * deu para ler agora fica como está (V37): não fecha e não lembra.
 */
@Injectable()
export class MisterAplicativosAvisosService {
  private readonly logger = new Logger('MisterAvisos');
  /** O que está errado agora vale por dois minutos, e nem isso depois de uma conferência nova. */
  private readonly achados = new Memoria<AchadoParaAvisar>({ relerEmMs: 2 * MIN_MS, porVolta: 20 });
  private readonly contestar = new Memoria<ContestarDaLoja & { lembrar: number }>({ relerEmMs: 10 * MIN_MS, porVolta: 20 });
  private readonly bebida = new Memoria<BebidaParaAvisar & { fuso: null }>({ relerEmMs: 60 * MIN_MS, porVolta: 20 });

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Com a conferência desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = this.leitura();
    if (!s) return [];
    try {
      return await this.dasEmpresas(s, await this.comAlguemLigado(soEmpresas), agora);
    } catch (e) {
      if (semTabela(e)) return [];
      this.logger.warn(`as lojas nos aplicativos: não li nesta volta, e os avisos abertos continuam como estão — ${semOsDados(e)}`);
      return (await this.jaAvisados(soEmpresas, agora)).flatMap((v) => comoEstavam(v.tenantId, [v]));
    }
  }

  /**
   * O que cada aviso diz ainda pede alguém AGORA? Entre a leitura e a mensagem, alguém pode ter arrumado pela tela. Um lugar para cada um, na mesma ordem; o aviso de
   * outra frente é sempre sim. O que não deu para conferir não sai como certo.
   */
  async aindaPedem(avisos: readonly AvisoParaConferir[]): Promise<boolean[]> {
    const r = avisos.map((a) => !ehAvisoDosAplicativos(a.tipo));
    const s = this.leitura();
    if (!s) return r;
    const dela = new Map<string, number[]>();
    avisos.forEach((a, i) => !r[i] && dela.set(a.tenantId, [...(dela.get(a.tenantId) ?? []), i]));
    for (const [tenantId, lugares] of dela) {
      try {
        const pedem = await s.aindaPedem(tenantId, lugares.map((i) => (avisos[i].dados ?? {}) as Record<string, unknown>));
        lugares.forEach((i, n) => (r[i] = pedem[n]));
      } catch (e) {
        if (!semTabela(e)) this.logger.warn(`as lojas nos aplicativos: não conferi se o aviso ainda vale, e ele não foi mostrado — ${semOsDados(e)}`);
      }
    }
    return r;
  }
  async aindaPede(a: AvisoParaConferir): Promise<boolean> {
    return (await this.aindaPedem([a]))[0];
  }

  private leitura(): AplicativosParaAvisarService | null {
    if (!lojasNosAplicativosLigado()) return null;
    try {
      return this.moduleRef?.get(AplicativosParaAvisarService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private async dasEmpresas(s: AplicativosParaAvisarService, empresas: Empresa[], agora: Date): Promise<Situacao[]> {
    if (!empresas.length) return [];
    const ids = empresas.map((e) => e.id);
    const vistos = new Map<string, VistoDaEmpresa[]>(ids.map((id) => [id, []]));
    for (const v of await this.jaAvisados(ids, agora)) vistos.get(v.tenantId)!.push(v);
    // A mudança se lê antes da conta: a que chegar no meio dela vale na volta seguinte.
    const abertos = await s.comAlgoAberto(ids);
    const mexidos = new Map([...ids.map((id) => [id, 0] as const), ...(await s.mudouNaContestacao(ids))]);
    // A empresa sem nada errado não gasta leitura; a data da bebida só se lê quando está perto.
    const perto = eEpocaDaBebida(agora);
    const semVersao = new Map<string, number>();
    await this.achados.reler([...abertos.keys()], agora, abertos, async (id) => ({ versao: abertos.get(id)!, avisos: await this.tentar('o que está diferente', () => s.achados(id, agora)) }));
    await this.contestar.reler(ids, agora, mexidos, async (id) => ({ versao: mexidos.get(id)!, avisos: await this.tentar('os cancelamentos', () => s.contestar(id, agora)) }));
    if (perto)
      await this.bebida.reler(ids, agora, semVersao, async (id) => ({
        versao: 0, avisos: await this.tentar('a data da bebida', async () => [await s.daBebida(id, agora)].flatMap((b) => (b ? [{ ...b, fuso: null }] : []))),
      }));

    return empresas.flatMap(({ id, unica }) => {
      const achados = abertos.has(id) ? this.achados.de(id, agora, abertos) : [];
      const lojas = this.contestar.de(id, agora, mexidos);
      const bebida = perto ? this.bebida.de(id, agora, semVersao) : [];
      const dela = vistos.get(id)!;
      const v = { tenantId: id, vistos: dela, agora, reabreDias: DIAS_PARA_REABRIR };
      const semLer = (de: unknown): boolean => (de === 'achado' ? !achados : de === 'bebida' ? !bebida : !lojas);
      return [
        ...situacoesDosAchados({ ...v, vistos: dela.filter((x) => x.dados.de === 'achado'), achados: achados ?? [], unica }),
        ...situacoesDoContestar({ ...v, lojas: lojas ?? [] }), ...situacoesDaBebida({ ...v, bebida: bebida?.[0] ?? null }), ...comoEstavam(id, dela.filter((x) => semLer(x.dados.de))),
      ];
    });
  }

  private async tentar<T>(oQue: string, ler: () => Promise<T[]>): Promise<T[] | null> {
    try {
      return await ler();
    } catch (e) {
      this.logger.warn(`${oQue} nos aplicativos: não li uma empresa nesta volta, e os avisos abertos dela continuam como estão — ${semOsDados(e)}`);
      return null;
    }
  }

  private async comAlguemLigado(so: readonly string[] | undefined): Promise<Empresa[]> {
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
         where tipo in (${sql.join(TIPOS_DOS_APLICATIVOS.map((t) => sql`${t}`), sql`, `)}) ${empresas?.length ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (situacao = 'aberto' or aberto_em > ${new Date(agora.getTime() - (DIAS_PARA_REABRIR + 1) * DIA_MS).toISOString()}::timestamptz)`),
    ) as VistoDaEmpresa[];
  }
}

/** Do primeiro aviso ao último dia, com um dia de cada lado por causa dos relógios das lojas. */
function eEpocaDaBebida(agora: Date): boolean {
  const faltam = diasAteOUltimoDia(agora, null);
  return faltam >= -1 && faltam <= Math.max(...DIAS_DA_BEBIDA) + 1;
}
