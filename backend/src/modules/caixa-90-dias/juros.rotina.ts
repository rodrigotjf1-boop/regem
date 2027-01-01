import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { type Buscar, lerDoBancoCentral } from '../../common/banco-central';
import { buscarUrlPublica } from '../../common/ssrf-guard';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linhas, semTabela } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { TIPOS_DE_CREDITO, type TipoDeCredito } from './credito';
import { CODIGO_DO_JURO, enderecoDoJuro, lerJuroDaSemana } from './juros-do-banco-central';

/** Uma tentativa por dia em cada tipo, para o Regem inteiro, tenha dado certo ou não: a lista muda uma vez por semana, e o site é público. */
const HORAS_ENTRE_TENTATIVAS = 20;

export type LeituraDoJuro = { tipo: TipoDeCredito; desfecho: 'leu' | 'falhou' };

// O JURO DE CADA TIPO DE CRÉDITO, UMA VEZ POR DIA (CX-7), da lista pública do Banco Central. Nada das empresas vai no pedido. A que não veio,
// ou veio pela metade, deixa a guardada como estava, com a semana dela: a tela diz de que semana é a taxa. A rede vem antes da gravação (V167).
@Injectable()
export class JurosDoBancoCentralRotina {
  private readonly log = new Logger('JurosDoBancoCentral');
  private rodando = false;
  /** Só o teste troca (a rede simulada). O endereço é conferido. */
  buscar: Buscar = (url, init) => buscarUrlPublica(url, init);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (a tabela é só nuvem, mig 648; a chave única `caixa90DiasLigado` é sempre "não" no servidor da loja).
  // De hora em hora, das 6 às 22: a primeira volta do dia lê, e as outras acham a vez já dada (a hora está no banco, V104).
  @Cron('35 25 6-22 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!caixa90DiasLigado() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 648 ainda
      this.log.error(`A leitura dos juros falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Os tipos que ainda não foram tentados hoje, um depois do outro. */
  async volta(agora = new Date()): Promise<LeituraDoJuro[]> {
    const lidos: LeituraDoJuro[] = [];
    for (const tipo of TIPOS_DE_CREDITO) if (await this.pegar(tipo, agora)) lidos.push(await this.ler(tipo, agora));
    return lidos;
  }

  /** A vez do dia, numa gravação só: dois processos nunca pedem o mesmo. */
  private async pegar(tipo: TipoDeCredito, agora: Date): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        update bc_juro set tentou_em = ${agora.toISOString()}::timestamptz
         where tipo = ${tipo} and (tentou_em is null or tentou_em <= ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_ENTRE_TENTATIVAS}::int))
        returning tipo`),
    );
    return r.length > 0;
  }

  private async ler(tipo: TipoDeCredito, agora: Date): Promise<LeituraDoJuro> {
    const codigo = CODIGO_DO_JURO[tipo];
    try {
      const j = lerJuroDaSemana(await lerDoBancoCentral(this.buscar, enderecoDoJuro(codigo), 'a lista de juros'), codigo);
      // A semana guardada nunca volta para uma mais velha.
      await this.db.execute(sql`
        update bc_juro set codigo = ${codigo}, de = ${j.de}::date, ate = ${j.ate}::date, ano_centesimos = ${j.anoCentesimos}, bancos = ${j.bancos}, lida_em = ${agora.toISOString()}::timestamptz, erro = null
         where tipo = ${tipo} and (ate is null or ate <= ${j.ate}::date)`);
      return { tipo, desfecho: 'leu' };
    } catch (e) {
      if (semTabela(e)) throw e;
      const motivo = semOsDados(e).slice(0, 200);
      this.log.warn(`Juros do Banco Central (${tipo}): não deu para ler hoje (${motivo}). A taxa guardada continua, com a semana dela.`);
      await this.db.execute(sql`update bc_juro set erro = ${motivo} where tipo = ${tipo}`);
      return { tipo, desfecho: 'falhou' };
    }
  }
}
