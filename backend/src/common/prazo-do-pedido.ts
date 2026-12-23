/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql, type SQL } from 'drizzle-orm';
import { camposDaPromessaSql, pedidoAgendadoSql, promessaDoCanal, type FonteDaPromessa } from './promessa-do-canal';

// O PRAZO DO PEDIDO PARA O ATENDENTE (Q3 do `docs/plano-atendente-qualidade.md`, C3 do `docs/atendimento-situacoes.md` —
// 30/11/2026). "Cadê meu pedido?" com o pedido ainda na loja: o atendente só tinha a previsão pelo GPS do entregador que já
// saiu; antes disso, nada — e atraso era "pergunta antes se quer a equipe". Agora ele sabe até quando o pedido foi prometido,
// quantos minutos passou e quando chamar a equipe sem perguntar.
//
// No CARDÁPIO PRÓPRIO a conta é a MESMA do aviso automático de atraso (mig 347, `delivery/aviso-de-atraso.processor.ts`): o
// prometido é o tempo de entrega ou de retirada da loja (`cardapio_config.tempo_entrega_min` / `tempo_retirada_min`, a config
// da loja → a da empresa, nunca a de outra filial — V59, ERR-808), contado da ENTRADA do pedido; a tolerância é a que a loja
// ajusta para o aviso (`robo_config.aviso_atraso_tolerancia_min`, padrão 10).
//
// No iFOOD, na 99 e no ANOTA AÍ (F2 do `docs/plano-tempo-estimado.md`, 06/12/2026): a hora que o PRÓPRIO app prometeu ao
// cliente e mandou no pedido — a regra única de `promessa-do-canal.ts`, a mesma que a rotina do tempo estimado grava em
// `pedido_prazo` (V74). O aviso automático de atraso é só do cardápio próprio (no app, quem avisa é o app).
//
// O agendado nunca tem prazo (tem o horário dele — `pedidoAgendadoSql`, a mesma regra da rotina).
//
// A COZINHA CHEIA (o motivo provável do atraso, F2): a rotina do tempo estimado (mig 560) fotografa cada loja a cada 5 min; a
// foto marca a alta demanda quando a carga passa do ponto de virada APRENDIDO da loja (nível 3 — a loja que ainda aprende nunca
// marca). O motivo vem daqui, do servidor, e nunca da IA.

/** O padrão da mig 347 quando a empresa não tem `robo_config`. */
export const TOLERANCIA_PADRAO_MIN = 10;

/**
 * O pedido que o aviso automático de atraso ainda alcança: o que está NA LOJA — a entrega em produção ou pronta, a retirada em
 * produção (pronta, o cliente já foi avisado). Saiu com o entregador, o cliente já tem o "saiu" com a previsão e o rastreio; e na
 * loja que só marca a entrega no acerto, o "a caminho" dura até de madrugada — 29 dos 30 "Pedido atrasando" da noite de
 * 22/12/2026 saíram depois do "saiu", em mediana 32 min depois, com o cliente provavelmente já servido (ERR-1900). A MESMA
 * condição na rotina (`delivery/aviso-de-atraso.processor.ts`) e no "eu aviso por aqui" do atendente (V74). `p` = o apelido de
 * `pedido_externo` na consulta.
 */
export function sqlAtrasoAindaNaLoja(p: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(p)) throw new Error('apelido inválido');
  const a = sql.raw(p);
  return sql`((${a}.tipo = 'entrega' and ${a}.status in ('confirmado', 'pronto')) or (${a}.tipo = 'retirada' and ${a}.status = 'confirmado'))`;
}

/** A foto da loja vale como "agora" por até 12 min (a rotina fotografa a cada 5; uma volta perdida ainda vale). */
export const FOTO_RECENTE_MIN = 12;

export type PrazoDoPedido = {
  /** O tempo prometido (minutos), contado da entrada do pedido. */
  prometidoMin: number;
  /** Até quando o pedido foi prometido: a entrada + o tempo da loja (cardápio) ou a hora que o app mandou (iFood, 99, Anota Aí). */
  prometidoAte: Date;
  /** De quem é a promessa: da loja (o tempo do cardápio próprio) ou do app onde o cliente pediu. */
  fonte: 'loja' | FonteDaPromessa;
  /** Quantos minutos além do prometido antes de tratar como atraso de verdade (o mesmo do aviso automático). */
  toleranciaMin: number;
  /** O aviso automático de atraso (mig 347) já saiu para este pedido. */
  lojaAvisouOAtraso: boolean;
  /**
   * O aviso automático de atraso VAI sair para este pedido se ele passar do prometido + a tolerância (a 4ª rodada da avaliação,
   * 02/12/2026 — C2: o atendente prometeu "se atrasar eu aviso por aqui" e depois desdisse). A MESMA condição do
   * `delivery/aviso-de-atraso.processor.ts` (V74): pedido do cardápio próprio, a loja ligou o aviso (`robo_config.aviso_atraso`),
   * está na API oficial (`provedor = 'cloud'`), o pedido tem o telefone do cliente e ainda está na loja (`sqlAtrasoAindaNaLoja`;
   * saiu com o entregador, o aviso não sai mais — ERR-1900).
   */
  avisaSozinhoSeAtrasar: boolean;
  /**
   * A cozinha está com muitos pedidos — a última foto da loja (até 12 min) na alta demanda — ou estava quando o pedido entrou
   * (`pedido_prazo.regime`). Sem a leitura (servidor da loja, sem a mig 560, falha): false — sem motivo, o atendente não inventa.
   */
  cozinhaCheia: boolean;
  /**
   * Está chovendo AGORA na loja do pedido, confirmado com a fonte e a hora (o botão "Está chovendo" ou a estação — F2b, mig
   * 561). Sem marca é "não sei" — false aqui, e o atendente não fala de chuva (nem que chove, nem que não chove).
   */
  chovendo: boolean;
};

/**
 * O instante das leituras do atendente: o que quem chama passou (teste, rotina) ou a hora do BANCO (`now()`, o início da
 * transação da leitura). Nunca a do Node: vem cortada em milissegundos e, na produção, de outra máquina — a marca que o banco
 * gravou agora (chuva, foto) ficava "no futuro" ou "ainda aberta" (ERR-1505). `now()` e não `clock_timestamp()`: a volátil
 * sai da condição do índice.
 */
const instanteDaLeitura = (agora?: Date) => sql`coalesce(${agora ? agora.toISOString() : null}::timestamptz, now())`;

function data(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * O prazo de cada pedido da lista — UMA consulta para a lista toda (e uma para a cozinha cheia). `robo_config` e
 * `pedido_aviso_atraso` são só da nuvem (migs 342 e 347): no servidor da loja a consulta falha e o mapa volta vazio — sem
 * prazo, o atendente não inventa. Nunca rejeita (quem chama monta a lista de pedidos do cliente; o prazo é um a mais).
 */
export async function prazoParaOAcompanhar(
  db: any,
  tenantId: string,
  pedidos: readonly { id?: unknown }[],
  agora?: Date,
): Promise<Map<string, PrazoDoPedido>> {
  const saida = new Map<string, PrazoDoPedido>();
  const ids = [...new Set(pedidos.map((p) => String(p.id ?? '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!ids.length || !tenantId) return saida;
  try {
    const r: any = await db.execute(sql`
      select p.id::text as id, p.canal, p.tipo, p.criado_em, ${pedidoAgendadoSql('p')} as agendado, ${camposDaPromessaSql('p')},
             cfg.prometido,
             coalesce(rc.aviso_atraso_tolerancia_min, ${TOLERANCIA_PADRAO_MIN}) as tolerancia,
             exists (select 1 from pedido_aviso_atraso a where a.pedido_id = p.id) as avisado,
             (p.canal = 'cardapio' and coalesce(rc.aviso_atraso, false) and coalesce(cfg.provedor = 'cloud', false)
              and p.cliente_telefone is not null and ${sqlAtrasoAindaNaLoja('p')}) as avisa_sozinho
        from pedido_externo p
        left join lateral (
          select c.provedor,
                 case when p.tipo = 'retirada' then c.tempo_retirada_min else c.tempo_entrega_min end as prometido
            from cardapio_config c
           where p.canal = 'cardapio'
             and c.tenant_id = p.tenant_id
             and (c.unidade_id is not distinct from p.unidade_id or c.unidade_id is null)
           order by (c.unidade_id is not distinct from p.unidade_id) desc, (c.unidade_id is null) desc
           limit 1
        ) cfg on true
        left join robo_config rc on rc.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid
         and p.id = any(string_to_array(${ids.join(',')}, ',')::uuid[])
         and p.canal in ('cardapio', 'ifood', '99food', 'anotaai')`);
    for (const x of r?.rows ?? r ?? []) {
      const entrou = data(x.criado_em);
      if (!entrou || x.agendado === true) continue; // o agendado tem o horário dele
      let prometidoMin: number;
      let prometidoAte: Date;
      let fonte: PrazoDoPedido['fonte'];
      if (String(x.canal) === 'cardapio') {
        const min = Number(x.prometido);
        if (!Number.isFinite(min) || min <= 0) continue; // a loja não informou o tempo: sem prazo
        prometidoMin = min;
        prometidoAte = new Date(entrou.getTime() + min * 60_000);
        fonte = 'loja';
      } else {
        // O app não mandou a hora, mandou sem fuso ou fora de 5 a 240 min: sem prazo (o atendente não inventa).
        const doApp = promessaDoCanal({ canal: x.canal, tipo: x.tipo, criadoEm: entrou, agendado: false }, x);
        if (!doApp) continue;
        prometidoMin = doApp.minutos;
        prometidoAte = doApp.ate;
        fonte = doApp.fonte;
      }
      const tolerancia = Number(x.tolerancia);
      saida.set(String(x.id), {
        prometidoMin,
        prometidoAte,
        fonte,
        toleranciaMin: Number.isFinite(tolerancia) && tolerancia >= 0 ? tolerancia : TOLERANCIA_PADRAO_MIN,
        lojaAvisouOAtraso: x.avisado === true,
        avisaSozinhoSeAtrasar: x.avisa_sozinho === true,
        cozinhaCheia: false,
        chovendo: false,
      });
    }
  } catch {
    /* servidor da loja (sem as tabelas só da nuvem) ou falha na leitura: sem prazo — o atendente diz só o que veio */
  }
  if (saida.size) {
    const [cheios, chuva] = await Promise.all([
      cozinhaCheiaDosPedidos(db, tenantId, [...saida.keys()], agora),
      chovendoNosPedidos(db, tenantId, [...saida.keys()], agora),
    ]);
    for (const id of cheios) {
      const pz = saida.get(id);
      if (pz) pz.cozinhaCheia = true;
    }
    for (const id of chuva) {
      const pz = saida.get(id);
      if (pz) pz.chovendo = true;
    }
  }
  return saida;
}

/**
 * Os pedidos (da lista) da loja onde está chovendo AGORA: a marca de chuva valendo (`tempo_chuva`, mig 561 — o botão vale 2 h;
 * "Parou de chover" fecha antes; a regra de `chuvaVale` em `tempo-estimado-ajustes.ts`, aqui em SQL — V74). O pedido sem loja:
 * qualquer loja da empresa (V4). Só da nuvem: no servidor da loja, ou antes da migration, a leitura falha e volta vazio — sem
 * chuva confirmada, o atendente não fala de chuva. Nunca rejeita.
 */
export async function chovendoNosPedidos(db: any, tenantId: string, pedidoIds: readonly string[], agora?: Date): Promise<Set<string>> {
  const chovendo = new Set<string>();
  const ids = [...new Set(pedidoIds.map((x) => String(x ?? '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!ids.length || !tenantId) return chovendo;
  const t = instanteDaLeitura(agora);
  try {
    const r: any = await db.execute(sql`
      select p.id::text as id
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid
         and p.id = any(string_to_array(${ids.join(',')}, ',')::uuid[])
         and exists (
           select 1
             from tempo_chuva c
            where c.tenant_id = p.tenant_id
              and (c.unidade_id = p.unidade_id or p.unidade_id is null)
              and c.inicio <= ${t} and c.ate > ${t}
              and (c.fim is null or c.fim > ${t}))`);
    for (const x of r?.rows ?? r ?? []) chovendo.add(String(x.id));
  } catch {
    /* sem a mig 561 (servidor da loja, antes de aplicar) ou falha: sem chuva confirmada — o atendente não fala de chuva */
  }
  return chovendo;
}

/**
 * Os pedidos (da lista) com a cozinha cheia: a última foto da loja do pedido (o pedido sem loja: qualquer loja da empresa —
 * V4), de até `FOTO_RECENTE_MIN` antes de `agora`, na alta demanda; ou o regime gravado na ENTRADA do pedido
 * (`pedido_prazo`). As tabelas são só da nuvem (mig 560): no servidor da loja, ou antes da migration, a leitura falha e volta
 * vazio — o prazo segue sem o motivo. Nunca rejeita.
 */
export async function cozinhaCheiaDosPedidos(db: any, tenantId: string, pedidoIds: readonly string[], agora?: Date): Promise<Set<string>> {
  const cheios = new Set<string>();
  const ids = [...new Set(pedidoIds.map((x) => String(x ?? '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!ids.length || !tenantId) return cheios;
  const t = instanteDaLeitura(agora);
  try {
    const r: any = await db.execute(sql`
      select p.id::text as id
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid
         and p.id = any(string_to_array(${ids.join(',')}, ',')::uuid[])
         and (exists (select 1 from pedido_prazo pp where pp.pedido_id = p.id and pp.tenant_id = p.tenant_id and pp.regime = 'alta')
              or exists (
                select 1
                  from unidade u
                  cross join lateral (
                    select fo.regime
                      from tempo_loja_foto fo
                     where fo.unidade_id = u.id
                       and fo.instante > ${t} - make_interval(mins => ${FOTO_RECENTE_MIN}::int)
                       and fo.instante <= ${t}
                     order by fo.instante desc
                     limit 1
                  ) ultima
                 where u.tenant_id = p.tenant_id
                   and (u.id = p.unidade_id or p.unidade_id is null)
                   and ultima.regime = 'alta'))`);
    for (const x of r?.rows ?? r ?? []) cheios.add(String(x.id));
  } catch {
    /* sem a rotina do tempo estimado (servidor da loja, antes da mig 560) ou falha: sem motivo — o atendente não inventa */
  }
  return cheios;
}

/**
 * O "AVISAR NO INÍCIO" (F2b do `docs/plano-tempo-estimado.md`, mig 561): antes do pedido, o atendente avisa que a estimativa é
 * ajustada pela quantidade de pedidos na cozinha — só quando a loja LIGOU o aviso (`tempo_loja_ajuste.aviso_no_inicio`, nasce
 * desligado; liga só com a curva da loja pronta) E a última foto da loja (até `FOTO_RECENTE_MIN`) está na alta demanda. A loja
 * do cardápio sem loja: qualquer loja da empresa com as duas coisas (V4). Só da nuvem: no servidor da loja, ou antes da
 * migration, a leitura falha e volta false — sem aviso. Nunca rejeita.
 */
export async function avisoNoInicioDaLoja(db: any, tenantId: string, unidadeId: string | null, agora?: Date): Promise<boolean> {
  if (!tenantId) return false;
  // Id de loja que não é uuid: sem aviso (nunca "qualquer loja" por engano).
  if (unidadeId != null && unidadeId !== '' && !/^[0-9a-f-]{36}$/i.test(unidadeId)) return false;
  const loja = unidadeId ? unidadeId : null;
  const t = instanteDaLeitura(agora);
  try {
    const r: any = await db.execute(sql`
      select exists (
        select 1
          from tempo_loja_ajuste aj
          join unidade u on u.id = aj.unidade_id and u.tenant_id = aj.tenant_id
          cross join lateral (
            select fo.regime
              from tempo_loja_foto fo
             where fo.unidade_id = u.id
               and fo.instante > ${t} - make_interval(mins => ${FOTO_RECENTE_MIN}::int)
               and fo.instante <= ${t}
             order by fo.instante desc
             limit 1
          ) ultima
         where aj.tenant_id = ${tenantId}::uuid
           and (${loja}::uuid is null or aj.unidade_id = ${loja}::uuid)
           and aj.aviso_no_inicio
           and ultima.regime = 'alta') as avisa`);
    const linha = (r?.rows ?? r ?? [])[0];
    return linha?.avisa === true;
  } catch {
    /* sem a mig 561 (servidor da loja, antes de aplicar) ou falha: sem aviso — o atendente diz o tempo de sempre */
    return false;
  }
}
