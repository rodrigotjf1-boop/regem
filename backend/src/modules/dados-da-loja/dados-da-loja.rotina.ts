import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { VoltaDosDadosService } from './volta-dos-dados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A rotina dos dados da loja (fase CD1; mig 624): a cópia que passou do prazo sai. Não manda mensagem a ninguém: quem avisa do dia seguro é a volta
// de avisos do Mister (`mister/mister-avisos-dados-da-loja.ts`). Sem pedido nenhum, lê uma vez e não faz nada.
@Injectable()
export class DadosDaLojaRotina {
  private readonly log = new Logger('DadosDaLoja');
  private rodando = false;

  constructor(private readonly volta: VoltaDosDadosService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 624). A cada 10 minutos pelo relógio: a página já recusa a cópia vencida na mesma hora; aqui
  // ela só deixa de ficar guardada.
  @Cron('40 */10 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const { sairam } = await this.volta.tirarAsVencidas();
      if (sairam) this.log.log(`Dados da loja: ${sairam} cópia(s) vencida(s) saíram.`);
    } catch (e: any) {
      if (semTabela(e)) return; // o banco sem a 624 ainda
      const erro = e?.cause ?? e;
      this.log.error(`A volta dos dados da loja falhou: ${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`);
    } finally {
      this.rodando = false;
    }
  }
}
