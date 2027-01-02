import { Inject, Injectable, Logger, Optional, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AreaQueAvisa, AvisosDaEmpresa } from '../../../common/pelo-mister';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { CameraParaAvisarService } from '../../camera-e-foto/camera-para-avisar.service';
import { EntregadorParaAvisarService } from '../../entregador-de-fora/entregador-para-avisar.service';
import { codigoDoErro } from '../../governo/governo.comum';
import { IaParaAvisarService } from '../../ia-do-dono/ia-para-avisar.service';
import { LixoParaAvisarService } from '../../lixo/lixo-para-avisar.service';
import { PreparoParaAvisarService } from '../../quanto-preparar/preparo-para-avisar.service';
import { ForaParaAvisarService } from '../de-fora/fora-para-avisar.service';
import { comoEsta } from '../mister-avisos-fiscal';
import type { Situacao } from '../mister-avisos.regras';
import { DIAS_PARA_REABRIR } from '../mister-canal-pausado';
import { avisosVistos, semTabela, type VistoDaEmpresa } from '../mister-fiscal-avisos.service';
import { linhas } from '../mister-governo.comum';
import { avisoDaPecaLigado, IDS_DAS_PECAS, pecaDoAviso, TIPOS_DAS_PECAS, type IdDaPeca, type TipoDasPecas } from './pecas';
import { situacoesDasPecas, temAvisoNovo } from './pecas-avisos';

// OS AVISOS DAS PEÇAS PARA A VOLTA (as regras em `pecas-avisos.ts`). Os fatos vêm do serviço "para avisar" de cada área, que não conhece o Mister.
//
//  • Só se pergunta pelas empresas em que alguém ligou o Mister e deixou algum aviso daquela área ligado. A área que avisa também quem só usa a tela
//    (`semWhatsapp`) diz quais são as dela.
//  • Uma área que não respondeu não derruba as outras, e os avisos dela ficam como estão: não fecham nem lembram (V37).

const AREAS: Record<IdDaPeca, Type<AreaQueAvisa>> = { preparo: PreparoParaAvisarService, camera: CameraParaAvisarService, ia: IaParaAvisarService, entregador: EntregadorParaAvisarService, lixo: LixoParaAvisarService, sugestoes: ForaParaAvisarService };
/** Uma leitura mais velha que isto não serve para uma mensagem nova. */
const FRESCA_POR_MS = 5 * 60_000;
type ComOAviso = (empresas: string[], tipo: TipoDasPecas) => Promise<ReadonlySet<string>>;
/** De cada aviso, as empresas que o deixam ligado. */
type Ligadas = ReadonlyMap<string, ReadonlySet<string>>;
interface DaVolta { so: string[] | undefined; comOAviso: ComOAviso; comAlguem: readonly string[]; vistos: readonly VistoDaEmpresa[]; agora: Date }

@Injectable()
export class MisterPecasAvisosService {
  private readonly logger = new Logger('MisterAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** `comOAviso`: destas empresas, as que deixam este aviso ligado em Avisos e relatórios. */
  async situacoes(comOAviso: ComOAviso, soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const daVez = TIPOS_DAS_PECAS.filter(avisoDaPecaLigado);
    if (!daVez.length) return []; // desligadas: o que estava aberto fecha calado
    let vistos: VistoDaEmpresa[] = [];
    try {
      vistos = await avisosVistos(this.db, daVez, soEmpresas);
      const daVolta: DaVolta = { so: soEmpresas, comOAviso, comAlguem: await this.comAlguemLigado(soEmpresas), vistos, agora };
      const fora: Situacao[] = [];
      for (const id of IDS_DAS_PECAS) {
        const tipos = daVez.filter((t) => pecaDoAviso(t) === id);
        if (tipos.length) fora.push(...(await this.daPeca(id, tipos, daVolta)));
      }
      return fora;
    } catch (e) {
      if (semTabela(e)) return []; // o banco ainda sem as tabelas do Mister
      this.logger.warn(`as peças: não li nesta volta (${codigoDoErro(e)})`);
      return vistos.filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
    }
  }

  private async daPeca(id: IdDaPeca, tipos: readonly TipoDasPecas[], v: DaVolta): Promise<Situacao[]> {
    const deles = v.vistos.filter((x) => (tipos as readonly string[]).includes(x.tipo));
    const comoEstao = (ligadas: Ligadas, t?: string): Situacao[] =>
      deles.filter((x) => x.aberto && (!t || x.tenantId === t) && ligadas.get(x.tipo)!.has(x.tenantId)).map((x) => comoEsta(x.tenantId, x));
    const queDeixam = async (empresas: string[]): Promise<Ligadas> => {
      const m = new Map<string, ReadonlySet<string>>();
      for (const t of tipos) m.set(t, await v.comOAviso(empresas, t));
      return m;
    };
    // Sem a leitura da área, valem as empresas dos avisos abertos.
    let ligadas = await queDeixam([...new Set([...v.comAlguem, ...deles.filter((x) => x.aberto).map((x) => x.tenantId)])]);
    try {
      const area = this.moduleRef!.get<AreaQueAvisa>(AREAS[id], { strict: false });
      const comAlguem = new Set(v.comAlguem);
      const querem = [...new Set([...ligadas.values()].flatMap((s) => [...s]))].filter((t) => comAlguem.has(t)).sort();
      if (!area.semWhatsapp && !querem.length) return [];
      const lido = await area.ler(area.semWhatsapp ? (v.so ?? null) : querem, v.agora);
      if (!lido) return [];
      if (area.semWhatsapp) ligadas = await queDeixam([...new Set([...lido.empresas.map((e) => e.tenantId), ...lido.naoLidas])]);
      const fora: Situacao[] = lido.naoLidas.flatMap((t) => comoEstao(ligadas, t));
      for (const e of lido.empresas) {
        const doTenant = new Set(tipos.filter((t) => ligadas.get(t)!.has(e.tenantId)) as string[]);
        const agoraMesmo = await this.comLeituraDeAgora(area, e, doTenant, deles, v.agora);
        fora.push(...(agoraMesmo ? situacoesDasPecas(agoraMesmo, doTenant, deles, v.agora, DIAS_PARA_REABRIR) : comoEstao(ligadas, e.tenantId)));
      }
      return fora;
    } catch (e) {
      if (semTabela(e)) return []; // a migration da área ainda não entrou neste banco
      this.logger.warn(`${id}: não li os avisos nesta volta (${codigoDoErro(e)})`);
      return comoEstao(ligadas);
    }
  }

  private async comLeituraDeAgora(area: AreaQueAvisa, e: AvisosDaEmpresa, tipos: ReadonlySet<string>, vistos: readonly VistoDaEmpresa[], agora: Date): Promise<AvisosDaEmpresa | null> {
    const fresca = Math.abs(agora.getTime() - e.lidaEm) < FRESCA_POR_MS;
    return fresca || !temAvisoNovo(situacoesDasPecas(e, tipos, vistos, agora, DIAS_PARA_REABRIR), vistos) ? e : area.reler(e.tenantId, agora);
  }

  private async comAlguemLigado(so: readonly string[] | undefined): Promise<string[]> {
    if (so && !so.length) return [];
    return linhas(
      await this.db.execute(sql`
        select distinct g.tenant_id::text as id from mister_vinculo g join empresa emp on emp.id = g.tenant_id and emp.deleted_at is null
         where g.ligado_em is not null and g.telefone is not null ${so ? sql`and g.tenant_id = any(${`{${so.join(',')}}`}::uuid[])` : sql``} order by 1`),
    ).map((l) => String(l.id));
  }
}
