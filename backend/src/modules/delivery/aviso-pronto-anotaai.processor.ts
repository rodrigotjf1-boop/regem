import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { CuidadosAnotaAiService } from '../cuidados-anotaai/cuidados-anotaai.service';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O "FICOU PRONTO" DA RETIRADA FEITA PELO ANOTA AI, pelo WhatsApp da loja (o "sim" do dono, 28/12/2026; mig 652). Medido na
 * loja-piloto: 93 retiradas em 7 dias, metade esperando mais de 19 minutos no balcão sem o cliente saber. O pronto nasce no KDS da
 * loja e sobe pelo sync, sem evento na nuvem: por isso a rotina, de 30 em 30 s, como a da 99 (`aviso-da-99.processor.ts`).
 *
 * Só entra a loja que ligou o ajuste e o pedido pronto há até 10 minutos (ligar o ajuste não avisa o de uma hora atrás). A vez é
 * gravada antes do envio. Na mesma volta, o caso do endereço fora da área que alguém já decidiu se resolve.
 */
@Injectable()
export class AvisoProntoAnotaAiProcessor {
  private readonly logger = new Logger('AvisoProntoAnotaAi');
  private rodando = false;
  static readonly POR_VOLTA = 100;
  static readonly JANELA_MIN = 10;

  constructor(
    private readonly cuidados: CuidadosAnotaAiService,
    private readonly delivery: DeliveryService,
    private readonly events: EventEmitter2,
  ) {}

  // ONDE RODA: só na nuvem (o WhatsApp da loja e o Atendimento moram lá).
  @Interval(30_000)
  async processar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.parte('avisar os prontos', () => this.avisarOsProntos());
      await this.parte('resolver os casos', () => this.cuidados.resolverOsDecididos((e, d) => this.events.emit(e, d)));
    } finally {
      this.rodando = false;
    }
  }

  /** Uma parte que falha não leva a outra; o banco ainda sem a mig 652 não enche o log. */
  private async parte(nome: string, fazer: () => Promise<number>): Promise<void> {
    try {
      await fazer();
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code !== '42703' && code !== '42P01') this.logger.warn(`Anota AI: ${nome} falhou — ${e?.message ?? e}`);
    }
  }

  async avisarOsProntos(soDaEmpresa?: string): Promise<number> {
    let n = 0;
    for (const p of await this.cuidados.prontosParaAvisar(AvisoProntoAnotaAiProcessor.POR_VOLTA, AvisoProntoAnotaAiProcessor.JANELA_MIN, soDaEmpresa)) {
      if (!(await this.cuidados.pegarAVezDoPronto(p))) continue;
      if ((await this.delivery.avisarProntoDoAnotaAi(p.tenantId, p.id)).saiu) n++;
    }
    if (n) this.logger.log(`Anota AI: ${n} cliente(s) avisado(s) de que a retirada ficou pronta`);
    return n;
  }
}
