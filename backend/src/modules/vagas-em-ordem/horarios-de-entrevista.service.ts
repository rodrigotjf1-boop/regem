import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { instanteNaLoja } from '../compras-prontas/compras-prontas.comum';
import { TelaDasVagasService } from './tela-das-vagas.service';
import { conflito, exigirDisponivel, instante, linhas, naoAchei, naTrilha, quemFaz, recusar } from './vagas-em-ordem.comum';
import { horasDaEntrevista } from './vagas.contas';

/** Até quantos dias à frente se abre horário. */
export const DIAS_A_FRENTE = 60;

const naoAcheiOHorario = () => naoAchei('Não achei este horário.', 'HORARIO_NAO_ENCONTRADO');

/** AS CONVERSAS QUE A LOJA ABRE (CV4): meia hora cada, no relógio da loja. Cada uma é de uma pessoa só, e quem escolhe é ela. */
@Injectable()
export class HorariosDeEntrevistaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly telas: TelaDasVagasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A meia hora que já está aberta não se abre de novo: o segundo toque não muda nada. */
  async abrir(u: AuthUser, unidade: string | null, d: { lojaId: string; dia: string; aPartir: string; quantas: number }, agora = new Date()): Promise<{ abertos: number; jaHavia: number }> {
    exigirDisponivel();
    const loja = (await this.telas.lojas(u, unidade)).find((l) => l.id === d.lojaId);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    if (d.dia > somarDias(dataNoFusoDaLoja(agora, loja.fuso), DIAS_A_FRENTE)) recusar(`Escolha um dia dos próximos ${DIAS_A_FRENTE}.`, 'DIA_LONGE');
    const inicios = horasDaEntrevista(d.aPartir, d.quantas).map((h) => instanteNaLoja(d.dia, h, loja.fuso)).filter((i) => i > agora);
    if (!inicios.length) recusar('Este horário já passou. Escolha outro.', 'HORARIO_PASSADO');
    const quem = quemFaz(u);
    const abertos = linhas(await this.db.execute(sql`
      insert into entrevista_horario (tenant_id, unidade_id, inicio, criado_em, criado_por, criado_por_nome)
      values ${sql.join(inicios.map((i) => sql`(${u.tenantId}::uuid, ${loja.id}::uuid, ${instante(i.getTime())}, ${instante(agora.getTime())}, ${quem.id}::uuid, ${quem.nome})`), sql`, `)}
      on conflict (unidade_id, inicio) where cancelado_em is null do nothing returning id`)).length;
    if (abertos) await naTrilha(this.auditoria, u, 'horarios_abertos', { dia: d.dia, aPartir: d.aPartir, abertos }, { unidadeId: loja.id, tipo: 'entrevista_horario', id: null });
    return { abertos, jaHavia: inicios.length - abertos };
  }

  /** Só o livre sai. O que alguém escolheu fica: para mudar, convida-se a pessoa de novo. */
  async tirar(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<{ tirado: true }> {
    exigirDisponivel();
    const lojas = await this.telas.lojas(u, unidade);
    const [h] = linhas(await this.db.execute(sql`
      select unidade_id::text as loja, cancelado_em is not null as cancelado from entrevista_horario where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
    if (!h || !lojas.some((l) => l.id === h.loja)) throw naoAcheiOHorario();
    if (h.cancelado) return { tirado: true };
    const [r] = linhas(await this.db.execute(sql`
      update entrevista_horario set cancelado_em = ${instante(agora.getTime())}
       where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and convite_id is null and cancelado_em is null returning id`));
    if (!r) throw conflito('Alguém acabou de escolher este horário. Atualize a tela.', 'HORARIO_TOMADO');
    await naTrilha(this.auditoria, u, 'horario_tirado', {}, { unidadeId: h.loja, tipo: 'entrevista_horario', id });
    return { tirado: true };
  }
}
