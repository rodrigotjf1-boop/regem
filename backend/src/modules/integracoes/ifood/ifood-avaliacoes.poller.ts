import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Inject } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { avaliacoesComResposta } from '../../../common/avaliacoes-com-resposta';
import { ehServidorLocal } from '../../../common/modo';
import { doIfood, guardarDeFora, type DeFora } from '../../avaliacoes-resposta/avaliacoes-de-fora';
import { IfoodService, IntegIfood } from './ifood.service';
import { atualizarAvaliacao, avaliacoesLigadas, lerAvaliacao, registrarAvaliacao } from './ifood-avaliacao';
import { mesclarNoConfigDaIntegracao, reservarNoConfigDaIntegracao } from '../config-da-integracao';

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

/** Onde a leitura de uma janela grande continua (INT-R1-25): a MESMA janela e a página — `integracao.config.avaliacoesCursor`. */
export interface CursorAvaliacoes {
  merchantId: string;
  dateFrom: string;
  dateTo: string;
  pagina: number;
}
/**
 * Teto da janela inteira por cursor: 200 páginas de 50 (10.000 avaliações em 7 dias). Além disso o cursor é descartado e a
 * leitura recomeça da janela de agora — um iFood que devolvesse sempre a página cheia não prende a loja numa janela velha.
 */
export const MAX_PAGINAS_DA_JANELA = 200;

/** O cursor gravado, se vale para ESTA loja (o mesmo merchant, datas legíveis, página no teto); senão `null`. */
export function cursorDasAvaliacoes(config: any, merchantId: string): CursorAvaliacoes | null {
  const c = config?.avaliacoesCursor;
  if (!c || typeof c !== 'object' || c.merchantId !== merchantId) return null;
  const de = Date.parse(String(c.dateFrom ?? ''));
  const ate = Date.parse(String(c.dateTo ?? ''));
  if (!Number.isFinite(de) || !Number.isFinite(ate) || de >= ate) return null;
  if (!Number.isInteger(c.pagina) || c.pagina < 1 || c.pagina > MAX_PAGINAS_DA_JANELA) return null;
  return { merchantId, dateFrom: String(c.dateFrom), dateTo: String(c.dateTo), pagina: c.pagina };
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
        // A opção "Avaliações do iFood na fila" é conferida NA reserva (INT-R4-12): desligada entre a leitura da lista e aqui,
        // a loja não é reservada nem lida — a decisão é pelo config de AGORA, não pela cópia do começo da volta.
        const marca = new Date(agora).toISOString();
        const reservado = await reservarNoConfigDaIntegracao(
          this.db,
          ig.id,
          { chave: 'avaliacoesUltimaVolta', esperado: ig.config?.avaliacoesUltimaVolta ?? null },
          { avaliacoesUltimaVolta: marca },
          { exigir: [{ caminho: ['atendimentoIfood', 'avaliacoes'], valor: true }] },
        ).catch((e: any) => {
          this.logger.warn(`loja ${ig.tenantId}: a marca da leitura das avaliações não gravou (${e?.message ?? e}) — tenta na próxima volta`);
          return undefined;
        });
        // `null`: outra instância reservou esta volta, a loja desligou a opção (INT-R4-12) ou a integração saiu — não lê.
        if (!reservado || !avaliacoesLigadas(reservado)) continue;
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
    // A janela que ficou pela metade (teto ou falha no meio) continua de onde parou (INT-R1-25); o cursor que não vale para
    // esta loja (outro merchant, ilegível, além do teto da janela) é descartado e a leitura recomeça da janela de agora.
    const cursor = cursorDasAvaliacoes(ig.config, ig.merchantId);
    if (!cursor && ig.config?.avaliacoesCursor != null)
      this.logger.warn(`loja ${ig.tenantId}: o cursor das avaliações não vale mais (outra loja do iFood, ilegível ou além de ${MAX_PAGINAS_DA_JANELA} páginas) — a leitura recomeça da janela de agora`);
    const leuEm = Date.now();
    const r = await this.ifood.avaliacoes(ig, { desde: new Date(leuEm - DIAS_DE_AVALIACOES * 86_400_000), ...(cursor ? { cursor } : {}) }).catch(async (e: any) => {
      await this.anotarLeitura(ig, 0);
      throw e;
    });
    if (!r.ok) {
      await this.anotarLeitura(ig, r.status);
      // Recusou/falhou na 1ª página: nada lido, o cursor fica como está — a próxima volta tenta de novo dele.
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
    // A leitura parou antes do fim da janela (INT-R1-25): o que veio é tratado e a falta vai ao log em TODA volta até a janela
    // se esgotar — no teto (a página cheia: pode haver mais) ou numa página depois da 1ª que falhou.
    if (r.incompleto)
      this.logger.warn(
        r.incompleto.motivo === 'teto'
          ? `loja ${ig.tenantId}: a leitura das avaliações bateu no teto (${r.itens.length} lidas, página ${r.incompleto.pagina - 1} cheia) — a janela continua na próxima volta, da página ${r.cursor?.pagina ?? '?'}`
          : `loja ${ig.tenantId}: avaliações lidas só até a página ${r.incompleto.pagina - 1} (a ${r.incompleto.pagina} ${r.incompleto.status ? `respondeu HTTP ${r.incompleto.status}` : `não respondeu: ${r.incompleto.erro ?? 'falha de rede'}`}) — a próxima volta continua da página ${r.cursor?.pagina ?? 1}`,
      );
    const emitir = (e: string, p: any) => this.events?.emit(e, p);
    let abertos = 0;
    let resolvidos = 0;
    const lidas: DeFora[] = [];
    for (const bruto of r.itens) {
      const a = lerAvaliacao(bruto);
      if (!a) continue;
      if (avaliacoesComResposta()) lidas.push(doIfood(a, bruto));
      if ((await registrarAvaliacao(this.db, emitir, ig, a)).aberto) abertos++;
      else if (await atualizarAvaliacao(this.db, emitir, ig.tenantId, a)) resolvidos++;
    }
    await this.guardarNaLista(ig, lidas, leuEm);
    // O cursor só DEPOIS de tratar o que veio (V147): caindo no meio, a volta seguinte relê do cursor de antes.
    await this.guardarCursor(ig, r.cursor ?? null);
    return { lidas: r.itens.length, abertos, resolvidos, recusado: null, ...(r.incompleto ? { incompleto: true } : {}) };
  }

  /**
   * As avaliações com resposta (mig 647): a mesma leitura guarda também o que a lista de Delivery › Avaliações mostra. Com a peça desligada,
   * nada disto acontece. A falha daqui não derruba a Central: a janela é de 7 dias, e a volta seguinte lê tudo de novo.
   */
  private async guardarNaLista(ig: IntegIfood, lidas: readonly DeFora[], leuEm: number): Promise<void> {
    if (!avaliacoesComResposta()) return;
    try {
      await guardarDeFora(this.db, { tenantId: ig.tenantId, lugar: 'ifood', lojaId: ig.unidadeId ?? null }, lidas, leuEm);
      await this.anotarLeitura(ig, null, leuEm);
    } catch (e: any) {
      this.logger.warn(`loja ${ig.tenantId}: as avaliações lidas não entraram na lista (${e?.code ?? String(e?.message ?? e).split('\n')[0].slice(0, 160)}) — a próxima volta tenta de novo`);
    }
  }

  /** Quando a leitura deu certo pela última vez e, se a de agora falhou, com que resposta: é o que a tela diz ao lado da lista. */
  private async anotarLeitura(ig: IntegIfood, falha: number | null, em?: number): Promise<void> {
    if (!avaliacoesComResposta()) return;
    const ok = em === undefined ? (ig.config?.avaliacoesLeitura?.ok ?? null) : new Date(em).toISOString();
    await mesclarNoConfigDaIntegracao(this.db, ig.id, { avaliacoesLeitura: { ok, falha } }).catch((e: any) =>
      this.logger.warn(`loja ${ig.tenantId}: a situação da leitura das avaliações não gravou (${String(e?.message ?? e).split('\n')[0].slice(0, 160)})`),
    );
  }

  /**
   * Grava (ou tira, com a janela esgotada) o `avaliacoesCursor` — só a chave dele (V82). Pela RESERVA desta volta (INT-R2-08):
   * se a marca no banco já não é a lida (a reserva venceu e outra instância leu), não mexe no cursor dela. Sem cursor antes nem
   * agora, não grava nada. A falha só vai ao log: a volta seguinte relê do cursor de antes (abrir caso é idempotente).
   */
  private async guardarCursor(ig: IntegIfood, cursor: CursorAvaliacoes | null): Promise<void> {
    if (!cursor && ig.config?.avaliacoesCursor === undefined) return;
    const parcial = cursor ? { avaliacoesCursor: cursor } : {};
    const tirar = cursor ? [] : ['avaliacoesCursor'];
    const marca = ig.config?.avaliacoesUltimaVolta;
    try {
      const r =
        marca === undefined
          ? await mesclarNoConfigDaIntegracao(this.db, ig.id, parcial, { tirar })
          : await reservarNoConfigDaIntegracao(this.db, ig.id, { chave: 'avaliacoesUltimaVolta', esperado: marca }, parcial, { tirar });
      if (r === null) this.logger.warn(`loja ${ig.tenantId}: outra instância já assumiu a leitura das avaliações — o cursor desta volta não foi gravado`);
    } catch (e: any) {
      this.logger.warn(`loja ${ig.tenantId}: o cursor das avaliações não gravou (${e?.message ?? e}) — a próxima volta relê do anterior`);
    }
  }
}
