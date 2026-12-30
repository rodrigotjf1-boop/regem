import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { foraDeVendaAqui } from '../../common/fora-de-venda';
import { saldoLoteSql } from '../../common/lotes';
import { SINAL_DO_PAINEL, sqlTemOSinal } from '../../common/passou-mal';
import { semCelularDa99 } from '../../common/telefone-da-99';
import { sqlChaveTelefone, sqlDigitosTelefone } from '../../common/telefone-chave';
import { lerSinais } from '../../common/triagem';
import { comandasQueContam, pedidoDoCanalConta, type RecorteDasVendas } from '../../common/vendas-que-contam';
import { horaDe, relogioDaLoja, type RelogioDaLoja, VIRADA_DO_TURNO_MIN } from '../cozinha/cozinha-contas';
import { lerAmostras, lerRetrato } from '../cozinha/cozinha-dados';
import { diaCurto, diaInteiro } from '../cozinha/cozinha-textos';
import { chaveDePessoa } from '../dados-da-loja/a-pessoa';
import { emMs, instante, linhas, listaPg, type Executor, type LojaDaCozinha } from './alimentos.comum';
import {
  type EntregaDoIngrediente, type FatosDoCaso, type ItemDoPedido, medidasDoTurno, outrosComOMesmo, PASSOS_MARCADOS, type PassoMarcado, type PedidoDoCaso, type QuemFoiChamado, type Relato,
} from './caso-contas';
import { partesDosCombos } from './combos-do-prato';
import { itensCrus, produtosDosItens } from './itens-do-canal';
import { numeroDito } from './pedidos-com-o-prato';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CASO "PASSEI MAL" COMO O BANCO O CONHECE (fase S4, SA-12). Só leitura: o caso é do Atendimento, e nada daqui o muda.
//
//  · O PEDIDO: o que o caso já traz; senão, o de mesmo número; senão, o último que saiu para o mesmo telefone nos três dias antes (o cliente
//    escreve no dia seguinte, e o atendente só liga o pedido em andamento). Os dois últimos são suposição, e a tela diz isso.
//  · O TELEFONE só diz que são a mesma pessoa quando é de uma pessoa: a central do iFood e o número que a 99 empresta são de muitos.
//  · A LOJA é a do caso; sem ela, a do pedido. Sem nenhuma, numa empresa de várias, o que é da cozinha sai escrito como não sabido.
//  · O DIA é o turno, das 05:00 às 05:00: quem pediu à 00:30 comeu da cozinha da véspera.

const DIA_MS = 86_400_000;
/** O pedido de mesmo número é dos últimos dias: o número do Regem recomeça todo dia. */
const DIAS_DO_NUMERO = 7;
/** Sem o pedido no caso, até quando se olha para trás pelo telefone. */
const DIAS_DO_TELEFONE = 3;
/** Os outros casos que podem ser da mesma comida: três dias entre os pedidos, e o tempo que cada um leva para escrever. */
const DIAS_DOS_RELATOS = 10;
const RELATOS_NO_MAXIMO = 60;

export interface CasoLido {
  id: string;
  loja: string | null;
  aberto: boolean;
  canal: string | null;
  cliente: string | null;
  telefone: string | null;
  pedidoId: string | null;
  pedidoNumero: string | null;
  /** O que o caso traz escrito. É dado: vai para a tela e para o papel, nunca para uma IA daqui. */
  mensagem: string | null;
  /** Quando a pessoa escreveu que passou mal, e o robô saiu. */
  em: number;
}
const casoDe = (l: any): CasoLido => {
  const quando = lerSinais(l.sinais).find((s) => s.codigo === SINAL_DO_PAINEL)?.em ?? l.robo;
  const ms = typeof quando === 'string' ? Date.parse(quando) : NaN;
  return {
    id: l.id, loja: l.loja ?? null, aberto: l.status === 'aberto', canal: l.canal ?? null, cliente: String(l.cliente ?? '').trim() || null, telefone: l.telefone ?? null, pedidoId: l.pedido_id ?? null,
    pedidoNumero: String(l.pedido_numero ?? '').trim().replace(/^(?:n[º°o.]*\s*)?#?\s*/i, '').toUpperCase() || null, mensagem: String(l.mensagem ?? '').trim() || null, em: Number.isFinite(ms) ? ms : Number(l.em),
  };
};
const lerCasos = async (ex: Executor, tenantId: string, onde: SQL): Promise<CasoLido[]> =>
  linhas(
    await ex.execute(sql`
      select c.id::text as id, c.unidade_id::text as loja, c.status, c.canal, c.cliente, c.telefone, c.pedido_id::text as pedido_id, c.pedido_numero, c.mensagem, c.sinais, c.detalhe -> 'robo' ->> 'em' as robo,
             ${emMs(sql`c.criado_em`)} as em
        from atendimento_chamado c
       where c.tenant_id = ${tenantId}::uuid and ${sqlTemOSinal(sql`c.sinais`)} and ${onde}
       order by c.criado_em desc, c.id limit ${RELATOS_NO_MAXIMO}`),
  ).map(casoDe);

/** O caso, se é um "passei mal" desta empresa. */
export const lerCaso = async (ex: Executor, tenantId: string, id: string): Promise<CasoLido | null> => (await lerCasos(ex, tenantId, sql`c.id = ${id}::uuid`))[0] ?? null;

// ─── O pedido de cada caso ───────────────────────────────────────────────────

export interface PedidoLido {
  id: string;
  loja: string | null;
  numero: string;
  canal: string | null;
  comanda: string | null;
  itens: any[];
  /** Quando a comida foi feita: a hora do pedido, ou a hora marcada no agendado. */
  em: number;
  pronto: number | null;
  /** O telefone do pedido, quando é da pessoa. */
  telefone: string | null;
  /** Por que o pedido pode não ser este. Nulo: foi o caso que disse. */
  duvida: string | null;
}
const DUVIDA = {
  numero: 'Há mais de um pedido com este número nos últimos dias. Confira com o cliente.',
  telefone: 'É o último pedido deste telefone. Confira com o cliente.',
} as const;

/** O pedido de cada caso. O que não se acha não vem no mapa. */
export async function lerPedidosDosCasos(ex: Executor, tenantId: string, casos: readonly CasoLido[]): Promise<Map<string, PedidoLido>> {
  if (!casos.length) return new Map();
  const T = sql`${tenantId}::uuid`;
  const mesmo = sql`(c.chave is not null and right(${sqlDigitosTelefone(sql`pe.cliente_telefone`)}, 8) = right(c.chave, 8) and ${sqlChaveTelefone(sql`pe.cliente_telefone`)} = c.chave)`;
  const daLoja = sql`(c.loja is null or pe.unidade_id is null or pe.unidade_id = c.loja)`;
  const procura = casos.map((c) => ({
    id: c.id, loja: c.loja, pedido: c.pedidoId, numero: c.pedidoNumero, chave: chaveDePessoa(c.telefone), em: new Date(c.em).toISOString(),
    do_numero: new Date(c.em - DIAS_DO_NUMERO * DIA_MS).toISOString(), do_telefone: new Date(c.em - DIAS_DO_TELEFONE * DIA_MS).toISOString(),
  }));
  const lidos = linhas(
    await ex.execute(sql`
      with casos as (
        select * from jsonb_to_recordset(${JSON.stringify(procura)}::jsonb)
          as c(id uuid, loja uuid, pedido uuid, numero text, chave text, em timestamptz, do_numero timestamptz, do_telefone timestamptz)
      ), achados as (
        select c.id as caso, 1 as como, pe.id, true as mesmo from casos c join pedido_externo pe on pe.id = c.pedido and pe.tenant_id = ${T}
        union all
        select c.id, 2, pe.id, ${mesmo}
          from casos c join pedido_externo pe on pe.tenant_id = ${T} and pe.deleted_at is null and pe.criado_em >= c.do_numero and pe.criado_em <= c.em
           and (pe.numero::text = c.numero or upper(btrim(pe.display_id)) = c.numero) and ${daLoja}
        union all
        select c.id, 3, pe.id, true
          from casos c join pedido_externo pe on pe.tenant_id = ${T} and pe.deleted_at is null and pe.criado_em >= c.do_telefone and pe.criado_em <= c.em
           and pe.status in ('pronto', 'despachado', 'entregue', 'concluido') and ${mesmo} and ${daLoja}
      )
      select distinct on (a.caso) a.caso::text as caso, a.como, a.mesmo, count(*) over (partition by a.caso, a.como) as quantos,
             pe.id::text as id, pe.unidade_id::text as loja, pe.numero, pe.display_id, pe.canal, pe.comanda_id::text as comanda, pe.itens, pe.raw, pe.cliente_telefone as telefone,
             ${emMs(sql`coalesce(pe.agendamento, pe.criado_em)`)} as em, ${emMs(sql`pe.pronto_em`)} as pronto
        from achados a join pedido_externo pe on pe.id = a.id and pe.tenant_id = ${T}
       order by a.caso, a.como, a.mesmo desc, pe.criado_em desc, pe.id`),
  );
  const deles = new Map<string, PedidoLido>();
  for (const l of lidos) {
    const de99 = l.canal === '99food' && semCelularDa99(l.raw);
    // O telefone do outro pedido que a 99 emprestou casa com o de qualquer um: não é o pedido desta pessoa.
    if (l.como === 3 && de99) continue;
    deles.set(l.caso, {
      id: l.id, loja: l.loja ?? null, numero: numeroDito(l.canal, l.display_id, l.numero), canal: l.canal ?? null, comanda: l.comanda ?? null, itens: itensCrus(l.itens), em: Number(l.em),
      pronto: l.pronto === null ? null : Number(l.pronto), telefone: de99 ? null : (l.telefone ?? null),
      duvida: l.como === 1 ? null : l.como === 2 ? (Number(l.quantos) > 1 && !l.mesmo ? DUVIDA.numero : null) : DUVIDA.telefone,
    });
  }
  return deles;
}

// ─── Os itens ────────────────────────────────────────────────────────────────

/** Uma venda, por onde os itens dela se leem: a comanda; sem ela, o que o canal mandou. */
interface Venda {
  id: string;
  comanda: string | null;
  itens: readonly any[];
}
const numeroDe = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 1;
};

/** Os itens de cada venda, cada um com o produto, as partes do combo e os adicionais que são um produto. */
export async function lerItens(ex: Executor, tenantId: string, vendas: readonly Venda[]): Promise<Map<string, ItemDoPedido[]>> {
  const crus = new Map<string, { nome: string; quantidade: number; produtos: string[] }[]>(vendas.map((v) => [v.id, []]));
  const deQuem = new Map<string, string[]>();
  for (const v of vendas) if (v.comanda) deQuem.set(v.comanda, [...(deQuem.get(v.comanda) ?? []), v.id]);
  if (deQuem.size)
    for (const l of linhas(
      await ex.execute(sql`
        select ci.comanda_id::text as comanda, ci.descricao as nome, ci.quantidade::float8 as quantidade, ci.produto_id::text as produto,
               (select jsonb_agg(distinct cc.produto_ref_id) from comanda_item_complemento cc
                 where cc.comanda_item_id = ci.id and cc.tenant_id = ci.tenant_id and cc.produto_ref_id is not null) as escolhas
          from comanda_item ci
         where ci.tenant_id = ${tenantId}::uuid and ci.comanda_id = any(${listaPg([...deQuem.keys()])}::uuid[]) and ci.quantidade > 0
         order by ci.created_at, ci.id`),
    ))
      for (const id of deQuem.get(l.comanda) ?? []) crus.get(id)?.push({ nome: String(l.nome ?? 'Item'), quantidade: Number(l.quantidade), produtos: [l.produto, ...(l.escolhas ?? [])].filter(Boolean) });
  const doCanal = vendas.filter((v) => !v.comanda && v.itens.length);
  if (doCanal.length) {
    const produtosDe = await produtosDosItens(ex, tenantId, doCanal.flatMap((v) => v.itens));
    for (const v of doCanal) for (const i of v.itens) crus.get(v.id)?.push({ nome: String(i.descricao ?? '').trim() || 'Item', quantidade: numeroDe(i.quantidade), produtos: produtosDe(i) });
  }
  const partes = await partesDosCombos(ex, tenantId, [...new Set([...crus.values()].flat().flatMap((i) => i.produtos))]);
  return new Map([...crus].map(([id, itens]) => [id, itens.map((i) => ({ ...i, produtos: [...new Set(i.produtos.flatMap((p) => [p, ...(partes.get(p) ?? [])]))] }))]));
}

// ─── Os casos que podem ser da mesma comida ──────────────────────────────────

/** Este caso e os outros "passei mal" da mesma loja em volta dele, cada um com o pedido e os itens. O primeiro é este. */
export async function lerRelatos(ex: Executor, tenantId: string, caso: CasoLido, loja: string | null, relogio: RelogioDaLoja): Promise<{ relatos: Relato[]; pedido: PedidoLido | null }> {
  const [de, ate] = [instante(caso.em - DIAS_DOS_RELATOS * DIA_MS), instante(caso.em + DIAS_DOS_RELATOS * DIA_MS)];
  const daLoja = loja ? sql`(c.unidade_id = ${loja}::uuid or c.unidade_id is null)` : sql`true`;
  const outros = await lerCasos(ex, tenantId, sql`c.id <> ${caso.id}::uuid and c.criado_em >= ${de} and c.criado_em <= ${ate} and ${daLoja}`);
  const casos = [caso, ...outros];
  const pedidos = await lerPedidosDosCasos(ex, tenantId, casos);
  // O caso sem loja cujo pedido é de outra não é desta cozinha.
  const daqui = casos.filter((c) => c.id === caso.id || !loja || c.loja === loja || !pedidos.get(c.id)?.loja || pedidos.get(c.id)?.loja === loja);
  const itens = await lerItens(ex, tenantId, [...new Map(daqui.flatMap((c) => pedidos.get(c.id) ?? []).map((p) => [p.id, p])).values()]);
  const naTela = (p: PedidoLido): PedidoDoCaso => ({ id: p.id, numero: p.numero, canal: p.canal, dia: relogio.dia(p.em), hora: relogio.hora(p.em), itens: itens.get(p.id) ?? [], duvida: p.duvida });
  return {
    pedido: pedidos.get(caso.id) ?? null,
    relatos: daqui.map((c) => {
      const p = pedidos.get(c.id);
      return { chamadoId: c.id, telefone: c.telefone ?? p?.telefone ?? null, em: c.em, dia: relogio.dia(c.em), hora: relogio.hora(c.em), pedido: p ? naTela(p) : null };
    }),
  };
}

// ─── O que o Regem junta do dia ──────────────────────────────────────────────

/** O turno do pedido: das 05:00 às 05:00. */
export function turnoDe(em: number, relogio: RelogioDaLoja): { dia: string; de: number; ate: number } {
  const dia = relogio.turno(em);
  const virada = horaDe(VIRADA_DO_TURNO_MIN);
  return { dia, de: relogio.instante(dia, virada), ate: relogio.instante(somarDias(dia, 1), virada) };
}

/** Os itens das outras vendas do turno, uma lista por venda: as que contam, as contas ainda abertas e o pedido aceito que não virou venda. */
async function lerOutrasVendas(ex: Executor, tenantId: string, loja: LojaDaCozinha, sozinha: boolean, meu: PedidoLido, de: number, ate: number): Promise<ItemDoPedido[][]> {
  const noTurno = (coluna: string): SQL => sql`(${sql.raw(coluna)} >= ${instante(de)} and ${sql.raw(coluna)} < ${instante(ate)})`;
  const recorte: RecorteDasVendas = { tenantId, unidade: sozinha ? null : loja.id, periodo: noTurno };
  const daLoja = sozinha ? sql`true` : sql`c.unidade_id = ${loja.id}::uuid`;
  const comandas = linhas(
    await ex.execute(sql`
      select x.comanda_id::text as id from (${comandasQueContam(recorte)}) x
      union
      select c.id::text from comanda c where c.tenant_id = ${tenantId}::uuid and c.status = 'aberta' and ${noTurno('c.aberta_em')} and ${daLoja}`),
  )
    .map((l) => String(l.id))
    .filter((id) => id !== meu.comanda);
  const semVenda = linhas(await ex.execute(sql`select pe.id::text as id, pe.itens from pedido_externo pe where ${pedidoDoCanalConta(recorte)} and pe.comanda_id is null and pe.id <> ${meu.id}::uuid`));
  const itens = await lerItens(ex, tenantId, [...comandas.map((id) => ({ id, comanda: id, itens: [] })), ...semVenda.map((p) => ({ id: String(p.id), comanda: null, itens: itensCrus(p.itens) }))]);
  return [...itens.values()];
}

/** O que saiu do estoque neste pedido. O que dura menos vem primeiro. `sobra`: ainda há deste lote na loja. */
async function lerEntregas(ex: Executor, tenantId: string, comanda: string | null): Promise<{ entregas: (EntregaDoIngrediente & { sobra: boolean })[]; semEntrega: string[] }> {
  if (!comanda) return { entregas: [], semEntrega: [] };
  const lidas = linhas(
    await ex.execute(sql`
      select i.nome, l.id::text as lote, nullif(btrim(l.codigo), '') as codigo, to_char(l.entrada, 'YYYY-MM-DD') as entrada, l.validade - l.entrada as dura, f.nome as fornecedor,
             (l.id is not null and not l.esgotado and ${saldoLoteSql('l')} > 0) as sobra
        from movimento_estoque m
        join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id
        left join movimento_lote ml on ml.movimento_id = m.id and ml.tenant_id = m.tenant_id and ml.quantidade > 0
        left join lote l on l.id = ml.lote_id and l.tenant_id = m.tenant_id
        left join recebimento rc on rc.id = l.recebimento_id and rc.tenant_id = l.tenant_id
        left join compra_item ci on ci.id = l.compra_item_id and ci.tenant_id = l.tenant_id
        left join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = ci.tenant_id
        left join fornecedor f on f.id = coalesce(l.fornecedor_id, rc.fornecedor_id, ci.fornecedor_id, cl.fornecedor_id) and f.tenant_id = l.tenant_id
       where m.tenant_id = ${tenantId}::uuid and m.ref_tipo = 'venda' and m.ref_id = ${comanda}::uuid and m.tipo = 'saida' and m.quantidade > 0
       order by l.validade - l.entrada nulls last, i.nome collate "C", l.entrada, l.id`),
  );
  const vistas = new Set<string>();
  const entregas: (EntregaDoIngrediente & { sobra: boolean })[] = [];
  for (const l of lidas) {
    if (!l.lote || vistas.has(l.lote)) continue;
    vistas.add(l.lote);
    entregas.push({ nome: String(l.nome), lote: l.codigo ?? null, recebido: l.entrada ?? null, fornecedor: l.fornecedor ?? null, sobra: l.sobra === true });
  }
  const comEntrega = new Set(entregas.map((e) => e.nome));
  return { entregas, semEntrega: [...new Set(lidas.filter((l) => !l.lote).map((l) => String(l.nome)))].filter((n) => !comEntrega.has(n)) };
}

/** Os produtos do pedido que não dizem do que são feitos: sem ficha, sem insumo e sem partes. */
async function lerSemFicha(ex: Executor, tenantId: string, produtos: readonly string[]): Promise<string[]> {
  if (!produtos.length) return [];
  return linhas(
    await ex.execute(sql`
      select distinct p.nome from produto p
       where p.tenant_id = ${tenantId}::uuid and p.id = any(${listaPg(produtos)}::uuid[]) and p.ficha_id is null and p.item_id is null
         and not exists (select 1 from produto_combo_item ci where ci.tenant_id = p.tenant_id and ci.combo_produto_id = p.id and ci.deleted_at is null)

       order by p.nome`),
  ).map((l) => String(l.nome));
}

const minutosDe = (hora: string): number => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
/** Quanto tempo depois do pedido a comida ainda podia estar sendo feita, quando ninguém marcou o "Pronto". */
const PREPARO_MS = 3_600_000;

/**
 * Quem estava escalado na cozinha enquanto o pedido foi feito. Função que a loja disse que não mexe com a comida fica de fora; a que ninguém
 * respondeu entra com o nome dela ao lado, para a pessoa julgar. Falta e quem estava fora da comida no dia também ficam de fora.
 */
async function lerNaCozinha(ex: Executor, tenantId: string, lojaId: string, relogio: RelogioDaLoja, em: number, pronto: number | null): Promise<string[]> {
  const dia = relogio.dia(em);
  const lidas = linhas(
    await ex.execute(sql`
      select distinct on (c.id) c.id::text as id, btrim(c.nome) as nome, coalesce(btrim(f.nome), '') as funcao, r.mexe, (cfg.responsavel_id is not null and cfg.responsavel_id = c.id) as responde,
             jsonb_agg(jsonb_build_object('dia', to_char(e.data, 'YYYY-MM-DD'), 'de', to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI'),
                                          'ate', to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI'))) over (partition by c.id) as turnos
        from escala_alocacao e
        join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
        join colaborador c on c.id = e.colaborador_id and c.tenant_id = e.tenant_id
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join alimentos_funcao r on r.funcao_id = f.id and r.tenant_id = f.tenant_id
        left join alimentos_config cfg on cfg.unidade_id = e.unidade_id and cfg.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId}::uuid and e.unidade_id = ${lojaId}::uuid and e.data in (${dia}::date, ${somarDias(dia, -1)}::date) and e.status = 'ativa' and e.deleted_at is null
         and e.presenca not like 'falta%'
         and not exists (select 1 from alimentos_fora_da_comida x where x.tenant_id = e.tenant_id and x.colaborador_id = c.id and x.dia = e.data and x.voltou_em is null)
       order by c.id`),
  );
  const fim = Math.max(em + 1, Math.min(pronto ?? em + PREPARO_MS, em + PREPARO_MS));
  const estava = (t: { dia: string; de: string; ate: string }): boolean => {
    const entrou = relogio.instante(t.dia, t.de);
    const saiu = relogio.instante(minutosDe(t.ate) <= minutosDe(t.de) ? somarDias(t.dia, 1) : t.dia, t.ate);
    return entrou < fim && saiu > em;
  };
  return lidas
    .filter((l) => (l.responde || l.mexe !== false) && (l.turnos as any[]).some(estava))
    .map((l) => (l.responde || l.mexe === true || !l.funcao ? String(l.nome) : `${l.nome} (${l.funcao})`))
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Tudo o que o Regem sabe do pedido deste caso e da cozinha naquele turno. `loja` nula: nem o caso nem o pedido dizem de onde são. */
export async function lerFatos(
  ex: Executor, tenantId: string, p: { loja: LojaDaCozinha | null; sozinha: boolean; pedido: PedidoLido | null; naTela: PedidoDoCaso | null; juntos: readonly Relato[]; agora: number },
): Promise<{ fatos: FatosDoCaso; separar: { nome: string; recebido: string | null }[]; pratos: { id: string; nome: string }[]; foraDeVenda: string[] }> {
  const { loja, pedido, naTela, juntos, agora } = p;
  const nada: FatosDoCaso = {
    pedido: naTela, semLoja: !loja, outros: null, juntos, entregas: [], semEntrega: [], semFicha: [], medidas: null, naCozinha: [], amostra: { guarda: false, daquele: [] },
  };
  if (!pedido || !naTela) return { fatos: nada, separar: [], pratos: [], foraDeVenda: [] };
  const produtos = [...new Set(naTela.itens.flatMap((i) => i.produtos))];
  const { entregas, semEntrega } = await lerEntregas(ex, tenantId, pedido.comanda);
  const semFicha = await lerSemFicha(ex, tenantId, produtos);
  const pratos = await lerPratos(ex, tenantId, naTela.itens);
  const fatos: FatosDoCaso = { ...nada, entregas: entregas.map(({ sobra: _sobra, ...e }) => e), semEntrega, semFicha };
  const separar = entregas.filter((e) => e.sobra).map((e) => ({ nome: e.nome, recebido: e.recebido }));
  if (!loja) return { fatos, separar, pratos, foraDeVenda: [] };

  const relogio = relogioDaLoja(loja.fuso);
  const turno = turnoDe(pedido.em, relogio);
  const ate = Math.min(turno.ate, agora + 1);
  fatos.outros = outrosComOMesmo(naTela.itens, await lerOutrasVendas(ex, tenantId, loja, p.sozinha, pedido, turno.de, turno.ate));
  const cozinha = await lerRetrato(ex, tenantId, loja, agora, { de: turno.de, ate });
  const medidas = medidasDoTurno({ em: pedido.em, agora, relogio, dias: cozinha.dias, equipamentos: cozinha.equipamentos });
  fatos.medidas = cozinha.ajustes.ligada || medidas.some((e) => e.medidas.some((m) => m.valor !== null)) ? medidas : null;
  fatos.naCozinha = await lerNaCozinha(ex, tenantId, loja.id, relogio, pedido.em, pedido.pronto);
  const amostras = await lerAmostras(ex, tenantId, loja.id, sql`and a.colhida_em >= ${instante(turno.de)} and a.colhida_em < ${instante(turno.ate)}`);
  fatos.amostra = {
    guarda: cozinha.ajustes.amostra || amostras.length > 0,
    daquele: amostras
      .map((a) => ({
        hora: relogio.hora(a.colhidaEm), gramas: a.gramas, pratos: a.pratos, guardarAte: `${diaCurto(relogio.dia(a.guardarAte))}, às ${relogio.hora(a.guardarAte)}`,
        descartada: a.descartadaEm === null ? null : diaInteiro(relogio.dia(a.descartadaEm)),
      }))
      .reverse(),
  };
  return { fatos, separar, pratos, foraDeVenda: (await foraDeVendaAqui(ex, tenantId, loja.id, pratos.map((x) => x.id))).map((x) => x.nome) };
}

/** Os pratos do pedido que estão no cadastro, na ordem do pedido: é deles o "Tirar de venda". O primeiro produto de cada item é o próprio. */
async function lerPratos(ex: Executor, tenantId: string, itens: readonly ItemDoPedido[]): Promise<{ id: string; nome: string }[]> {
  const ids = [...new Set(itens.flatMap((i) => i.produtos.slice(0, 1)))];
  if (!ids.length) return [];
  const nomes = new Map(
    linhas(await ex.execute(sql`select p.id::text as id, p.nome from produto p where p.tenant_id = ${tenantId}::uuid and p.id = any(${listaPg(ids)}::uuid[]) and p.deleted_at is null`)).map((l) => [
      String(l.id), String(l.nome),
    ]),
  );
  return ids.flatMap((id) => (nomes.has(id) ? [{ id, nome: nomes.get(id) as string }] : []));
}

// ─── O que a loja já fez, e quem foi chamado ─────────────────────────────────

export interface PassoFeito {
  id: string;
  passo: PassoMarcado | 'mais_de_uma';
  em: number;
  quem: string | null;
}
export async function lerPassos(ex: Executor, tenantId: string, casoId: string): Promise<PassoFeito[]> {
  return linhas(
    await ex.execute(sql`
      select p.id::text as id, p.passo, ${emMs(sql`p.feito_em`)} as em, p.feito_por_nome as quem from alimentos_caso_passo p
       where p.tenant_id = ${tenantId}::uuid and p.chamado_id = ${casoId}::uuid and p.desfeito_em is null order by p.ordem`),
  )
    .filter((l) => l.passo === 'mais_de_uma' || (PASSOS_MARCADOS as readonly string[]).includes(l.passo))
    .map((l) => ({ id: String(l.id), passo: l.passo, em: Number(l.em), quem: l.quem ?? null }));
}

/** Quem recebeu o aviso deste caso no WhatsApp: só o que saiu de verdade. */
export async function lerChamados(ex: Executor, tenantId: string, casoId: string, relogio: RelogioDaLoja): Promise<QuemFoiChamado | null> {
  const lidos = linhas(
    await ex.execute(sql`
      select btrim(c.nome) as nome, min(${emMs(sql`a.enviado_em`)})::float8 as em
        from aviso_gestor_whatsapp a join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
       where a.tenant_id = ${tenantId}::uuid and a.chamado_id = ${casoId}::uuid and a.enviado_em is not null
       group by c.id, c.nome order by 2, 1`),
  );
  return lidos.length ? { nomes: lidos.map((l) => String(l.nome)), hora: relogio.hora(Number(lidos[0].em)) } : null;
}
