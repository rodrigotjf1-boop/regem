import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { AjustesDoLucroDto } from './dto/lucro.dto';
import { exigirLigado, exigirPresidente, linhas, naAuditoria, naVezDaEmpresa, recusa, type Executor } from './lucro.comum';
import { REGIOES_DO_INDICE } from './regioes-do-indice';

export type Ajuste = Required<AjustesDoLucroDto>;

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` das migs 645 e 659. */
export const DE_FABRICA: Readonly<Ajuste> = {
  avisarPrejuizo: true, limiteCusto: 10, mostrarTipos: true, inflacao: 'cidade', gerenteVe: false,
  conferirVales: true, reclamarDesde: 2_000, avisarAntecipacao: true, consumoAcima: 20, aguaSemanal: false, somarQuedas: true,
};
/** A coluna de cada ajuste. A leitura e a gravação saem daqui: um ajuste novo entra nas duas (V6). */
const COLUNA: Readonly<Record<keyof Ajuste, string>> = {
  avisarPrejuizo: 'avisar_prejuizo', limiteCusto: 'limite_custo', mostrarTipos: 'mostrar_tipos', inflacao: 'inflacao', gerenteVe: 'gerente_ve',
  conferirVales: 'conferir_vales', reclamarDesde: 'reclamar_desde', avisarAntecipacao: 'avisar_antecipacao', consumoAcima: 'consumo_acima', aguaSemanal: 'agua_semanal', somarQuedas: 'somar_quedas',
};
const CAMPOS = Object.keys(COLUNA) as (keyof Ajuste)[];
/** `lucro_ajuste a`: os ajustes de cada empresa numa linha só, para quem lê várias. */
export const COLUNAS_DO_AJUSTE: SQL = sql.raw(CAMPOS.map((c) => `a.${COLUNA[c]}`).join(', '));
export const ajusteDaLinha = (l: any): Ajuste => (l && l.avisar_prejuizo !== null && l.avisar_prejuizo !== undefined ? (Object.fromEntries(CAMPOS.map((c) => [c, l[COLUNA[c]]])) as unknown as Ajuste) : { ...DE_FABRICA });

/** O que vale agora para a empresa. A tela, a prévia, o reajuste e a rotina do custo leem por aqui. */
export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste> {
  const [l] = linhas(await ex.execute(sql`select ${COLUNAS_DO_AJUSTE} from lucro_ajuste a where a.tenant_id = ${tenantId}::uuid`));
  return ajusteDaLinha(l);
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
      const colunas = sql.raw(CAMPOS.map((c) => COLUNA[c]).join(', '));
      const valores = sql.join(CAMPOS.map((c) => sql`${a[c]}`), sql`, `);
      await tx.execute(sql`
        insert into lucro_ajuste as x (tenant_id, ${colunas}, versao, quem_id, quem_nome)
        values (${u.tenantId}::uuid, ${valores}, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
        on conflict (tenant_id) do update
           set ${sql.raw(CAMPOS.map((c) => `${COLUNA[c]} = excluded.${COLUNA[c]}`).join(', '))}, versao = x.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome,
               updated_at = clock_timestamp()`);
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
