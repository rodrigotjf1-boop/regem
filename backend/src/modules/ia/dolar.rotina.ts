import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { type Buscar, lerDoBancoCentral } from '../../common/banco-central';
import { dataNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { ehServidorLocal } from '../../common/modo';
import { buscarUrlPublica } from '../../common/ssrf-guard';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { type Dolar, enderecoDoDolar, lerDolarDaResposta, ultimaHoraDaCotacao } from './dolar-do-banco-central';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Entre uma tentativa e a outra, quando a do dia falhou: a rotina passa de hora em hora. */
const MINUTOS_ENTRE_TENTATIVAS = 50;
const codigoDe = (e: any): string | undefined => e?.code ?? e?.cause?.code;

// O DÓLAR DO DIA (D-AG-79, mig 672), lido UMA vez por dia para o Regem inteiro, pelo mesmo caminho dos juros (`caixa-90-dias/juros.rotina.ts`). Nada das
// empresas vai no pedido. A leitura que falha guarda o motivo e deixa a cotação como estava, com o dia dela. A rede vem antes da gravação (V167).
@Injectable()
export class DolarDoBancoCentralRotina {
  private readonly log = new Logger('DolarDoBancoCentral');
  private rodando = false;
  /** Só o teste troca (a rede simulada). O endereço é conferido. */
  buscar: Buscar = (url, init) => buscarUrlPublica(url, init);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (a tabela é só nuvem, mig 672, e o servidor da loja volta na primeira linha). De hora em hora: a primeira volta depois das
  // 14h30 lê o fechamento do dia, e as outras acham a vez já dada (a hora está no banco, V104).
  @Cron('50 40 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (codigoDe(e) === '42P01') return; // o banco sem a 672 ainda
      this.log.error(`A leitura do dólar falhou ao gravar (${codigoDe(e) ?? 'sem código'}).`);
    } finally {
      this.rodando = false;
    }
  }

  /** null: não era a vez. */
  async volta(agora = new Date()): Promise<{ desfecho: 'leu' | 'falhou' } | null> {
    if (!(await this.pegar(agora))) return null;
    let dolar: Dolar;
    try {
      const hoje = dataNoFuso(agora);
      dolar = lerDolarDaResposta(await lerDoBancoCentral(this.buscar, enderecoDoDolar(hoje), 'a cotação do dólar'), hoje);
    } catch (e: any) {
      const motivo = String(e?.message ?? 'o site não respondeu').slice(0, 200);
      this.log.warn(`Dólar do Banco Central: não deu para ler agora (${motivo}). A cotação guardada continua, com o dia dela.`);
      await this.db.execute(sql`update bc_dolar set erro = ${motivo} where moeda = 'USD'`);
      return { desfecho: 'falhou' };
    }
    // A cotação guardada nunca volta para uma mais velha.
    await this.db.execute(sql`
      update bc_dolar set venda = ${dolar.venda}::numeric, dia = ${dolar.dia}::date, lida_em = ${agora.toISOString()}::timestamptz, erro = null
       where moeda = 'USD' and (dia is null or dia <= ${dolar.dia}::date)`);
    return { desfecho: 'leu' };
  }

  /** A vez, numa gravação só: dois processos nunca pedem o mesmo. É a vez quando nada foi lido desde a última hora da cotação. */
  private async pegar(agora: Date): Promise<boolean> {
    const em = agora.toISOString();
    const r: any = await this.db.execute(sql`
      update bc_dolar set tentou_em = ${em}::timestamptz
       where moeda = 'USD'
         and (lida_em is null or lida_em < ${instanteDe(ultimaHoraDaCotacao(agora))})
         and (tentou_em is null or tentou_em <= ${em}::timestamptz - make_interval(mins => ${MINUTOS_ENTRE_TENTATIVAS}::int))
      returning moeda`);
    return ((r?.rows ?? r ?? []) as any[]).length > 0;
  }
}
