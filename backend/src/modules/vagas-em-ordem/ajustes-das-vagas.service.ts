import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, exigirDisponivel, exigirPresidente, instante, lerAjustes, linhas, naTrilha, quemFaz, type AjustesDasVagas } from './vagas-em-ordem.comum';

/** OS AJUSTES DAS VAGAS (CV4): o que pesa mais na ordem, em quantos dias avisar e quando lembrar. São da empresa inteira, e só o presidente muda. */
@Injectable()
export class AjustesDasVagasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async mudar(u: AuthUser, d: { versao: number } & Partial<Pick<AjustesDasVagas, 'peso' | 'diasSemResposta' | 'lembrete'>>, agora = new Date()): Promise<AjustesDasVagas> {
    exigirDisponivel();
    exigirPresidente(u, 'Quem muda os ajustes das vagas é o presidente.');
    const quem = quemFaz(u);
    const antes = await lerAjustes(this.db, u.tenantId);
    const novo = { peso: d.peso ?? antes.peso, diasSemResposta: d.diasSemResposta ?? antes.diasSemResposta, lembrete: d.lembrete ?? antes.lembrete };
    const [r] = linhas(await this.db.execute(sql`
      insert into vaga_ajuste as a (tenant_id, peso, dias_sem_resposta, lembrete, versao, mudou_em, mudou_por, mudou_por_nome)
      select ${u.tenantId}::uuid, ${novo.peso}, ${novo.diasSemResposta}::smallint, ${novo.lembrete}, 1, ${instante(agora.getTime())}, ${quem.id}::uuid, ${quem.nome}
       where ${d.versao}::int = 0 or exists (select 1 from vaga_ajuste where tenant_id = ${u.tenantId}::uuid)
      on conflict (tenant_id) do update
         set peso = excluded.peso, dias_sem_resposta = excluded.dias_sem_resposta, lembrete = excluded.lembrete, versao = a.versao + 1, mudou_em = excluded.mudou_em,
             mudou_por = excluded.mudou_por, mudou_por_nome = excluded.mudou_por_nome
       where a.versao = ${d.versao} returning a.versao`));
    if (!r) throw conflito('Os ajustes mudaram enquanto a tela estava aberta. Confira de novo.', 'AJUSTES_MUDARAM');
    const mudaram = (['peso', 'diasSemResposta', 'lembrete'] as const).filter((k) => novo[k] !== antes[k]);
    const so = (a: Pick<AjustesDasVagas, 'peso' | 'diasSemResposta' | 'lembrete'>) => Object.fromEntries(mudaram.map((k) => [k, a[k]]));
    await naTrilha(this.auditoria, u, 'ajustes', { de: so(antes), para: so(novo) }, { unidadeId: null, tipo: 'vaga_ajuste', id: null });
    return { ...novo, versao: Number(r.versao) };
  }
}
