/* eslint-disable @typescript-eslint/no-explicit-any */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { MOTIVO_DO_DIA_FECHADO, recusadoNoDiaFechado } from '../../common/dia-fechado';
import { horaDoPedidoNoCanal, horarioMarcado } from '../../common/hora-do-canal';
import { agoraEmSaoPaulo, somarDias } from '../../common/horario-da-data';
import { lerReaberturas } from '../../common/reabertura-do-canal';
import { DIAS_A_FRENTE, deLinha } from '../cardapio/dias-especiais';
import { chaveDoCancelamentoNaoFeitoNa99 } from '../integracoes/food99/food99-cancelamento';
import { chaveDoCancelamentoNaoFeito } from '../integracoes/ifood/ifood-cancelamento';
import type { Situacao } from './mister-avisos.regras';
import {
  alvosDosPedidos,
  avisosDoCanalPausado,
  empresasNoDiaFechado,
  type AlvoDosPedidos,
  type DiaEspecialDoAviso,
  type PausaDoAviso,
  type PedidoDoAviso,
  type SemanaDoAviso,
} from './mister-canal-pausado.regras';

// AS LEITURAS DO CANAL PAUSADO QUE CONTINUA RECEBENDO PEDIDOS (ERR-1939; as regras e os textos estão em
// `mister-canal-pausado.regras.ts`). Roda na volta dos avisos, a cada minuto e só na nuvem. Primeiro duas leituras pequenas (as
// pausas do iFood e da 99 e os dias especiais); sem pausa valendo nem dia fechado, para nelas. Os pedidos, só das empresas e das
// lojas achadas e só das últimas 36 horas, com os campos de hora do pedido bruto; quem já reabriu o canal, só das empresas em dia
// fechado agora. Nada aqui usa o relógio do banco: o `agora` vem de quem chama.

const logger = new Logger('MisterCanalPausado');
const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';
const uuids = (l: string[]) => sql`${sql.param(l)}::uuid[]`;
/** O instante em ISO, no próprio SQL: pelo `db.execute` a data chega como texto, no formato da sessão. */
const iso = (col: SQL) => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const instante = (v: unknown): Date | null => (v ? new Date(String(v)) : null);

type SoEmpresas = (col: string) => SQL;

/** Até quando se olha para trás: o pedido, a pausa que acabou e o agendado feito antes do dia fechado. */
export const HORAS_DOS_PEDIDOS = 36;

/** As pausas do iFood e da 99: as que valem, e as que acabaram ou foram reabertas há pouco (dizem o que já teve aviso). */
async function lerPausas(db: DrizzleDB, so: SoEmpresas, corte: Date): Promise<PausaDoAviso[]> {
  return linhas(
    await db.execute(sql`
      select p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.canal,
             ${iso(sql`p.ate`)} as ate, ${iso(sql`p.pausado_em`)} as "pausadoEm",
             p.externo_situacao as "externoSituacao", p.externo_erro as "externoErro", ${iso(sql`p.updated_at`)} as "atualizadoEm",
             coalesce(u.nome, emp.nome) as loja
        from pausa_canal p
        join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
        left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id and u.deleted_at is null
       where p.canal in ('ifood', 'food99') and (p.unidade_id is null or u.id is not null)
         and coalesce(p.ate, p.pausado_em) > ${corte.toISOString()}::timestamptz ${so('p.tenant_id')}`),
  ).map((l) => ({
    ...l,
    unidadeId: l.unidadeId ?? null,
    loja: String(l.loja ?? ''),
    ate: instante(l.ate),
    pausadoEm: instante(l.pausadoEm),
    atualizadoEm: instante(l.atualizadoEm),
  }));
}

/**
 * Os dias especiais de ontem (a madrugada que ainda é dele) até onde o cardápio aceita agendar, das empresas com algum dia fechado
 * que pausa os aplicativos. Vêm todos os da empresa, na ordem de `lerDiasEspeciais`: o "Outro horário" criado por cima do fechado
 * também decide.
 */
async function lerDias(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<DiaEspecialDoAviso[]> {
  const { dia } = agoraEmSaoPaulo(agora);
  return linhas(
    await db.execute(sql`
      with dia as (
        select h.* from horario_especial h
          join empresa emp on emp.id = h.tenant_id and emp.deleted_at is null
         where h.deleted_at is null and h.data <= ${somarDias(dia, DIAS_A_FRENTE)}::date
           and coalesce(h.data_fim, h.data) >= ${somarDias(dia, -1)}::date ${so('h.tenant_id')}
      )
      select d.id::text as id, d.tenant_id::text as "tenantId", d.unidade_id::text as "unidadeId", to_char(d.data, 'YYYY-MM-DD') as data,
             to_char(d.data_fim, 'YYYY-MM-DD') as data_fim, d.nome, d.funcionamento, d.abre, d.fecha, d.conjunto, d.aviso_antes,
             d.pausar_canais, ${iso(sql`d.updated_at`)} as "marcadoEm"
        from dia d
       where d.tenant_id in (select f.tenant_id from dia f where f.funcionamento = 'fechada' and f.pausar_canais and f.conjunto <> 'retirada')
       order by d.tenant_id, d.data, d.updated_at desc, d.id desc`),
  ).map((l) => ({ ...deLinha(l), tenantId: l.tenantId, unidadeId: l.unidadeId ?? null, marcadoEm: instante(l.marcadoEm) }));
}

/** O horário da semana das empresas com dia fechado, na ordem em que o cardápio escolhe a linha. */
async function lerSemanas(db: DrizzleDB, empresas: string[]): Promise<SemanaDoAviso[]> {
  if (!empresas.length) return [];
  return linhas(
    await db.execute(sql`
      select c.tenant_id::text as "tenantId", c.unidade_id::text as "unidadeId", c.horarios, c.horarios_retirada as "horariosRetirada",
             c.horario_unico as "horarioUnico"
        from cardapio_config c
       where c.tenant_id = any(${uuids(empresas)})
       order by c.id`),
  ).map((l) => ({ ...l, unidadeId: l.unidadeId ?? null }));
}

/** O cancelado com o motivo do dia fechado: só dele se pergunta o que o aplicativo respondeu (`recusadoNoDiaFechado` diz se foi o Regem). */
const RECUSADO = sql`pe.status = 'cancelado' and pe.motivo_cancelamento = ${MOTIVO_DO_DIA_FECHADO}`;
/** O começo da chave do caso "o aplicativo não aceitou o cancelamento" deste pedido; na Anota AI, nulo: ela não tem esse caso. */
const CASO_DO_CANCELAMENTO = sql`replace(
  case pe.canal when 'ifood' then ${chaveDoCancelamentoNaoFeito('{pedido}')}::text when '99food' then ${chaveDoCancelamentoNaoFeitoNa99('{pedido}')}::text end,
  '{pedido}', pe.external_id)`;

/**
 * Os pedidos dos aplicativos das empresas dos alvos, do mais antigo ao mais novo. A empresa e a data vão juntas no índice
 * (`idx_pedido_externo_periodo`, mig 559); do pedido bruto vêm só os campos de hora, com os nomes dele, para a leitura ser a de
 * sempre (`horaDoPedidoNoCanal`, `horarioMarcado`). O pedido sem loja é da única loja da empresa; com várias, não dá para saber de
 * qual. Do recusado vem também se o cancelamento ainda está pendente na integração, ou se já virou caso na central.
 */
export function consultaDosPedidos(alvos: AlvoDosPedidos[], corte: Date): SQL {
  return sql`
    select pe.tenant_id::text as "tenantId", coalesce(u.id, pe.unidade_id)::text as "unidadeId", coalesce(u.nome, emp.nome) as loja,
           pe.canal, pe.numero, pe.display_id as "displayId", pe.status, pe.tipo, pe.pago, ${iso(sql`pe.agendamento`)} as agendamento,
           pe.comanda_id::text as "comandaId", pe.motivo_cancelamento as "motivoCancelamento", ${iso(sql`pe.cancelado_em`)} as "canceladoEm",
           ${iso(sql`pe.criado_em`)} as "criadoEm",
           (${RECUSADO} and exists (select 1 from integracao i
              where i.tenant_id = pe.tenant_id and i.canal = pe.canal and i.config #> array['pendingCancels', pe.external_id] is not null)) as "cancelamentoPendente",
           (${RECUSADO} and exists (select 1 from atendimento_chamado c
              where c.tenant_id = pe.tenant_id and c.canal = pe.canal and c.status <> 'resolvido' and starts_with(c.externo_id, ${CASO_DO_CANCELAMENTO}))) as "cancelamentoNaoAceito",
           jsonb_strip_nulls(jsonb_build_object(
             'createdAt', pe.raw -> 'createdAt', 'orderTiming', pe.raw -> 'orderTiming', 'timing', pe.raw -> 'timing',
             'schedule', pe.raw -> 'schedule', 'scheduling', pe.raw -> 'scheduling', 'scheduled', pe.raw -> 'scheduled',
             'delivery', jsonb_build_object('deliveryDateTime', pe.raw #> '{delivery,deliveryDateTime}'),
             'create_time', pe.raw -> 'create_time', 'order_info', jsonb_build_object('create_time', pe.raw #> '{order_info,create_time}'),
             'schedule_order', pe.raw -> 'schedule_order', 'check', pe.raw -> 'check',
             'info', case when jsonb_typeof(pe.raw -> 'info') = 'object' then jsonb_build_object(
               'createdAt', pe.raw #> '{info,createdAt}', 'schedule_order', pe.raw #> '{info,schedule_order}', 'check', pe.raw #> '{info,check}') end
           )) as hora
      from pedido_externo pe
      join jsonb_to_recordset(${JSON.stringify(alvos)}::jsonb) as a("tenantId" uuid, desde timestamptz, agendados boolean, lojas uuid[])
        on a."tenantId" = pe.tenant_id
       and (pe.criado_em >= a.desde or (a.agendados and pe.agendamento is not null))
       and (a.lojas is null or pe.unidade_id is null or pe.unidade_id = any(a.lojas))
      join empresa emp on emp.id = pe.tenant_id
      left join unidade u on u.tenant_id = pe.tenant_id
       and u.id = coalesce(pe.unidade_id, (select min(x.id::text)::uuid from unidade x
                                            where x.tenant_id = pe.tenant_id and x.deleted_at is null having count(*) = 1))
     where pe.tenant_id = any(${uuids(alvos.map((a) => a.tenantId))}) and pe.criado_em >= ${corte.toISOString()}::timestamptz
       and pe.canal in ('ifood', '99food', 'anotaai') and pe.deleted_at is null
     order by pe.criado_em, pe.id`;
}

function pedidoLido(l: any): PedidoDoAviso {
  const marcado = horarioMarcado(l.canal, l.hora, instante(l.agendamento));
  return {
    tenantId: l.tenantId,
    unidadeId: l.unidadeId ?? null,
    loja: String(l.loja ?? ''),
    canal: l.canal,
    numero: l.numero ?? null,
    displayId: l.displayId ?? null,
    status: String(l.status ?? ''),
    tipo: l.tipo ?? null,
    pago: l.pago === true,
    recusado: recusadoNoDiaFechado(l),
    cancelamentoPendente: l.cancelamentoPendente === true,
    cancelamentoNaoAceito: l.cancelamentoNaoAceito === true,
    nasceuEm: horaDoPedidoNoCanal(l.canal, l.hora),
    agendado: marcado.agendado,
    agendadoPara: marcado.para,
  };
}

async function ler(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  const corte = new Date(agora.getTime() - HORAS_DOS_PEDIDOS * 3_600_000);
  const pausas = await lerPausas(db, so, corte);
  const dias = await lerDias(db, so, agora);
  const alvos = alvosDosPedidos(pausas, dias, agora);
  if (!alvos.length) return [];
  const semanas = await lerSemanas(db, [...new Set(dias.map((d) => d.tenantId))]);
  const reaberturas = await lerReaberturas(db, empresasNoDiaFechado(dias, agora), agora);
  const pedidos = linhas(await db.execute(consultaDosPedidos(alvos, corte))).map(pedidoLido);
  return avisosDoCanalPausado({ pausas, dias, semanas, pedidos, reaberturas }, agora);
}

/** Os avisos deste arquivo que estão abertos, como estão: com a leitura fora do ar, nada muda (V37, V153). */
async function abertosComoEstao(db: DrizzleDB, so: SoEmpresas): Promise<Situacao[]> {
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe,
             coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
        from mister_aviso
       where situacao = 'aberto' and tipo = 'canal_desconectado' and (chave like 'pausa:%' or chave like 'fechada:%') ${so('tenant_id')}`),
  ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null }) as Situacao);
}

/**
 * As situações de agora: a pausa do iFood ou da 99 que não segura o canal, e o pedido de aplicativo que entrou num dia fechado.
 * NUNCA lança: a volta dos avisos lê tudo antes de gravar, e uma falha aqui calaria os outros. A leitura que falhou também não fecha
 * o que está aberto — devolve os avisos daqui como estavam.
 */
export async function situacoesDoCanalPausado(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  try {
    return await ler(db, so, agora);
  } catch (e: any) {
    if (semTabela(e)) return [];
    logger.warn(`canais pausados: não li nesta volta — ${e?.message ?? e}`);
    return abertosComoEstao(db, so).catch(() => []);
  }
}

/** A pausa mais longa é até o fim do dia; o aviso do agendado pode ser da antevéspera do dia fechado. */
export const DIAS_PARA_REABRIR = 4;

/**
 * UM aviso por pausa (e por canal, loja e dia): o problema que some por um minuto — a pausa estendida volta a ser enviada ao canal — e
 * volta é o MESMO aviso. Sem isto, a volta fecharia o primeiro e abriria outro, com outra mensagem no WhatsApp. Reabre, antes da
 * gravação da volta, o último aviso fechado de cada situação que não tem "resolvido"; o resto segue o caminho de sempre. O que a pessoa
 * respondeu com esta volta no meio continua fechado.
 */
export async function reabrirCalados(db: DrizzleDB, situacoes: Situacao[], agora: Date): Promise<void> {
  const caladas = situacoes.filter((s) => (s.dados as any)?.semResolvido === true).map((s) => ({ tenantId: s.tenantId, tipo: s.tipo, chave: s.chave }));
  if (!caladas.length) return;
  try {
    await db.execute(sql`
      update mister_aviso a set situacao = 'aberto', resolvido_em = null, dados = coalesce(a.dados, '{}'::jsonb) - 'fechou'
        from (select distinct on (m.tenant_id, m.tipo, m.chave) m.id, m.situacao
                from mister_aviso m
                join jsonb_to_recordset(${JSON.stringify(caladas)}::jsonb) as x("tenantId" uuid, tipo text, chave text)
                  on x."tenantId" = m.tenant_id and x.tipo = m.tipo and x.chave = m.chave
               where m.aberto_em > ${new Date(agora.getTime() - DIAS_PARA_REABRIR * 86_400_000).toISOString()}::timestamptz
               order by m.tenant_id, m.tipo, m.chave, (m.situacao = 'aberto') desc, m.aberto_em desc) ultimo
       where a.id = ultimo.id and ultimo.situacao = 'resolvido' and a.situacao = 'resolvido' and a.dados ->> 'respondidoEm' is null`);
  } catch (e: any) {
    // No pior caso sai uma mensagem a mais; a volta não para por isto.
    if (!semTabela(e)) logger.warn(`canais pausados: não reabri o aviso — ${e?.message ?? e}`);
  }
}
