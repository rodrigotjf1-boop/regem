import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  GATEWAYS_DO_PIX,
  PRAZO_DEVOLUCAO_PIX_DIAS,
  PRAZO_DO_DESFECHO_DIAS,
  RELER_A_CONFIRMACAO_MIN,
  A_CONFIRMAR_DO_ESTORNO,
  TENTATIVAS_DO_ESTORNO_DO_PIX,
  diasDesdeOPagamento,
  mensagemEstornoAConfirmar,
  mensagemEstornoConfirmado,
  mensagemEstornoNaoSaiu,
  emReais,
  mensagemSemDesfecho,
} from '../../common/prazo-estorno-pix';
import { CardapioService } from './cardapio.service';
import { uuidDeChave } from '../../common/id-deterministico';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ESTORNO DO PIX NO CANCELAMENTO (mig 372, 06/11/2026 — o dono cancelou um pedido pago por Pix e o dinheiro não voltou).
// Só na NUVEM (o token do gateway mora lá; o cancelamento feito no servidor da loja chega pelo sincronismo do pedido). A
// cada volta:
//   1. ENFILEIRA: todo pedido cancelado que foi pago online (Pix aprovado pelo Mercado Pago, PagBank ou Rede) e ainda não
//      tem linha em `pedido_estorno` ganha uma (`pendente`) — uma consulta só, para todas as empresas, com a condição
//      inteira no `where` (LIC-527) e pelo índice parcial; `pedido_id` único (duas réplicas, uma linha). Encomenda com
//      sinal fica fora daqui: o sinal pago DEPOIS do cancelamento entra na fila na própria transação que o confirma
//      (`CardapioService.aprovarPagamento`, FIN-R3-03), e o sinal devolvido aqui vira 'reembolsado'. Desde 02/01/2027, também a
//      VENDA CANCELADA de um pedido já concluído (Cupons e Delivery › Cupons): o pedido segue "concluído" e quem diz é a venda.
//      Antes, ninguém devolvia esse Pix. SEM janela pela data do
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
//   5. sem resposta NENHUMA no fim (FIN-R5-04, rodada 6): o pedido de estorno falhou e as consultas também — o estorno fica A
//      CONFIRMAR (`pendente`, `tentativas` ≥ TENTATIVAS_DO_ESTORNO + 2, sem protocolo), com um caso URGENTE que manda conferir antes
//      de devolver à mão. Daí em diante a volta só LÊ (`estornoJaFeito`, a cada 5 min — nunca pede de novo): saiu → `feito` e o
//      caso "Confirmado: não devolva à mão"; não saiu → `falhou` e o caso "Confirmado: NÃO saiu".
export const TENTATIVAS_DO_ESTORNO = TENTATIVAS_DO_ESTORNO_DO_PIX;
/** A marca do estorno A CONFIRMAR: a contagem passou das tentativas e das voltas da consulta (FIN-R5-04, rodada 6). */
const A_CONFIRMAR = A_CONFIRMAR_DO_ESTORNO;
const aConfirmar = (e: any) => !e.protocolo && Number(e.tentativas) >= A_CONFIRMAR;
/** Dias que a rotina espera o desfecho de um estorno em processamento antes de passar o caso a uma pessoa (`common/prazo-estorno-pix.ts`). */
export { PRAZO_DO_DESFECHO_DIAS };
const POR_VOLTA = 20;
/** De quanto em quanto tempo a rotina procura a venda cancelada de pedido já concluído (caso raro: não precisa ser a cada minuto). */
const PROCURAR_DEVOLVIDAS_MS = 5 * 60_000;

export type Reembolsador = Pick<CardapioService, 'reembolsarPagamentoTotal' | 'conferirEstorno' | 'estornoJaFeito' | 'valorDevolvido'>;

const NOME_DO_PROVEDOR: Record<string, string> = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' };
const nomeDo = (provedor: string) => NOME_DO_PROVEDOR[provedor] ?? provedor;
/** "o Mercado Pago" / "a Rede": o artigo segue o gateway. */
export const artigoDo = (provedor: string) => (provedor === 'rede' ? { o: 'a', do: 'da' } : { o: 'o', do: 'do' });
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** O filtro de empresa das leituras da volta: só nos testes (`soDaEmpresa`); vazio = todas as empresas, como a rotina roda. */
const daEmpresa = (coluna: SQL, tenantId?: string) => (tenantId ? sql`and ${coluna} = ${tenantId}::uuid` : sql``);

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

  /**
   * Os cancelados pagos online sem linha de estorno ganham uma (`pendente`). Devolve quantas entraram.
   * `soDaEmpresa` (aqui e em `volta`, `conferirValores` e `avisarDiferencas`) existe SÓ para os testes: no CI os arquivos de teste
   * dividem o banco (V72) — sem ele, a volta de uma spec pega as linhas das outras, os 20 do lote podem ser todos de outra empresa
   * (V84) e o pedido que outra spec apaga no meio derruba o `enfileirar` (a chave estrangeira). A rotina chama sem ele: todas as empresas.
   */
  async enfileirar(soDaEmpresa?: string): Promise<number> {
    let n = await this.porNaFila(sql`from pedido_externo pe where pe.status = 'cancelado'`, sql`pe.cancelado_em`, soDaEmpresa);
    // A VENDA CANCELADA DE UM PEDIDO JÁ CONCLUÍDO (pedido do dono, 02/01/2027). O pedido com mais de 90 dias fica fora: o Pix não volta
    // mais, e a loja nem consegue cancelar a venda dele. Pelo `idx_pedido_gateway` (só os pagos por gateway) e a venda pela chave.
    if (soDaEmpresa || Date.now() - this.devolvidasLidasEm >= PROCURAR_DEVOLVIDAS_MS) {
      n += await this.porNaFila(
        sql`from pedido_externo pe join comanda c on c.id = pe.comanda_id and c.tenant_id = pe.tenant_id
             where pe.status = 'concluido' and c.status = 'cancelada' and pe.criado_em > now() - make_interval(days => ${PRAZO_DEVOLUCAO_PIX_DIAS})`,
        sql`c.cancelada_em`,
        soDaEmpresa,
      );
      this.devolvidasLidasEm = Date.now();
    }
    return n;
  }
  private devolvidasLidasEm = 0;

  /** Os pedidos de `deOnde` pagos no Pix online e sem linha de estorno ganham uma. */
  private async porNaFila(deOnde: SQL, ordem: SQL, soDaEmpresa?: string): Promise<number> {
    const r = this.linhas(
      await this.db.execute(sql`
        insert into pedido_estorno (tenant_id, pedido_id, provedor, valor)
        -- O valor do pagamento do PEDIDO: o total menos o item posto depois pelo Pix do adicional (mig 373), que tem o
        -- pagamento (e o estorno) dele (adicional-pix.service.ts).
        select pe.tenant_id, pe.id, pe.gateway_provider,
               pe.total - coalesce((select sum(a.valor) from pedido_adicional_pix a
                                     where a.pedido_id = pe.id and a.aplicado_em is not null), 0)
          ${deOnde}
           and pe.pago and pe.status_pagamento = 'aprovado' and pe.gateway_payment_id is not null
           and pe.gateway_provider in (${sql.join(GATEWAYS_DO_PIX.map((g) => sql`${g}`), sql`, `)})
           and pe.sinal_status is null
           and not exists (select 1 from pedido_estorno e where e.pedido_id = pe.id)
           ${daEmpresa(sql`pe.tenant_id`, soDaEmpresa)}
         order by ${ordem}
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
  private async pegar(soDaEmpresa?: string): Promise<any[]> {
    return this.linhas(
      await this.db.execute(sql`
        with alvo as (
          select e.id from pedido_estorno e
           where ((e.situacao = 'pendente'
                   and ((e.estorno_id is null and e.tentativas < ${A_CONFIRMAR})
                        -- o estorno A CONFIRMAR (FIN-R5-04): só a leitura, a cada RELER_A_CONFIRMACAO_MIN
                        or (e.estorno_id is null and e.atualizado_em < now() - make_interval(mins => ${RELER_A_CONFIRMACAO_MIN}))
                        or e.atualizado_em < now() - interval '30 minutes'))
               or (e.situacao = 'processando' and e.atualizado_em < now() - interval '5 minutes'))
             -- A devolução PARCIAL do mesmo pedido ainda aberta (o item tirado do pedido pago — mig 557, EP-7): o estorno total espera
             -- o desfecho dela e depois pede só o resto (o gateway lê o já devolvido; na Rede, a soma das parciais feitas abaixo).
             and not exists (select 1 from pedido_devolucao_pix d where d.pedido_id = e.pedido_id and d.situacao in ('pendente', 'processando'))
             ${daEmpresa(sql`e.tenant_id`, soDaEmpresa)}
           order by e.atualizado_em
           limit ${POR_VOLTA}
           for update skip locked
        )
        update pedido_estorno e
           set situacao = 'processando', atualizado_em = clock_timestamp()
          from alvo, pedido_externo pe
         where e.id = alvo.id and pe.id = e.pedido_id
        returning e.id, e.atualizado_em::text as "vez", e.tenant_id as "tenantId", e.pedido_id as "pedidoId", e.provedor, e.valor, e.tentativas,
                  e.estorno_id as "protocolo", e.protocolo_em as "protocoloEm", e.criado_em as "pedidoEm",
                  pe.gateway_payment_id as "pagamento", pe.unidade_id as "unidadeId", pe.display_id as "numero",
                  pe.cliente_nome as "cliente", pe.cliente_telefone as "telefone", pe.criado_em as "criadoEm",
                  (select coalesce(sum(d.valor), 0) from pedido_devolucao_pix d where d.pedido_id = e.pedido_id and d.situacao = 'feito')
                    as "jaDevolvido"`),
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
  private async gravarFeito(e: any, protocolo: string | null, contaTentativa: boolean, devolvido: number | null, ex: any = this.db): Promise<boolean> {
    const r = this.linhas(
      await ex.execute(sql`
        with f as (
          update pedido_estorno
             set situacao = 'feito', estorno_id = coalesce(${protocolo}, estorno_id), erro = null, devolvido = ${devolvido},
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
  private async fecharComCaso(
    e: any,
    campos: { erro: string; contaTentativa: boolean; situacao?: 'falhou' | 'pendente'; casoId?: string },
    mensagem: string,
  ): Promise<boolean> {
    let r: { caso: any } | null = null;
    try {
      r = await this.db.transaction(async (tx: any) => {
        const fechou = this.linhas(
          await tx.execute(sql`
            update pedido_estorno
               set situacao = ${campos.situacao ?? 'falhou'}, erro = ${campos.erro}, tentativas = tentativas + ${campos.contaTentativa ? 1 : 0},
                   atualizado_em = clock_timestamp()
             where ${this.daVez(e)}
            returning id`),
        );
        if (!fechou.length) return null; // outra volta pegou a vez — ela avisa
        // Com `casoId` (o caso "a confirmar" — FIN-R5-04): um só por estorno, mesmo reprocessado.
        const [c] = this.linhas(
          await tx.execute(sql`
            insert into atendimento_chamado (id, tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
            values (coalesce(${campos.casoId ?? null}::uuid, gen_random_uuid()), ${e.tenantId}::uuid, ${e.unidadeId}::uuid, 'atendimento', ${e.cliente ?? null}, ${e.telefone ?? null},
                    ${e.numero ?? null}, ${e.pedidoId}::uuid, ${mensagem}, 'urgente')
            on conflict (id) do nothing
            returning *`),
        );
        return { caso: c ?? null };
      });
    } catch (err: any) {
      this.logger.error(`estorno do pedido ${e.pedidoId}: o caso do Atendimento não gravou — o estorno volta à fila em 5 min (${err?.message ?? err})`);
      return false;
    }
    if (!r) return false;
    if (r.caso) this.events?.emit('atendimento.novo', { tenantId: e.tenantId, chamado: r.caso });
    return true;
  }

  /** "do Pix do pedido #57 (R$ 10,00)" — o que os casos do estorno dizem. */
  private doQue(e: any): string {
    return `do Pix do pedido #${e.numero ?? ''} (${emReais(Number(e.valor))})`;
  }

  /**
   * O estorno A CONFIRMAR (FIN-R5-04, rodada 6): só a LEITURA (`estornoJaFeito`), nunca o pedido de estorno. Saiu → `feito` com o
   * valor e o caso "Confirmado: não devolva à mão" NA MESMA TRANSAÇÃO; o provedor diz que não saiu → `falhou` e o caso "NÃO saiu";
   * sem resposta → a leitura volta em RELER_A_CONFIRMACAO_MIN. Depois do prazo do Pix (90 dias), para de ler (o caso de conferir
   * já está na fila).
   */
  private async confirmar(e: any, placar: { feitos: number; falhas: number; desistiu: number; emProcessamento: number; aConfirmar?: number }): Promise<void> {
    if (diasDesdeOPagamento(e.criadoEm) > PRAZO_DEVOLUCAO_PIX_DIAS) {
      const fechou = this.linhas(
        await this.db.execute(sql`
          update pedido_estorno set situacao = 'falhou', erro = ${`sem a confirmação do provedor em ${PRAZO_DEVOLUCAO_PIX_DIAS} dias (o caso de conferir está na fila)`},
                 atualizado_em = clock_timestamp()
           where ${this.daVez(e)} returning id`),
      );
      if (fechou.length) placar.desistiu++;
      return;
    }
    if (!(await this.renovarAVez(e))) return;
    let r: { feito: boolean; devolvido: number | null };
    try {
      r = await this.cardapio.estornoJaFeito(e.tenantId, e.provedor, e.pagamento);
    } catch (err: any) {
      const voltou = this.linhas(
        await this.db.execute(sql`
          update pedido_estorno set situacao = 'pendente', atualizado_em = clock_timestamp() where ${this.daVez(e)} returning id`),
      );
      if (voltou.length) placar.aConfirmar = (placar.aConfirmar ?? 0) + 1;
      this.logger.warn(`estorno do pedido ${e.pedidoId}: a confirmação ainda não respondeu — lê de novo em ${RELER_A_CONFIRMACAO_MIN} min (${err?.message ?? err})`);
      return;
    }
    if (r.feito) {
      let caso: any = null;
      try {
        caso = await this.db.transaction(async (tx: any) => {
          if (!(await this.gravarFeito(e, null, false, r.devolvido, tx))) return null;
          const [c] = this.linhas(
            await tx.execute(sql`
              insert into atendimento_chamado (id, tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
              values (${uuidDeChave('estorno-pix-confirmado', String(e.id))}::uuid, ${e.tenantId}::uuid, ${e.unidadeId}::uuid, 'atendimento',
                      ${e.cliente ?? null}, ${e.telefone ?? null}, ${e.numero ?? null}, ${e.pedidoId}::uuid,
                      ${mensagemEstornoConfirmado(this.doQue(e), String(e.provedor), r.devolvido)}, 'normal')
              on conflict (id) do nothing
              returning *`),
          );
          return { c: c ?? null };
        });
      } catch (err: any) {
        this.logger.error(`estorno do pedido ${e.pedidoId}: a confirmação não gravou — lê de novo em 5 min (${err?.message ?? err})`);
        return;
      }
      if (!caso) return;
      placar.feitos++;
      if (caso.c) this.events?.emit('atendimento.novo', { tenantId: e.tenantId, chamado: caso.c });
      this.logger.log(`estorno do pedido ${e.pedidoId}: confirmado — o ${nomeDo(e.provedor)} já tinha devolvido (a resposta do pedido se perdeu)`);
      return;
    }
    if (await this.fecharComCaso(e, { erro: `o ${nomeDo(e.provedor)} confirmou que a devolução não saiu`, contaTentativa: false }, mensagemEstornoNaoSaiu(this.doQue(e), String(e.provedor))))
      placar.desistiu++;
  }

  private mensagemDaFalha(e: any, motivo: string, doGateway = true): string {
    const nome = nomeDo(e.provedor);
    return (
      `O estorno do Pix do pedido #${e.numero ?? ''} (${brl(Number(e.valor))}) não saiu: devolva o valor ao cliente pelo app do ${nome}. ` +
      `${doGateway ? `Motivo do ${nome}` : 'Motivo'}: ${motivo}`
    );
  }

  /** Uma volta: enfileira e trata a vez. Devolve o que aconteceu (a rotina anota; o teste confere). */
  async volta(soDaEmpresa?: string): Promise<{ enfileirados: number; feitos: number; falhas: number; desistiu: number; emProcessamento: number; aConfirmar: number }> {
    // A falha do enfileirar (o pedido apagado entre a leitura e a gravação — a chave estrangeira; o banco ocupado) não para a volta:
    // a fila que já existe anda, e o que faltou entra na próxima (V84 — a família do FIN-R6-01).
    const enfileirados = await this.enfileirar(soDaEmpresa).catch((err: any) => {
      this.logger.warn(`estorno do Pix: enfileirar falhou — tenta na próxima volta (${err?.message ?? err})`);
      return 0;
    });
    const placar = { feitos: 0, falhas: 0, desistiu: 0, emProcessamento: 0, aConfirmar: 0 };
    for (const e of await this.pegar(soDaEmpresa)) {
      try {
        await this.tratar(e, placar);
      } catch (err: any) {
        // Erro do banco no meio de um item não para o lote: a vez dele volta em 5 min.
        this.logger.error(`estorno do pedido ${e.pedidoId}: ${err?.message ?? err}`);
      }
    }
    await this.conferirValores(soDaEmpresa).catch((err: any) => this.logger.error(`conferência do valor devolvido: ${err?.message ?? err}`));
    await this.avisarDiferencas(soDaEmpresa).catch((err: any) => this.logger.error(`aviso das diferenças do estorno: ${err?.message ?? err}`));
    return { enfileirados, ...placar };
  }

  private async tratar(e: any, placar: { feitos: number; falhas: number; desistiu: number; emProcessamento: number; aConfirmar?: number }): Promise<void> {
    if (e.protocolo) return this.conferirDesfecho(e, placar);
    // A CONFIRMAR (FIN-R5-04, rodada 6): só a leitura — antes do prazo dos 90 dias, que mandaria "devolva à mão".
    if (aConfirmar(e)) return this.confirmar(e, placar);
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
      // `jaDevolvido`: as devoluções parciais feitas deste pedido (mig 557) — a Rede pede só o resto (EP-7).
      r = await this.cardapio.reembolsarPagamentoTotal(e.tenantId, e.provedor, e.pagamento, Number(e.jaDevolvido) || 0);
    } catch (err: any) {
      return this.contarFalha(e, String(err?.message ?? err).slice(0, 300), placar);
    }
    const protocolo = r?.id ? String(r.id) : null;
    if (r?.situacao === 'processando' && protocolo) {
      // Em processamento no provedor: guarda o protocolo e confere depois — não é "feito" (FIN-R3-04).
      const gravou = this.linhas(
        await this.db.execute(sql`
          update pedido_estorno
             set situacao = 'pendente', estorno_id = ${protocolo}, protocolo_em = coalesce(protocolo_em, clock_timestamp()), erro = null,
                 tentativas = tentativas + 1, atualizado_em = clock_timestamp()
           where ${this.daVez(e)}
          returning id`),
      );
      if (gravou.length) {
        placar.emProcessamento++;
        this.logger.log(`estorno do pedido ${e.pedidoId} em processamento no ${nomeDo(e.provedor)} (protocolo ${protocolo}): confere o desfecho depois`);
      }
      return;
    }
    // O que voltou de fato fica gravado NA MESMA instrução que encerra o estorno (FIN-R4-04 + FIN-R3-05, rodada 4); a diferença é
    // avisada por `avisarDiferencas` (reprocessável, um caso por estorno).
    if (!(await this.gravarFeito(e, protocolo, true, r?.devolvido != null ? Number(r.devolvido) : null))) {
      // A vez passou a outra volta enquanto o gateway respondia: ela é quem grava (o gateway confere o já devolvido).
      this.logger.warn(`estorno do pedido ${e.pedidoId}: a resposta chegou depois de outra volta pegar a vez — nada gravado aqui`);
      return;
    }
    placar.feitos++;
    this.logger.log(
      `estorno feito: pedido ${e.pedidoId} (${e.provedor}, R$ ${Number(e.valor).toFixed(2)}` +
        `${r?.devolvido != null ? `; voltou ao cliente R$ ${Number(r.devolvido).toFixed(2)}` : ''})`,
    );
  }

  /** A falha do pedido de estorno: conta a tentativa e devolve à fila; na última, `falhou` + caso urgente (juntos). */
  private async contarFalha(e: any, motivo: string, placar: { feitos?: number; falhas: number; desistiu: number; aConfirmar?: number }): Promise<void> {
    const ultima = Number(e.tentativas) + 1 >= TENTATIVAS_DO_ESTORNO;
    if (ultima) {
      // ANTES de mandar a loja devolver à mão, a consulta de novo (FIN-R5-04, rodada 5): a resposta do pedido de estorno pode ter
      // se perdido com o provedor já tendo devolvido. Devolvido por inteiro = feito (com o valor). Sem resposta agora: a vez volta
      // (até 2 voltas a mais); depois disso, o caso — com o motivo de que não deu para confirmar.
      let jaFeito: { feito: boolean; devolvido: number | null } | null = null;
      try {
        jaFeito = await this.cardapio.estornoJaFeito(e.tenantId, e.provedor, e.pagamento);
      } catch (err: any) {
        const erro = `${motivo} (e a consulta do estorno não respondeu: ${String(err?.message ?? err).slice(0, 120)})`;
        if (Number(e.tentativas) + 1 < A_CONFIRMAR) {
          const voltou = this.linhas(
            await this.db.execute(sql`
              update pedido_estorno set situacao = 'pendente', erro = ${erro}, tentativas = tentativas + 1, atualizado_em = clock_timestamp()
               where ${this.daVez(e)}
              returning id`),
          );
          if (voltou.length) placar.falhas++;
          return;
        }
        // As consultas acabaram SEM RESPOSTA (FIN-R5-04, rodada 6): não é "falhou" — o pedido pode ter sido aceito com a resposta
        // perdida. Fica A CONFIRMAR (a volta só lê, a cada 5 min) e o caso urgente manda conferir ANTES de devolver à mão.
        if (
          await this.fecharComCaso(
            e,
            { erro: `a confirmar: ${erro}`, contaTentativa: true, situacao: 'pendente', casoId: uuidDeChave('estorno-pix-a-confirmar', String(e.id)) },
            mensagemEstornoAConfirmar(this.doQue(e), String(e.provedor), motivo),
          )
        ) {
          placar.aConfirmar = (placar.aConfirmar ?? 0) + 1;
          this.logger.warn(`estorno do pedido ${e.pedidoId}: sem resposta do ${nomeDo(e.provedor)} — fica A CONFIRMAR (só a leitura, a cada ${RELER_A_CONFIRMACAO_MIN} min)`);
        }
        return;
      }
      if (jaFeito?.feito) {
        if (await this.gravarFeito(e, null, true, jaFeito.devolvido)) {
          placar.feitos = (placar.feitos ?? 0) + 1;
          this.logger.log(`estorno do pedido ${e.pedidoId}: a consulta mostrou o Pix já devolvido (a resposta do pedido se perdeu) — feito`);
        }
        return;
      }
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
    let devolvido: number | null = null;
    try {
      const r = await this.cardapio.conferirEstorno(e.tenantId, e.provedor, e.pagamento, String(e.protocolo));
      desfecho = r.situacao;
      devolvido = r.devolvido ?? null;
    } catch (err: any) {
      this.logger.warn(`estorno do pedido ${e.pedidoId}: a conferência do desfecho falhou — confere na próxima (${err?.message ?? err})`);
    }
    const nome = nomeDo(e.provedor);
    if (desfecho === 'feito') {
      // Com o que voltou de fato (FIN-R4-04): menos que o pago vira o aviso da diferença.
      if (await this.gravarFeito(e, null, false, devolvido)) {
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
          update pedido_estorno set situacao = 'pendente', estorno_id = null, protocolo_em = null, erro = ${motivo}, atualizado_em = clock_timestamp()
           where ${this.daVez(e)}
          returning id`),
      );
      if (voltou.length) placar.falhas++;
      return;
    }
    // Ainda em processamento. Passou do prazo: uma pessoa confere no portal do provedor (com o protocolo).
    // Os dias contam do RECEBIMENTO do protocolo (FIN-R4-06, rodada 4), não da linha da fila nem do Pix. O protocolo de ANTES da
    // 524 (sem `protocolo_em` — FIN-R4-06, rodada 5): a janela começa NESTA conferência, e o marco fica gravado abaixo.
    const dias = e.protocoloEm ? (Date.now() - new Date(e.protocoloEm).getTime()) / 86_400_000 : 0;
    if (dias > PRAZO_DO_DESFECHO_DIAS) {
      const mensagem = mensagemSemDesfecho(`do Pix do pedido #${e.numero ?? ''} (${brl(Number(e.valor))})`, String(e.provedor), String(e.protocolo));
      const erro = `sem o desfecho do ${nome} em ${PRAZO_DO_DESFECHO_DIAS} dias (protocolo ${e.protocolo})`;
      if (await this.fecharComCaso(e, { erro, contaTentativa: false }, mensagem)) placar.desistiu++;
      return;
    }
    const devolveu = this.linhas(
      await this.db.execute(sql`
        update pedido_estorno set situacao = 'pendente', protocolo_em = coalesce(protocolo_em, clock_timestamp()), atualizado_em = clock_timestamp()
         where ${this.daVez(e)} returning id`),
    );
    if (devolveu.length) placar.emProcessamento++;
  }

  /**
   * O VALOR de um estorno feito que ficou sem ele (FIN-R4-04, rodada 5): a leitura complementar falhou (o provedor fora do ar) ou
   * nunca foi feita. Repete SÓ a leitura (`valorDevolvido`), nunca o estorno: com o valor, ele é gravado e `avisarDiferencas` avisa
   * a diferença; o provedor que não informa fecha a conferência (`diferenca_avisada_em`, nada a avisar); fora do ar, a leitura volta
   * em 5 min. Até 90 dias do "feito" (o prazo do Pix).
   */
  async conferirValores(soDaEmpresa?: string): Promise<void> {
    const faltam = this.linhas(
      await this.db.execute(sql`
        select e.id, e.tenant_id as "tenantId", e.provedor, e.estorno_id as "protocolo", e.feito_em as "feitoEm", pe.gateway_payment_id as "pagamento"
          from pedido_estorno e join pedido_externo pe on pe.id = e.pedido_id
         where e.situacao = 'feito' and e.devolvido is null and e.diferenca_avisada_em is null
           and e.feito_em > now() - interval '90 days' and e.atualizado_em < now() - interval '5 minutes'
           ${daEmpresa(sql`e.tenant_id`, soDaEmpresa)}
         order by e.atualizado_em
         limit ${POR_VOLTA}`),
    );
    for (const e of faltam) {
      try {
        const r = await this.cardapio.valorDevolvido(e.tenantId, e.provedor, String(e.pagamento), e.protocolo ? String(e.protocolo) : null, e.feitoEm ?? null);
        if (r.informa && r.devolvido != null)
          await this.db.execute(sql`update pedido_estorno set devolvido = ${r.devolvido}, atualizado_em = clock_timestamp() where id = ${e.id}::uuid and devolvido is null`);
        else
          await this.db.execute(sql`update pedido_estorno set diferenca_avisada_em = clock_timestamp() where id = ${e.id}::uuid and devolvido is null and diferenca_avisada_em is null`);
      } catch (err: any) {
        await this.db.execute(sql`update pedido_estorno set atualizado_em = clock_timestamp() where id = ${e.id}::uuid`);
        this.logger.warn(`estorno ${e.id}: a leitura do valor devolvido não respondeu — tenta de novo em 5 min (${err?.message ?? err})`);
      }
    }
  }

  /**
   * Os estornos feitos que voltaram MENOS que o pago (o gateway ficou com a tarifa — ERR-472) e ainda não avisaram: um caso na
   * fila do Atendimento (prioridade normal: o cliente já recebeu quase tudo), para a loja decidir se devolve a diferença.
   * REPROCESSÁVEL (FIN-R4-04 + FIN-R3-05, rodada 4): o que voltou (`devolvido`) foi gravado com o "feito"; aqui, numa transação por
   * estorno, o caso nasce com o id pela chave do estorno (`uuidDeChave` — um só, mesmo repetido) e `diferenca_avisada_em` marca
   * que saiu. O caso que não grava fica para a volta seguinte.
   */
  async avisarDiferencas(soDaEmpresa?: string): Promise<number> {
    const pendentes = this.linhas(
      await this.db.execute(sql`
        select e.id, e.tenant_id as "tenantId", e.pedido_id as "pedidoId", e.provedor, e.valor, e.devolvido,
               pe.unidade_id as "unidadeId", pe.display_id as "numero", pe.cliente_nome as "cliente", pe.cliente_telefone as "telefone"
          from pedido_estorno e join pedido_externo pe on pe.id = e.pedido_id
         where e.situacao = 'feito' and e.devolvido is not null and e.diferenca_avisada_em is null
           ${daEmpresa(sql`e.tenant_id`, soDaEmpresa)}
         order by e.atualizado_em
         limit ${POR_VOLTA}`),
    );
    let avisados = 0;
    for (const e of pendentes) {
      const devolvido = Number(e.devolvido);
      const sobra = Math.round((Number(e.valor) - devolvido) * 100) / 100;
      try {
        const caso = await this.db.transaction(async (tx: any) => {
          // A vez do aviso: só quem marca o "avisado" grava o caso (duas réplicas, um caso).
          const marcou = this.linhas(
            await tx.execute(sql`
              update pedido_estorno set diferenca_avisada_em = clock_timestamp()
               where id = ${e.id}::uuid and diferenca_avisada_em is null
              returning id`),
          );
          if (!marcou.length || sobra < 0.01) return null; // devolveu tudo: nada a avisar (fica marcado)
          const nome = nomeDo(e.provedor);
          const art = artigoDo(e.provedor);
          const mensagem =
            `O estorno do Pix do pedido #${e.numero ?? ''} saiu, mas ${art.o} ${nome} devolveu ${brl(devolvido)} dos ${brl(Number(e.valor))} ` +
            `pagos: a diferença de ${brl(sobra)} (a tarifa ${art.do} ${nome}) não voltou ao cliente. Se quiser, devolva a diferença pelo app ${art.do} ${nome}.`;
          const [c] = this.linhas(
            await tx.execute(sql`
              insert into atendimento_chamado (id, tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
              values (${uuidDeChave('estorno-pix-diferenca', String(e.id))}::uuid, ${e.tenantId}::uuid, ${e.unidadeId}::uuid, 'atendimento',
                      ${e.cliente ?? null}, ${e.telefone ?? null}, ${e.numero ?? null}, ${e.pedidoId}::uuid, ${mensagem}, 'normal')
              on conflict (id) do nothing
              returning *`),
          );
          return c ?? null;
        });
        if (caso) {
          avisados++;
          this.events?.emit('atendimento.novo', { tenantId: e.tenantId, chamado: caso });
        }
      } catch (err: any) {
        this.logger.warn(`aviso da diferença do estorno do pedido ${e.pedidoId}: não gravou — tenta na próxima volta (${err?.message ?? err})`);
      }
    }
    return avisados;
  }
}
