import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { Caixa } from './caixas.regras';
import { FeitaDto } from './dto/governo.dto';
import {
  anotar, auditar, exigirDisponivel, exigirPresidente, instante, linhas, listaPg, mudou, naoAchei, naVezDaEmpresa, quemFaz, UUID, type Executor,
} from './governo.comum';

// AS TAREFAS que nascem aqui: a publicação que é da empresa e a mensagem com prazo. São do presidente (CG-12): não entram nas Tarefas da
// loja, que são de uma loja só, descem para o servidor dela e aparecem para a equipe.

export type OrigemDaTarefa = 'publicacao' | 'caixa';

export interface Tarefa {
  id: string;
  origem: OrigemDaTarefa;
  /** A publicação de onde ela veio, ou a olhada da caixa. */
  origemId: string;
  /** Só na que veio de uma caixa. */
  caixa: Caixa | null;
  titulo: string;
  prazo: string | null;
  responsavel: string | null;
  situacao: 'aberta' | 'feita';
  feitaEm: string | null;
  quemFez: string | null;
  versao: number;
  criadaEm: string;
}

/** A mesma origem não abre duas: a que tinha sido desfeita volta a valer. Na transação de quem decidiu. */
export async function abrirTarefa(tx: Executor, u: AuthUser, t: { origem: OrigemDaTarefa; origemId: string; titulo: string; prazo: string | null }): Promise<void> {
  const quem = quemFaz(u);
  await tx.execute(sql`
    insert into governo_tarefa as t (tenant_id, origem, origem_id, titulo, prazo, responsavel_id, responsavel_nome)
    values (${u.tenantId}::uuid, ${t.origem}, ${t.origemId}::uuid, ${t.titulo.slice(0, 200)}, ${t.prazo}::date, ${quem.id}::uuid, ${quem.nome})
    on conflict (tenant_id, origem, origem_id) do update
       set situacao = 'aberta', responsavel_id = excluded.responsavel_id, responsavel_nome = excluded.responsavel_nome,
           feita_em = null, feita_por_nome = null, versao = t.versao + 1
     where t.situacao = 'desfeita'`);
}

/** O que a abriu deixou de valer. */
export async function desfazerTarefas(tx: Executor, tenantId: string, origem: OrigemDaTarefa, origemIds: readonly string[]): Promise<void> {
  await tx.execute(sql`
    update governo_tarefa set situacao = 'desfeita', feita_em = null, feita_por_nome = null, versao = versao + 1
     where tenant_id = ${tenantId}::uuid and origem = ${origem} and origem_id = any(${listaPg(origemIds)}::uuid[]) and situacao <> 'desfeita'`);
}

/** As que valem, as abertas primeiro e, nelas, o prazo mais perto. `quais` filtra por `t` (a tarefa) e `o` (a olhada da caixa). */
export async function lerTarefas(ex: Executor, tenantId: string, quais: SQL): Promise<Tarefa[]> {
  const r = linhas(await ex.execute(sql`
    select t.id::text as id, t.origem, t.origem_id::text as "origemId", o.caixa, t.titulo, t.prazo::text as prazo, t.responsavel_nome as responsavel,
           t.situacao, t.feita_em as "feitaEm", t.feita_por_nome as "quemFez", t.versao, t.criado_em as "criadaEm"
      from governo_tarefa t
      left join governo_caixa_olhada o on t.origem = 'caixa' and o.id = t.origem_id and o.tenant_id = t.tenant_id
     where t.tenant_id = ${tenantId}::uuid and t.situacao <> 'desfeita' and ${quais}
     order by (t.situacao = 'aberta') desc, t.prazo nulls last, t.criado_em desc, t.id`));
  return r.map((l) => ({
    id: String(l.id), origem: l.origem, origemId: String(l.origemId), caixa: l.caixa ?? null, titulo: String(l.titulo), prazo: l.prazo ?? null,
    responsavel: l.responsavel ?? null, situacao: l.situacao, feitaEm: instante(l.feitaEm), quemFez: l.quemFez ?? null, versao: Number(l.versao),
    criadaEm: instante(l.criadaEm)!,
  }));
}

/** Quantos dias a tarefa feita ainda aparece na lista. */
const FEITA_POR_DIAS = 30;

@Injectable()
export class GovernoTarefasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async listar(u: AuthUser, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const desde = new Date(agora.getTime() - FEITA_POR_DIAS * 86_400_000).toISOString();
    return { hoje: dataNoFuso(agora), itens: await lerTarefas(this.db, u.tenantId, sql`(t.situacao = 'aberta' or t.feita_em >= ${desde}::timestamptz)`) };
  }

  async marcar(u: AuthUser, id: string, corpo: unknown) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, feita } = lerPelaPorta(FeitaDto, corpo);
    const naoAcheiATarefa = () => naoAchei('Tarefa não encontrada.', 'TAREFA_NAO_ENCONTRADA');
    if (!UUID.test(id)) throw naoAcheiATarefa();
    const r = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [t] = await lerTarefas(tx, u.tenantId, sql`t.id = ${id}::uuid`);
      if (!t) throw naoAcheiATarefa();
      if ((t.situacao === 'feita') === feita) return 'repetido' as const;
      if (t.versao !== versao) return 'mudou' as const;
      await tx.execute(sql`
        update governo_tarefa
           set situacao = ${feita ? 'feita' : 'aberta'}, feita_em = ${feita ? sql`clock_timestamp()` : sql`null`},
               feita_por_nome = ${feita ? quemFaz(u).nome : null}, versao = versao + 1
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(tx, u, 'tarefa', t.id, feita ? 'feita' : 'reaberta');
      return 'gravou' as const;
    });
    const [tarefa] = await lerTarefas(this.db, u.tenantId, sql`t.id = ${id}::uuid`);
    if (r === 'mudou') throw mudou(tarefa ?? null);
    if (r === 'gravou') await auditar(this.auditoria, u, 'tarefa', id);
    return { tarefa: tarefa ?? null, repetido: r === 'repetido' };
  }
}
