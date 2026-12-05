import { ehServidorLocal } from '../../common/modo';
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { assinarSync, seqDoEnvioRapido } from './sync-sig';

/**
 * Flash-sync (P3/híbrido): push IMEDIATO de produtos para a nuvem, fora do ciclo do
 * daemon (~30s). Usado quando a disponibilidade muda no edge (esgotou o estoque,
 * pausa manual, edição) — o cardápio ONLINE precisa refletir em segundos para
 * bloquear novos pedidos do item. Best-effort: se a nuvem estiver fora, o daemon
 * periódico recupera. Só roda no EDGE (EDGE_MODE) e quando há CLOUD_API + SYNC_TOKEN.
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
 */
type TabelaDoEnvioRapido = 'produto' | 'produto_pausa_estoque' | 'pedido_externo';

/** A trava do relógio do envio periódico (`relogioConfiavel` do sync-daemon): o mesmo limite e a mesma variável. */
const RELOGIO_TRAVA_S = Number(process.env.SYNC_RELOGIO_TRAVA_S || 900);
/** O tempo de uma tentativa: o envio rápido não fica pendurado (o ciclo do daemon é a rede de segurança). */
const PRAZO_MS = 15_000;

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

@Injectable()
export class EdgeFlashSyncService {
  private readonly logger = new Logger('FlashSync');
  private readonly isEdge = ehServidorLocal();
  private readonly cloud = (process.env.CLOUD_API ?? '').replace(/\/$/, '');
  private readonly token = process.env.SYNC_TOKEN ?? '';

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

  // Push IMEDIATO de pedidos (por id) para a nuvem — usado nas mudanças de STATUS
  // (pronto/despachado/entregue/concluído) para o app do entregador (só nuvem) ver a
  // transição em segundos, não no ciclo de ~60s. Best-effort; o daemon é a rede de segurança.
  async flashPedidos(ids: string[]): Promise<void> {
    if (!this.ligado || !ids?.length) return;
    void this.enviarAgora('pedido_externo', ids, 'pedido(s) → nuvem');
  }

  /**
   * Um envio imediato. NUNCA rejeita (V3: quem chama faz `void`): a falha vira aviso no log e o ciclo do daemon envia depois.
   * Devolve o que aconteceu (para o teste e o diagnóstico): 'enviado', 'nada', 'esperou' (relógio ou reconciliação) ou 'falhou'.
   */
  async enviarAgora(tabela: TabelaDoEnvioRapido, ids: string[], rotulo: string): Promise<'enviado' | 'nada' | 'esperou' | 'falhou'> {
    try {
      const estado = await this.lerEstadoDoSync();
      if (Math.abs(estado.desvioRelogioS) > RELOGIO_TRAVA_S) return 'esperou'; // o envio periódico também não sobe nada assim
      const modo = modoDoEnvioRapido(estado.reconciliacao, tabela);
      if (modo === 'esperar') return 'esperou';
      // V31: a lista por `sql.join` (o template do Drizzle abre um array em `($1, $2)`, não em um parâmetro de array).
      const lista = sql.join([...new Set(ids.map(String))].map((id) => sql`${id}::uuid`), sql`, `);
      const r: any = await this.db.execute(sql`select * from ${sql.identifier(tabela)} where id in (${lista})`);
      const lidas: Record<string, unknown>[] = r.rows ?? r;
      if (!lidas.length) return 'nada';
      const tirar = Array.isArray(modo) ? modo : [];
      const linhas = lidas.map((l) => {
        const c = { ...l };
        for (const k of tirar) delete c[k];
        return c;
      });
      // Normaliza como o daemon (JSON de ida e volta ANTES de assinar e de enviar): a nuvem assina o JSON que recebe.
      const lotes = JSON.parse(JSON.stringify([{ tabela, linhas }]));
      const seq = seqDoEnvioRapido();
      const ts = new Date().toISOString();
      const res = await fetch(`${this.cloud}/sync/push`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sync-token': this.token,
          'x-sync-seq': seq,
          'x-sync-ts': ts,
          'x-sync-sig': assinarSync(this.token, seq, ts, lotes),
        },
        body: JSON.stringify({ lotes }),
        signal: AbortSignal.timeout(PRAZO_MS),
      });
      if (!res.ok) {
        this.logger.warn(`flash ${tabela} push HTTP ${res.status} (daemon recupera no ciclo): ${String(await res.text().catch(() => '')).slice(0, 200)}`);
        return 'falhou';
      }
      this.logger.log(`flash: ${linhas.length} ${rotulo}`);
      return 'enviado';
    } catch (e: any) {
      this.logger.warn(`flash ${tabela} falhou (daemon recupera no ciclo): ${e?.message ?? e}`);
      return 'falhou';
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
