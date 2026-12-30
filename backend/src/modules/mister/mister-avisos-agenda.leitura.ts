import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AgendaParaAvisar, AgendaParaAvisarService } from '../agenda-obrigacoes/agenda-para-avisar.service';
import { DIAS_DO_PEDIDO } from '../agenda-obrigacoes/agenda.comum';
import { linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { conferenciaFiscalDisponivel } from '../fiscal-conferencia/fiscal-conferencia.comum';
import { situacaoDoPedidoDaAgenda, situacoesDaEmpresa, TIPOS_DA_AGENDA, type PedidoDoGerente } from './mister-avisos-agenda';
import type { QuemFalaDoCaixa } from './mister-avisos-caixa';
import type { Situacao } from './mister-avisos.regras';

// AS SITUAÇÕES DA AGENDA para a volta dos avisos (fase O3). Os fatos vêm do `AgendaParaAvisarService`; o pedido do gerente e o que já está
// aberto moram na própria tabela de avisos.
//
//  • O que não deu para ler continua como está: o aviso aberto volta igual, e a rotina não o fecha (V37).
//  • Com a agenda desligada, nada: o que estava aberto se fecha calado.
//  • Uma falta de dinheiro, um aviso: onde o caixa dos próximos dias tem a conta inteira, quem fala dela é ele.

export async function situacoesDaAgenda(
  db: Pick<DrizzleDB, 'execute'>, agenda: AgendaParaAvisarService | undefined, empresas: readonly string[] | undefined, agora: Date, quemFala?: QuemFalaDoCaixa,
): Promise<Situacao[]> {
  if (!agenda || !agendaObrigacoesLigada()) return [];
  const so = empresas?.length ? empresas : null;
  const daEmpresa = so ? sql`and a.tenant_id = any(${listaPg(so)}::uuid[])` : sql``;
  const abertos = linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.unidade_id::text as "unidadeId", a.tipo, a.chave, a.titulo, a.detalhe, coalesce(a.dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
        from mister_aviso a where a.situacao = 'aberto' and a.tipo = any(${listaPg(TIPOS_DA_AGENDA)}::text[]) ${daEmpresa}`),
  ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null }) as Situacao);

  let lida: AgendaParaAvisar | null;
  try {
    lida = await agenda.ler(so, agora);
  } catch (e) {
    new Logger('MisterAvisos').warn(`Avisos: não deu para ler a agenda: ${semOsDados(e)}`);
    return abertos;
  }
  if (!lida) return [];

  const mais = {
    contas: contasConferidasLigada(),
    fiscal: conferenciaFiscalDisponivel(),
    obrigatorios: new Set(abertos.filter((a) => a.tipo === 'obrigacao_dia_seguro').map((a) => `${a.tenantId}|${a.chave}`)),
  };
  const doCaixa = new Set(abertos.filter((a) => a.tipo === 'obrigacao_caixa').map((a) => a.tenantId));
  /** Sem saber se o caixa fala, o aviso da agenda que está aberto segue, e nenhum novo se abre. */
  const oCaixaFala = (t: string): boolean => {
    const quem = quemFala?.(t) ?? 'agenda';
    return quem === 'caixa' || (quem === 'nao_sei' && !doCaixa.has(t));
  };
  const naoLidas = new Set(lida.naoLidas);
  // O que o gerente pediu sai de cena quando a obrigação acaba.
  const abertas = new Set(lida.empresas.flatMap((e) => e.obrigacoes.map((o) => `${e.tenantId}|${o.id}`)));
  const pedidos = (await osPedidos(db, so)).filter((p) => naoLidas.has(p.tenantId) || abertas.has(`${p.tenantId}|${p.obrigacaoId}`));
  return [
    ...lida.empresas.flatMap((e) => situacoesDaEmpresa(e, agora, { ...mais, caixa: oCaixaFala(e.tenantId) })),
    ...abertos.filter((a) => naoLidas.has(a.tenantId) && a.tipo !== 'obrigacao_pedido'),
    ...pedidos.map(situacaoDoPedidoDaAgenda),
  ];
}

/** "Avisar o presidente", tocado pelo gerente na gaveta: a linha fechada que o guarda, dos últimos dias. */
async function osPedidos(db: Pick<DrizzleDB, 'execute'>, so: readonly string[] | null): Promise<PedidoDoGerente[]> {
  const r = linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.id::text as id, a.unidade_id::text as "unidadeId", a.dados from obrigacao_ajuste aj
        join mister_aviso a on a.tenant_id = aj.tenant_id and a.aberto_em >= now() - make_interval(days => ${DIAS_DO_PEDIDO}::int)
       where a.tipo = 'obrigacao_pedido' and a.situacao = 'resolvido' and a.chave like 'pediu:%' ${so ? sql`and aj.tenant_id = any(${listaPg(so)}::uuid[])` : sql``}`),
  );
  return r.map((p) => ({
    tenantId: String(p.tenantId), id: String(p.id), unidadeId: p.unidadeId ?? null, obrigacaoId: String(p.dados?.obrigacaoId ?? ''),
    nome: String(p.dados?.nome ?? 'Uma obrigação'), quem: p.dados?.quem ?? null, faixa: String(p.dados?.faixa ?? ''),
  }));
}
