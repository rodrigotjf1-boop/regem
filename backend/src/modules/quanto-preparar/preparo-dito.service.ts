import { Inject, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { ContaDoPreparoService, lerNomes } from './conta-do-preparo.service';
import { DIAS_DA_PROVA } from './dias-parecidos';
import { DiaDaLojaDto, MudarItemDto, OQueTemDto } from './dto/preparo.dto';
import { anotarDia, lerDitos, type DiaParaAnotar } from './preparo.banco';
import {
  conflito, exigirGestao, exigirLigado, exigirLojas, exigirPresidente, hojeNaLoja, linhas, listaPg, naAuditoria, naoAchei, naVezDoPreparo, recusa, type HojeNaLoja, type Loja,
} from './preparo.comum';
import { lerItens, posicaoNoDia } from './preparo.leitura';

const milesimos = (q: number): number => Math.round(q * 1000) / 1000;

/** O QUE A PESSOA DIZ: quanto já tem pronto, até que horas cada item fica pronto e o que aconteceu num dia. A venda não muda nunca. */
@Injectable()
export class PreparoDitoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contas: ContaDoPreparoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** "O que já tem pronto", ou já descongelado. Vale para hoje; nulo esquece, e volta a valer o estoque. */
  async oQueTem(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    const p = lerPelaPorta(OQueTemDto, corpo);
    const loja = await this.loja(u, unidade, p.loja);
    const { conta, vivo } = await this.contas.deAgora(u.tenantId, loja, agora);
    const i = conta.itens.find((x) => x.id === p.item);
    if (!i && vivo.dito.get(p.item)?.pacote == null) throw naoAchei('Este item não está na lista de hoje desta loja.', 'ITEM_FORA_DA_LISTA');
    const quanto = p.quanto === null ? null : milesimos(p.quanto);
    const dia = quanto === null ? null : conta.hoje;
    await this.db.execute(sql`
      insert into preparo_item (unidade_id, item_id, tenant_id, tem_quanto, tem_saiu, tem_dia, tem_em, tem_por_id, tem_por_nome)
      values (${loja.id}::uuid, ${p.item}::uuid, ${u.tenantId}::uuid, ${quanto}::numeric, ${quanto === null ? null : milesimos(vivo.saiuHoje.get(p.item) ?? 0)}::numeric, ${dia}::date,
              ${quanto === null ? null : agora.toISOString()}::timestamptz, ${quanto === null ? null : (u.colaboradorId ?? null)}::uuid, ${quanto === null ? null : (u.nome ?? null)})
      on conflict (unidade_id, item_id) do update
         set tem_quanto = excluded.tem_quanto, tem_saiu = excluded.tem_saiu, tem_dia = excluded.tem_dia, tem_em = excluded.tem_em, tem_por_id = excluded.tem_por_id,
             tem_por_nome = excluded.tem_por_nome, updated_at = clock_timestamp()`);
    const nome = i?.nome ?? (await lerNomes(this.db, u.tenantId, [p.item])).get(p.item)?.nome ?? null;
    await this.auditoria.registrar(naAuditoria(u, 'disse_o_que_ja_tem_pronto', { nome, quanto }, loja.id, p.item));
    return { quanto };
  }

  /** A hora de ficar pronto é da gestão; a folga do item e o pacote do freezer, só do presidente. Só o que veio muda (V16). */
  async mudarItem(u: AuthUser, unidade: string | null, corpo: unknown) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(MudarItemDto, corpo);
    const [prontoAte, folga, pacote] = [p.prontoAte, p.folga, p.pacote === undefined || p.pacote === null ? p.pacote : milesimos(p.pacote)];
    if (prontoAte === undefined && folga === undefined && pacote === undefined) throw recusa('Diga o que muda neste item.', 'CORPO_INVALIDO');
    if (folga !== undefined || pacote !== undefined) exigirPresidente(u);
    const loja = await this.loja(u, unidade, p.loja);
    if ((prontoAte !== undefined || folga !== undefined) && !(await lerItens(this.db, u.tenantId, loja)).some((i) => i.id === p.item))
      throw naoAchei('Este item não é preparado nesta loja.', 'ITEM_FORA_DA_LISTA');
    if (pacote && !(await this.contas.podemSerCongelados(u.tenantId, loja)).some((i) => i.id === p.item))
      throw recusa('Este insumo não entra em nenhuma receita que a loja prepara.', 'NAO_ENTRA_NO_PREPARO');

    const { de, para } = await naVezDoPreparo(this.db, loja.id, async (tx) => {
      const antes = (await lerDitos(tx, u.tenantId, loja.id)).get(p.item);
      const valem = { prontoAte: antes?.prontoAte ?? null, folga: antes?.folga ?? null, pacote: antes?.pacote ?? null };
      const mudou = Object.fromEntries(Object.entries({ prontoAte, folga, pacote }).filter(([k, v]) => v !== undefined && v !== valem[k as keyof typeof valem]));
      if (!Object.keys(mudou).length) return { de: {}, para: {} };
      const fica = { ...valem, ...mudou };
      // O insumo que alguém apagou no meio não entra: a linha dele apontaria para nada.
      await tx.execute(sql`
        insert into preparo_item (unidade_id, item_id, tenant_id, pronto_ate, folga, pacote, quem_id, quem_nome)
        select ${loja.id}::uuid, i.id, i.tenant_id, ${fica.prontoAte}, ${fica.folga}::smallint, ${fica.pacote}::numeric, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}
          from item_estoque i where i.id = ${p.item}::uuid and i.tenant_id = ${u.tenantId}::uuid
        on conflict (unidade_id, item_id) do update
           set pronto_ate = excluded.pronto_ate, folga = excluded.folga, pacote = excluded.pacote, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()`);
      return { de: Object.fromEntries(Object.keys(mudou).map((k) => [k, valem[k as keyof typeof valem]])), para: mudou };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_o_preparo_de_um_item', { de, para }, loja.id, p.item));
    return { ok: true };
  }

  /** "O que houve?" de um dia que já passou, o que acabou antes de fechar, e a data que se manda contar. */
  async anotar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(DiaDaLojaDto, corpo);
    const loja = await this.loja(u, unidade, p.loja);
    const hoje = hojeNaLoja(loja, agora);
    if (!ehDia(p.dia)) throw recusa('dia: AAAA-MM-DD.', 'CORPO_INVALIDO');
    const d = p.tipo === 'contar' ? await this.contar(u, loja, p, hoje, agora) : await this.houve(u, loja, p, hoje);
    const id = await naVezDoPreparo(this.db, loja.id, (tx) => anotarDia(tx, u, d));
    await this.auditoria.registrar(naAuditoria(u, 'contou_o_que_houve_no_dia', { dia: d.dia, tipo: d.tipo, motivo: d.motivo, hora: d.hora }, loja.id, d.item));
    return { id };
  }

  private async houve(u: AuthUser, loja: Loja, p: DiaDaLojaDto, hoje: HojeNaLoja): Promise<DiaParaAnotar> {
    const base = { loja: loja.id, dia: p.dia, tipo: p.tipo, sabidoEm: hoje.dia };
    if (p.dia < somarDias(hoje.dia, -DIAS_DA_PROVA) || p.dia > hoje.dia) throw recusa(`Conte um dos últimos ${DIAS_DA_PROVA} dias.`, 'DIA_FORA_DO_PRAZO');
    if (p.tipo === 'fora') {
      if (!p.motivo || p.item || p.hora) throw recusa('Diga o motivo do dia, e só ele.', 'CORPO_INVALIDO');
      // O dia que ainda não terminou não saiu diferente do previsto: a venda dele não acabou.
      if (p.dia === hoje.dia) throw recusa('O dia de hoje ainda não terminou.', 'DIA_FORA_DO_PRAZO');
      return { ...base, item: null, motivo: p.motivo, hora: null };
    }
    if (!p.item || !p.hora || p.motivo) throw recusa('Diga o que acabou e a que horas.', 'CORPO_INVALIDO');
    if (p.dia === hoje.dia && posicaoNoDia(p.hora) > posicaoNoDia(hoje.hora)) throw recusa('Esta hora ainda não chegou.', 'HORA_NO_FUTURO');
    if (!(await lerItens(this.db, u.tenantId, loja)).some((i) => i.id === p.item)) throw naoAchei('Este item não é preparado nesta loja.', 'ITEM_FORA_DA_LISTA');
    return { ...base, item: p.item, motivo: 'Acabou', hora: p.hora };
  }

  /** A data que a loja viveu uma ou duas vezes, de hoje ou de amanhã: a pessoa manda contar, e a conta passa a usá-la. */
  private async contar(u: AuthUser, loja: Loja, p: DiaDaLojaDto, hoje: HojeNaLoja, agora: Date): Promise<DiaParaAnotar> {
    if (p.motivo || p.item || p.hora) throw recusa('Para contar uma data, mande só o dia.', 'CORPO_INVALIDO');
    const conta = await this.contas.daLoja(u.tenantId, loja, agora);
    const data = p.dia === hoje.dia ? conta.dataDeHoje : p.dia === somarDias(hoje.dia, 1) ? conta.dataDeAmanha : null;
    // A que já se mandou contar vale, e contar de novo não muda nada.
    if (!data || !(data.podeContar || conta.mandouContar.some((m) => m.dia === p.dia)))
      throw conflito('Esta data não tem o que contar: a loja nunca a viveu, ela já entra na conta, ou os ajustes deixam as datas de fora.', 'DATA_SEM_CONTA');
    return { loja: loja.id, dia: p.dia, tipo: 'contar', item: null, motivo: data.nome.slice(0, 120), hora: null, sabidoEm: hoje.dia };
  }

  /** "Desfazer": só o que uma pessoa contou. O que o estoque anotou se corrige contando a hora certa. */
  async desfazer(u: AuthUser, unidade: string | null, id: string) {
    exigirLigado();
    exigirGestao(u);
    if (!isUUID(id, 'loose')) throw naoAchei('Isto já foi desfeito.', 'NAO_ACHEI');
    const lojas = await exigirLojas(this.db, u, unidade);
    const [d] = linhas(
      await this.db.execute(sql`
        delete from preparo_dia where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and origem = 'pessoa'
        returning unidade_id::text as loja, item_id::text as item, to_char(dia, 'YYYY-MM-DD') as dia, tipo, motivo, hora`),
    );
    if (!d) throw naoAchei('Isto já foi desfeito.', 'NAO_ACHEI');
    await this.auditoria.registrar(naAuditoria(u, 'desfez_o_que_houve_no_dia', { dia: d.dia, tipo: d.tipo, motivo: d.motivo, hora: d.hora }, d.loja, d.item));
    return { ok: true };
  }

  private async loja(u: AuthUser, unidade: string | null, id: string): Promise<Loja> {
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === id);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    return loja;
  }
}
