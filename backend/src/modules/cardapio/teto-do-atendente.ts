/* eslint-disable @typescript-eslint/no-explicit-any */
import { type SQL, sql } from 'drizzle-orm';
import { sqlChaveTelefone } from '../../common/telefone-chave';
import { JUSTIFICATIVA_DO_CPF } from '../fiscal/troca-da-nota';

// O TETO DO QUE O ATENDENTE FAZ SOZINHO COM DINHEIRO E NOTA (AG5 do plano dos agentes; Q12 do
// `docs/plano-atendente-qualidade.md`): "teto de devoluções por dia e por cliente, e limite por dia na troca de nota. Passou do
// limite, o caso vai para a equipe". O cliente nunca fica sem saída: quem passa a decidir é uma pessoa da loja.
//
// Conta o que foi FEITO, lido do banco (nenhum contador à parte para desencontrar):
//   • devoluções no Pix = os pedidos que o atendente cancelou a pedido do cliente, pagos no Pix, e os itens que ele tirou
//     devolvendo no Pix. O que a equipe cancela ou devolve não conta;
//   • trocas de nota = as notas canceladas para sair de novo com o CPF, sem ninguém da equipe como autor.
// A janela são as últimas 24 horas, e não o dia do calendário: meia-noite não zera a conta no meio do turno.

export const HORAS_DO_TETO = 24;

/** Quantas vezes o atendente faz sozinho em 24 horas: para o mesmo cliente e na loja inteira. */
export const TETO_DO_ATENDENTE = {
  devolucoes: { cliente: 2, loja: 10 },
  trocasDeNota: { cliente: 2, loja: 10 },
} as const;

export type OQueTemTeto = keyof typeof TETO_DO_ATENDENTE;
export type Feitas = { cliente: number; loja: number };

const O_QUE_FEZ: Record<OQueTemTeto, (n: number) => string> = {
  devolucoes: (n) => `${n} ${n === 1 ? 'devolução' : 'devoluções'} no Pix`,
  trocasDeNota: (n) => `${n} ${n === 1 ? 'troca' : 'trocas'} de nota`,
};

/** Por que a próxima é com a equipe — o texto que a EQUIPE lê no caso. `null` = o atendente ainda pode. */
export function motivoDoTeto(oQue: OQueTemTeto, feitas: Feitas): string | null {
  const teto = TETO_DO_ATENDENTE[oQue];
  const fim = `em ${HORAS_DO_TETO} horas, o limite dele: a próxima é com a equipe`;
  if (feitas.cliente >= teto.cliente) return `o atendente já fez ${O_QUE_FEZ[oQue](feitas.cliente)} para este cliente ${fim}`;
  if (feitas.loja >= teto.loja) return `o atendente já fez ${O_QUE_FEZ[oQue](feitas.loja)} na loja ${fim}`;
  return null;
}

/** Não deu para contar: dinheiro e nota não seguem sem a conferência. */
export const TETO_NAO_LIDO = 'não deu para conferir o limite do atendente: esta é com a equipe';

type DeQuem = { tenantId: string; unidadeId: string | null; chave: string; clienteId: string | null };

const desde = sql`now() - make_interval(hours => ${HORAS_DO_TETO}::int)`;
/** Da loja ou sem loja (V4); sem a loja do pedido, a empresa inteira. */
const daLoja = (coluna: SQL, unidadeId: string | null) => sql`(${unidadeId}::uuid is null or ${coluna} is null or ${coluna} = ${unidadeId}::uuid)`;
/** O pedido é deste cliente: o telefone da conversa ou o cadastro dele. */
const doCliente = (d: DeQuem) =>
  sql`coalesce(${sqlChaveTelefone(sql`pe.cliente_telefone`)} = ${d.chave}::text or pe.cliente_id = ${d.clienteId}::uuid, false)`;

async function contar(db: any, linhas: SQL): Promise<Feitas> {
  const r: any = await db.execute(sql`
    select count(*)::int as loja, (count(*) filter (where x.do_cliente))::int as cliente from (${linhas}) x`);
  const [c] = r?.rows ?? r ?? [];
  return { cliente: Number(c?.cliente ?? 0), loja: Number(c?.loja ?? 0) };
}

/** As devoluções no Pix que o atendente fez sozinho na janela. */
export function devolucoesDoAtendente(db: any, d: DeQuem): Promise<Feitas> {
  return contar(
    db,
    sql`
      select ${doCliente(d)} as do_cliente
        from pedido_externo pe
       where pe.status = 'cancelado' and pe.pago and pe.status_pagamento = 'aprovado' and pe.gateway_payment_id is not null
         and pe.cancelado_em > ${desde}
         and pe.tenant_id = ${d.tenantId}::uuid and ${daLoja(sql`pe.unidade_id`, d.unidadeId)}
         and pe.motivo_cancelamento ilike 'cancelado pelo cliente%'
      union all
      select ${doCliente(d)} as do_cliente
        from pedido_alteracao a
        join pedido_externo pe on pe.id = a.pedido_id and pe.tenant_id = a.tenant_id
       where a.situacao = 'aplicada' and (a.pedido ->> 'devolverNoPix') is not null
         and a.created_at > ${desde}
         and a.tenant_id = ${d.tenantId}::uuid and ${daLoja(sql`pe.unidade_id`, d.unidadeId)}
         and a.origem = 'robo'`,
  );
}

/** As notas que o atendente trocou sozinho na janela, para pôr o CPF. */
export function trocasDeNotaDoAtendente(db: any, d: DeQuem): Promise<Feitas> {
  return contar(
    db,
    sql`
      select ${doCliente(d)} as do_cliente
        from nota_fiscal n
        left join pedido_externo pe on pe.tenant_id = n.tenant_id and pe.comanda_id = n.comanda_id
       where n.tenant_id = ${d.tenantId}::uuid and n.status = 'cancelada' and n.cancelada_em > ${desde}
         and n.justificativa_cancelamento = ${JUSTIFICATIVA_DO_CPF} and n.cancelada_por_id is null
         and ${daLoja(sql`n.unidade_id`, d.unidadeId)}`,
  );
}
