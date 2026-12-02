import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Inject } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ehServidorLocal } from '../../../common/modo';
import { IfoodService, IntegIfood } from './ifood.service';
import { atualizarAvaliacao, avaliacoesLigadas, lerAvaliacao, registrarAvaliacao } from './ifood-avaliacao';
import { reservarNoConfigDaIntegracao } from '../config-da-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** As avaliações dos últimos 7 dias (o padrão do iFood é 7 dias para trás). */
export const DIAS_DE_AVALIACOES = 7;
/** O iFood recusou (módulo não liberado): o motivo vai ao log no máximo uma vez por hora por loja. */
const AVISO_DE_RECUSA_MS = 60 * 60 * 1000;
/** De quanto em quanto tempo CADA loja é lida (avaliação não é urgente como pedido — regra da frequência pelo dado). */
export const INTERVALO_DAS_AVALIACOES_MS = 30 * 60 * 1000;
/**
 * A volta curta da rotina (V104, INT-R1-26): o `@Interval` recomeça o relógio a cada deploy — com a nuvem atualizada de 20
 * em 20 min, uma rotina de 30 min nunca rodava. Agora a rotina olha a cada 5 min e lê a loja cuja última volta (gravada na
 * PRÓPRIA integração, `config.avaliacoesUltimaVolta`, que só a nuvem tem) passou de 30 min — o reinício não zera a conta.
 */
export const VOLTA_DAS_AVALIACOES_MS = 5 * 60 * 1000;

/** A loja já passou da hora de ler? Sem a marca (nunca leu, ou marca ilegível): sim. */
export function avaliacoesVencidas(config: any, agora = Date.now()): boolean {
  const t = Date.parse(String(config?.avaliacoesUltimaVolta ?? ''));
  return !Number.isFinite(t) || agora - t >= INTERVALO_DAS_AVALIACOES_MS;
}

/**
 * A ROTINA das avaliações do iFood (checkpoint da Central, item 4 — 06/11/2026). Só na NUVEM (a credencial do iFood mora
 * lá), de 30 em 30 minutos — avaliação não é urgente como pedido (regra da frequência pelo dado) —, só nas lojas com
 * "Avaliações do iFood na fila" ligado (nasce desligado). Lê os últimos 7 dias: a nova que pede uma pessoa vira caso; a
 * que a loja respondeu pelo Portal do Parceiro, ou que foi publicada ou descartada, resolve o caso que estava aberto.
 * O iFood recusando (401/403/404 — o módulo de avaliações não está liberado no app) não derruba nada: vira aviso no log.
 */
@Injectable()
export class IfoodAvaliacoesPoller {
  private readonly logger = new Logger('IfoodAvaliacoes');
  private rodando = false;
  private readonly recusas = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ifood: IfoodService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  @Interval(VOLTA_DAS_AVALIACOES_MS)
  async tick(agora = Date.now()): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      for (const ig of await this.ifood.integracoesAtivas()) {
        if (!avaliacoesLigadas(ig.config) || !avaliacoesVencidas(ig.config, agora)) continue;
        // A marca da volta ANTES de ler, e por RESERVA (INT-R2-08, V151): a gravação só vale se a marca no banco ainda é a
        // que esta instância LEU. Duas instâncias da nuvem com a mesma marca vencida disputam a mesma linha e só uma grava —
        // a outra não lê (antes as duas gravavam e as duas consultavam o iFood no mesmo minuto; o `rodando` é só deste
        // processo). A marca é a validade da reserva: quem reservou e caiu no meio libera a loja em 30 min, e a loja que o
        // iFood recusa (módulo não liberado) também espera 30 min. Só a chave dela, mesclada no banco (V82).
        const marca = new Date(agora).toISOString();
        const reservado = await reservarNoConfigDaIntegracao(
          this.db,
          ig.id,
          { chave: 'avaliacoesUltimaVolta', esperado: ig.config?.avaliacoesUltimaVolta ?? null },
          { avaliacoesUltimaVolta: marca },
        ).catch((e: any) => {
          this.logger.warn(`loja ${ig.tenantId}: a marca da leitura das avaliações não gravou (${e?.message ?? e}) — tenta na próxima volta`);
          return undefined;
        });
        if (!reservado) continue; // `null`: outra instância reservou esta volta (ou a integração saiu) — ela lê
        await this.daLoja({ ...ig, config: reservado }).catch((e: any) => this.logger.warn(`loja ${ig.tenantId}: avaliações não lidas agora (${e?.message ?? e})`));
      }
    } catch (e: any) {
      this.logger.warn(`avaliações do iFood: a volta falhou — ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma loja: lê, abre os casos novos e resolve os que mudaram no iFood. Devolve as contagens (o teste confere). */
  async daLoja(ig: IntegIfood): Promise<{ lidas: number; abertos: number; resolvidos: number; recusado: number | null; incompleto?: boolean }> {
    const r = await this.ifood.avaliacoes(ig, { desde: new Date(Date.now() - DIAS_DE_AVALIACOES * 86_400_000) });
    if (!r.ok) {
      const ultima = this.recusas.get(ig.id) ?? 0;
      if (Date.now() - ultima > AVISO_DE_RECUSA_MS) {
        this.recusas.set(ig.id, Date.now());
        this.logger.warn(
          `loja ${ig.tenantId}: o iFood recusou a leitura das avaliações (HTTP ${r.status})` +
            ([401, 403, 404].includes(r.status) ? ' — o módulo de avaliações não está liberado no app do iFood' : ''),
        );
      }
      return { lidas: 0, abertos: 0, resolvidos: 0, recusado: r.status };
    }
    // Uma página depois da 1ª falhou (INT-R1-25): o que veio é tratado; a falta vai ao log — a volta seguinte relê a janela.
    if (r.incompleto)
      this.logger.warn(
        `loja ${ig.tenantId}: avaliações lidas só até a página ${r.incompleto.pagina - 1} (a ${r.incompleto.pagina} respondeu HTTP ${r.incompleto.status}) — relidas na próxima volta`,
      );
    const emitir = (e: string, p: any) => this.events?.emit(e, p);
    let abertos = 0;
    let resolvidos = 0;
    for (const bruto of r.itens) {
      const a = lerAvaliacao(bruto);
      if (!a) continue;
      if ((await registrarAvaliacao(this.db, emitir, ig, a)).aberto) abertos++;
      else if (await atualizarAvaliacao(this.db, emitir, ig.tenantId, a)) resolvidos++;
    }
    return { lidas: r.itens.length, abertos, resolvidos, recusado: null, ...(r.incompleto ? { incompleto: true } : {}) };
  }
}
