import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { exigirLigado, exigirPresidente, linhas, naAuditoria, naVezDaEmpresa, recusa, type Executor } from './comum';
import { AjustesDosAplicativosDto } from './dto/aplicativos.dto';
import type { Ajuste } from './perceber';

type NaTela = Required<AjustesDosAplicativosDto>;

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` da mig 646. */
export const DE_FABRICA: Readonly<NaTela> = { lojaFechada: true, semEstoque: true, voltou: true, limitePreco: 0, horario: true, fotoVende: 30 };

async function ler(ex: Executor, tenantId: string): Promise<NaTela> {
  const [l] = linhas(await ex.execute(sql`select loja_fechada, sem_estoque, voltou, limite_preco, horario, foto_vende from aplicativo_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...DE_FABRICA };
  return { lojaFechada: l.loja_fechada, semEstoque: l.sem_estoque, voltou: l.voltou, limitePreco: l.limite_preco, horario: l.horario, fotoVende: l.foto_vende ?? 0 };
}
/** O que vale agora para a empresa. A foto que não se confere (zero na tela) é nula na conta. */
export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste> {
  const a = await ler(ex, tenantId);
  return { ...a, fotoVende: a.fotoVende || null };
}

/** MISTER › AVISOS E RELATÓRIOS › "Aplicativos" (só o presidente). */
@Injectable()
export class AplicativosAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser) {
    exigirLigado();
    exigirPresidente(u);
    return { valores: await ler(this.db, u.tenantId), deFabrica: { ...DE_FABRICA } };
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const pedidos = Object.entries(lerPelaPorta(AjustesDosAplicativosDto, corpo)).filter(([, v]) => v !== undefined && v !== null) as [keyof NaTela, never][];
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');

    const { valores, de, para } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await ler(tx, u.tenantId);
      const mudou = pedidos.filter(([chave, v]) => antes[chave] !== v);
      if (!mudou.length) return { valores: antes, de: {}, para: {} };
      const a: NaTela = { ...antes, ...Object.fromEntries(mudou) };
      await tx.execute(sql`
        insert into aplicativo_ajuste as x (tenant_id, loja_fechada, sem_estoque, voltou, limite_preco, horario, foto_vende, versao, quem_id, quem_nome)
        values (${u.tenantId}::uuid, ${a.lojaFechada}, ${a.semEstoque}, ${a.voltou}, ${a.limitePreco}, ${a.horario}, ${a.fotoVende || null}::smallint, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
        on conflict (tenant_id) do update
           set loja_fechada = excluded.loja_fechada, sem_estoque = excluded.sem_estoque, voltou = excluded.voltou, limite_preco = excluded.limite_preco, horario = excluded.horario,
               foto_vende = excluded.foto_vende, versao = x.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()`);
      return { valores: a, de: Object.fromEntries(mudou.map(([chave]) => [chave, antes[chave]])), para: Object.fromEntries(mudou) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_dos_aplicativos', { de, para }));
    return { valores, deFabrica: { ...DE_FABRICA } };
  }
}
