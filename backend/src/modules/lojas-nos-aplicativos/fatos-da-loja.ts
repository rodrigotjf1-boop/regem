import { sql } from 'drizzle-orm';
import { faturamentoPedido } from '../../common/faturamento';
import { produtosForaDeVenda } from '../../common/fora-de-venda';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { agoraEmSaoPaulo, somarDias } from '../../common/horario-da-data';
import { horarioDaSemanaDaLoja } from '../../common/pausa-do-canal';
import { comandasQueContam, pedidoDoCanalConta, type RecorteDasVendas } from '../../common/vendas-que-contam';
import { paraCentavos } from '../../util/dinheiro';
import { lerDiasEspeciais } from '../cardapio/dias-especiais';
import { CLIENTE_DA_TV } from '../integracao-api/catalogo-integracao';
import { envioDa99ParaTela } from '../integracoes/food99/food99-envios';
import { envioParaTela } from '../orzuni/envios-do-alvo';
import { combosQueLevam } from '../seguranca-alimentos/combos-do-prato';
import { ehAplicativo, O, type Aplicativo } from './achado';
import { linhas, sqlInstante, uuids, type Executor } from './comum';
import type { VendasDoProduto } from './linha-do-achado';
import { aberturaAgora, chaveDoEnvio, DIAS_ANTES_DO_FERIADO, type AppDeEntrega, type Envio, type ProdutoNoRegem, type RelogioDaLoja } from './perceber';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O REGEM SABE DA LOJA, para comparar com o que os aplicativos mostram: o cadastro, o estoque, as pausas, as filas de envio, o horário e
// as vendas. Só leitura, uma consulta para cada coisa, e tudo pela conexão de quem chama (V136).

/** A pausa do Regem leva alguns minutos para sair do aplicativo depois de acabar. */
const DEPOIS_DA_PAUSA_MS = 5 * 60_000;
/** As vendas da tela: os últimos 30 dias, com hoje. */
export const DIAS_DE_VENDA = 30;

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

/** Quanto cada produto vendeu em 30 dias, pela conta guardada. */
export type VendasDaLoja = ReadonlyMap<string, VendasDoProduto>;

/** Os produtos que esta loja vende: os dela e os da rede. */
export async function lerProdutos(ex: Executor, tenantId: string, lojaId: string, vendas: VendasDaLoja): Promise<Map<string, ProdutoNoRegem>> {
  const fora = await produtosForaDeVenda(ex, tenantId, lojaId);
  // O combo que leva um prato tirado de venda também não se vende. Ele não tem pausa dele: a hora é a do prato que saiu.
  const combos = fora.size ? await combosQueLevam(ex, tenantId, [...fora]) : [];
  for (const c of combos) fora.add(c.id);
  const lidos = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.nome, coalesce(p.ativo, true) as ativo, (coalesce(p.pausado_estoque, false) or coalesce(pe.pausado, false)) as esgotado,
             ${sqlInstante(sql`pe.updated_at`)} as estoque_em, ${sqlInstante(sql`greatest(p.updated_at, pe.updated_at)`)} as mexido_em,
             coalesce(p.canais_pausados, '[]'::jsonb) as canais, coalesce(btrim(p.codigo), '') <> '' as tem_codigo, coalesce(p.no_ifood, false) as no_ifood, coalesce(p.na_99, false) as na_99,
             coalesce(btrim(p.imagem_ref), '') <> '' as tem_foto
        from produto p
        left join produto_pausa_estoque pe on pe.produto_id = p.id and pe.unidade_id = ${lojaId}::uuid and pe.tenant_id = p.tenant_id and pe.deleted_at is null
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and (p.unidade_id = ${lojaId}::uuid or p.unidade_id is null)`),
  );
  const estoqueEm = new Map(lidos.map((l) => [l.id, l.estoque_em as string | null]));
  const saiuEm = new Map<string, string>();
  for (const c of combos) {
    const em = estoqueEm.get(c.de);
    if (em && em > (saiuEm.get(c.id) ?? '')) saiuEm.set(c.id, em);
  }
  const canaisDe = (l: any): Aplicativo[] => (Array.isArray(l.canais) ? l.canais.filter(ehAplicativo) : []);
  const desde = await desdeQuandoPausado(ex, tenantId, lidos.filter((l) => canaisDe(l).length).map((l) => l.id));
  return new Map(
    lidos.map((l) => [
      l.id,
      {
        id: l.id, nome: l.nome, ativo: l.ativo, esgotado: l.esgotado, estoqueMudouEm: saiuEm.get(l.id) ?? l.estoque_em ?? null, foraDeVenda: fora.has(l.id),
        canais: Object.fromEntries(canaisDe(l).map((c) => [c, desde.get(`${l.id}|${c}`) ?? null])), marcado: { ifood: l.no_ifood && l.tem_codigo, '99food': l.na_99 && l.tem_codigo },
        mexidoEm: l.mexido_em, temFoto: l.tem_foto, vendeu: vendas.get(l.id)?.total ?? 0,
      },
    ]),
  );
}

/** Desde quando cada canal está pausado à mão, pela trilha. A pausa de antes dela não tem hora. */
async function desdeQuandoPausado(ex: Executor, tenantId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const r = await ex.execute(sql`
    select a.entidade_id::text || '|' || (a.detalhe->>'canal') as chave, ${sqlInstante(sql`max(a.created_at)`)} as em
      from audit_log a
     where a.tenant_id = ${tenantId}::uuid and a.tipo = 'cadastro' and a.acao = 'pausou_produto_no_canal' and a.entidade_id in (${uuids(ids)})
     group by 1`);
  return new Map(linhas(r).filter((l) => l.chave).map((l) => [l.chave, l.em]));
}

/** `haMs`: há quanto tempo foi marcado ou saiu, pelo relógio do banco, que é quem o carimba (V144). */
export type EnvioLido = Envio & { frase: string | null; haMs: number };
const QUANDO_SAIU = sql.raw(`coalesce(e.enviado_em, e.marcado_em) as quando, extract(epoch from clock_timestamp() - coalesce(e.enviado_em, e.marcado_em))::float8 * 1000 as ha_ms`);
/** O que as filas do iFood e da 99 dizem de cada produto nesta loja: a caminho, feito, ou recusado com a frase. */
export async function lerEnviosDaLoja(ex: Executor, tenantId: string, lojaId: string): Promise<Map<string, EnvioLido>> {
  const m = new Map<string, EnvioLido>();
  const por = (app: AppDeEntrega, l: any, t: { situacao: string; frase: string | null }) => {
    const oQue = l.tipo === 'preco_item' ? 'preco' : l.tipo === 'status_item' ? 'pausa' : 'foto';
    const [indo, foi] = [['na_fila', 'enviando'].includes(t.situacao), ['aplicado', 'sem_mudanca'].includes(t.situacao)];
    const naoTem = t.situacao === 'nao_encontrado' ? `${O[app]} não tem um item com o código deste produto` : `${O[app]} não aceitou a mudança`;
    m.set(chaveDoEnvio(app, l.ref, oQue), { indo, foi, em: iso(l.quando)!, haMs: Number(l.ha_ms), frase: indo || foi ? t.frase : t.frase ?? `${naoTem.charAt(0).toUpperCase()}${naoTem.slice(1)}.` });
  };
  const doIfood = await ex.execute(sql`
    select e.ref_id::text as ref, e.tipo, e.situacao, e.resultado, e.resposta, e.tentativas, e.unidade_id, ${QUANDO_SAIU}
      from orzuni_envio e where e.tenant_id = ${tenantId}::uuid and e.unidade_id = ${lojaId}::uuid and e.tipo in ('preco_item', 'status_item')`);
  for (const l of linhas(doIfood)) por('ifood', l, envioParaTela(l));
  const da99 = await ex.execute(sql`
    select e.ref_id::text as ref, e.tipo, e.situacao, e.resultado, e.resposta, e.tentativas, e.integracao_id, ${QUANDO_SAIU}
      from food99_envio e join integracao i on i.id = e.integracao_id and i.tenant_id = e.tenant_id
     where e.tenant_id = ${tenantId}::uuid and (i.unidade_id is null or i.unidade_id = ${lojaId}::uuid)
       and (e.tipo in ('preco_item', 'status_item') or (e.tipo = 'cadastro_item' and (e.dados->>'foto' = 'true' or e.resposta->>'foto' = 'true')))`);
  for (const l of linhas(da99)) por('99food', l, envioDa99ParaTela(l));
  return m;
}

const NO_REGEM: Record<string, AppDeEntrega> = { ifood: 'ifood', food99: '99food' };
export type Relogio = RelogioDaLoja & {
  /** Quando a última pausa do Regem em cada aplicativo acabou: uma leitura de antes disso ainda mostra a pausa. */
  pausaAcabou: Partial<Record<AppDeEntrega, string>>;
  /** Até quando vai a que está valendo agora. */
  pausaAte: Partial<Record<AppDeEntrega, string>>;
};
/** O horário da semana, os dias especiais em volta de hoje e as pausas do Regem. `diasAntes`: para olhar pedidos que já entraram. */
export async function lerRelogio(ex: Executor, tenantId: string, lojaId: string, agora: Date, diasAntes = 1): Promise<Relogio> {
  const { dia } = agoraEmSaoPaulo(agora);
  const semana = (await horarioDaSemanaDaLoja(ex, tenantId, lojaId)) ?? [];
  const especiais = await lerDiasEspeciais(ex, tenantId, lojaId, somarDias(dia, -diasAntes), somarDias(dia, DIAS_ANTES_DO_FERIADO));
  // "Reabrir agora" apaga o `ate` e deixa a linha: a pausa acabou quando ela mudou. Mudou por outro motivo, só se espera um pouco mais.
  const pausas = linhas(
    await ex.execute(sql`
      select canal, max(ate) as ate, max(coalesce(ate, updated_at)) as fim from pausa_canal
       where tenant_id = ${tenantId}::uuid and canal in ('ifood', 'food99') and (unidade_id is null or unidade_id = ${lojaId}::uuid)
       group by canal`),
  );
  const pausados = new Set<AppDeEntrega>();
  const pausaAcabou: Relogio['pausaAcabou'] = {};
  const pausaAte: Relogio['pausaAte'] = {};
  for (const p of pausas) {
    const [app, saiu] = [NO_REGEM[p.canal], new Date(p.fim).getTime() + DEPOIS_DA_PAUSA_MS];
    if (saiu > agora.getTime()) pausados.add(app);
    else pausaAcabou[app] = new Date(saiu).toISOString();
    const ate = iso(p.ate);
    if (ate && Date.parse(ate) > agora.getTime()) pausaAte[app] = ate;
  }
  return { semana, especiais, pausados, pausaAcabou, pausaAte };
}

const QUEM_LE = { gogem: ['gogem', []], regemboard: [CLIENTE_DA_TV, ['catalogo.disponibilidade.ler']] } as const;
/** A última vez que o totem, ou a TV, desta loja leu o Regem. Nulo: não está ligado, ou nunca leu. */
export async function lerUso(ex: Executor, tenantId: string, lojaId: string, de: keyof typeof QUEM_LE): Promise<string | null> {
  const [cliente, precisa] = QUEM_LE[de];
  const r = await ex.execute(sql`
    select ${sqlInstante(sql`max(t.ultimo_uso_em)`)} as em from integracao_token_loja t
     where t.tenant_id = ${tenantId}::uuid and t.cliente = ${cliente} and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
       and t.escopos @> ${`{${precisa.join(',')}}`}::text[] and (t.unidade_id is null or t.unidade_id = ${lojaId}::uuid)`);
  return linhas(r)[0]?.em ?? null;
}

// ─── As vendas ───────────────────────────────────────────────────────────────

const recorte = (tenantId: string, lojaId: string, de: string, ate: string): RecorteDasVendas => ({ tenantId, unidade: lojaId, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), de, ate) });
/** O totem chega com um nome ou com o outro. */
const LUGAR_DA_VENDA = sql.raw(`case lower(coalesce(pe.canal, '')) when 'ifood' then 'ifood' when '99food' then '99food' when 'totem' then 'gogem' when 'gogem' then 'gogem' end`);

/** Quantos de cada produto saíram nesta loja em 30 dias, no todo e em cada aplicativo, com o preço cobrado lá. Vendas pela régua dos relatórios. */
export async function contarVendas(ex: Executor, tenantId: string, lojaId: string, hoje: string): Promise<Map<string, VendasDoProduto>> {
  const r = await ex.execute(sql`
    with periodo as materialized (select x.comanda_id as id from (${comandasQueContam(recorte(tenantId, lojaId, somarDias(hoje, 1 - DIAS_DE_VENDA), hoje))}) x),
    pedidos as (
      select distinct on (pe.comanda_id) pe.comanda_id, ${LUGAR_DA_VENDA} as lugar
        from periodo p join pedido_externo pe on pe.comanda_id = p.id and pe.tenant_id = ${tenantId}::uuid
       order by pe.comanda_id, pe.criado_em, pe.id)
    select ci.produto_id::text as produto, pd.lugar, sum(ci.quantidade)::float8 as quantidade, sum(ci.quantidade * ci.preco_unitario) as valor
      from periodo p
      join comanda_item ci on ci.comanda_id = p.id and ci.tenant_id = ${tenantId}::uuid
      left join pedidos pd on pd.comanda_id = p.id
     where ci.produto_id is not null
     group by 1, 2`);
  const m = new Map<string, VendasDoProduto>();
  for (const l of linhas(r)) {
    const quantidade = Math.round(Number(l.quantidade));
    if (quantidade <= 0) continue;
    const v = m.get(l.produto) ?? { total: 0, por: {} };
    v.total += quantidade;
    if (ehAplicativo(l.lugar)) v.por[l.lugar] = { quantidade, centavos: Math.round(paraCentavos(l.valor) / quantidade) };
    m.set(l.produto, v);
  }
  return m;
}
/** As vendas como ficam guardadas de um dia para o outro, e a volta. */
export const vendasParaGuardar = (m: ReadonlyMap<string, VendasDoProduto>): Record<string, VendasDoProduto> => Object.fromEntries(m);
export const vendasGuardadas = (dados: unknown): Map<string, VendasDoProduto> =>
  new Map(dados && typeof dados === 'object' && !Array.isArray(dados) ? (Object.entries(dados) as [string, VendasDoProduto][]) : []);

/** Quantas semanas para trás dizem o que é costume, e com quantos dias de venda a conta basta. */
const SEMANAS = 8;
const DIAS_QUE_BASTAM = 3;
/**
 * Quanto o aplicativo costuma vender nesta loja, neste dia da semana, de `das` até `ate`, em centavos. Pela média das últimas 8 semanas,
 * contando desde a primeira venda. Com menos de 3 dias de venda, nulo: não se inventa número.
 */
export async function vendaDeCostume(ex: Executor, tenantId: string, lojaId: string, app: AppDeEntrega, dia: string, das: string, ate: string): Promise<number | null> {
  const r = recorte(tenantId, lojaId, somarDias(dia, -7 * SEMANAS), somarDias(dia, -1));
  const dias = linhas(
    await ex.execute(sql`
      select v.dia, sum(v.fat) as total
        from (select ${noFuso('pe.criado_em')}::date::text as dia, to_char(${noFuso('pe.criado_em')}, 'HH24:MI') as hora, ${faturamentoPedido('pe')} as fat
                from pedido_externo pe where ${pedidoDoCanalConta(r)} and lower(pe.canal) = ${app}) v
       where extract(dow from v.dia::date) = extract(dow from ${dia}::date) and v.hora >= ${das} and v.hora <= ${ate}
       group by v.dia order by v.dia`),
  );
  if (dias.length < DIAS_QUE_BASTAM) return null;
  const semanas = Math.round((Date.parse(`${dia}T12:00:00Z`) - Date.parse(`${dias[0].dia}T12:00:00Z`)) / (7 * 864e5));
  return Math.round(dias.reduce((n, d) => n + paraCentavos(d.total), 0) / Math.max(1, semanas));
}

/** Quantos pedidos do iFood entraram com a loja fechada, pelo horário dela, e acabaram cancelados, em 30 dias. */
export async function pedidosPerdidos(ex: Executor, tenantId: string, lojaId: string, agora: Date): Promise<number> {
  const { dia } = agoraEmSaoPaulo(agora);
  const relogio = await lerRelogio(ex, tenantId, lojaId, agora, DIAS_DE_VENDA + 1);
  const r = await ex.execute(sql`
    select pe.criado_em as em from pedido_externo pe
     where pe.tenant_id = ${tenantId}::uuid and pe.unidade_id = ${lojaId}::uuid and lower(pe.canal) = 'ifood' and pe.status = 'cancelado' and pe.deleted_at is null
       and ${noPeriodoDeDias(sql.raw('pe.criado_em'), somarDias(dia, 1 - DIAS_DE_VENDA), dia)}`);
  return linhas(r).filter((l) => aberturaAgora(relogio, new Date(l.em)) === null).length;
}
