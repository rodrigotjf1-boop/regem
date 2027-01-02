import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { aparelhoVale } from '../../../auth/sessao-do-app-do-mister';
import { appDoMisterLigado } from '../../../common/app-do-mister';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { AppMisterEntradaService } from './app-mister-entrada.service';
import { desligarCelular } from './app-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface CelularNaTela {
  id: string;
  colaboradorId: string;
  nome: string;
  sistema: 'android' | 'ios';
  desde: string;
  usadoEm: string;
}

/** Os celulares com o aplicativo do Mister, para a tela do Regem. Nunca a chave nem o número. */
@Injectable()
export class AppMisterCelularesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly entrada: AppMisterEntradaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /** `ativo`: a empresa tem o aplicativo agora. Sem ele, a tela não mostra nada novo. */
  async daEmpresa(user: AuthUser): Promise<{ ativo: boolean; celulares: CelularNaTela[] }> {
    if (!appDoMisterLigado() || !(await this.entrada.empresaLiberada(user.tenantId))) return { ativo: false, celulares: [] };
    const r: any = await this.db.execute(sql`
      select a.id::text as id, a.colaborador_id::text as "colaboradorId", a.nome, a.sistema, a.criado_em as desde, a.usado_em as "usadoEm"
        from app_mister_aparelho a join mister_vinculo v on ${aparelhoVale()}
       where a.tenant_id = ${user.tenantId}::uuid ${user.categoria === 'presidente' ? sql`` : sql`and a.colaborador_id = ${user.colaboradorId}::uuid`}
       order by a.usado_em desc, a.id limit 200`);
    return { ativo: true, celulares: ((r.rows ?? r) as any[]).map((a) => ({ ...a, desde: new Date(a.desde).toISOString(), usadoEm: new Date(a.usadoEm).toISOString() })) };
  }

  async desligar(user: AuthUser, id: string): Promise<{ ok: true }> {
    const todos = user.categoria === 'presidente';
    const a = await desligarCelular(this.db, { tenantId: user.tenantId, id, colaboradorId: todos ? null : user.colaboradorId, por: todos ? 'presidente' : 'pessoa' });
    await this.auditoria?.registrar({
      tenantId: user.tenantId, atorId: user.colaboradorId, atorPerfil: user.categoria, tipo: 'config', acao: 'app_mister_desligou_celular', entidadeTipo: 'app_mister_aparelho', entidadeId: id,
      origem: 'web', detalhe: { celular: a.nome, de: a.colaboradorId },
    });
    return { ok: true };
  }
}
