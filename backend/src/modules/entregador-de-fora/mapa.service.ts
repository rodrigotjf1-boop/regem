import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { coordenadaDoCadastro } from '../../common/ponto-da-loja';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { EntregadorService } from '../entregador/entregador.service';
import { linhas, semOsDados, uuids } from './comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Ponto = { lat: number; lng: number };

/** Em linha reta a rua é maior que isto: o fator vale só quando o mapa das ruas não responde. */
const FATOR_DA_RUA = 1.3;
/** Mais longe que isto não é entrega: o endereço foi achado no lugar errado. */
export const KM_QUE_NAO_EXISTE = 40;
/** Endereços novos procurados por leitura: o resto fica para a próxima, e a lista nunca espera o mapa. */
const PROCURAS_POR_LEITURA = 4;
/** O endereço que o mapa não achou não é procurado de novo antes disto. */
const ESPERA_DO_NAO_ACHADO_MS = 10 * 60_000;
const MAX_NA_MEMORIA = 5000;

const chaveDe = (a: Ponto, b: Ponto): string => `${a.lat.toFixed(5)},${a.lng.toFixed(5)}>${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;

export function emLinhaReta(a: Ponto, b: Ponto): number {
  const rad = (g: number): number => (g * Math.PI) / 180;
  const s = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * ONDE FICA CADA PEDIDO E QUANTO SE ANDA ENTRE DOIS PONTOS. O ponto do pedido é o mesmo do rastreio (`EntregadorService.coordenadaDaEntrega`), e
 * a distância é a do mapa de ruas que já é nosso (`OSRM_URL`), numa chamada só para todos os pares. Nada do cliente sai para o mapa além das
 * coordenadas.
 */
@Injectable()
export class MapaDaEntregaService {
  private readonly log = new Logger('EntregadorDeFora');
  // Só distâncias entre pontos da rua: não muda por empresa, e não guarda de quem é.
  private readonly km = new Map<string, number>();
  private readonly naoAchado = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly entregador?: EntregadorService,
  ) {}

  /** O ponto de cada pedido. O que já se sabe sai numa leitura só; do que falta, procura alguns. Sem ponto: fica fora do mapa. */
  async pontos(tenantId: string, pedidos: readonly string[], procura = PROCURAS_POR_LEITURA): Promise<Map<string, Ponto>> {
    const m = new Map<string, Ponto>();
    if (!pedidos.length) return m;
    // O endereço mudou depois da posição guardada: ela é do endereço antigo, e não serve.
    const lidos = linhas(
      await this.db.execute(sql`
        select g.pedido_id::text as id, g.lat, g.lng
          from entregador_chegada g
          join pedido_externo p on p.id = g.pedido_id and p.tenant_id = g.tenant_id
         where g.tenant_id = ${tenantId}::uuid and g.pedido_id in (${uuids(pedidos)}) and (p.alterado_em is null or p.alterado_em <= g.criado_em)`),
    );
    for (const l of lidos) {
      const c = coordenadaDoCadastro(l.lat, l.lng);
      if (c) m.set(String(l.id), c);
    }
    if (!this.entregador || procura <= 0) return m;
    const agora = Date.now();
    const faltam = pedidos.filter((id) => !m.has(id) && (this.naoAchado.get(id) ?? 0) < agora).slice(0, procura);
    if (!faltam.length) return m;
    const crus = linhas(await this.db.execute(sql`select * from pedido_externo where tenant_id = ${tenantId}::uuid and id in (${uuids(faltam)})`));
    for (const p of crus) {
      let c: Ponto | null = null;
      try {
        c = await this.entregador.coordenadaDaEntrega(tenantId, p);
      } catch (e) {
        this.log.warn(`o endereço de um pedido não foi procurado no mapa: ${semOsDados(e)}`);
      }
      const ok = c ? coordenadaDoCadastro(c.lat, c.lng) : null;
      if (ok) m.set(String(p.id), ok);
      else {
        if (this.naoAchado.size > MAX_NA_MEMORIA) this.naoAchado.clear();
        this.naoAchado.set(String(p.id), agora + ESPERA_DO_NAO_ACHADO_MS);
      }
    }
    return m;
  }

  /** Os quilômetros entre os pontos, pela rua. Devolve a conta de um par; nulo só quando a distância não pode ser de uma entrega. */
  async distancias(pontos: readonly Ponto[]): Promise<(a: Ponto, b: Ponto) => number | null> {
    const unicos = [...new Map(pontos.map((p) => [`${p.lat.toFixed(5)},${p.lng.toFixed(5)}`, p])).values()];
    const faltaAlgum = unicos.some((a) => unicos.some((b) => a !== b && !this.km.has(chaveDe(a, b))));
    if (faltaAlgum) {
      const t = await this.tabela(unicos);
      if (t) {
        if (this.km.size > MAX_NA_MEMORIA) this.km.clear();
        unicos.forEach((a, i) =>
          unicos.forEach((b, j) => {
            const metros = t[i]?.[j];
            if (i !== j && typeof metros === 'number' && Number.isFinite(metros)) this.km.set(chaveDe(a, b), metros / 1000);
          }),
        );
      }
    }
    return (a, b) => {
      const km = this.km.get(chaveDe(a, b)) ?? emLinhaReta(a, b) * FATOR_DA_RUA;
      return km > KM_QUE_NAO_EXISTE ? null : km;
    };
  }

  /** Da loja até cada destino, sem guardar: é a conta do ritmo, feita poucas vezes por dia. */
  async daLoja(loja: Ponto, destinos: readonly Ponto[]): Promise<(number | null)[]> {
    const t = await this.tabela([loja, ...destinos], true);
    return destinos.map((d, i) => {
      const metros = t?.[0]?.[i + 1];
      const km = typeof metros === 'number' && Number.isFinite(metros) ? metros / 1000 : emLinhaReta(loja, d) * FATOR_DA_RUA;
      return km > KM_QUE_NAO_EXISTE ? null : km;
    });
  }

  /** O `/table` do nosso OSRM, em metros: todos os pares numa chamada. Fora do ar, sem cobertura ou demorado: nulo, e vale a linha reta. */
  private async tabela(pontos: readonly Ponto[], soDaPrimeira = false): Promise<(number | null)[][] | null> {
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base || pontos.length < 2 || pontos.length > 100) return null;
    try {
      const lista = pontos.map((c) => `${c.lng},${c.lat}`).join(';');
      const res = await fetch(`${base}/table/v1/driving/${lista}?annotations=distance${soDaPrimeira ? '&sources=0' : ''}`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const j: any = await res.json();
      return j?.code === 'Ok' && Array.isArray(j.distances) ? j.distances : null;
    } catch {
      return null;
    }
  }
}
