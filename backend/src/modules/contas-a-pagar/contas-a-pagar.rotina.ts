import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { semTabela } from './contas.comum';
import { VoltaDasContasService } from './volta-das-contas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A rotina das contas a pagar (fase C1; mig 613). DESLIGADA de fábrica: só roda com `CONTAS_CONFERIDAS=1` no serviço da nuvem (o dono
// liga). O que ela faz está em `volta-das-contas.service.ts`.
@Injectable()
export class ContasAPagarRotina {
  private readonly log = new Logger('ContasAPagar');
  private rodando = false;

  constructor(private readonly contas: VoltaDasContasService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 613; a chave única `contasConferidasLigada` é sempre "não" no servidor da
  // loja). A cada 3 minutos pelo relógio: é o tempo que a conta lançada no computador da loja leva para aparecer em "A conferir".
  @Cron('25 */3 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!contasConferidasLigada() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.contas.volta();
      if (v.empresas || v.daLoja || v.noExtrato)
        this.log.log(`Contas a pagar: ${v.empresas} empresa(s) começando, ${v.daLoja} conta(s) que vieram da loja, ${v.noExtrato} pagamento(s) no extrato.`);
    } catch (e: any) {
      if (semTabela(e)) return; // o banco sem a 613 ainda
      const erro = e?.cause ?? e;
      this.log.error(`A volta das contas a pagar falhou: ${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`);
    } finally {
      this.rodando = false;
    }
  }
}
