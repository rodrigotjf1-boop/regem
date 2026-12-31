import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ContaDoPreparoService } from './conta-do-preparo.service';
import { AjustesDoPreparoDto } from './dto/preparo.dto';
import type { AjusteDoPreparo } from './lista-do-preparo';
import { DE_FABRICA, lerAjuste, lerDitos } from './preparo.banco';
import { ehPresidente, exigirGestao, exigirLigado, exigirLojas, exigirPresidente, naAuditoria, naVezDoPreparo, recusa } from './preparo.comum';

/** PEDIDOS DE PRODUÇÃO › AJUSTES. São da empresa inteira, e só o presidente os muda; o gerente vê como estão. */
@Injectable()
export class PreparoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contas: ContaDoPreparoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Os valores e, em cada loja, os insumos que entram no preparo com o tamanho do pacote dos que se guardam congelados. */
  async ler(u: AuthUser, unidade: string | null) {
    exigirLigado();
    exigirGestao(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const { versao: _versao, ...valores } = await lerAjuste(this.db, u.tenantId);
    const congelados: { id: string; nome: string; insumos: { item: string; nome: string; unidade: string; pacote: number | null }[] }[] = [];
    for (const loja of lojas) {
      const [podem, ditos] = await Promise.all([this.contas.podemSerCongelados(u.tenantId, loja), lerDitos(this.db, u.tenantId, loja.id)]);
      congelados.push({ id: loja.id, nome: loja.nome, insumos: podem.map((i) => ({ item: i.id, nome: i.nome, unidade: i.unidade, pacote: ditos.get(i.id)?.pacote ?? null })) });
    }
    return { valores, deFabrica: { ...DE_FABRICA }, podeMudar: ehPresidente(u), congelados };
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const p = lerPelaPorta(AjustesDoPreparoDto, corpo);
    // A folga nula é um valor: "de cada item". Nos outros, nulo é campo que não veio.
    const pedidos = Object.entries(p).filter(([k, v]) => v !== undefined && (v !== null || k === 'folga')) as [keyof AjusteDoPreparo, never][];
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const { valem, de, para } = await naVezDoPreparo(this.db, u.tenantId, async (tx) => {
      const { versao: _versao, ...antes } = await lerAjuste(tx, u.tenantId);
      const mudou = pedidos.filter(([k, v]) => antes[k] !== v);
      if (!mudou.length) return { valem: antes, de: {}, para: {} };
      const a: AjusteDoPreparo = { ...antes, ...Object.fromEntries(mudou) };
      await tx.execute(sql`
        insert into preparo_ajuste as x (tenant_id, pronta_as, chuva_e_datas, folga, freezer, versao, quem_id, quem_nome)
        values (${u.tenantId}::uuid, ${a.prontaAs}, ${a.chuvaEDatas}, ${a.folga}::smallint, ${a.freezer}, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
        on conflict (tenant_id) do update
           set pronta_as = excluded.pronta_as, chuva_e_datas = excluded.chuva_e_datas, folga = excluded.folga, freezer = excluded.freezer, versao = x.versao + 1,
               quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()`);
      return { valem: a, de: Object.fromEntries(mudou.map(([k]) => [k, antes[k]])), para: Object.fromEntries(mudou) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_do_preparo', { de, para }));
    return { valores: valem };
  }
}
