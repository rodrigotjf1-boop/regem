import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { somarDias } from '../../common/data';
import { juntarTipoDaSangria, SANGRIA_E_GASTO } from '../../common/tipo-de-sangria';
import type { DrizzleDB } from '../../db/drizzle.module';
import { lerAjuste as lerAjusteDasCompras } from '../compras-prontas/compras-ajustes.service';
import { lojasDaEmpresa, type Loja } from '../compras-prontas/compras-prontas.comum';
import { lerEntregas } from '../compras-prontas/entregas/entregas.leitura';
import { lerRascunhos } from '../compras-prontas/rascunhos.banco';
import { lojaOuUnica } from '../contas-a-pagar/conta-agora';
import { linhas, listaPg, type Executor } from '../contas-a-pagar/contas.comum';
import type { ContasLeituraService } from '../contas-a-pagar/contas-leitura.service';
import { categoriaDe, diaNoMes, todoMesDaConta } from '../contas-a-pagar/contas.regras';
import { normalizarNome } from '../contas-a-pagar/quem-recebe';
import { FORA_DE_PAR_DE_ESTORNO } from '../financeiro/financeiro.service';
import { PAGAR_ENTREGADOR } from '../financeiro/sangrias.leitura';
import { lojasNaNuvem } from '../manutencao-nuvem/manutencao-nuvem.comum';
import { lerOrcamentosDePe } from '../manutencao-nuvem/orcamentos/orcamentos-de-pe';
import { passarAoBanco } from '../perfil-cliente/calendario-regra';
import { SEMANAS_DA_MEDIA } from './caixa.regras';
import type { ContaDeTodoMes, ContaParecida, Entrega, GastoDoCaixa, OrcamentoEscolhido, PedidoPronto } from './saidas-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SAI E AINDA NÃO É CONTA, LIDO DO BANCO (CX-4) — as entregas que se repetem, os pedidos que ainda não chegaram, os gastos do caixa, as
// contas de todo mês e o conserto escolhido. Cada peça pela leitura da casa dela. Aqui só se lê: quem soma, e quem tira o que já virou conta,
// é `saidas-do-caixa.ts`. Uma consulta depois da outra.

/** Quanto tempo atrás se procura o último valor de uma conta de todo mês. */
const DIAS_DO_ULTIMO_VALOR = 200;
/** O pedido que atrasou poucos dias ainda deve chegar; o que passou disso ninguém fechou. */
const PEDIDO_ATRASADO = 3;

/** O que não entrou na conta, para a tela dizer. */
export type FicouFora = {
  /** Compra paga com o dinheiro do caixa. A que chega no estoque já conta pela entrega. */
  comprasPeloCaixa: boolean;
  /** Contas que chegaram e esperam a conferência do presidente. */
  aConferir: { quantas: number; centavos: number };
  /** Contas de todo mês que nunca vieram com valor. */
  semValor: string[];
  /** As deste mês que já deviam ter chegado. */
  naoChegaram: string[];
  orcamentosSemDia: string[];
};
export type LidoDoQueSai = {
  entregas: Entrega[]; pedidos: PedidoPronto[]; gastos: GastoDoCaixa[]; todoMes: ContaDeTodoMes[]; orcamentos: OrcamentoEscolhido[]; fora: FicouFora;
};

/** Cada entrega com o que ela custou: o valor da conta que nasceu dela ou, sem conta, o das linhas. Sem vencimento, vale o dia em que foi paga. */
export async function lerAsEntregas(ex: Executor, tenantId: string, lojas: readonly Loja[], desde: string): Promise<Entrega[]> {
  const lidas = await lerEntregas(ex, tenantId, lojas, { desde });
  if (!lidas.length) return [];
  const [origens, documentos, fornecedores] = [lidas.map((e) => e.origem), lidas.map((e) => e.documentoId), lidas.map((e) => e.fornecedorId)].map(listaPg);
  const valores = linhas(
    await ex.execute(sql`
      with conta as (
        select t.origem, t.origem_id as documento, t.fornecedor_id as fornecedor, sum(round(t.valor * 100))::bigint as centavos, min(t.vencimento) as vence, min(p.pagou) as pagou
          from titulo_financeiro t
          left join lateral (
            select min(l.data) as pagou from lancamento_caixa l where l.tenant_id = t.tenant_id and l.titulo_id = t.id and l.tipo = 'saida' and ${FORA_DE_PAR_DE_ESTORNO}
          ) p on true
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado' and t.origem in ('compra', 'recebimento') and t.origem_id = any(${documentos}::uuid[])
         group by 1, 2, 3
      ), item as (
        select 'recebimento' as origem, i.recebimento_id as documento, r.fornecedor_id as fornecedor, sum(round(i.qtd_recebida * i.custo_unitario * 100))::bigint as centavos
          from recebimento_item i join recebimento r on r.id = i.recebimento_id and r.tenant_id = i.tenant_id
         where i.tenant_id = ${tenantId}::uuid and i.recebimento_id = any(${documentos}::uuid[]) group by 1, 2, 3
        union all
        select 'compra', i.lista_id, coalesce(i.fornecedor_id, c.fornecedor_id), sum(round(i.qtd_recebida * i.custo_unitario * 100))::bigint
          from compra_item i join compra_lista c on c.id = i.lista_id and c.tenant_id = i.tenant_id
         where i.tenant_id = ${tenantId}::uuid and i.lista_id = any(${documentos}::uuid[]) group by 1, 2, 3
      )
      select x.n, f.nome, coalesce(conta.centavos, item.centavos, 0) as centavos, coalesce(conta.vence, conta.pagou, r.vencimento)::text as vencimento
        from unnest(${origens}::text[], ${documentos}::uuid[], ${fornecedores}::uuid[]) with ordinality as x(origem, documento, fornecedor, n)
        join fornecedor f on f.id = x.fornecedor and f.tenant_id = ${tenantId}::uuid
        left join conta on conta.origem = x.origem and conta.documento = x.documento and conta.fornecedor = x.fornecedor
        left join item on item.origem = x.origem and item.documento = x.documento and item.fornecedor = x.fornecedor
        left join recebimento r on x.origem = 'recebimento' and r.id = x.documento and r.tenant_id = ${tenantId}::uuid`),
  );
  return valores.map((l) => {
    const e = lidas[Number(l.n) - 1];
    // No pedido, `dia` é o combinado; o que vale é o dia em que foi recebido.
    const dia = (e.origem === 'recebimento' && e.dia) || e.lancada.dia;
    return { lojaId: e.lojaId, fornecedorId: e.fornecedorId, fornecedor: String(l.nome ?? ''), dia, vencimento: l.vencimento ?? null, centavos: Number(l.centavos) };
  });
}

/** Os pedidos mandados que ainda não chegaram, e os que o Regem deixou prontos para mandar. */
async function lerPedidos(ex: Executor, tenantId: string, lojas: readonly Loja[], o: { hoje: string; ate: string }): Promise<PedidoPronto[]> {
  const unica = lojas.length === 1 ? lojas[0].id : null;
  const mandados = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.unidade_id::text as loja, f.id::text as fornecedor, f.nome, c.data_recebimento::text as entrega, c.vencimento::text as vence,
             sum(round(i.quantidade * i.custo_unitario * 100))::bigint as centavos
        from compra_lista c
        join compra_item i on i.lista_id = c.id and i.tenant_id = c.tenant_id
        join fornecedor f on f.id = coalesce(i.fornecedor_id, c.fornecedor_id) and f.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status = 'aberta'
         and c.data_recebimento between ${somarDias(o.hoje, -PEDIDO_ATRASADO)}::date and ${o.ate}::date
       group by c.id, f.id, f.nome having sum(i.quantidade * i.custo_unitario) > 0
       order by c.data_recebimento, c.id, f.id`),
  ).flatMap((l) => {
    const lojaId = l.loja ?? unica;
    return lojaId ? [{ id: `${l.id}:${l.fornecedor}`, lojaId, fornecedorId: l.fornecedor, fornecedor: String(l.nome ?? ''), entrega: l.entrega, centavos: Number(l.centavos), vence: l.vence ?? null }] : [];
  });
  const prontos = comprasProntasLigada() && (await lerAjusteDasCompras(ex, tenantId)).deixarPronto ? await lerRascunhos(ex, tenantId, lojas) : [];
  return [
    ...mandados,
    ...prontos.filter((r) => r.totalCentavos > 0 && r.entregaEm <= o.ate)
      .map((r) => ({ id: r.id, lojaId: r.loja.id, fornecedorId: r.fornecedor.id, fornecedor: r.fornecedor.nome, entrega: r.entregaEm, centavos: r.totalCentavos })),
  ].map((p) => ({ ...p, entrega: p.entrega < o.hoje ? o.hoje : p.entrega }));
}

/** O que saiu do caixa e é gasto: a diária do entregador e a sangria cujo tipo conta como gasto. A guardada só mudou de lugar. */
async function lerGastos(ex: Executor, tenantId: string, hoje: string): Promise<{ gastos: GastoDoCaixa[]; comprasPeloCaixa: boolean }> {
  const lidos = linhas(
    await ex.execute(sql`
      select l.unidade_id::text as loja, coalesce(ts.id::text, 'entregador') as tipo, ts.nome, ts.grupo, l.data::text as dia, sum(round(l.valor * 100))::bigint as centavos
        from lancamento_caixa l ${juntarTipoDaSangria('l')}
       where l.tenant_id = ${tenantId}::uuid and l.tipo = 'saida' and l.data between ${somarDias(hoje, -7 * SEMANAS_DA_MEDIA)}::date and ${hoje}::date
         and (l.categoria = 'pagamento_entregador' or (l.categoria = 'sangria' and ${SANGRIA_E_GASTO})) and ${FORA_DE_PAR_DE_ESTORNO}
       group by 1, 2, 3, 4, 5 order by 5, 2, 1`),
  );
  const ehCompraDeLoja = (l: any): boolean => normalizarNome(l.grupo) === 'compras';
  return {
    gastos: lidos.filter((l) => !ehCompraDeLoja(l)).map((l) => ({ lojaId: l.loja ?? null, tipoId: l.tipo, nome: l.nome ?? PAGAR_ENTREGADOR, dia: l.dia, centavos: Number(l.centavos) })),
    comprasPeloCaixa: lidos.some(ehCompraDeLoja),
  };
}

type DeTodoMes = Pick<LidoDoQueSai, 'todoMes'> & Pick<FicouFora, 'aConferir' | 'semValor' | 'naoChegaram'>;
/** As contas de todo mês que ainda não são conta. A que se repete em Contas a pagar já vem de lá. */
async function lerTodoMes(
  ex: Executor, contas: Pick<ContasLeituraService, 'deTodoMes' | 'chegadasDeTodoMes'>, tenantId: string, lojas: readonly Loja[], o: { hoje: string; ate: string },
): Promise<DeTodoMes> {
  const r: DeTodoMes = { todoMes: [], aConferir: { quantas: 0, centavos: 0 }, semValor: [], naoChegaram: [] };
  if (!contasConferidasLigada()) return r;
  const mensais = await contas.deTodoMes(tenantId, lojas.map((l) => l.id));
  const { repetem } = await contas.chegadasDeTodoMes(tenantId, [...lojas], mensais);
  const lancadas = linhas(
    await ex.execute(sql`
      select ${lojaOuUnica(sql`t.unidade_id`, tenantId)}::text as loja, t.categoria, t.descricao, f.nome as fornecedor, t.vencimento::text as vence, round(t.valor * 100)::bigint as centavos,
             c.todo_mes_id::text as "todoMesId"
        from titulo_financeiro t
        left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
        left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
       where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado' and coalesce(t.origem, 'manual') not in ('recebimento', 'compra')
         and t.vencimento between ${somarDias(o.hoje, -DIAS_DO_ULTIMO_VALOR)}::date and ${o.ate}::date
       order by t.vencimento desc, t.id`),
  ).map((l) => ({ dela: todoMesDaConta({ todoMesId: l.todoMesId, lojaId: l.loja, categoria: categoriaDe(l.categoria), textos: [l.fornecedor, l.descricao] }, mensais)?.id, dia: String(l.vence), centavos: Number(l.centavos) }));
  const esperam = linhas(
    await ex.execute(sql`
      select c.situacao, c.todo_mes_id::text as "todoMesId", c.vencimento::text as vence, coalesce(c.valor_centavos, 0) as centavos
        from conta_pagar c where c.tenant_id = ${tenantId}::uuid and c.situacao in ('segurada', 'conferir') and (c.vencimento is null or c.vencimento <= ${o.ate}::date)`),
  ).map((l) => ({ ...l, centavos: Number(l.centavos) }));

  const contadas = new Set<any>();
  for (const m of mensais.filter((x) => !repetem.has(x.id))) {
    const nome = lojas.length > 1 ? `${m.nome} (${lojas.find((l) => l.id === m.unidadeId)?.nome ?? ''})` : m.nome;
    const dela = lancadas.filter((l) => l.dela === m.id);
    // A que chegou e só espera a conferência vale pelo valor e pelo dia dela. A segurada pode ser golpe: fica fora.
    const chegou = esperam.filter((c) => c.todoMesId === m.id && c.situacao === 'conferir' && c.vence && c.centavos > 0);
    const ultima = dela.find((l) => l.centavos > 0) ?? (chegou[0] && { dia: String(chegou[0].vence), centavos: chegou[0].centavos });
    if (!ultima) {
      r.semValor.push(nome);
      continue;
    }
    chegou.forEach((c) => contadas.add(c));
    const [jaTem, dia] = [new Set(dela.map((l) => l.dia.slice(0, 7))), m.dia ?? Number(ultima.dia.slice(8))];
    const esteMes = o.hoje.slice(0, 7);
    if (!jaTem.has(esteMes) && !chegou.some((c) => c.vence.startsWith(esteMes)) && passarAoBanco(diaNoMes(esteMes, dia)) < o.hoje) r.naoChegaram.push(nome);
    r.todoMes.push({ id: m.id, lojaId: m.unidadeId, nome, dia, centavos: ultima.centavos, jaTem, chegou: new Map(chegou.map((c) => [c.vence.slice(0, 7), { dia: c.vence, centavos: c.centavos }])) });
  }
  const fora = esperam.filter((c) => !contadas.has(c));
  return { ...r, aConferir: { quantas: fora.length, centavos: fora.reduce((s, c) => s + c.centavos, 0) } };
}

/** O conserto que a loja já escolheu fazer, com o preço e o dia que a empresa deu. Sem o dia, não há onde pôr. */
async function lerOrcamentos(ex: Executor, tenantId: string, hoje: string, agora: Date): Promise<{ orcamentos: OrcamentoEscolhido[]; semDia: string[] }> {
  const escolhidos = (await lerOrcamentosDePe(ex, tenantId, await lojasNaNuvem(ex, { tenantId, categoria: 'presidente' }, null, agora.getTime()))).flatMap(({ o }) => {
    const e = o.empresas.find((x) => x.escolhidaEm !== null);
    return e?.precoCentavos ? [{ id: o.id, lojaId: o.lojaId, nome: e.nome, dia: e.vemEm, centavos: e.precoCentavos, fornecedorId: e.fornecedorId }] : [];
  });
  return {
    orcamentos: escolhidos.flatMap((x) => (x.dia && x.dia >= hoje ? [{ ...x, dia: x.dia }] : [])),
    semDia: escolhidos.filter((x) => !x.dia || x.dia < hoje).map((x) => x.nome),
  };
}

/** As contas lançadas do período, também as pagas, com o que diz de quem elas são: a do contrato que já está ali não se prevê de novo. */
export async function lerParecidas(ex: Executor, tenantId: string, o: { hoje: string; ate: string }): Promise<ContaParecida[]> {
  return linhas(
    await ex.execute(sql`
      select ${lojaOuUnica(sql`t.unidade_id`, tenantId)}::text as loja, t.fornecedor_id::text as fornecedor, f.nome, t.categoria, t.descricao, t.vencimento::text as dia, round(t.valor * 100)::bigint as centavos
        from titulo_financeiro t left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
       where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado' and t.vencimento between ${somarDias(o.hoje, -31)}::date and ${somarDias(o.ate, 31)}::date
       order by t.vencimento, t.id`),
  ).map((l) => ({ lojaId: l.loja ?? null, fornecedorId: l.fornecedor ?? null, textos: [l.categoria ?? null, l.descricao ?? null, l.nome ?? null], dia: String(l.dia), centavos: Number(l.centavos) }));
}

export async function lerOQueSai(
  db: DrizzleDB, contas: Pick<ContasLeituraService, 'deTodoMes' | 'chegadasDeTodoMes'>, tenantId: string, o: { hoje: string; ate: string; agora: Date },
): Promise<LidoDoQueSai> {
  const lojas = await lojasDaEmpresa(db, tenantId);
  const entregas = await lerAsEntregas(db, tenantId, lojas, somarDias(o.hoje, -7 * SEMANAS_DA_MEDIA));
  const pedidos = await lerPedidos(db, tenantId, lojas, o);
  const { gastos, comprasPeloCaixa } = await lerGastos(db, tenantId, o.hoje);
  const { todoMes, ...faltas } = await lerTodoMes(db, contas, tenantId, lojas, o);
  const { orcamentos, semDia } = await lerOrcamentos(db, tenantId, o.hoje, o.agora);
  return { entregas, pedidos, gastos, todoMes, orcamentos, fora: { comprasPeloCaixa, ...faltas, orcamentosSemDia: semDia } };
}
