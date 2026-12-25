import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { AjustesDto } from './dto/fiscal-conferencia.dto';
import { empresaEContador, exigirDisponivel, exigirPresidente, linhas, naVezDaEmpresa, recusa, type Executor } from './fiscal-conferencia.comum';
import { anotar } from './fiscal-conferencia.gravacao';
import { faltaParaOMarco, MARCO } from './fiscal-conferencia.prontidao';
import { CADASTRO_DO_CONTADOR, diaBr } from './fiscal-conferencia.textos';

export type Ajustes = Required<AjustesDto>;

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` da mig 614. */
export const DE_FABRICA: Readonly<Ajustes> = {
  avisarTrava: true, avisarNaoCombina: true, lembrarContadorDias: 5, lembrarMarco: 'semana', contaDentroFora: true,
};

/** O que vale agora para a empresa. A rotina que avisa lê por aqui também. */
export async function lerAjustes(ex: Executor, tenantId: string): Promise<Ajustes> {
  const [l] = linhas(await ex.execute(sql`
    select avisar_trava, avisar_nao_combina, lembrar_contador_dias, lembrar_marco, conta_dentro_fora
      from fiscal_conferencia_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...DE_FABRICA };
  return {
    avisarTrava: l.avisar_trava, avisarNaoCombina: l.avisar_nao_combina, lembrarContadorDias: l.lembrar_contador_dias ?? null,
    lembrarMarco: l.lembrar_marco, contaDentroFora: l.conta_dentro_fora,
  };
}

/** OS AJUSTES (FR-7, FR-11): o que avisar, de quanto em quanto lembrar e se a conta é montada antes de cada janela. Só o presidente. */
@Injectable()
export class FiscalConferenciaAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    return this.naTela(u.tenantId, await lerAjustes(this.db, u.tenantId), agora);
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const pedidos = Object.entries(lerPelaPorta(AjustesDto, corpo)).filter(([, v]) => v !== undefined);
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');

    const valem = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjustes(tx, u.tenantId);
      const mudou = pedidos.filter(([chave, v]) => antes[chave as keyof Ajustes] !== v);
      if (!mudou.length) return antes;
      const a: Ajustes = { ...antes, ...Object.fromEntries(mudou) };
      await tx.execute(sql`
        insert into fiscal_conferencia_ajuste as x
               (tenant_id, avisar_trava, avisar_nao_combina, lembrar_contador_dias, lembrar_marco, conta_dentro_fora, quem_id, quem_nome)
        values (${u.tenantId}::uuid, ${a.avisarTrava}, ${a.avisarNaoCombina}, ${a.lembrarContadorDias}::int, ${a.lembrarMarco},
                ${a.contaDentroFora}, ${u.colaboradorId}::uuid, ${u.nome ?? null})
        on conflict (tenant_id) do update
           set avisar_trava = excluded.avisar_trava, avisar_nao_combina = excluded.avisar_nao_combina,
               lembrar_contador_dias = excluded.lembrar_contador_dias, lembrar_marco = excluded.lembrar_marco,
               conta_dentro_fora = excluded.conta_dentro_fora, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome,
               updated_at = clock_timestamp()`);
      const de = Object.fromEntries(mudou.map(([chave]) => [chave, antes[chave as keyof Ajustes]]));
      await anotar(this.auditoria, tx, u, 'ajustes', { de, para: Object.fromEntries(mudou) });
      return a;
    });
    return this.naTela(u.tenantId, valem, agora);
  }

  private async naTela(tenantId: string, valores: Ajustes, agora: Date) {
    const { contador } = await empresaEContador(this.db, tenantId);
    return {
      valores,
      /** O contador é o do cadastro da empresa, o mesmo do fechamento do ponto: aqui só se diz quem é e onde se muda. */
      contador: { nome: contador?.nome ?? null, onde: CADASTRO_DO_CONTADOR },
      marco: { texto: diaBr(MARCO), jaVale: faltaParaOMarco(dataNoFuso(agora)).jaVale },
    };
  }
}
