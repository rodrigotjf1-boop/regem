import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idTarefaInstancia, uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { gerenciaDaLoja } from '../fiscalizacao/na-lista-da-loja';
import { TodoDiaDto } from './dto/loja.dto';
import { DO_VESTIARIO } from './loja-na-tela';
import { idDaSaidaTodoDia, idDaVistoria } from './loja.leitura';
import { naLoja, type AnotadoNaLoja } from './na-loja';
import { falaDaSaida, PODE_SER_A_SAIDA } from './no-titulo';
import { anotar, exigirDisponivel, exigirQueGrave, linhas, quemFaz, type Executor } from './saude-trabalho.comum';

// O QUE VIRA TAREFA DA LOJA: a foto da saída livre, de hoje ou de todo dia, e os três itens do vestiário na vistoria do mês. São as Tarefas de
// sempre, com a gerência: aqui não há outra lista, e a foto que alguém mandar lá é a que a parte "Loja" mostra.

export const FOTO_DA_SAIDA = {
  titulo: 'Foto da saída livre e do extintor',
  descricao: 'Na abertura, tire a foto da saída de emergência, sem nada na frente e sem trancar, com o extintor aparecendo.',
} as const;
export const VISTORIA_DO_MES = {
  titulo: 'Vistoria do mês: vestiário, lugar de comer e água',
  descricao: `Confira e tire uma foto do que faltar: ${DO_VESTIARIO.map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join('; ')}.`,
} as const;

export interface TarefaDaLoja {
  id: string;
  tenantId: string;
  lojaId: string;
  titulo: string;
  descricao: string;
  todoDia: boolean;
  /** Em que dia ela aparece. Nulo: só fica combinada, sem a de hoje. */
  dia: string | null;
  quem: { id: string | null; nivel: string | null };
}

/** Põe em Tarefas, com a gerência da loja. A que alguém tinha tirado, ou mudado de nome, volta como era. */
export async function porNasTarefas(tx: Executor, t: TarefaDaLoja): Promise<void> {
  const gerencia = (await gerenciaDaLoja(tx, t.tenantId, t.lojaId)) ?? { funcaoId: null, pessoaId: null };
  await tx.execute(sql`
    insert into tarefa_def (id, tenant_id, unidade_id, funcao_id, origem, titulo, descricao, colaborador_override_id, recorrencia_tipo, prioridade, criado_por_id, criado_por_nivel)
    values (${t.id}::uuid, ${t.tenantId}::uuid, ${t.lojaId}::uuid, ${gerencia.funcaoId}::uuid, ${t.todoDia ? 'recorrente' : 'avulsa'}, ${t.titulo}, ${t.descricao}, ${gerencia.pessoaId}::uuid,
            ${t.todoDia ? 'diaria' : 'avulsa'}, 'alta', ${t.quem.id}::uuid, ${t.quem.nivel})
    on conflict (id) do update set deleted_at = null, titulo = excluded.titulo, descricao = excluded.descricao, updated_at = clock_timestamp()
     where tarefa_def.deleted_at is not null or tarefa_def.titulo is distinct from excluded.titulo`);
  if (t.dia) await porNoDia(tx, { ...t, dia: t.dia, ...gerencia });
}
async function porNoDia(tx: Executor, t: { id: string; tenantId: string; lojaId: string; dia: string; funcaoId: string | null; pessoaId: string | null }): Promise<void> {
  await tx.execute(sql`
    insert into tarefa_instancia (id, tenant_id, unidade_id, tarefa_def_id, data, funcao_id, colaborador_resolvido_id)
    values (${idTarefaInstancia(t.id, t.lojaId, t.dia)}::uuid, ${t.tenantId}::uuid, ${t.lojaId}::uuid, ${t.id}::uuid, ${t.dia}::date, ${t.funcaoId}::uuid, ${t.pessoaId}::uuid)
    on conflict (id) do update set deleted_at = null, motivo = null, updated_at = clock_timestamp() where tarefa_instancia.deleted_at is not null and tarefa_instancia.concluido_em is null`);
}
/** Quantas vezes a foto da saída já foi pedida neste dia, contando a que alguém tirou da lista. */
async function pedidasNoDia(tx: Executor, tenantId: string, lojaId: string, dia: string): Promise<number> {
  return linhas(
    await tx.execute(sql`
      select d.titulo from tarefa_instancia x join tarefa_def d on d.id = x.tarefa_def_id and d.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.unidade_id = ${lojaId}::uuid and x.data = ${dia}::date and d.titulo ~* ${PODE_SER_A_SAIDA}`),
  ).filter((x) => falaDaSaida(x.titulo)).length;
}
/** A de hoje da que se repete, uma vez só: a que alguém já pediu, ou tirou da lista hoje, não entra de novo. Falso: já estava. */
export async function porADeHoje(tx: Executor, t: { id: string; tenantId: string; lojaId: string; dia: string }): Promise<boolean> {
  if (await pedidasNoDia(tx, t.tenantId, t.lojaId, t.dia)) return false;
  const gerencia = (await gerenciaDaLoja(tx, t.tenantId, t.lojaId)) ?? { funcaoId: null, pessoaId: null };
  const r = linhas(
    await tx.execute(sql`
      insert into tarefa_instancia (id, tenant_id, unidade_id, tarefa_def_id, data, funcao_id, colaborador_resolvido_id)
      values (${idTarefaInstancia(t.id, t.lojaId, t.dia)}::uuid, ${t.tenantId}::uuid, ${t.lojaId}::uuid, ${t.id}::uuid, ${t.dia}::date, ${gerencia.funcaoId}::uuid, ${gerencia.pessoaId}::uuid)
      on conflict (id) do nothing returning id`),
  );
  return r.length > 0;
}

@Injectable()
export class SaudeTarefasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** "Pedir a foto de hoje": a do dia, uma por vez. Depois que ela chega, dá para pedir outra. */
  async pedirFoto(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      if (l.saidaPedida) return { feito: 'A foto de hoje já está em Tarefas.', repetido: true };
      const { id: lojaId, hoje } = { id: l.loja.id!, hoje: l.loja.hoje };
      const deHoje = await pedidasNoDia(tx, u.tenantId, lojaId, hoje);
      const daRotina = !deHoje && l.saidaTodoDia;
      await porNasTarefas(tx, {
        id: daRotina ? idDaSaidaTodoDia(u.tenantId, lojaId) : uuidDeChave('saude-saida:', u.tenantId, ':', lojaId, ':', hoje, ':', String(deHoje)),
        tenantId: u.tenantId, lojaId, ...FOTO_DA_SAIDA, todoDia: daRotina, dia: hoje, quem: { id: quemFaz(u).id, nivel: u.categoria },
      });
      await anotar(this.auditoria, tx, u, 'foto_da_saida', { dia: hoje }, { unidadeId: lojaId });
      return { feito: 'Pedi a foto em Tarefas.' };
    });
  }

  /** "Pedir todo dia", e parar de pedir. A de cada dia nasce de madrugada (`saude-loja.rotina.ts`). */
  async todoDia(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { ligado } = lerPelaPorta(TodoDiaDto, corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      if (l.saidaTodoDia === ligado) return { feito: ligado ? 'Já peço a foto todo dia.' : 'A foto já não é pedida todo dia.', repetido: true };
      const { id: lojaId, hoje } = { id: l.loja.id!, hoje: l.loja.hoje };
      const id = idDaSaidaTodoDia(u.tenantId, lojaId);
      if (ligado) {
        const jaTemHoje = l.saidaPedida || l.saida?.dia === hoje;
        await porNasTarefas(tx, { id, tenantId: u.tenantId, lojaId, ...FOTO_DA_SAIDA, todoDia: true, dia: jaTemHoje ? null : hoje, quem: { id: quemFaz(u).id, nivel: u.categoria } });
      } else {
        // O que já foi feito fica: é a prova de que a saída estava livre naquele dia.
        await tx.execute(sql`
          update tarefa_instancia set deleted_at = clock_timestamp(), motivo = 'A loja parou de pedir todo dia', updated_at = clock_timestamp()
           where tenant_id = ${u.tenantId}::uuid and tarefa_def_id = ${id}::uuid and concluido_em is null and deleted_at is null`);
        await tx.execute(sql`update tarefa_def set deleted_at = clock_timestamp(), updated_at = clock_timestamp() where tenant_id = ${u.tenantId}::uuid and id = ${id}::uuid and deleted_at is null`);
      }
      await anotar(this.auditoria, tx, u, 'saida_todo_dia', { ligado }, { unidadeId: lojaId });
      return { feito: ligado ? 'A partir de hoje, a foto entra em Tarefas todo dia.' : 'Parei de pedir a foto todo dia.' };
    });
  }

  /** "Pôr na vistoria": uma tarefa por mês, com os três itens. */
  async vistoria(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      if (l.naVistoria) return { feito: 'Os três itens já estão em Tarefas neste mês.', repetido: true };
      const { id: lojaId, hoje } = { id: l.loja.id!, hoje: l.loja.hoje };
      await porNasTarefas(tx, {
        id: idDaVistoria(u.tenantId, lojaId, hoje), tenantId: u.tenantId, lojaId, ...VISTORIA_DO_MES, todoDia: false, dia: hoje, quem: { id: quemFaz(u).id, nivel: u.categoria },
      });
      await anotar(this.auditoria, tx, u, 'vistoria', { mes: hoje.slice(0, 7) }, { unidadeId: lojaId });
      return { feito: 'Os três itens entraram em Tarefas, para conferir hoje.' };
    });
  }
}
