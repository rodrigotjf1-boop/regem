import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { PacoteParaAvisarService } from '../pacote-contador/pacote-para-avisar.service';
import type { AvisoDoPacote } from '../pacote-contador/pacote.avisos';
import { pacoteDisponivel } from '../pacote-contador/pacote.comum';
import { comoEstavam, situacoesDoPacote, TIPOS_DO_PACOTE, type VistoDoPacote } from './mister-avisos-pacote';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas } from './mister-governo.comum';
import { Memoria } from './mister-prazos-avisos.service';

const MIN_MS = 60_000;
const DIA_MS = 86_400_000;
type Lido = AvisoDoPacote & { fuso: null };
type VistoDaEmpresa = VistoDoPacote & { tenantId: string };

/**
 * A FONTE DOS AVISOS DO PACOTE DO CONTADOR (fase P5), lida a cada volta de `mister-avisos.service.ts`. O que há para avisar vem do módulo do pacote, pelas contas da
 * tela; as regras de cada aviso estão em `mister-avisos-pacote.ts`. Só das empresas com alguém ligado ao Mister. O que não deu para ler agora fica como está (V37): não
 * fecha e não lembra.
 */
@Injectable()
export class MisterPacoteAvisosService {
  private readonly logger = new Logger('MisterAvisos');
  /** Montar o mês lê o ponto, as notas e as vendas dele inteiro: de hora em hora, e logo que alguma coisa acontece no pacote. */
  private readonly antes = new Memoria<Lido>({ relerEmMs: 60 * MIN_MS, porVolta: 5 });
  private readonly depois = new Memoria<Lido>({ relerEmMs: 5 * MIN_MS, porVolta: 20 });

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Com o pacote desligado, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = this.leitura();
    if (!s) return [];
    try {
      return await this.dasEmpresas(s, await this.comAlguemLigado(soEmpresas), agora);
    } catch (e) {
      if (semTabela(e)) return [];
      this.logger.warn(`o pacote do contador: não li nesta volta, e os avisos abertos continuam como estão — ${semOsDados(e)}`);
      return (await this.jaAvisados(soEmpresas, agora)).flatMap((v) => comoEstavam(v.tenantId, [v]));
    }
  }

  private leitura(): PacoteParaAvisarService | null {
    if (!pacoteDisponivel()) return null;
    try {
      return this.moduleRef?.get(PacoteParaAvisarService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private async dasEmpresas(s: PacoteParaAvisarService, empresas: string[], agora: Date): Promise<Situacao[]> {
    if (!empresas.length) return [];
    const vistos = new Map<string, VistoDaEmpresa[]>(empresas.map((id) => [id, []]));
    for (const v of await this.jaAvisados(empresas, agora)) vistos.get(v.tenantId)!.push(v);
    // A mudança se lê antes da conta: a que chegar no meio dela vale na volta seguinte.
    const doPacote = await s.versoes(empresas);
    const versoes = new Map(empresas.map((id) => [id, doPacote.get(id) ?? 0]));
    const ler = (oQue: string, f: (id: string) => Promise<AvisoDoPacote[]>) => async (id: string) => ({ avisos: await this.tentar(oQue, () => f(id)), versao: versoes.get(id)! });
    await this.antes.reler(empresas, agora, versoes, ler('o mês que fechou', (id) => s.antesDoEnvio(id)));
    await this.depois.reler(empresas, agora, versoes, ler('o pacote já mandado', (id) => s.depoisDoEnvio(id)));

    return empresas.flatMap((id) => {
      const [antes, depois, dela] = [this.antes.de(id, agora, versoes), this.depois.de(id, agora, versoes), vistos.get(id)!];
      const semLer = (v: VistoDaEmpresa): boolean => (['montado', 'loja'].includes(v.dados?.de) ? !antes : !depois);
      return [
        ...situacoesDoPacote({ tenantId: id, avisos: [...(antes ?? []), ...(depois ?? [])], vistos: dela, agora, reabreDias: DIAS_PARA_REABRIR }), ...comoEstavam(id, dela.filter(semLer)),
      ];
    });
  }

  private async tentar(oQue: string, ler: () => Promise<AvisoDoPacote[]>): Promise<Lido[] | null> {
    try {
      return (await ler()).map((a) => ({ ...a, fuso: null }));
    } catch (e) {
      this.logger.warn(`${oQue}: não li uma empresa nesta volta, e os avisos abertos dela continuam como estão — ${semOsDados(e)}`);
      return null;
    }
  }

  private async comAlguemLigado(so: readonly string[] | undefined): Promise<string[]> {
    const lidas = await this.db.execute(sql`
      select distinct g.tenant_id::text as id from mister_vinculo g join empresa emp on emp.id = g.tenant_id and emp.deleted_at is null
       where g.ligado_em is not null and g.telefone is not null ${so?.length ? sql`and g.tenant_id = any(${listaPg(so)}::uuid[])` : sql``} order by 1`);
    return linhas(lidas).map((l) => String(l.id));
  }

  /** Os abertos, por mais antigos que sejam, e os que abriram há pouco. `entregue`: alguém recebeu a mensagem. */
  private async jaAvisados(empresas: readonly string[] | undefined, agora: Date): Promise<VistoDaEmpresa[]> {
    return linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
               coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm",
               exists (select 1 from jsonb_array_elements(entregas) x where (x ->> 'ok')::boolean) as entregue
          from mister_aviso
         where tipo in (${sql.join(TIPOS_DO_PACOTE.map((t) => sql`${t}`), sql`, `)}) ${empresas?.length ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (situacao = 'aberto' or aberto_em > ${new Date(agora.getTime() - (DIAS_PARA_REABRIR + 1) * DIA_MS).toISOString()}::timestamptz)`),
    ) as VistoDaEmpresa[];
  }
}
