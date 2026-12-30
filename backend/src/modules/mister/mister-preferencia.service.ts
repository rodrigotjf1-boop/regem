import { AsyncLocalStorage } from 'node:async_hooks';
import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { ehArea } from './mister-areas';
import { Calado, EscopoDoCalado, lerQuieto, Quieto } from './mister-silencio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ORDENS E OS SINAIS DE CADA PESSOA (mig 595; as regras em `mister-silencio.ts`): o horário de ficar quieto, o "não me mande
// isso", o "agora não" e o que ela fez com o que o Mister mandou. Tudo é DA PESSOA: cada um vê e muda só o seu (D-AG-42), e quem
// age é sempre quem está logado ou o telefone ligado — nunca um id que veio no pedido.
//
//  • A leitura que falha vale como "sem ordem nenhuma": calar por engano é pior que falar.
//  • O sinal nunca segura nada: se não gravar, fica no log.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any): boolean => e?.code === '42P01' || e?.code === '42703' || e?.cause?.code === '42P01' || e?.cause?.code === '42703';

/** Por toque: quem tratou o botão já anotou o que a pessoa fez? */
const TOQUE = new AsyncLocalStorage<{ anotou: boolean }>();

export const SINAIS_GUARDA_DIAS = 180;
export type Sinal = 'ciente' | 'aceitou' | 'recusou' | 'adiou' | 'calou' | 'voltou_a_querer' | 'fez_falta' | 'tudo_bem' | 'tocou';
export interface Pessoa {
  tenantId: string;
  colaboradorId: string;
}
export interface CaladoNaTela {
  id: string;
  escopo: EscopoDoCalado;
  alvo: string;
  motivo: 'nao_mande' | 'agora_nao';
  ate: string | null;
  criadoEm: string;
}
export interface OrdensDaPessoa {
  quieto: Quieto | null;
  calados: (Calado & { id: string; motivo: 'nao_mande' | 'agora_nao'; criadoEm: string })[];
}

const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

@Injectable()
export class MisterPreferenciaService {
  private readonly logger = new Logger('MisterPreferencia');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** As ordens que valem agora. Nunca lança: sem ler, ninguém fica calado. */
  async ordens(p: Pessoa): Promise<OrdensDaPessoa> {
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select (select json_build_object('das', f.quieto_das, 'as', f.quieto_as) from mister_preferencia f
                   where f.tenant_id = ${p.tenantId}::uuid and f.colaborador_id = ${p.colaboradorId}::uuid) as quieto,
                 (select coalesce(json_agg(json_build_object('id', c.id, 'escopo', c.escopo, 'alvo', c.alvo, 'motivo', c.motivo,
                                                             'ate', ${iso('c.ate')}, 'criadoEm', ${iso('c.criado_em')}) order by c.criado_em), '[]'::json)
                    from mister_calado c
                   where c.tenant_id = ${p.tenantId}::uuid and c.colaborador_id = ${p.colaboradorId}::uuid
                     and c.desfeito_em is null and c.voltou_em is null and (c.ate is null or c.ate > clock_timestamp())) as calados`),
      );
      return { quieto: lerQuieto(l?.quieto?.das, l?.quieto?.as), calados: Array.isArray(l?.calados) ? l.calados : [] };
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`as ordens de uma pessoa da empresa ${p.tenantId} não foram lidas (nada foi calado) — ${e?.message ?? e}`);
      return { quieto: null, calados: [] };
    }
  }

  /** O horário de ficar quieto. `null` desliga. Só a própria pessoa muda o seu (o controlador passa quem está logado). */
  async salvarQuieto(p: Pessoa, dto: unknown): Promise<Quieto | null> {
    const d = (dto ?? {}) as { ligado?: unknown; das?: unknown; as?: unknown };
    if (typeof d.ligado !== 'boolean') throw new BadRequestException('Diga se o horário de ficar quieto fica ligado ou desligado.');
    const q = d.ligado ? lerQuieto(d.das, d.as) : null;
    if (d.ligado && !q) throw new BadRequestException('Informe a hora de começar e a de terminar, diferentes uma da outra.');
    // O fim do silêncio já tratado recomeça de agora: mudar o horário não manda de novo o que ficou de noites passadas.
    await this.db.execute(sql`
      insert into mister_preferencia (tenant_id, colaborador_id, quieto_das, quieto_as, fim_em)
      values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${q?.das ?? null}, ${q?.as ?? null}, clock_timestamp())
      on conflict (tenant_id, colaborador_id) do update
         set quieto_das = excluded.quieto_das, quieto_as = excluded.quieto_as,
             fim_em = coalesce(mister_preferencia.fim_em, excluded.fim_em), atualizado_em = clock_timestamp()`);
    return q;
  }

  /** "Não me mande isso" e "Agora não": uma ordem viva por alvo — dizer de novo renova a mesma. */
  async calar(p: Pessoa, c: { escopo: EscopoDoCalado; alvo: string; motivo: 'nao_mande' | 'agora_nao'; ate: Date | null }): Promise<string> {
    if (c.escopo === 'area' && !ehArea(c.alvo)) throw new BadRequestException('Área desconhecida.');
    const [l] = linhas(
      await this.db.execute(sql`
        insert into mister_calado (tenant_id, colaborador_id, escopo, alvo, motivo, ate)
        values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${c.escopo}, ${c.alvo}, ${c.motivo}, ${c.ate ? c.ate.toISOString() : null}::timestamptz)
        on conflict (tenant_id, colaborador_id, escopo, alvo) where desfeito_em is null and voltou_em is null do update
           set motivo = excluded.motivo, ate = excluded.ate, criado_em = clock_timestamp(), lembrado_em = null
        returning id::text as id`),
    );
    return String(l.id);
  }

  /** Volta a mandar. Só a ordem da própria pessoa. Devolve o que voltou, ou null se já não valia. */
  async voltarAQuerer(p: Pessoa, id: string): Promise<{ escopo: EscopoDoCalado; alvo: string } | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        update mister_calado set desfeito_em = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid
           and desfeito_em is null and voltou_em is null
        returning escopo, alvo`),
    );
    return l ?? null;
  }

  /** Trata um toque e diz se quem tratou já anotou o sinal dele: "Me lembre na quinta" é adiar, e não também aceitar. */
  async noToque<T>(tratar: () => Promise<T>): Promise<{ valor: T; anotou: boolean }> {
    const toque = { anotou: false };
    const valor = await TOQUE.run(toque, tratar);
    return { valor, anotou: toque.anotou };
  }

  /** Um sinal: o que a pessoa fez. Nunca lança e nunca leva texto. */
  async anotar(p: Pessoa, s: { sinal: Sinal; onde: 'tela' | 'whatsapp'; assunto: string; ref?: string | null }): Promise<void> {
    const toque = TOQUE.getStore();
    if (toque) toque.anotou = true;
    try {
      await this.db.execute(sql`
        insert into mister_sinal (tenant_id, colaborador_id, sinal, onde, assunto, ref)
        values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${s.sinal}, ${s.onde}, ${s.assunto.slice(0, 60)}, ${s.ref ?? null})`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`o sinal ${s.sinal}/${s.assunto} não foi anotado — ${e?.message ?? e}`);
    }
  }

  /** A limpeza do dia: os sinais e as ordens encerradas com mais de 180 dias. */
  @Cron('58 4 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      const sinais = linhas(await this.db.execute(sql`delete from mister_sinal where em < clock_timestamp() - make_interval(days => ${SINAIS_GUARDA_DIAS}::int) returning id`));
      const ordens = linhas(
        await this.db.execute(sql`
          delete from mister_calado
           where coalesce(desfeito_em, voltou_em, ate) < clock_timestamp() - make_interval(days => ${SINAIS_GUARDA_DIAS}::int) returning id`),
      );
      return sinais.length + ordens.length;
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza dos sinais falhou — ${e?.message ?? e}`);
      return 0;
    }
  }
}
