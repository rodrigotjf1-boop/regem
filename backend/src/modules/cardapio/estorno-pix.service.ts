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
//      sinal fica fora daqui: o sinal pago DEPOIS do cancelamento entra na fila na própria transação que o confirma
//      (`CardapioService.aprovarPagamento`, FIN-R3-03), e o sinal devolvido aqui vira 'reembolsado'. SEM janela pela data do
//      cancelamento (FIN-R2-19): o cancelamento que chega à nuvem depois de 30 dias entra; o prazo que vale é o do PIX (90
//      dias do pagamento, conferido na volta) — passou dele, vira um caso para uma pessoa devolver à mão;
//   2. PEGA A VEZ (`for update skip locked`; `processando` com prazo — a réplica que caiu no meio devolve a vez em 5 min)
//      e guarda o CARIMBO da vez (`atualizado_em` da pega): toda gravação do resultado confere que a vez ainda é dela
//      (FIN-R2-20). E a vez de CADA item é renovada logo antes de falar com o provedor (FIN-R2-20, rodada 3): no lote, a vez
//      do 2º item podia vencer enquanto o provedor respondia pelo 1º — outra réplica o estornava e esta pedia o 2º estorno;
//   3. pede o estorno TOTAL ao gateway (`CardapioService.reembolsarPagamentoTotal`; o Mercado Pago tem a chave de
//      idempotência `refund-<pagamento>`). Saiu de vez → `feito`. Ficou EM PROCESSAMENTO no provedor (a Rede responde 360,
//      o Mercado Pago `in_process` — FIN-R3-04, rodada 3) → continua `pendente` com o PROTOCOLO em `estorno_id`: a volta
//      confere o desfecho a cada 30 min (`conferirEstorno`), sem pedir de novo; feito fecha, negado volta à fila sem o
//      protocolo, e o que fica sem desfecho por PRAZO_DO_DESFECHO_DIAS vira caso urgente com o protocolo;
//   4. falha → conta a tentativa e devolve à fila; na 3ª, `falhou` e um caso URGENTE na fila do Atendimento — os dois NA
//      MESMA TRANSAÇÃO (FIN-R3-05, rodada 3): o caso que não gravava deixava o estorno esgotado sem aviso; agora, se o caso
//      não grava, o `falhou` também não, e a vez volta em 5 min. Nunca some calado.
export const TENTATIVAS_DO_ESTORNO = 3;
/** Dias que a rotina espera o desfecho de um estorno em processamento antes de passar o caso a uma pessoa (a Rede fecha em D+1). */
export const PRAZO_DO_DESFECHO_DIAS = 3;
const POR_VOLTA = 20;

export type Reembolsador = Pick<CardapioService, 'reembolsarPagamentoTotal' | 'conferirEstorno'>;

const NOME_DO_PROVEDOR: Record<string, string> = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' };
const nomeDo = (provedor: string) => NOME_DO_PROVEDOR[provedor] ?? provedor;
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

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

  /**
   * Pega a vez de até POR_VOLTA estornos: os pendentes (o que espera o desfecho do provedor só a cada 30 min — a condição do
   * pulo no `where`, V84) e os "processando" de uma réplica que caiu há 5 min+.
   */
  private async pegar(): Promise<any[]> {
    return this.linhas(
      await this.db.execute(sql`
        with alvo as (
          select e.id from pedido_estorno e
           where (e.situacao = 'pendente' and (e.estorno_id is null or e.atualizado_em < now() - interval '30 minutes'))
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
                  e.estorno_id as "protocolo", e.criado_em as "pedidoEm",
                  pe.gateway_payment_id as "pagamento", pe.unidade_id as "unidadeId", pe.display_id as "numero",
                  pe.cliente_nome as "cliente", pe.cliente_telefone as "telefone", pe.criado_em as "criadoEm"`),
    );
  }

  /** A condição "a vez ainda é desta volta" (o carimbo da pega; `processando`). */
  private daVez(e: any) {
    return sql`id = ${e.id}::uuid and situacao = 'processando' and atualizado_em = ${e.vez}::timestamptz`;
  }

  /** Renova a vez do item logo antes de falar com o provedor (FIN-R2-20). `false` = outra volta pegou a vez — não chama. */
  private async renovarAVez(e: any): Promise<boolean> {
    const [r] = this.linhas(
      await this.db.execute(sql`update pedido_estorno set atualizado_em = clock_timestamp() where ${this.daVez(e)} returning atualizado_em::text as vez`),
    );
    if (!r) return false;
    e.vez = r.vez;
    return true;
  }

  /** O estorno saiu: `feito` (se a vez ainda é desta volta) e, no sinal de encomenda, o sinal vira 'reembolsado'. */
  private async gravarFeito(e: any, protocolo: string | null, contaTentativa: boolean): Promise<boolean> {
    const r = this.linhas(
      await this.db.execute(sql`
        with f as (
          update pedido_estorno
             set situacao = 'feito', estorno_id = coalesce(${protocolo}, estorno_id), erro = null,
                 tentativas = tentativas + ${contaTentativa ? 1 : 0}, feito_em = clock_timestamp(), atualizado_em = clock_timestamp()
           where ${this.daVez(e)}
          returning id, pedido_id
        ), s as (
          update pedido_externo pe set sinal_status = 'reembolsado'
            from f where pe.id = f.pedido_id and pe.sinal_status = 'reembolso_pendente'
          returning pe.id
        )
        select id from f`),
    );
    return r.length > 0;
  }

  /**
   * Fecha o estorno como `falhou` e abre o caso URGENTE NA MESMA TRANSAÇÃO (FIN-R3-05). `false` = a vez já não era desta volta,
   * ou o caso não gravou (aí nada muda: a vez volta em 5 min e a volta seguinte tenta de novo).
   */
  private async fecharComCaso(e: any, campos: { erro: string; contaTentativa: boolean }, mensagem: string): Promise<boolean> {
    let caso: any = null;
    try {
      caso = await this.db.transaction(async (tx: any) => {
        const fechou = this.linhas(
          await tx.execute(sql`
            update pedido_estorno
               set situacao = 'falhou', erro = ${campos.erro}, tentativas = tentativas + ${campos.contaTentativa ? 1 : 0}, atualizado_em = clock_timestamp()
             where ${this.daVez(e)}
            returning id`),
        );
        if (!fechou.length) return null; // outra volta pegou a vez — ela avisa
        const [c] = this.linhas(
          await tx.execute(sql`
            insert into atendimento_chamado (tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
            values (${e.tenantId}::uuid, ${e.unidadeId}::uuid, 'atendimento', ${e.cliente ?? null}, ${e.telefone ?? null},
                    ${e.numero ?? null}, ${e.pedidoId}::uuid, ${mensagem}, 'urgente')
            returning *`),
        );
        return c;
      });
    } catch (err: any) {
      this.logger.error(`estorno do pedido ${e.pedidoId}: o caso do Atendimento não gravou — o estorno volta à fila em 5 min (${err?.message ?? err})`);
      return false;
    }
    if (!caso) return false;
    this.events?.emit('atendimento.novo', { tenantId: e.tenantId, chamado: caso });
    return true;
  }

  private mensagemDaFalha(e: any, motivo: string, doGateway = true): string {
    const nome = nomeDo(e.provedor);
    return (
      `O estorno do Pix do pedido #${e.numero ?? ''} (${brl(Number(e.valor))}) não saiu: devolva o valor ao cliente pelo app do ${nome}. ` +
      `${doGateway ? `Motivo do ${nome}` : 'Motivo'}: ${motivo}`
    );
  }

  /** Uma volta: enfileira e trata a vez. Devolve o que aconteceu (a rotina anota; o teste confere). */
  async volta(): Promise<{ enfileirados: number; feitos: number; falhas: number; desistiu: number; emProcessamento: number }> {
    const enfileirados = await this.enfileirar();
    const placar = { feitos: 0, falhas: 0, desistiu: 0, emProcessamento: 0 };
    for (const e of await this.pegar()) {
      try {
        await this.tratar(e, placar);
      } catch (err: any) {
        // Erro do banco no meio de um item não para o lote: a vez dele volta em 5 min.
        this.logger.error(`estorno do pedido ${e.pedidoId}: ${err?.message ?? err}`);
      }
    }
    return { enfileirados, ...placar };
  }

  private async tratar(e: any, placar: { feitos: number; falhas: number; desistiu: number; emProcessamento: number }): Promise<void> {
    if (e.protocolo) return this.conferirDesfecho(e, placar);
    // O Pix só devolve até 90 dias depois do pagamento (`common/prazo-estorno-pix.ts`): passou, nem tenta — uma pessoa resolve.
    if (diasDesdeOPagamento(e.criadoEm) > PRAZO_DEVOLUCAO_PIX_DIAS) {
      const motivo = `o Pix só aceita devolução até ${PRAZO_DEVOLUCAO_PIX_DIAS} dias depois do pagamento (regra do Banco Central)`;
      if (await this.fecharComCaso(e, { erro: motivo, contaTentativa: false }, this.mensagemDaFalha(e, motivo, false))) placar.desistiu++;
      return;
    }
    if (!(await this.renovarAVez(e))) {
      this.logger.warn(`estorno do pedido ${e.pedidoId}: outra volta pegou a vez antes do pedido ao provedor — nada pedido aqui`);
      return;
    }
    let r: Awaited<ReturnType<Reembolsador['reembolsarPagamentoTotal']>>;
    try {
      r = await this.cardapio.reembolsarPagamentoTotal(e.tenantId, e.provedor, e.pagamento);
    } catch (err: any) {
      return this.contarFalha(e, String(err?.message ?? err).slice(0, 300), placar);
    }
    const protocolo = r?.id ? String(r.id) : null;
    if (r?.situacao === 'processando' && protocolo) {
      // Em processamento no provedor: guarda o protocolo e confere depois — não é "feito" (FIN-R3-04).
      const gravou = this.linhas(
        await this.db.execute(sql`
          update pedido_estorno
             set situacao = 'pendente', estorno_id = ${protocolo}, erro = null, tentativas = tentativas + 1, atualizado_em = clock_timestamp()
           where ${this.daVez(e)}
          returning id`),
      );
      if (gravou.length) {
        placar.emProcessamento++;
        this.logger.log(`estorno do pedido ${e.pedidoId} em processamento no ${nomeDo(e.provedor)} (protocolo ${protocolo}): confere o desfecho depois`);
      }
      return;
    }
    if (!(await this.gravarFeito(e, protocolo, true))) {
      // A vez passou a outra volta enquanto o gateway respondia: ela é quem grava (o gateway confere o já devolvido).
      this.logger.warn(`estorno do pedido ${e.pedidoId}: a resposta chegou depois de outra volta pegar a vez — nada gravado aqui`);
      return;
    }
    placar.feitos++;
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
  }

  /** A falha do pedido de estorno: conta a tentativa e devolve à fila; na última, `falhou` + caso urgente (juntos). */
  private async contarFalha(e: any, motivo: string, placar: { falhas: number; desistiu: number }): Promise<void> {
    const ultima = Number(e.tentativas) + 1 >= TENTATIVAS_DO_ESTORNO;
    if (ultima) {
      if (await this.fecharComCaso(e, { erro: motivo, contaTentativa: true }, this.mensagemDaFalha(e, motivo))) placar.desistiu++;
    } else {
      const gravou = this.linhas(
        await this.db.execute(sql`
          update pedido_estorno set situacao = 'pendente', erro = ${motivo}, tentativas = tentativas + 1, atualizado_em = clock_timestamp()
           where ${this.daVez(e)}
          returning id`),
      );
      if (!gravou.length) {
        // A resposta atrasada de uma volta que perdeu a vez não reabre o estorno que a outra já fez (FIN-R2-20).
        this.logger.warn(`estorno do pedido ${e.pedidoId}: falha chegou depois de outra volta pegar a vez — ignorada (${motivo})`);
        return;
      }
      placar.falhas++;
    }
    this.logger.warn(`estorno do pedido ${e.pedidoId} falhou (tentativa ${Number(e.tentativas) + 1}/${TENTATIVAS_DO_ESTORNO}): ${motivo}`);
  }

  /** O estorno em processamento: confere o desfecho pelo protocolo (FIN-R3-04). */
  private async conferirDesfecho(e: any, placar: { feitos: number; falhas: number; desistiu: number; emProcessamento: number }): Promise<void> {
    let desfecho: 'feito' | 'processando' | 'negado' = 'processando';
    try {
      desfecho = await this.cardapio.conferirEstorno(e.tenantId, e.provedor, e.pagamento, String(e.protocolo));
    } catch (err: any) {
      this.logger.warn(`estorno do pedido ${e.pedidoId}: a conferência do desfecho falhou — confere na próxima (${err?.message ?? err})`);
    }
    const nome = nomeDo(e.provedor);
    if (desfecho === 'feito') {
      if (await this.gravarFeito(e, null, false)) {
        placar.feitos++;
        this.logger.log(`estorno feito (desfecho do ${nome}): pedido ${e.pedidoId}, protocolo ${e.protocolo}`);
      }
      return;
    }
    if (desfecho === 'negado') {
      // O provedor negou a devolução: a tentativa (já contada no pedido) falhou — volta à fila sem o protocolo, ou fecha com o caso.
      const motivo = `o ${nome} negou a devolução (protocolo ${e.protocolo})`;
      if (Number(e.tentativas) >= TENTATIVAS_DO_ESTORNO) {
        if (await this.fecharComCaso(e, { erro: motivo, contaTentativa: false }, this.mensagemDaFalha(e, motivo))) placar.desistiu++;
        return;
      }
      const voltou = this.linhas(
        await this.db.execute(sql`
          update pedido_estorno set situacao = 'pendente', estorno_id = null, erro = ${motivo}, atualizado_em = clock_timestamp()
           where ${this.daVez(e)}
          returning id`),
      );
      if (voltou.length) placar.falhas++;
      return;
    }
    // Ainda em processamento. Passou do prazo: uma pessoa confere no portal do provedor (com o protocolo).
    const dias = (Date.now() - new Date(e.pedidoEm).getTime()) / 86_400_000;
    if (dias > PRAZO_DO_DESFECHO_DIAS) {
      const mensagem =
        `O estorno do Pix do pedido #${e.numero ?? ''} (${brl(Number(e.valor))}) foi pedido à ${nome}, mas ela não confirmou a devolução em ` +
        `${PRAZO_DO_DESFECHO_DIAS} dias: confira no portal da ${nome} se o dinheiro voltou ao cliente e, se não voltou, devolva pelo app da ${nome}. ` +
        `Protocolo da devolução: ${e.protocolo}`;
      const erro = `sem o desfecho do ${nome} em ${PRAZO_DO_DESFECHO_DIAS} dias (protocolo ${e.protocolo})`;
      if (await this.fecharComCaso(e, { erro, contaTentativa: false }, mensagem)) placar.desistiu++;
      return;
    }
    const devolveu = this.linhas(
      await this.db.execute(sql`update pedido_estorno set situacao = 'pendente', atualizado_em = clock_timestamp() where ${this.daVez(e)} returning id`),
    );
    if (devolveu.length) placar.emProcessamento++;
  }

  /**
   * O estorno saiu, mas voltou MENOS que o pago (o gateway ficou com a tarifa — ERR-472): um caso na fila do Atendimento
   * (prioridade normal, sem urgência: o cliente já recebeu quase tudo), para a loja decidir se devolve a diferença.
   */
  private async avisarDiferenca(e: any, devolvido: number): Promise<void> {
    const nome = nomeDo(e.provedor);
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
}
