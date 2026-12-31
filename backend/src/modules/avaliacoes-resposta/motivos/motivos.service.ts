import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { somarDias } from '../../../common/data';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ModuloService } from '../../modulo/modulo.service';
import { asLojasDe, conflito, diaDe, ehPresidente, exigirDisponivel, exigirQuePublique, instante, linhas, naTrilha, podePublicar, quemFaz, veASemLoja } from '../avaliacoes.comum';
import { lerAvaliacoes, type Lida } from '../avaliacoes.leitura';
import { lerDecisoes, osMotivos, quemRecebeORecado, type MotivoNaTela } from './motivos.leitura';
import { chaveDoMotivo, DIAS_PARA_OLHAR, oQueSeFez, type DecisaoDoMotivo, type MotivoComIdeia } from './motivos.regras';

export interface ParaDecidir {
  lojaId: string | null;
  motivo: MotivoComIdeia;
  decisao: DecisaoDoMotivo;
}
/** `avisar`: o nome de quem recebe o recado pelo Mister. Nulo: a própria pessoa fala com a equipe. */
export type MotivoComAcao = MotivoNaTela & { avisar: string | null; podeDecidir: boolean };
export interface MotivoDecidido {
  motivos: MotivoComAcao[];
  diz: string;
}

/**
 * O MESMO MOTIVO, VÁRIAS VEZES (RC5): o que se fez dele. "Avisar a equipe" manda o recado a quem cuida da loja, pelo Mister, e olha as notas por
 * 7 dias; "Agora não" cala até aparecer mais uma. Do presidente e do gerente da loja.
 */
@Injectable()
export class MotivosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
  ) {}

  /** Os motivos das avaliações já lidas, com o que esta pessoa pode fazer. */
  async da(u: AuthUser, todas: readonly Lida[], agora: number): Promise<MotivoComAcao[]> {
    const motivos = osMotivos(todas, await lerDecisoes(this.db, u.tenantId, diaDe(agora, null)), agora);
    // Só o presidente manda recado: quem cuida da loja já está lendo.
    const recebem = ehPresidente(u) && motivos.some((m) => m.lojaId) ? await this.quemRecebe(u.tenantId) : null;
    return motivos.map((m) => ({ ...m, avisar: this.nomeDe(recebem, m.lojaId), podeDecidir: podePublicar(u) && m.estado === 'pede' }));
  }

  async decidir(u: AuthUser, unidade: string | null, d: ParaDecidir, agora = Date.now()): Promise<MotivoDecidido> {
    exigirDisponivel();
    exigirQuePublique(u);
    const lojas = await asLojasDe(this.db, u, unidade);
    const ler = async () => this.da(u, await lerAvaliacoes(this.db, { tenantId: u.tenantId, lojas, semLoja: veASemLoja(u, unidade), agora }), agora);
    const este = (l: MotivoComAcao[]) => l.find((x) => x.motivo === d.motivo && x.lojaId === d.lojaId);
    const hoje = diaDe(agora, null);
    // O que já se decidiu, ANTES de ler os motivos: se alguém decidir daqui até a gravação, a trava acha a diferença.
    const antes = (await lerDecisoes(this.db, u.tenantId, hoje)).get(chaveDoMotivo(d));
    const lidos = await ler();
    const m = este(lidos);
    if (!m) throw mudou(lidos);
    if (m.estado !== 'pede') return jaDecidido(lidos, m, d);

    const quem = quemFaz(u);
    const nova = { decisao: d.decisao, olharAte: somarDias(hoje, DIAS_PARA_OLHAR), recado: d.decisao === 'avisada' && !!m.avisar };
    const id = await repetirNoImpasse(() => this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`avaliacao_motivo:${u.tenantId}:${chaveDoMotivo(d)}`}, 0))`);
      const ultima = (await lerDecisoes(tx, u.tenantId, hoje)).get(chaveDoMotivo(d));
      if (ultima?.id !== antes?.id) return null;
      const [l] = linhas(await tx.execute(sql`
        insert into avaliacao_motivo_decisao (tenant_id, unidade_id, motivo, decisao, notas, dia, olhar_ate, em, por, por_nome, recado)
        values (${u.tenantId}::uuid, ${d.lojaId}::uuid, ${d.motivo}, ${d.decisao}, ${m.notas}, ${hoje}::date, ${nova.olharAte}::date, ${instante(agora)}, ${quem.id}::uuid, ${quem.nome}, ${nova.recado})
        returning id::text as id`));
      return l.id as string;
    }));
    const depois = await ler();
    // Duas pessoas ao mesmo tempo: a segunda acha a decisão da primeira, e uma só fica gravada.
    if (!id) return jaDecidido(depois, este(depois), d);
    await naTrilha(this.auditoria, u, 'motivo_decidido', { motivo: d.motivo, decisao: d.decisao, notas: m.notas, recado: nova.recado }, { unidadeId: d.lojaId, tipo: 'avaliacao_motivo_decisao', id });
    return { motivos: depois, diz: oQueSeFez(nova, m.avisar) };
  }

  /** Como se chama quem recebe o recado desta loja. Nulo: ninguém recebe. */
  nomeDe(recebem: Map<string, { id: string; nome: string }[]> | null, lojaId: string | null): string | null {
    const l = recebem?.get(lojaId ?? '');
    return !l?.length ? null : l.length === 1 ? l[0].nome : 'a gerência';
  }

  /** Quem recebe o recado em cada loja, com o Mister ligado na empresa. */
  async quemRecebe(tenantId: string): Promise<Map<string, { id: string; nome: string }[]> | null> {
    return (await this.modulos.ativo(tenantId, null, 'mister')) ? quemRecebeORecado(this.db, tenantId) : null;
  }
}

const mudou = (motivos: MotivoComAcao[]) => conflito('Este motivo mudou enquanto você lia. Veja como está agora.', 'MOTIVO_MUDOU', { motivos });
/** O mesmo toque de novo, ou o de outra pessoa que decidiu igual, já está feito. Decidiu diferente: a recusa mostra como ficou. */
function jaDecidido(motivos: MotivoComAcao[], m: MotivoComAcao | undefined, d: ParaDecidir): MotivoDecidido {
  if (m?.decidido?.decisao !== d.decisao) throw mudou(motivos);
  return { motivos, diz: oQueSeFez(m.decidido, m.avisar) };
}
