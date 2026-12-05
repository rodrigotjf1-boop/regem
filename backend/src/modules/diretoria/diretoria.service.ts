import { Inject, Injectable } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import {
  comandaEhDeCanal,
  faturamentoComanda,
  faturamentoPedido,
  gorjetaComanda,
  gorjetaPedido,
  pedidoVale,
} from '../../common/faturamento';
import { sqlLojasDoItem, sqlMinimoDaLoja } from '../../common/custo-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */
@Injectable()
export class DiretoriaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async rows(query: SQL): Promise<any[]> {
    const r: any = await this.db.execute(query);
    return r.rows ?? r;
  }

  // Consolida métricas por unidade (mês corrente p/ tarefas e desperdício;
  // snapshot de hoje p/ escala e estoque). Restrito à diretoria.
  async multiunidade(tenantId: string) {
    // O dia e o mês são os da OPERAÇÃO, ditos pelo serviço: o banco da nuvem roda em UTC e, das 21h à meia-noite, o
    // dia dele já é amanhã — no último dia do mês, a Visão C&O zerava três horas antes (ERR-460).
    const hoje = hojeISO();
    const inicioDoMes = `${hoje.slice(0, 8)}01`;
    const unidades = await this.rows(sql`
      select id, nome from unidade
      where tenant_id = ${tenantId} and deleted_at is null order by nome`);

    const tarefas = await this.rows(sql`
      select unidade_id,
             count(*) as total,
             count(*) filter (where estado = 'feita') as feitas
      from tarefa_instancia
      where tenant_id = ${tenantId}
        and data >= ${inicioDoMes}::date and deleted_at is null
      group by unidade_id`);

    const desp = await this.rows(sql`
      select unidade_id, count(*) as total, coalesce(sum(quantidade), 0) as qtd
      from desperdicio
      where tenant_id = ${tenantId}
        and data >= ${inicioDoMes}::date and deleted_at is null
      group by unidade_id`);

    const escala = await this.rows(sql`
      select unidade_id, count(*) as vagas, count(colaborador_id) as preenchidas
      from escala_alocacao
      where tenant_id = ${tenantId} and data = ${hoje}::date and deleted_at is null
      group by unidade_id`);

    const estoque = await this.rows(sql`
      -- POR LOJA (mig 253). Antes agrupava pela loja do INSUMO somando os movimentos de
      -- todas: insumo compartilhado caía na linha "sem loja" e não contava em loja nenhuma,
      -- e o saldo era o das duas juntas. Agora cada insumo é avaliado em cada loja que o usa,
      -- com o saldo dela.
      -- Mínimo DA LOJA (mig 257): o de cada uma, não o do cadastro.
      select u.uid as unidade_id, count(*) as total
        from item_estoque i
        ${sqlLojasDoItem(null)}
        cross join lateral (
          select coalesce(sum(case m.tipo when 'entrada' then m.quantidade
                                  when 'saida'   then -m.quantidade
                                  else m.quantidade end), 0) as saldo
            from movimento_estoque m
           where m.item_id = i.id and m.unidade_id = u.uid
        ) mv
       where i.tenant_id = ${tenantId} and i.deleted_at is null
         and u.uid is not null and mv.saldo < ${sqlMinimoDaLoja}
       group by u.uid`);

    // Faturamento do mês por loja, na definição única (ver `common/faturamento.ts`):
    // balcão + canais, cada um contado uma vez. Antes somava só `comanda.total`, que
    // (a) embutia a gorjeta do garçom como receita e (b) para pedido de canal continha
    // apenas os itens — a taxa de entrega da loja ficava de fora da Visão C&O.
    const vendas = await this.rows(sql`
      select unidade_id,
             coalesce(sum(faturado),0) as faturado,
             coalesce(sum(gorjeta),0)  as gorjeta,
             coalesce(sum(qtd),0)::int as vendas
      from (
        select c.unidade_id,
               ${faturamentoComanda('c')} as faturado,
               ${gorjetaComanda('c')}     as gorjeta,
               1 as qtd
          from comanda c
         where c.tenant_id = ${tenantId} and c.status = 'fechada'
           and c.fechada_em >= ${instanteDe(`${inicioDoMes} 00:00:00`)}
           and not ${comandaEhDeCanal('c')}
        union all
        select pe.unidade_id,
               ${faturamentoPedido('pe')} as faturado,
               ${gorjetaPedido('pe')}     as gorjeta,
               1 as qtd
          from pedido_externo pe
         where pe.tenant_id = ${tenantId} and ${pedidoVale('pe')}
           and pe.criado_em >= ${instanteDe(`${inicioDoMes} 00:00:00`)}
      ) u
      group by unidade_id`);

    // Cada agregado num Map pela loja, montado uma vez (DES-R1-23): antes cada filial era procurada nas cinco listas
    // (`find`), 100 filiais = 25.250 comparações. Fica a PRIMEIRA linha de cada loja, como no `find`.
    const porLoja = (arr: any[]) => {
      const m = new Map<unknown, any>();
      for (const r of arr) if (!m.has(r.unidade_id)) m.set(r.unidade_id, r);
      return m;
    };
    const [tarefasDa, despDa, escalaDa, estoqueDa, vendasDa] = [tarefas, desp, escala, estoque, vendas].map(porLoja);

    const linhas = unidades.map((u: any) => {
      const t = tarefasDa.get(u.id);
      const total = Number(t?.total ?? 0);
      const feitas = Number(t?.feitas ?? 0);
      const d = despDa.get(u.id);
      const e = escalaDa.get(u.id);
      const es = estoqueDa.get(u.id);
      const v = vendasDa.get(u.id);
      return {
        id: u.id,
        nome: u.nome,
        faturamento: Number(Number(v?.faturado ?? 0).toFixed(2)),
        // Gorjeta: passa pelo caixa da loja, mas é repasse ao funcionário — fora do
        // faturamento. Exposta para a diretoria enxergar o valor em separado.
        gorjeta: Number(Number(v?.gorjeta ?? 0).toFixed(2)),
        vendas: Number(v?.vendas ?? 0),
        tarefas: { total, feitas, pct: total ? Math.round((feitas / total) * 100) : 0 },
        desperdicio: { total: Number(d?.total ?? 0), quantidade: Number(d?.qtd ?? 0) },
        escala: { vagas: Number(e?.vagas ?? 0), preenchidas: Number(e?.preenchidas ?? 0) },
        estoqueAbaixoMinimo: Number(es?.total ?? 0),
      };
    });

    // Consolidado da rede (KPIs do topo).
    const soma = (f: (l: any) => number) => linhas.reduce((s, l) => s + f(l), 0);
    const conclTotal = soma((l) => l.tarefas.total);
    const conclFeitas = soma((l) => l.tarefas.feitas);
    // A venda SEM loja (registro antigo, pedido de canal que chegou sem unidade) ou de loja que não está na lista (desativada)
    // não tem linha, mas é da empresa: entra no total da rede, como em Relatórios › Todas as lojas, e aparece à parte (G-04 da
    // revisão de 24/11/2026 — antes, o total da rede era só a soma das linhas e ficava menor que o dos relatórios).
    const lojasDaLista = new Set(unidades.map((u: any) => u.id));
    const fora = vendas.filter((r: any) => r.unidade_id == null || !lojasDaLista.has(r.unidade_id));
    const semLoja = {
      faturamento: Number(fora.reduce((s: number, r: any) => s + Number(r.faturado ?? 0), 0).toFixed(2)),
      gorjeta: Number(fora.reduce((s: number, r: any) => s + Number(r.gorjeta ?? 0), 0).toFixed(2)),
      vendas: fora.reduce((s: number, r: any) => s + Number(r.vendas ?? 0), 0),
    };
    const rede = {
      faturamento: Number((soma((l) => l.faturamento) + semLoja.faturamento).toFixed(2)),
      gorjeta: Number((soma((l) => l.gorjeta) + semLoja.gorjeta).toFixed(2)),
      vendas: soma((l) => l.vendas) + semLoja.vendas,
      ...(semLoja.vendas > 0 ? { semLoja } : {}),
      desperdicios: soma((l) => l.desperdicio.total),
      conclusaoMedia: conclTotal ? Math.round((conclFeitas / conclTotal) * 100) : 0,
      estoqueCritico: soma((l) => l.estoqueAbaixoMinimo),
      lojas: linhas.length,
    };

    return { unidades: linhas, rede };
  }
}
