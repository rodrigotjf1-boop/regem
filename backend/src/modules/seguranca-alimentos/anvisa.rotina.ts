import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { buscarUrlPublica } from '../../common/ssrf-guard';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { dbForaDaEmpresa } from '../../db/pool-com-empresa';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { linhas, oErro, segurancaDosAlimentosDisponivel } from './alimentos.comum';
import { ENDERECO_DA_LISTA, LeitorDaAnvisa, ListaRecusada, type ListaLida } from './anvisa-csv';
import { cruzarEmpresa, lerListaGuardada } from './cruzamento';
import { prepararLista } from './recolhidos-contas';

/** Uma leitura boa por dia, para o Regem inteiro: a lista é a mesma para todas as lojas. */
const HORAS_ENTRE_LEITURAS = 20;
/** A que não deu certo se tenta outra vez no mesmo dia; pelo botão da tela, bem antes. */
const MINUTOS_DEPOIS_DA_FALHA = 180;
export const MINUTOS_PELO_BOTAO = 10;
/** A lista inteira tem de chegar neste tempo. */
const PRAZO_MS = 5 * 60_000;
/** Depois disto, a tentativa que não disse o fim caiu no meio do caminho. */
export const LENDO_ATE_MIN = 6;
/** A cada tantos pedaços lidos, a vez passa para o que mais o servidor tem a fazer. */
const PEDACOS_SEGUIDOS = 8;
const AVISOS_POR_VEZ = 500;
/** A lista que veio muito menor é recusada; se continua assim por uma semana, é a lista nova. */
const DIAS_RECUSANDO = 7;

type Vez = { etag: string | null; modificadoEm: string | null; registros: number | null; leuEm: number | null };
export type FimDaLeitura = 'leu' | 'nada_novo' | 'falhou' | 'ja_tentou' | 'ninguem_le';
export type Comparadas = { empresas: number; novos: number; falharam: number };

// A LISTA DA ANVISA, UMA VEZ POR DIA (SA-9), e a comparação dela com as compras de cada empresa. O arquivo é público e grátis; nada das lojas
// vai no pedido. A lista que não veio, que veio pela metade ou que não é mais aquela deixa tudo como estava, e a tela diz de quando é a
// última que valeu (V153). A rede vem antes, e a transação só depois de tudo lido (V167).
//
// A COMPARAÇÃO É À PARTE: sai toda manhã, mesmo com a lista igual à de ontem ou sem abrir, porque a loja comprou desde então. A empresa que
// falhou fica para a hora seguinte, sem parar as outras.
@Injectable()
export class AnvisaRotina {
  private readonly log = new Logger('ListaDaAnvisa');
  private readonly db: DrizzleDB;
  private rodando = false;
  /** Só o teste troca (a rede simulada). O endereço é conferido, e a resposta vem em pedaços. */
  buscar: (url: string, init: RequestInit) => Promise<Response | null> = (url, init) => buscarUrlPublica(url, init);

  constructor(@Inject(DRIZZLE) db: DrizzleDB) {
    // A lista não é de empresa nenhuma: de dentro do pedido de uma loja o banco só deixa ler (mig 637), e o botão da tela é um pedido.
    this.db = dbForaDaEmpresa(db);
  }

  // ONDE RODA: só na nuvem, com a peça ligada (as tabelas são só nuvem, mig 637). De hora em hora, das 5 às 22: a primeira volta do dia lê, e
  // as outras acham a vez já dada (a hora está no banco, V104) e só refazem o que falhou.
  @Cron('40 50 5-22 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || !segurancaDosAlimentosDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      const { leitura, comparadas } = await this.volta();
      if (leitura === 'leu') this.log.log('Lista da Anvisa lida.');
      if (comparadas.novos) this.log.log(`Lista da Anvisa: ${comparadas.novos} aviso(s) novo(s) em ${comparadas.empresas} empresa(s) comparada(s).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 637 ainda
      this.log.error(`A volta da lista da Anvisa falhou: ${oErro(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string): Promise<{ leitura: FimDaLeitura; comparadas: Comparadas }> {
    let leitura: FimDaLeitura = 'ninguem_le';
    if (await this.alguemLe(soDaEmpresa)) {
      const vez = await this.pegar(agora, MINUTOS_DEPOIS_DA_FALHA);
      leitura = vez ? await this.ler(vez, agora) : 'ja_tentou';
    }
    return { leitura, comparadas: await this.comparar(agora, soDaEmpresa) };
  }

  /**
   * O botão "Tentar de novo". Quem pede não espera a lista: ela é lida por trás, e a tela pergunta de novo. Aqui só as compras de quem pediu
   * são comparadas; as das outras empresas, na volta da hora. `espere`: a última tentativa foi há pouco, e está tudo comparado.
   */
  async tentarDeNovo(tenantId: string, agora = Date.now()): Promise<'lendo' | 'comparou' | 'espere'> {
    const vez = await this.pegar(agora, MINUTOS_PELO_BOTAO);
    if (vez) {
      void this.ler(vez, agora)
        .then(() => this.comparar(agora, tenantId))
        .catch((e) => this.log.error(`A lista da Anvisa pedida pela tela falhou: ${oErro(e)}`));
      return 'lendo';
    }
    const [l] = linhas(
      await this.db.execute(sql`
        select 1 from anvisa_leitura where id = 1 and erro is null and leu_em is distinct from tentou_em
           and tentou_em > ${new Date(agora).toISOString()}::timestamptz - make_interval(mins => ${LENDO_ATE_MIN}::int)`),
    );
    if (l) return 'lendo';
    return (await this.comparar(agora, tenantId)).empresas ? 'comparou' : 'espere';
  }

  /** Depois de o presidente ligar a leitura numa loja: as compras dela se comparam com a lista que já está aqui. */
  compararEmpresa(tenantId: string, agora = Date.now()): Promise<Comparadas> {
    return this.comparar(agora, tenantId);
  }

  // ─── A lista ───────────────────────────────────────────────────────────────

  /** Sem nenhuma loja com a leitura ligada, a lista nem é baixada. */
  private async alguemLe(soDaEmpresa?: string): Promise<boolean> {
    const lidas = linhas(
      await this.db.execute(sql`
        select 1 from empresa e where e.deleted_at is null and ${this.temLojaQueLe}${soDaEmpresa ? sql` and e.id = ${soDaEmpresa}::uuid` : sql``} limit 1`),
    );
    return lidas.length > 0;
  }
  private readonly temLojaQueLe = sql`exists (
    select 1 from unidade u left join alimentos_config c on c.unidade_id = u.id and c.tenant_id = u.tenant_id
     where u.tenant_id = e.id and u.deleted_at is null and coalesce(c.ler_anvisa, true))`;

  /** A vez, numa gravação só: dois processos nunca leem a lista ao mesmo tempo. Nulo: a de hoje já foi lida, ou a última tentativa foi há pouco. */
  private async pegar(agora: number, minutos: number): Promise<Vez | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        insert into anvisa_leitura (id, tentou_em) values (1, ${new Date(agora).toISOString()}::timestamptz)
        on conflict (id) do update set tentou_em = excluded.tentou_em, erro = null
         where anvisa_leitura.tentou_em is null
            or anvisa_leitura.tentou_em <= excluded.tentou_em - make_interval(hours => ${HORAS_ENTRE_LEITURAS}::int)
            or (coalesce(anvisa_leitura.leu_em < anvisa_leitura.tentou_em, true) and anvisa_leitura.tentou_em <= excluded.tentou_em - make_interval(mins => ${minutos}::int))
        returning etag, modificado_em, registros, (extract(epoch from leu_em) * 1000)::float8 as leu_em`),
    );
    return l ? { etag: l.etag ?? null, modificadoEm: l.modificado_em ?? null, registros: l.registros ?? null, leuEm: l.leu_em === null ? null : Number(l.leu_em) } : null;
  }

  private async ler(vez: Vez, agora: number): Promise<FimDaLeitura> {
    const em = new Date(agora).toISOString();
    try {
      const lista = await this.baixar(vez, agora);
      if (lista) await this.guardar(lista, em);
      else await this.db.execute(sql`update anvisa_leitura set leu_em = tentou_em, erro = null where id = 1 and tentou_em = ${em}::timestamptz`);
      return lista ? 'leu' : 'nada_novo';
    } catch (e) {
      if (semTabela(e)) throw e;
      const motivo = e instanceof ListaRecusada ? e.message : oErro(e);
      this.log.warn(`A lista da Anvisa não pôde ser lida agora (${motivo}). Continua valendo a última que deu certo.`);
      await this.db.execute(sql`update anvisa_leitura set erro = ${motivo.slice(0, 300)} where id = 1 and tentou_em = ${em}::timestamptz`);
      return 'falhou';
    }
  }

  /** A lista lida até o fim, ou nulo se ela não mudou desde a última que valeu. */
  private async baixar(vez: Vez, agora: number): Promise<(ListaLida & Pick<Vez, 'etag' | 'modificadoEm'>) | null> {
    const res = await this.buscar(ENDERECO_DA_LISTA, {
      headers: {
        ...(vez.leuEm && vez.etag ? { 'If-None-Match': vez.etag } : {}),
        ...(vez.leuEm && vez.modificadoEm ? { 'If-Modified-Since': vez.modificadoEm } : {}),
      },
      signal: AbortSignal.timeout(PRAZO_MS),
    });
    if (!res) throw new Error('o endereço da lista não é público ou mudou de lugar');
    if (res.status === 304 && vez.leuEm) return null;
    const corpo = res.status === 200 ? res.body?.getReader() : null;
    if (!corpo) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`o site respondeu ${res.status}`);
    }
    const leitor = new LeitorDaAnvisa(relogioDaLoja(null).dia(agora));
    let bytes = 0;
    try {
      for (let n = 1; ; n++) {
        const { done, value } = await corpo.read();
        if (done) break;
        bytes += value.byteLength;
        leitor.escrever(value);
        if (n % PEDACOS_SEGUIDOS === 0) await new Promise((seguir) => setImmediate(seguir));
      }
    } catch (e) {
      await corpo.cancel().catch(() => undefined);
      throw e;
    }
    // O tamanho anunciado é o da lista só quando ela não veio comprimida.
    const anunciado = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length') ?? 0);
    if (anunciado > 0 && bytes < anunciado) throw new ListaRecusada('cortado');
    const antiga = !!vez.leuEm && agora - vez.leuEm > DIAS_RECUSANDO * 86_400_000;
    const lista = leitor.terminar(antiga ? null : vez.registros);
    // O carimbo volta no próximo pedido como veio; comprido demais, não é um carimbo.
    const curto = (t: string | null) => (t && t.length <= 200 ? t : null);
    return { ...lista, etag: curto(res.headers.get('etag')), modificadoEm: curto(res.headers.get('last-modified')) };
  }

  /** Tudo ou nada: os avisos de agora, a saída dos que a Anvisa tirou da lista (ou que ficaram velhos) e o carimbo. */
  private async guardar({ avisos, registros, etag, modificadoEm }: ListaLida & Pick<Vez, 'etag' | 'modificadoEm'>, em: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < avisos.length; i += AVISOS_POR_VEZ) {
        // Cada produto de um processo aparece uma vez só: o leitor já juntou as linhas dele (V135).
        const parte = avisos.slice(i, i + AVISOS_POR_VEZ).map(({ publicadoEm, ...a }) => ({ ...a, publicado_em: publicadoEm }));
        await tx.execute(sql`
          insert into anvisa_aviso (processo, chave, produto, empresa, medida, risco, publicado_em, primeiro_em, visto_em)
          select x.processo, x.chave, x.produto, x.empresa, x.medida, x.risco, x.publicado_em, ${em}::timestamptz, ${em}::timestamptz
            from jsonb_to_recordset(${JSON.stringify(parte)}::jsonb)
                 as x(processo text, chave text, produto text, empresa text, medida text, risco text, publicado_em date)
          on conflict (processo, chave) do update
             set produto = excluded.produto, empresa = excluded.empresa, medida = excluded.medida, risco = excluded.risco, publicado_em = excluded.publicado_em,
                 visto_em = excluded.visto_em`);
      }
      await tx.execute(sql`delete from anvisa_aviso where visto_em is distinct from ${em}::timestamptz`);
      await tx.execute(sql`
        update anvisa_leitura
           set leu_em = tentou_em, erro = null, registros = ${registros}::int, avisos = ${avisos.length}::int, etag = ${etag}, modificado_em = ${modificadoEm}
         where id = 1 and tentou_em = ${em}::timestamptz`);
    });
  }

  // ─── As compras de cada empresa ──────────────────────────────────────────────

  /** As empresas que ainda não foram comparadas com a lista que vale, ou cuja comparação é de ontem. Sem nenhuma lista lida, nenhuma. */
  private async comparar(agora: number, soDaEmpresa?: string): Promise<Comparadas> {
    const pendentes = linhas(
      await this.db.execute(sql`
        select e.id::text as tenant_id, l.leu_em::text as lista_em
          from anvisa_leitura l
          join empresa e on e.deleted_at is null
          left join alimentos_cruzamento x on x.tenant_id = e.id
         where l.id = 1 and l.leu_em is not null and ${this.temLojaQueLe}${soDaEmpresa ? sql` and e.id = ${soDaEmpresa}::uuid` : sql``}
           and (x.fez_em is null or x.lista_em is distinct from l.leu_em or x.fez_em <= ${new Date(agora).toISOString()}::timestamptz - make_interval(hours => ${HORAS_ENTRE_LEITURAS}::int))
         order by x.fez_em nulls first, e.id`),
    ).map((l) => ({ tenantId: l.tenant_id as string, listaEm: l.lista_em as string }));
    const feito: Comparadas = { empresas: 0, novos: 0, falharam: 0 };
    if (!pendentes.length) return feito;
    const lista = prepararLista(await lerListaGuardada(this.db));
    await porEmpresaComLimite(pendentes, EMPRESAS_EM_PARALELO, async ({ tenantId, listaEm }) => {
      try {
        feito.novos += (await cruzarEmpresa(this.db, tenantId, lista, listaEm, agora)).novos;
        feito.empresas++;
      } catch (e) {
        feito.falharam++;
        this.log.warn(`As compras de uma empresa não foram comparadas com a lista da Anvisa nesta volta (${oErro(e)}); fica para a próxima hora.`);
      }
    });
    return feito;
  }
}
