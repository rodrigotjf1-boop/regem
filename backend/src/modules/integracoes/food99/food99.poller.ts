import { ehServidorLocal } from '../../../common/modo';
import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { FalhasDoPoller } from '../../../common/falhas-do-poller';
import { Food99Service } from './food99.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Poller da nuvem para o 99food. O 99food NÃO tem endpoint de "listar pedidos"
// (pedidos novos chegam só por webhook), então este poller NÃO descobre pedidos —
// ele RECONCILIA: (1) os cancelamentos pendentes (blindagem): reenvia o
// requestCancellation dos pedidos cujo cancel não foi aceito, com backoff, até o
// 99food confirmar (errno 0); (2) o "saiu para entrega" da ENTREGA DA LOJA (mig 294):
// avisa a 99 dos pedidos despachados — inclusive os despachados no servidor da loja,
// onde a integração não existe; (3) a volta: a entrega da loja despachada pelo APP da 99
// (a 99 não tem webhook disso) anda para "em rota" no Regem — `verificarSaidaPeloAppDa99`.
// Não roda no EDGE (integração é cloud-first).
@Injectable()
export class Food99Poller {
  private readonly logger = new Logger('Food99Poller');
  // Falha de rede passageira = aviso; erro só se a loja ficar 5 min sem resposta (ERR-244).
  private readonly falhas = new FalhasDoPoller(this.logger);
  private rodando = false;
  constructor(private readonly food99: Food99Service) {}

  @Interval(30000)
  async tick() {
    if (ehServidorLocal()) return;
    if (this.rodando) return; // evita sobreposição
    this.rodando = true;
    try {
      const integs = await this.food99.integracoesAtivas();
      for (const ig of integs) {
        try {
          const n = await this.food99.reconciliarCancels(ig);
          if (n) this.logger.log(`loja ${ig.appShopId}: ${n} cancelamento(s) reconciliado(s)`);
          const d = await this.food99.reconciliarDespachos(ig);
          if (d) this.logger.log(`loja ${ig.appShopId}: ${d} saída(s) para entrega avisada(s) à 99`);
          const s = await this.food99.verificarSaidaPeloAppDa99(ig);
          if (s.saidas) this.logger.log(`loja ${ig.appShopId}: ${s.saidas} saída(s) pelo app da 99 refletida(s) no Regem`);
          // A conferência da saída tem a sua sequência de falhas POR LOJA (INT-R4-10): a volta em que a 99 não deu o detalhe
          // de nenhum pedido perguntado conta (o erro dos 5 min e a volta valem); um detalhe que respondeu é a recuperação;
          // a volta sem ninguém a perguntar não conta nem zera. Antes os tempos esgotados viravam "nada saiu" em silêncio.
          const prefixoSaida = `poller 99food loja ${ig.appShopId} (saída pelo app da 99)`;
          if (s.comResposta) this.falhas.funcionou(`saida:${ig.appShopId}`, prefixoSaida);
          else if (s.perguntados)
            this.falhas.semLeituraValida(`saida:${ig.appShopId}`, prefixoSaida, `a 99 não respondeu o detalhe de nenhum dos ${s.perguntados} pedido(s) perguntado(s)`);
          // O despacho que o servidor da loja ADIOU (INT-R4-02, 2ª parte): aplicado quando o pedido já foi aceito na loja — o
          // reenvio da 99 sozinho perdia o 140 se o aceite demorasse mais que ele.
          const a = await this.food99.retomarDespachosAdiados(ig);
          if (a) this.logger.log(`loja ${ig.appShopId}: ${a} despacho(s) adiado(s) aplicado(s) depois do aceite na loja`);
          // A conclusão que o servidor da loja ADIOU (INT-R1-68): guardada antes do "ok" à 99, aplicada depois do aceite.
          const c = await this.food99.retomarConclusoesAdiadas(ig);
          if (c) this.logger.log(`loja ${ig.appShopId}: ${c} conclusão(ões) adiada(s) aplicada(s) depois do aceite na loja`);
          // A situação da loja na 99 (para o atendente virtual): chega pelo aviso `shopStatus`; aqui só relê quando falta
          // ou passou de 6 h — umas 4 leituras por dia por loja. Nunca lança.
          await this.food99.atualizarSituacaoSeVelha(ig);
          this.falhas.funcionou(String(ig.appShopId), `poller 99food loja ${ig.appShopId}`);
        } catch (e: any) {
          this.falhas.falhou(String(ig.appShopId), `poller 99food loja ${ig.appShopId}`, e);
        }
      }
    } finally {
      this.rodando = false;
    }
  }
}
