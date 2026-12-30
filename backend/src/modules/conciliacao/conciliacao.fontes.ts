import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { pedidoVale } from '../../common/faturamento';
import { noFuso, noPeriodoAte, noPeriodoDeDias } from '../../common/fuso-sql';
import { GATEWAYS_DO_PIX } from '../../common/prazo-estorno-pix';
import { juntarTipoDaSangria, SANGRIA_E_GASTO } from '../../common/tipo-de-sangria';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { sqlVendasPorForma } from '../../common/vendas-por-forma';
import { paraCentavos } from '../../util/dinheiro';
import { grupoDaForma } from '../delivery/acerto-entregador';
import { PARTES_DO_REPASSE, type ChaveDaParte } from '../integracoes/food99/food99-repasses.regras';
import { dma } from './conciliacao.textos';
import {
  avaliar,
  juntarTrechos,
  mesDe,
  mesEmQueAparece,
  primeiroDiaDoMes,
  segundaDe,
  ultimoDiaDoMes,
  type AjusteDePe,
  type Contexto,
  type ItemDoFechado,
  type Linha,
  type MarcaDaPessoa,
  type Recebivel,
  type TaxaCombinada,
  type Trecho,
} from './conciliacao.regras';
import {
  JANELA_DA_VENDA,
  montar,
  semDono,
  semVenda,
  type Dados,
  type Informado,
  type ItemInformado,
  type Lancamento,
  type Linha99,
  type Loja,
  type Montado,
  type Semana99,
  type SomaDoDia,
  type VendaPorCanal,
  type VendaPorForma,
} from './conciliacao.montagem';

// AS CONSULTAS DA CONCILIAÇÃO: um número fixo delas por mês, todas da empresa inteira e com a empresa no `where` (V130). A loja se
// filtra depois, na linha pronta. Quem chama escolhe o executor: o retrato de leitura ou a transação da decisão, em sequência (V136).
// A venda vem das mesmas consultas dos relatórios (`vendas-por-forma.ts` e `vendas-que-contam.ts`): nada aqui soma venda de outro jeito.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Executor {
  execute: (q: SQL) => Promise<any>;
}

export const linhasDe = (r: any): any[] => r?.rows ?? r ?? [];
const inteiro = (v: unknown): number => Number(v ?? 0);
const uuids = (xs: readonly string[]): SQL => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
const textos = (xs: readonly string[]): SQL => sql.join(xs.map((x) => sql`${x}`), sql`, `);
const instante = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
const diaDoInstante = (v: unknown): string => dataNoFuso(new Date(v as string));
export const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EH_EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

/** O dia da operação de uma coluna de instante, como texto AAAA-MM-DD. */
const diaDe = (coluna: string): SQL => sql`${noFuso(coluna)}::date::text`;
const nosDias = (coluna: string, de: string, ate: string): SQL => noPeriodoDeDias(sql.raw(coluna), de, ate);

/** O pedido pago no Pix do cardápio (`pagoNoPixOnline`, em SQL), sobre o apelido `pe`. */
export const PAGO_NO_PIX: SQL = sql`pe.pago and pe.status_pagamento = 'aprovado' and pe.gateway_payment_id is not null
  and pe.gateway_provider in (${textos(GATEWAYS_DO_PIX)}) and pe.sinal_status is null`;

/** O número do pedido que a loja conhece. */
const NUMERO_DO_PEDIDO: SQL = sql`coalesce(nullif(pe.display_id, ''), pe.numero::text)`;

// ── os ajustes da empresa ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AjustesDaEmpresa {
  diasDeEspera: 3 | 5 | 7;
  avisoMinimoCentavos: 100 | 500 | 2000;
  lembrarExtrato: 'segunda' | 'todo_dia_util' | 'nao';
  avisarNaoCaiu: boolean;
  avisarTaxa: boolean;
  avisarGolpe: boolean;
  avisarMesBateu: boolean;
  resumoContadora: boolean;
  lembrarFecharDia: 5 | 10 | null;
}

/** O que vale sem linha gravada: os mesmos padrões da tabela. */
export const AJUSTES_DE_FABRICA: AjustesDaEmpresa = {
  diasDeEspera: 5,
  avisoMinimoCentavos: 500,
  lembrarExtrato: 'segunda',
  avisarNaoCaiu: true,
  avisarTaxa: true,
  avisarGolpe: true,
  avisarMesBateu: true,
  resumoContadora: false,
  lembrarFecharDia: 5,
};

export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesDaEmpresa> {
  const c = linhasDe(await ex.execute(sql`select * from conciliacao_config where tenant_id = ${tenantId}`))[0];
  if (!c) return { ...AJUSTES_DE_FABRICA };
  return {
    diasDeEspera: inteiro(c.dias_de_espera) as 3 | 5 | 7,
    avisoMinimoCentavos: inteiro(c.aviso_minimo_centavos) as 100 | 500 | 2000,
    lembrarExtrato: c.lembrar_extrato,
    avisarNaoCaiu: !!c.avisar_nao_caiu,
    avisarTaxa: !!c.avisar_taxa,
    avisarGolpe: !!c.avisar_golpe,
    avisarMesBateu: !!c.avisar_mes_bateu,
    resumoContadora: !!c.resumo_contadora,
    lembrarFecharDia: c.lembrar_fechar_dia === null ? null : (inteiro(c.lembrar_fechar_dia) as 5 | 10),
  };
}

/** O endereço que o presidente confirmou com o PIN, para onde o resumo do mês fechado vai. Com o resumo desligado, nenhum. */
export async function lerResumoVaiPara(ex: Executor, tenantId: string): Promise<string | null> {
  return linhasDe(await ex.execute(sql`select resumo_email from conciliacao_config where tenant_id = ${tenantId} and resumo_contadora`))[0]?.resumo_email ?? null;
}

/** Quem cuida da contabilidade: o contador ativo mais novo, o mesmo cadastro do ponto e do desligamento. O e-mail que não serve é nulo. */
export async function lerContador(ex: Executor, tenantId: string): Promise<{ nome: string; email: string | null } | null> {
  const c = linhasDe(await ex.execute(sql`select nome, email from contador where tenant_id = ${tenantId} and ativo order by created_at desc, id limit 1`))[0];
  if (!c) return null;
  const email = String(c.email ?? '').trim();
  return { nome: String(c.nome ?? '').trim(), email: EH_EMAIL.test(email) ? email : null };
}

// ── as lojas, o extrato e o que já foi decidido ─────────────────────────────────────────────────────────────────────────────────

export async function lerLojas(ex: Executor, tenantId: string): Promise<Loja[]> {
  const r = await ex.execute(sql`select id::text as id, nome, deleted_at is null as ativa from unidade where tenant_id = ${tenantId} order by nome, id`);
  return linhasDe(r).map((l) => ({ id: l.id as string, nome: String(l.nome ?? 'Loja'), ativa: !!l.ativa }));
}

/**
 * Os dias que o extrato de cada loja cobre. O arquivo com um trecho sem lançamento em dia que a loja vendeu (o "buraco" de Banco e
 * repasses) não cobre esse trecho: ali não se sabe.
 */
export async function lerTrechos(ex: Executor, tenantId: string): Promise<Map<string, Trecho[]>> {
  const r = await ex.execute(sql`
    select unidade_id::text as loja, periodo_de::text as de, periodo_ate::text as ate, buraco_de::text as buraco_de, buraco_ate::text as buraco_ate
      from banco_importacao
     where tenant_id = ${tenantId} and periodo_de is not null and periodo_ate is not null`);
  const porLoja = new Map<string, { de: string; ate: string }[]>();
  for (const i of linhasDe(r)) {
    const partes = i.buraco_de && i.buraco_ate ? [{ de: i.de, ate: somarDias(i.buraco_de, -1) }, { de: somarDias(i.buraco_ate, 1), ate: i.ate }] : [{ de: i.de, ate: i.ate }];
    porLoja.set(i.loja, [...(porLoja.get(i.loja) ?? []), ...partes]);
  }
  return new Map([...porLoja].map(([loja, partes]) => [loja, juntarTrechos(partes)]));
}

const COLUNAS_DO_LANCAMENTO = sql`l.id::text as id, l.unidade_id::text as loja, c.final, l.data::text as dia, l.valor_centavos, l.descricao, l.fonte, l.situacao, l.tipo`;
const lancamentoDe = (l: any): Lancamento => ({
  id: l.id,
  unidadeId: l.loja ?? null,
  conta: l.final ?? null,
  dia: l.dia,
  centavos: inteiro(l.valor_centavos),
  descricao: String(l.descricao ?? ''),
  fonte: l.fonte,
  situacao: l.situacao,
  tipo: l.tipo ?? null,
});

/**
 * Os créditos de `de` a `ate`, mais os lançamentos que alguém já apontou (o débito do golpe é um deles). A linha que o banco retificou não
 * vale mais, e a "esperada" ainda não caiu.
 */
async function lerLancamentos(ex: Executor, tenantId: string, de: string, ate: string, citados: readonly string[]): Promise<Lancamento[]> {
  const r = await ex.execute(sql`
    select ${COLUNAS_DO_LANCAMENTO}
      from banco_lancamento l
      join banco_conta c on c.id = l.conta_id and c.tenant_id = l.tenant_id
     where l.tenant_id = ${tenantId} and l.retificado_em is null and l.situacao <> 'esperado'
       and ((l.valor_centavos > 0 and l.data between ${de}::date and ${ate}::date)
            ${citados.length ? sql`or l.id in (${uuids(citados)})` : sql``})
     order by l.data, l.id`);
  return linhasDe(r).map(lancamentoDe);
}

/** Um lançamento do extrato. Quem vai gravar o trava: a decisão que o usa espera a outra acabar. O retrato de leitura só lê. */
export async function lerLancamento(ex: Executor, tenantId: string, id: string, travar: boolean): Promise<Lancamento | null> {
  const r = await ex.execute(sql`
    select ${COLUNAS_DO_LANCAMENTO}
      from banco_lancamento l
      join banco_conta c on c.id = l.conta_id and c.tenant_id = l.tenant_id
     where l.id = ${id}::uuid and l.tenant_id = ${tenantId} and l.retificado_em is null and l.situacao <> 'esperado'
     ${travar ? sql`for update of l` : sql``}`);
  const l = linhasDe(r)[0];
  return l ? lancamentoDe(l) : null;
}

/** As saídas do extrato com estes valores, ainda livres: a devolução de um Pix pode ser uma delas. */
export async function lerSaidas(ex: Executor, tenantId: string, valores: readonly number[]): Promise<Lancamento[]> {
  if (!valores.length) return [];
  const r = await ex.execute(sql`
    select ${COLUNAS_DO_LANCAMENTO}
      from banco_lancamento l
      join banco_conta c on c.id = l.conta_id and c.tenant_id = l.tenant_id
     where l.tenant_id = ${tenantId} and l.retificado_em is null and l.situacao not in ('casado', 'nao_e_da_loja', 'esperado')
       and l.valor_centavos in (${sql.join([...new Set(valores)].map((v) => sql`${-v}::bigint`), sql`, `)})
     order by l.data, l.id
     limit 200`);
  return linhasDe(r).map(lancamentoDe);
}

interface Decidido {
  casamentos: { chave: string; lancamentoId: string; dia: string | null }[];
  ajustes: Map<string, AjusteDePe[]>;
  marcas: Map<string, MarcaDaPessoa[]>;
}

const juntar = <T>(m: Map<string, T[]>, k: string, x: T) => m.set(k, [...(m.get(k) ?? []), x]);

/** O que a pessoa decidiu e está de pé. A ordem é a da gravação, com o id no fim (V168). */
async function lerDecidido(ex: Executor, tenantId: string): Promise<Decidido> {
  const casamentos = linhasDe(
    await ex.execute(sql`
      select k.chave, k.lancamento_id::text as lancamento_id, l.data::text as dia
        from conciliacao_casamento k
        left join banco_lancamento l on l.id = k.lancamento_id and l.tenant_id = k.tenant_id
       where k.tenant_id = ${tenantId} and k.desfeito_em is null
       order by k.criado_em, k.id`),
  ).map((c) => ({ chave: c.chave as string, lancamentoId: c.lancamento_id as string, dia: (c.dia as string | null) ?? null }));
  const ajustes = new Map<string, AjusteDePe[]>();
  for (const a of linhasDe(
    await ex.execute(sql`
      select id::text as id, chave, tipo, valor_centavos, motivo, criado_em, criado_por_nome
        from conciliacao_ajuste
       where tenant_id = ${tenantId} and tipo <> 'estorno' and estornado_em is null
       order by criado_em, id`),
  ))
    juntar(ajustes, a.chave, { id: a.id, tipo: a.tipo, centavos: inteiro(a.valor_centavos), motivo: a.motivo, dia: diaDoInstante(a.criado_em), por: a.criado_por_nome ?? null });
  const marcas = new Map<string, MarcaDaPessoa[]>();
  for (const m of linhasDe(
    await ex.execute(sql`
      select chave, tipo, dados, criado_em, criado_por_nome
        from conciliacao_marca
       where tenant_id = ${tenantId} and desfeita_em is null
       order by criado_em, id`),
  ))
    juntar(marcas, m.chave, { tipo: m.tipo, em: instante(m.criado_em)!, por: m.criado_por_nome ?? null, dados: m.dados ?? {} });
  return { casamentos, ajustes, marcas };
}

/** O que ficou em cada mês fechado, de seis meses antes a seis depois do pedido: a que mês cada linha e cada crédito já pertencem. */
async function lerFechados(ex: Executor, tenantId: string, mes: string): Promise<Map<string, Map<string, ItemDoFechado>>> {
  const r = await ex.execute(sql`
    select to_char(f.mes, 'YYYY-MM') as mes, i.chave, i.situacao, i.conta, i.lancamentos::text[] as lancamentos
      from conciliacao_fechamento f
      left join conciliacao_fechamento_item i on i.fechamento_id = f.id and i.tenant_id = f.tenant_id
     where f.tenant_id = ${tenantId} and f.reaberto_em is null
       and f.mes between ${primeiroDiaDoMes(mes)}::date - interval '6 months' and ${primeiroDiaDoMes(mes)}::date + interval '6 months'
     order by f.mes, i.chave`);
  const fechados = new Map<string, Map<string, ItemDoFechado>>();
  for (const i of linhasDe(r)) {
    const doMes = fechados.get(i.mes) ?? new Map<string, ItemDoFechado>();
    if (i.chave) doMes.set(i.chave, { chave: i.chave, situacao: i.situacao, conta: !!i.conta, lancamentos: i.lancamentos ?? [] });
    fechados.set(i.mes, doMes);
  }
  return fechados;
}

// ── a venda ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A base do "Por forma" de Relatórios › Vendas, com todas as lojas (`relatorios.service.ts`). */
const baseDoRelatorio = (tenantId: string, de: string, ate: string): SQL => sql`from comanda c
  where c.tenant_id = ${tenantId} and c.status = 'fechada' and ${noPeriodoAte('c.fechada_em', `${de} 00:00:00`, `${somarDias(ate, 1)} 00:00:00`)}`;

async function lerVendasPorForma(ex: Executor, tenantId: string, de: string, ate: string): Promise<VendaPorForma[]> {
  const r = await ex.execute(sqlVendasPorForma(baseDoRelatorio(tenantId, de, ate), true));
  return linhasDe(r).map((v) => ({ unidadeId: v.loja ?? null, dia: v.dia, grupo: grupoDaForma(v.forma), centavos: paraCentavos(v.total) }));
}

const CANAIS_DE_FORA = ['ifood', '99food', 'anotaai'] as const;

export async function lerVendasPorCanal(ex: Executor, tenantId: string, de: string, ate: string): Promise<VendaPorCanal[]> {
  const online = sql`lower(coalesce(c.forma, '')) = 'online'`;
  const r = await ex.execute(sql`
    select v.plataforma, pe.unidade_id::text as loja, ${diaDe('v.quando')} as dia, count(*)::int as pedidos, sum(v.fat) as total,
           count(*) filter (where ${online})::int as pedidos_online, coalesce(sum(v.fat) filter (where ${online}), 0) as total_online
      from (${vendasQueContam({ tenantId, unidade: null, periodo: (coluna) => nosDias(coluna, de, ate) }, 'canal')}) v
      join pedido_externo pe on pe.id = v.pedido_id and pe.tenant_id = ${tenantId}
      left join comanda c on c.id = v.comanda_id and c.tenant_id = ${tenantId}
     where v.plataforma in (${textos(CANAIS_DE_FORA)})
     group by 1, 2, 3
     order by 1, 3, 2`);
  return linhasDe(r).map((v) => ({
    unidadeId: v.loja ?? null,
    dia: v.dia,
    plataforma: v.plataforma,
    centavos: paraCentavos(v.total),
    pedidos: inteiro(v.pedidos),
    onlineCentavos: paraCentavos(v.total_online),
    onlinePedidos: inteiro(v.pedidos_online),
  }));
}

const somaDoDia = (v: any): SomaDoDia => ({ unidadeId: v.loja ?? null, dia: v.dia, centavos: paraCentavos(v.total), n: inteiro(v.n) });

/** Os pedidos pagos no Pix do cardápio que valem. O total já vem sem o item tirado e devolvido; o pedido cancelado voltou inteiro. */
async function lerPixDoCardapio(ex: Executor, tenantId: string, de: string, ate: string): Promise<SomaDoDia[]> {
  const r = await ex.execute(sql`
    select pe.unidade_id::text as loja, ${diaDe('pe.criado_em')} as dia, count(*)::int as n, sum(pe.total) as total
      from pedido_externo pe
     where pe.tenant_id = ${tenantId} and pe.deleted_at is null and ${pedidoVale('pe')} and ${PAGO_NO_PIX} and ${nosDias('pe.criado_em', de, ate)}
     group by 1, 2
     order by 2, 1`);
  return linhasDe(r).map(somaDoDia);
}

/**
 * O dinheiro que saiu do caixa em sangria para ser depositado, sem o que foi estornado. O dia já é o da loja: quem grava o informa. A
 * sangria de um tipo que é GASTO já foi paga em dinheiro (SG-10, mig 640): esperar o depósito dela acusaria falta no banco.
 */
async function lerSangrias(ex: Executor, tenantId: string, de: string, ate: string): Promise<SomaDoDia[]> {
  const r = await ex.execute(sql`
    select l.unidade_id::text as loja, l.data::text as dia, count(*)::int as n, sum(l.valor) as total
      from lancamento_caixa l ${juntarTipoDaSangria('l')}
     where l.tenant_id = ${tenantId} and l.tipo = 'saida' and l.categoria = 'sangria' and lower(coalesce(l.forma, 'dinheiro')) = 'dinheiro'
       and not ${SANGRIA_E_GASTO}
       and l.data between ${de}::date and ${ate}::date
       and not exists (select 1 from lancamento_caixa e where e.estorno_de = l.id and e.tenant_id = l.tenant_id)
     group by 1, 2
     order by 2, 1`);
  return linhasDe(r).map(somaDoDia);
}

/**
 * As vendas com o valor de cada crédito solto, para o "sem venda": as da loja pagas por outra coisa que não dinheiro, cada parte da
 * venda dividida, e o pedido que ainda não virou comanda. O pago on-line não entra: quem recebe é o canal, que paga a semana toda.
 */
async function lerVendasDoValor(ex: Executor, tenantId: string, creditos: readonly Lancamento[]): Promise<{ id: string; unidadeId: string | null; dia: string; centavos: number }[]> {
  if (!creditos.length) return [];
  const dias = creditos.map((c) => c.dia).sort();
  const [de, ate] = [somarDias(dias[0], -JANELA_DA_VENDA.depois), somarDias(dias[dias.length - 1], JANELA_DA_VENDA.antes)];
  const valores = sql.join([...new Set(creditos.map((c) => c.centavos))].map((v) => sql`${v}::bigint`), sql`, `);
  const emCentavos = (coluna: string) => sql`round(${sql.raw(coluna)} * 100)::bigint`;
  const r = await ex.execute(sql`
    select 'c' || c.id::text as id, c.unidade_id::text as loja, ${diaDe('c.fechada_em')} as dia, ${emCentavos('c.total')} as centavos, c.forma
      from comanda c
     where c.tenant_id = ${tenantId} and c.status = 'fechada' and ${nosDias('c.fechada_em', de, ate)} and ${emCentavos('c.total')} in (${valores})
       and not exists (select 1 from comanda_pagamento p where p.comanda_id = c.id)
    union all
    select 'p' || p.id::text, c.unidade_id::text, ${diaDe('c.fechada_em')}, ${emCentavos('p.valor')}, p.forma
      from comanda c
      join comanda_pagamento p on p.comanda_id = c.id
     where c.tenant_id = ${tenantId} and c.status = 'fechada' and ${nosDias('c.fechada_em', de, ate)} and ${emCentavos('p.valor')} in (${valores})
    union all
    select 'e' || pe.id::text, pe.unidade_id::text, ${diaDe('pe.criado_em')}, ${emCentavos('pe.total')}, pe.forma_pagamento
      from pedido_externo pe
     where pe.tenant_id = ${tenantId} and pe.comanda_id is null and ${pedidoVale('pe')} and ${nosDias('pe.criado_em', de, ate)} and ${emCentavos('pe.total')} in (${valores})
     order by dia, id`);
  return linhasDe(r)
    .filter((v) => grupoDaForma(v.forma) !== 'dinheiro' && String(v.forma ?? '').trim().toLowerCase() !== 'online')
    .map((v) => ({ id: v.id, unidadeId: v.loja ?? null, dia: v.dia, centavos: inteiro(v.centavos) }));
}

// ── o que cada um informou ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A coluna da fatura da 99 de cada parte do repasse (o sinal é o da 99: negativo = cobrado da loja). */
const COLUNA_DA_PARTE: Record<ChaveDaParte, string> = {
  vendas: 'refeicao_centavos',
  entrega_cliente: 'entrega_loja_centavos',
  gorjeta: 'gorjeta_centavos',
  promocao_loja: 'promocao_loja_centavos',
  promocao_99: 'promocao_99_centavos',
  entrega_gratis_loja: 'entrega_gratis_loja_centavos',
  entrega_gratis_99: 'entrega_gratis_99_centavos',
  comissao: 'comissao_centavos',
  logistica: 'logistica_centavos',
  taxa_pagamento: 'taxa_pagamento_centavos',
  pedido_minimo: 'pedido_minimo_centavos',
};

/** Os repasses da 99 com o saque de `de` a `ate`, ou já casados com um lançamento de `casadosDe` a `casadosAte`. */
async function lerSemanas99(ex: Executor, tenantId: string, de: string, ate: string, casadosDe: string, casadosAte: string): Promise<Semana99[]> {
  const semanas = linhasDe(
    await ex.execute(sql`
      select s.id::text as id, s.unidade_id::text as loja, s.saque_em::text as saque_em, s.periodo_de::text as de, s.periodo_ate::text as ate,
             s.valor_centavos, coalesce(s.cerc_centavos, 0) as cerc_centavos, s.lido_em,
             case when l.situacao = 'casado' and l.retificado_em is null then s.lancamento_id::text end as lancamento_id
        from repasse_99_semana s
        left join banco_lancamento l on l.id = s.lancamento_id and l.tenant_id = s.tenant_id
       where s.tenant_id = ${tenantId}
         and (s.saque_em between ${de}::date and ${ate}::date or l.data between ${casadosDe}::date and ${casadosAte}::date)
       order by s.saque_em, s.id`),
  );
  if (!semanas.length) return [];
  const somas = sql.join(PARTES_DO_REPASSE.map((p) => sql`coalesce(sum(li.${sql.raw(COLUNA_DA_PARTE[p.chave])}), 0)::bigint as ${sql.raw(p.chave)}`), sql`, `);
  const base = sql`coalesce(sum(li.comissao_base_centavos), 0)::bigint as comissao_base, coalesce(sum(li.comissao_subsidio_centavos), 0)::bigint as comissao_subsidio,
                   coalesce(sum(li.repasse_centavos), 0)::bigint as repasse`;
  // As vendas somadas por entrega e taxa; o estorno e a cobrança, um a um, com o pedido que a loja conhece e se ele ainda vale aqui.
  const r = await ex.execute(sql`
    with dia as (
      select s.id as semana, d ->> 'id' as dia_id
        from repasse_99_semana s, jsonb_array_elements(case when jsonb_typeof(s.dias) = 'array' then s.dias else '[]'::jsonb end) d
       where s.tenant_id = ${tenantId} and s.id in (${uuids(semanas.map((s) => s.id))})
    ), li as (
      select dia.semana, p.*
        from dia join repasse_99_pedido p on p.tenant_id = ${tenantId} and p.dia_pagamento_id = dia.dia_id
    )
    select li.semana::text as semana, li.tipo, li.entrega, li.comissao_taxa, null::text as pedido, null::text as dia, true as vale,
           count(distinct li.pedido_99)::int as pedidos, ${base}, ${somas}
      from li where li.tipo = 1
     group by li.semana, li.tipo, li.entrega, li.comissao_taxa
    union all
    select li.semana::text, li.tipo, li.entrega, li.comissao_taxa, coalesce(max(pe.numero), li.pedido_99), max(${diaDe('li.ocorrido_em')}), coalesce(bool_or(pe.vale), false),
           0, ${base}, ${somas}
      from li
      left join lateral (
        select ${NUMERO_DO_PEDIDO} as numero, ${pedidoVale('pe')} as vale
          from pedido_externo pe
         where pe.tenant_id = ${tenantId} and pe.canal = '99food' and pe.external_id = li.pedido_99
         order by pe.id limit 1
      ) pe on li.tipo <= 4
     where li.tipo <> 1
     group by li.id, li.semana, li.tipo, li.entrega, li.comissao_taxa, li.pedido_99
     order by semana, tipo, pedido nulls first, dia, repasse`);
  const porSemana = new Map<string, { linhas: Linha99[]; pedidos: number }>();
  for (const l of linhasDe(r)) {
    const s = porSemana.get(l.semana) ?? { linhas: [], pedidos: 0 };
    s.pedidos += inteiro(l.pedidos);
    s.linhas.push({
      tipo: inteiro(l.tipo),
      entrega: l.entrega === null ? null : inteiro(l.entrega),
      taxaComissao: l.comissao_taxa === null ? null : inteiro(l.comissao_taxa),
      comissaoBase: inteiro(l.comissao_base),
      comissaoSubsidio: inteiro(l.comissao_subsidio),
      pedido: l.pedido ?? null,
      dia: l.dia ?? null,
      vale: !!l.vale,
      repasse: inteiro(l.repasse),
      partes: Object.fromEntries(PARTES_DO_REPASSE.map((p) => [p.chave, inteiro(l[p.chave])])) as Record<ChaveDaParte, number>,
    });
    porSemana.set(l.semana, s);
  }
  return semanas.map((s) => ({
    id: s.id,
    unidadeId: s.loja ?? null,
    saqueEm: s.saque_em ?? null,
    de: s.de ?? null,
    ate: s.ate ?? null,
    valorCentavos: inteiro(s.valor_centavos),
    cercCentavos: inteiro(s.cerc_centavos),
    lancamentoId: s.lancamento_id ?? null,
    lidoEm: instante(s.lido_em),
    pedidos: porSemana.get(s.id)?.pedidos ?? 0,
    linhas: porSemana.get(s.id)?.linhas ?? [],
  }));
}

/** O que cada canal informou e cai de `de` a `ate`, mais o que a pessoa casou à mão com um crédito de fora desses dias. */
async function lerInformados(ex: Executor, tenantId: string, de: string, ate: string, citados: readonly string[]): Promise<Informado[]> {
  const cabecas = linhasDe(
    await ex.execute(sql`
      select i.id::text as id, i.unidade_id::text as loja, i.canal, i.modalidade, i.quem_cobra, i.periodo_de::text as de, i.periodo_ate::text as ate,
             i.previsto_em::text as previsto, i.pedidos, i.bruto_centavos, i.valor_centavos, i.retido_centavos, i.retido_motivo, i.taxa_centesimos,
             i.partes, i.origem, i.arquivo_nome, i.lido_em
        from conciliacao_informado i
       where i.tenant_id = ${tenantId}
         and (coalesce(i.previsto_em, i.periodo_ate) between ${de}::date and ${ate}::date ${citados.length ? sql`or i.id in (${uuids(citados)})` : sql``})
       order by i.previsto_em, i.id`),
  );
  if (!cabecas.length) return [];
  const itens = new Map<string, ItemInformado[]>();
  // As vendas uma a uma só servem à prova da gaveta: aqui entram os descontos e os ajustes.
  for (const x of linhasDe(
    await ex.execute(sql`
      select x.informado_id::text as informado, x.referencia, x.tipo, x.pedido, x.dia::text as dia, x.valor_centavos, x.texto, x.entregue_em
        from conciliacao_informado_item x
       where x.tenant_id = ${tenantId} and x.tipo <> 'venda' and x.informado_id in (${uuids(cabecas.map((c) => c.id))})
       order by x.dia, x.referencia, x.id`),
  ))
    juntar(itens, x.informado, {
      referencia: x.referencia,
      tipo: x.tipo,
      pedido: x.pedido ?? null,
      dia: x.dia ?? null,
      valorCentavos: inteiro(x.valor_centavos),
      texto: x.texto ?? null,
      entregueEm: instante(x.entregue_em),
    });
  return cabecas.map((i) => ({
    id: i.id,
    unidadeId: i.loja,
    canal: i.canal,
    modalidade: i.modalidade ?? null,
    quemCobra: i.quem_cobra ?? null,
    de: i.de ?? null,
    ate: i.ate ?? null,
    previsto: i.previsto ?? null,
    pedidos: i.pedidos === null ? null : inteiro(i.pedidos),
    brutoCentavos: inteiro(i.bruto_centavos),
    valorCentavos: inteiro(i.valor_centavos),
    retidoCentavos: inteiro(i.retido_centavos),
    retidoMotivo: i.retido_motivo ?? null,
    taxaCentesimos: i.taxa_centesimos === null ? null : inteiro(i.taxa_centesimos),
    partes: Array.isArray(i.partes) ? i.partes.map((p: any) => ({ chave: String(p.chave), rotulo: String(p.rotulo), centavos: inteiro(p.centavos) })) : [],
    origem: i.origem,
    arquivo: i.arquivo_nome ?? null,
    lidoEm: instante(i.lido_em),
    itens: itens.get(i.id) ?? [],
  }));
}

// ── o combinado ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function lerTaxasCombinadas(ex: Executor, tenantId: string): Promise<TaxaCombinada[]> {
  const r = await ex.execute(sql`
    select id::text as id, unidade_id::text as loja, forma, quem_cobra, taxa_centesimos, prazo_dias, vale_desde::text as vale_desde, contrato_nome is not null as tem_contrato
      from taxa_combinada
     where tenant_id = ${tenantId} and substituida_em is null
     order by unidade_id, forma, vale_desde`);
  return linhasDe(r).map((t) => ({
    id: t.id,
    unidadeId: t.loja,
    forma: t.forma,
    quemCobra: t.quem_cobra,
    centesimos: inteiro(t.taxa_centesimos),
    prazoDias: inteiro(t.prazo_dias),
    valeDesde: t.vale_desde,
    temContrato: !!t.tem_contrato,
  }));
}

/** O que a loja salvou em Taxas e margem (mig 407), em centésimos de 1%; sem salvar, não há combinado — o padrão da calculadora não vale. */
export interface TaxaDoMarketplace {
  loja: { comissao: number; pagamento: number };
  app: { comissao: number; pagamento: number };
}
export async function lerTaxasEMargem(ex: Executor, tenantId: string): Promise<Map<string, Partial<Record<'ifood' | '99food', TaxaDoMarketplace>>>> {
  const r = await ex.execute(sql`select unidade_id::text as loja, taxas from catalogo_taxas where tenant_id = ${tenantId}`);
  const centesimos = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null);
  const ler = (x: any): TaxaDoMarketplace | null => {
    const [lc, lp, ac, ap] = [x?.loja?.com, x?.loja?.pag, x?.app?.com, x?.app?.pag].map(centesimos);
    return lc === null || ac === null ? null : { loja: { comissao: lc, pagamento: lp ?? 0 }, app: { comissao: ac, pagamento: ap ?? 0 } };
  };
  return new Map(
    linhasDe(r).map((l) => {
      const de = { ifood: ler(l.taxas?.ifood), '99food': ler(l.taxas?.['99food']) };
      return [l.loja as string, { ...(de.ifood ? { ifood: de.ifood } : {}), ...(de['99food'] ? { '99food': de['99food'] } : {}) }];
    }),
  );
}

// ── o mês ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MesCalculado {
  dados: Dados;
  /** As linhas do mês, avaliadas: de todas as lojas da empresa. */
  linhas: Linha[];
  /** Cada recebível antes dos ajustes da pessoa: o que ficaria se ela casasse um crédito agora. */
  brutos: Map<string, Recebivel>;
  /** Os créditos que não são de nenhum recebível. */
  livres: Lancamento[];
  fechados: Map<string, Map<string, ItemDoFechado>>;
  trechos: Map<string, Trecho[]>;
  margem: Map<string, Partial<Record<'ifood' | '99food', TaxaDoMarketplace>>>;
}

/** Do que se leu às linhas do mês, sem banco. `vendas`: as do mesmo valor dos créditos sem dono (`semDono`). */
export function linhasDoMes(dados: Dados, { recebiveis, livres }: Montado, vendas: Parameters<typeof semVenda>[1], x: Pick<MesCalculado, 'fechados' | 'trechos' | 'margem'>): MesCalculado {
  const fora = semVenda(semDono(livres, dados.mes), vendas, dados.lojas).map((r) => ({ ...r, marcas: dados.marcas.get(r.chave) ?? [] }));
  const todos = [...recebiveis, ...fora];
  const linhas = todos.map((r) => avaliar(r, dados.ajustes.get(r.chave) ?? [], dados.ctx)).filter((l) => mesEmQueAparece(l, x.fechados) === dados.mes);
  return { dados, linhas, brutos: new Map(todos.map((r) => [r.chave, r])), livres, ...x };
}

/** Quanto antes e depois do mês se olha: o repasse da virada cai no mês seguinte, e o vizinho disputa o mesmo crédito. */
const DIAS_DO_EXTRATO = { antes: 45, depois: 10 } as const;
const DIAS_DO_PREVISTO = { antes: 35, depois: 10 } as const;

export async function calcularMes(ex: Executor, tenantId: string, mes: string, hoje: string): Promise<MesCalculado> {
  const [de, ate] = [primeiroDiaDoMes(mes), ultimoDiaDoMes(mes)];
  const config = await lerAjustes(ex, tenantId);
  const lojas = await lerLojas(ex, tenantId);
  const trechos = await lerTrechos(ex, tenantId);
  const decidido = await lerDecidido(ex, tenantId);
  const fechados = await lerFechados(ex, tenantId, mes);
  const taxas = await lerTaxasCombinadas(ex, tenantId);
  const margem = await lerTaxasEMargem(ex, tenantId);

  const ultimoCredito = somarDias(ate, DIAS_DO_EXTRATO.depois);
  const citados = decidido.casamentos.map((c) => c.lancamentoId);
  const lancamentos = await lerLancamentos(ex, tenantId, somarDias(de, -DIAS_DO_EXTRATO.antes), ultimoCredito, citados);

  // O que a pessoa casou com um crédito DESTE mês aparece aqui, por mais antiga que seja a venda: a janela alcança o começo dela.
  const casadosAqui = decidido.casamentos.filter((c) => c.dia && c.dia >= de && c.dia <= ate).map((c) => c.chave);
  const desde = (prefixo: string, padrao: string, dia: (fim: string) => string) =>
    [padrao, ...casadosAqui.filter((k) => k.startsWith(prefixo)).map((k) => dia(k.slice(-10)))].sort()[0];

  const temVale = taxas.some((t) => t.forma === 'vr' || t.forma === 'va');
  const desdeOVale = temVale ? desde('vale:', primeiroDiaDoMes(mesDe(somarDias(de, -62))), (fim) => primeiroDiaDoMes(mesDe(fim))) : de;
  const vendasPorForma = await lerVendasPorForma(ex, tenantId, desdeOVale, ate);
  const vendasPorCanal = await lerVendasPorCanal(ex, tenantId, segundaDe(somarDias(de, -21)), ultimoCredito);
  const pixDoCardapio = await lerPixDoCardapio(ex, tenantId, de, ate);
  const sangrias = await lerSangrias(ex, tenantId, desde('dep:', segundaDe(somarDias(de, -14)), (segunda) => segunda), ultimoCredito);

  const [previstoDe, previstoAte] = [somarDias(de, -DIAS_DO_PREVISTO.antes), somarDias(ate, DIAS_DO_PREVISTO.depois)];
  const semanas99 = await lerSemanas99(ex, tenantId, previstoDe, previstoAte, de, ate);
  const informados = await lerInformados(ex, tenantId, previstoDe, previstoAte, casadosAqui.filter((k) => k.startsWith('inf:')).map((k) => k.slice(4)).filter((id) => EH_UUID.test(id)));

  const ativas = lojas.filter((l) => l.ativa);
  const ctx: Contexto = { diasDeEspera: config.diasDeEspera, trechos: (loja) => trechos.get(loja ?? (ativas.length === 1 ? ativas[0].id : '')) ?? [] };
  const usadosEmOutroMes = new Set([...fechados].filter(([m]) => m !== mes).flatMap(([, itens]) => [...itens.values()].flatMap((i) => i.lancamentos)));
  const dados: Dados = {
    hoje,
    mes,
    lojas,
    ctx,
    lancamentos,
    vendasPorForma,
    vendasPorCanal,
    semanas99,
    comissao99: new Map([...margem].flatMap(([loja, m]) => (m['99food'] ? [[loja, { loja: m['99food'].loja.comissao, app: m['99food'].app.comissao }] as const] : []))),
    pixDoCardapio,
    sangrias,
    informados,
    taxas,
    casamentos: decidido.casamentos,
    ajustes: decidido.ajustes,
    marcas: decidido.marcas,
    usadosEmOutroMes,
  };

  const montado = montar(dados);
  return linhasDoMes(dados, montado, await lerVendasDoValor(ex, tenantId, semDono(montado.livres, mes)), { fechados, trechos, margem });
}

/** O total por forma do mês: a mesma consulta e o mesmo recorte de Relatórios › Vendas. */
export function somarPorForma(vendas: readonly VendaPorForma[], mes: string, serve: (unidadeId: string | null) => boolean): { grupo: string; centavos: number }[] {
  const m = new Map<string, number>();
  for (const v of vendas) if (mesDe(v.dia) === mes && serve(v.unidadeId)) m.set(v.grupo, (m.get(v.grupo) ?? 0) + v.centavos);
  return [...m].map(([grupo, centavos]) => ({ grupo, centavos })).sort((a, b) => b.centavos - a.centavos || (a.grupo < b.grupo ? -1 : 1));
}

// ── a leitura das fontes (a faixa do alto da tela) ──────────────────────────────────────────────────────────────────────────────

export interface LeituraDasFontes {
  contas: { unidadeId: string; loja: string; final: string; ate: string | null; importadoEm: string | null }[];
  '99': { lidoEm: string | null; comErro: boolean } | null;
  /** O que cada canal informou por último, por loja; vazio enquanto ninguém informa (CN-8 e CN-9). */
  informados: { canal: string; unidadeId: string; loja: string; ate: string | null; lidoEm: string | null }[];
}

export async function lerFontes(ex: Executor, tenantId: string, lojas: readonly Loja[]): Promise<LeituraDasFontes> {
  const nome = (id: string) => lojas.find((l) => l.id === id)?.nome ?? 'Loja';
  const contas = linhasDe(
    await ex.execute(sql`
      select c.unidade_id::text as loja, c.final, i.ate, i.importado_em
        from banco_conta c
        left join lateral (select max(x.periodo_ate)::text as ate, max(x.criado_em) as importado_em
                             from banco_importacao x where x.conta_id = c.id and x.tenant_id = c.tenant_id) i on true
       where c.tenant_id = ${tenantId}
       order by c.criado_em, c.id`),
  );
  const da99 = linhasDe(
    await ex.execute(sql`
      select count(i.id)::int as integracoes, max(r.lido_em) as lido_em,
             coalesce(bool_or(r.erro_em is not null and (r.lido_em is null or r.erro_em > r.lido_em)), false) as com_erro
        from integracao i
        left join repasse_99_leitura r on r.integracao_id = i.id and r.tenant_id = i.tenant_id
       where i.tenant_id = ${tenantId} and i.canal = '99food' and i.ativo and coalesce(i.merchant_id, '') <> ''`),
  )[0];
  const informados = linhasDe(
    await ex.execute(sql`
      select canal, unidade_id::text as loja, max(coalesce(periodo_ate, previsto_em))::text as ate, max(lido_em) as lido_em
        from conciliacao_informado
       where tenant_id = ${tenantId}
       group by canal, unidade_id
       order by canal, unidade_id`),
  );
  return {
    contas: contas.map((c) => ({ unidadeId: c.loja, loja: nome(c.loja), final: c.final, ate: c.ate ?? null, importadoEm: instante(c.importado_em) })),
    '99': inteiro(da99?.integracoes) ? { lidoEm: instante(da99.lido_em), comErro: !!da99.com_erro } : null,
    informados: informados.map((i) => ({ canal: i.canal, unidadeId: i.loja, loja: nome(i.loja), ate: i.ate ?? null, lidoEm: instante(i.lido_em) })),
  };
}

// ── a prova da gaveta ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quantas linhas a prova mostra. */
export const TETO_DA_PROVA = 500;

export interface PedidoDaProva {
  pedido: string | null;
  dia: string | null;
  vendaCentavos: number | null;
  /** O que ele somou ao repasse, quando o canal informou por pedido. */
  repasseCentavos: number | null;
  texto: string | null;
}
export interface Prova {
  pedidos: PedidoDaProva[];
  porDia: { dia: string; centavos: number }[];
  /** Há mais do que a prova mostra. */
  temMais: boolean;
}

/** Os pedidos (ou os dias de venda) por trás de um recebível: o que a pessoa leva para conferir ou para mostrar a quem paga. */
export async function lerProva(ex: Executor, tenantId: string, r: Recebivel, dados: Dados): Promise<Prova> {
  const ativas = dados.lojas.filter((l) => l.ativa);
  const daLoja = (coluna: string): SQL => {
    const c = sql.raw(coluna);
    if (!r.unidadeId) return sql`${c} is null`;
    // A venda antiga sem loja é da única loja da empresa — a mesma regra da montagem.
    return ativas.length === 1 && ativas[0].id === r.unidadeId ? sql`(${c} = ${r.unidadeId}::uuid or ${c} is null)` : sql`${c} = ${r.unidadeId}::uuid`;
  };
  const limite = TETO_DA_PROVA + 1;
  const responder = (pedidos: PedidoDaProva[]): Prova => ({ pedidos: pedidos.slice(0, TETO_DA_PROVA), porDia: [], temMais: pedidos.length > TETO_DA_PROVA });
  const leitura = r.extra?.leituraId;

  if (r.canal === '99' && leitura) {
    const q = await ex.execute(sql`
      select coalesce(max(${NUMERO_DO_PEDIDO}), p.pedido_99) as pedido, max(${diaDe('p.ocorrido_em')}) as dia, p.tipo, p.refeicao_centavos, p.repasse_centavos
        from repasse_99_semana s
        cross join lateral jsonb_array_elements(case when jsonb_typeof(s.dias) = 'array' then s.dias else '[]'::jsonb end) d
        join repasse_99_pedido p on p.tenant_id = s.tenant_id and p.dia_pagamento_id = d ->> 'id'
        left join pedido_externo pe on pe.tenant_id = s.tenant_id and pe.canal = '99food' and pe.external_id = p.pedido_99
       where s.tenant_id = ${tenantId} and s.id = ${leitura}::uuid
       group by p.id, p.pedido_99, p.tipo, p.refeicao_centavos, p.repasse_centavos, p.ocorrido_em
       order by p.ocorrido_em, p.id
       limit ${limite}`);
    const oQue = (tipo: number) => (tipo === 1 ? null : tipo <= 4 ? 'estorno' : 'cobrança da 99');
    return responder(linhasDe(q).map((p) => ({ pedido: p.pedido ?? null, dia: p.dia ?? null, vendaCentavos: p.refeicao_centavos === null ? null : inteiro(p.refeicao_centavos), repasseCentavos: inteiro(p.repasse_centavos), texto: oQue(inteiro(p.tipo)) })));
  }
  if (r.extra?.origem && leitura) {
    // A linha de um mês junta vários lotes: a prova é a de todos os que ela paga.
    const lotes = dados.informados.filter((i) => i.canal === r.canal && i.unidadeId === r.unidadeId && i.modalidade === (r.extra!.modalidade ?? null) && !!r.de && !!r.ate && (i.de ?? '') >= r.de && (i.ate ?? '') <= r.ate).map((i) => i.id);
    const q = await ex.execute(sql`
      select x.pedido, x.dia::text as dia, x.tipo, x.bruto_centavos, x.valor_centavos, x.texto
        from conciliacao_informado_item x
       where x.tenant_id = ${tenantId} and x.informado_id in (${uuids([...new Set([leitura, ...lotes])])})
       order by x.dia, x.referencia, x.id
       limit ${limite}`);
    const pedidos = linhasDe(q).map((x) => ({
      pedido: x.pedido ?? null,
      dia: x.dia ?? null,
      vendaCentavos: x.tipo === 'venda' ? inteiro(x.bruto_centavos) : null,
      repasseCentavos: x.tipo === 'venda' ? inteiro(x.valor_centavos) : -inteiro(x.valor_centavos),
      texto: x.texto ?? (x.tipo === 'venda' ? null : x.tipo),
    }));
    if (pedidos.length) return responder(pedidos);
  }
  if (r.extra?.pedidoId) {
    const p = await pedidoDoPix(ex, tenantId, r.extra.pedidoId);
    return responder(p ? [{ pedido: p.pedido, dia: p.pagoEm, vendaCentavos: p.centavos, repasseCentavos: null, texto: p.entregueEm ? `entregue em ${dma(p.entregueEm)}` : null }] : []);
  }
  if (!r.de || !r.ate) return responder([]);

  if (r.canal === 'ifood' || r.canal === '99' || r.canal === 'anota') {
    const plataforma = r.canal === 'ifood' ? 'ifood' : r.canal === '99' ? '99food' : 'anotaai';
    const q = await ex.execute(sql`
      select ${NUMERO_DO_PEDIDO} as pedido, ${diaDe('v.quando')} as dia, v.fat
        from (${vendasQueContam({ tenantId, unidade: null, periodo: (coluna) => nosDias(coluna, r.de!, r.ate!) }, 'canal')}) v
        join pedido_externo pe on pe.id = v.pedido_id and pe.tenant_id = ${tenantId}
        left join comanda c on c.id = v.comanda_id and c.tenant_id = ${tenantId}
       where v.plataforma = ${plataforma} and ${daLoja('pe.unidade_id')} ${r.canal === 'anota' ? sql`and lower(coalesce(c.forma, '')) = 'online'` : sql``}
       order by v.quando, v.pedido_id
       limit ${limite}`);
    return responder(linhasDe(q).map((p) => ({ pedido: p.pedido ?? null, dia: p.dia, vendaCentavos: paraCentavos(p.fat), repasseCentavos: null, texto: null })));
  }
  if (r.canal === 'pix') {
    const q = await ex.execute(sql`
      select ${NUMERO_DO_PEDIDO} as pedido, ${diaDe('pe.criado_em')} as dia, pe.total
        from pedido_externo pe
       where pe.tenant_id = ${tenantId} and pe.deleted_at is null and ${pedidoVale('pe')} and ${PAGO_NO_PIX} and ${daLoja('pe.unidade_id')} and ${nosDias('pe.criado_em', r.de, r.ate)}
       order by pe.criado_em, pe.id
       limit ${limite}`);
    return responder(linhasDe(q).map((p) => ({ pedido: p.pedido ?? null, dia: p.dia, vendaCentavos: paraCentavos(p.total), repasseCentavos: null, texto: null })));
  }

  // A maquininha, o vale e o depósito não têm pedido: o que se confere é o dia. Já está lido.
  const grupos = r.canal === 'vale' ? [r.extra?.modalidade ?? ''] : ['credito', 'debito', 'cartao'];
  const dias = r.canal === 'dep' ? dados.sangrias : dados.vendasPorForma.filter((v) => grupos.includes(v.grupo));
  const porDia = new Map<string, number>();
  for (const v of dias) {
    const loja = v.unidadeId ?? (ativas.length === 1 ? ativas[0].id : null);
    if (loja === r.unidadeId && v.dia >= r.de && v.dia <= r.ate) porDia.set(v.dia, (porDia.get(v.dia) ?? 0) + v.centavos);
  }
  return { pedidos: [], porDia: [...porDia].sort(([a], [b]) => (a < b ? -1 : 1)).map(([dia, centavos]) => ({ dia, centavos })), temMais: false };
}

// ── o Pix que a pessoa marca como devolvido por golpe ───────────────────────────────────────────────────────────────────────────

export interface PedidoDoPix {
  id: string;
  unidadeId: string | null;
  pedido: string | null;
  centavos: number;
  pagoEm: string;
  entregueEm: string | null;
}

const COLUNAS_DO_PIX = sql`pe.id::text as id, pe.unidade_id::text as loja, ${NUMERO_DO_PEDIDO} as pedido, pe.total, ${diaDe('pe.criado_em')} as pago_em,
  ${diaDe('coalesce(pe.entregue_em, pe.concluido_em)')} as entregue_em`;
const pixDe = (p: any): PedidoDoPix => ({ id: p.id, unidadeId: p.loja ?? null, pedido: p.pedido ?? null, centavos: paraCentavos(p.total), pagoEm: p.pago_em, entregueEm: p.entregue_em ?? null });

export async function pedidoDoPix(ex: Executor, tenantId: string, id: string): Promise<PedidoDoPix | null> {
  const r = await ex.execute(sql`select ${COLUNAS_DO_PIX} from pedido_externo pe where pe.id = ${id}::uuid and pe.tenant_id = ${tenantId} and pe.deleted_at is null and ${PAGO_NO_PIX}`);
  const p = linhasDe(r)[0];
  return p ? pixDe(p) : null;
}

/** Os pedidos pagos no Pix do cardápio, para a pessoa achar o que foi devolvido: pelo número ou pelo valor, os mais novos primeiro. */
export async function acharPedidosDoPix(ex: Executor, tenantId: string, unidade: string | null, busca: { numero: string | null; centavos: number | null }, limite: number): Promise<PedidoDoPix[]> {
  const r = await ex.execute(sql`
    select ${COLUNAS_DO_PIX}
      from pedido_externo pe
     where pe.tenant_id = ${tenantId} and pe.deleted_at is null and ${PAGO_NO_PIX} ${unidade ? sql`and pe.unidade_id = ${unidade}::uuid` : sql``}
       and (${busca.numero === null ? sql`false` : sql`pe.display_id = ${busca.numero} or pe.numero::text = ${busca.numero}`}
            or ${busca.centavos === null ? sql`false` : sql`round(pe.total * 100)::bigint = ${busca.centavos}::bigint`})
     order by pe.criado_em desc, pe.id
     limit ${limite}`);
  return linhasDe(r).map(pixDe);
}

/** Quais destes pedidos já estão marcados como devolvidos por golpe. */
export async function golpesMarcados(ex: Executor, tenantId: string, pedidos: readonly string[]): Promise<Set<string>> {
  if (!pedidos.length) return new Set();
  const r = await ex.execute(sql`
    select chave from conciliacao_marca
     where tenant_id = ${tenantId} and tipo = 'golpe' and desfeita_em is null and chave in (${textos(pedidos.map((p) => `golpe:${p}`))})`);
  return new Set(linhasDe(r).map((m) => String(m.chave).slice('golpe:'.length)));
}
