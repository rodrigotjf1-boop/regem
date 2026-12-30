import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import type { AvisoDaGorjeta } from '../prazos-pessoas/gorjeta/aviso-da-gorjeta';
import { lerUltimasMudancas } from '../prazos-pessoas/gorjeta/gorjeta.leitura';
import { linhas } from '../prazos-pessoas/prazos-pessoas.comum';
import type { AvisoParaMandar } from '../prazos-pessoas/prazos-pessoas.service';
import { comoEsta } from './mister-avisos-fiscal';
import { situacoesDosPrazos, TIPOS_DOS_PRAZOS } from './mister-avisos-prazos';
import type { Situacao } from './mister-avisos.regras';
import { naHoraDeAvisar } from './mister-avisos-saude';
import { ondeASaudeAvisa } from './mister-avisos-saude.leitura';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { paraLerOsPrazos, type LeituraDosPrazos } from './mister-prazos.comum';

const MIN_MS = 60_000;
const DIA_MS = 86_400_000;
/** A leitura que falhou tenta de novo depois disto. */
const DEPOIS_DA_FALHA_MS = 5 * MIN_MS;

interface Lida<T> {
  em: number;
  /** Nulo: não deu para ler. */
  avisos: T[] | null;
  /** A última mudança que a leitura já levou em conta. */
  versao: number;
}

/**
 * O que cada empresa tinha a avisar na última leitura. A volta é a cada minuto e as datas mudam uma vez por dia: cada empresa é relida de
 * tempo em tempo, a mais antiga primeiro, e sempre às 9h da loja, porque o que se leu antes disso não serve para mandar.
 */
export class Memoria<T extends { fuso: string | null }> {
  private readonly lidas = new Map<string, Lida<T>>();

  constructor(private readonly o: { relerEmMs: number; porVolta: number }) {}

  /** `versoes`: das empresas em que se sabe a última mudança agora. Mudou, a leitura de antes não vale mais. */
  private vale(id: string, agora: Date, versoes: ReadonlyMap<string, number>): boolean {
    const m = this.lidas.get(id);
    if (!m) return false;
    const idade = agora.getTime() - m.em;
    if (!m.avisos) return idade < DEPOIS_DA_FALHA_MS;
    if (idade >= this.o.relerEmMs || (versoes.has(id) && versoes.get(id) !== m.versao)) return false;
    return !m.avisos.some((a) => naHoraDeAvisar(agora, a.fuso) && !naHoraDeAvisar(new Date(m.em), a.fuso));
  }

  async reler(empresas: readonly string[], agora: Date, versoes: ReadonlyMap<string, number>, ler: (id: string) => Promise<Omit<Lida<T>, 'em'>>): Promise<void> {
    const lidaEm = (id: string): number => this.lidas.get(id)?.em ?? 0;
    const daVez = empresas.filter((id) => !this.vale(id, agora, versoes)).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, this.o.porVolta);
    for (const id of daVez) this.lidas.set(id, { em: agora.getTime(), ...(await ler(id)) });
  }

  /** Nulo: não deu para ler, ou ainda não chegou a vez dela. O que está aberto fica como está. */
  de(id: string, agora: Date, versoes: ReadonlyMap<string, number>): T[] | null {
    return this.vale(id, agora, versoes) ? this.lidas.get(id)!.avisos : null;
  }
}

/**
 * A FONTE DOS AVISOS DOS PRAZOS DAS PESSOAS E DA GORJETA (fase D5), lida a cada volta de `mister-avisos.service.ts`. As linhas e os textos vêm
 * dos serviços das telas; as regras de cada aviso estão em `mister-avisos-prazos.ts`. Só das empresas com alguém ligado ao Mister. A que não
 * deu para ler agora fica com os avisos como estão (V37): não fecham e não lembram.
 */
@Injectable()
export class MisterPrazosAvisosService {
  private readonly logger = new Logger('MisterAvisos');
  private readonly dosPrazos = new Memoria<AvisoParaMandar>({ relerEmMs: 5 * MIN_MS, porVolta: 20 });
  /** A conta da gorjeta lê o ponto do mês inteiro de cada loja: de hora em hora, e logo que alguém mexe nela com o aviso aberto. */
  private readonly daGorjeta = new Memoria<AvisoDaGorjeta>({ relerEmMs: 60 * MIN_MS, porVolta: 5 });

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Com a frente desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = paraLerOsPrazos(this.moduleRef);
    if (!s) return [];
    try {
      return await this.dasEmpresas(s, await this.comAlguemLigado(soEmpresas), agora);
    } catch (e) {
      if (semTabela(e)) return [];
      this.logger.warn(`os prazos das pessoas: não li nesta volta, e os avisos abertos continuam como estão — ${semOsDados(e)}`);
      return (await this.jaAvisados(soEmpresas, agora)).filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
    }
  }

  private async dasEmpresas(s: LeituraDosPrazos, empresas: string[], agora: Date): Promise<Situacao[]> {
    if (!empresas.length) return [];
    const vistos = new Map<string, VistoDaEmpresa[]>(empresas.map((id) => [id, []]));
    for (const v of await this.jaAvisados(empresas, agora)) vistos.get(v.tenantId)!.push(v);
    const comAGorjeta = empresas.filter((id) => vistos.get(id)!.some((v) => v.aberto && v.tipo === 'gorjeta_do_mes'));
    const mudou = await lerUltimasMudancas(this.db, comAGorjeta);
    const versoes = new Map(comAGorjeta.map((id) => [id, mudou.get(id)?.getTime() ?? 0]));
    const semVersao = new Map<string, number>();

    await this.dosPrazos.reler(empresas, agora, semVersao, async (id) => ({
      avisos: await this.tentar('os prazos das pessoas', async () => s.prazos.paraAvisar(id, agora, { exameComASaude: (await ondeASaudeAvisa(this.db, [id])).has(id) })), versao: 0,
    }));
    await this.daGorjeta.reler(empresas, agora, versoes, async (id) => {
      // A mudança se lê antes da conta: a que chegar no meio dela vale na volta seguinte.
      const versao = versoes.get(id) ?? (await lerUltimasMudancas(this.db, [id])).get(id)?.getTime() ?? 0;
      return { avisos: await this.tentar('a gorjeta do mês', () => s.gorjeta.paraAvisar(id, agora)), versao };
    });

    return empresas.flatMap((id) => {
      const [prazos, gorjeta, dela] = [this.dosPrazos.de(id, agora, semVersao), this.daGorjeta.de(id, agora, versoes), vistos.get(id)!];
      const semLer = (v: VistoDaEmpresa): boolean => (v.tipo === 'gorjeta_do_mes' ? !gorjeta : !prazos);
      return [
        ...situacoesDosPrazos({ tenantId: id, prazos: prazos ?? [], gorjeta: gorjeta ?? [], vistos: dela, agora, reabreDias: DIAS_PARA_REABRIR }),
        ...dela.filter((v) => v.aberto && semLer(v)).map((v) => comoEsta(id, v)),
      ];
    });
  }

  private async tentar<T>(oQue: string, ler: () => Promise<T[]>): Promise<T[] | null> {
    try {
      return await ler();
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

  /** Os abertos, por mais antigos que sejam (um reajuste fica 60 dias aberto, e há prazo que fica mais), e os que abriram há pouco. */
  private async jaAvisados(empresas: readonly string[] | undefined, agora: Date): Promise<VistoDaEmpresa[]> {
    return linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
               coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
          from mister_aviso
         where tipo in (${sql.join(TIPOS_DOS_PRAZOS.map((t) => sql`${t}`), sql`, `)}) ${empresas?.length ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (situacao = 'aberto' or aberto_em > ${new Date(agora.getTime() - (DIAS_PARA_REABRIR + 1) * DIA_MS).toISOString()}::timestamptz)`),
    ) as VistoDaEmpresa[];
  }
}
