import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import {
  conflito, exigirLigada, exigirPresidente, linhas, listaPg, naAuditoria, naoAchei, naVezDaEmpresa, recusa, sqlInstante, UUID, type Executor,
} from './compras-prontas.comum';
import { AjustesDasComprasDto, EntregaDoFornecedorDto } from './dto/compras-prontas.dto';
import type { Regua } from './preco-do-insumo';

export type Ajuste = Required<AjustesDasComprasDto>;

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` da mig 623. */
export const DE_FABRICA: Readonly<Ajuste> = { deixarPronto: true, janelaSemanas: 4, contarEventos: true, avisarAcimaPontos: 5, altasSeguidas: 3 };

/** O que vale agora para a empresa. A conta, a lista dos preços e a rotina leem por aqui. */
export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste> {
  const [l] = linhas(await ex.execute(sql`
    select deixar_pronto, janela_semanas, contar_eventos, avisar_acima_pontos, altas_seguidas from compra_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...DE_FABRICA };
  return {
    deixarPronto: l.deixar_pronto, janelaSemanas: l.janela_semanas, contarEventos: l.contar_eventos, avisarAcimaPontos: l.avisar_acima_pontos,
    altasSeguidas: l.altas_seguidas,
  };
}
export const reguaDe = (a: Ajuste): Regua => ({ pontosAcima: a.avisarAcimaPontos, altasSeguidas: a.altasSeguidas });

/**
 * A conta de cada loja da empresa se refaz na próxima volta da rotina, ou na próxima vez que alguém abrir a lista. Vem ANTES da mudança,
 * na mesma transação: a conta que está sendo feita agora trava a mesma linha primeiro, e as duas pegam as travas na mesma ordem.
 */
export async function adiantarAConta(ex: Executor, tenantId: string, agora: Date): Promise<void> {
  await ex.execute(sql`
    insert into compra_rascunho_loja as r (unidade_id, tenant_id, proxima_em)
    select u.id, u.tenant_id, ${agora.toISOString()}::timestamptz from unidade u where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null
    on conflict (unidade_id) do update set proxima_em = least(r.proxima_em, excluded.proxima_em), falhas = 0`);
}

/** O que mexe na conta do pedido. Os dois do preço só mudam a leitura da aba Preços. */
const MEXEM_NA_CONTA: readonly (keyof Ajuste)[] = ['deixarPronto', 'janelaSemanas', 'contarEventos'];

/** CONFIGURAÇÕES › COMPRAS (só o presidente) e "Quando entrega" no cadastro do fornecedor (quem edita o cadastro). */
@Injectable()
export class ComprasAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser) {
    exigirLigada();
    exigirPresidente(u);
    return { valores: await lerAjuste(this.db, u.tenantId), deFabrica: { ...DE_FABRICA } };
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirLigada();
    exigirPresidente(u);
    const pedidos = Object.entries(lerPelaPorta(AjustesDasComprasDto, corpo)).filter(([, v]) => v !== undefined && v !== null) as [keyof Ajuste, never][];
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');

    const { valem, de, para } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjuste(tx, u.tenantId);
      const mudou = pedidos.filter(([chave, v]) => antes[chave] !== v);
      if (!mudou.length) return { valem: antes, de: {}, para: {} };
      const a: Ajuste = { ...antes, ...Object.fromEntries(mudou) };
      if (mudou.some(([chave]) => MEXEM_NA_CONTA.includes(chave))) await adiantarAConta(tx, u.tenantId, agora);
      await tx.execute(sql`
        insert into compra_ajuste as x
               (tenant_id, deixar_pronto, janela_semanas, contar_eventos, avisar_acima_pontos, altas_seguidas, versao, quem_id, quem_nome, updated_at)
        values (${u.tenantId}::uuid, ${a.deixarPronto}, ${a.janelaSemanas}::smallint, ${a.contarEventos}, ${a.avisarAcimaPontos}::smallint,
                ${a.altasSeguidas}::smallint, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${agora.toISOString()}::timestamptz)
        on conflict (tenant_id) do update
           set deixar_pronto = excluded.deixar_pronto, janela_semanas = excluded.janela_semanas, contar_eventos = excluded.contar_eventos,
               avisar_acima_pontos = excluded.avisar_acima_pontos, altas_seguidas = excluded.altas_seguidas, versao = x.versao + 1,
               quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = excluded.updated_at`);
      return { valem: a, de: Object.fromEntries(mudou.map(([chave]) => [chave, antes[chave]])), para: Object.fromEntries(mudou) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_de_compras', { de, para }));
    return { valores: valem, deFabrica: { ...DE_FABRICA } };
  }

  // ── "Quando entrega", no cadastro do fornecedor ──────────────────────────────

  async lerEntrega(u: AuthUser, fornecedorId: string) {
    exigirLigada();
    return this.entregaNaTela(this.db, u.tenantId, fornecedorId);
  }

  async salvarEntrega(u: AuthUser, fornecedorId: string, corpo: unknown, agora = new Date()) {
    exigirLigada();
    const d = lerPelaPorta(EntregaDoFornecedorDto, corpo);
    const novo = { dias: [...d.dias].sort((a, b) => a - b), entregaAs: d.entregaAs, pedeAte: d.pedeAte };
    // Hora sem dia não diz nada, e a tela mostraria "entrega às 08:00" de um fornecedor que nunca entra na conta.
    if (!novo.dias.length && (novo.entregaAs || novo.pedeAte)) throw recusa('Marque ao menos um dia da semana.', 'SEM_DIA_DE_ENTREGA');

    const antes = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const agoraVale = await this.entregaNaTela(tx, u.tenantId, fornecedorId);
      const igual = JSON.stringify([agoraVale.dias, agoraVale.entregaAs, agoraVale.pedeAte]) === JSON.stringify([novo.dias, novo.entregaAs, novo.pedeAte]);
      if (igual) return null;
      if (agoraVale.versao !== d.versao)
        throw conflito('Os dias de entrega mudaram enquanto você olhava. Confira os de agora e salve de novo.', 'ENTREGA_MUDOU', { entrega: agoraVale });
      await adiantarAConta(tx, u.tenantId, agora);
      await tx.execute(sql`
        insert into compra_fornecedor as x (fornecedor_id, tenant_id, dias, entrega_as, pede_ate, versao, quem_id, quem_nome, updated_at)
        values (${fornecedorId}::uuid, ${u.tenantId}::uuid, ${listaPg(novo.dias.map(String))}::smallint[], ${novo.entregaAs}::time, ${novo.pedeAte}::time, 1,
                ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${agora.toISOString()}::timestamptz)
        on conflict (fornecedor_id) do update
           set dias = excluded.dias, entrega_as = excluded.entrega_as, pede_ate = excluded.pede_ate, versao = x.versao + 1,
               quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = excluded.updated_at`);
      return agoraVale;
    });
    if (antes)
      await this.auditoria.registrar(
        naAuditoria(u, 'mudou_dias_de_entrega', { de: { dias: antes.dias, entregaAs: antes.entregaAs, pedeAte: antes.pedeAte }, para: novo }, 'fornecedor', fornecedorId),
      );
    return this.entregaNaTela(this.db, u.tenantId, fornecedorId);
  }

  private async entregaNaTela(ex: Executor, tenantId: string, fornecedorId: string) {
    const [l] = UUID.test(fornecedorId)
      ? linhas(await ex.execute(sql`
          select f.nome, coalesce(c.versao, 0) as versao, coalesce(c.dias, '{}'::smallint[]) as dias, to_char(c.entrega_as, 'HH24:MI') as entrega_as,
                 to_char(c.pede_ate, 'HH24:MI') as pede_ate, c.quem_nome, ${sqlInstante(sql`c.updated_at`)} as em
            from fornecedor f left join compra_fornecedor c on c.fornecedor_id = f.id and c.tenant_id = f.tenant_id
           where f.id = ${fornecedorId}::uuid and f.tenant_id = ${tenantId}::uuid and f.deleted_at is null`))
      : [];
    if (!l) throw naoAchei('Fornecedor não encontrado.', 'FORNECEDOR_NAO_ENCONTRADO');
    return {
      versao: Number(l.versao), dias: (l.dias as unknown[]).map(Number), entregaAs: (l.entrega_as ?? null) as string | null,
      pedeAte: (l.pede_ate ?? null) as string | null, quem: (l.quem_nome ?? null) as string | null, em: (l.em ?? null) as string | null,
    };
  }
}
