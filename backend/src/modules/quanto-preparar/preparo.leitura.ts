import { sql, type SQL } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { vendasQueContam, type RecorteDasVendas } from '../../common/vendas-que-contam';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg, semTabela, sqlInstante, type Executor, type Loja } from '../compras-prontas/compras-prontas.comum';
import { sqlDasSaidas } from '../compras-prontas/consumo-do-insumo.leitura';
import { lerDiasFechados, lerJogos } from '../compras-prontas/eventos-da-loja.leitura';
import { lerInsumos } from '../compras-prontas/insumos-da-loja.leitura';
import { normalizarUnidade } from '../estoque/unidades';
import { sqlLugarDoPedido } from '../lucro-do-prato/lucro.leitura';
import { VIRADA_DO_DIA } from '../mister/mister-analises';
import { lerChuvaNaVespera, lerCidadeDaLoja } from '../mister/mister-clima-eventos.leitura';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import { familiaDe } from '../perfil-cliente/efeito-do-evento';
import { DIAS_DA_PROVA, SEMANAS, type DataDaLoja } from './dias-parecidos';
import type { OrdemMedida } from './quanto-fazer';
import type { VendaDoPrato } from './receita-do-preparo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONTA LÊ DO BANCO. O dia é o de TRABALHO da loja (o jantar que vira a meia-noite é da véspera), no relógio dela. Quais vendas
// contam é a régua dos relatórios (`vendas-que-contam.ts`); o que saiu do estoque é a das compras (`sqlDasSaidas`). Aqui só se lê: nada é
// gravado, e nenhuma conta é feita.

/** Até onde se olha para trás: a venda de cada item, para os 60 dias refeitos com 8 semanas atrás de cada um; os pedidos, para a data que
 *  só volta em um ano. */
export const DIAS_DO_ITEM = DIAS_DA_PROVA + 7 * SEMANAS + 7;
export const DIAS_DOS_PEDIDOS = 400;

type LojaLida = Pick<Loja, 'id' | 'sozinha' | 'fuso'>;
const fusoDe = (loja: LojaLida): string => fusoValido(loja.fuso);
/** O que é da loja; na empresa de uma loja só, também o que ficou sem loja. */
export const daLoja = (coluna: SQL, loja: Pick<Loja, 'id' | 'sozinha'>): SQL => (loja.sozinha ? sql`(${coluna} = ${loja.id}::uuid or ${coluna} is null)` : sql`${coluna} = ${loja.id}::uuid`);

export function diasEntre(de: string, ate: string): string[] {
  const dias: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);
  return dias;
}

// ─── Os itens que a loja prepara ─────────────────────────────────────────────

export type ItemLido = {
  id: string;
  nome: string;
  unidade: string;
  fichaId: string;
  ficha: string;
  /** Quanto a receita rende; nulo quando ela não rende na unidade do item, e a ordem não daria entrada nele. */
  passo: number | null;
  /** A unidade em que a ficha rende: é nela que a ordem se abre. */
  rendeEm: string;
  validadeDias: number | null;
};

/** O que a loja faz e guarda: o insumo do estoque ligado à ficha viva que o produz. O prato montado na hora não é um insumo, e fica fora. */
export async function lerItens(ex: Executor, tenantId: string, loja: LojaLida): Promise<ItemLido[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select i.id::text as id, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida as unidade, f.id::text as ficha_id, f.nome as ficha,
             f.rendimento::float8 as rendimento, f.rendimento_unidade, f.validade_dias
        from item_estoque i
        join ficha_tecnica f on f.id = i.ficha_id and f.tenant_id = i.tenant_id and f.deleted_at is null
       where i.tenant_id = ${tenantId}::uuid and i.deleted_at is null and (i.unidade_id is null or i.unidade_id = ${loja.id}::uuid)
       order by lower(coalesce(nullif(btrim(i.nome_comercial), ''), i.nome)) collate "C", i.id`),
  );
  return lidos.map((l) => {
    const rendeEm = String(l.rendimento_unidade ?? '').trim() || 'porção';
    const mesma = normalizarUnidade(rendeEm) !== null && normalizarUnidade(rendeEm) === normalizarUnidade(l.unidade);
    const rende = Number(l.rendimento);
    return {
      id: l.id, nome: String(l.nome ?? ''), unidade: String(l.unidade ?? ''), fichaId: l.ficha_id, ficha: String(l.ficha ?? ''), rendeEm,
      passo: mesma && rende > 0 ? rende : null,
      validadeDias: l.validade_dias === null || l.validade_dias === undefined ? null : Number(l.validade_dias),
    };
  });
}

// ─── O que saiu ──────────────────────────────────────────────────────────────

/** Do estoque, pela venda, por item e dia de trabalho. A venda cancelada, a perda e o que virou outra receita não contam. */
export async function lerSaidas(ex: Executor, tenantId: string, loja: LojaLida, itens: readonly string[], de: string, ate: string): Promise<Map<string, Map<string, number>>> {
  const porItem = new Map<string, Map<string, number>>();
  if (!itens.length) return porItem;
  const lidas = linhas(await ex.execute(sqlDasSaidas(tenantId, loja, diasEntre(de, ate), undefined, { itens, fuso: fusoDe(loja), virada: VIRADA_DO_DIA })));
  for (const l of lidas) {
    const saiu = Number(Number(l.venda).toPrecision(12));
    if (!(saiu > 0) || l.dia < de || l.dia > ate) continue;
    if (!porItem.has(l.item)) porItem.set(l.item, new Map());
    porItem.get(l.item)!.set(l.dia, saiu);
  }
  return porItem;
}

/** As vendas que contam, de `de` às 6h até o fim da noite de `ate`. */
export function recorte(tenantId: string, loja: LojaLida, de: string, ate: string): RecorteDasVendas {
  const as6 = (dia: string) => sql`((${dia}::date + make_interval(hours => ${VIRADA_DO_DIA}::int)) at time zone ${fusoDe(loja)}::text)`;
  return { tenantId, unidade: loja.sozinha ? null : loja.id, periodo: (c) => sql`${sql.raw(c)} >= ${as6(de)} and ${sql.raw(c)} < ${as6(somarDias(ate, 1))}` };
}
/** O dia de trabalho de um instante. */
export const sqlDiaDeTrabalho = (instante: SQL, loja: LojaLida): SQL =>
  sql`to_char((${instante} at time zone ${fusoDe(loja)}::text) - make_interval(hours => ${VIRADA_DO_DIA}::int), 'YYYY-MM-DD')`;

/** Quantos pedidos a loja teve em cada dia, em todos os canais. */
export async function lerPedidosPorDia(ex: Executor, tenantId: string, loja: LojaLida, de: string, ate: string): Promise<Map<string, number>> {
  const lidos = linhas(
    await ex.execute(sql`select ${sqlDiaDeTrabalho(sql`v.quando`, loja)} as dia, count(*)::int as n from (${vendasQueContam(recorte(tenantId, loja, de, ate))}) v group by 1`),
  );
  return new Map(lidos.map((l) => [String(l.dia), Number(l.n)]));
}

/** O que cada prato vendeu em cada dia, no salão e fora dele: a ficha pode levar embalagem só no que sai. */
export async function lerVendaDosPratos(ex: Executor, tenantId: string, loja: LojaLida, de: string, ate: string): Promise<VendaDoPrato[]> {
  const lidas = linhas(
    await ex.execute(sql`
      with vendas as materialized (
        select distinct on (v.comanda_id) v.comanda_id, v.pedido_id, v.quando
          from (${vendasQueContam(recorte(tenantId, loja, de, ate))}) v
         where v.comanda_id is not null
         order by v.comanda_id, v.quando, v.pedido_id)
      select ${sqlDiaDeTrabalho(sql`v.quando`, loja)} as dia, ci.produto_id::text as produto, ci.variacao_id::text as variacao,
             coalesce(${sqlLugarDoPedido('pe')}, 'balcao') = 'balcao' as no_balcao, sum(ci.quantidade)::float8 as quantidade
        from vendas v
        join comanda_item ci on ci.comanda_id = v.comanda_id and ci.tenant_id = ${tenantId}::uuid
        left join pedido_externo pe on pe.id = v.pedido_id and pe.tenant_id = ${tenantId}::uuid
       where ci.produto_id is not null
       group by 1, 2, 3, 4`),
  );
  return lidas.map((l) => ({ dia: String(l.dia), produtoId: l.produto, variacaoId: l.variacao ?? null, como: l.no_balcao ? 'balcao' : 'delivery', quantidade: Number(l.quantidade) }));
}

/** A posição de um minuto no dia de trabalho: 06:00 é o começo, e a 01:00 vem depois das 23:59. */
export const posicaoNoDia = (hora: string): number => (Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) - VIRADA_DO_DIA * 60 + 1440) % 1440;

/** Nos dias pedidos, quantos pedidos chegaram até cada hora e no dia inteiro: é o ritmo da loja. */
export async function lerRitmo(ex: Executor, tenantId: string, loja: LojaLida, dias: readonly string[]): Promise<(ate: string) => Map<string, { ate: number; total: number }>> {
  const porDia = new Map<string, number[]>();
  if (dias.length) {
    const ordenados = [...dias].sort();
    const lidos = linhas(
      await ex.execute(sql`
        select x.dia, x.minuto, count(*)::int as n
          from (select ${sqlDiaDeTrabalho(sql`v.quando`, loja)} as dia,
                       (extract(epoch from (v.quando at time zone ${fusoDe(loja)}::text) - make_interval(hours => ${VIRADA_DO_DIA}::int))::bigint / 60 % 1440)::int as minuto
                  from (${vendasQueContam(recorte(tenantId, loja, ordenados[0], ordenados[ordenados.length - 1]))}) v) x
         where x.dia = any(${listaPg(ordenados)}::text[])
         group by 1, 2`),
    );
    for (const l of lidos) {
      if (!porDia.has(l.dia)) porDia.set(l.dia, new Array(1440).fill(0));
      porDia.get(l.dia)![Number(l.minuto)] += Number(l.n);
    }
  }
  return (hora) => {
    const limite = posicaoNoDia(hora);
    return new Map([...porDia].map(([dia, minutos]) => [dia, { ate: minutos.slice(0, limite).reduce((s, n) => s + n, 0), total: minutos.reduce((s, n) => s + n, 0) }]));
  };
}

// ─── Os dias que não são comuns ──────────────────────────────────────────────

/** Um evento que cai em uma de cada três vezes daquele dia da semana não é uma data: é o dia comum da loja, e a média já o tem. */
const DE_ROTINA = 1 / 3;
const SEMANAS_DA_ROTINA = 26;
/** Com previsão de chuva em metade das noites, a chuva também é o comum: tirá-las deixaria a conta sem dia nenhum. */
const CHUVA_DE_SEMPRE = 1 / 2;

/** Tira o que virou rotina: o jogo da cidade em quase todo domingo não faz do domingo uma data. Função pura. */
export function semOQueERotina(achadas: readonly { dia: string; data: DataDaLoja }[], hoje: string): Map<string, DataDaLoja[]> {
  const desde = somarDias(hoje, -7 * SEMANAS_DA_ROTINA);
  const vezes = new Map<string, Set<string>>();
  const chave = (familia: string, dia: string) => `${familia}|${diaDaSemana(dia)}`;
  for (const { dia, data } of achadas) {
    if (dia < desde || dia >= hoje) continue;
    const c = chave(data.familia, dia);
    vezes.set(c, (vezes.get(c) ?? new Set()).add(dia));
  }
  const dias = new Map<string, DataDaLoja[]>();
  for (const { dia, data } of achadas) {
    if ((vezes.get(chave(data.familia, dia))?.size ?? 0) >= SEMANAS_DA_ROTINA * DE_ROTINA) continue;
    const doDia = dias.get(dia) ?? [];
    // O feriado que a loja repetiu na Escala é um só.
    if (!doDia.some((d) => d.familia === data.familia)) dias.set(dia, [...doDia, data]);
  }
  return dias;
}

/** Os dias com previsão de chuva na véspera; vazio quando chove quase sempre. Função pura. */
export function chuvaQueConta(lida: readonly { dia: string; chuva: boolean }[], hoje: string): { dias: Set<string>; deSempre: boolean } {
  const janela = lida.filter((c) => c.dia < hoje && c.dia >= somarDias(hoje, -7 * SEMANAS));
  const deSempre = janela.length >= 7 * SEMANAS * CHUVA_DE_SEMPRE && janela.filter((c) => c.chuva).length >= janela.length * CHUVA_DE_SEMPRE;
  return { dias: new Set(deSempre ? [] : lida.filter((c) => c.chuva).map((c) => c.dia)), deSempre };
}

const JOGO = { jogo_da_cidade: 'jogo_da_cidade', jogo_do_pais: 'jogo_do_pais' } as const;

/** As datas da loja, dia a dia: os feriados, as comemorativas, o que ela cadastrou e os jogos. As de uma família se medem juntas. */
export async function lerDatas(db: DrizzleDB, tenantId: string, loja: LojaLida, de: string, ate: string): Promise<{ dia: string; data: DataDaLoja }[]> {
  const calendario = async () => {
    try {
      return await new CalendarioDaLojaService(db).listar(tenantId, loja.id, de, ate);
    } catch (e) {
      if (semTabela(e)) return [];
      throw e;
    }
  };
  const [itens, jogos] = await Promise.all([calendario(), lerJogos(db, tenantId, loja.id, de, ate)]);
  const doCalendario = itens
    // O dia do pagamento e o que se repete toda semana não são data: a média do dia da semana já os tem.
    .filter((i) => i.tipo !== 'dinheiro' && i.repete !== 'semana' && i.repete !== 'mes')
    .map((i) => {
      const feriado = i.tipo === 'feriado' || i.tipo === 'feriado_municipal' || i.tipo === 'feriado_escala';
      return { dia: i.dia, data: { nome: i.nome, familia: feriado ? 'feriado' : i.tipo === 'jogo_time' ? JOGO.jogo_da_cidade : familiaDe(i.chave) } };
    });
  return [...doCalendario, ...jogos.map((j) => ({ dia: j.dia, data: { nome: j.nome, familia: j.grupo } }))];
}

export async function lerChuva(db: DrizzleDB, tenantId: string, loja: LojaLida, de: string, ate: string): Promise<{ dia: string; chuva: boolean }[]> {
  const { municipio } = await lerCidadeDaLoja(db, tenantId, loja.id);
  return lerChuvaNaVespera(db, municipio, de, ate);
}

/** Os dias em que a loja não abriu: os que ela avisou nos horários e, dos que já passaram, os que não tiveram pedido nenhum. */
export async function lerFechados(db: DrizzleDB, tenantId: string, loja: LojaLida, pedidos: ReadonlyMap<string, number>, hoje: string, ate: string): Promise<{ fechados: Set<string>; primeiroDia: string | null }> {
  const fechados = new Set(await lerDiasFechados(db, tenantId, loja, hoje, ate));
  let primeiroDia: string | null = null;
  for (const dia of pedidos.keys()) if (primeiroDia === null || dia < primeiroDia) primeiroDia = dia;
  if (primeiroDia !== null) for (let d = primeiroDia; d < hoje; d = somarDias(d, 1)) if (!pedidos.get(d)) fechados.add(d);
  return { fechados, primeiroDia };
}

// ─── O que alguém contou de um dia ───────────────────────────────────────────

export type OrigemDoDia = 'pessoa' | 'estoque' | 'pausa';
export type DiaContado = { id: string; tipo: 'fora' | 'acabou' | 'contar'; dia: string; itemId: string | null; motivo: string; hora: string | null; origem: OrigemDoDia; sabidoEm: string; quem: string | null; em: string };

export async function lerDiasContados(ex: Executor, tenantId: string, lojaId: string, de: string): Promise<DiaContado[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select id::text as id, tipo, to_char(dia, 'YYYY-MM-DD') as dia, item_id::text as item, motivo, hora, origem, to_char(sabido_em, 'YYYY-MM-DD') as sabido_em, quem_nome,
             ${sqlInstante(sql`criado_em`)} as em
        from preparo_dia
       where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and dia >= ${de}::date
       order by dia, tipo, item_id nulls first`),
  );
  return lidos.map((l) => ({
    id: l.id, tipo: l.tipo, dia: l.dia, itemId: l.item ?? null, motivo: String(l.motivo), hora: l.hora ?? null, origem: l.origem, sabidoEm: l.sabido_em, quem: l.quem_nome ?? null, em: l.em,
  }));
}

// ─── O que muda durante o dia ────────────────────────────────────────────────

/** O saldo de cada item sem os lotes que já venceram: o vencido vai para o lixo, e não para o prato. Negativo quando a entrada não foi lançada. */
export async function lerSaldos(ex: Executor, tenantId: string, loja: LojaLida, itens: readonly string[], hoje: string): Promise<Map<string, number>> {
  if (!itens.length) return new Map();
  const [saldos, vencidos] = [
    await lerInsumos(ex, tenantId, loja, itens),
    linhas(
      await ex.execute(sql`
        select l.item_id::text as item, sum(greatest(l.quantidade - coalesce(u.usado, 0), 0))::float8 as resta
          from lote l
          left join lateral (select sum(ml.quantidade) as usado from movimento_lote ml where ml.lote_id = l.id and ml.tenant_id = l.tenant_id) u on true
         where l.tenant_id = ${tenantId}::uuid and l.item_id = any(${listaPg(itens)}::uuid[]) and ${daLoja(sql`l.unidade_id`, loja)} and l.validade < ${hoje}::date
         group by l.item_id`),
    ),
  ];
  const vencido = new Map(vencidos.map((l) => [String(l.item), Number(l.resta)]));
  return new Map(saldos.map((i) => [i.id, Number((i.saldo > 0 ? Math.max(0, i.saldo - (vencido.get(i.id) ?? 0)) : i.saldo).toPrecision(12))]));
}

export type OrdemLida = {
  id: string;
  fichaId: string;
  status: string;
  /** Na unidade da ordem; `mesma`, se é a unidade em que a ficha rende. */
  planejada: number;
  produzida: number;
  unidade: string;
  comeca: string | null;
  pronto: string | null;
  abertaAs: string;
  concluidaEm: string | null;
  origem: string | null;
};
export async function lerOrdensDoDia(ex: Executor, tenantId: string, loja: LojaLida, fichas: readonly string[], dia: string): Promise<OrdemLida[]> {
  if (!fichas.length) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select o.id::text as id, o.ficha_id::text as ficha, o.status, o.quantidade_planejada::float8 as planejada, coalesce(o.quantidade_produzida, 0)::float8 as produzida, o.unidade,
             to_char(o.hora_inicio, 'HH24:MI') as comeca, to_char(o.hora_fim, 'HH24:MI') as pronto, to_char(o.created_at at time zone ${fusoDe(loja)}::text, 'HH24:MI') as aberta_as,
             ${sqlInstante(sql`o.concluida_em`)} as concluida_em, o.origem
        from ordem_producao o
       where o.tenant_id = ${tenantId}::uuid and o.deleted_at is null and o.data_producao = ${dia}::date and ${daLoja(sql`o.unidade_id`, loja)}
         and o.ficha_id = any(${listaPg(fichas)}::uuid[])
       order by o.created_at, o.id`),
  );
  return lidas.map((l) => ({
    id: l.id, fichaId: l.ficha, status: String(l.status), planejada: Number(l.planejada), produzida: Number(l.produzida), unidade: String(l.unidade ?? ''), comeca: l.comeca ?? null, pronto: l.pronto ?? null,
    abertaAs: l.aberta_as, concluidaEm: l.concluida_em ?? null, origem: l.origem ?? null,
  }));
}

/** O preparo que passou da noite não mede quanto demora: alguém esqueceu de concluir. */
const HORAS_DE_UM_PREPARO = 12;
/** As ordens que a cozinha iniciou e concluiu nos últimos 180 dias: quanto fizeram e quanto demoraram. A ordem noutra unidade não mede. */
export async function lerTempos(ex: Executor, tenantId: string, loja: LojaLida, itens: readonly Pick<ItemLido, 'fichaId' | 'rendeEm'>[], hoje: string): Promise<Map<string, OrdemMedida[]>> {
  const porFicha = new Map<string, OrdemMedida[]>();
  if (!itens.length) return porFicha;
  const rendeEm = new Map(itens.map((i) => [i.fichaId, normalizarUnidade(i.rendeEm) ?? i.rendeEm]));
  const lidas = linhas(
    await ex.execute(sql`
      select o.ficha_id::text as ficha, o.unidade, coalesce(nullif(o.quantidade_produzida, 0), o.quantidade_planejada)::float8 as quantidade,
             (extract(epoch from o.concluida_em - o.iniciada_em) / 60)::float8 as minutos
        from ordem_producao o
       where o.tenant_id = ${tenantId}::uuid and o.deleted_at is null and ${daLoja(sql`o.unidade_id`, loja)} and o.ficha_id = any(${listaPg([...rendeEm.keys()])}::uuid[])
         and o.data_producao >= ${somarDias(hoje, -180)}::date and o.status in ('concluida_total', 'concluida_parcial')
         and o.iniciada_em is not null and o.concluida_em > o.iniciada_em and o.concluida_em < o.iniciada_em + make_interval(hours => ${HORAS_DE_UM_PREPARO}::int)
       order by o.concluida_em, o.id`),
  );
  for (const l of lidas) {
    if ((normalizarUnidade(l.unidade) ?? l.unidade) !== rendeEm.get(l.ficha)) continue;
    porFicha.set(l.ficha, [...(porFicha.get(l.ficha) ?? []), { quantidade: Number(l.quantidade), minutos: Number(l.minutos) }]);
  }
  return porFicha;
}
