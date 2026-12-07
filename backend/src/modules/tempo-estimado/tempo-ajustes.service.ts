/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { medidaPronta } from '../../common/tempo-estimado-niveis';
import {
  AJUSTES_DO_TEMPO_PADRAO,
  LIMITES_DO_TEMPO,
  ajustesDaLinha,
  conferirAjustesDoTempo,
  minimoQueVale,
  type AjustesDoTempo,
} from '../../common/tempo-estimado-ajustes';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { TempoAgoraService } from './tempo-agora.service';

// OS AJUSTES DO TEMPO ESTIMADO DA LOJA — Delivery › Configurações › "Tempo estimado automático" (F2b, mig 561; a tela espera o
// protótipo). Só na NUVEM (a tabela é de lá), como os ajustes do atendimento. Ler: presidente, gerente e supervisão (a supervisão
// só vê — o protótipo); salvar: presidente e gerente (o controlador confere). A régua (os limites, o padrão, o "Avisar no
// início" só com a curva pronta) é a de `common/tempo-estimado-ajustes.ts`.

export type AjustesDaLoja = {
  unidadeId: string | null;
  escolhaALoja?: true;
  ajustes: AjustesDoTempo;
  padrao: AjustesDoTempo;
  limites: typeof LIMITES_DO_TEMPO;
  /** O tempo de entrega configurado da loja (o que vale hoje) e o mínimo que vale com os ajustes ("Como fica agora"). */
  configuradoMin: number | null;
  minimoQueVale: number;
  /** O que a loja já aprendeu (os níveis) e se a curva da carga está pronta — sem ela, "Avisar no início" não liga. */
  nivel: number;
  medidas: unknown[];
  curvaPronta: boolean;
};

/** Uma situação da cozinha no relatório do modo sombra (o regime da loja quando o pedido entrou). */
export type SituacaoDaSombra = {
  regime: 'normal' | 'alta' | 'sem_dados';
  entregas: number;
  /** O que o automático prometeria (do 1º ao 3º quartil; iguais = um número só). */
  prometeriaDe: number | null;
  prometeriaAte: number | null;
  /** % das entregas dentro do prazo, se estivesse ligado × com a promessa de cada canal (o que o cliente ouviu). */
  noPrazoSeLigado: number | null;
  noPrazoHoje: number | null;
};

export type RelatorioDaSombra = {
  unidadeId: string | null;
  escolhaALoja?: true;
  dias: number;
  /** A primeira e a última entrada comparadas (o período de verdade — a sombra começou com a F1). */
  desde: string | null;
  ate: string | null;
  entregas: number;
  /** Com menos que isso, a tela diz que ainda são poucas entregas para comparar (os números aparecem, sem conclusão). */
  suficiente: boolean;
  noPrazoSeLigado: number | null;
  noPrazoHoje: number | null;
  situacoes: SituacaoDaSombra[];
};

/** A janela do relatório do modo sombra e o mínimo de entregas para a comparação valer (o protótipo: as últimas 4 semanas). */
export const SOMBRA_DIAS = 28;
export const SOMBRA_MINIMO_ENTREGAS = 20;
const ORDEM_DO_REGIME: Record<string, number> = { normal: 0, alta: 1, sem_dados: 2 };
const pct = (parte: number, total: number): number | null => (total > 0 ? Math.round((100 * parte) / total) : null);

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const COLUNA: Record<keyof AjustesDoTempo, string> = {
  margemMin: 'margem_min',
  minimoMin: 'minimo_min',
  maximoMin: 'maximo_min',
  extraChuvaMin: 'extra_chuva_min',
  avisoNoInicio: 'aviso_no_inicio',
};

@Injectable()
export class TempoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly agora: TempoAgoraService,
  ) {}

  async ler(tenantId: string, unidadeAtual: string | null): Promise<AjustesDaLoja> {
    const loja = await this.agora.lojaDoTempo(tenantId, unidadeAtual);
    if (!loja) {
      return {
        unidadeId: null,
        escolhaALoja: true,
        ajustes: { ...AJUSTES_DO_TEMPO_PADRAO },
        padrao: { ...AJUSTES_DO_TEMPO_PADRAO },
        limites: LIMITES_DO_TEMPO,
        configuradoMin: null,
        minimoQueVale: minimoQueVale(AJUSTES_DO_TEMPO_PADRAO, null),
        nivel: 0,
        medidas: [],
        curvaPronta: false,
      };
    }
    const [x] = linhas(await this.db.execute(sql`
      select aj.margem_min, aj.minimo_min, aj.maximo_min, aj.extra_chuva_min, aj.aviso_no_inicio,
             ap.nivel, ap.medidas, cfg.tempo_entrega_min
        from unidade u
        left join tempo_loja_ajuste aj on aj.unidade_id = u.id and aj.tenant_id = u.tenant_id
        left join tempo_loja_aprendizado ap on ap.unidade_id = u.id and ap.tenant_id = u.tenant_id
        left join lateral (
          select c.tempo_entrega_min
            from cardapio_config c
           where c.tenant_id = u.tenant_id and (c.unidade_id = u.id or c.unidade_id is null)
           order by (c.unidade_id is not distinct from u.id) desc, (c.unidade_id is null) desc
           limit 1
        ) cfg on true
       where u.id = ${loja}::uuid and u.tenant_id = ${tenantId}::uuid`));
    const ajustes = ajustesDaLinha(x?.margem_min == null ? null : x);
    const configurado = x?.tempo_entrega_min != null && Number(x.tempo_entrega_min) > 0 ? Number(x.tempo_entrega_min) : null;
    const medidas = Array.isArray(x?.medidas) ? x.medidas : [];
    return {
      unidadeId: loja,
      ajustes,
      padrao: { ...AJUSTES_DO_TEMPO_PADRAO },
      limites: LIMITES_DO_TEMPO,
      configuradoMin: configurado,
      minimoQueVale: minimoQueVale(ajustes, configurado),
      nivel: Number(x?.nivel ?? 0),
      medidas,
      curvaPronta: medidaPronta(medidas, 'curva'),
    };
  }

  /**
   * Salva só o que MUDOU (V16 no banco: dois salvares ao mesmo tempo não desfazem o campo um do outro). Toda recusa antes de
   * gravar (V86). O mínimo e o máximo que se cruzam por dois salvares ao mesmo tempo param na regra do banco → 409.
   */
  async salvar(user: { tenantId: string; colaboradorId: string; categoria?: string | null }, unidadeAtual: string | null, dto: unknown) {
    const atual = await this.ler(user.tenantId, unidadeAtual);
    if (!atual.unidadeId) this.recusarSemLoja();
    const { novos, mudou } = conferirAjustesDoTempo(dto, atual.ajustes, atual.curvaPronta);
    if (!mudou.length) return atual;
    const loja = atual.unidadeId!;
    const sets: SQL[] = mudou.map((k) => sql`${sql.raw(COLUNA[k])} = excluded.${sql.raw(COLUNA[k])}`);
    try {
      await this.db.execute(sql`
        insert into tempo_loja_ajuste (unidade_id, tenant_id, margem_min, minimo_min, maximo_min, extra_chuva_min, aviso_no_inicio,
                                       atualizado_por)
        values (${loja}::uuid, ${user.tenantId}::uuid, ${novos.margemMin}, ${novos.minimoMin}, ${novos.maximoMin},
                ${novos.extraChuvaMin}, ${novos.avisoNoInicio}, ${user.colaboradorId}::uuid)
        on conflict (unidade_id) do update
           set ${sql.join(sets, sql`, `)}, atualizado_por = excluded.atualizado_por, atualizado_em = clock_timestamp()
         where tempo_loja_ajuste.tenant_id = excluded.tenant_id`);
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) === '23514') throw new ConflictException('Os ajustes mudaram ao mesmo tempo em outra tela: abra de novo e confira.');
      throw e;
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria ?? '',
      tipo: 'delivery',
      acao: 'tempo_ajustes_alterados',
      unidadeId: loja,
      entidadeTipo: 'tempo_loja_ajuste',
      entidadeId: loja,
      detalhe: Object.fromEntries(mudou.map((k) => [k, { de: atual.ajustes[k], para: novos[k] }])),
    });
    return this.ler(user.tenantId, loja);
  }

  /**
   * O relatório do modo sombra (Ajustes › "Modo sombra" e a gaveta "Ver o relatório"): as ENTREGAS terminadas das últimas 4
   * semanas que tinham o prazo da sombra na entrada — quantas chegariam dentro do prazo se o automático estivesse ligado
   * (`total_min ≤ prazo_sombra_min`) e quantas chegaram dentro da promessa do canal (`atraso_min ≤ 0`, D12), por situação da
   * cozinha. A janela pelo relógio do BANCO (V144); uma consulta, pelo índice `(unidade_id, pedido_em)`. Só leitura.
   */
  async sombra(tenantId: string, unidadeAtual: string | null, agora?: Date): Promise<RelatorioDaSombra> {
    const loja = await this.agora.lojaDoTempo(tenantId, unidadeAtual);
    const vazio = (unidadeId: string | null): RelatorioDaSombra => ({
      unidadeId,
      dias: SOMBRA_DIAS,
      desde: null,
      ate: null,
      entregas: 0,
      suficiente: false,
      noPrazoSeLigado: null,
      noPrazoHoje: null,
      situacoes: [],
    });
    if (!loja) return { ...vazio(null), escolhaALoja: true };
    const t = agora ? agora.toISOString() : null;
    const r = linhas(await this.db.execute(sql`
      select coalesce(pp.regime, 'sem_dados') as regime,
             count(*)::int as n,
             (count(*) filter (where pp.total_min <= pp.prazo_sombra_min))::int as ok_ligado,
             (count(*) filter (where pp.atraso_min <= 0))::int as ok_hoje,
             percentile_disc(0.25) within group (order by pp.prazo_sombra_min) as p25,
             percentile_disc(0.75) within group (order by pp.prazo_sombra_min) as p75,
             min(pp.pedido_em) as desde,
             max(pp.pedido_em) as ate
        from pedido_prazo pp
       where pp.unidade_id = ${loja}::uuid and pp.tenant_id = ${tenantId}::uuid
         and pp.pedido_em >= coalesce(${t}::timestamptz, now()) - make_interval(days => ${SOMBRA_DIAS}::int)
         and pp.pedido_em <= coalesce(${t}::timestamptz, now())
         and pp.tipo = 'entrega' and pp.situacao = 'terminado'
         and pp.prazo_sombra_min is not null and pp.total_min is not null and pp.atraso_min is not null
       group by 1`));
    if (!r.length) return vazio(loja);
    const situacoes: SituacaoDaSombra[] = r
      .map((x) => {
        const n = Number(x.n ?? 0);
        const de = x.p25 == null ? null : Number(x.p25);
        const ate = x.p75 == null ? null : Number(x.p75);
        return {
          regime: (['normal', 'alta'].includes(String(x.regime)) ? String(x.regime) : 'sem_dados') as SituacaoDaSombra['regime'],
          entregas: n,
          prometeriaDe: de,
          prometeriaAte: ate,
          noPrazoSeLigado: pct(Number(x.ok_ligado ?? 0), n),
          noPrazoHoje: pct(Number(x.ok_hoje ?? 0), n),
        };
      })
      .sort((a, b) => ORDEM_DO_REGIME[a.regime] - ORDEM_DO_REGIME[b.regime]);
    const entregas = r.reduce((s, x) => s + Number(x.n ?? 0), 0);
    const okLigado = r.reduce((s, x) => s + Number(x.ok_ligado ?? 0), 0);
    const okHoje = r.reduce((s, x) => s + Number(x.ok_hoje ?? 0), 0);
    const desdes = r.map((x) => new Date(x.desde).getTime()).filter(Number.isFinite);
    const ates = r.map((x) => new Date(x.ate).getTime()).filter(Number.isFinite);
    return {
      unidadeId: loja,
      dias: SOMBRA_DIAS,
      desde: desdes.length ? new Date(Math.min(...desdes)).toISOString() : null,
      ate: ates.length ? new Date(Math.max(...ates)).toISOString() : null,
      entregas,
      suficiente: entregas >= SOMBRA_MINIMO_ENTREGAS,
      noPrazoSeLigado: pct(okLigado, entregas),
      noPrazoHoje: pct(okHoje, entregas),
      situacoes,
    };
  }

  private recusarSemLoja(): never {
    throw new ConflictException({ statusCode: 409, code: 'ESCOLHA_A_LOJA', message: 'Escolha a loja no topo da tela: o tempo estimado é de cada loja.' });
  }
}
