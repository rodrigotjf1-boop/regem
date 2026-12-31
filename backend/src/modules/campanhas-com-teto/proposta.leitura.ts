import { sql, type SQL } from 'drizzle-orm';
import { pedidoVale } from '../../common/faturamento';
import { sqlUnidade } from '../../common/filtro-unidade';
import { FUSO_SQL, noPeriodoDeDias } from '../../common/fuso-sql';
import { saldoLoteSql } from '../../common/lotes';
import { sqlClienteDireto, sqlRecebeMarketing } from '../../common/marketing-quem-recebe';
import { sqlChaveTelefone } from '../../common/telefone-chave';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { FUSO_OPERACAO, somarDias } from '../../common/data';
import { instante, linhas, listaPg, type Executor } from './campanhas.comum';
import { vagasPara, type DiaDeVenda } from './campanhas.contas';
import { mesDe, mesSeguinte, OFERTAS_POR_MES } from './teto.service';

// O QUE A PROPOSTA LÊ (fase CV1): quem recebe e quem fica de fora, a venda de cada dia, os lotes que vão sobrar e a hora em que as pessoas
// pedem. Só leitura. A lista de quem recebe é UMA consulta, a mesma para a tela que mostra os números e para a hora de mandar: refeita na
// hora, quem pediu SAIR no meio tempo já não está nela.

/** Quem combina com a oferta: quem pediu um destes produtos (vazio: qualquer pedido) nos últimos dias. */
export type Publico = { produtoIds: string[]; nome: string; dias: number };

export type Alvo = {
  tenantId: string;
  /** A do sorteio de quem fica sem receber: a mesma proposta sorteia sempre as mesmas pessoas. */
  propostaId: string;
  /** Nula: todas as lojas. */
  unidadeId: string | null;
  publico: Publico;
  soMaiores: boolean;
  /** Quando a mensagem sai, em milissegundos. */
  saiEm: number;
  agora: number;
  pctSemReceber: number;
  /** De quantos em quantos dias a mesma pessoa recebe oferta. */
  diasEntreOfertas: number;
  /** No máximo quantas recebem: o que cabe no teto e no limite do WhatsApp. Nulo: sem limite. */
  maximo: number | null;
  /** A campanha que está nascendo desta proposta: os envios dela, já na fila, não são outra oferta. */
  campanhaId?: string | null;
};

const DIA_MS = 24 * 60 * 60_000;

/** Quem disse, por último, que tem 18 anos ou mais (`cliente c`). Quem não respondeu não disse. */
export const sqlDisseTer18 = (): SQL => sql`coalesce((select e.valor from cliente_escolha e
    where e.cliente_id = c.id and e.tenant_id = c.tenant_id and e.escolha = 'maior_de_18' order by e.em desc limit 1), false)`;

/** Os pedidos de quem combina (apelido `pe`). O que ainda não foi aceito, o cancelado e o devolvido não contam. */
function osPedidos(a: Pick<Alvo, 'tenantId' | 'unidadeId' | 'publico' | 'agora'>): SQL {
  const { produtoIds, dias } = a.publico;
  return sql`from pedido_externo pe
     where pe.tenant_id = ${a.tenantId}::uuid and pe.cliente_id is not null and ${pedidoVale('pe')} ${sqlUnidade('pe.unidade_id', a.unidadeId)}
       and pe.criado_em >= ${instante(a.agora - dias * DIA_MS)} and pe.criado_em <= ${instante(a.agora)}
       ${produtoIds.length ? sql`and exists (select 1 from comanda_item ci where ci.comanda_id = pe.comanda_id and ci.tenant_id = pe.tenant_id and ci.produto_id = any(${listaPg(produtoIds)}::uuid[]))` : sql``}`;
}

/**
 * Uma linha por pessoa que combina, com o que acontece com ela: `envio`, `controle` (fica sem receber, para medir), `saiu` (pediu para não
 * receber), `idade` (não disse ter 18 anos), `oferta` (recebeu outra há poucos dias, ou tem uma marcada para perto), `muitas` (já tem as duas do
 * mês) e `nao_cabe`. Subconsulta, com `cliente_id` e `situacao`.
 *
 * Pessoa é o telefone: com dois cadastros, vale o do pedido mais novo, e quem pediu para sair num deles saiu. Quem só pediu pelo iFood não é
 * cliente da loja para as mensagens (`sqlClienteDireto`), e nem entra na conta.
 */
export function sqlDaLista(a: Alvo): SQL {
  const mes = mesDe(new Date(a.saiEm));
  const doMes = (dia: string) => sql`(${dia}::date::timestamp at time zone ${FUSO_SQL})`;
  const perto = a.diasEntreOfertas * DIA_MS;
  const desde = sql`least(${doMes(mes)}, ${instante(a.saiEm - perto)})`;
  const vagas = a.maximo === null ? null : vagasPara(a.maximo, a.pctSemReceber);
  return sql`(
    with pediram as materialized (
      select pe.cliente_id as id, max(pe.criado_em) as ultimo ${osPedidos(a)} group by pe.cliente_id
    ), gente as materialized (
      select c.id, p.ultimo, ${sqlChaveTelefone(sql`c.telefone`)} as chave, not (true ${sqlRecebeMarketing()}) as saiu,
             ${a.soMaiores ? sql`not ${sqlDisseTer18()}` : sql`false`} as sem_idade
        from pediram p join cliente c on c.id = p.id and c.tenant_id = ${a.tenantId}::uuid
       where coalesce(c.telefone, '') <> '' and c.telefone not like 'S/N-%' ${sqlClienteDireto()}
    ), pessoas as materialized (
      select distinct on (chave) id, chave, ultimo, bool_or(saiu) over w as saiu, bool_or(sem_idade) over w as sem_idade
        from gente where chave is not null
      window w as (partition by chave) order by chave, ultimo desc, id
    ), ofertas as materialized (
      select ${sqlChaveTelefone(sql`e.telefone`)} as chave, e.enviado_em as quando
        from campanha_envio e where e.tenant_id = ${a.tenantId}::uuid and e.status = 'enviado' and e.enviado_em >= ${desde}
      union all
      select r.chave_telefone, r.enviado_em
        from relacionamento_envio r where r.tenant_id = ${a.tenantId}::uuid and r.status = 'enviado' and r.oferta and r.enviado_em >= ${desde}
      union all
      select ${sqlChaveTelefone(sql`e.telefone`)}, greatest(coalesce(m.inicia_em, ${instante(a.agora)}), ${instante(a.agora)})
        from campanha m join campanha_envio e on e.campanha_id = m.id and e.status = 'pendente'
       where m.tenant_id = ${a.tenantId}::uuid and m.status in ('enviando', 'pausada') ${a.campanhaId ? sql`and m.id <> ${a.campanhaId}::uuid` : sql``}
    ), ja as (
      select chave, bool_or(quando > ${instante(a.saiEm - perto)} and quando < ${instante(a.saiEm + perto)}) as perto,
             count(*) filter (where quando >= ${doMes(mes)} and quando < ${doMes(mesSeguinte(mes))}) as no_mes
        from ofertas group by chave
    ), classe as materialized (
      select p.id, p.ultimo, case when p.saiu then 'saiu' when p.sem_idade then 'idade' when ja.perto then 'oferta'
                                  when ja.no_mes >= ${OFERTAS_POR_MES} then 'muitas' else 'pode' end as classe
        from pessoas p left join ja on ja.chave = p.chave
    ), vagas as (
      select id, row_number() over (order by ultimo desc, id) as n from classe where classe = 'pode'
    ), sorteio as (
      select id, row_number() over (order by md5(${a.propostaId} || id::text), id) as s, count(*) over () as total
        from vagas ${vagas === null ? sql`` : sql`where n <= ${vagas}`}
    )
    select cl.id as cliente_id, case when cl.classe <> 'pode' then cl.classe when s.id is null then 'nao_cabe'
                                     when s.s <= round(s.total * ${a.pctSemReceber}::numeric / 100) then 'controle' else 'envio' end as situacao
      from classe cl left join sorteio s on s.id = cl.id)`;
}

export type Contagem = { combinam: number; sairam: number; semIdade: number; oferta: number; naoCabem: number; controle: number; recebem: number };
export async function contarALista(ex: Executor, a: Alvo): Promise<Contagem> {
  const lidas = linhas(await ex.execute(sql`select x.situacao, count(*)::int as n from ${sqlDaLista(a)} x group by x.situacao`));
  const de = (s: string): number => Number(lidas.find((l) => l.situacao === s)?.n ?? 0);
  return {
    combinam: lidas.reduce((t, l) => t + Number(l.n), 0), sairam: de('saiu'), semIdade: de('idade'), oferta: de('oferta') + de('muitas'), naoCabem: de('nao_cabe'),
    controle: de('controle'), recebem: de('envio'),
  };
}

// ─── a hora ──────────────────────────────────────────────────────────────

/** Com menos pedidos que isto, não dá para falar em costume. */
export const PEDIDOS_PARA_A_HORA = 20;
/** O minuto do dia no meio dos pedidos destas pessoas (a madrugada é o fim da noite: 00:30 conta como 24:30). Nulo com poucos pedidos. */
export async function minutoDeCostume(ex: Executor, a: Pick<Alvo, 'tenantId' | 'unidadeId' | 'publico' | 'agora'>, fuso: string | null): Promise<number | null> {
  const [l] = linhas(await ex.execute(sql`
    select count(*)::int as n, percentile_disc(0.5) within group (order by x.minuto)::int as meio
      from (select extract(hour from q.t) * 60 + extract(minute from q.t) + case when extract(hour from q.t) < 5 then 1440 else 0 end as minuto
              from (select pe.criado_em at time zone ${fuso ?? FUSO_OPERACAO} as t ${osPedidos(a)}) q) x`));
  return Number(l?.n ?? 0) >= PEDIDOS_PARA_A_HORA ? Number(l.meio) : null;
}

// ─── a venda de cada dia ─────────────────────────────────────────────────

/** A venda de cada dia, com os dois dentro. O dia sem venda não vem: a loja não abriu. */
export async function vendaDeCadaDia(ex: Executor, tenantId: string, unidade: string | null, de: string, ate: string): Promise<DiaDeVenda[]> {
  const r = linhas(await ex.execute(sql`
    select to_char(v.quando at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as dia, extract(dow from min(v.quando at time zone ${FUSO_SQL}))::int as semana, round(sum(v.fat) * 100)::float8 as centavos
      from (${vendasQueContam({ tenantId, unidade, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), de, ate) })}) v group by 1 order by 1`));
  return r.map((l) => ({ dia: String(l.dia), diaDaSemana: Number(l.semana), centavos: Number(l.centavos) })).filter((d) => d.centavos > 0);
}

// ─── o que vai sobrar ────────────────────────────────────────────────────

export type LoteDoItem = { itemId: string; nome: string; unidade: string; validade: string; saldo: number };
/** Os lotes com saldo que vencem até `ate`, na ordem em que a loja os usa. O vencido fica de fora: não se divulga o que não pode ser vendido. */
export async function lotesQueVencem(ex: Executor, tenantId: string, loja: { id: string; sozinha: boolean }, hoje: string, ate: string): Promise<LoteDoItem[]> {
  const r = linhas(await ex.execute(sql`
    select x.item, x.nome, x.unidade, x.validade, x.saldo::float8 as saldo
      from (select l.item_id::text as item, i.nome, i.unidade_medida as unidade, to_char(l.validade, 'YYYY-MM-DD') as validade, ${saldoLoteSql('l')} as saldo, l.entrada, l.id
              from lote l join item_estoque i on i.id = l.item_id and i.tenant_id = l.tenant_id and i.deleted_at is null
             where l.tenant_id = ${tenantId}::uuid and (l.unidade_id = ${loja.id}::uuid ${loja.sozinha ? sql`or l.unidade_id is null` : sql``})
               and l.deleted_at is null and not l.esgotado and l.validade >= ${hoje}::date and l.validade <= ${ate}::date) x
     where x.saldo > 0 order by x.item, x.validade, x.entrada, x.id`));
  return r.map((l) => ({ itemId: l.item, nome: l.nome, unidade: l.unidade ?? '', validade: l.validade, saldo: Number(l.saldo) }));
}

/** Os produtos que levam este insumo: na ficha, numa preparação da ficha, ou o próprio item revendido. */
export async function produtosComOItem(ex: Executor, tenantId: string, itemId: string): Promise<string[]> {
  const t = sql`${tenantId}::uuid`;
  const daFicha = (onde: SQL) => sql`select fi.ficha_id from ficha_ingrediente fi where fi.tenant_id = ${t} and fi.deleted_at is null and ${onde}`;
  const r = linhas(await ex.execute(sql`
    select p.id::text as id from produto p
     where p.tenant_id = ${t} and p.deleted_at is null and p.ativo
       and (p.item_id = ${itemId}::uuid or p.ficha_id in (${daFicha(sql`fi.item_id = ${itemId}::uuid`)})
            or p.ficha_id in (${daFicha(sql`fi.sub_ficha_id in (select f2.ficha_id from ficha_ingrediente f2 where f2.tenant_id = ${t} and f2.deleted_at is null and f2.item_id = ${itemId}::uuid)`)}))
     order by p.id`));
  return r.map((l) => String(l.id));
}

/** De quantos em quantos dias a mesma pessoa recebe oferta: o ajuste que já existe, o das automáticas. */
export async function diasEntreOfertas(ex: Executor, tenantId: string): Promise<number> {
  const [l] = linhas(await ex.execute(sql`select intervalo_ofertas_dias::int as dias from relacionamento_config where tenant_id = ${tenantId}::uuid`));
  return Number(l?.dias ?? 7) || 7;
}

/** Os dias de `de` até `ate`, com os dois dentro. */
export function diasDe(de: string, ate: string): string[] {
  const dias: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);
  return dias;
}
