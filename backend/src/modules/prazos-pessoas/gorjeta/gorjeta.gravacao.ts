// GRAVAR NA GORJETA: a regra, o que aconteceu, o fechamento e a reabertura. Sempre dentro da vez da empresa (`naVezDaEmpresa`), só pelo `tx`, e
// com a hora que o serviço leu: a mesma que decidiu se o mês já acabou. O mês fechado e o histórico não mudam depois de gravados, e o banco
// recusa quem tentar (mig 636).
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import type { FuncaoDita } from '../dto/gorjeta.dto';
import { pedidoUsado } from '../eventos.gravacao';
import { linhas, quemFaz, versaoDe, type Executor } from '../prazos-pessoas.comum';
import type { AcaoDaGorjeta, FuncaoDaLoja } from './gorjeta.leitura';
import type { LojaNoMes } from './loja-no-mes';
import { deFabrica, type RegraDaLoja } from './mes-da-gorjeta';

// ─── O que aconteceu ──────────────────────────────────────────────────────

export interface NovoEvento {
  loja: string;
  /** Nulo na regra e na pergunta dela, que não são de um mês. */
  mes: string | null;
  acao: AcaoDaGorjeta;
  fechamentoId?: string | null;
  detalhe?: Record<string, unknown>;
  /** O toque da tela: a rede que repete não grava duas vezes. */
  pedido?: string | null;
  /** O que veio nele, para o mesmo código não servir a outra coisa. */
  toque?: string | null;
  soPresidente?: boolean;
}

export async function gravarEvento(tx: Executor, u: AuthUser, e: NovoEvento, agora: Date): Promise<void> {
  const quem = quemFaz(u);
  const detalhe = JSON.stringify({ ...e.detalhe, ...(e.toque && { toque: e.toque }) });
  await tx.execute(sql`
    insert into gorjeta_evento (tenant_id, unidade_id, mes, fechamento_id, acao, detalhe, pedido, so_presidente, quem_id, quem_nome, perfil, criado_em)
    values (${u.tenantId}::uuid, ${e.loja}::uuid, ${e.mes}, ${e.fechamentoId ?? null}::uuid, ${e.acao}, ${detalhe}::jsonb, ${e.pedido ?? null}::uuid, ${e.soPresidente === true},
            ${quem.id}::uuid, ${quem.nome}, ${quem.perfil}, ${agora.toISOString()}::timestamptz)`);
}

/** Tudo o que um toque pede, menos o PIN e o código dele. */
export const toqueDe = (oQue: AcaoDaGorjeta, x: unknown): string => versaoDe(['toque', oQue, x]);

/** O que o mesmo toque já gravou. Nulo: é a primeira vez. O mesmo código com outro pedido, ou de outra pessoa, é recusado. */
export async function doMesmoToque(ex: Executor, u: AuthUser, pedido: string, toque: string): Promise<{ fechamentoId: string | null } | null> {
  const [l] = linhas(await ex.execute(sql`
    select fechamento_id::text as fechamento_id, quem_id::text as quem_id, detalhe->>'toque' as toque
      from gorjeta_evento where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid`));
  if (!l) return null;
  if ((l.quem_id ?? null) !== quemFaz(u).id || l.toque !== toque) throw pedidoUsado();
  return { fechamentoId: l.fechamento_id ?? null };
}

// ─── A regra ─────────────────────────────────────────────────────────────

/** Mudou a forma, a origem ou o que fica na loja: é uma confirmação nova, com a data e o nome de quem confirmou. */
export async function gravarRegra(tx: Executor, u: AuthUser, loja: string, r: RegraDaLoja | null, agora: Date): Promise<void> {
  const quem = quemFaz(u);
  const em = agora.toISOString();
  await tx.execute(sql`
    insert into gorjeta_regra as g (unidade_id, tenant_id, forma, origem, retem, confirmada_em, confirmada_por, confirmada_por_nome, atualizado_em)
    values (${loja}::uuid, ${u.tenantId}::uuid, ${r?.forma ?? null}, ${r?.origem ?? null}, ${r?.retem ?? 0}, ${r ? em : null}::timestamptz, ${r ? quem.id : null}::uuid,
            ${r ? quem.nome : null}, ${em}::timestamptz)
    on conflict (unidade_id) do update
       set forma = excluded.forma, origem = excluded.origem, retem = excluded.retem, confirmada_em = excluded.confirmada_em, confirmada_por = excluded.confirmada_por,
           confirmada_por_nome = excluded.confirmada_por_nome, atualizado_em = excluded.atualizado_em
     where g.tenant_id = excluded.tenant_id`);
}

/** O que a pessoa mudou em relação ao que valia: a função que ficou como estava não ganha linha. */
export function funcoesMudadas(valem: readonly FuncaoDaLoja[], ditas: readonly FuncaoDita[]): (FuncaoDita & { nome: string })[] {
  const novas = new Map(ditas.map((f) => [f.id, f]));
  return valem.flatMap((f) => {
    const nova = novas.get(f.id);
    const antes = f.dito ?? deFabrica(f.gerencia);
    return nova && (nova.entra !== antes.entra || nova.pontos !== antes.pontos) ? [{ ...nova, nome: f.nome }] : [];
  });
}

export async function gravarFuncoes(tx: Executor, u: AuthUser, loja: string, mudadas: readonly FuncaoDita[], agora: Date): Promise<void> {
  if (!mudadas.length) return;
  const quem = quemFaz(u);
  await tx.execute(sql`
    insert into gorjeta_funcao as g (unidade_id, funcao_id, tenant_id, entra, pontos, atualizado_em, atualizado_por, atualizado_por_nome)
    select ${loja}::uuid, x.id, ${u.tenantId}::uuid, x.entra, x.pontos, ${agora.toISOString()}::timestamptz, ${quem.id}::uuid, ${quem.nome}
      from jsonb_to_recordset(${JSON.stringify(mudadas.map(({ id, entra, pontos }) => ({ id, entra, pontos })))}::jsonb) as x(id uuid, entra boolean, pontos smallint)
     order by x.id
    on conflict (unidade_id, funcao_id) do update
       set entra = excluded.entra, pontos = excluded.pontos, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por,
           atualizado_por_nome = excluded.atualizado_por_nome
     where g.tenant_id = excluded.tenant_id`);
}

// ─── O fechamento ─────────────────────────────────────────────────────────

/** O retrato do mês: a regra, o que entrou, as funções de quem estava nele e a parte de cada um, com quem ficou de fora. */
export async function gravarFechamento(tx: Executor, u: AuthUser, { lido, pessoas, funcoes }: LojaNoMes, pedido: string, agora: Date): Promise<string> {
  const quem = quemFaz(u);
  const [regra, taxa, d] = [lido.regra!, lido.taxa!, lido.agora!];
  const conta = d.conta!;
  const de = new Map(pessoas.map((p) => [p.id, p]));
  const doMes = new Map(pessoas.flatMap((p) => (p.funcaoId ? [[p.funcaoId, { id: p.funcaoId, nome: p.funcao, ...(funcoes.get(p.funcaoId) ?? deFabrica(p.gerencia)) }] as const] : [])));

  const [{ id }] = linhas(await tx.execute(sql`
    insert into gorjeta_fechamento
           (tenant_id, unidade_id, mes, forma, origem, retem, regra_em, regra_por_nome, funcoes, entrou, total, fica, dividido, pessoas, pedido, fechado_em, fechado_por, fechado_por_nome)
    values (${u.tenantId}::uuid, ${lido.loja.id}::uuid, ${lido.mes}, ${regra.forma}, ${regra.origem}, ${regra.retem}, ${regra.em}::timestamptz, ${regra.por},
            ${JSON.stringify([...doMes.values()])}::jsonb, ${JSON.stringify(taxa.formas)}::jsonb, ${conta.total}, ${conta.fica}, ${conta.dividido}, ${d.dentro.length}, ${pedido}::uuid,
            ${agora.toISOString()}::timestamptz, ${quem.id}::uuid, ${quem.nome})
    returning id::text as id`));

  const partes = [
    ...d.dentro.map((p) => ({ id: p.id, nome: p.nome, funcao: p.funcao, pontos: p.pontos, minutos: p.minutos, centavos: p.centavos, nota: p.nota })),
    ...d.fora.map((p) => ({ id: p.id, nome: p.nome, funcao: p.funcao, fora: p.porque, por_escolha: p.porEscolha, so_presidente: p.soPresidente })),
  ].map((p, ordem) => ({ ...p, ordem, funcao_id: de.get(p.id)?.funcaoId ?? null }));
  await tx.execute(sql`
    insert into gorjeta_parte (fechamento_id, colaborador_id, tenant_id, ordem, nome, funcao_id, funcao, pontos, minutos, centavos, nota, fora, por_escolha, so_presidente)
    select ${id}::uuid, x.id, ${u.tenantId}::uuid, x.ordem, x.nome, x.funcao_id, x.funcao, x.pontos, x.minutos, x.centavos, x.nota, x.fora,
           coalesce(x.por_escolha, false), coalesce(x.so_presidente, false)
      from jsonb_to_recordset(${JSON.stringify(partes)}::jsonb)
        as x(id uuid, ordem smallint, nome text, funcao_id uuid, funcao text, pontos smallint, minutos integer, centavos bigint, nota text, fora text, por_escolha boolean, so_presidente boolean)`);
  return id;
}

/** Falso: outra pessoa já reabriu. */
export async function reabrirFechamento(tx: Executor, u: AuthUser, id: string, motivo: string, agora: Date): Promise<boolean> {
  const quem = quemFaz(u);
  return linhas(await tx.execute(sql`
    update gorjeta_fechamento set reaberto_em = ${agora.toISOString()}::timestamptz, reaberto_por = ${quem.id}::uuid, reaberto_por_nome = ${quem.nome}, reaberto_motivo = ${motivo}
     where tenant_id = ${u.tenantId}::uuid and id = ${id}::uuid and reaberto_em is null
    returning id`)).length > 0;
}
