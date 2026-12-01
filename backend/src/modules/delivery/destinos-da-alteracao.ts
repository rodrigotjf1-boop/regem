import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DESTINOS DA VIA "PEDIDO ALTERADO" (mig 362, decisão 5A do mockup `regem-alteracao-pedido.html`: "cada impressora que já
// imprimiu o pedido recebe de novo a via DELA"). Fica fora daqui o que a sessão do atendente também mexe em `delivery.service.ts`
// (`imprimirViasDaAlteracao`): a regra de QUEM já imprimiu, numa função só, com teste.

/**
 * As impressoras que tinham a via do pedido ANTES da alteração, por tipo de via (produção ou cliente).
 *  • Fora a que FALHOU (`erro` — IMP-R1-30 da auditoria da Impressão, rodada 2): ali a via antiga não saiu.
 *  • Fora a que o OPERADOR DISPENSOU na fila antiga (`descartado`, "Descartar" da estação — `decidirRetidos`; IMP-R1-30, rodada 4,
 *    30/11/2026): antes a via alterada ia a uma impressora cujo cupom original fora descartado, e saía lá um pedido que ninguém
 *    ia fazer.
 *  • A que AINDA vai sair (pendente, enviando, retida na fila antiga sem decisão) continua: a via antiga ainda sai lá.
 */
export async function destinosDaAlteracao(
  db: any,
  tenantId: string,
  comandaId: string,
  agora: Date,
): Promise<{ equipamento: string; via: string }[]> {
  const r: any = await db.execute(sql`
    select distinct equipamento_id::text as equipamento, via
      from impressao_job
     where tenant_id = ${tenantId} and comanda_id = ${comandaId} and equipamento_id is not null
       and via in ('producao', 'cliente') and status not in ('erro', 'descartado')
       and criado_em < ${agora.toISOString()}::timestamptz`);
  return (r.rows ?? r) as { equipamento: string; via: string }[];
}

/**
 * As vias da COZINHA do pedido alterado entram na MESMA gravação da via do caixa (`junto` da `materializarCupomCaixa` →
 * `enfileirarViaCliente`) — IMP-R1-31 da auditoria da Impressão, rodada 4 (30/11/2026): antes a cozinha era gravada numa operação
 * anterior, e a falha da via do caixa/entregador deixava a produção alterada e NENHUMA via do cliente (a chamada registrava a
 * exceção e o histórico ficava sem vias). Agora as duas entram juntas, ou nenhuma (a exceção sobe como antes). Quando a via do
 * caixa não chega a gravar (venda não fechada, sem impressora, loja que imprime pelo servidor), a cozinha sai sozinha, como
 * sempre. Devolve as da cozinha que saíram, para o histórico.
 */
export async function gravarJuntoComOCaixa(
  db: any,
  tabela: any,
  junto: { equipamentoId?: string | null }[],
  resDoCaixa: any,
): Promise<{ impressora: string; via: string }[]> {
  if (!junto.length) return [];
  if (!resDoCaixa?.juntoGravado) await db.insert(tabela).values(junto);
  return junto.map((j) => ({ impressora: j.equipamentoId as string, via: 'producao' }));
}
