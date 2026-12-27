import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerAjuste, type Ajuste } from './compras-ajustes.service';
import { agoraNaLoja, instanteNaLoja, linhas, naVezDaLoja, semOsDados, sqlInstante, type Executor, type Loja } from './compras-prontas.comum';
import { lerUso, type UsoLido } from './consumo-do-insumo.leitura';
import { lerDiasFechados, lerEventosDaLoja, SEM_EVENTOS, type EventosDaLoja } from './eventos-da-loja.leitura';
import { lerEstoqueEPedidos, lerIdsDosInsumos, lerQuemEntrega, type InsumoDaLoja } from './insumos-da-loja.leitura';
import { planejar, proximaConta, type InsumoDaConta } from './pedidos-prontos';
import { lerNotas, type NotaLida } from './precos-do-insumo.leitura';
import { embalagemDaCompra, fornecedorDeCostume, usoPorDia, type Base, type PedidoAberto } from './quanto-pedir';
import { gravarPlano, lerRascunhosAbertos, lerResolvidas } from './rascunhos.banco';

/** A conta mais velha que isto se refaz quando alguém abre a lista. */
export const MINUTOS_VALENDO = 30;

/** O que se lê fora da vez da loja, por ser demorado. */
export type Lido = { ajuste: Ajuste; eventos: EventosDaLoja; fechados: ReadonlySet<string>; uso: Map<string, UsoLido>; notas: Map<string, NotaLida[]> };

/** Com `item`, só o que a conta dele pede. */
export async function lerForaDaVez(db: DrizzleDB, tenantId: string, loja: Loja, agora: Date, item?: string): Promise<Lido> {
  const { dia: hoje } = agoraNaLoja(loja.fuso, agora);
  const ajuste = await lerAjuste(db, tenantId);
  const itens = item ? [item] : await lerIdsDosInsumos(db, tenantId);
  const [eventos, fechados] = await Promise.all([
    ajuste.contarEventos ? lerEventosDaLoja(db, tenantId, loja, hoje) : SEM_EVENTOS,
    lerDiasFechados(db, tenantId, loja, hoje),
  ]);
  const [uso, notas] = await Promise.all([
    lerUso(db, tenantId, loja, { hoje, semanas: ajuste.janelaSemanas, eventos: eventos.proximos, item }),
    lerNotas(db, tenantId, loja, itens, hoje),
  ]);
  // O insumo que esta loja nunca comprou, e outra da empresa sim: valem as notas de lá.
  const faltam = itens.filter((id) => !notas.has(id));
  if (!loja.sozinha && faltam.length) for (const [id, n] of await lerNotas(db, tenantId, null, faltam, hoje)) notas.set(id, n);
  return { ajuste, eventos, fechados, uso, notas };
}

export const baseDaConta = (hoje: string, lido: Lido): Base => ({
  hoje, semanas: lido.ajuste.janelaSemanas, comEvento: lido.eventos.passados, fechados: lido.fechados,
});

/** A CONTA DE UMA LOJA: lê, planeja (`pedidos-prontos.ts`) e grava os rascunhos. Quem chama é a rotina e a própria lista. */
@Injectable()
export class ContaDaLojaService {
  private readonly log = new Logger('PedidoPronto');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /**
   * Refaz a conta com o que a loja tem em `agora`. Duas ao mesmo tempo esperam uma pela outra, e a leitura mais nova fica: a outra não
   * grava nada. O que o presidente desligou não se refaz, nem se apaga.
   */
  async refazer(tenantId: string, loja: Loja, agora = new Date()): Promise<void> {
    // Os ajustes que mudam no meio da leitura mandam ler de novo; na terceira vez, a próxima volta da rotina resolve.
    for (let vez = 0; vez < 3; vez++) {
      const lido = await lerForaDaVez(this.db, tenantId, loja, agora);
      if (await naVezDaLoja(this.db, loja.id, (tx) => this.gravar(tx, tenantId, loja, agora, lido))) return;
    }
  }

  /** Refaz sem derrubar quem chamou: falso = não saiu, o motivo está no log, e vale a conta de antes. */
  async tentar(tenantId: string, loja: Loja, agora = new Date()): Promise<boolean> {
    try {
      await this.refazer(tenantId, loja, agora);
      return true;
    } catch (e) {
      this.log.error(`A conta do pedido da loja ${loja.id} falhou: ${semOsDados(e)}`);
      return false;
    }
  }

  /** Só se nunca foi feita, se passou da hora marcada ou se já está velha. Falso = precisava, e não saiu. */
  async refazerSeVelha(tenantId: string, loja: Loja, agora = new Date()): Promise<boolean> {
    const [l] = linhas(
      await this.db.execute(sql`
        select refeito_em > ${agora.toISOString()}::timestamptz - make_interval(mins => ${MINUTOS_VALENDO}::int)
               and proxima_em > ${agora.toISOString()}::timestamptz as vale
          from compra_rascunho_loja where unidade_id = ${loja.id}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    return l?.vale ? true : this.tentar(tenantId, loja, agora);
  }

  /** Dentro da vez: relê o que muda a toda hora, planeja e grava. Falso = os ajustes mudaram, e a leitura de fora não serve mais. */
  private async gravar(tx: Executor, tenantId: string, loja: Loja, agora: Date, lido: Lido): Promise<boolean> {
    const relogio = agoraNaLoja(loja.fuso, agora);
    const instante = agora.toISOString();
    // A linha da loja travada ANTES de ler os ajustes e os dias de entrega: quem os muda também passa por ela (`adiantarAConta`), e o
    // que ele adiantou nunca é apagado por esta gravação.
    const [vez] = linhas(
      await tx.execute(sql`
        insert into compra_rascunho_loja as r (unidade_id, tenant_id, proxima_em) values (${loja.id}::uuid, ${tenantId}::uuid, ${instante}::timestamptz)
        on conflict (unidade_id) do update set tenant_id = r.tenant_id
        returning r.refeito_em > ${instante}::timestamptz as outra_mais_nova`),
    );
    if (vez.outra_mais_nova) return true;
    const ajuste = await lerAjuste(tx, tenantId);
    if (!ajuste.deixarPronto) return true;
    if (ajuste.janelaSemanas !== lido.ajuste.janelaSemanas || ajuste.contarEventos !== lido.ajuste.contarEventos) return false;

    const base = baseDaConta(relogio.dia, lido);
    const fornecedores = await lerQuemEntrega(tx, tenantId);
    const { insumos, pedidos } = await lerEstoqueEPedidos(tx, tenantId, loja);
    const plano = planejar({
      agora: relogio, base, eventos: lido.eventos.proximos, fornecedores,
      insumos: insumos.map((i) => montarInsumoDaConta(i, lido.uso.get(i.id), lido.notas.get(i.id) ?? [], pedidos.get(i.id) ?? [], base)),
      abertos: await lerRascunhosAbertos(tx, tenantId, loja.id),
      resolvidas: await lerResolvidas(tx, tenantId, loja.id, relogio.dia),
    });
    await gravarPlano(tx, tenantId, loja.id, plano, agora);
    const proxima = proximaConta(relogio, plano.gravar.map((g) => g.quando));
    await tx.execute(sql`
      update compra_rascunho_loja
         set refeito_em = ${instante}::timestamptz, proxima_em = ${instanteNaLoja(proxima.dia, proxima.hora, loja.fuso).toISOString()}::timestamptz, falhas = 0
       where unidade_id = ${loja.id}::uuid`);
    return true;
  }
}

/** Um insumo com o que a conta pede: de quem se compra, em que embalagem, por quanto e o que saiu. `notas` da mais antiga para a mais nova. */
export function montarInsumoDaConta(i: InsumoDaLoja, uso: UsoLido | undefined, notas: readonly NotaLida[], pedidos: readonly PedidoAberto[], base: Base): InsumoDaConta {
  const compras = [...notas].reverse();
  const consumo = { porDia: uso?.porDia ?? new Map<string, number>(), hoje: uso?.hoje ?? 0 };
  return {
    id: i.id,
    unidade: i.unidade,
    saldo: i.saldo,
    minimo: i.minimo,
    fornecedorId: fornecedorDeCostume({ principal: i.principal, ligados: i.ligados, compras: compras.flatMap((n) => (n.fornecedorId ? [n.fornecedorId] : [])) }),
    embalagem: embalagemDaCompra(i.unidade, i.conversoes, compras.map((n) => n.quantidade)),
    preco: compras[0]?.preco ?? null,
    // Uma marca só é a do cadastro; com duas ou mais, a da última compra. Sem nenhuma das duas, a pessoa escolhe ao abrir o pedido.
    marca: i.marcas.length === 1 ? i.marcas[0] : (compras.map((n) => i.marcas.find((m) => m === n.marca)).find(Boolean) ?? null),
    consumo,
    saidas: { venda: uso?.venda ?? 0, producao: uso?.producao ?? 0, perda: uso?.perda ?? 0 },
    uso: usoPorDia(consumo, base),
    pedidos,
  };
}

/** Quando a conta de cada loja da empresa foi feita, e quando se refaz sozinha. Loja sem linha: ninguém disse nenhum dia de entrega. */
export async function lerQuandoFoiFeita(ex: Executor, tenantId: string): Promise<Map<string, { em: string | null; proxima: string }>> {
  const lidas = linhas(
    await ex.execute(sql`
      select unidade_id::text as loja, ${sqlInstante(sql`refeito_em`)} as em, ${sqlInstante(sql`proxima_em`)} as proxima
        from compra_rascunho_loja where tenant_id = ${tenantId}::uuid`),
  );
  return new Map(lidas.map((l) => [String(l.loja), { em: l.em ?? null, proxima: l.proxima }]));
}
