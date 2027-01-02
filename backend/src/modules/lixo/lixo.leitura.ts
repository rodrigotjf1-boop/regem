import { sql } from 'drizzle-orm';
import { chaveUnidade, proporcaoFixa } from '../../common/conversao-unidade';
import { fusoValido } from '../../common/dia-util';
import { linhas, listaPg, semTabela, type Executor, type Loja } from '../compras-prontas/compras-prontas.comum';
import { MOTIVO_PERDA_CANCELAMENTO, motivoDito } from '../desperdicio/motivos';
import { ITEM_DA_PERDA_NO_CANCELAMENTO } from '../mister/mister-analises.leitura';
import { VIRADA_DO_DIA } from '../mister/mister-analises';
import { daLoja } from '../quanto-preparar/preparo.leitura';
import { calada, emTeste, type Anotacao, type Mudanca } from './o-que-se-repete';

// O QUE O LIXO LÊ DO BANCO. As anotações são as de Estoque › Desperdício, as mesmas linhas e o mesmo valor de lá: a conta muda, o registro não.
// A consulta não traz quem anotou, nem a hora, nem o texto da pessoa: nada do que sai daqui pode dizer de quem foi (QP-10).

/** O que foi anotado sem escolher o produto. */
export const SEM_O_ITEM = 'Anotado sem o produto';

/** De um dia ao outro, nas lojas pedidas. `comSemLoja`: a única loja da empresa, e o presidente que vê todas, levam também o que ficou sem loja. */
export async function lerAnotacoes(ex: Executor, tenantId: string, lojas: readonly Loja[], comSemLoja: boolean, de: string, ate: string): Promise<Anotacao[]> {
  const unica = lojas.length === 1 && lojas[0].sozinha ? lojas[0].id : null;
  const lidas = linhas(
    await ex.execute(sql`
      select d.unidade_id::text as loja, to_char(d.data, 'YYYY-MM-DD') as dia, d.item_id::text as item, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida as unidade_do_item,
             d.unidade_medida as unidade, d.quantidade::float8 as quanto, (d.quantidade * nullif(d.custo_unitario, 0) * 100)::float8 as centavos, d.motivo, d.origem
        from desperdicio d
        left join item_estoque i on i.id = d.item_id and i.tenant_id = d.tenant_id
       where d.tenant_id = ${tenantId}::uuid and d.deleted_at is null and d.data between ${de}::date and ${ate}::date
         and (d.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) ${comSemLoja ? sql`or d.unidade_id is null` : sql``})
       order by d.data, d.id`),
  );
  return lidas.map((l) => {
    const unidade = String(l.unidade_do_item ?? '');
    const cancelada = !l.nome && l.motivo === MOTIVO_PERDA_CANCELAMENTO;
    return {
      dia: l.dia, loja: l.loja ?? unica, item: l.nome ? l.item : null, nome: l.nome ?? (cancelada ? ITEM_DA_PERDA_NO_CANCELAMENTO : SEM_O_ITEM), unidade: l.nome ? unidade : '',
      quanto: l.nome ? naUnidadeDoItem(l.quanto, l.unidade, unidade) : null, motivo: motivoDito(l), centavos: l.centavos === null ? null : Number(l.centavos),
    };
  });
}
/** A perda de um produto se grava na unidade dele; a anotada em outra só entra se as duas se convertem sozinhas (grama em kg). */
function naUnidadeDoItem(quanto: unknown, de: unknown, para: string): number | null {
  if (quanto === null || quanto === undefined) return null;
  if (!de || chaveUnidade(de) === chaveUnidade(para)) return Number(quanto);
  const vezes = proporcaoFixa(de, para);
  return vezes === null ? null : Number((Number(quanto) * vezes).toPrecision(12));
}

/**
 * Os dias em que alguém anotou alguma coisa em cada loja, ou respondeu a pergunta do fim do dia. O que se anota depois da meia-noite conta
 * também para a noite de antes: é dela que a pessoa está falando.
 */
export async function lerDiasComRegistro(ex: Executor, tenantId: string, lojas: readonly Loja[], de: string, ate: string): Promise<Map<string, Set<string>>> {
  const dias = new Map(lojas.map((l) => [l.id, new Set<string>()]));
  for (const loja of lojas) {
    const relogio = sql`(d.created_at at time zone ${fusoValido(loja.fuso)}::text)`;
    const lidos = linhas(
      await ex.execute(sql`
        select to_char(d.data, 'YYYY-MM-DD') as dia, null as vespera from desperdicio d
         where d.tenant_id = ${tenantId}::uuid and d.deleted_at is null and ${daLoja(sql`d.unidade_id`, loja)} and d.data between ${de}::date and ${ate}::date + 1
        union select null, to_char(d.data - 1, 'YYYY-MM-DD') from desperdicio d
         where d.tenant_id = ${tenantId}::uuid and d.deleted_at is null and ${daLoja(sql`d.unidade_id`, loja)} and d.data between ${de}::date and ${ate}::date + 1
           and ${relogio}::date = d.data and extract(hour from ${relogio}) < ${VIRADA_DO_DIA}::int
        union select to_char(r.dia, 'YYYY-MM-DD'), null from lixo_resposta r
         where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${loja.id}::uuid and r.dia between ${de}::date and ${ate}::date`),
    );
    for (const l of lidos) dias.get(loja.id)!.add(l.dia ?? l.vespera);
  }
  return dias;
}

// ─── A mudança e o "já sei o motivo" ─────────────────────────────────────────

export type MudancaLida = Mudanca & { nome: string; unidade: string; texto: string | null };
/** As que ainda valem alguma coisa: em teste, as que ficaram e o silêncio dentro do prazo. A que voltou não entra. */
export async function lerMudancas(ex: Executor, tenantId: string, lojas: readonly string[], hoje: string, o: { item?: string } = {}): Promise<MudancaLida[]> {
  if (!lojas.length) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select m.id::text as id, m.unidade_id::text as loja, m.item_id::text as item, m.tipo, m.situacao, m.menos::float8 as menos, m.fazia::float8 as fazia, m.dia_semana, to_char(m.desde, 'YYYY-MM-DD') as desde,
             to_char(m.ate, 'YYYY-MM-DD') as ate, m.versao, m.texto, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida as unidade
        from lixo_mudanca m
        join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id and i.deleted_at is null
       where m.tenant_id = ${tenantId}::uuid and m.unidade_id = any(${listaPg(lojas)}::uuid[]) and m.situacao <> 'voltou' ${o.item ? sql`and m.item_id = ${o.item}::uuid` : sql``}
         and (m.tipo = 'teste' or m.ate >= ${hoje}::date)
       order by m.desde, m.id`),
  );
  return lidas
    .map((l) => ({
      id: l.id, loja: l.loja, item: l.item, tipo: l.tipo, situacao: l.situacao, menos: numero(l.menos), fazia: numero(l.fazia), diaSemana: numero(l.dia_semana), desde: l.desde, ate: l.ate ?? null,
      versao: Number(l.versao), texto: l.texto ?? null, nome: String(l.nome ?? ''), unidade: String(l.unidade ?? ''),
    }))
    .filter((m) => emTeste(m) || m.situacao === 'ficou' || calada(m, hoje));
}
const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Quanto a loja fez do item em cada um dos dias, pelas ordens de produção. O dia sem produção não aparece. */
export async function lerFeitos(ex: Executor, tenantId: string, loja: Pick<Loja, 'id' | 'sozinha' | 'fuso'>, item: string, dias: readonly string[]): Promise<Map<string, number>> {
  if (!dias.length) return new Map();
  const relogio = sql`(m.created_at at time zone ${fusoValido(loja.fuso)}::text)`;
  const lidos = linhas(
    await ex.execute(sql`
      select to_char(x.dia, 'YYYY-MM-DD') as dia, sum(x.quantidade)::float8 as feito
        from (select case when ${relogio}::date = m.data and extract(hour from ${relogio}) < ${VIRADA_DO_DIA}::int then m.data - 1 else m.data end as dia, m.quantidade
                from movimento_estoque m
               where m.tenant_id = ${tenantId}::uuid and m.item_id = ${item}::uuid and ${daLoja(sql`m.unidade_id`, loja)} and m.tipo = 'entrada' and m.ref_tipo = 'producao'
                 and m.data between ${[...dias].sort()[0]}::date and ${[...dias].sort()[dias.length - 1]}::date + 1) x
       where x.dia = any(${listaPg(dias)}::date[])
       group by 1`),
  );
  return new Map(lidos.map((l) => [l.dia, Number(l.feito)]));
}

// ─── O lote que vem primeiro ─────────────────────────────────────────────────

export type LotePrimeiro = { lote: string; loja: string; item: string; naoPreparar: boolean; codigo: string | null; validade: string | null; resta: number };
/** Os lotes que a cozinha usa antes dos outros. O que acabou ou venceu sai sozinho: ninguém precisa desmarcar. */
export async function lerPrimeiros(ex: Executor, tenantId: string, lojas: readonly string[], hoje: string): Promise<LotePrimeiro[]> {
  if (!lojas.length) return [];
  const lidos = linhas(
    await ex.execute(sql`
      select x.* from (
        select p.id::text as lote, p.unidade_id::text as loja, l.item_id::text as item, p.nao_preparar, nullif(btrim(l.codigo), '') as codigo, to_char(l.validade, 'YYYY-MM-DD') as validade, p.created_at,
               (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id and ml.tenant_id = l.tenant_id), 0))::float8 as resta
          from lote_primeiro p
          join lote l on l.id = p.id and l.tenant_id = p.tenant_id and l.deleted_at is null and l.esgotado = false
         where p.tenant_id = ${tenantId}::uuid and p.unidade_id = any(${listaPg(lojas)}::uuid[]) and p.vale and (l.validade is null or l.validade >= ${hoje}::date)) x
       where x.resta > 0.000001
       order by x.validade nulls last, x.created_at, x.lote`),
  );
  return lidos.map((l) => ({
    lote: l.lote, loja: l.loja, item: l.item, naoPreparar: l.nao_preparar === true, codigo: l.codigo ?? null, validade: l.validade ?? null, resta: Number(Number(l.resta).toPrecision(12)),
  }));
}

// ─── O que a lista do preparo respeita ───────────────────────────────────────

export type DoLixoNoPreparo = { mudancas: MudancaLida[]; primeiros: LotePrimeiro[]; guardados: Map<string, number> };
/**
 * A mudança, o lote que vem primeiro e o que foi guardado ontem com etiqueta. `hojeCivil`: o da validade. A leitura que não achar as tabelas
 * (a migration ainda não entrou) volta vazia, e a lista do preparo segue como era.
 */
export async function lerDoLixo(ex: Executor, tenantId: string, lojaId: string, ontem: string, hoje: string, hojeCivil: string): Promise<DoLixoNoPreparo> {
  try {
    const [mudancas, primeiros, guardados] = [
      (await lerMudancas(ex, tenantId, [lojaId], hoje)).filter((m) => m.tipo === 'teste'), await lerPrimeiros(ex, tenantId, [lojaId], hojeCivil),
      linhas(
        await ex.execute(sql`
          select item_id::text as item, quantidade::float8 as quanto from lixo_resposta
           where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and dia = ${ontem}::date and fim = 'guardado' and item_id is not null and quantidade > 0`),
      ),
    ];
    return { mudancas, primeiros, guardados: new Map(guardados.map((l) => [String(l.item), Number(l.quanto)])) };
  } catch (e) {
    if (!semTabela(e)) throw e;
    return { mudancas: [], primeiros: [], guardados: new Map() };
  }
}
