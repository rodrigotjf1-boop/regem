import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { ContasParaAvisarService } from '../contas-a-pagar/contas-para-avisar.service';
import {
  chaveDaEsperada, situacaoDaContaQueNaoChegou, situacaoDaContaSegurada, situacaoDaContaVencendo, situacaoDoCorte, situacaoDoExtrato, situacaoDoFornecedorQueMudou, situacaoDoGolpe,
  situacaoDoPedidoDeMudanca, type PassoDoGolpe,
} from './mister-avisos-contas';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS SITUAÇÕES DAS CONTAS A PAGAR para a volta dos avisos (fase C3). As contas vêm do `ContasParaAvisarService`; o que mora na própria
// tabela de avisos (o golpe do Pix em andamento, o pedido de mudar a conta de um fornecedor e a resposta "Débito automático") é lido aqui.
//
//  • O que não deu para ler continua como está: o aviso aberto volta igual, e a rotina não o fecha (V37).
//  • `null` = a conferência está desligada: vale o aviso do boleto de sempre.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
/** Quanto tempo o pedido do gerente ainda vira aviso (e quanto tempo o mesmo pedido não se repete). */
export const DIAS_DO_PEDIDO = 2;
/** Por quanto tempo a resposta "Débito automático" vale para aquele mês da conta. */
const DIAS_DA_RESPOSTA = 45;
/** A linha que guarda o pedido (já fechada: quem vira aviso é a situação lida dela). */
export const chaveDoPedido = (fornecedorId: string): string => `pediu:${fornecedorId}`;

export async function situacoesDasContas(
  db: Pick<DrizzleDB, 'execute'>, contas: ContasParaAvisarService | undefined, empresas: readonly string[] | undefined, agora: Date,
): Promise<Situacao[] | null> {
  const so = empresas?.length ? [...empresas] : null;
  const lidas = await contas?.ler(so, agora);
  if (!lidas) return null;
  const daEmpresa = (coluna: string) => (so ? sql`and ${sql.raw(coluna)} = any(${`{${so.join(',')}}`}::uuid[])` : sql``);

  const fora: Situacao[] = [];
  const naoLi: string[] = [];
  const somar = <T>(tipo: string, L: readonly T[] | null, ver: (x: T) => Situacao | null): void => {
    if (!L) naoLi.push(tipo);
    else for (const x of L) { const s = ver(x); if (s) fora.push(s); }
  };
  somar('boleto_vencendo', lidas.vencendo, (c) => situacaoDaContaVencendo(c, agora));
  somar('conta_segurada', lidas.seguradas, (c) => situacaoDaContaSegurada(c, agora));
  somar('conta_aviso_de_corte', lidas.cortes, (c) => situacaoDoCorte(c, agora));
  somar('conta_no_extrato', lidas.noExtrato, situacaoDoExtrato);
  somar('conta_fornecedor_mudou', lidas.fornecedores, situacaoDoFornecedorQueMudou);

  // Quem disse "Débito automático" não é perguntado de novo naquele mês, também depois de o aviso fechar.
  const esperadas = lidas.naoChegaram ?? [];
  const respondidas = new Set(
    esperadas.length
      ? linhas(
          await db.execute(sql`
            select a.tenant_id::text || '|' || a.chave as k from mister_aviso a
             where a.tenant_id = any(${`{${[...new Set(esperadas.map((c) => c.tenantId))].join(',')}}`}::uuid[]) and a.aberto_em >= now() - make_interval(days => ${DIAS_DA_RESPOSTA}::int)
               and a.tipo = 'conta_nao_chegou' and a.dados ? 'respondida'`),
        ).map((l) => String(l.k))
      : [],
  );
  somar('conta_nao_chegou', lidas.naoChegaram, (c) => (respondidas.has(`${c.tenantId}|${chaveDaEsperada(c)}`) ? null : situacaoDaContaQueNaoChegou(c, agora)));

  const golpes = linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.unidade_id::text as "unidadeId", a.dados from mister_aviso a
       where a.situacao = 'aberto' and a.tipo = 'conta_golpe_do_pix' ${daEmpresa('a.tenant_id')}`),
  );
  for (const g of golpes) {
    const d = g.dados ?? {};
    const s = situacaoDoGolpe({ tenantId: g.tenantId, unidadeId: g.unidadeId ?? null, contaId: String(d.contaId), quem: String(d.quem ?? ''), pixEm: String(d.pixEm), passo: d.passo as PassoDoGolpe, passoEm: String(d.passoEm), comprovanteId: d.comprovanteId ?? null }, agora);
    if (s) fora.push(s);
  }

  const pedidos = linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.id::text as id, a.dados from conta_pagar_ajuste aj
        join mister_aviso a on a.tenant_id = aj.tenant_id and a.aberto_em >= now() - make_interval(days => ${DIAS_DO_PEDIDO}::int)
       where a.tipo = 'conta_fornecedor_pediu' and a.situacao = 'resolvido' and a.chave like 'pediu:%' ${daEmpresa('aj.tenant_id')}`),
  );
  for (const p of pedidos) fora.push(situacaoDoPedidoDeMudanca({ tenantId: p.tenantId, id: p.id, fornecedor: String(p.dados?.fornecedor ?? 'Um fornecedor'), quem: p.dados?.quem ?? null }));

  if (naoLi.length || lidas.naoLidas.length) {
    const abertos = linhas(
      await db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
          from mister_aviso
         where situacao = 'aberto' and (tipo = any(${`{${naoLi.join(',')}}`}::text[]) or (tipo = 'conta_nao_chegou' and tenant_id = any(${`{${lidas.naoLidas.join(',')}}`}::uuid[]))) ${daEmpresa('tenant_id')}`),
    );
    fora.push(...(abertos.map((a) => ({ ...a, unidadeId: a.unidadeId ?? null })) as Situacao[]));
  }
  return fora;
}
