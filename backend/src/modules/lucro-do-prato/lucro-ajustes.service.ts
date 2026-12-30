import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { AjustesDoLucroDto } from './dto/lucro.dto';
import { exigirLigado, exigirPresidente, linhas, naAuditoria, naVezDaEmpresa, recusa, type Executor } from './lucro.comum';
import { REGIOES_DO_INDICE } from './regioes-do-indice';

export type Ajuste = Required<AjustesDoLucroDto>;

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` da mig 645. */
export const DE_FABRICA: Readonly<Ajuste> = { avisarPrejuizo: true, limiteCusto: 10, mostrarTipos: true, inflacao: 'cidade', gerenteVe: false };

/** O que vale agora para a empresa. A tela, a prévia, o reajuste e a rotina do custo leem por aqui. */
export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste> {
  const [l] = linhas(await ex.execute(sql`select avisar_prejuizo, limite_custo, mostrar_tipos, inflacao, gerente_ve from lucro_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...DE_FABRICA };
  return { avisarPrejuizo: l.avisar_prejuizo, limiteCusto: l.limite_custo, mostrarTipos: l.mostrar_tipos, inflacao: l.inflacao, gerenteVe: l.gerente_ve };
}

/** MISTER › AVISOS E RELATÓRIOS › "Lucro de cada prato" (só o presidente). */
@Injectable()
export class LucroAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser) {
    exigirLigado();
    exigirPresidente(u);
    return this.naTela(await lerAjuste(this.db, u.tenantId));
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const pedidos = Object.entries(lerPelaPorta(AjustesDoLucroDto, corpo)).filter(([, v]) => v !== undefined && v !== null) as [keyof Ajuste, never][];
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');

    const { valem, de, para } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjuste(tx, u.tenantId);
      const mudou = pedidos.filter(([chave, v]) => antes[chave] !== v);
      if (!mudou.length) return { valem: antes, de: {}, para: {} };
      const a: Ajuste = { ...antes, ...Object.fromEntries(mudou) };
      await tx.execute(sql`
        insert into lucro_ajuste as x (tenant_id, avisar_prejuizo, limite_custo, mostrar_tipos, inflacao, gerente_ve, versao, quem_id, quem_nome)
        values (${u.tenantId}::uuid, ${a.avisarPrejuizo}, ${a.limiteCusto}::smallint, ${a.mostrarTipos}, ${a.inflacao}, ${a.gerenteVe}, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
        on conflict (tenant_id) do update
           set avisar_prejuizo = excluded.avisar_prejuizo, limite_custo = excluded.limite_custo, mostrar_tipos = excluded.mostrar_tipos, inflacao = excluded.inflacao,
               gerente_ve = excluded.gerente_ve, versao = x.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()`);
      return { valem: a, de: Object.fromEntries(mudou.map(([chave]) => [chave, antes[chave]])), para: Object.fromEntries(mudou) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_do_lucro', { de, para }));
    return this.naTela(valem);
  }

  /** As regiões vão junto: a lista da tela é a mesma que a porta aceita. */
  private naTela(valores: Ajuste) {
    return { valores, deFabrica: { ...DE_FABRICA }, regioes: REGIOES_DO_INDICE.map(({ codigo, nome }) => ({ codigo, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) };
  }
}
