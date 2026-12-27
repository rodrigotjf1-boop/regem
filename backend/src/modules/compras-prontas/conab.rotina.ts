import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { buscarUrlPublica } from '../../common/ssrf-guard';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { ufValida } from '../vencimento-regras/vencimento-regras';
import { agoraNaLoja, linhas, listaPg, semOsDados, semTabela } from './compras-prontas.comum';
import { ENDERECO, FONTES, LeitorDaConab, segundaDaSemana, SEMANAS_GUARDADAS, type Fonte, type PrecoPublicado, type Recorte } from './conab';

/** Uma tentativa por dia em cada arquivo, para o Regem inteiro, tenha dado certo ou não: o preço é da semana, e o site é público. */
const HORAS_ENTRE_TENTATIVAS = 20;
/** O arquivo inteiro tem de chegar neste tempo. */
const PRAZO_MS = 5 * 60_000;
/** A cada tantos pedaços lidos, a vez passa para o que mais o servidor tem a fazer. */
const PEDACOS_SEGUIDOS = 8;
const PRECOS_POR_VEZ = 500;

type Carimbo = { etag: string | null; modificadoEm: string | null };
export type LeituraDaConab = { fonte: Fonte; desfecho: 'leu' | 'nada_novo' | 'falhou'; precos: number };

// O PREÇO DO MERCADO, UMA VEZ POR DIA (CF-7): os dois arquivos públicos da Conab, lidos em pedaços e guardados só nos estados das lojas.
// Nada das lojas vai no pedido. O arquivo que não veio, que veio pela metade ou que não é mais aquele deixa tudo como estava: o preço
// guardado continua com a data dele, e a tela diz quando ele envelheceu. A rede vem antes, e a transação só depois de tudo lido (V167).
@Injectable()
export class ConabRotina {
  private readonly log = new Logger('PrecoDoMercado');
  private rodando = false;
  /** Só o teste troca (a rede simulada). O endereço é conferido, e a resposta vem em pedaços. */
  buscar: (url: string, init: RequestInit) => Promise<Response | null> = (url, init) => buscarUrlPublica(url, init);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 623; a chave única `comprasProntasLigada` é sempre "não" no servidor da loja).
  // De hora em hora, das 5 às 22: a primeira volta do dia lê, e as outras acham a vez já dada (a hora está no banco, V104).
  @Cron('25 35 5-22 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!comprasProntasLigada() || this.rodando) return;
    this.rodando = true;
    try {
      for (const l of await this.volta()) if (l.desfecho === 'leu') this.log.log(`Preço do mercado (${l.fonte}): ${l.precos} preço(s) lido(s).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 623 ainda
      this.log.error(`A leitura do preço do mercado falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Os arquivos que ainda não foram tentados hoje. `soDaEmpresa`: só no teste (V32), para os estados serem os das lojas dele. */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<LeituraDaConab[]> {
    const ufs = await this.estados(soDaEmpresa);
    const lidas: LeituraDaConab[] = [];
    if (!ufs.length) return lidas;
    for (const fonte of FONTES) {
      const guardado = await this.pegar(fonte, agora);
      if (guardado) lidas.push(await this.ler(fonte, ufs, guardado, agora));
    }
    return lidas;
  }

  /** Os estados das lojas de todas as empresas, pelo cadastro fiscal e pelo endereço da loja. */
  private async estados(soDaEmpresa?: string): Promise<string[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select distinct upper(btrim(x.uf)) as uf
          from (select tenant_id, uf from fiscal_config union all select tenant_id, end_estado from cardapio_config) x
          join empresa e on e.id = x.tenant_id and e.deleted_at is null
         where x.uf is not null ${soDaEmpresa ? sql`and x.tenant_id = ${soDaEmpresa}::uuid` : sql``}`),
    );
    return [...new Set(lidas.flatMap((l) => ufValida(l.uf) ?? []))].sort();
  }

  /** A vez do dia, numa gravação só: dois processos nunca leem o mesmo arquivo. Nulo: já foi tentado hoje. */
  private async pegar(fonte: Fonte, agora: Date): Promise<(Carimbo & { ufs: string[] }) | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        insert into conab_leitura (fonte, tentou_em) values (${fonte}, ${agora.toISOString()}::timestamptz)
        on conflict (fonte) do update set tentou_em = excluded.tentou_em
         where conab_leitura.tentou_em is null or conab_leitura.tentou_em <= excluded.tentou_em - make_interval(hours => ${HORAS_ENTRE_TENTATIVAS}::int)
        returning etag, modificado_em, ufs`),
    );
    return l ? { etag: l.etag ?? null, modificadoEm: l.modificado_em ?? null, ufs: l.ufs ?? [] } : null;
  }

  private async ler(fonte: Fonte, ufs: string[], guardado: Carimbo & { ufs: string[] }, agora: Date): Promise<LeituraDaConab> {
    const instante = agora.toISOString();
    try {
      const recorte: Recorte = { ufs: new Set(ufs), hoje: agoraNaLoja(null, agora).dia };
      // Loja num estado que ainda não estava guardado: o arquivo de sempre interessa de novo, inteiro.
      const arquivo = await this.baixar(fonte, recorte, ufs.every((uf) => guardado.ufs.includes(uf)) ? guardado : null);
      if (!arquivo) {
        await this.db.execute(sql`update conab_leitura set lido_em = ${instante}::timestamptz, erro = null where fonte = ${fonte}`);
        return { fonte, desfecho: 'nada_novo', precos: 0 };
      }
      await this.guardar(fonte, recorte, arquivo, instante);
      return { fonte, desfecho: 'leu', precos: arquivo.precos.length };
    } catch (e) {
      if (semTabela(e)) throw e;
      const motivo = semOsDados(e);
      this.log.warn(`Preço do mercado (${fonte}): não deu para ler hoje (${motivo}). O que está guardado continua, com a data dele.`);
      await this.db.execute(sql`update conab_leitura set erro = ${motivo} where fonte = ${fonte}`);
      return { fonte, desfecho: 'falhou', precos: 0 };
    }
  }

  /** O arquivo lido até o fim, ou nulo se ele não mudou desde a última vez. */
  private async baixar(fonte: Fonte, recorte: Recorte, carimbo: Carimbo | null): Promise<(Carimbo & { precos: PrecoPublicado[] }) | null> {
    const res = await this.buscar(ENDERECO[fonte], {
      headers: {
        ...(carimbo?.etag ? { 'If-None-Match': carimbo.etag } : {}),
        ...(carimbo?.modificadoEm ? { 'If-Modified-Since': carimbo.modificadoEm } : {}),
      },
      signal: AbortSignal.timeout(PRAZO_MS),
    });
    if (!res) throw new Error('o endereço não é público ou mudou de lugar');
    if (res.status === 304 && carimbo) return null;
    const corpo = res.status === 200 ? res.body?.getReader() : null;
    if (!corpo) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`o site respondeu ${res.status}`);
    }
    const leitor = new LeitorDaConab(fonte, recorte);
    try {
      for (let n = 1; ; n++) {
        const { done, value } = await corpo.read();
        if (done) break;
        leitor.escrever(value);
        if (n % PEDACOS_SEGUIDOS === 0) await new Promise((seguir) => setImmediate(seguir));
      }
    } catch (e) {
      await corpo.cancel().catch(() => undefined);
      throw e;
    }
    // O carimbo volta no próximo pedido como veio; comprido demais, não é um carimbo.
    const curto = (t: string | null) => (t && t.length <= 200 ? t : null);
    return { precos: leitor.terminar().precos, etag: curto(res.headers.get('etag')), modificadoEm: curto(res.headers.get('last-modified')) };
  }

  /** Tudo ou nada: os preços novos ou corrigidos, a saída das semanas velhas e o carimbo do arquivo. */
  private async guardar(fonte: Fonte, recorte: Recorte, { precos, etag, modificadoEm }: Carimbo & { precos: PrecoPublicado[] }, instante: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < precos.length; i += PRECOS_POR_VEZ) {
        // Cada produto aparece uma vez por semana, estado e nível: o leitor já somou os dias (V135).
        await tx.execute(sql`
          insert into conab_preco (uf, fonte, nivel, chave, semana, data, nome, unidade, preco)
          select x.uf, ${fonte}, x.nivel, x.chave, x.semana, x.data, x.nome, x.unidade, x.preco
            from jsonb_to_recordset(${JSON.stringify(precos.slice(i, i + PRECOS_POR_VEZ))}::jsonb)
                 as x(uf text, nivel text, chave text, semana date, data date, nome text, unidade text, preco numeric)
          on conflict (uf, fonte, nivel, chave, semana) do update
             set data = excluded.data, nome = excluded.nome, unidade = excluded.unidade, preco = excluded.preco
           where (conab_preco.data, conab_preco.nome, conab_preco.unidade, conab_preco.preco)
                 is distinct from (excluded.data, excluded.nome, excluded.unidade, excluded.preco)`);
      }
      await tx.execute(sql`
        delete from conab_preco where fonte = ${fonte} and semana < ${segundaDaSemana(somarDias(recorte.hoje, -7 * SEMANAS_GUARDADAS))}::date`);
      await tx.execute(sql`
        update conab_leitura
           set lido_em = ${instante}::timestamptz, erro = null, etag = ${etag}, modificado_em = ${modificadoEm}, ufs = ${listaPg([...recorte.ufs])}::text[]
         where fonte = ${fonte}`);
    });
  }
}
