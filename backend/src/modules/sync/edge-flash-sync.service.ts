import { ehServidorLocal } from '../../common/modo';
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chamarANuvem, RespostaDaNuvem, Transporte, transportePadrao } from '../edge/chamada-a-nuvem';
import { assinarSync, seqDoEnvioRapido } from './sync-sig';

/**
 * Flash-sync (P3/híbrido): push IMEDIATO de produtos para a nuvem, fora do ciclo do
 * daemon (~30s). Usado quando a disponibilidade muda no edge (esgotou o estoque,
 * pausa manual, edição) — o cardápio ONLINE precisa refletir em segundos para
 * bloquear novos pedidos do item. Best-effort: o que a nuvem não confirma volta pela
 * fila de nova tentativa do daemon (abaixo). Só roda no EDGE (EDGE_MODE) e quando há CLOUD_API + SYNC_TOKEN.
 *
 * EDGE-R1-77 e EDGE-R1-78 (auditoria do Edge, Rodada 1 do prompt único, 04/12/2026): o envio imediato mandava as linhas do
 * Drizzle (`produtoId`, `unidadeId`, `updatedAt`…), não as do banco. A nuvem só aceita coluna que existe (`produto_id`): a pausa
 * por loja chegava sem produto, sem loja e sem a versão — o Postgres recusava (`produto_id` nulo) e a loja seguia vendendo online
 * o que esgotou aqui até o ciclo do daemon; do produto e do pedido só passavam as colunas de uma palavra (a pausa do produto,
 * `pausado_estoque`, nunca). E ia SEM assinatura: com `SYNC_REQUIRE_SIG=true` na nuvem, as três chamadas levavam 401. Agora as
 * linhas saem como o envio periódico do `sync-daemon.mjs` as manda (`select *`, as colunas do banco, a mesma versão `updated_at`,
 * sem as colunas em reconciliação e nada com o relógio travado) e o pedido vai ASSINADO pelo mesmo protocolo (`sync-sig.ts`), com
 * a sequência própria do envio rápido (`seqDoEnvioRapido`) — a nuvem a reconhece fora da trava do ciclo (ERR-278) e fora da
 * sequência do daemon.
 *
 * EDGE-R1-93 e EDGE-R1-94 (auditoria do Edge, PDF 345cb252, 07/12/2026):
 *  • 93 — as linhas iam numa requisição só: com 5.001 o validador da nuvem (`@ArrayMaxSize(5000)`, `push.dto.ts`) recusava tudo
 *    (400, nenhum produto passava) e, acima de 200 linhas, o envio já saía da regra do envio rápido (`ehEnvioRapido`): entrava na
 *    trava do ciclo e levava 429 com o ciclo do daemon em curso — a janela da atualização rápida se perdia. Agora sai em PARTES de
 *    até 200 linhas e 4 MiB (o lote do envio periódico), uma requisição assinada por parte, e cada resposta é conferida.
 *  • 94 — "enviado" saía do HTTP 2xx, sem ler o corpo: a pausa que a nuvem devolvia em `pendentes` (o produto ainda não tinha
 *    chegado lá) contava como entregue. Agora o resultado da tabela é conferido (`lerConfirmacao`): o que a nuvem não confirmou —
 *    pendente, sem resposta, recusa ou resposta que não se entende — vai para a fila de nova tentativa do daemon (`sync_fila`,
 *    tipo 'reenvio': a MESMA linha que o `guardarPendentes` do sync-daemon grava; o `reenviarPendentes` a manda de novo no fim de
 *    cada envio do ciclo até a nuvem confirmar — V147), e a situação diz 'pendente' ou 'falhou'.
 *  • a rede passa pelo cliente compartilhado do servidor da loja (`chamarANuvem`: o agente único, a abertura que falha tenta de
 *    novo na hora, prazo total — V121); antes, um `fetch` solto.
 *
 * F-L1 (lateral da frente F, achado pela frente C no EDGE-R1-80 do daemon, 08/12/2026): a VERSÃO da linha subia em MILISSEGUNDO
 * — o `Date` que o node-postgres devolve, pelo JSON — e o banco guarda MICROSSEGUNDO. O produto editado aqui às .123900 e na nuvem
 * às .123100 (o mesmo milissegundo) subia como .123: a nuvem comparava .123100 < .123000, IGNORAVA a edição daqui (a mais nova) e
 * o cardápio online seguia com a da nuvem até o ciclo do daemon. Agora cada coluna de versão sai do banco como TEXTO com o
 * microssegundo, em UTC (`versaoIntegralSql`, o mesmo do sync-daemon), na MESMA consulta do conteúdo — nunca relida depois.
 */
type TabelaDoEnvioRapido = 'produto' | 'produto_pausa_estoque' | 'pedido_externo' | 'pausa_canal';

/** As colunas de versão que sobem com o microssegundo (as mesmas do sync-daemon, `COLUNAS_DE_VERSAO_DO_ENVIO`). */
export const COLUNAS_DE_VERSAO_DO_ENVIO = ['updated_at', 'atualizado_em', 'created_at', 'criado_em'];
const AUX_VERSAO_INTEGRAL = '__versao_integral_';

/** A linha como sobe: cada coluna de versão com o texto integral lido junto; as auxiliares saem (uma cópia). */
export function comVersaoIntegral(row: Record<string, unknown>): Record<string, unknown> {
  const c = { ...row };
  for (const k of Object.keys(c)) {
    if (!k.startsWith(AUX_VERSAO_INTEGRAL)) continue;
    const col = k.slice(AUX_VERSAO_INTEGRAL.length);
    if (c[k] != null && col in c) c[col] = c[k];
    delete c[k];
  }
  return c;
}

/**
 * O que o envio imediato fez: 'enviado' (a nuvem confirmou todas as linhas), 'pendente' (respondeu, mas alguma espera o pai lá —
 * foi para a fila de reenvio), 'falhou' (alguma ficou sem confirmação — foi para a fila de reenvio), 'nada' (nenhuma linha com
 * esses ids) ou 'esperou' (relógio travado ou tabela em reconciliação: o envio periódico também segura).
 */
export type SituacaoDoEnvioRapido = 'enviado' | 'pendente' | 'nada' | 'esperou' | 'falhou';

/** A trava do relógio do envio periódico (`relogioConfiavel` do sync-daemon): o mesmo limite e a mesma variável. */
const RELOGIO_TRAVA_S = Number(process.env.SYNC_RELOGIO_TRAVA_S || 900);
/** O tempo de uma parte (as tentativas da abertura que falha incluídas): o envio rápido não fica pendurado. */
const PRAZO_MS = 15_000;
/**
 * Linhas por parte: o teto do envio RÁPIDO na nuvem (`LINHAS_DO_ENVIO_RAPIDO` de `sync.service.ts` — acima dele o envio entra na
 * trava do ciclo) e o lote do envio periódico (`SYNC_PUSH_MAX_LINHAS` do daemon); bem abaixo do teto do validador (5.000). O spec
 * confere a parte cheia contra as duas regras da nuvem.
 */
export const LINHAS_POR_PARTE = 200;
/** Bytes de JSON por parte: o mesmo teto do daemon (`SYNC_PUSH_MAX_BYTES`, 4 MiB; a API aceita 10 MiB). */
export const BYTES_POR_PARTE = (() => {
  const n = Number(process.env.SYNC_PUSH_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? n : 4 * 1024 * 1024;
})();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O que o envio periódico faria com a tabela durante a reconciliação (`modoPush` de `edge/sync-reconciliacao.mjs` — a MESMA
 * regra): 'normal', 'esperar' (o `updated_at` local é artificial — subir sobrescreveria a nuvem com a cópia velha) ou a lista de
 * colunas que esta loja ainda não recebeu da nuvem (sobem sem elas).
 */
export function modoDoEnvioRapido(fila: unknown, tabela: string): 'normal' | 'esperar' | string[] {
  const e = fila && typeof fila === 'object' ? (fila as Record<string, any>)[tabela] : null;
  if (!e || e.pullOk || !e.cols) return 'normal';
  if (!Array.isArray(e.cols)) return 'normal';
  if (e.cols.includes('updated_at')) return 'esperar';
  return e.cols.map(String);
}

/**
 * Divide as linhas em partes de até `maxLinhas` E até `maxBytes` de JSON (uma linha maior que o teto vai sozinha) — a mesma conta
 * do `emBlocos` do sync-daemon (o reenvio dele).
 */
export function emPartes<T>(linhas: T[], maxLinhas = LINHAS_POR_PARTE, maxBytes = BYTES_POR_PARTE): T[][] {
  const partes: T[][] = [];
  let atual: T[] = [];
  let bytes = 0;
  for (const l of linhas) {
    const tam = Buffer.byteLength(JSON.stringify(l));
    if (atual.length && (atual.length >= maxLinhas || bytes + tam > maxBytes)) {
      partes.push(atual);
      atual = [];
      bytes = 0;
    }
    atual.push(l);
    bytes += tam;
  }
  if (atual.length) partes.push(atual);
  return partes;
}

/** O que a nuvem disse de UMA parte (V20: toda resposta conferida — o status E o corpo). */
export type ConfirmacaoDaParte = {
  /** A nuvem respondeu por elas: gravou, ou decidiu não gravar (a dela é mais nova, foi excluída) — nada a repetir. */
  confirmadas: string[];
  /** A nuvem respondeu que esperam o pai (23503: a pausa do produto que ainda não chegou lá). */
  pendentes: string[];
  /** Sem confirmação: sem resposta, recusa ou resposta que não se entende. */
  semConfirmacao: string[];
  motivo?: string;
  /** A nuvem não está respondendo (rede, 5xx, 429, 401, 408, corpo ilegível): as partes seguintes não saem agora. */
  parar?: boolean;
};

/**
 * Lê a resposta do `/sync/push` para uma parte: o `resultado` da tabela (`aplicadas`, `ignoradas` e os ids em `pendentes`, como o
 * `SyncService.push` devolve). Confirmação só com a conta fechando para TODAS as linhas da parte.
 */
export async function lerConfirmacao(resposta: RespostaDaNuvem, tabela: string, ids: string[]): Promise<ConfirmacaoDaParte> {
  const nenhuma = (motivo: string, parar: boolean): ConfirmacaoDaParte => ({
    confirmadas: [],
    pendentes: [],
    semConfirmacao: [...ids],
    motivo,
    parar,
  });
  let texto: string;
  try {
    texto = String(await resposta.text());
  } catch (e: any) {
    return nenhuma(`a resposta (HTTP ${resposta.status}) caiu no meio: ${e?.message ?? e}`, true);
  }
  if (!resposta.ok) {
    // O 4xx do CONTEÚDO (400, 413, 422) é desta parte — as outras seguem; 401, 408, 429 e 5xx são da requisição ou da nuvem.
    const doConteudo = resposta.status >= 400 && resposta.status < 500 && ![401, 408, 429].includes(resposta.status);
    return nenhuma(`HTTP ${resposta.status}: ${texto.slice(0, 200)}`, !doConteudo);
  }
  let corpo: any;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return nenhuma(`resposta que não é a da nuvem (HTTP ${resposta.status}, ${texto.length} byte(s))`, true);
  }
  const r = corpo?.resultado?.[tabela];
  const conta = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : NaN);
  if (!(conta(r?.aplicadas) + conta(r?.ignoradas) >= ids.length))
    return nenhuma(`a resposta não dá conta das ${ids.length} linha(s) de ${tabela}`, false);
  const daParte = new Set(ids);
  const pendentes = [...new Set<string>((Array.isArray(r.pendentes) ? r.pendentes : []).map(String))].filter((id) =>
    daParte.has(id),
  );
  const esperam = new Set(pendentes);
  return { confirmadas: ids.filter((id) => !esperam.has(id)), pendentes, semConfirmacao: [] };
}

@Injectable()
export class EdgeFlashSyncService {
  private readonly logger = new Logger('FlashSync');
  private readonly isEdge = ehServidorLocal();
  private readonly cloud = (process.env.CLOUD_API ?? '').replace(/\/$/, '');
  private readonly token = process.env.SYNC_TOKEN ?? '';
  /** Quem leva as partes à nuvem: o agente único do servidor da loja (o spec troca pelo transporte falso). */
  private transporteDaNuvem: Transporte = transportePadrao;
  /** As colunas de versão de cada tabela (a estrutura só muda com a atualização, que reinicia a API). */
  private readonly versoesDaTabela = new Map<string, string[]>();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  get ligado(): boolean {
    return this.isEdge && !!this.cloud && !!this.token;
  }

  // Empurra os produtos (por id) para a nuvem agora. Não lança — nunca deve
  // atrapalhar a operação local; o sync periódico é a rede de segurança.
  async flashProdutos(ids: string[]): Promise<void> {
    if (!this.ligado || !ids?.length) return;
    // Dispara sem bloquear o chamador (a UI não espera o round-trip da nuvem).
    void this.enviarAgora('produto', ids, 'produto(s) → cardápio online');
  }

  // Push IMEDIATO da pausa por estoque POR LOJA (mig 260, por id da linha): a loja que
  // esgotou precisa sumir do cardápio ONLINE dela em segundos, como o produto.
  async flashPausas(ids: string[]): Promise<void> {
    if (!this.ligado || !ids?.length) return;
    void this.enviarAgora('produto_pausa_estoque', ids, 'pausa(s) por loja → cardápio online');
  }

  // Push IMEDIATO da PAUSA DE CANAL (mig 392): o cardápio online e o iFood leem a pausa na nuvem. Pelo ciclo, o "Pausar" do PC da
  // loja levava até 1 minuto para valer lá, e pedido novo entrava nesse meio-tempo (ERR-2197). Reabrir e estender vão junto.
  async flashPausasDeCanal(ids: string[]): Promise<void> {
    if (!this.ligado || !ids?.length) return;
    void this.enviarAgora('pausa_canal', ids, 'pausa(s) de canal → nuvem');
  }

  // Push IMEDIATO de pedidos (por id) para a nuvem — usado nas mudanças de STATUS
  // (pronto/despachado/entregue/concluído) para o app do entregador (só nuvem) ver a
  // transição em segundos, não no ciclo de ~60s. Best-effort; o daemon é a rede de segurança.
  async flashPedidos(ids: string[]): Promise<void> {
    if (!this.ligado || !ids?.length) return;
    void this.enviarAgora('pedido_externo', ids, 'pedido(s) → nuvem');
  }

  /**
   * Um envio imediato, em partes. NUNCA rejeita (V3: quem chama faz `void`): a falha vira aviso no log e o que a nuvem não
   * confirmou vai para a fila de reenvio do daemon. Devolve o que aconteceu (para o teste e o diagnóstico).
   */
  async enviarAgora(tabela: TabelaDoEnvioRapido, ids: string[], rotulo: string): Promise<SituacaoDoEnvioRapido> {
    try {
      const estado = await this.lerEstadoDoSync();
      if (Math.abs(estado.desvioRelogioS) > RELOGIO_TRAVA_S) return 'esperou'; // o envio periódico também não sobe nada assim
      const modo = modoDoEnvioRapido(estado.reconciliacao, tabela);
      if (modo === 'esperar') return 'esperou';
      const tirar = Array.isArray(modo) ? modo : [];
      const unicos = [...new Set((ids ?? []).map(String))];
      let lidas = 0;
      let partes = 0;
      let confirmadas = 0;
      const pendentes: string[] = [];
      const semConfirmacao: string[] = [];
      let motivo = '';
      let parar = false;
      // EDGE-R2-25 (auditoria do Edge R2, 09/12/2026 — V147, V142): a fila de reenvio só era gravada no FIM, depois de todas as
      // partes. Com 201 pausas, a 1ª parte voltava com um id pendente (espera o pai na nuvem), a leitura do 2º grupo lançava, o
      // `catch` geral devolvia 'falhou' e o pendente da parte 1 nunca chegava à `sync_fila`. Agora o que cada parte não confirmou
      // vai para a fila LOGO depois da resposta dela (uma exceção adiante não o perde); a leitura que falha põe na fila o grupo
      // dela e os seguintes (`restantes`, gravados juntos no fim do laço); o que as partes anteriores confirmaram fica confirmado.
      const restantes: string[] = []; // os que nem saíram (a nuvem parou, ou a leitura falhou): uma gravação só, no fim
      let naoGravadas = 0;
      let falhaDaFila = '';
      const guardar = async (lista: string[]) => {
        if (!lista.length) return;
        try {
          await this.guardarParaONovoEnvio(tabela, lista);
        } catch (e: any) {
          naoGravadas += lista.length;
          if (!falhaDaFila) falhaDaFila = String(e?.message ?? e);
        }
      };
      // Lidas e enviadas em grupos do tamanho de uma parte: a lista grande não vira uma consulta só nem fica inteira na memória.
      for (let i = 0; i < unicos.length; i += LINHAS_POR_PARTE) {
        const grupo = unicos.slice(i, i + LINHAS_POR_PARTE);
        if (parar) {
          restantes.push(...grupo); // a nuvem parou de responder (ou a leitura falhou): o resto vai pela fila de reenvio
          continue;
        }
        let linhas: Record<string, unknown>[];
        try {
          linhas = (await this.lerLinhas(tabela, grupo)).map((l) => {
            const c = { ...l };
            for (const k of tirar) delete c[k];
            return c;
          });
        } catch (e: any) {
          if (!motivo) motivo = `a leitura das linhas falhou: ${e?.message ?? e}`;
          parar = true;
          restantes.push(...grupo);
          continue;
        }
        lidas += linhas.length;
        for (const parte of emPartes(linhas)) {
          if (parar) {
            restantes.push(...parte.map((l) => String(l.id)));
            continue;
          }
          partes++;
          const c = await this.enviarParte(tabela, parte);
          confirmadas += c.confirmadas.length;
          pendentes.push(...c.pendentes);
          semConfirmacao.push(...c.semConfirmacao);
          await guardar([...c.pendentes, ...c.semConfirmacao]);
          if (c.motivo && !motivo) motivo = c.motivo;
          if (c.parar) parar = true;
        }
      }
      semConfirmacao.push(...restantes);
      await guardar(restantes);
      if (naoGravadas) {
        this.logger.error(
          `flash ${tabela}: ${naoGravadas} linha(s) sem confirmação da nuvem e a fila de reenvio não gravou (o ciclo do daemon envia pelo cursor): ${falhaDaFila}`,
        );
        if (confirmadas) this.logger.log(`flash: ${confirmadas} ${rotulo}${partes > 1 ? ` (${partes} partes)` : ''}`);
        return 'falhou';
      }
      if (confirmadas) this.logger.log(`flash: ${confirmadas} ${rotulo}${partes > 1 ? ` (${partes} partes)` : ''}`);
      if (pendentes.length)
        this.logger.warn(
          `flash ${tabela}: ${pendentes.length} linha(s) esperam o pai na nuvem (ex.: a pausa do produto que ainda não chegou lá) — na fila de reenvio do daemon`,
        );
      if (semConfirmacao.length)
        this.logger.warn(`flash ${tabela}: ${semConfirmacao.length} linha(s) sem confirmação da nuvem (${motivo}) — na fila de reenvio do daemon`);
      if (semConfirmacao.length) return 'falhou';
      if (pendentes.length) return 'pendente';
      return lidas ? 'enviado' : 'nada';
    } catch (e: any) {
      this.logger.warn(`flash ${tabela} falhou (daemon recupera no ciclo): ${e?.message ?? e}`);
      return 'falhou';
    }
  }

  /**
   * As linhas do BANCO (`select *`, V165) de um grupo de ids, com cada coluna de versão como TEXTO com o microssegundo em UTC
   * (F-L1) — lido na MESMA consulta do conteúdo: outra leitura casaria o conteúdo velho com a versão nova.
   */
  private async lerLinhas(tabela: TabelaDoEnvioRapido, ids: string[]): Promise<Record<string, unknown>[]> {
    // V31: a lista por `sql.join` (o template do Drizzle abre um array em `($1, $2)`, não em um parâmetro de array).
    const lista = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    // `versaoIntegralSql` do sync-daemon: o `::timestamptz` e o `at time zone 'UTC'` não dependem do fuso da sessão.
    const versoes = (await this.colunasDeVersao(tabela)).map(
      (c) =>
        sql`, to_char((${sql.identifier(c)})::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${sql.identifier(AUX_VERSAO_INTEGRAL + c)}`,
    );
    const r: any = await this.db.execute(
      sql`select *${sql.join(versoes, sql``)} from ${sql.identifier(tabela)} where id in (${lista})`,
    );
    return ((r.rows ?? r) as Record<string, unknown>[]).map(comVersaoIntegral);
  }

  /** As colunas de versão (`COLUNAS_DE_VERSAO_DO_ENVIO`) que a tabela tem — como o `colunas()` do sync-daemon, uma vez por tabela. */
  private async colunasDeVersao(tabela: TabelaDoEnvioRapido): Promise<string[]> {
    const guardadas = this.versoesDaTabela.get(tabela);
    if (guardadas) return guardadas;
    const r: any = await this.db.execute(sql`
      select column_name from information_schema.columns
       where table_schema = current_schema() and table_name = ${tabela}
         and column_name in (${sql.join(COLUNAS_DE_VERSAO_DO_ENVIO.map((c) => sql`${c}`), sql`, `)})`);
    const tem = new Set(((r.rows ?? r) as { column_name: string }[]).map((x) => String(x.column_name)));
    const lista = COLUNAS_DE_VERSAO_DO_ENVIO.filter((c) => tem.has(c));
    this.versoesDaTabela.set(tabela, lista);
    return lista;
  }

  /** Uma parte: um lote só, assinado com a sequência do envio rápido, e a resposta conferida. */
  private async enviarParte(tabela: TabelaDoEnvioRapido, linhas: Record<string, unknown>[]): Promise<ConfirmacaoDaParte> {
    const ids = linhas.map((l) => String(l.id));
    // Normaliza como o daemon (JSON de ida e volta ANTES de assinar e de enviar): a nuvem assina o JSON que recebe.
    const lotes = JSON.parse(JSON.stringify([{ tabela, linhas }]));
    const seq = seqDoEnvioRapido();
    const ts = new Date().toISOString();
    let resposta: RespostaDaNuvem;
    try {
      ({ resposta } = await chamarANuvem(`${this.cloud}/sync/push`, {
        metodo: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sync-token': this.token,
          'x-sync-seq': seq,
          'x-sync-ts': ts,
          'x-sync-sig': assinarSync(this.token, seq, ts, lotes),
        },
        corpo: JSON.stringify({ lotes }),
        prazoTotalMs: PRAZO_MS,
        transporte: this.transporteDaNuvem,
      }));
    } catch (e: any) {
      return { confirmadas: [], pendentes: [], semConfirmacao: ids, motivo: `sem resposta da nuvem: ${e?.message ?? e}`, parar: true };
    }
    return lerConfirmacao(resposta, tabela, ids);
  }

  /**
   * A fila de nova tentativa do daemon (`sync_fila`, tipo 'reenvio'): a MESMA linha que o `guardarPendentes` do sync-daemon grava
   * — o `reenviarPendentes` dele a manda de novo no fim de cada envio do ciclo e a tira quando a nuvem confirma.
   */
  private async guardarParaONovoEnvio(tabela: TabelaDoEnvioRapido, ids: string[]): Promise<void> {
    const validos = [...new Set(ids)].filter((id) => UUID.test(id));
    for (let i = 0; i < validos.length; i += 500) {
      const bloco = validos.slice(i, i + 500);
      await this.db.execute(sql`
        insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
        select 'reenvio', ${tabela}, x.id, '{}'::jsonb, 0 from unnest(${`{${bloco.join(',')}}`}::uuid[]) as x(id)
        on conflict (tipo, tabela, registro_id) do nothing`);
    }
  }

  /** O desvio do relógio medido pelo daemon e a fila da reconciliação — as duas chaves que o envio periódico consulta. */
  private async lerEstadoDoSync(): Promise<{ desvioRelogioS: number; reconciliacao: unknown }> {
    let linhas: { chave: string; valor: string | null }[] = [];
    try {
      const r: any = await this.db.execute(
        sql`select chave, valor from sync_state where chave in ('relogio_desvio_s', 'reconciliacao')`,
      );
      linhas = r.rows ?? r;
    } catch (e: any) {
      // Só a tabela que ainda não existe (o daemon ainda não rodou nesta instalação) vale como "nada medido, nada a reconciliar";
      // qualquer outra falha sobe e o envio fica para o ciclo do daemon.
      if (e?.code !== '42P01' && e?.cause?.code !== '42P01') throw e;
    }
    const valor = (k: string) => linhas.find((x) => x.chave === k)?.valor ?? null;
    let reconciliacao: unknown = {};
    try {
      reconciliacao = JSON.parse(valor('reconciliacao') ?? '{}') || {};
    } catch {
      reconciliacao = {};
    }
    return { desvioRelogioS: Number(valor('relogio_desvio_s') ?? 0) || 0, reconciliacao };
  }
}

@Global()
@Module({
  providers: [EdgeFlashSyncService],
  exports: [EdgeFlashSyncService],
})
export class EdgeFlashSyncModule {}
