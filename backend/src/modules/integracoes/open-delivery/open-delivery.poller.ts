import { Injectable, Logger } from '@nestjs/common';
import { ehServidorLocal } from '../../../common/modo';
import { FalhasDoPoller } from '../../../common/falhas-do-poller';
import { Interval } from '@nestjs/schedule';
import { DeliveryService } from '../../delivery/delivery.service';
import { adaptarOpenDelivery, agendamentoOpenDelivery, taxaEntregaOpenDelivery } from '../../delivery/adapters';
import { IntegOD, OpenDeliveryService } from './open-delivery.service';
import { aplicarDesfechoAntesDoPedido, desfechoDoCanal } from '../cancel-pendente';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Poller central (nuvem): a cada 30s consulta os eventos de cada integração
// Open Delivery ativa, ingere pedidos novos e reconhece os eventos.
@Injectable()
export class OpenDeliveryPoller {
  private readonly logger = new Logger('OpenDeliveryPoller');
  // Falha de rede passageira = aviso; erro só se a loja ficar 5 min sem resposta (ERR-244).
  private readonly falhas = new FalhasDoPoller(this.logger);
  private rodando = false;

  constructor(
    private readonly od: OpenDeliveryService,
    private readonly delivery: DeliveryService,
  ) {}

  @Interval(30000)
  async tick() {
    // Pedido de marketplace nasce na NUVEM e desce pelo sync (como iFood/99/Anota Aí/CW).
    if (ehServidorLocal()) return;
    if (this.rodando) return; // evita sobreposição se um ciclo demorar
    this.rodando = true;
    try {
      const integs = await this.od.integracoesAtivas();
      for (const ig of integs) {
        try {
          await this.processar(ig);
          this.falhas.funcionou(ig.id, `poller Open Delivery loja ${ig.tenantId}`);
        } catch (e: any) {
          this.falhas.falhou(ig.id, `poller Open Delivery loja ${ig.tenantId}`, e);
        }
        // As confirmações que ficaram devendo (INT-R1-41): repetidas por loja e pedido até o desfecho, mesmo na volta em
        // que o polling falhou (a obrigação não depende de evento novo).
        try {
          const n = await this.od.retomarConfirmacoes(ig);
          if (n) this.logger.log(`loja ${ig.tenantId}: ${n} confirmação(ões) pendente(s) feita(s)`);
        } catch (e: any) {
          this.logger.warn(`loja ${ig.tenantId} retomarConfirmacoes: ${e?.message ?? e}`);
        }
      }
    } finally {
      this.rodando = false;
    }
  }

  private async processar(ig: IntegOD) {
    const eventos = await this.od.polling(ig);
    if (!eventos.length) return;
    // Só reconhece (ACK) o que foi processado: pedido novo que falhou (detalhe indisponível,
    // erro ao gravar) fica sem ACK e volta no próximo polling — antes todos eram
    // reconhecidos e o pedido se perdia (ERR-061). Reprocessar é seguro (ingest idempotente).
    const processados: any[] = [];
    for (const ev of eventos) {
      const tipo = String(ev.eventType).toUpperCase();
      // O canal CANCELOU o pedido (doc oficial do Open Delivery: "the Software Service must cancel the order" — o cliente
      // desistiu, ou a plataforma cancelou sem perguntar). Antes o evento era reconhecido e ignorado: o pedido seguia
      // na cozinha e no painel, a venda ficava de pé e o cashback e os pontos não voltavam. Passa pelo MESMO caminho do
      // iFood e da 99 (`refletirStatusExterno`): desfaz a venda, tira da cozinha e estorna. Sem ACK se falhar (volta).
      // O CANCELLED que chega ANTES do CREATED do mesmo pedido (INT-R2-02): antes o reflexo não achava o pedido, o evento
      // era confirmado sem efeito e o pedido criado depois ficava "novo". Agora o cancelamento fica GUARDADO na integração
      // antes da confirmação (não gravou → sem ACK, volta) e o ingresso do pedido o aplica.
      if (tipo === 'CANCELLED') {
        try {
          const r = await desfechoDoCanal(
            () => this.od.desfechosAntesDoPedido(ig),
            (id, desfecho) => this.delivery.refletirStatusExterno(ig.tenantId, ig.canal, id, desfecho),
            String(ev.orderId),
            ev.eventId != null ? String(ev.eventId) : null,
            'cancelado',
          );
          if (r === 'guardado') this.logger.warn(`pedido ${ev.orderId}: cancelado pelo canal antes de chegar ao Regem — guardado para quando chegar`);
          processados.push(ev);
        } catch (e: any) {
          this.logger.warn(`pedido ${ev.orderId}: o cancelamento do canal não foi aplicado (${e?.message ?? e}) — sem ACK, volta`);
        }
        continue;
      }
      // Fora o pedido novo e o cancelamento, os eventos são só reconhecidos.
      if (tipo !== 'CREATED') {
        processados.push(ev);
        continue;
      }
      try {
        const orderId = String(ev.orderId);
        // O canal já cancelou este pedido (o CANCELLED chegou antes, INT-R2-02)? A guarda é conferida DEPOIS de gravar e ANTES
        // do aceite automático (`antesDoAceite`, INT-R4-01) — nada de venda, cozinha nem via de um pedido cancelado. Antes ela
        // era lida ANTES do detalhe: o CANCELLED que outra instância guardou e confirmou enquanto o detalhe demorava não era
        // visto, e o aceite abria a venda que o cancelamento desfazia logo depois.
        const pendencias = this.od.desfechosAntesDoPedido(ig);
        // Só o cancelamento é guardado no Open Delivery (este poller não trata o concluído).
        const aplicar = (id: string, desfecho: 'cancelado' | 'concluido') => this.delivery.refletirStatusExterno(ig.tenantId, ig.canal, id, desfecho);
        const raw = await this.od.pedido(ig, ev.orderId);
        if (!raw) {
          this.logger.warn(`pedido ${ev.orderId}: detalhe indisponível — sem ACK, volta no próximo polling`);
          continue;
        }
        const norm = adaptarOpenDelivery(raw);
        // A taxa de entrega vem em `otherFees[]` (DELIVERY_FEE) e a janela do agendado em `schedule` — antes a taxa entrava
        // zero e o agendado ia para a cozinha na hora (INT-R1-05, INT-R1-12).
        const agendado = agendamentoOpenDelivery(raw);
        let canceladoNaEntrada = false;
        const ped = await this.delivery.ingest(ig.tenantId, ig.unidadeId, ig.canal, raw, {
          taxaEntrega: taxaEntregaOpenDelivery(raw),
          ...(agendado ? { agendamento: agendado } : {}),
          antesDoAceite: async () => (canceladoNaEntrada = await aplicarDesfechoAntesDoPedido(pendencias, aplicar, orderId)),
        });
        // O pedido que JÁ existia (a repetição do CREATED) não passa pelo `antesDoAceite`: a guarda é conferida aqui. Não
        // aplicou → lança: sem ACK, o CREATED volta e o ingresso (idempotente) tenta de novo. Pedido cancelado não se confirma
        // no canal.
        const cancelado = canceladoNaEntrada || (await aplicarDesfechoAntesDoPedido(pendencias, aplicar, orderId));
        if (cancelado || ped?.status === 'cancelado') {
          if (cancelado) this.logger.warn(`pedido ${ev.orderId}: o canal já o tinha cancelado — gravado e cancelado no Regem`);
          processados.push(ev);
          continue;
        }
        // A OBRIGAÇÃO DE CONFIRMAR fica guardada ANTES da confirmação de leitura (INT-R1-41, V147): antes o evento era
        // reconhecido e a confirmação engolia o 503 e o erro de transporte — nenhuma segunda tentativa e nenhum aviso. Não
        // guardou → lança: sem ACK, o CREATED volta (o ingresso é idempotente). Guardada, o evento já pode ser reconhecido.
        const codigo = ped?.displayId ?? norm.displayId ?? null;
        if (!(await this.od.guardarConfirmacao(ig, orderId, codigo)))
          throw new Error('a obrigação de confirmar não foi guardada (integração não achada) — sem ACK, volta');
        processados.push(ev);
        // Auto-confirma no marketplace (loja aceita na hora, como o autoKds). A falha fica guardada e a rotina do poller
        // repete por loja e pedido (`retomarConfirmacoes`); o resultado vai ao registro de envios do pedido.
        await this.od
          .tentarConfirmar(ig, orderId, { id: ped?.id ?? null, status: ped?.status ?? null, codigo })
          .catch((e: any) => this.logger.warn(`pedido ${ev.orderId}: a confirmação não andou agora (${e?.message ?? e}) — a rotina retoma`));
      } catch (e: any) {
        this.logger.warn(`pedido ${ev.orderId}: ${e?.message ?? e}`);
      }
    }
    const ack = await this.od.acknowledge(ig, processados);
    const pendentes = eventos.length - processados.length;
    const semAck = ack?.falharam ?? 0;
    this.logger.log(
      `loja ${ig.tenantId}: ${processados.length} evento(s)${pendentes ? `, ${pendentes} para repetir` : ''}${semAck ? `, ${semAck} sem confirmação do canal (voltam)` : ''}`,
    );
  }
}
