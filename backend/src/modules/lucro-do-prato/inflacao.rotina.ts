import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { buscarUrlPublica, lerCorpoAte } from '../../common/ssrf-guard';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ENDERECO_DA_INFLACAO, lerInflacao } from './inflacao-de-comer-fora';
import { linhas, semOsDados, semTabela } from './lucro.comum';

/** O número muda uma vez por mês, num dia que o IBGE marca: uma leitura por dia basta. */
const HORAS_ENTRE_LEITURAS = 20;
const PRAZO_MS = 30_000;
/** A resposta tem menos de 3 KB. */
const TETO_DA_RESPOSTA = 200 * 1024;

// A INFLAÇÃO DE COMER FORA, UMA VEZ POR DIA (LP-8): um pedido público, sem nada das lojas, para o Regem inteiro. O que não veio, ou veio de
// outro jeito, deixa tudo como estava; a volta da hora seguinte tenta de novo. A rede vem antes, e a gravação depois, numa instrução só.
@Injectable()
export class InflacaoRotina {
  private readonly log = new Logger('InflacaoDeComerFora');
  private rodando = false;
  /** Só o teste troca (a rede simulada). O endereço é conferido, e a resposta tem teto. */
  buscar: (url: string, init: RequestInit) => Promise<Response | null> = (url, init) => buscarUrlPublica(url, init);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (a tabela é só nuvem, mig 645; a chave única `lucroDoPratoLigado` é sempre "não" no servidor da loja).
  // De hora em hora, das 5 às 22: a primeira volta do dia lê, e as outras acham a leitura feita (a hora dela está no banco, V104).
  @Cron('50 20 5-22 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!lucroDoPratoLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const lidos = await this.volta();
      if (lidos) this.log.log(`A inflação de comer fora: ${lidos} lugar(es) lido(s).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 645 ainda
      this.log.warn(`A inflação de comer fora não foi lida agora (${semOsDados(e)}). O número guardado continua, com o mês dele.`);
    } finally {
      this.rodando = false;
    }
  }

  /** Quantos lugares foram lidos; zero quando a leitura de hoje já existe. */
  async volta(): Promise<number> {
    const [{ em_dia: emDia }] = linhas(
      await this.db.execute(sql`select coalesce(max(lido_em) > now() - make_interval(hours => ${HORAS_ENTRE_LEITURAS}::int), false) as em_dia from lucro_inflacao`),
    );
    if (emDia) return 0;
    const res = await this.buscar(ENDERECO_DA_INFLACAO, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(PRAZO_MS) });
    if (!res) throw new Error('o endereço não é público ou mudou de lugar');
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`o site respondeu ${res.status}`);
    }
    const corpo = await lerCorpoAte(res, TETO_DA_RESPOSTA);
    if (!corpo) throw new Error('a resposta passou do tamanho que se lê');
    const lidos = lerInflacao(JSON.parse(corpo.toString('utf8')));
    await this.db.execute(sql`
      insert into lucro_inflacao (lugar, mes, centesimos, lido_em)
      select x.lugar, x.mes, x.centesimos, now() from jsonb_to_recordset(${JSON.stringify(lidos)}::jsonb) as x(lugar text, mes text, centesimos integer)
      on conflict (lugar) do update set mes = excluded.mes, centesimos = excluded.centesimos, lido_em = excluded.lido_em`);
    return lidos.length;
  }
}
