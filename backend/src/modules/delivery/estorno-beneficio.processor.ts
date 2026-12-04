import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { DeliveryService } from './delivery.service';
import { anotarErroDoEstorno, NOME_DO_BENEFICIO, pegarEstornosDaVez, resolverEstornoPendente } from './estorno-beneficio-pendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O ESTORNO DOS BENEFÍCIOS QUE FALTA no pedido cancelado (PROMO-R1-02 da auditoria de Promoções, rodada 1; mig 9XX).
 *
 * O cancelamento guarda uma pendência por benefício (cashback e pontos da fidelidade) e tenta na hora, três vezes. O que não saiu
 * — o banco ocupado, a leitura da opção "devolver o cashback gasto" que caiu, o processo que reiniciou no meio — esta rotina tenta
 * de novo, a cada 2 minutos, até o desfecho: sem janela de tempo (V147). Cada tentativa é a MESMA do cancelamento
 * (`DeliveryService.tentarEstornoDoBeneficio`, idempotente: o que já voltou não volta duas vezes), com a opção da loja lida dentro.
 *
 * ONDE RODA: nos dois lados. A pendência não sincroniza — é de quem cancelou (`FILA_DE_SAIDA` no daemon) —, então cada máquina só
 * vê as suas. A vez é pega numa gravação só (`pegarEstornosDaVez`: soma a tentativa e afasta a próxima, `skip locked` — V151), e a
 * espera fica no `where`, com índice (V84): o que falha seguidas vezes não toma a vez dos outros.
 */
@Injectable()
export class EstornoBeneficioProcessor {
  private readonly logger = new Logger('EstornoBeneficio');
  private rodando = false;
  /** Pendências por volta (o teste diminui). */
  lote = 50;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: DeliveryService,
  ) {}

  /** `soEmpresas`: só para o teste (no CI as specs dividem o banco). O `@Interval` não passa nada. Devolve quantos terminaram. */
  // ONDE RODA: nos DOIS lados de propósito (ERR-075) — a pendência é de quem cancelou (a tabela não sincroniza): a nuvem termina
  // os estornos dos cancelamentos feitos nela e o servidor da loja, os dele.
  @Interval(120_000)
  async processar(soEmpresas?: string[]): Promise<number> {
    if (this.rodando) return 0;
    this.rodando = true;
    try {
      return await this.retomarOsQueFaltam(soEmpresas);
    } catch (e: any) {
      this.logger.warn(`estorno dos benefícios pendentes: a volta falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }

  private async retomarOsQueFaltam(soEmpresas?: string[]): Promise<number> {
    let vez: Awaited<ReturnType<typeof pegarEstornosDaVez>>;
    try {
      vez = await pegarEstornosDaVez(this.db, this.lote, soEmpresas);
    } catch (e: any) {
      // Sem a tabela (a migration ainda não chegou a esta máquina): só as tentativas na hora, como antes.
      if (e?.code === '42P01' || e?.cause?.code === '42P01') {
        this.logger.warn('estorno dos benefícios pendentes: a tabela ainda não existe nesta máquina — só as tentativas na hora');
        return 0;
      }
      throw e;
    }
    let feitos = 0;
    for (const p of vez) {
      const oQue = NOME_DO_BENEFICIO[p.beneficio] ?? p.beneficio;
      try {
        await this.delivery.tentarEstornoDoBeneficio(p.tenant_id, p.pedido_id, p.beneficio);
        await resolverEstornoPendente(this.db, p.tenant_id, p.pedido_id, p.beneficio);
        feitos++;
        this.logger.warn(`pedido ${p.pedido_id} cancelado: o estorno de ${oQue} que tinha falhado foi feito agora (tentativa ${p.tentativas})`);
      } catch (e: any) {
        await anotarErroDoEstorno(this.db, p.id, e);
        this.logger.error(`pedido ${p.pedido_id} cancelado: o estorno de ${oQue} falhou de novo (tentativa ${p.tentativas}) — ${e?.message ?? e}`);
      }
    }
    return feitos;
  }
}
