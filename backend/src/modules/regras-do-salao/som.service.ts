import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import type { SomDto } from './dto/salao.dto';
import {
  aLojaDaGravacao, anotar, emMicros, exigirDisponivel, exigirQueGrave, instanteDoApp, linhas, listaPg, naoAchei, naVezDoSalao, pedidoUsado, quemFaz, recusar, type Executor, type LojaVista,
} from './salao.comum';

/** Quantas vezes o vizinho reclamou neste tempo é o que decide se o combinado da casa funciona. */
export const DIAS_DO_SOM = 30;

export interface SomNaTela {
  id: string;
  lojaId: string;
  loja: string;
  /** O dia do turno e a hora, no relógio da loja. */
  dia: string;
  hora: string;
  porNome: string | null;
  baixouAs: string | null;
  /** 1: a primeira em 30 dias. */
  vez: number;
}

/** A hora dita, no turno de agora: à 01:00, "22:20" é de ontem à noite, e antes das 05:00 a hora é da madrugada que fecha o turno. */
export function horaNesteTurno(loja: Pick<LojaNoSalao, 'relogio' | 'noite'>, hora: string): number {
  const noDia = loja.relogio.instante(loja.noite, hora);
  return loja.relogio.turno(noDia) === loja.noite ? noDia : loja.relogio.instante(somarDias(loja.noite, 1), hora);
}

/** As reclamações dos últimos 30 dias, da mais nova à mais velha. */
export async function lerSons(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[]): Promise<SomNaTela[]> {
  if (!lojas.length) return [];
  const desde = lojas.map((l) => l.relogio.instante(somarDias(l.hoje, -DIAS_DO_SOM), '00:00')).sort((a, b) => a - b)[0];
  const lidos = linhas(
    await ex.execute(sql`
      select id::text as id, unidade_id::text as loja, ${emMicros(sql`reclamou_em`)} as em, por_nome as por, ${emMicros(sql`baixou_em`)} as baixou from salao_som
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and desfeito_em is null and reclamou_em >= ${instanteDoApp(desde)}::timestamptz
       order by reclamou_em, id`),
  );
  const daLoja = new Map(lojas.map((l) => [l.id, l]));
  const vezes = new Map<string, number>();
  return lidos
    .map((s): SomNaTela => {
      const l = daLoja.get(String(s.loja))!;
      const vez = (vezes.get(l.id) ?? 0) + 1;
      vezes.set(l.id, vez);
      const em = Date.parse(String(s.em));
      return { id: String(s.id), lojaId: l.id, loja: l.nome, dia: l.relogio.turno(em), hora: l.relogio.hora(em), porNome: s.por ?? null, baixouAs: s.baixou ? l.relogio.hora(Date.parse(String(s.baixou))) : null, vez };
    })
    .reverse();
}

/** O VIZINHO RECLAMOU DO SOM (fase ST5; mig 663): a hora de cada reclamação e a hora em que a loja baixou. Nada sobre quem reclamou. */
@Injectable()
export class SomService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Sem a hora, é agora. Com ela, é a deste turno: à 01:00, "22:20" é de ontem à noite. */
  async reclamou(u: AuthUser, unidade: string | null, d: SomDto): Promise<SomNaTela[]> {
    const id = d.id.toLowerCase();
    return this.gravar(u, unidade, d.lojaId, async (tx, loja) => {
      const [ja] = linhas(await tx.execute(sql`select tenant_id::text as t, unidade_id::text as loja from salao_som where id = ${id}::uuid`));
      if (ja) {
        if (ja.t !== u.tenantId || ja.loja !== loja.id) throw pedidoUsado();
        return;
      }
      const agora = this.base.agora();
      const quando = d.hora ? horaNesteTurno(loja, d.hora) : agora;
      if (quando > agora) recusar('Esta hora ainda não chegou. Confira o horário da reclamação.', 'HORA_FORA');
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into salao_som (id, tenant_id, unidade_id, reclamou_em, por, por_nome) values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${instanteDoApp(quando)}::timestamptz, ${quem.id}::uuid, ${quem.nome})`);
      await anotar(this.auditoria, tx, u, 'som_reclamou', { hora: loja.relogio.hora(quando) }, { unidadeId: loja.id, tipo: 'salao_som', id });
    });
  }

  /** "Baixei o som". Dizer de novo é o mesmo toque: vale a primeira hora. */
  async baixou(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<SomNaTela[]> {
    return this.gravar(u, unidade, lojaId, async (tx, loja) => {
      if ((await this.uma(tx, u.tenantId, loja, id)).baixou) return;
      const [agora, quem] = [this.base.agora(), quemFaz(u)];
      await tx.execute(sql`
        update salao_som set baixou_em = greatest(${instanteDoApp(agora)}::timestamptz, reclamou_em), baixou_por = ${quem.id}::uuid, baixou_por_nome = ${quem.nome} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'som_baixou', { hora: loja.relogio.hora(agora) }, { unidadeId: loja.id, tipo: 'salao_som', id });
    });
  }

  async desfazer(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<SomNaTela[]> {
    return this.gravar(u, unidade, lojaId, async (tx, loja) => {
      if ((await this.uma(tx, u.tenantId, loja, id)).desfeito) return;
      await tx.execute(sql`update salao_som set desfeito_em = ${instanteDoApp(this.base.agora())}::timestamptz where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'som_desfeito', {}, { unidadeId: loja.id, tipo: 'salao_som', id });
    });
  }

  private async uma(ex: Executor, tenantId: string, loja: LojaNoSalao, id: string): Promise<{ baixou: boolean; desfeito: boolean }> {
    const [s] = linhas(
      await ex.execute(sql`select (baixou_em is not null) as baixou, (desfeito_em is not null) as desfeito from salao_som where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and unidade_id = ${loja.id}::uuid`),
    );
    if (!s) throw naoAchei('Esta reclamação não está anotada.', 'SOM_NAO_ENCONTRADO');
    return { baixou: s.baixou === true, desfeito: s.desfeito === true };
  }
  private async gravar(u: AuthUser, unidade: string | null, lojaId: string, fazer: (tx: Executor, loja: LojaNoSalao) => Promise<void>): Promise<SomNaTela[]> {
    exigirDisponivel();
    exigirQueGrave(u);
    const vista: LojaVista = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => fazer(tx, await this.base.uma(tx, u.tenantId, vista)));
    return lerSons(this.db, u.tenantId, [await this.base.uma(this.db, u.tenantId, vista)]);
  }
}
