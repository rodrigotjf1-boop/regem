import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { alinharAsDatas } from './alinhar';
import { linhas, semTabela } from './fiscalizacao.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * As datas dos papéis de fiscal em Vencimentos, pela conta da peça. Quase sempre não há o que mudar: quem mexe no papel ou nos ajustes já acerta na hora. Sobra
 * o que ninguém mexeu — o auto que já estava guardado quando a peça foi ligada, e o feriado que a loja marcou depois.
 */
@Injectable()
export class FiscalizacaoVoltaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Uma transação por empresa. `soDaEmpresa` é só do teste (V32). Devolve quantos papéis mudaram. */
  async acertar(soDaEmpresa?: string, agora = new Date()): Promise<number> {
    if (!fiscalizacaoLigada()) return 0;
    const empresas = linhas(
      await this.db.execute(sql`
        select distinct p.tenant_id::text as id from vencimento_papel p
         where p.tipo = 'auto_infracao' and p.situacao = 'guardado' and p.apagado_em is null and p.substituido_em is null and p.encerrado_em is null
           ${soDaEmpresa ? sql`and p.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by 1`),
    );
    let mudaram = 0;
    for (const { id } of empresas) mudaram += (await repetirNoImpasse(() => this.db.transaction((tx: any) => alinharAsDatas(tx, id, agora)))).length;
    return mudaram;
  }
}

// A rotina da fiscalização (fase QF1; mig 633). Não manda mensagem a ninguém: quem avisa do dia seguro é a volta de avisos do Mister, que não depende desta nem da
// tela. Com a peça desligada, sai na primeira linha.
@Injectable()
export class FiscalizacaoRotina {
  private readonly log = new Logger('Fiscalizacao');
  private rodando = false;

  constructor(private readonly volta: FiscalizacaoVoltaService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 633; `fiscalizacaoLigada()` é falsa no servidor da loja). A cada 15 minutos pelo relógio.
  @Cron('25 */15 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!fiscalizacaoLigada() || this.rodando) return;
    this.rodando = true;
    try {
      const mudaram = await this.volta.acertar();
      if (mudaram) this.log.log(`Fiscalização: a data de ${mudaram} papel(éis) foi acertada em Vencimentos.`);
    } catch (e: any) {
      if (semTabela(e)) return; // o banco sem a 633 ainda
      const erro = e?.cause ?? e;
      this.log.error(`A volta da fiscalização falhou: ${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`);
    } finally {
      this.rodando = false;
    }
  }
}
