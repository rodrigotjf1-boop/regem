import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { lerOQueAcabou } from './acabou-cedo';
import { ContaDoPreparoService } from './conta-do-preparo.service';
import { anotarOQueAcabou, DE_FABRICA } from './preparo.banco';
import { hojeNaLoja, linhas, semOsDados, semTabela, type Loja } from './preparo.comum';
import { DIAS_DOS_PEDIDOS, posicaoNoDia } from './preparo.leitura';

/** Empresas ao mesmo tempo; as lojas de uma empresa vão uma depois da outra. */
const EMPRESAS_JUNTAS = 4;

export type VoltaDoPreparo = { lojas: number; previu: number; acabou: number };
type DaVolta = { tenantId: string; loja: Loja; prontaAs: string; previstoEm: string | null; contaDe: string | null; semPrevisao: boolean; podeTerAcabado: boolean };

// A VOLTA DE 10 EM 10 MINUTOS. Na hora em que a lista fica pronta, faz a conta de cada loja e guarda a previsão do dia, mesmo que ninguém abra a
// tela: sem ela não há o que comparar no fim da noite. E anota o que acabou antes de fechar. Não abre ordem nenhuma e não avisa ninguém.
@Injectable()
export class PreparoRotina {
  private readonly log = new Logger('QuantoPreparar');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contas: ContaDoPreparoService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 653; a chave única `quantoPrepararLigado` é sempre "não" no servidor da loja). O que
  // decide se há o que fazer é o que já está gravado do dia de cada loja (V104): o deploy no meio não pula nem repete.
  @Cron('40 */10 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!quantoPrepararLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.volta();
      if (v.previu || v.acabou) this.log.log(`quanto preparar: ${v.previu} previsão(ões) do dia guardada(s) e ${v.acabou} item(ns) que acabaram cedo, em ${v.lojas} loja(s).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 653 ainda
      this.log.error(`quanto preparar: a volta não terminou em todas as lojas (${semOsDados(e)}). A próxima começa de novo.`);
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa` é só do teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<VoltaDoPreparo> {
    const lojas = await this.lojas(agora, soDaEmpresa);
    const v: VoltaDoPreparo = { lojas: lojas.length, previu: 0, acabou: 0 };
    await porEmpresaComLimite(lojas, EMPRESAS_JUNTAS, async (l) => {
      try {
        const r = await this.umaLoja(l, agora);
        v.previu += r.previu;
        v.acabou += r.acabou;
      } catch (e) {
        // A loja com defeito não para a volta das outras; a próxima volta tenta de novo.
        this.log.error(`quanto preparar: a loja ${l.loja.id} ficou sem a conta nesta volta: ${semOsDados(e)}`);
      }
    });
    return v;
  }

  private async umaLoja(l: DaVolta, agora: Date): Promise<{ previu: number; acabou: number }> {
    const { tenantId, loja } = l;
    const { dia, hora } = hojeNaLoja(loja, agora);
    let previu = 0;
    // A loja fechada, ou sem nenhum item com conta, já foi olhada hoje: não há o que guardar.
    if (posicaoNoDia(hora) >= posicaoNoDia(l.prontaAs) && l.previstoEm !== dia && !(l.contaDe === dia && l.semPrevisao)) {
      previu = await this.contas.preverODia(tenantId, loja, agora);
      await this.db.execute(sql`delete from preparo_previsao where unidade_id = ${loja.id}::uuid and tenant_id = ${tenantId}::uuid and dia < ${somarDias(dia, -DIAS_DOS_PEDIDOS)}::date`);
    }
    if (!l.podeTerAcabado) return { previu, acabou: 0 };
    const { anotou } = await anotarOQueAcabou(this.db, tenantId, loja, dia, await lerOQueAcabou(this.db, tenantId, loja, dia));
    return { previu, acabou: anotou };
  }

  /** As lojas vivas com algum item preparado, e o que já se fez hoje em cada uma, numa leitura só. */
  private async lojas(agora: Date, soDaEmpresa?: string): Promise<DaVolta[]> {
    const haPouco = sql`${agora.toISOString()}::timestamptz - interval '1 day'`;
    const lidas = linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso,
               (select count(*) from unidade x where x.tenant_id = u.tenant_id and x.deleted_at is null) = 1 as sozinha,
               coalesce(a.pronta_as, ${DE_FABRICA.prontaAs}::text) as "prontaAs",
               to_char((select max(p.dia) from preparo_previsao p where p.unidade_id = u.id), 'YYYY-MM-DD') as "previstoEm", to_char(l.dia, 'YYYY-MM-DD') as "contaDe",
               coalesce(l.conta->'fechada' <> 'null'::jsonb or not jsonb_path_exists(l.conta, '$.itens[*].previsao.valor'), false) as "semPrevisao",
               (exists (select 1 from produto_pausa_estoque pe where pe.tenant_id = u.tenant_id and pe.unidade_id = u.id and pe.pausado and pe.deleted_at is null and pe.updated_at >= ${haPouco})
                or exists (select 1 from audit_log g where g.tenant_id = u.tenant_id and g.created_at >= ${haPouco} and g.acao = 'pausou_produto_no_canal')
                or exists (select 1 from preparo_dia d where d.unidade_id = u.id and d.dia >= (${agora.toISOString()}::timestamptz - interval '2 days')::date and d.tipo = 'acabou' and d.origem <> 'pessoa')
               ) as "podeTerAcabado"
          from unidade u
          join empresa e on e.id = u.tenant_id and e.deleted_at is null
          left join preparo_ajuste a on a.tenant_id = u.tenant_id
          left join preparo_loja l on l.unidade_id = u.id
         where u.deleted_at is null ${soDaEmpresa ? sql`and u.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and exists (select 1 from item_estoque i join ficha_tecnica f on f.id = i.ficha_id and f.tenant_id = i.tenant_id and f.deleted_at is null
                        where i.tenant_id = u.tenant_id and i.deleted_at is null and i.ficha_id is not null and (i.unidade_id is null or i.unidade_id = u.id))
         order by u.tenant_id, u.id`),
    );
    return lidas.map(({ tenantId, id, nome, fuso, sozinha, ...l }) => ({ tenantId, loja: { id, nome: String(nome ?? ''), fuso: fuso ?? null, sozinha: !!sozinha }, ...l }));
  }
}
