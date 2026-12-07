/* eslint-disable @typescript-eslint/no-explicit-any */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { FUSO_SQL } from '../../common/fuso-sql';
import { camposDaPromessaSql, pedidoAgendadoSql, promessaDoCanal } from '../../common/promessa-do-canal';
import { REGUAS } from '../../common/tempo-estimado-niveis';
import { ajustesDaLinha, type AjustesDoTempo, type FonteDaChuva } from '../../common/tempo-estimado-ajustes';
import {
  aprenderLoja,
  calcularFoto,
  decidirEpisodios,
  fimDoPedido,
  medirLoja,
  modoDoPedido,
  resumirHoras,
  type Aprendizado,
  type EpisodioAberto,
  type FotoAnterior,
  type FotoDaLoja,
  type PedidoComPrazo,
  type PedidoDaLoja,
} from './tempo-estimado.regras';

// A ROTINA DO TEMPO ESTIMADO — F1, MEDIR E GUARDAR EM MODO SOMBRA (`docs/plano-tempo-estimado.md`; mig 560). Só na NUVEM
// (as tabelas são `@cloud-only`; os pedidos de todos os canais chegam lá — os da loja com servidor, pelo envio). Uma volta a
// cada 5 min (o `instante` é o múltiplo de 5 min): grava a promessa dos pedidos novos, tira a foto de cada loja com pedido
// nas últimas 3 h, decide os episódios, fecha a promessa dos pedidos que terminaram, refaz o resumo das últimas horas, refaz
// os níveis das lojas da semana passada (até 5 por volta) e apaga as fotos com mais de 35 dias. NÃO publica nada (D4).
//
// Escala (V12, V166): cada passo é UMA consulta para todas as lojas da volta (o cálculo em TS, nas regras puras), com os
// índices que já existem (`ix_pedido_externo_com_comanda` para achar as lojas; `idx_pedido_externo_periodo` para os pedidos
// delas). Duas réplicas na mesma volta: a foto é única por loja e instante — quem não gravou a foto não mexe nos episódios;
// o resto é idempotente (`on conflict`, gravação condicional).

const MIN = 60_000;
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const listaUuid = (ids: readonly string[]) => `{${ids.join(',')}}`;
const json = (v: unknown) => JSON.stringify(v);
/**
 * O filtro de empresa das leituras que varrem TODAS as empresas — só nos testes (`soDaEmpresa`, V32): no CI os arquivos de teste
 * dividem o banco (V72), e sem ele a volta de uma spec pega os pedidos e as lojas das outras. A rotina chama sem: todas.
 */
const daEmpresa = (coluna: SQL, tenantId?: string) => (tenantId ? sql`and ${coluna} = ${tenantId}::uuid` : sql``);

function data(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

function numero(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** O múltiplo de 5 min em que a volta cai. */
export const instanteDaVolta = (agora: Date) => new Date(Math.floor(agora.getTime() / (5 * MIN)) * 5 * MIN);

export type LojaDaVolta = {
  unidadeId: string;
  tenantId: string;
  fuso: string;
  configuradoMin: number | null;
  /** Os ajustes da loja (mig 561); a loja sem linha, os padrões. Opcional nos testes que montam a loja à mão. */
  ajustes?: AjustesDoTempo;
  /** A chuva valendo no instante da volta (o botão "Está chovendo" ou a estação), com a fonte e desde quando; null = "não sei". */
  chuva?: { fonte: FonteDaChuva; desde: Date } | null;
};

export type ResumoDaVolta = {
  instante: Date;
  lojas: number;
  fotos: number;
  aprendidas: number;
  prazosNovos: number;
  prazosFechados: number;
  episodiosAbertos: number;
  episodiosFechados: number;
};

/** As colunas mínimas do pedido para as regras (sem o `raw` inteiro: só os três campos de "quem entrega"). */
const COLUNAS_DO_PEDIDO = sql`p.id, p.tenant_id, p.unidade_id, p.canal, p.tipo, p.status, p.criado_em,
  least(p.pronto_em, p.despachado_em) as fim_cozinha, p.entregue_em, p.concluido_em,
  ${pedidoAgendadoSql('p')} as agendado,
  p.raw #>> '{delivery,deliveredBy}' as entrega_por, p.raw ->> 'delivery_type' as tipo99, p.raw ->> 'fulfillment_mode' as modo99`;

function pedidoDaLinha(x: any): PedidoComPrazo {
  return {
    canal: String(x.canal ?? ''),
    tipo: String(x.tipo ?? ''),
    modo: modoDoPedido({ tipo: x.tipo, canal: x.canal, entregaPor: x.entrega_por, tipo99: x.tipo99, modo99: x.modo99 }),
    status: String(x.status ?? ''),
    criadoEm: data(x.criado_em)!,
    fimCozinha: data(x.fim_cozinha),
    entregueEm: data(x.entregue_em),
    concluidoEm: data(x.concluido_em),
    agendado: x.agendado === true,
    prometidoAte: data(x.prometido_ate),
    atrasoMin: numero(x.atraso_min),
    terminado: x.prazo_situacao === 'terminado',
  };
}

function aprendizadoDaLinha(x: any): Aprendizado {
  return {
    nivel: Number(x.nivel ?? 0),
    medidas: Array.isArray(x.medidas) ? x.medidas : [],
    semanas: Number(x.semanas ?? 0),
    primeiroPedidoEm: data(x.primeiro_pedido_em),
    preparoN: Number(x.preparo_n ?? 0),
    preparoNormalMin: numero(x.preparo_normal_min),
    curva: Array.isArray(x.curva) ? x.curva : [],
    pontoVirada: numero(x.ponto_virada),
    trajetoN: Number(x.trajeto_n ?? 0),
    trajetoNormalMin: numero(x.trajeto_normal_min),
    trajetoPorHora: x.trajeto_por_hora && typeof x.trajeto_por_hora === 'object' ? x.trajeto_por_hora : {},
    padrao: x.padrao && typeof x.padrao === 'object' ? x.padrao : {},
    picoPedidosHora: numero(x.pico_pedidos_hora),
    horasChuva: Number(x.horas_chuva ?? 0),
  };
}

@Injectable()
export class TempoEstimadoService {
  private readonly logger = new Logger('TempoEstimado');
  /** Lojas que refazem os níveis por volta (o resto fica para as próximas: 5 min cada). */
  static readonly APRENDER_POR_VOLTA = 5;
  /** Pedidos por volta na promessa nova e no fechamento. */
  static readonly PRAZOS_POR_VOLTA = 1000;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Uma volta da rotina. `agora` fixo e `soDaEmpresa` (V32) só nos testes; a rotina chama sem os dois. */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<ResumoDaVolta> {
    const instante = instanteDaVolta(agora);
    const resumo: ResumoDaVolta = { instante, lojas: 0, fotos: 0, aprendidas: 0, prazosNovos: 0, prazosFechados: 0, episodiosAbertos: 0, episodiosFechados: 0 };
    resumo.prazosNovos = await this.gravarPrazosNovos(instante, soDaEmpresa);
    const lojas = await this.lojasAtivas(instante, soDaEmpresa);
    resumo.lojas = lojas.length;
    if (lojas.length) {
      resumo.aprendidas = await this.aprenderLojas(lojas, instante);
      const pedidos = await this.pedidosRecentes(lojas, instante);
      const aprendizados = await this.lerAprendizados(lojas);
      const anteriores = await this.fotosAnteriores(lojas, instante);
      const fotos = lojas.map((l) => ({
        loja: l,
        foto: calcularFoto({
          medidas: medirLoja(pedidos.get(l.unidadeId) ?? [], instante),
          aprendizado: aprendizados.get(l.unidadeId) ?? null,
          configuradoMin: l.configuradoMin,
          anterior: anteriores.get(l.unidadeId) ?? null,
          agora: instante,
          fuso: l.fuso,
          // F2b (mig 561): os ajustes da loja e a chuva confirmada; sem marca, "não sei" (nunca "não").
          ajustes: l.ajustes,
          chuva: l.chuva ? 'sim' : 'nao_sei',
        }),
      }));
      const gravadas = await this.gravarFotos(fotos, instante);
      resumo.fotos = gravadas.size;
      await this.marcarEntradaDosPrazos(instante, soDaEmpresa);
      const ep = await this.episodios(
        fotos.filter((f) => gravadas.has(f.loja.unidadeId)),
        anteriores,
        instante,
      );
      resumo.episodiosAbertos = ep.abertos;
      resumo.episodiosFechados = ep.fechados;
      resumo.prazosFechados = await this.fecharPrazos(instante, soDaEmpresa);
      await this.gravarHoras(lojas, pedidos, instante);
    } else {
      resumo.prazosFechados = await this.fecharPrazos(instante, soDaEmpresa);
    }
    await this.apagarFotosVelhas(instante, soDaEmpresa);
    return resumo;
  }

  // ── as lojas e os pedidos ──────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * As lojas com pedido aceito nas últimas 3 h (o índice parcial dos pedidos com venda), com o fuso e o tempo de entrega
   * configurado (a config da loja → a da empresa, nunca a de outra filial — V59). O pedido sem loja conta em todas as lojas
   * da empresa (V4).
   */
  async lojasAtivas(instante: Date, soDaEmpresa?: string): Promise<LojaDaVolta[]> {
    const t = instante.toISOString();
    const r: any = await this.db.execute(sql`
      with recentes as (
        select p.tenant_id, p.unidade_id
          from pedido_externo p
         where p.comanda_id is not null and p.deleted_at is null
           and p.criado_em > ${t}::timestamptz - interval '3 hours' and p.criado_em <= ${t}::timestamptz
           ${daEmpresa(sql`p.tenant_id`, soDaEmpresa)}
         group by 1, 2
      ), lojas as (
        select distinct u.id, u.tenant_id, u.timezone
          from recentes r
          join unidade u on u.tenant_id = r.tenant_id and u.deleted_at is null and (u.id = r.unidade_id or r.unidade_id is null)
      )
      select l.id as unidade_id, l.tenant_id, l.timezone, cfg.tempo_entrega_min,
             aj.margem_min, aj.minimo_min, aj.maximo_min, aj.extra_chuva_min, aj.aviso_no_inicio,
             ch.fonte as chuva_fonte, ch.inicio as chuva_desde
        from lojas l
        left join lateral (
          select c.tempo_entrega_min
            from cardapio_config c
           where c.tenant_id = l.tenant_id and (c.unidade_id = l.id or c.unidade_id is null)
           order by (c.unidade_id is not distinct from l.id) desc, (c.unidade_id is null) desc
           limit 1
        ) cfg on true
        -- Os ajustes da loja (mig 561): a junção confere a empresa nas duas pontas (V130).
        left join tempo_loja_ajuste aj on aj.unidade_id = l.id and aj.tenant_id = l.tenant_id
        -- A chuva valendo NO INSTANTE da volta (o botão vale 2 h; "Parou de chover" fecha antes).
        left join lateral (
          select c.fonte, c.inicio
            from tempo_chuva c
           where c.unidade_id = l.id and c.tenant_id = l.tenant_id
             and c.inicio <= ${t}::timestamptz and c.ate > ${t}::timestamptz and (c.fim is null or c.fim > ${t}::timestamptz)
           order by c.inicio desc
           limit 1
        ) ch on true
       order by l.tenant_id, l.id`);
    return linhas(r).map((x) => ({
      unidadeId: String(x.unidade_id),
      tenantId: String(x.tenant_id),
      fuso: String(x.timezone || 'America/Sao_Paulo'),
      configuradoMin: numero(x.tempo_entrega_min),
      // Sem linha de ajuste, as colunas vêm nulas: `ajustesDaLinha` devolve os padrões de cada uma.
      ajustes: ajustesDaLinha(x.margem_min == null ? null : x),
      chuva: x.chuva_fonte ? { fonte: x.chuva_fonte as FonteDaChuva, desde: data(x.chuva_desde)! } : null,
    }));
  }

  /**
   * Os pedidos das últimas 4 h e meia de cada loja da volta (com a promessa gravada), numa consulta só. Só os que viraram
   * venda (`comanda_id`) — a mesma régua das lojas ativas e do aprendizado (V74): o pedido do cardápio esperando o Pix, que pode
   * nunca ser pago, não é carga da cozinha.
   */
  async pedidosRecentes(lojas: readonly LojaDaVolta[], instante: Date): Promise<Map<string, PedidoComPrazo[]>> {
    const t = instante.toISOString();
    const empresas = [...new Set(lojas.map((l) => l.tenantId))];
    const r: any = await this.db.execute(sql`
      select ${COLUNAS_DO_PEDIDO}, pp.prometido_ate, pp.situacao as prazo_situacao, pp.atraso_min
        from pedido_externo p
        left join pedido_prazo pp on pp.pedido_id = p.id
       where p.tenant_id = any(${listaUuid(empresas)}::uuid[]) and p.deleted_at is null and p.comanda_id is not null
         and p.criado_em > ${t}::timestamptz - interval '270 minutes' and p.criado_em <= ${t}::timestamptz`);
    return this.porLoja(lojas, linhas(r));
  }

  /** Distribui as linhas de pedido pelas lojas: a da loja, e o pedido sem loja em todas as lojas da empresa (V4). */
  private porLoja(lojas: readonly LojaDaVolta[], rs: readonly any[]): Map<string, PedidoComPrazo[]> {
    const saida = new Map<string, PedidoComPrazo[]>(lojas.map((l) => [l.unidadeId, []]));
    const daEmpresa = new Map<string, string[]>();
    for (const l of lojas) daEmpresa.set(l.tenantId, [...(daEmpresa.get(l.tenantId) ?? []), l.unidadeId]);
    for (const x of rs) {
      if (!data(x.criado_em)) continue;
      const p = pedidoDaLinha(x);
      const destinos = x.unidade_id ? [String(x.unidade_id)] : (daEmpresa.get(String(x.tenant_id)) ?? []);
      for (const u of destinos) saida.get(u)?.push(p);
    }
    return saida;
  }

  // ── a promessa de cada pedido (pedido_prazo) ──────────────────────────────────────────────────────────────────────────

  /**
   * A promessa dos pedidos que entraram (entrega e retirada, com venda) e ainda não têm linha: a do canal (iFood, 99, Anota
   * Aí — `promessaDoCanal`) ou, no cardápio próprio, o tempo da loja (`cardapio_config`, loja → empresa). Agendado e sem
   * promessa ficam com a linha sem `prometido_ate` (não entram no acerto). Devolve quantas gravou.
   */
  async gravarPrazosNovos(instante: Date, soDaEmpresa?: string): Promise<number> {
    const t = instante.toISOString();
    const r: any = await this.db.execute(sql`
      select ${COLUNAS_DO_PEDIDO}, ${camposDaPromessaSql('p')}, cfg.prometido as loja_prometido
        from pedido_externo p
        left join pedido_prazo pp on pp.pedido_id = p.id
        left join lateral (
          select case when p.tipo = 'retirada' then c.tempo_retirada_min else c.tempo_entrega_min end as prometido
            from cardapio_config c
           where c.tenant_id = p.tenant_id
             and (c.unidade_id is not distinct from p.unidade_id or c.unidade_id is null)
           order by (c.unidade_id is not distinct from p.unidade_id) desc, (c.unidade_id is null) desc
           limit 1
        ) cfg on p.canal = 'cardapio'
       where p.comanda_id is not null and p.deleted_at is null
         and p.criado_em > ${t}::timestamptz - interval '270 minutes' and p.criado_em <= ${t}::timestamptz
         and p.tipo in ('entrega', 'retirada')
         and pp.pedido_id is null
         ${daEmpresa(sql`p.tenant_id`, soDaEmpresa)}
       order by p.criado_em
       limit ${TempoEstimadoService.PRAZOS_POR_VOLTA}`);
    const novos = linhas(r).flatMap((x) => {
      const criadoEm = data(x.criado_em);
      if (!criadoEm) return [];
      const agendado = x.agendado === true;
      let ate: Date | null = null;
      let fonte: string | null = null;
      if (!agendado && String(x.canal) === 'cardapio') {
        const min = numero(x.loja_prometido);
        if (min != null && min > 0) {
          ate = new Date(criadoEm.getTime() + min * MIN);
          fonte = 'loja';
        }
      } else if (!agendado) {
        const p = promessaDoCanal({ canal: x.canal, tipo: x.tipo, criadoEm }, x);
        if (p) {
          ate = p.ate;
          fonte = p.fonte;
        }
      }
      return [
        {
          pedido_id: String(x.id),
          tenant_id: String(x.tenant_id),
          unidade_id: x.unidade_id ? String(x.unidade_id) : null,
          canal: String(x.canal ?? ''),
          tipo: String(x.tipo),
          modo: modoDoPedido({ tipo: x.tipo, canal: x.canal, entregaPor: x.entrega_por, tipo99: x.tipo99, modo99: x.modo99 }),
          pedido_em: criadoEm.toISOString(),
          prometido_ate: ate ? ate.toISOString() : null,
          promessa_fonte: fonte,
          situacao: String(x.status) === 'cancelado' ? 'cancelado' : 'andamento',
        },
      ];
    });
    if (!novos.length) return 0;
    const g: any = await this.db.execute(sql`
      insert into pedido_prazo (pedido_id, tenant_id, unidade_id, canal, tipo, modo, pedido_em, prometido_ate, promessa_fonte, situacao)
      select x.pedido_id, x.tenant_id, x.unidade_id, x.canal, x.tipo, x.modo, x.pedido_em, x.prometido_ate, x.promessa_fonte, x.situacao
        from jsonb_to_recordset(${json(novos)}::jsonb) as x(pedido_id uuid, tenant_id uuid, unidade_id uuid, canal text, tipo text,
             modo text, pedido_em timestamptz, prometido_ate timestamptz, promessa_fonte text, situacao text)
       -- o pedido apagado entre a leitura e aqui não derruba o lote inteiro pela chave estrangeira
       where exists (select 1 from pedido_externo p where p.id = x.pedido_id)
      on conflict (pedido_id) do nothing
      returning pedido_id`);
    return linhas(g).length;
  }

  /**
   * O pedido que entrou desde a volta anterior recebe o regime, a carga, a chuva e o prazo do automático NA ENTRADA: os da foto
   * tirada ANTES de ele entrar (a última até 10 min antes — o prazo que estaria publicado quando o cliente pediu; a foto de
   * depois já o conta na carga). Sem foto antes (a loja começou agora), fica sem: valia o tempo configurado.
   */
  async marcarEntradaDosPrazos(instante: Date, soDaEmpresa?: string): Promise<number> {
    const t = instante.toISOString();
    const r: any = await this.db.execute(sql`
      update pedido_prazo pp
         set regime = f.regime, carga = f.carga, chuva = f.chuva, prazo_sombra_min = f.prazo_sombra_min, atualizado_em = clock_timestamp()
        from (select x.pedido_id, ff.regime, ff.carga, ff.chuva, ff.prazo_sombra_min
                from pedido_prazo x
                join lateral (select fo.regime, fo.carga, fo.chuva, fo.prazo_sombra_min
                                from tempo_loja_foto fo
                               where fo.unidade_id = x.unidade_id and fo.instante <= x.pedido_em
                                 and fo.instante > x.pedido_em - interval '10 minutes'
                               order by fo.instante desc
                               limit 1) ff on true
               where x.situacao = 'andamento' and x.regime is null
                 and x.pedido_em > ${t}::timestamptz - interval '10 minutes' and x.pedido_em <= ${t}::timestamptz
                 ${daEmpresa(sql`x.tenant_id`, soDaEmpresa)}) f
       where pp.pedido_id = f.pedido_id and pp.regime is null
      returning pp.pedido_id`);
    return linhas(r).length;
  }

  /**
   * Fecha a promessa dos pedidos que terminaram (entregue, concluído, cancelado; a retirada, pronta) ou que passaram de 6 h: o fim real (a entrega
   * do app do entregador ou do iFood; na retirada, a hora em que ficou pronto), o tempo total e o atraso contra a promessa.
   * Sem o fim real (o fechamento tardio de um canal), fica terminado sem atraso — "não medido" não é "no prazo" (V153).
   */
  async fecharPrazos(instante: Date, soDaEmpresa?: string): Promise<number> {
    const t = instante.toISOString();
    const r: any = await this.db.execute(sql`
      select pp.pedido_id, pp.modo, pp.pedido_em, pp.prometido_ate, p.deleted_at, ${COLUNAS_DO_PEDIDO}
        from pedido_prazo pp
        join pedido_externo p on p.id = pp.pedido_id
       where pp.situacao = 'andamento' ${daEmpresa(sql`pp.tenant_id`, soDaEmpresa)}
         and (p.status in ('entregue', 'concluido', 'cancelado') or p.deleted_at is not null
              -- a retirada termina quando fica pronta (o fim dela é essa hora, como no fimDoPedido), sem esperar o cliente buscar
              or (pp.tipo = 'retirada' and coalesce(p.pronto_em, p.despachado_em) is not null)
              or pp.pedido_em < ${t}::timestamptz - interval '6 hours')
       order by pp.pedido_em
       limit ${TempoEstimadoService.PRAZOS_POR_VOLTA}`);
    const fechar = linhas(r).map((x) => {
      const cancelado = String(x.status) === 'cancelado' || x.deleted_at != null;
      if (cancelado) return { pedido_id: String(x.pedido_id), situacao: 'cancelado', fim_em: null, fim_fonte: null, total_min: null, atraso_min: null };
      const p: PedidoDaLoja = { ...pedidoDaLinha(x), modo: (x.modo as PedidoDaLoja['modo']) ?? 'loja' };
      const fim = p.criadoEm ? fimDoPedido(p) : null;
      const entrou = data(x.pedido_em);
      const prometido = data(x.prometido_ate);
      const minutos = (a: Date, b: Date) => Math.round(((a.getTime() - b.getTime()) / MIN) * 10) / 10;
      return {
        pedido_id: String(x.pedido_id),
        situacao: 'terminado',
        fim_em: fim ? fim.em.toISOString() : null,
        fim_fonte: fim ? fim.fonte : null,
        total_min: fim && entrou ? minutos(fim.em, entrou) : null,
        atraso_min: fim && prometido ? minutos(fim.em, prometido) : null,
      };
    });
    if (!fechar.length) return 0;
    const g: any = await this.db.execute(sql`
      update pedido_prazo pp
         set situacao = x.situacao, fim_em = x.fim_em, fim_fonte = x.fim_fonte, total_min = x.total_min, atraso_min = x.atraso_min,
             atualizado_em = clock_timestamp()
        from jsonb_to_recordset(${json(fechar)}::jsonb) as x(pedido_id uuid, situacao text, fim_em timestamptz, fim_fonte text,
             total_min numeric, atraso_min numeric)
       where pp.pedido_id = x.pedido_id and pp.situacao = 'andamento'
      returning pp.pedido_id`);
    return linhas(g).length;
  }

  // ── a foto ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

  async lerAprendizados(lojas: readonly LojaDaVolta[]): Promise<Map<string, Aprendizado>> {
    const r: any = await this.db.execute(sql`
      select * from tempo_loja_aprendizado where unidade_id = any(${listaUuid(lojas.map((l) => l.unidadeId))}::uuid[])`);
    return new Map(linhas(r).map((x) => [String(x.unidade_id), aprendizadoDaLinha(x)]));
  }

  /** A foto da volta anterior de cada loja (até 10 min antes — uma volta perdida ainda vale; mais que isso, não é "seguida"). */
  async fotosAnteriores(lojas: readonly LojaDaVolta[], instante: Date): Promise<Map<string, FotoAnterior>> {
    const t = instante.toISOString();
    const r: any = await this.db.execute(sql`
      select distinct on (unidade_id) unidade_id, instante, sinais, prazo_calculado_min, prazo_sombra_min, prazo_sombra_desde
        from tempo_loja_foto
       where unidade_id = any(${listaUuid(lojas.map((l) => l.unidadeId))}::uuid[])
         and instante >= ${t}::timestamptz - interval '10 minutes' and instante < ${t}::timestamptz
       order by unidade_id, instante desc`);
    return new Map(
      linhas(r).map((x) => [
        String(x.unidade_id),
        {
          instante: data(x.instante)!,
          sinais: Array.isArray(x.sinais) ? x.sinais.map(String) : [],
          prazoCalculadoMin: numero(x.prazo_calculado_min),
          prazoSombraMin: numero(x.prazo_sombra_min),
          prazoSombraDesde: data(x.prazo_sombra_desde),
        },
      ]),
    );
  }

  /** Grava as fotos da volta; devolve as lojas cuja foto ESTA volta gravou (a outra réplica, que não gravou, para aqui). */
  async gravarFotos(fotos: readonly { loja: LojaDaVolta; foto: FotoDaLoja }[], instante: Date): Promise<Set<string>> {
    if (!fotos.length) return new Set();
    const t = instante.toISOString();
    const rs = fotos.map(({ loja: l, foto: f }) => ({
      tenant_id: l.tenantId,
      unidade_id: l.unidadeId,
      nivel: f.nivel,
      carga: f.carga,
      em_andamento: f.emAndamento,
      atrasados: f.atrasados,
      preparo_n: f.preparoN,
      preparo_min: f.preparoMin,
      preparo_normal_min: f.preparoNormalMin,
      preparo_esperado_min: f.preparoEsperadoMin,
      preparo_usado_min: f.preparoUsadoMin,
      trajeto_n: f.trajetoN,
      trajeto_min: f.trajetoMin,
      trajeto_fonte: f.trajetoFonte,
      regime: f.regime,
      motivo: f.motivo,
      sinais: f.sinais,
      canais: f.canais,
      ultima_hora: f.ultimaHora,
      chuva: f.chuva,
      // De onde veio a chuva = sim (o botão ou a estação) e desde quando (F2b, mig 561); "não sei" vai sem os dois.
      chuva_fonte: f.chuva === 'sim' ? (l.chuva?.fonte ?? null) : null,
      chuva_em: f.chuva === 'sim' && l.chuva ? l.chuva.desde.toISOString() : null,
      prazo_configurado_min: f.prazoConfiguradoMin,
      prazo_calculado_min: f.prazoCalculadoMin,
      prazo_sombra_min: f.prazoSombraMin,
      prazo_sombra_desde: f.prazoSombraDesde ? f.prazoSombraDesde.toISOString() : null,
      // A margem e o extra da chuva que entraram na conta (mig 561): a faixa do painel mostra a conta exata.
      margem_min: f.margemMin,
      chuva_extra_min: f.chuvaExtraMin,
    }));
    const r: any = await this.db.execute(sql`
      insert into tempo_loja_foto (tenant_id, unidade_id, instante, nivel, carga, em_andamento, atrasados, preparo_n, preparo_min,
             preparo_normal_min, preparo_esperado_min, preparo_usado_min, trajeto_n, trajeto_min, trajeto_fonte, regime, motivo, sinais,
             canais, ultima_hora, chuva, chuva_fonte, chuva_em, prazo_configurado_min, prazo_calculado_min, prazo_sombra_min,
             prazo_sombra_desde, margem_min, chuva_extra_min)
      select x.tenant_id, x.unidade_id, ${t}::timestamptz, x.nivel, x.carga, x.em_andamento, x.atrasados, x.preparo_n, x.preparo_min,
             x.preparo_normal_min, x.preparo_esperado_min, x.preparo_usado_min, x.trajeto_n, x.trajeto_min, x.trajeto_fonte, x.regime,
             x.motivo, coalesce(x.sinais, '{}'), x.canais, x.ultima_hora, x.chuva, x.chuva_fonte, x.chuva_em, x.prazo_configurado_min,
             x.prazo_calculado_min, x.prazo_sombra_min, x.prazo_sombra_desde, x.margem_min, x.chuva_extra_min
        from jsonb_to_recordset(${json(rs)}::jsonb) as x(tenant_id uuid, unidade_id uuid, nivel smallint, carga integer,
             em_andamento integer, atrasados integer, preparo_n integer, preparo_min numeric, preparo_normal_min numeric,
             preparo_esperado_min numeric, preparo_usado_min numeric, trajeto_n integer, trajeto_min numeric, trajeto_fonte text,
             regime text, motivo text, sinais text[], canais jsonb, ultima_hora integer, chuva text, chuva_fonte text,
             chuva_em timestamptz, prazo_configurado_min integer, prazo_calculado_min integer, prazo_sombra_min integer,
             prazo_sombra_desde timestamptz, margem_min smallint, chuva_extra_min numeric)
      on conflict (unidade_id, instante) do nothing
      returning unidade_id`);
    return new Set(linhas(r).map((x) => String(x.unidade_id)));
  }

  // ── os episódios ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Abre, segue e fecha os episódios das lojas cuja foto esta volta gravou (`decidirEpisodios`), e refaz a conta dos pedidos e
   * dos atrasados dos episódios abertos ou fechados nas últimas 3 h (os pedidos terminam depois do episódio).
   */
  async episodios(
    fotos: readonly { loja: LojaDaVolta; foto: FotoDaLoja }[],
    anteriores: ReadonlyMap<string, FotoAnterior>,
    instante: Date,
  ): Promise<{ abertos: number; fechados: number }> {
    if (!fotos.length) return { abertos: 0, fechados: 0 };
    const t = instante.toISOString();
    const ids = fotos.map((f) => f.loja.unidadeId);
    const r: any = await this.db.execute(sql`
      select id, unidade_id, tipo, canal, normais_seguidas
        from tempo_episodio
       where unidade_id = any(${listaUuid(ids)}::uuid[]) and fim is null`);
    const abertosDaLoja = new Map<string, EpisodioAberto[]>();
    for (const x of linhas(r)) {
      const u = String(x.unidade_id);
      abertosDaLoja.set(u, [
        ...(abertosDaLoja.get(u) ?? []),
        { id: String(x.id), tipo: x.tipo, canal: String(x.canal ?? ''), normaisSeguidas: Number(x.normais_seguidas ?? 0) },
      ]);
    }
    const abrir: any[] = [];
    const seguir: any[] = [];
    const fechar: string[] = [];
    for (const { loja: l, foto: f } of fotos) {
      const d = decidirEpisodios(f.sinais, anteriores.get(l.unidadeId)?.sinais ?? null, abertosDaLoja.get(l.unidadeId) ?? []);
      for (const a of d.abrir) {
        abrir.push({
          tenant_id: l.tenantId,
          unidade_id: l.unidadeId,
          tipo: a.tipo,
          canal: a.canal,
          pico_carga: f.carga,
          pico_preparo_min: f.preparoMin,
          esperado_min: f.preparoEsperadoMin ?? f.preparoNormalMin,
          detalhe: { nivel: f.nivel, regime: f.regime, ultimaHora: f.ultimaHora, canais: f.canais },
        });
      }
      for (const s of d.seguir) seguir.push({ id: s.id, normais_seguidas: s.normaisSeguidas, com_sinal: s.comSinal, carga: f.carga, preparo: f.preparoMin });
      fechar.push(...d.fechar);
    }
    let abertos = 0;
    if (abrir.length) {
      const g: any = await this.db.execute(sql`
        insert into tempo_episodio (tenant_id, unidade_id, tipo, canal, inicio, pico_carga, pico_preparo_min, esperado_min, detalhe)
        select x.tenant_id, x.unidade_id, x.tipo, x.canal, ${t}::timestamptz, x.pico_carga, x.pico_preparo_min, x.esperado_min, x.detalhe
          from jsonb_to_recordset(${json(abrir)}::jsonb) as x(tenant_id uuid, unidade_id uuid, tipo text, canal text, pico_carga integer,
               pico_preparo_min numeric, esperado_min numeric, detalhe jsonb)
        on conflict (unidade_id, tipo, canal) where fim is null do nothing
        returning id`);
      abertos = linhas(g).length;
    }
    if (seguir.length) {
      await this.db.execute(sql`
        update tempo_episodio e
           set normais_seguidas = x.normais_seguidas,
               pico_carga = case when x.com_sinal then greatest(e.pico_carga, x.carga) else e.pico_carga end,
               pico_preparo_min = case when x.com_sinal then greatest(e.pico_preparo_min, x.preparo) else e.pico_preparo_min end,
               atualizado_em = clock_timestamp()
          from jsonb_to_recordset(${json(seguir)}::jsonb) as x(id uuid, normais_seguidas smallint, com_sinal boolean, carga integer,
               preparo numeric)
         where e.id = x.id and e.fim is null`);
    }
    let fechados = 0;
    if (fechar.length) {
      const g: any = await this.db.execute(sql`
        update tempo_episodio set fim = ${t}::timestamptz, atualizado_em = clock_timestamp()
         where id = any(${listaUuid(fechar)}::uuid[]) and fim is null
        returning id`);
      fechados = linhas(g).length;
    }
    await this.db.execute(sql`
      update tempo_episodio e
         set pedidos = c.pedidos, atrasados = c.atrasados, atualizado_em = clock_timestamp()
        from (select e2.id,
                     count(pp.pedido_id)::int as pedidos,
                     (count(pp.pedido_id) filter (where pp.atraso_min > 0))::int as atrasados
                from tempo_episodio e2
                left join pedido_prazo pp
                       on pp.unidade_id = e2.unidade_id and pp.pedido_em >= e2.inicio
                      and pp.pedido_em < coalesce(e2.fim, ${t}::timestamptz) and pp.situacao <> 'cancelado'
               where e2.unidade_id = any(${listaUuid(ids)}::uuid[])
                 and (e2.fim is null or e2.fim > ${t}::timestamptz - interval '3 hours')
               group by e2.id) c
       where e.id = c.id and (e.pedidos <> c.pedidos or e.atrasados <> c.atrasados)`);
    return { abertos, fechados };
  }

  // ── o resumo por hora ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** Refaz as 4 últimas horas de cada loja da volta (os pedidos terminam até 3 h depois de entrar) e junta o que as fotos viram. */
  async gravarHoras(lojas: readonly LojaDaVolta[], pedidos: ReadonlyMap<string, PedidoComPrazo[]>, instante: Date): Promise<void> {
    const h0 = Math.floor(instante.getTime() / (60 * MIN)) * 60 * MIN;
    const horas = [3, 2, 1, 0].map((k) => new Date(h0 - k * 60 * MIN));
    const rs: any[] = [];
    for (const l of lojas) {
      for (const r of resumirHoras(pedidos.get(l.unidadeId) ?? [], horas, l.fuso)) {
        rs.push({
          unidade_id: l.unidadeId,
          tenant_id: l.tenantId,
          hora: r.hora.toISOString(),
          dia_semana: r.diaSemana,
          hora_local: r.horaLocal,
          pedidos: r.pedidos,
          preparo_n: r.preparoN,
          preparo_mediana_min: r.preparoMedianaMin,
          preparo_p90_min: r.preparoP90Min,
          trajeto_n: r.trajetoN,
          trajeto_mediana_min: r.trajetoMedianaMin,
          trajeto_p90_min: r.trajetoP90Min,
          com_promessa: r.comPromessa,
          atrasados: r.atrasados,
        });
      }
    }
    if (!rs.length) return;
    await this.db.execute(sql`
      insert into tempo_loja_hora (unidade_id, tenant_id, hora, dia_semana, hora_local, pedidos, preparo_n, preparo_mediana_min,
             preparo_p90_min, trajeto_n, trajeto_mediana_min, trajeto_p90_min, com_promessa, atrasados)
      select x.unidade_id, x.tenant_id, x.hora, x.dia_semana, x.hora_local, x.pedidos, x.preparo_n, x.preparo_mediana_min,
             x.preparo_p90_min, x.trajeto_n, x.trajeto_mediana_min, x.trajeto_p90_min, x.com_promessa, x.atrasados
        from jsonb_to_recordset(${json(rs)}::jsonb) as x(unidade_id uuid, tenant_id uuid, hora timestamptz, dia_semana smallint,
             hora_local smallint, pedidos integer, preparo_n integer, preparo_mediana_min numeric, preparo_p90_min numeric,
             trajeto_n integer, trajeto_mediana_min numeric, trajeto_p90_min numeric, com_promessa integer, atrasados integer)
      on conflict (unidade_id, hora) do update
         set pedidos = excluded.pedidos, preparo_n = excluded.preparo_n, preparo_mediana_min = excluded.preparo_mediana_min,
             preparo_p90_min = excluded.preparo_p90_min, trajeto_n = excluded.trajeto_n,
             trajeto_mediana_min = excluded.trajeto_mediana_min, trajeto_p90_min = excluded.trajeto_p90_min,
             com_promessa = excluded.com_promessa, atrasados = excluded.atrasados, atualizado_em = clock_timestamp()`);
    const ini = horas[0].toISOString();
    const fim = new Date(h0 + 60 * MIN).toISOString();
    await this.db.execute(sql`
      update tempo_loja_hora h
         set carga_max = f.carga_max, regime = f.regime, fotos = f.fotos, fotos_chuva = f.fotos_chuva
        -- a hora pelo relógio absoluto (como o h0 acima), nunca pelo fuso da sessão do banco (V46)
        from (select unidade_id, to_timestamp(floor(extract(epoch from instante) / 3600) * 3600) as hora, max(carga) as carga_max,
                     count(*)::int as fotos,
                     (count(*) filter (where chuva = 'sim'))::int as fotos_chuva, mode() within group (order by regime) as regime
                from tempo_loja_foto
               where unidade_id = any(${listaUuid(lojas.map((l) => l.unidadeId))}::uuid[])
                 and instante >= ${ini}::timestamptz and instante < ${fim}::timestamptz
               group by 1, 2) f
       where h.unidade_id = f.unidade_id and h.hora = f.hora`);
  }

  // ── os níveis da loja (4.9) ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Refaz os níveis das lojas que ainda não têm, ou que foram calculadas antes da última segunda às 5h (no fuso da operação),
   * até `APRENDER_POR_VOLTA` por volta — as mais antigas primeiro. A loja que falha ganha a data assim mesmo (não trava as
   * outras na frente da fila — V84) e o motivo vai para o log.
   */
  async aprenderLojas(lojas: readonly LojaDaVolta[], instante: Date): Promise<number> {
    const t = instante.toISOString();
    const r: any = await this.db.execute(sql`
      with corte as (
        select date_trunc('week', ${t}::timestamptz at time zone ${FUSO_SQL}) + interval '5 hours' as segunda
      ), limite as (
        select (case when (${t}::timestamptz at time zone ${FUSO_SQL}) >= c.segunda then c.segunda else c.segunda - interval '7 days' end)
                 at time zone ${FUSO_SQL} as ate
          from corte c
      )
      select l.id
        from unnest(${listaUuid(lojas.map((l) => l.unidadeId))}::uuid[]) as l(id)
        left join tempo_loja_aprendizado a on a.unidade_id = l.id
       where a.unidade_id is null or a.calculado_em < (select ate from limite)
       order by a.calculado_em nulls first, l.id
       limit ${TempoEstimadoService.APRENDER_POR_VOLTA}`);
    const vez = new Set(linhas(r).map((x) => String(x.id)));
    const escolhidas = lojas.filter((l) => vez.has(l.unidadeId));
    if (!escolhidas.length) return 0;
    const ids = listaUuid(escolhidas.map((l) => l.unidadeId));
    const empresas = listaUuid([...new Set(escolhidas.map((l) => l.tenantId))]);
    const historico: any = await this.db.execute(sql`
      select ${COLUNAS_DO_PEDIDO}
        from pedido_externo p
       where p.tenant_id = any(${empresas}::uuid[]) and p.deleted_at is null and p.status <> 'cancelado' and p.comanda_id is not null
         and (p.unidade_id = any(${ids}::uuid[]) or p.unidade_id is null)
         and p.criado_em > ${t}::timestamptz - make_interval(days => ${REGUAS.historicoSemanas * 7})
         and p.criado_em <= ${t}::timestamptz`);
    const pedidos = this.porLoja(escolhidas, linhas(historico));
    const primeiros: any = await this.db.execute(sql`
      select u.id,
             (select min(p.criado_em) from pedido_externo p
               where p.tenant_id = u.tenant_id and p.deleted_at is null and (p.unidade_id = u.id or p.unidade_id is null)) as primeiro
        from unidade u
       where u.id = any(${ids}::uuid[])`);
    const primeiro = new Map(linhas(primeiros).map((x) => [String(x.id), data(x.primeiro)]));
    const especiais = await this.diasEspeciais(ids, instante);
    const chuva: any = await this.db.execute(sql`
      select unidade_id, count(*)::int as horas
        from tempo_loja_hora
       where unidade_id = any(${ids}::uuid[]) and hora > ${t}::timestamptz - make_interval(days => ${REGUAS.historicoSemanas * 7})
         and fotos_chuva >= 6 and trajeto_n > 0
       group by 1`);
    const horasChuva = new Map(linhas(chuva).map((x) => [String(x.unidade_id), Number(x.horas)]));
    const rs: any[] = [];
    for (const l of escolhidas) {
      try {
        const a = aprenderLoja({
          pedidos: pedidos.get(l.unidadeId) ?? [],
          agora: instante,
          primeiroPedidoEm: primeiro.get(l.unidadeId) ?? null,
          fuso: l.fuso,
          diasEspeciais: especiais.get(l.unidadeId),
          horasChuva: horasChuva.get(l.unidadeId) ?? 0,
        });
        rs.push({
          unidade_id: l.unidadeId,
          tenant_id: l.tenantId,
          nivel: a.nivel,
          medidas: a.medidas,
          semanas: a.semanas,
          primeiro_pedido_em: a.primeiroPedidoEm ? a.primeiroPedidoEm.toISOString() : null,
          preparo_n: a.preparoN,
          preparo_normal_min: a.preparoNormalMin,
          curva: a.curva,
          ponto_virada: a.pontoVirada,
          trajeto_n: a.trajetoN,
          trajeto_normal_min: a.trajetoNormalMin,
          trajeto_por_hora: a.trajetoPorHora,
          padrao: a.padrao,
          pico_pedidos_hora: a.picoPedidosHora,
          horas_chuva: a.horasChuva,
        });
      } catch (e: any) {
        this.logger.warn(`níveis da loja ${l.unidadeId} não refeitos (fica para a próxima semana): ${e?.message ?? e}`);
        rs.push({ unidade_id: l.unidadeId, tenant_id: l.tenantId, nivel: 0, medidas: [], falhou: true });
      }
    }
    await this.db.execute(sql`
      insert into tempo_loja_aprendizado (unidade_id, tenant_id, nivel, medidas, semanas, primeiro_pedido_em, preparo_n, preparo_normal_min,
             curva, ponto_virada, trajeto_n, trajeto_normal_min, trajeto_por_hora, padrao, pico_pedidos_hora, horas_chuva, calculado_em)
      select x.unidade_id, x.tenant_id, x.nivel, coalesce(x.medidas, '[]'::jsonb), coalesce(x.semanas, 0), x.primeiro_pedido_em,
             coalesce(x.preparo_n, 0), x.preparo_normal_min, x.curva, x.ponto_virada, coalesce(x.trajeto_n, 0), x.trajeto_normal_min,
             x.trajeto_por_hora, x.padrao, x.pico_pedidos_hora, coalesce(x.horas_chuva, 0), clock_timestamp()
        from jsonb_to_recordset(${json(rs)}::jsonb) as x(unidade_id uuid, tenant_id uuid, nivel smallint, medidas jsonb, semanas integer,
             primeiro_pedido_em timestamptz, preparo_n integer, preparo_normal_min numeric, curva jsonb, ponto_virada integer,
             trajeto_n integer, trajeto_normal_min numeric, trajeto_por_hora jsonb, padrao jsonb, pico_pedidos_hora numeric,
             horas_chuva integer, falhou boolean)
      on conflict (unidade_id) do update
         set nivel = case when excluded.medidas = '[]'::jsonb and tempo_loja_aprendizado.medidas <> '[]'::jsonb
                          then tempo_loja_aprendizado.nivel else excluded.nivel end,
             medidas = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.medidas else excluded.medidas end,
             semanas = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.semanas else excluded.semanas end,
             primeiro_pedido_em = coalesce(excluded.primeiro_pedido_em, tempo_loja_aprendizado.primeiro_pedido_em),
             preparo_n = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.preparo_n else excluded.preparo_n end,
             preparo_normal_min = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.preparo_normal_min else excluded.preparo_normal_min end,
             curva = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.curva else excluded.curva end,
             ponto_virada = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.ponto_virada else excluded.ponto_virada end,
             trajeto_n = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.trajeto_n else excluded.trajeto_n end,
             trajeto_normal_min = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.trajeto_normal_min else excluded.trajeto_normal_min end,
             trajeto_por_hora = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.trajeto_por_hora else excluded.trajeto_por_hora end,
             padrao = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.padrao else excluded.padrao end,
             pico_pedidos_hora = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.pico_pedidos_hora else excluded.pico_pedidos_hora end,
             horas_chuva = case when excluded.medidas = '[]'::jsonb then tempo_loja_aprendizado.horas_chuva else excluded.horas_chuva end,
             calculado_em = clock_timestamp()`);
    return rs.filter((x) => !x.falhou).length;
  }

  /**
   * Os dias especiais de cada loja nas 8 semanas (feriado, jogo, evento — `calendario_loja_dia`, mig 461, com algum evento):
   * ficam fora do padrão. Sem a tabela (banco sem a 461), nenhum — só o 42P01; outra falha sobe.
   */
  async diasEspeciais(ids: string, instante: Date): Promise<Map<string, Set<string>>> {
    const saida = new Map<string, Set<string>>();
    try {
      const r: any = await this.db.execute(sql`
        select unidade_id, dia::text as dia
          from calendario_loja_dia
         where unidade_id = any(${ids}::uuid[])
           and dia > (${instante.toISOString()}::timestamptz at time zone ${FUSO_SQL})::date - ${REGUAS.historicoSemanas * 7 + 1}
           and case when jsonb_typeof(eventos) = 'array' then jsonb_array_length(eventos) else 0 end > 0`);
      for (const x of linhas(r)) {
        const u = String(x.unidade_id);
        if (!saida.has(u)) saida.set(u, new Set());
        saida.get(u)!.add(String(x.dia).slice(0, 10));
      }
    } catch (e: any) {
      if (String(e?.code ?? e?.cause?.code ?? '') !== '42P01') throw e;
    }
    return saida;
  }

  // ── a limpeza ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** As fotos valem 35 dias (o resumo por hora fica); apaga aos poucos (5.000 por volta) para não pesar no banco. */
  async apagarFotosVelhas(instante: Date, soDaEmpresa?: string): Promise<number> {
    const r: any = await this.db.execute(sql`
      delete from tempo_loja_foto
       where id in (select id from tempo_loja_foto
                     where instante < ${instante.toISOString()}::timestamptz - interval '35 days' ${daEmpresa(sql`tenant_id`, soDaEmpresa)}
                     limit 5000)
      returning id`);
    return linhas(r).length;
  }
}
