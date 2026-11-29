import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { GATEWAYS_DO_PIX, PRAZO_DEVOLUCAO_PIX_DIAS, diasDesdeOPagamento } from '../../common/prazo-estorno-pix';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ESTORNO DO PIX NO CANCELAMENTO (mig 372, 06/11/2026 — o dono cancelou um pedido pago por Pix e o dinheiro não voltou).
// Só na NUVEM (o token do gateway mora lá; o cancelamento feito no servidor da loja chega pelo sincronismo do pedido). A
// cada volta:
//   1. ENFILEIRA: todo pedido cancelado que foi pago online (Pix aprovado pelo Mercado Pago, PagBank ou Rede) e ainda não
//      tem linha em `pedido_estorno` ganha uma (`pendente`) — uma consulta só, para todas as empresas, com a condição
//      inteira no `where` (LIC-527) e pelo índice parcial; `pedido_id` único (duas réplicas, uma linha). Encomenda com
//      sinal fica fora (o sinal tem o caminho dele, `reembolsarSinal`). SEM janela pela data do cancelamento (FIN-R2-19,
//      auditoria do Financeiro, 29/11/2026): o cancelamento feito no servidor da loja chega à nuvem pelo sincronismo e
//      pode chegar DEPOIS de 30 dias (a loja ficou sem internet) com o `cancelado_em` antigo — ficava fora da fila para
//      sempre, sem estorno nem aviso. O prazo que vale é o do PIX (90 dias do pagamento, conferido na volta): passou dele,
//      a linha entra e vira um caso para uma pessoa devolver à mão. Em 29/11 não havia cancelado pago sem linha na nuvem;
//   2. PEGA A VEZ (`for update skip locked`; `processando` com prazo — a réplica que caiu no meio devolve a vez em 5 min)
//      e guarda o CARIMBO da vez (`atualizado_em` da pega): toda gravação do resultado confere que a vez ainda é dela
//      (FIN-R2-20: a resposta atrasada de uma réplica que perdeu a vez — erro de transporte — devolvia a 'pendente' o
//      estorno que a outra já tinha feito, e a volta seguinte pedia de novo ao gateway). `feito` não sai mais;
//      e pede o estorno TOTAL ao gateway (`CardapioService.reembolsarPagamentoTotal`; o Mercado Pago ainda tem a chave de
//      idempotência `refund-<pagamento>`: a 2ª tentativa do mesmo estorno não devolve duas vezes);
//   3. `feito` com o id do estorno; falha → conta a tentativa e devolve à fila; na 3ª, `falhou` e um caso URGENTE na fila do
//      Atendimento: "devolva à mão" (com o motivo). Nunca some calado.
export const TENTATIVAS_DO_ESTORNO = 3;
const POR_VOLTA = 20;

export type Reembolsador = Pick<CardapioService, 'reembolsarPagamentoTotal'>;

@Injectable()
export class EstornoPixService {
  private readonly logger = new Logger('EstornoPix');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(CardapioService) private readonly cardapio: Reembolsador,
    // O caso novo aparece na fila na hora (o sino). Opcional: os testes montam sem.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private linhas(r: any): any[] {
    return (r?.rows ?? r) as any[];
  }

  /** Os cancelados pagos online sem linha de estorno ganham uma (`pendente`). Devolve quantas entraram. */
  async enfileirar(): Promise<number> {
    const r = this.linhas(
      await this.db.execute(sql`
        insert into pedido_estorno (tenant_id, pedido_id, provedor, valor)
        -- O valor do pagamento do PEDIDO: o total menos o item posto depois pelo Pix do adicional (mig 373), que tem o
        -- pagamento (e o estorno) dele (adicional-pix.service.ts).
        select pe.tenant_id, pe.id, pe.gateway_provider,
               pe.total - coalesce((select sum(a.valor) from pedido_adicional_pix a
                                     where a.pedido_id = pe.id and a.aplicado_em is not null), 0)
          from pedido_externo pe
         where pe.status = 'cancelado' and pe.pago and pe.status_pagamento = 'aprovado' and pe.gateway_payment_id is not null
           and pe.gateway_provider in (${sql.join(GATEWAYS_DO_PIX.map((g) => sql`${g}`), sql`, `)})
           and pe.sinal_status is null
           and not exists (select 1 from pedido_estorno e where e.pedido_id = pe.id)
         order by pe.cancelado_em
         limit ${POR_VOLTA}
        on conflict (pedido_id) do nothing
        returning id`),
    );
    return r.length;
  }

  /** Pega a vez de até POR_VOLTA estornos (os pendentes e os "processando" de uma réplica que caiu há 5 min+). */
  private async pegar(): Promise<any[]> {
    return this.linhas(
      await this.db.execute(sql`
        with alvo as (
          select e.id from pedido_estorno e
           where e.situacao = 'pendente'
              or (e.situacao = 'processando' and e.atualizado_em < now() - interval '5 minutes')
           order by e.atualizado_em
           limit ${POR_VOLTA}
           for update skip locked
        )
        update pedido_estorno e
           set situacao = 'processando', atualizado_em = clock_timestamp()
          from alvo, pedido_externo pe
         where e.id = alvo.id and pe.id = e.pedido_id
        returning e.id, e.atualizado_em::text as "vez", e.tenant_id as "tenantId", e.pedido_id as "pedidoId", e.provedor, e.valor, e.tentativas,
                  pe.gateway_payment_id as "pagamento", pe.unidade_id as "unidadeId", pe.display_id as "numero",
                  pe.cliente_nome as "cliente", pe.cliente_telefone as "telefone", pe.criado_em as "criadoEm"`),
    );
  }

  /** Uma volta: enfileira e trata a vez. Devolve o que aconteceu (a rotina anota; o teste confere). */
  async volta(): Promise<{ enfileirados: number; feitos: number; falhas: number; desistiu: number }> {
    const enfileirados = await this.enfileirar();
    let feitos = 0;
    let falhas = 0;
    let desistiu = 0;
    for (const e of await this.pegar()) {
      // A vez ainda é desta volta? (o carimbo da pega; `processando` — o `feito` e o `falhou` não mudam mais).
      const daVez = sql`id = ${e.id}::uuid and situacao = 'processando' and atualizado_em = ${e.vez}::timestamptz`;
      // O Pix só devolve até 90 dias depois do pagamento (`common/prazo-estorno-pix.ts`): passou, nem tenta — uma pessoa resolve.
      if (diasDesdeOPagamento(e.criadoEm) > PRAZO_DEVOLUCAO_PIX_DIAS) {
        const motivo = `o Pix só aceita devolução até ${PRAZO_DEVOLUCAO_PIX_DIAS} dias depois do pagamento (regra do Banco Central)`;
        const fechou = this.linhas(
          await this.db.execute(sql`
            update pedido_estorno set situacao = 'falhou', erro = ${motivo}, atualizado_em = clock_timestamp() where ${daVez} returning id`),
        );
        if (!fechou.length) continue; // outra volta pegou a vez — ela avisa
        desistiu++;
        await this.avisarALoja(e, motivo, false);
        continue;
      }
      try {
        const r = await this.cardapio.reembolsarPagamentoTotal(e.tenantId, e.provedor, e.pagamento);
        const gravou = this.linhas(
          await this.db.execute(sql`
            update pedido_estorno
               set situacao = 'feito', estorno_id = ${r?.id ? String(r.id) : null}, erro = null, tentativas = tentativas + 1,
                   feito_em = clock_timestamp(), atualizado_em = clock_timestamp()
             where ${daVez}
            returning id`),
        );
        if (!gravou.length) {
          // A vez passou a outra volta enquanto o gateway respondia: ela é quem grava (o gateway confere o já devolvido).
          this.logger.warn(`estorno do pedido ${e.pedidoId}: a resposta chegou depois de outra volta pegar a vez — nada gravado aqui`);
          continue;
        }
        feitos++;
        this.logger.log(
          `estorno feito: pedido ${e.pedidoId} (${e.provedor}, R$ ${Number(e.valor).toFixed(2)}` +
            `${r?.devolvido != null ? `; voltou ao cliente R$ ${Number(r.devolvido).toFixed(2)}` : ''})`,
        );
        // Voltou MENOS que o pago (ERR-472: o gateway ficou com a tarifa): a loja fica sabendo e decide se devolve a diferença.
        if (r?.devolvido != null && Number(r.devolvido) + 0.005 < Number(e.valor)) {
          await this.avisarDiferenca(e, Number(r.devolvido)).catch((x: any) =>
            this.logger.warn(`aviso da diferença do estorno do pedido ${e.pedidoId}: ${x?.message ?? x}`),
          );
        }
      } catch (err: any) {
        const motivo = String(err?.message ?? err).slice(0, 300);
        const ultima = Number(e.tentativas) + 1 >= TENTATIVAS_DO_ESTORNO;
        const gravou = this.linhas(
          await this.db.execute(sql`
            update pedido_estorno
               set situacao = ${ultima ? 'falhou' : 'pendente'}, erro = ${motivo}, tentativas = tentativas + 1,
                   atualizado_em = clock_timestamp()
             where ${daVez}
            returning id`),
        );
        if (!gravou.length) {
          // A resposta atrasada de uma volta que perdeu a vez não reabre o estorno que a outra já fez (FIN-R2-20).
          this.logger.warn(`estorno do pedido ${e.pedidoId}: falha chegou depois de outra volta pegar a vez — ignorada (${motivo})`);
          continue;
        }
        if (ultima) {
          desistiu++;
          await this.avisarALoja(e, motivo);
        } else falhas++;
        this.logger.warn(`estorno do pedido ${e.pedidoId} falhou (tentativa ${Number(e.tentativas) + 1}/${TENTATIVAS_DO_ESTORNO}): ${motivo}`);
      }
    }
    return { enfileirados, feitos, falhas, desistiu };
  }

  /**
   * O estorno saiu, mas voltou MENOS que o pago (o gateway ficou com a tarifa — ERR-472): um caso na fila do Atendimento
   * (prioridade normal, sem urgência: o cliente já recebeu quase tudo), para a loja decidir se devolve a diferença.
   */
  private async avisarDiferenca(e: any, devolvido: number): Promise<void> {
    const nome = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' }[e.provedor as string] ?? e.provedor;
    const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const diferenca = Math.round((Number(e.valor) - devolvido) * 100) / 100;
    const mensagem =
      `O estorno do Pix do pedido #${e.numero ?? ''} saiu, mas o ${nome} devolveu ${brl(devolvido)} dos ${brl(Number(e.valor))} ` +
      `pagos: a diferença de ${brl(diferenca)} (a tarifa do ${nome}) não voltou ao cliente. Se quiser, devolva a diferença pelo app do ${nome}.`;
    const [caso] = this.linhas(
      await this.db.execute(sql`
        insert into atendimento_chamado (tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
        values (${e.tenantId}::uuid, ${e.unidadeId}::uuid, 'atendimento', ${e.cliente ?? null}, ${e.telefone ?? null},
                ${e.numero ?? null}, ${e.pedidoId}::uuid, ${mensagem}, 'normal')
        returning *`),
    );
    if (caso) this.events?.emit('atendimento.novo', { tenantId: e.tenantId, chamado: caso });
  }

  /** A 3ª falha: um caso URGENTE na fila do Atendimento — a loja devolve à mão. */
  private async avisarALoja(e: any, motivo: string, doGateway = true): Promise<void> {
    const nome = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' }[e.provedor as string] ?? e.provedor;
    const valor = Number(e.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const mensagem =
      `O estorno do Pix do pedido #${e.numero ?? ''} (${valor}) não saiu: devolva o valor ao cliente pelo app do ${nome}. ` +
      `${doGateway ? `Motivo do ${nome}` : 'Motivo'}: ${motivo}`;
    const [caso] = this.linhas(
      await this.db.execute(sql`
        insert into atendimento_chamado (tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
        values (${e.tenantId}::uuid, ${e.unidadeId}::uuid, 'atendimento', ${e.cliente ?? null}, ${e.telefone ?? null},
                ${e.numero ?? null}, ${e.pedidoId}::uuid, ${mensagem}, 'urgente')
        returning *`),
    );
    if (caso) this.events?.emit('atendimento.novo', { tenantId: e.tenantId, chamado: caso });
  }
}
