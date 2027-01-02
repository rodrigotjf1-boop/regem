import { sql, type SQL } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { linhas, listaPg, type Executor, type Loja } from '../compras-prontas/compras-prontas.comum';
import { sqlDasSaidas } from '../compras-prontas/consumo-do-insumo.leitura';
import { carregarFichas } from '../fichas/fichas-carga';
import { lerCadastro, lerCombos } from '../lucro-do-prato/custos-dos-pratos';
import { VIRADA_DO_DIA } from '../mister/mister-analises';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { daLoja, lerVendaDosPratos, recorte, sqlDiaDeTrabalho } from '../quanto-preparar/preparo.leitura';
import { porPratoVendido, saidasPelaVenda, usadosComoReceita } from '../quanto-preparar/receita-do-preparo';
import type { DoDia } from './palpite-do-fim-do-dia';

// O QUE A PERGUNTA DO FIM DO DIA E A DOAÇÃO LEEM. Nas duas pontas, e só tabelas que existem nas duas. O dia é o de TRABALHO da loja, menos o da
// validade e o da doação, que são os do calendário. Nada é gravado aqui, e nenhuma linha diz quem anotou.

type LojaLida = Pick<Loja, 'id' | 'sozinha' | 'fuso'>;
const fusoDe = (loja: LojaLida): string => fusoValido(loja.fuso);
/** As 6h da manhã de um dia, no relógio da loja. */
const as6 = (dia: string, loja: LojaLida): SQL => sql`((${dia}::date + make_interval(hours => ${VIRADA_DO_DIA}::int)) at time zone ${fusoDe(loja)}::text)`;

// ─── O que foi preparado hoje, e para onde foi ───────────────────────────────

export type ItemDoDia = DoDia & { item: string; nome: string; unidade: string };
/** Os itens que deram entrada pela produção no dia, com o que saiu, o que já foi anotado e o que foi doado. */
export async function lerDoDia(ex: Executor, tenantId: string, loja: LojaLida, dia: string): Promise<ItemDoDia[]> {
  const relogio = sql`(m.created_at at time zone ${fusoDe(loja)}::text)`;
  const feitos = linhas(
    await ex.execute(sql`
      select i.id::text as item, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida as unidade, i.ficha_id::text as ficha, sum(m.quantidade)::float8 as preparado
        from movimento_estoque m
        join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id and i.deleted_at is null
       where m.tenant_id = ${tenantId}::uuid and ${daLoja(sql`m.unidade_id`, loja)} and m.tipo = 'entrada' and m.ref_tipo = 'producao'
         and m.data = any(${listaPg([dia, somarDias(dia, 1)])}::date[])
         and (case when ${relogio}::date = m.data and extract(hour from ${relogio}) < ${VIRADA_DO_DIA}::int then m.data - 1 else m.data end) = ${dia}::date
       group by i.id
       order by lower(coalesce(nullif(btrim(i.nome_comercial), ''), i.nome)) collate "C", i.id`),
  );
  if (!feitos.length) return [];
  const itens = feitos.map((f) => String(f.item));
  const saidas = new Map(
    linhas(await ex.execute(sqlDasSaidas(tenantId, loja, [dia], undefined, { itens, fuso: fusoDe(loja), virada: VIRADA_DO_DIA })))
      .filter((l) => l.dia === dia)
      .map((l) => [String(l.item), { saiu: Number(l.venda) + Number(l.producao), anotado: Number(l.perda) }]),
  );
  const doados = new Map(
    linhas(
      await ex.execute(sql`
        select item_id::text as item, sum(quantidade)::float8 as quanto from doacao_alimento d
         where d.tenant_id = ${tenantId}::uuid and d.unidade_id = ${loja.id}::uuid and d.item_id = any(${listaPg(itens)}::uuid[])
           and d.created_at >= ${as6(dia, loja)} and d.created_at < ${as6(somarDias(dia, 1), loja)}
         group by 1`),
    ).map((l) => [String(l.item), Number(l.quanto)]),
  );
  const pelaReceita = await saiuPelaReceita(ex, tenantId, loja, feitos.filter((f) => f.ficha).map((f) => ({ itemId: String(f.item), fichaId: String(f.ficha) })), dia);
  return feitos.map((f) => ({
    item: String(f.item), nome: String(f.nome ?? ''), unidade: String(f.unidade ?? ''), preparado: Number(f.preparado),
    saiu: pelaReceita.get(f.item) ?? saidas.get(f.item)?.saiu ?? 0, anotado: saidas.get(f.item)?.anotado ?? 0, doado: doados.get(f.item) ?? 0,
  }));
}

/** O preparado que entra no prato pela RECEITA não deixa movimento na venda: o que saiu dele é a venda de cada prato vezes o que a receita manda pôr. */
async function saiuPelaReceita(ex: Executor, tenantId: string, loja: LojaLida, feitos: readonly { itemId: string; fichaId: string }[], dia: string): Promise<Map<string, number>> {
  if (!feitos.length) return new Map();
  const [fichas, cadastro] = [await carregarFichas(ex, tenantId, loja.id), await lerCadastro(ex, tenantId)];
  const usados = usadosComoReceita(fichas, feitos, cadastro);
  if (!usados.size) return new Map();
  const [combos, vendas] = [await lerCombos(ex, tenantId), await lerVendaDosPratos(ex, tenantId, loja, dia, dia)];
  return new Map(feitos.filter((f) => usados.has(f.itemId)).map((f) => [f.itemId, saidasPelaVenda(vendas, porPratoVendido(fichas, f, cadastro, combos)).get(dia) ?? 0]));
}

// ─── A hora de perguntar ─────────────────────────────────────────────────────

export const NOITES_LIDAS = 28;
/** A hora da última venda de cada uma das últimas noites com venda. */
export async function lerUltimasVendas(ex: Executor, tenantId: string, loja: LojaLida, hoje: string): Promise<string[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select to_char(max(v.quando) at time zone ${fusoDe(loja)}::text, 'HH24:MI') as hora
        from (${vendasQueContam(recorte(tenantId, loja, somarDias(hoje, -NOITES_LIDAS), somarDias(hoje, -1)))}) v
       group by ${sqlDiaDeTrabalho(sql`v.quando`, loja)}`),
  );
  return lidas.map((l) => String(l.hora));
}

// ─── O que já foi respondido ─────────────────────────────────────────────────

export type FimDaSobra = 'lixo' | 'guardado' | 'nada';
export type Resposta = { item: string | null; fim: FimDaSobra; quanto: number | null; unidade: string | null };
export async function lerRespostas(ex: Executor, tenantId: string, lojaId: string, dia: string): Promise<Resposta[]> {
  return linhas(
    await ex.execute(sql`
      select item_id::text as item, fim, quantidade::float8 as quanto, unidade_medida as unidade from lixo_resposta
       where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and dia = ${dia}::date order by created_at, id`),
  ).map((l) => ({ item: l.item ?? null, fim: l.fim, quanto: l.quanto === null ? null : Number(l.quanto), unidade: l.unidade ?? null }));
}

/** O item que a loja pode anotar: dela ou da empresa. */
export async function lerItemDaLoja(ex: Executor, tenantId: string, lojaId: string, item: string): Promise<{ id: string; nome: string; unidade: string } | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select id::text as id, coalesce(nullif(btrim(nome_comercial), ''), nome) as nome, unidade_medida as unidade from item_estoque
       where tenant_id = ${tenantId}::uuid and id = ${item}::uuid and deleted_at is null and (unidade_id is null or unidade_id = ${lojaId}::uuid)`),
  );
  return l ? { id: String(l.id), nome: String(l.nome ?? ''), unidade: String(l.unidade ?? '') } : null;
}

// ─── Os lotes ────────────────────────────────────────────────────────────────

export type LoteLido = { id: string; item: string; nome: string; unidade: string; codigo: string | null; validade: string | null; resta: number };
/** O que ainda resta de cada lote da loja, com o que vence primeiro na frente. O vencido também sai aqui: quem lê decide o que fazer com ele. */
export async function lerLotes(ex: Executor, tenantId: string, loja: Pick<Loja, 'id' | 'sozinha'>, o: { item?: string; ate?: string } = {}): Promise<LoteLido[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select x.* from (
        select l.id::text as id, l.item_id::text as item, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida as unidade, nullif(btrim(l.codigo), '') as codigo,
               to_char(l.validade, 'YYYY-MM-DD') as validade, l.entrada,
               (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id and ml.tenant_id = l.tenant_id), 0))::float8 as resta
          from lote l
          join item_estoque i on i.id = l.item_id and i.tenant_id = l.tenant_id and i.deleted_at is null
         where l.tenant_id = ${tenantId}::uuid and ${daLoja(sql`l.unidade_id`, loja)} and l.deleted_at is null and l.esgotado = false
           ${o.item ? sql`and l.item_id = ${o.item}::uuid` : sql``} ${o.ate ? sql`and l.validade <= ${o.ate}::date` : sql``}) x
       where x.resta > 0.000001
       order by x.validade nulls last, x.entrada, x.id`),
  );
  return lidos.map((l) => ({ id: l.id, item: l.item, nome: String(l.nome ?? ''), unidade: String(l.unidade ?? ''), codigo: l.codigo ?? null, validade: l.validade ?? null, resta: Number(Number(l.resta).toPrecision(12)) }));
}
