import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { pontoDaLoja } from '../../common/ponto-da-loja';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { fusoValido } from '../../common/dia-util';
import { entregaReal, modoDoPedido } from '../tempo-estimado/tempo-estimado.regras';
import { dataDe, linhas, type Loja } from './comum';
import { contaHoje, noMinuto, ritmoMedido, volta, type Ritmo } from './contas';
import { MapaDaEntregaService, type Ponto } from './mapa.service';

/** Os pedidos que saíram com a mesma pessoa em até tantos minutos são a mesma volta. */
const MESMA_VOLTA_MIN = 15;
/** Saiu há mais que isto: o pedido ficou "em rota" até o acerto do fim da noite, e ele já voltou. */
const VOLTA_QUE_JA_ACABOU_MIN = 180;
/** A posição do app vale este tempo, como no mapa dos entregadores ao vivo. */
const POSICAO_VALE_MIN = 15;
/** Perto disto da loja, sem pedido nenhum com ele: está na loja. */
const NA_LOJA_KM = 0.3;
const DIAS_DO_RITMO = 45;
const ENTREGAS_DO_RITMO = 90;
const RITMO_VALE_MS = 6 * 3600_000;

/** Alguém da casa como a tela mostra. `volta`: o minuto em que fica livre na loja; nulo = não dá para saber. */
export type Pessoa = {
  id: string;
  nome: string;
  lojaId: string;
  volta: number | null;
  faltou: boolean;
  situacao: 'na_loja' | 'volta' | 'nao_sei' | 'faltou';
  /** De onde saiu a hora: a posição do app, ou o costume das entregas da loja. */
  como: 'posicao' | 'historia' | null;
};
export type Equipe = { pessoas: Pessoa[]; ritmo: Ritmo | null; loja: Ponto | null };

/**
 * QUEM DA CASA PODE LEVAR, E A QUE HORAS VOLTA. Só lê: a Escala e a falta marcada nela, o ponto, a posição do app do entregador e os pedidos que
 * saíram com cada um. Nada aqui muda a Escala (EF-12). O que não dá para saber sai como "não sei", e dali não nasce proposta.
 */
@Injectable()
export class DaCasaService {
  private readonly ritmos = new Map<string, { ate: number; ritmo: Ritmo | null }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mapa: MapaDaEntregaService,
  ) {}

  async equipe(tenantId: string, loja: Loja, agora: Date): Promise<Equipe> {
    const t = agora.toISOString();
    const minuto = noMinuto(agora);
    const ponto = await pontoDaLoja(this.db, tenantId, loja.id);
    const lidos = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome,
               e.de, e.ate, e.presenca,
               g.lat::float8 as lat, g.lng::float8 as lng, g.atualizado_em as "vistoNoMapa",
               (select max(m.marcado_em) from ponto_marcacao m
                 where m.tenant_id = c.tenant_id and m.colaborador_id = c.id and m.tipo = 'entrada'
                   and m.marcado_em between ${t}::timestamptz - interval '14 hours' and ${t}::timestamptz) as entrou,
               r.rua, r.ultima
          from colaborador c
          join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id and f.nome ilike '%entregador%'
          left join entregador_posicao g on g.colaborador_id = c.id and g.tenant_id = c.tenant_id and g.atualizado_em > ${t}::timestamptz - interval '14 hours'
          -- O turno da Escala desta loja que cobre agora.
          left join lateral (
            select j.de, j.ate, a.presenca
              from escala_alocacao a
              join turno tu on tu.id = a.turno_id
              cross join lateral (select coalesce(a.hora_inicio_override, tu.hora_inicio) as ini, coalesce(a.hora_fim_override, tu.hora_fim) as fim) h
              cross join lateral (
                select (a.data + h.ini) at time zone ${fusoValido(loja.fuso)} as de,
                       (a.data + h.fim + case when h.fim <= h.ini then interval '1 day' else interval '0' end) at time zone ${fusoValido(loja.fuso)} as ate
              ) j
             where a.tenant_id = c.tenant_id and a.unidade_id = ${loja.id}::uuid and a.colaborador_id = c.id and a.status = 'ativa' and a.deleted_at is null
               and a.data between (${t}::timestamptz at time zone ${fusoValido(loja.fuso)})::date - 1 and (${t}::timestamptz at time zone ${fusoValido(loja.fuso)})::date
               and j.de <= ${t}::timestamptz and j.ate > ${t}::timestamptz
             order by j.de desc, a.id limit 1
          ) e on true
          -- O que saiu com ele nas últimas 12 horas, nesta loja.
          left join lateral (
            select json_agg(json_build_object('id', p.id, 'saiu', p.despachado_em, 'ordem', p.ordem_parada) order by p.despachado_em, p.ordem_parada, p.id)
                     filter (where p.status = 'despachado') as rua,
                   max(greatest(p.despachado_em, case when p.entregue_em is distinct from p.concluido_em then p.entregue_em end)) as ultima
              from pedido_externo p
             where p.tenant_id = c.tenant_id and p.entregador_id = c.id and p.deleted_at is null
               and (p.unidade_id = ${loja.id}::uuid or (p.unidade_id is null and ${loja.sozinha}))
               and p.despachado_em between ${t}::timestamptz - interval '12 hours' and ${t}::timestamptz
          ) r on true
         where c.tenant_id = ${tenantId}::uuid and c.status = 'ativo' and c.deleted_at is null
           and (e.de is not null or r.ultima is not null or c.unidade_id = ${loja.id}::uuid or (c.unidade_id is null and ${loja.sozinha}))
         order by c.nome, c.id`),
    );

    type Vivo = { id: string; nome: string; conta: 'sim' | 'faltou' | 'nao_sei'; saiu: number | null; rua: string[]; onde: Ponto | null };
    const vivos: Vivo[] = [];
    for (const l of lidos) {
      const noMapa = dataDe(l.vistoNoMapa);
      const rua = aUltimaVolta(l.rua ?? []);
      const saiu = rua.length ? noMinuto(rua[0].saiu) : null;
      const emRota = saiu != null && minuto - saiu <= VOLTA_QUE_JA_ACABOU_MIN;
      const vistos = [noMapa, dataDe(l.entrou), dataDe(l.ultima)].filter((x): x is Date => !!x).map(noMinuto);
      const conta = contaHoje(minuto, {
        faltou: l.presenca === 'falta_justificada' || l.presenca === 'falta_injustificada',
        turno: l.de ? { de: noMinuto(dataDe(l.de)!), ate: noMinuto(dataDe(l.ate)!) } : null,
        presente: l.presenca === 'presente',
        emRota,
        visto: vistos.length ? Math.max(...vistos) : null,
      });
      if (conta === 'nao') continue;
      const daqui = noMapa && minuto - noMinuto(noMapa) <= POSICAO_VALE_MIN && Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng));
      vivos.push({
        id: l.id, nome: String(l.nome ?? ''), conta, saiu: emRota ? saiu : null, rua: emRota ? rua.map((x) => x.id) : [],
        onde: daqui ? { lat: Number(l.lat), lng: Number(l.lng) } : null,
      });
    }

    const ritmo = ponto ? await this.ritmo(tenantId, loja, ponto, agora) : null;
    const portas = await this.mapa.pontos(tenantId, vivos.flatMap((v) => v.rua));
    const todos = [...(ponto ? [ponto] : []), ...portas.values(), ...vivos.map((v) => v.onde).filter((x): x is Ponto => !!x)];
    const km = await this.mapa.distancias(todos);
    const pessoas = vivos.map((v): Pessoa => {
      const base = { id: v.id, nome: v.nome, lojaId: loja.id };
      if (v.conta === 'faltou') return { ...base, volta: null, faltou: true, situacao: 'faltou', como: null };
      if (v.conta === 'nao_sei') return { ...base, volta: null, faltou: false, situacao: 'nao_sei', como: null };
      const naRua = v.rua.length > 0;
      const caminho = (de: Ponto | null): number[] | null => {
        if (!de || !ponto) return null;
        const paradas = v.rua.map((id) => portas.get(id));
        if (paradas.some((p) => !p)) return null;
        const passos = [de, ...(paradas as Ponto[]), ponto];
        const pedacos = passos.slice(1).map((p, i) => km(passos[i], p));
        return pedacos.some((p) => p == null) ? null : (pedacos as number[]);
      };
      const daqui = v.onde ? caminho(v.onde) : null;
      // Sem pedido com ele: está na loja, a não ser que a posição do app diga que ainda vem voltando.
      if (!naRua && (!daqui || daqui[0] <= NA_LOJA_KM)) return { ...base, volta: minuto, faltou: false, situacao: 'na_loja', como: null };
      const w = volta(minuto, { saiu: v.saiu, daLoja: caminho(ponto), daqui, portas: v.rua.length }, ritmo);
      return { ...base, volta: w?.em ?? null, faltou: false, situacao: w ? 'volta' : 'nao_sei', como: w?.como ?? null };
    });
    return { pessoas, ritmo, loja: ponto };
  }

  /** O ritmo das entregas desta loja, medido pelas que têm a hora de verdade da porta. Guardado por algumas horas: ele muda devagar. */
  private async ritmo(tenantId: string, loja: Loja, ponto: Ponto, agora: Date): Promise<Ritmo | null> {
    const guardado = this.ritmos.get(loja.id);
    if (guardado && guardado.ate > agora.getTime()) return guardado.ritmo;
    const lidas = linhas(
      await this.db.execute(sql`
        select x.* from (
          select p.id::text as id, p.canal, p.tipo, p.status, p.criado_em, least(p.pronto_em, p.despachado_em) as fim, p.despachado_em, p.entregue_em, p.concluido_em,
                 p.raw->'delivery'->>'deliveredBy' as por, p.raw->>'delivery_type' as tipo99, p.raw->>'fulfillment_mode' as modo99,
                 count(*) over (partition by p.entregador_id order by p.despachado_em
                                range between ${`${MESMA_VOLTA_MIN} minutes`}::interval preceding and ${`${MESMA_VOLTA_MIN} minutes`}::interval following) as juntos
            from pedido_externo p
           where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.tipo = 'entrega' and p.entregador_id is not null
             and (p.unidade_id = ${loja.id}::uuid or (p.unidade_id is null and ${loja.sozinha}))
             and p.despachado_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_RITMO}::int)
        ) x
         where x.juntos = 1 and (x.entregue_em is not null or x.concluido_em is not null)
         order by x.despachado_em desc limit ${ENTREGAS_DO_RITMO}`),
    );
    const medidas: { id: string; min: number }[] = [];
    for (const l of lidas) {
      const real = entregaReal({
        canal: String(l.canal ?? ''), tipo: String(l.tipo), modo: modoDoPedido({ tipo: l.tipo, canal: l.canal, entregaPor: l.por, tipo99: l.tipo99, modo99: l.modo99 }),
        status: String(l.status), criadoEm: dataDe(l.criado_em)!, fimCozinha: dataDe(l.fim), entregueEm: dataDe(l.entregue_em), concluidoEm: dataDe(l.concluido_em), agendado: false,
      });
      if (real) medidas.push({ id: l.id, min: (real.em.getTime() - dataDe(l.despachado_em)!.getTime()) / 60_000 });
    }
    const pontos = await this.mapa.pontos(tenantId, medidas.map((m) => m.id), 0);
    const comPonto = medidas.filter((m) => pontos.has(m.id));
    const km = await this.mapa.daLoja(ponto, comPonto.map((m) => pontos.get(m.id)!));
    const ritmo = ritmoMedido(comPonto.flatMap((m, i) => (km[i] == null ? [] : [{ km: km[i]!, min: m.min }])));
    if (this.ritmos.size > 2000) this.ritmos.clear();
    this.ritmos.set(loja.id, { ate: agora.getTime() + RITMO_VALE_MS, ritmo });
    return ritmo;
  }
}

/**
 * Os pedidos da última volta dele. Na loja que só marca a entrega no acerto, o que saiu às 19h ainda está "em rota" às 23h: sem isto, a noite
 * inteira viraria uma volta só.
 */
function aUltimaVolta(rua: { id: string; saiu: string; ordem: number | null }[]): { id: string; saiu: Date }[] {
  const todos = rua.map((r) => ({ id: String(r.id), saiu: new Date(r.saiu), ordem: r.ordem })).sort((a, b) => a.saiu.getTime() - b.saiu.getTime());
  let i = todos.length - 1;
  while (i > 0 && todos[i].saiu.getTime() - todos[i - 1].saiu.getTime() <= MESMA_VOLTA_MIN * 60_000) i--;
  const saiu = todos[Math.max(i, 0)]?.saiu;
  return todos.slice(Math.max(i, 0)).sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999) || a.saiu.getTime() - b.saiu.getTime()).map((t) => ({ id: t.id, saiu }));
}
