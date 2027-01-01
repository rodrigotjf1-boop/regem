import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { naAuditoria, naVezDaEmpresa } from '../compras-prontas/compras-prontas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ehPresidente, exigirGestao, exigirLigado, exigirPresidente, recusa } from '../quanto-preparar/preparo.comum';
import { lerAjusteDoLixo, LIXO_DE_FABRICA, type AjusteDoLixo } from '../sobra-do-dia/lixo-ajuste';
import { AjustesDoLixoDto } from './dto/lixo.dto';

/** O GRUPO "O LIXO", em Tarefas › Pedidos de produção › Ajustes. São da empresa inteira, e só o presidente os muda; o gerente vê como estão. */
@Injectable()
export class LixoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser): Promise<{ valores: AjusteDoLixo; deFabrica: AjusteDoLixo; podeMudar: boolean }> {
    exigirLigado();
    exigirGestao(u);
    const { versao: _versao, ...valores } = await lerAjusteDoLixo(this.db, u.tenantId);
    return { valores, deFabrica: { ...LIXO_DE_FABRICA }, podeMudar: ehPresidente(u) };
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown): Promise<{ valores: AjusteDoLixo }> {
    exigirLigado();
    exigirPresidente(u);
    const p = lerPelaPorta(AjustesDoLixoDto, corpo);
    const pedidos = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null)) as Partial<AjusteDoLixo>;
    if (!Object.keys(pedidos).length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const { era, a, mudou } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const { versao: _versao, ...antes } = await lerAjusteDoLixo(tx, u.tenantId);
      const valem: AjusteDoLixo = { ...antes, ...pedidos };
      const diferentes = (Object.keys(valem) as (keyof AjusteDoLixo)[]).filter((k) => antes[k] !== valem[k]);
      if (diferentes.length)
        await tx.execute(sql`
          insert into lixo_ajuste as x (id, tenant_id, perguntar, dias_antes, doar, na_loja)
          values (${u.tenantId}::uuid, ${u.tenantId}::uuid, ${valem.perguntar}, ${valem.diasAntes}::int, ${valem.doar}, ${valem.naLoja})
          on conflict (id) do update
             set perguntar = excluded.perguntar, dias_antes = excluded.dias_antes, doar = excluded.doar, na_loja = excluded.na_loja, versao = x.versao + 1, updated_at = clock_timestamp()`);
      return { era: antes, a: valem, mudou: diferentes };
    });
    const so = (v: AjusteDoLixo) => Object.fromEntries(mudou.map((k) => [k, v[k]]));
    if (mudou.length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_do_lixo', { de: so(era), para: so(a) }));
    return { valores: a };
  }
}
