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
import { gravarQuemRecebe, lerQuemRecebe, RECEBEM_DE_FABRICA, type QuemRecebe } from './quem-recebe-o-preparo';

type DaTela = AjusteDoPreparo & QuemRecebe;
const mudancas = <T extends object>(antes: T, depois: T) => (Object.keys(depois) as (keyof T)[]).filter((k) => antes[k] !== depois[k]);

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
    const { versao: _versao, ...ajuste } = await lerAjuste(this.db, u.tenantId);
    const valores: DaTela = { ...ajuste, ...(await lerQuemRecebe(this.db, u.tenantId)) };
    const congelados: { id: string; nome: string; insumos: { item: string; nome: string; unidade: string; pacote: number | null }[] }[] = [];
    for (const loja of lojas) {
      const [podem, ditos] = await Promise.all([this.contas.podemSerCongelados(u.tenantId, loja), lerDitos(this.db, u.tenantId, loja.id)]);
      congelados.push({ id: loja.id, nome: loja.nome, insumos: podem.map((i) => ({ item: i.id, nome: i.nome, unidade: i.unidade, pacote: ditos.get(i.id)?.pacote ?? null })) });
    }
    return { valores, deFabrica: { ...DE_FABRICA, ...RECEBEM_DE_FABRICA } satisfies DaTela, podeMudar: ehPresidente(u), congelados };
  }

  /** Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado. */
  async salvar(u: AuthUser, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const p = lerPelaPorta(AjustesDoPreparoDto, corpo);
    // A folga nula é um valor: "de cada item". Nos outros, nulo é campo que não veio.
    const pedidos = Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== undefined && (v !== null || k === 'folga'))) as Partial<DaTela>;
    if (!Object.keys(pedidos).length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const { gerenteRecebe, presidenteRecebe, ...daConta } = pedidos;
    const { antes, valem } = await naVezDoPreparo(this.db, u.tenantId, async (tx) => {
      const { versao: _versao, ...era } = await lerAjuste(tx, u.tenantId);
      const a: AjusteDoPreparo = { ...era, ...daConta };
      if (mudancas(era, a).length)
        await tx.execute(sql`
          insert into preparo_ajuste as x (tenant_id, pronta_as, chuva_e_datas, folga, freezer, versao, quem_id, quem_nome)
          values (${u.tenantId}::uuid, ${a.prontaAs}, ${a.chuvaEDatas}, ${a.folga}::smallint, ${a.freezer}, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
          on conflict (tenant_id) do update
             set pronta_as = excluded.pronta_as, chuva_e_datas = excluded.chuva_e_datas, folga = excluded.folga, freezer = excluded.freezer, versao = x.versao + 1,
                 quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()`);
      const recebem = await gravarQuemRecebe(tx, u, { gerenteRecebe, presidenteRecebe });
      return { antes: { ...era, ...recebem.antes } as DaTela, valem: { ...a, ...recebem.valem } as DaTela };
    });
    const mudou = mudancas(antes, valem);
    const so = (v: DaTela) => Object.fromEntries(mudou.map((k) => [k, v[k]]));
    if (mudou.length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_do_preparo', { de: so(antes), para: so(valem) }));
    return { valores: valem };
  }
}
