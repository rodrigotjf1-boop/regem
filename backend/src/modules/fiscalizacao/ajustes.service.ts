import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ModuloService } from '../modulo/modulo.service';
import { alinharAsDatas } from './alinhar';
import type { SalvarAjustesDto } from './dto/fiscalizacao.dto';
import { TEXTOS, conflito, exigirLigada, exigirPresidente, lojasVisiveis, nomeDoAutor } from './fiscalizacao.comum';
import { diaCurto } from './fiscalizacao.frases';
import { OsAjustes, lerAjustes } from './os-ajustes';
import { OsAvisos, comoEstaoOsAvisos } from './os-avisos';
import { VezDoCasoService } from './vez-do-caso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface AjustesNaTela extends OsAjustes {
  versao: number;
  quem: string | null;
  quando: string | null;
  /** Os dois avisos ao presidente, como estão no Mister: esta tela só mostra. */
  avisos: OsAvisos;
}

const CAMPOS = ['advogado', 'contadora', 'avisarAdvogado', 'gerentePapeis', 'lembrarFotos', 'gerenteVisitas'] as const;

/** Os ajustes, só do presidente e do C&O. */
@Injectable()
export class AjustesDaFiscalizacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly modulos: ModuloService,
  ) {}

  async ver(u: AuthUser, agora = new Date()): Promise<AjustesNaTela> {
    exigirLigada();
    exigirPresidente(u);
    const { em, ...a } = await lerAjustes(this.db, u.tenantId);
    const lojas = (await lojasVisiveis(this.db, u, null)).map((l) => l.id);
    return { ...a, quando: em ? diaCurto(dataNoFuso(em), dataNoFuso(agora)) : null, avisos: await comoEstaoOsAvisos(this.db, this.modulos, u.tenantId, lojas) };
  }

  /**
   * Só o que a pessoa mudou vem no corpo; o que não vem fica como está (V16), e quem salva por cima de outro recebe os de agora. Mudou os dias de quem
   * responde: as datas dos papéis abertos mudam na mesma gravação, aqui e em Vencimentos.
   */
  async salvar(u: AuthUser, d: SalvarAjustesDto, agora = new Date()): Promise<AjustesNaTela> {
    exigirLigada();
    exigirPresidente(u);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await tx.execute(sql`insert into fiscalizacao_ajuste (tenant_id) values (${u.tenantId}::uuid) on conflict (tenant_id) do nothing`);
        await tx.execute(sql`select 1 from fiscalizacao_ajuste where tenant_id = ${u.tenantId}::uuid for update`);
        const antes = await lerAjustes(tx, u.tenantId);
        const novo: OsAjustes = {
          advogado: d.advogado ?? antes.advogado, contadora: d.contadora ?? antes.contadora, avisarAdvogado: d.avisarAdvogado ?? antes.avisarAdvogado,
          gerentePapeis: d.gerentePapeis ?? antes.gerentePapeis, lembrarFotos: d.lembrarFotos ?? antes.lembrarFotos, gerenteVisitas: d.gerenteVisitas ?? antes.gerenteVisitas,
        };
        const mudou = CAMPOS.filter((k) => novo[k] !== antes[k]);
        // O toque repetido chega com tudo já como ele pediu: não há o que gravar, nem o que recusar.
        if (!mudou.length) return;
        if (antes.versao !== d.versao) throw conflito(TEXTOS.ajustesMudaram, 'MUDOU', { versao: antes.versao });
        await tx.execute(sql`
          update fiscalizacao_ajuste
             set dias_advogado = ${novo.advogado}, dias_contadora = ${novo.contadora}, avisar_advogado = ${novo.avisarAdvogado}, gerente_papeis = ${novo.gerentePapeis},
                 lembrar_fotos = ${novo.lembrarFotos}, gerente_visitas = ${novo.gerenteVisitas}, versao = versao + 1, quem_id = ${u.colaboradorId}::uuid,
                 quem_nome = ${nomeDoAutor(u)}, updated_at = clock_timestamp()
           where tenant_id = ${u.tenantId}::uuid`);
        await this.vez.trilha(tx, u, 'ajustes', { lojaId: null, id: null }, Object.fromEntries(mudou.map((k) => [k, { de: antes[k], para: novo[k] }])));
        if (novo.advogado !== antes.advogado || novo.contadora !== antes.contadora) await alinharAsDatas(tx, u.tenantId, agora);
      }),
    );
    return this.ver(u, agora);
  }
}
