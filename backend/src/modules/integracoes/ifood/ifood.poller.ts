import { ehServidorLocal } from '../../../common/modo';
import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { FalhasDoPoller } from '../../../common/falhas-do-poller';
import { DeliveryService, semRecusaSaindo } from '../../delivery/delivery.service';
import { agendamentoIfood } from '../../delivery/adapters';
import { IfoodService, IntegIfood } from './ifood.service';
import { lerDisputa } from './ifood-disputa';
import { aplicarDesfechoAntesDoPedido, DesfechoDoCanal, desfechoDoCanal } from '../cancel-pendente';
import { aceiteDoCanal, aplicarAceiteAntesDoPedido, textoDoAceiteGuardado } from './ifood-aceite-antes';
import { deveAnotar } from './ifood-eventos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Quantas EMPRESAS o poller atende ao mesmo tempo (DES-R1-14, auditoria de Desempenho R1). Antes era uma integração por vez:
 * a consulta lenta de uma loja segurava o início de todas as outras. Limitado porque as cotas do aplicativo no iFood são
 * compartilhadas entre as lojas.
 */
export const EMPRESAS_EM_PARALELO = 3;

/**
 * Faz `fazer` para cada item com até `limite` EMPRESAS em andamento e NUNCA duas da mesma empresa juntas: os itens de uma
 * empresa vão em sequência, na ordem da lista; as empresas entram na ordem em que aparecem. Só termina quando TODOS
 * terminaram (a proteção contra voltas sobrepostas depende disso). Um item que lança não para os outros: o primeiro erro é
 * relançado no fim.
 */
export async function porEmpresaComLimite<T extends { tenantId: string }>(itens: T[], limite: number, fazer: (item: T) => Promise<void>): Promise<void> {
  const daEmpresa = new Map<string, T[]>();
  for (const it of itens) {
    const lista = daEmpresa.get(it.tenantId);
    if (lista) lista.push(it);
    else daEmpresa.set(it.tenantId, [it]);
  }
  const fila = [...daEmpresa.values()];
  let proxima = 0;
  const erros: unknown[] = [];
  const trabalhador = async () => {
    while (proxima < fila.length) {
      const empresa = fila[proxima++];
      for (const it of empresa) {
        try {
          await fazer(it);
        } catch (e) {
          erros.push(e);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, Math.floor(limite) || 1), fila.length) }, trabalhador));
  if (erros.length) throw erros[0];
}

/** O código do aviso: o iFood manda o curto ("PLC") ou o por extenso ("PLACED"). */
const codigoDoAviso = (ev: any) => String(ev.code ?? ev.fullCode ?? '').toUpperCase();

/** Os avisos de que o pedido já foi DECIDIDO no iFood: aceito, pronto, a caminho, concluído ou cancelado. */
const AVISOS_DE_DECIDIDO = new Set(['CFM', 'CONFIRMED', 'RTP', 'READY_TO_PICKUP', 'DSP', 'DISPATCHED', 'CON', 'CONCLUDED', 'CAN', 'CANCELLED']);

// Poller da nuvem: a cada 30s consulta os eventos de cada loja iFood ativa,
// ingere os pedidos novos (código PLC) e reconhece TODOS os eventos (senão o
// iFood repete). Não roda no EDGE. Idempotente por externalId no delivery.ingest.
@Injectable()
export class IfoodPoller {
  private readonly logger = new Logger('IfoodPoller');
  // Falha de rede passageira = aviso; erro só se a loja ficar 5 min sem resposta (ERR-244).
  private readonly falhas = new FalhasDoPoller(this.logger);
  // A espera que o iFood pediu no 429 (`Retry-After`), POR LOJA (INT-R3-03): a loja limitada não é consultada até lá — sem
  // zerar nem somar a sequência de falhas — e as outras lojas seguem a cada 30 s. Deste processo, como a sequência.
  private readonly esperaAte = new Map<string, number>();
  private rodando = false;
  constructor(
    private readonly ifood: IfoodService,
    private readonly delivery: DeliveryService,
  ) {}

  // ONDE RODA: só na nuvem (o servidor da loja sai na primeira linha).
  @Interval(30000)
  async tick(agora = Date.now()) {
    if (ehServidorLocal()) return;
    if (this.rodando) return; // evita sobreposição
    this.rodando = true;
    try {
      const integs = await this.ifood.integracoesAtivas();
      // Até 3 empresas ao mesmo tempo; dentro da empresa, uma integração por vez e na ordem de sempre (DES-R1-14). Cada
      // integração segue com a sua espera do 429, a sua sequência de falhas e a confirmação só depois de gravar (V20).
      await porEmpresaComLimite(integs, EMPRESAS_EM_PARALELO, async (ig) => {
        const espera = this.esperaAte.get(ig.id);
        if (espera != null && espera > agora) {
          // Ainda no limite de requisições desta loja: nada de consulta nesta volta (a próxima confere de novo). Mas a idade da
          // sequência de falhas é conferida (INT-R4-09): a espera de 300 s pedida aos 4 min de falhas calava o erro dos 5 min
          // até a consulta do 9º minuto. Sem chamar o iFood antes da hora e sem contar tentativa.
          this.falhas.semConsultar(ig.id, `poller iFood loja ${ig.tenantId}`, agora);
        } else {
          this.esperaAte.delete(ig.id);
          try {
            await this.processar(ig);
            // Só a leitura válida (204 ou a lista) chega aqui: o 429, o erro HTTP e o 200 sem a lista LANÇAM (INT-R3-03).
            this.falhas.funcionou(ig.id, `poller iFood loja ${ig.tenantId}`, agora);
          } catch (e: any) {
            if (e?.name === 'RespostaRecusadaDoCanal' && e.status === 429 && Number(e.esperaMs) > 0) this.esperaAte.set(ig.id, agora + Number(e.esperaMs));
            this.falhas.falhou(ig.id, `poller iFood loja ${ig.tenantId}`, e, agora);
          }
        }
        // Blindagem: reenvia cancelamentos que não chegaram ao iFood (não perde o cancel). Menos a recusa do dia fechado que ainda
        // está saindo pela entrada do pedido (ERR-1939).
        try {
          const n = await this.ifood.reconciliarCancels(semRecusaSaindo(ig, agora));
          if (n) this.logger.log(`loja ${ig.tenantId}: ${n} cancelamento(s) reconciliado(s)`);
        } catch (e: any) {
          this.logger.warn(`loja ${ig.tenantId} reconciliarCancels: ${e?.message ?? e}`);
        }
      });
    } finally {
      this.rodando = false;
    }
  }

  /**
   * O desfecho do iFood no pedido, pelo caminho de sempre: o concluído MATERIALIZA a venda antes (aceite feito fora do Regem —
   * INT-R1-02: sem ela, a receita sumia); a venda que não nasceu lança (sem ACK, volta). Devolve o que o reflexo respondeu, e
   * 'nao-encontrado' se o pedido ainda não está no Regem.
   */
  private async aplicarDesfecho(ig: IntegIfood, orderId: string, desfecho: DesfechoDoCanal): Promise<string> {
    if (desfecho === 'concluido') {
      const m = await this.delivery.materializarSeNovoExterno(ig.tenantId, 'ifood', orderId);
      if (m === 'nao-encontrado') return 'nao-encontrado';
      if (m === 'falhou') throw new Error('a venda do pedido concluído não nasceu — sem ACK, volta');
    }
    return this.delivery.refletirStatusExterno(ig.tenantId, 'ifood', orderId, desfecho);
  }

  // Regra oficial do iFood: PERSISTIR antes do acknowledgment — evento reconhecido não volta.
  // Só entra no ACK o evento processado com sucesso (ou que não exige nada); o que falhou
  // (detalhe indisponível, erro ao gravar) fica sem ACK e volta no próximo polling (o iFood
  // guarda por 8 h). Reprocessar é seguro: o ingest é idempotente (índice único por pedido).
  // Antes TODOS eram reconhecidos no fim e o pedido se perdia numa falha passageira (ERR-061).
  private async processar(ig: IntegIfood) {
    // O tempo de cada parte vai na linha do log (pendência "monitoramento proativo" da análise da homologação): quanto o
    // iFood levou para entregar os eventos, quanto o Regem levou para gravar e quanto a confirmação de leitura levou.
    const inicio = Date.now();
    const eventos = await this.ifood.polling(ig);
    if (!eventos.length) return;
    const lidos = Date.now();
    const processados: any[] = [];
    // O aceite do iFood no pedido, pelo MESMO serviço em todo caminho (o CFM e o aceite guardado que o PLC aplica — INT-R1-44).
    const materializar = (orderId: string) => this.delivery.materializarSeNovoExterno(ig.tenantId, 'ifood', orderId);
    for (const ev of eventos) {
      const code = codigoDoAviso(ev);
      try {
        // A corrida do entregador de fora (mig 656) também é um pedido para o iFood, e os avisos dela chegam nesta mesma fila: não é pedido da
        // loja. Com a peça desligada, a resposta é sempre "não", sem ler nada.
        const daCorrida = (await this.ifood.eventoDoSobDemanda?.(ig, ev)) ?? 'nao';
        if (daCorrida === 'volta') continue;
        if (daCorrida === 'feito') {
          processados.push(ev);
          continue;
        }
        if (code === 'PLC' || code === 'PLACED') {
          // Pedido novo: busca os detalhes e ingere (idempotente por externalId).
          // O confirm no iFood sai do fluxo do Regem (delivery.aceitar → statusBack).
          // O iFood já encerrou este pedido (o CAN ou o CON chegou antes do PLC, INT-R2-02)? A guarda é conferida DEPOIS de gravar
          // e ANTES do aceite automático (`antesDoAceite`, INT-R4-01): antes ela era lida ANTES do detalhe, e o CAN que outra
          // instância guardou e confirmou enquanto este detalhe demorava não era visto — o aceite abria a venda e mandava à
          // cozinha um pedido já cancelado. O desfecho vai pelo caminho de sempre (o concluído com a venda — INT-R1-02).
          const orderId = String(ev.orderId);
          const pendencias = this.ifood.desfechosAntesDoPedido(ig);
          const aplicar = (id: string, desfecho: DesfechoDoCanal) => this.aplicarDesfecho(ig, id, desfecho);
          const raw = await this.ifood.pedido(ig, ev.orderId);
          if (!raw) {
            this.logger.warn(`pedido ${ev.orderId}: detalhe indisponível — sem ACK, volta no próximo polling`);
            continue;
          }
          let encerrado = false;
          await this.delivery.ingest(ig.tenantId, ig.unidadeId, 'ifood', raw, {
            taxaEntrega: Number(raw?.total?.deliveryFee ?? raw?.deliveryFee) || 0,
            // Pedido agendado: guarda a janela p/ não despachar antes da hora.
            agendamento: agendamentoIfood(raw) ?? undefined,
            antesDoAceite: async () => (encerrado = await aplicarDesfechoAntesDoPedido(pendencias, aplicar, orderId)),
            // Perguntado só no pedido que a loja recusaria pelo dia fechado (ERR-1939): o iFood já o decidiu — outro aviso dele nesta
            // mesma leitura, ou guardado de uma anterior? O que alguém aceitou no Gestor de Pedidos não se recusa.
            canalJaDecidiu: async () =>
              eventos.some((e: any) => String(e?.orderId) === orderId && AVISOS_DE_DECIDIDO.has(codigoDoAviso(e))) ||
              (await pendencias.tem(orderId)) ||
              (await this.ifood.aceitesAntesDoPedido(ig).tem(orderId)),
          });
          // O pedido que JÁ existia (a repetição do PLC) não passa pelo `antesDoAceite`: a guarda é conferida aqui. Não aplicou →
          // lança: sem ACK, volta.
          const encerradoAgora = encerrado || (await aplicarDesfechoAntesDoPedido(pendencias, aplicar, orderId));
          if (encerradoAgora) this.logger.warn(`pedido ${orderId.slice(0, 8)}: o iFood já o tinha encerrado — gravado e encerrado no Regem`);
          // O iFood já o tinha ACEITADO (o CFM chegou antes, com o detalhe ainda indisponível — INT-R1-44)? DEPOIS do desfecho
          // (o pedido cancelado não é aceito — o serviço só aceita o 'novo'; a guarda só sai): o aceite guardado vai pelo
          // MESMO serviço do CFM. A venda que não nasceu lança: a guarda fica, sem ACK, o PLC volta.
          // O registro diz o que o serviço FEZ (INT-R1-69): o aceite aqui, ou o aceite que fica com o servidor da loja — antes
          // dizia "gravado e aceito no Regem" também com o pedido seguindo "novo" na loja com servidor ligado.
          const aceiteGuardado = textoDoAceiteGuardado(await aplicarAceiteAntesDoPedido(this.ifood.aceitesAntesDoPedido(ig), materializar, orderId));
          if (aceiteGuardado && !encerradoAgora) this.logger.warn(`pedido ${orderId.slice(0, 8)}: ${aceiteGuardado}`);
        } else if (code === 'CFM' || code === 'CONFIRMED') {
          // iFood confirmou (aceite feito no app/tablet do iFood, fora do kanban do
          // Regem) → materializa localmente, senão o pedido não vira produção/KDS. Com o
          // servidor da loja ligado, quem aceita é ele (o pedido segue 'novo' até lá).
          // A venda não nasceu (falha passageira): SEM confirmação de leitura — o evento volta e o aceite é repetido; o pedido
          // fica "novo" em destaque no painel (INT-R1-02).
          // O pedido ainda FORA do Regem (o detalhe do PLC falhou nesta volta — INT-R1-44): antes o CFM era reconhecido sem
          // efeito e o PLC de depois entrava "novo", com o canal já aceito. Agora o aceite fica GUARDADO antes da confirmação de
          // leitura (não gravou → lança: sem ACK, volta) e o PLC o aplica quando o pedido chegar.
          const r = await aceiteDoCanal(() => this.ifood.aceitesAntesDoPedido(ig), materializar, String(ev.orderId), ev.id != null ? String(ev.id) : null);
          if (r === 'falhou') continue;
          if (r === 'guardado') this.logger.warn(`pedido ${String(ev.orderId).slice(0, 8)}: aceito pelo iFood antes de chegar ao Regem — guardado para quando chegar`);
          else if (r === 'adiado') this.logger.log(`pedido ${String(ev.orderId).slice(0, 8)}: aceito pelo iFood — o aceite no Regem fica com o servidor da loja`);
        } else if (code === 'RTP' || code === 'READY_TO_PICKUP' || code === 'DSP' || code === 'DISPATCHED' || code === 'CON' || code === 'CONCLUDED') {
          // iFood marcou pronto p/ retirada (RTP), despachou (DSP) ou concluiu (CON) → garante
          // a produção e move o pedido. Pedido ainda 'novo' numa loja com servidor local ligado:
          // o servidor ainda vai aceitá-lo — o evento fica SEM confirmação de leitura e volta no
          // próximo polling (o iFood guarda por 8 h), até a venda existir (ERR-251).
          // O mesmo quando a VENDA FALHOU aqui na nuvem (INT-R1-02): antes o pedido avançava para "pronto" sem comanda, o
          // evento era confirmado, e na repetição o pedido já não era "novo" — ficava pronto sem venda para sempre. Agora o
          // reflexo só anda com a venda criada; sem ela, o evento volta e o aceite é tentado de novo.
          const alvo = code.startsWith('R') ? 'pronto' : code.startsWith('D') ? 'despachado' : 'concluido';
          if (alvo === 'concluido') {
            // O CON de pedido que ainda NÃO está no Regem (INT-R2-02, o aviso terminal — V20/ERR-746): antes era confirmado sem
            // efeito e o PLC de depois deixava o pedido "novo" para sempre. Agora o concluído fica GUARDADO antes da
            // confirmação e o PLC entra concluído (com a venda). O RTP/DSP de pedido ausente não é terminal: segue confirmado,
            // e o CON/CAN de depois acerta o estado final.
            const r = await desfechoDoCanal(
              () => this.ifood.desfechosAntesDoPedido(ig),
              (id, desfecho) => this.aplicarDesfecho(ig, id, desfecho),
              String(ev.orderId),
              ev.id != null ? String(ev.id) : null,
              'concluido',
            );
            if (r === 'adiado') continue;
            if (r === 'guardado') this.logger.warn(`pedido ${String(ev.orderId).slice(0, 8)}: concluído pelo iFood antes de chegar ao Regem — guardado para quando chegar`);
          } else {
            const m = await this.delivery.materializarSeNovoExterno(ig.tenantId, 'ifood', String(ev.orderId));
            if (m === 'falhou') continue;
            const r = await this.delivery.refletirStatusExterno(ig.tenantId, 'ifood', String(ev.orderId), alvo);
            if (r === 'adiado') continue;
          }
        } else if (code === 'CAN' || code === 'CANCELLED') {
          // iFood cancelou o pedido → reflete localmente (sem status-back de volta). O pedido ainda fora do Regem (o CAN
          // antes do PLC, INT-R2-02): antes era "ignorado" e confirmado sem efeito; agora fica GUARDADO antes da confirmação
          // (não gravou → sem ACK, volta) e o PLC de depois entra cancelado.
          const r = await desfechoDoCanal(
            () => this.ifood.desfechosAntesDoPedido(ig),
            (id, desfecho) => this.aplicarDesfecho(ig, id, desfecho),
            String(ev.orderId),
            ev.id != null ? String(ev.id) : null,
            'cancelado',
          );
          if (r === 'guardado') this.logger.warn(`pedido ${String(ev.orderId).slice(0, 8)}: cancelado pelo iFood antes de chegar ao Regem — guardado para quando chegar`);
          // O cancelamento que o iFood tinha recusado (CARF), que ficou sem motivo ou que a reconciliação desistiu de mandar
          // (INT-R1-73/82): agora o iFood cancelou — o caso sai da fila. Não gravou → lança: sem ACK, o CAN volta.
          const resolvidos = await this.ifood.resolverCancelamentoNaoFeito(ig, String(ev.orderId));
          if (resolvidos) this.logger.log(`pedido ${String(ev.orderId).slice(0, 8)}: o iFood cancelou — ${resolvidos} caso(s) do cancelamento resolvido(s)`);
          // Os nomes dos campos que vieram, para saber se o iFood diz o motivo e se dá para contestar. Não segura a confirmação: nunca rejeita (V3).
          void this.ifood.anotarFormaDoCancelamento?.(ig, ev);
        } else if (code === 'CARF' || code === 'CANCELLATION_REQUEST_FAILED') {
          // O iFood RECUSOU o cancelamento que o Regem pediu (INT-R1-73). O 202 do `requestCancellation` só diz que o pedido de
          // cancelar chegou; o resultado vem por evento (doc "Cancelamento" e "Order events": CAN = cancelado, CARF =
          // "Cancelamento rejeitado"). Antes o CARF era "só informativo" e confirmado: o pedido ficava cancelado no Regem e
          // ativo no iFood, sem ninguém saber. Agora vira caso urgente na central (o motivo do iFood, o que fazer), gravado
          // ANTES da confirmação; não gravou → sem ACK, volta. O Regem não reenvia sozinho: a doc não diz quais motivos passam.
          const r = await this.ifood.registrarCancelamentoRecusado(ig, ev);
          if (!r.gravado) continue;
          if (r.aberto) this.logger.warn(`loja ${ig.tenantId}: o iFood recusou o cancelamento do pedido ${String(ev.orderId).slice(0, 8)} — caso na central`);
        } else if (code === 'HSD' || code === 'HANDSHAKE_DISPUTE') {
          // DISPUTA (cliente pede cancelamento, reembolso ou mais tempo): vira caso na central de atendimento, com o
          // prazo do iFood. Gravado ANTES da confirmação de leitura; repetido, não abre outro (idempotente). Antes era
          // confirmado e jogado fora — sem ninguém ver, o prazo vencia e o iFood decidia sozinho.
          const r = await this.ifood.registrarDisputa(ig, ev);
          if (r.aberto) this.logger.log(`loja ${ig.tenantId}: disputa do pedido ${String(ev.orderId).slice(0, 8)} na central`);
          // Disputa numa forma que o Regem não lê (sem o id): não some em silêncio — a forma vai à telemetria (ERR-421),
          // gravada ANTES da confirmação (decisão do dono, 29/11): não gravou → sem ACK, volta.
          else if (!lerDisputa(ev) && !(await this.ifood.anotarEventoNaoTratado(ig, ev))) continue;
        } else if (code === 'HSS' || code === 'HANDSHAKE_SETTLEMENT') {
          // A disputa TERMINOU (aceita, recusada, vencida ou proposta aceita): o caso ganha o resultado e sai da fila. Sem o
          // caso da abertura (a gravação do HSD falhou e ele ainda vai voltar), o encerramento grava o caso JÁ resolvido e a
          // abertura tardia não abre nada (INT-R2-05) — antes o HSS era confirmado sem gravar nada. Sem o id da disputa: a
          // forma vai à telemetria ANTES da confirmação (como a disputa ilegível); não gravou → sem ACK, volta.
          if (!(await this.ifood.registrarEncerramento(ig, ev)) && !(await this.ifood.anotarEventoNaoTratado(ig, ev))) continue;
        } else if (code === 'OPA' || code === 'ORDER_PATCHED') {
          // O iFood ALTEROU o pedido (INT-R1-08; na produção, `changes[].changeType = DELETE_ITEMS`): vira o caso "Mudança no
          // pedido" na central, com o que saiu (o detalhe de agora contra o que chegou), urgente enquanto o pedido está na
          // loja — o mesmo caminho do cancelamento parcial da 99. A venda não muda sozinha (decisão 4A do pedido alterado:
          // o "PEDIDO ALTERADO" do Regem recusa pedido de plataforma). Sem o detalhe, ou com o pedido ainda fora do
          // Regem: sem ACK, volta.
          const r = await this.ifood.registrarPedidoAlterado(ig, ev);
          if (!r.gravado) continue;
          if (r.aberto) this.logger.log(`loja ${ig.tenantId}: o iFood alterou o pedido ${String(ev.orderId).slice(0, 8)} — caso na central`);
        } else if (code === 'DAR') {
          // O cliente pediu MUDANÇA DE ENDEREÇO (INT-R1-21): a resposta ao iFood ainda é pelo Gestor de Pedidos dele (a
          // forma do evento e a ação de responder não estão na doc que o Regem leu) — mas o operador fica sabendo: caso
          // urgente na central, gravado ANTES da confirmação.
          const r = await this.ifood.registrarPedidoDeEndereco(ig, ev);
          if (!r.gravado) continue;
          if (r.aberto) this.logger.log(`loja ${ig.tenantId}: pedido de mudança de endereço no pedido ${String(ev.orderId).slice(0, 8)} — caso na central`);
        } else if (deveAnotar(ev)) {
          // Ainda NÃO tratado — a volta do pedido, o desconhecido: era confirmado e jogado fora sem rastro; a forma (sem
          // valores) vai à telemetria da distribuição (ERR-421). Decisão do dono (29/11, a recomendada da auditoria de
          // Integrações): o diagnóstico é gravado ANTES da confirmação — se não gravou, sem ACK e o iFood repete.
          if (!(await this.ifood.anotarEventoNaoTratado(ig, ev))) continue;
        }
        // Demais códigos (só informativos): nada a fazer — reconhecidos.
        processados.push(ev);
      } catch (e: any) {
        this.logger.warn(`evento ${code} ${ev.orderId}: ${e?.message ?? e} — sem ACK, volta no próximo polling`);
      }
    }
    const gravados = Date.now();
    // O resultado da confirmação de leitura conta (INT-R1-27): o lote que o iFood recusou ou que não chegou não é
    // "confirmado" na linha do log — ele volta no próximo polling e é reprocessado (idempotente).
    const ack = await this.ifood.acknowledge(ig, processados);
    const confirmados = Date.now();
    const pendentes = eventos.length - processados.length;
    const semAck = ack?.pendentes ?? 0;
    this.logger.log(
      `loja ${ig.tenantId}: ${processados.length - semAck} evento(s)${pendentes ? `, ${pendentes} para repetir` : ''}` +
        `${semAck ? `, ${semAck} sem confirmação de leitura` : ''}` +
        ` (polling ${lidos - inicio} ms, gravação ${gravados - lidos} ms, confirmação ${confirmados - gravados} ms)`,
    );
  }
}
