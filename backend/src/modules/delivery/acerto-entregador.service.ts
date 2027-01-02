/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { and, asc, desc, eq, getTableColumns, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { colaborador, comanda, pedidoExterno, pedidoExternoPagamento, unidade } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { condUnidade, condUnidadeOuRede, sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { dataNoFuso, hojeISO } from '../../common/data';
import { FUSO_SQL, noPeriodoDeDias } from '../../common/fuso-sql';
import { modoEntrega } from '../entregador/modo-entrega';
import { DeliveryService } from './delivery.service';
import { sqlEsperaOPagamentoOnline } from './deve-materializar';
import { rawDoPagamento } from './raw-do-pagamento';
import { centavosDevidosNaPorta, pedidoSemCusto, sqlPagoOuSemCusto } from './valor-na-porta';
import type { QuemConclui } from './codigo-na-conclusao';
import {
  comandaDoAcerto,
  finalizaSozinhoEm,
  oQueMudou,
  recebimentoDaComanda,
  somarComandas,
  type ComandaDoAcerto,
  type SomaDoAcerto,
} from './acerto-entregador';
import {
  linhaDoRelatorio,
  linhasDaLista,
  linhasDoAcerto,
  montarRelatorio,
  pedidoSemValores,
  somaSemValores,
  type ContagemDoRelatorio,
  type FiltrosDoRelatorio,
  type ForaDoAcerto,
  type GrupoDoRelatorio,
  type PedidoDoRelatorio,
  type PedidoNaResposta,
  type PeriodoDoRelatorio,
  type RecebidaNoAcerto,
  type SituacaoDoRelatorio,
  type SomaNaResposta,
} from './relatorio-pedidos';

// O ACERTO DO ENTREGADOR COM A LOJA e OS PEDIDOS DO DIA E DO TURNO (frente 2 — `mockups/regem-acerto-entregador.html`, aprovado
// pelo dono em 07/12/2026, AE-1 a AE-15). A conta mora nos arquivos puros (`acerto-entregador.ts`, `relatorio-pedidos.ts`); aqui
// ficam a leitura do banco, o recebimento (que passa pelo MESMO "Finalizar" de um pedido — `DeliveryService.finalizar`: o caixa
// de entregas, a baixa do estoque, a venda e o aviso ao canal) e a impressão no caixa. Nenhuma migration.

/** Até quantas comandas de uma vez (o fim do expediente de uma loja grande cabe folgado). */
export const MAX_COMANDAS_POR_RECEBIMENTO = 100;
/** O teto da leitura das comandas em aberto: a loja que nunca recebe acumula, e o resto aparece quando estas saem. */
const TETO_DE_COMANDAS = 1000;
/** O teto dos pedidos de um período no relatório (um dia de loja grande cabe folgado). */
const TETO_DO_RELATORIO = 5000;
/** Quantos turnos do caixa de entregas o seletor do relatório oferece. */
const TURNOS_NO_SELETOR = 20;

const ehUuid = (x: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x ?? ''));
const iso = (d: unknown): string | null => {
  if (!d) return null;
  const t = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};
const listaDeUuids = (ids: string[]) => `{${ids.filter(ehUuid).join(',')}}`;

/** Uma comanda do acerto: o pedido a receber, que saiu com o entregador da loja e tem valor na porta. */
function ehComandaDoAcerto(p: any): boolean {
  return modoEntrega(p ?? {}) !== 'logistica_canal' && centavosDevidosNaPorta(p?.total, p?.pagamentos, p) > 0;
}

export type SituacaoDoRecebimento =
  | 'recebida'
  | 'ja_recebida'
  | 'mudou'
  | 'conferir'
  | 'cancelado'
  | 'ja_paga'
  | 'nao_achado'
  | 'codigo_invalido'
  | 'erro';

/** O que aconteceu com cada comanda do lote — a tela diz uma por uma (V150: a resposta diz o que foi FEITO). */
export interface ResultadoDoRecebimento {
  pedidoId: string;
  numero: number | null;
  situacao: SituacaoDoRecebimento;
  motivo: string | null;
  quando: string | null;
}

/** Uma comanda marcada na tela: o pedido, a versão que a tela mostrou (V141) e o código do cliente, se ele anotou. */
export interface ComandaPedida {
  pedidoId: string;
  versao: string;
  codigo: string | null;
}

export interface TurnoDeEntrega {
  id: string;
  numero: number | null;
  abertaEm: string;
  fechadaEm: string | null;
  abertaPor: string | null;
}

/** A consulta do relatório, já conferida na porta (`acerto-entregador.porta.ts`). */
export interface ConsultaDoRelatorio {
  periodo: 'hoje' | 'dia' | 'turno';
  dia: string | null;
  turnoId: string | null;
  forma: GrupoDoRelatorio | null;
  entregador: string | null;
  busca: string | null;
  situacao: SituacaoDoRelatorio | null;
  limite: number;
}

@Injectable()
export class AcertoEntregadorService {
  private readonly logger = new Logger('AcertoEntregador');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: DeliveryService,
    private readonly producao: ProducaoPedidoService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // ── Leituras de apoio ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** As comandas em aberto (de qualquer dia), da mais antiga para a mais nova; `entregador` filtra (um, "sem" ou todos). */
  private async comandasEmAberto(
    tenantId: string,
    atual: string | null,
    entregador: { id: string } | 'sem' | null,
  ): Promise<{ comandas: ComandaDoAcerto[]; incompleto: boolean }> {
    const { linhas, incompleto } = await this.linhasEmAberto(tenantId, atual, entregador);
    return { comandas: linhas.map(comandaDoAcerto), incompleto };
  }

  /** Os pedidos das comandas em aberto, como o banco os tem (a régua do acerto: `ehComandaDoAcerto`). */
  private async linhasEmAberto(
    tenantId: string,
    atual: string | null,
    entregador: { id: string } | 'sem' | null,
  ): Promise<{ linhas: any[]; incompleto: boolean }> {
    const rows = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          inArray(pedidoExterno.status, ['despachado', 'entregue']),
          eq(pedidoExterno.pago, false),
          sql`${pedidoExterno.tipo} <> 'retirada'`,
          isNull(pedidoExterno.deletedAt),
          condUnidadeOuRede(pedidoExterno.unidadeId, atual),
          entregador === 'sem' ? isNull(pedidoExterno.entregadorId) : entregador ? eq(pedidoExterno.entregadorId, entregador.id) : undefined,
        ),
      )
      .orderBy(asc(pedidoExterno.despachadoEm), asc(pedidoExterno.id))
      .limit(TETO_DE_COMANDAS + 1);
    const incompleto = rows.length > TETO_DE_COMANDAS;
    if (incompleto) this.logger.warn(`acerto: a empresa ${tenantId} tem mais de ${TETO_DE_COMANDAS} pedidos em rota ou entregues a receber`);
    return { linhas: rows.slice(0, TETO_DE_COMANDAS).filter(ehComandaDoAcerto), incompleto };
  }

  /** O entregador é desta empresa (S3-01) — de qualquer situação: o que saiu da loja ainda pode ter comandas em aberto. */
  private async entregadorDaEmpresa(tenantId: string, id: string): Promise<{ id: string; nome: string | null }> {
    const [c] = ehUuid(id)
      ? await this.db
          .select({ id: colaborador.id, nome: colaborador.nome })
          .from(colaborador)
          .where(and(eq(colaborador.id, id), eq(colaborador.tenantId, tenantId)))
      : [];
    if (!c) throw new BadRequestException('Este entregador não é desta empresa.');
    return { id: String(c.id), nome: c.nome ?? null };
  }

  private async nomes(tenantId: string, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const validos = [...new Set(ids.filter((x): x is string => ehUuid(x)))];
    if (!validos.length) return new Map();
    const r = await this.db
      .select({ id: colaborador.id, nome: colaborador.nome })
      .from(colaborador)
      .where(and(eq(colaborador.tenantId, tenantId), inArray(colaborador.id, validos)));
    return new Map(r.map((x: any) => [String(x.id), String(x.nome ?? '')]));
  }

  private async nomeDe(tenantId: string, id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    return (await this.nomes(tenantId, [id])).get(id) ?? null;
  }

  /** Os pedidos pelo id, desta empresa e da loja em uso (a da loja ou a sem loja — V4). */
  private async lerPedidos(tenantId: string, atual: string | null, ids: string[]): Promise<Map<string, any>> {
    const validos = ids.filter(ehUuid);
    if (!validos.length) return new Map();
    const rows = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), inArray(pedidoExterno.id, validos), condUnidadeOuRede(pedidoExterno.unidadeId, atual)));
    return new Map(rows.map((p: any) => [String(p.id), p]));
  }

  // ── O acerto ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * O RESUMO (AE-10, AE-11): o que cada entregador tem em aberto com a loja — a coluna "Em aberto com a loja" do fechamento, o
   * aviso do "Fechar turno" do caixa de entregas e o seletor do "🧾 Receber do entregador" do Painel. Mais as comandas que saíram
   * sem ninguém marcado (não entram na soma de ninguém até alguém dizer de quem é).
   */
  async resumo(tenantId: string, atual: string | null) {
    const { comandas, incompleto } = await this.comandasEmAberto(tenantId, atual, null);
    const por = new Map<string, ComandaDoAcerto[]>();
    const sem: ComandaDoAcerto[] = [];
    for (const c of comandas) {
      if (!c.entregadorId) sem.push(c);
      else por.set(c.entregadorId, [...(por.get(c.entregadorId) ?? []), c]);
    }
    const nomes = await this.nomes(tenantId, [...por.keys()]);
    const entregadores = [...por.entries()]
      .map(([id, cs]) => {
        const s = somarComandas(cs);
        return {
          id,
          nome: nomes.get(id) ?? cs.find((c) => c.entregadorNome)?.entregadorNome ?? null,
          comandas: cs.length,
          apresentar: s.total.apresentar,
          vendas: s.total.vendas,
          troco: s.total.troco,
          aConferir: cs.filter((c) => c.aConferir).length,
        };
      })
      .sort((a, b) => String(a.nome ?? '').localeCompare(String(b.nome ?? ''), 'pt-BR') || a.id.localeCompare(b.id));
    const tudo = somarComandas(comandas);
    return {
      entregadores,
      semEntregador: { comandas: sem.length, apresentar: somarComandas(sem).total.apresentar },
      total: { comandas: comandas.length, apresentar: tudo.total.apresentar, vendas: tudo.total.vendas, troco: tudo.total.troco },
      incompleto,
    };
  }

  /**
   * O que cada entregador tem em aberto PARA O PAGAMENTO DELE (AE-10): as comandas (a mesma régua do acerto), a soma por forma e a
   * taxa de entrega de cada pedido — o pagamento conta uma entrega por pedido concluído e, na base "real", a taxa dele. O "Depois
   * de receber" do aviso do "Finalizar e pagar" é o pagamento com estas comandas finalizadas (`EntregadorService
   * .fechamentoEntregadores`, pela mesma `calcular`). A empresa inteira: o pagamento do entregador não é por loja.
   */
  async emAbertoParaOPagamento(
    tenantId: string,
  ): Promise<{ porEntregador: Map<string, { comandas: number; taxasCentavos: number; soma: SomaDoAcerto }>; incompleto: boolean }> {
    const { linhas, incompleto } = await this.linhasEmAberto(tenantId, null, null);
    const por = new Map<string, { comandas: ComandaDoAcerto[]; taxasCentavos: number }>();
    for (const p of linhas) {
      if (!p.entregadorId) continue;
      const k = String(p.entregadorId);
      let g = por.get(k);
      if (!g) por.set(k, (g = { comandas: [], taxasCentavos: 0 }));
      g.comandas.push(comandaDoAcerto(p));
      // A taxa em centavos, pedido a pedido (a coluna tem 2 casas): a soma é exata, como a do `agregarPeriodo` no banco.
      g.taxasCentavos += Math.round(Number(p.taxaEntrega ?? 0) * 100) || 0;
    }
    const porEntregador = new Map(
      [...por.entries()].map(([k, g]) => [k, { comandas: g.comandas.length, taxasCentavos: g.taxasCentavos, soma: somarComandas(g.comandas) }] as const),
    );
    return { porEntregador, incompleto };
  }

  /**
   * A GAVETA DO ACERTO de um entregador: as comandas dele (abertas desmarcadas na tela — o posicionamento do dono), a soma por
   * forma com as bandeiras, as que saíram sem entregador, o pago — ou o que saiu de graça (o prêmio cobriu tudo) — que está com ele
   * (não entra: finaliza sozinho 30 minutos depois de entregue — AE-14), o seletor dos entregadores e se o caixa de entregas está
   * aberto. Nunca o código do cliente (V169).
   */
  async doEntregador(tenantId: string, atual: string | null, entregadorId: string) {
    const ent = await this.entregadorDaEmpresa(tenantId, entregadorId);
    const [dele, sem, resumo, ativos, caixa, pagos] = await Promise.all([
      this.comandasEmAberto(tenantId, atual, { id: ent.id }),
      this.comandasEmAberto(tenantId, atual, 'sem'),
      this.resumo(tenantId, atual),
      this.delivery.entregadoresParaDespacho(tenantId),
      this.delivery.caixaDeEntregasAberto(tenantId),
      this.db
        .select({
          id: pedidoExterno.id,
          numero: pedidoExterno.numero,
          status: pedidoExterno.status,
          entregueEm: pedidoExterno.entregueEm,
          total: pedidoExterno.total,
          desconto: pedidoExterno.desconto,
          descontos: pedidoExterno.descontos,
        })
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.tenantId, tenantId),
            inArray(pedidoExterno.status, ['despachado', 'entregue']),
            sqlPagoOuSemCusto(),
            eq(pedidoExterno.entregadorId, ent.id),
            isNull(pedidoExterno.deletedAt),
            condUnidadeOuRede(pedidoExterno.unidadeId, atual),
          ),
        )
        .orderBy(asc(pedidoExterno.entregueEm), asc(pedidoExterno.id))
        .limit(200),
    ]);
    const abertos = new Map(resumo.entregadores.map((e) => [e.id, e]));
    const seletor = new Map<string, { id: string; nome: string | null; comandas: number; apresentar: number }>();
    for (const a of ativos) seletor.set(a.id, { id: a.id, nome: a.nome, comandas: abertos.get(a.id)?.comandas ?? 0, apresentar: abertos.get(a.id)?.apresentar ?? 0 });
    for (const e of resumo.entregadores) if (!seletor.has(e.id)) seletor.set(e.id, { id: e.id, nome: e.nome, comandas: e.comandas, apresentar: e.apresentar });
    if (!seletor.has(ent.id)) seletor.set(ent.id, { id: ent.id, nome: ent.nome, comandas: dele.comandas.length, apresentar: somarComandas(dele.comandas).total.apresentar });
    return {
      entregador: ent,
      comandas: dele.comandas,
      soma: somarComandas(dele.comandas),
      semEntregador: sem.comandas,
      pagosComEle: pagos.map((p: any) => ({
        pedidoId: String(p.id),
        numero: p.numero ?? null,
        status: String(p.status),
        entregueEm: iso(p.entregueEm),
        finalizaSozinhoEm: p.status === 'entregue' ? finalizaSozinhoEm(p.entregueEm) : null,
        // Só no que saiu de graça: a gaveta diz "Sem custo", e não "Pago online".
        ...(pedidoSemCusto(p) ? { semCusto: true as const } : {}),
      })),
      entregadores: [...seletor.values()].sort(
        (a, b) => String(a.nome ?? '').localeCompare(String(b.nome ?? ''), 'pt-BR') || a.id.localeCompare(b.id),
      ),
      caixaAberto: !!caixa,
      incompleto: dele.incompleto || sem.incompleto,
    };
  }

  /**
   * O CARTÃO "A ACERTAR COM A LOJA" DO APP DO ENTREGADOR (AE-12): as comandas DELE em aberto e a soma por forma com o troco — a
   * MESMA leitura e a MESMA conta da gaveta (`linhasEmAberto` + `comandaDoAcerto` + `somarComandas`), então o número é o da tela.
   * Quem chama passa o id do TOKEN (`EntregadorService.aAcertarComALoja`; a rota não recebe id nenhum) e a resposta leva só o que
   * é dele: nada do seletor com o em aberto dos outros entregadores, nem das comandas que saíram sem entregador, nem o nome do
   * cliente, o bairro ou o código de entrega (V169). A empresa inteira, como o pagamento dele (AE-10) e "Meus ganhos": o débito do
   * entregador não é por loja. Na empresa com mais de uma loja, a soma de cada uma (`lojas`, e a loja de cada comanda) — o número
   * da gaveta daquela loja, fora os pedidos sem loja: a gaveta de TODA loja conta esses (V4), então aqui eles vêm à parte, com o
   * `id` nulo, em vez de entrar na soma de uma loja escolhida ao acaso. `incompleto` = a leitura bateu no teto (o app avisa, nunca
   * mostra a soma cortada como se fosse a inteira). Sem nada em aberto, o último acerto (a auditoria do "Receber do entregador"
   * dos últimos 30 dias) — a consulta só roda nesse caso, o único em que o cartão o mostra. Os valores são os DELE (o que recebeu
   * na porta e o troco que levou), como cada cobrança que o app já mostra: o "Ver valores em R$" é da equipe da loja, não daqui.
   */
  async doAppDoEntregador(tenantId: string, entregadorId: string) {
    const ent = await this.entregadorDaEmpresa(tenantId, entregadorId);
    const { linhas, incompleto } = await this.linhasEmAberto(tenantId, null, { id: ent.id });
    const comandas = linhas.map(comandaDoAcerto);
    const lojaDe = (p: any): string | null => (p?.unidadeId ? String(p.unidadeId) : null);
    return {
      comandas: comandas.map((c, i) => ({
        pedidoId: c.pedidoId,
        numero: c.numero,
        displayId: c.displayId,
        canal: c.canal,
        status: c.status,
        lojaId: lojaDe(linhas[i]),
        apresentar: c.apresentar,
        aConferir: c.aConferir,
        partes: c.partes.map((x) => ({
          grupo: x.grupo,
          rotulo: x.rotulo,
          valor: x.valor,
          troco: x.troco,
          trocoPara: x.trocoPara,
          apresentar: x.apresentar,
        })),
      })),
      soma: somarComandas(comandas),
      lojas: comandas.length ? await this.somaPorLoja(tenantId, linhas.map(lojaDe), comandas) : [],
      ultimoAcerto: comandas.length ? null : await this.ultimoAcertoDe(tenantId, ent.id),
      incompleto,
    };
  }

  /**
   * A soma de cada loja das comandas do entregador, só na empresa com mais de uma loja ativa (com uma só, o cartão não separa: o
   * total já é o da gaveta dela). Uma consulta às lojas da empresa (poucas linhas); a ordem pelo nome, e os pedidos sem loja por
   * último. `lojas[i]` é a loja de `comandas[i]`.
   */
  private async somaPorLoja(
    tenantId: string,
    lojas: (string | null)[],
    comandas: ComandaDoAcerto[],
  ): Promise<{ id: string | null; nome: string | null; comandas: number; apresentar: number }[]> {
    const daEmpresa = await this.db
      .select({ id: unidade.id, nome: unidade.nome, deletedAt: unidade.deletedAt })
      .from(unidade)
      .where(eq(unidade.tenantId, tenantId));
    if (daEmpresa.filter((u: any) => !u.deletedAt).length < 2) return [];
    const nomes = new Map(daEmpresa.map((u: any) => [String(u.id), String(u.nome ?? '')] as const));
    const porLoja = new Map<string | null, ComandaDoAcerto[]>();
    comandas.forEach((c, i) => porLoja.set(lojas[i], [...(porLoja.get(lojas[i]) ?? []), c]));
    const semLojaPorUltimo = (id: string | null) => (id === null ? 1 : 0);
    return [...porLoja.entries()]
      .map(([id, cs]) => {
        const s = somarComandas(cs);
        return { id, nome: id ? (nomes.get(id) ?? null) : null, comandas: s.total.comandas, apresentar: s.total.apresentar };
      })
      .sort(
        (a, b) =>
          semLojaPorUltimo(a.id) - semLojaPorUltimo(b.id) ||
          String(a.nome ?? '').localeCompare(String(b.nome ?? ''), 'pt-BR') ||
          String(a.id).localeCompare(String(b.id)),
      );
  }

  /**
   * O último "Receber do entregador" dele: a hora, as comandas e o total que a auditoria do lote guardou. Só os últimos 30 dias (a
   * mesma janela da reimpressão do acerto): a busca anda pelo índice (empresa, hora), da mais nova para trás, e para no primeiro
   * lote dele — nunca a auditoria inteira da empresa.
   */
  private async ultimoAcertoDe(
    tenantId: string,
    entregadorId: string,
  ): Promise<{ em: string; comandas: number; apresentar: number } | null> {
    const r: any = await this.db.execute(sql`
      select created_at, detalhe->'soma' as soma
        from audit_log
       where tenant_id = ${tenantId}::uuid and tipo = 'delivery' and acao = 'recebeu_do_entregador'
         and entidade_id = ${entregadorId}::uuid and created_at > now() - interval '30 days'
       order by created_at desc
       limit 1`);
    const row = (r.rows ?? r)[0];
    const em = iso(row?.created_at);
    if (!em) return null;
    const soma = row.soma ?? {};
    return { em, comandas: Number(soma.comandas) || 0, apresentar: Number(soma.apresentar) || 0 };
  }

  /** A comanda fica de fora do lote? A situação e o motivo (nulo = pode receber). */
  private foraDoAcerto(pedida: ComandaPedida, p: any, entregadorId: string): ResultadoDoRecebimento | null {
    const base = { pedidoId: pedida.pedidoId, numero: p?.numero ?? null, quando: null as string | null };
    if (!p) return { ...base, situacao: 'nao_achado', motivo: 'o pedido não foi encontrado nesta loja' };
    if (p.status === 'cancelado') return { ...base, situacao: 'cancelado', motivo: 'o pedido foi cancelado', quando: iso(p.canceladoEm) };
    if (p.status === 'concluido') return { ...base, situacao: 'ja_recebida', motivo: 'já tinha sido recebida', quando: iso(p.concluidoEm) };
    if (p.pago === true) return { ...base, situacao: 'ja_paga', motivo: 'o pedido ficou pago: não há o que receber' };
    if (p.status !== 'despachado' && p.status !== 'entregue') return { ...base, situacao: 'mudou', motivo: 'o pedido voltou para a loja' };
    if (p.tipo === 'retirada' || modoEntrega(p) === 'logistica_canal')
      return { ...base, situacao: 'nao_achado', motivo: 'o pedido não é entregue pelo entregador da loja' };
    if ((p.entregadorId ?? null) !== entregadorId) return { ...base, situacao: 'mudou', motivo: 'o pedido passou para outro entregador' };
    if (centavosDevidosNaPorta(p.total, p.pagamentos, p) <= 0)
      return { ...base, situacao: 'ja_paga', motivo: 'o pedido não tem nada a receber na porta' };
    const c = comandaDoAcerto(p);
    if (c.versao !== pedida.versao) return { ...base, situacao: 'mudou', motivo: oQueMudou(pedida.versao, c.versao) };
    if (c.aConferir)
      return {
        ...base,
        situacao: 'conferir',
        motivo:
          c.aConferir === 'a_combinar'
            ? 'a forma de pagamento é "a combinar": confira esta pelo Finalizar'
            : 'a soma das formas não fecha com o valor do pedido: confira esta pelo Finalizar',
      };
    return null;
  }

  /**
   * RECEBER DO ENTREGADOR (AE-4 a AE-7): as comandas que o atendente marcou, de uma vez. Antes da primeira gravação (V86): o
   * lote (nenhuma, mais de 100, repetida), o entregador desta empresa, o caixa de entregas aberto (a régua do "Finalizar") e,
   * para as comandas em rota sem o código do cliente, a senha de um gerente digitada uma vez (o presidente não precisa —
   * `liberarSemCodigo`). Depois, comanda por comanda, relida e conferida contra a versão que a tela mostrou (V141): o código
   * conferido como na tela de um pedido, a entrega sem o código com a auditoria de cada uma, e o recebimento pelo MESMO
   * "Finalizar" (o caixa de entregas com a venda; o troco volta para a gaveta, sem lançamento — AE-2). O que mudou no meio, já
   * recebido, cancelado ou "a conferir" fica de fora com o motivo, e o resto segue. A auditoria guarda o lote inteiro — é dela que
   * sai a impressão do acerto.
   */
  async receber(
    tenantId: string,
    quem: QuemConclui,
    atual: string | null,
    dto: { entregadorId: string; comandas: ComandaPedida[]; senha: string | null },
  ) {
    const pedidas = dto.comandas ?? [];
    if (!pedidas.length) throw new BadRequestException('Marque as comandas que ele trouxe.');
    if (pedidas.length > MAX_COMANDAS_POR_RECEBIMENTO)
      throw new BadRequestException(`Receba até ${MAX_COMANDAS_POR_RECEBIMENTO} comandas de uma vez.`);
    if (new Set(pedidas.map((c) => c.pedidoId)).size !== pedidas.length) throw new BadRequestException('A mesma comanda veio duas vezes.');
    const ent = await this.entregadorDaEmpresa(tenantId, dto.entregadorId);
    const lidos = await this.lerPedidos(tenantId, atual, pedidas.map((c) => c.pedidoId));
    const plano = pedidas.map((pedida) => {
      const p = lidos.get(pedida.pedidoId) ?? null;
      const fora = this.foraDoAcerto(pedida, p, ent.id);
      return { pedida, fora, comanda: fora ? null : comandaDoAcerto(p) };
    });
    const vao = plano.filter((x) => !x.fora);
    let autorizou: { id: string | null; nome: string | null; como: 'presidente' | 'senha' } | null = null;
    if (vao.length) {
      if (!(await this.delivery.caixaDeEntregasAberto(tenantId)))
        throw new BadRequestException('Abra o caixa de entregas para receber do entregador. Nada foi recebido.');
      if (quem.nivel !== 'presidente' && vao.some((x) => x.comanda!.pedeCodigo && !x.pedida.codigo))
        autorizou = await this.delivery.liberarSemCodigo(tenantId, quem, dto.senha);
    }
    const resultados: ResultadoDoRecebimento[] = [];
    const recebidas: ComandaDoAcerto[] = [];
    for (const x of plano) {
      if (x.fora) resultados.push(x.fora);
      else resultados.push(await this.receberUma(tenantId, quem, atual, ent.id, x.pedida, autorizou, recebidas));
    }
    const soma = somarComandas(recebidas);
    const depois = await this.comandasEmAberto(tenantId, atual, { id: ent.id });
    const emAberto = { comandas: depois.comandas.length, apresentar: somarComandas(depois.comandas).total.apresentar };
    const recebidoPor = await this.nomeDe(tenantId, quem.colaboradorId);
    const recebidoEm = new Date().toISOString();
    let lote: string | null = null;
    if (recebidas.length) {
      lote = randomUUID();
      await this.auditoria?.registrar({
        tenantId,
        unidadeId: atual ?? null,
        atorId: quem.colaboradorId ?? null,
        atorPerfil: quem.nivel ?? null,
        tipo: 'delivery',
        acao: 'recebeu_do_entregador',
        entidadeTipo: 'colaborador',
        entidadeId: ent.id,
        detalhe: {
          lote,
          entregador: ent,
          recebidoPor,
          recebidas: recebidas.map(
            (c): RecebidaNoAcerto => ({
              pedidoId: c.pedidoId,
              numero: c.numero,
              partes: c.partes.map((p) => ({ grupo: p.grupo, valor: p.valor, troco: p.troco, bandeira: p.bandeira })),
            }),
          ),
          fora: resultados
            .filter((r) => r.situacao !== 'recebida')
            .map((r): ForaDoAcerto => ({ pedidoId: r.pedidoId, numero: r.numero, situacao: r.situacao })),
          soma: soma.total,
          emAbertoDepois: emAberto,
          liberouSemCodigo: autorizou?.como ?? null,
          autorizadoPor: autorizou?.nome ?? null,
        },
        origem: 'web',
      });
    }
    return {
      lote,
      recebidoEm,
      recebidoPor,
      entregador: ent,
      recebidas: recebidas.length,
      resultados,
      soma,
      emAberto,
    };
  }

  /** Uma comanda do lote: relida, conferida de novo e recebida pelo "Finalizar" de um pedido. Nunca derruba o lote. */
  private async receberUma(
    tenantId: string,
    quem: QuemConclui,
    atual: string | null,
    entregadorId: string,
    pedida: ComandaPedida,
    autorizou: { id: string | null; nome: string | null; como: 'presidente' | 'senha' } | null,
    recebidas: ComandaDoAcerto[],
  ): Promise<ResultadoDoRecebimento> {
    const id = pedida.pedidoId;
    let numero: number | null = null;
    try {
      // De novo, logo antes de gravar: a comanda pode ter mudado enquanto as anteriores eram recebidas (V141).
      const p = (await this.lerPedidos(tenantId, atual, [id])).get(id) ?? null;
      numero = p?.numero ?? null;
      const fora = this.foraDoAcerto(pedida, p, entregadorId);
      if (fora) return fora;
      const c = comandaDoAcerto(p);
      const base = { pedidoId: id, numero, quando: null as string | null };
      if (c.pedeCodigo) {
        if (pedida.codigo) {
          const r = await this.delivery.confirmarEntregaComCodigo(tenantId, quem.colaboradorId ?? '', id, pedida.codigo);
          if (!r.valid) return { ...base, situacao: 'codigo_invalido', motivo: r.msg ?? 'o código não conferiu — confira com o cliente' };
        } else if (quem.nivel !== 'presidente') {
          if (!autorizou) return { ...base, situacao: 'mudou', motivo: 'o pedido passou a pedir o código do cliente' };
          await this.delivery.entregueSemCodigoLiberado(tenantId, quem, id, autorizou);
        }
      }
      const rec = recebimentoDaComanda(c);
      if (!rec) return { ...base, situacao: 'conferir', motivo: 'confira esta pelo Finalizar' };
      const r: any = await this.delivery.finalizar(tenantId, quem.colaboradorId ?? '', id, { ...rec, quem });
      if (r?.status !== 'concluido') return { ...base, situacao: 'conferir', motivo: 'confira esta pelo Finalizar' };
      recebidas.push(c);
      return { ...base, situacao: 'recebida', motivo: null, quando: iso(r.concluidoEm) };
    } catch (e: any) {
      const status = e?.getStatus?.() ?? 500;
      if (status >= 500) this.logger.error(`acerto: a comanda ${id} não foi recebida: ${e?.message ?? e}`);
      return { pedidoId: id, numero, situacao: 'erro', motivo: String(e?.message ?? 'não foi recebida'), quando: null };
    }
  }

  /**
   * "IMPRIMIR O ACERTO" (A3, AE-12): a folha do lote que a auditoria guardou no recebimento — quem recebeu, a hora, as comandas,
   * a soma por forma e a linha da assinatura do entregador —, na impressora do caixa. A mesma folha na reimpressão (até 30 dias).
   */
  async imprimirAcerto(tenantId: string, atual: string | null, terminalId: string | null, quem: QuemConclui, lote: string) {
    const r: any = await this.db.execute(sql`
      select detalhe, created_at, unidade_id::text as unidade_id
        from audit_log
       where tenant_id = ${tenantId}::uuid and tipo = 'delivery' and acao = 'recebeu_do_entregador'
         and created_at > now() - interval '30 days' and detalhe->>'lote' = ${lote}
       order by created_at desc
       limit 1`);
    const row = (r.rows ?? r)[0];
    // O acerto de outra loja não sai aqui (V130): a loja em uso tem de ser a dele.
    if (!row || (atual && row.unidade_id && row.unidade_id !== atual))
      throw new NotFoundException('Não achei este acerto para imprimir. A impressão vale para os acertos dos últimos 30 dias.');
    const d = row.detalhe ?? {};
    const linhas = linhasDoAcerto({
      entregadorNome: d.entregador?.nome ?? null,
      recebidoPor: d.recebidoPor ?? null,
      recebidoEm: new Date(row.created_at),
      recebidas: Array.isArray(d.recebidas) ? d.recebidas : [],
      fora: Array.isArray(d.fora) ? d.fora : [],
      emAbertoDepois: d.emAbertoDepois ?? null,
      impressoPor: await this.nomeDe(tenantId, quem.colaboradorId),
      agora: new Date(),
    });
    // Papel do caixa do delivery: sai onde "Onde cada documento sai › Caixa do delivery" manda (22/12/2026); sem a lista, como sempre.
    return this.producao.imprimirTextoNoCaixa(tenantId, atual ?? row.unidade_id ?? null, terminalId, linhas, { documento: 'caixa_delivery' });
  }

  // ── Os pedidos do dia e do turno (AE-15) ──────────────────────────────────────────────────────────────────────────────────

  /** Os últimos turnos do caixa de entregas da loja, o mais novo primeiro (o seletor "Turno do caixa de entregas"). */
  private async turnosDeEntrega(tenantId: string, atual: string | null, so?: string): Promise<TurnoDeEntrega[]> {
    const r: any = await this.db.execute(sql`
      select cs.id::text as id, cs.turno_numero, cs.aberta_em, cs.fechada_em, c.nome as aberta_por
        from caixa_sessao cs
        left join colaborador c on c.id = cs.aberta_por_id and c.tenant_id = cs.tenant_id
       where cs.tenant_id = ${tenantId}::uuid and cs.origem = 'delivery'
         ${so ? sql`and cs.id = ${so}::uuid` : sql``}
         ${sqlUnidadeOuRede('cs.unidade_id', atual)}
       order by cs.aberta_em desc, cs.id desc
       limit ${TURNOS_NO_SELETOR}`);
    return ((r.rows ?? r) as any[]).map((x) => ({
      id: String(x.id),
      numero: x.turno_numero != null ? Number(x.turno_numero) : null,
      abertaEm: iso(x.aberta_em) as string,
      fechadaEm: iso(x.fechada_em),
      abertaPor: x.aberta_por ?? null,
    }));
  }

  /** O período escolhido: hoje e outro dia pelo fuso da operação; o turno pelas horas do caixa de entregas (até agora, se aberto). */
  private async periodoDaConsulta(tenantId: string, atual: string | null, q: ConsultaDoRelatorio) {
    const turnos = await this.turnosDeEntrega(tenantId, atual);
    if (q.periodo === 'turno') {
      let t = q.turnoId ? turnos.find((x) => x.id === q.turnoId) : undefined;
      if (q.turnoId && !t) [t] = await this.turnosDeEntrega(tenantId, atual, q.turnoId);
      if (q.turnoId && !t) throw new NotFoundException('Este turno não é do caixa de entregas desta loja.');
      t ??= turnos.find((x) => !x.fechadaEm) ?? turnos[0];
      if (!t) throw new BadRequestException('O caixa de entregas ainda não teve nenhum turno. Escolha "Hoje" ou outro dia.');
      const periodo: PeriodoDoRelatorio = { tipo: 'turno', dia: dataNoFuso(new Date(t.abertaEm)), inicio: t.abertaEm, fim: t.fechadaEm, turno: t };
      return { periodo, turnos };
    }
    const dia = q.periodo === 'dia' && q.dia ? q.dia : hojeISO();
    const periodo: PeriodoDoRelatorio = { tipo: q.periodo === 'dia' ? 'dia' : 'hoje', dia, inicio: null, fim: null, turno: null };
    return { periodo, turnos };
  }

  /**
   * Os pedidos de entrega do período, TODOS (o teto é de segurança: mais que ele, a consulta recusa em vez de somar pela metade —
   * V153), sem os que ainda esperam o Pix ou nunca chegaram à loja (V170), da loja em uso, com as formas recebidas e a marca do
   * "finalizou sozinho". O `raw` vem só com o que a regra lê (quem entrega e o detalhe do cartão): ele é grande.
   * A loja é ESTRITA (`condUnidade`, V48 — a régua dos relatórios de pedido, ERR-1606): o relatório SOMA, e o pedido sem loja
   * entrando em toda loja faria as lojas somadas passarem do total; ele aparece só com "todas" (o presidente). O Painel e o
   * acerto seguem com "da loja ou sem loja" — lá o pedido sem loja não pode sumir do quadro nem ficar sem receber.
   */
  private async pedidosDoPeriodo(tenantId: string, atual: string | null, per: PeriodoDoRelatorio): Promise<PedidoDoRelatorio[]> {
    const { raw: _raw, itens: _itens, ...colunas } = getTableColumns(pedidoExterno);
    const quando =
      per.tipo === 'turno'
        ? and(gte(pedidoExterno.criadoEm, new Date(per.inicio as string)), per.fim ? lte(pedidoExterno.criadoEm, new Date(per.fim)) : undefined)
        : noPeriodoDeDias(pedidoExterno.criadoEm, per.dia, per.dia);
    const rows: any[] = await this.db
      .select({ ...colunas, raw: rawDoPagamento(), vendaStatus: comanda.status, vendaCanceladaEm: comanda.canceladaEm, vendaMotivo: comanda.motivoCancelamento })
      .from(pedidoExterno)
      .leftJoin(comanda, and(eq(comanda.id, pedidoExterno.comandaId), eq(comanda.tenantId, pedidoExterno.tenantId)))
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          quando,
          sql`${pedidoExterno.tipo} <> 'retirada'`,
          isNull(pedidoExterno.deletedAt),
          sql`not ${sqlEsperaOPagamentoOnline('pedido_externo')}`,
          condUnidade(pedidoExterno.unidadeId, atual),
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm), desc(pedidoExterno.id))
      .limit(TETO_DO_RELATORIO + 1);
    if (rows.length > TETO_DO_RELATORIO)
      throw new BadRequestException(`O período tem mais de ${TETO_DO_RELATORIO} pedidos de entrega. Escolha um turno do caixa.`);
    // As formas do pagamento dividido gravadas no recebimento (só dos pedidos recebidos na porta).
    const recebidos = rows.filter((p) => p.pago === true && p.caixaSessaoId).map((p) => String(p.id));
    const divisao = new Map<string, { forma: unknown; valor: unknown }[]>();
    for (let i = 0; i < recebidos.length; i += 1000) {
      const d: any = await this.db.execute(sql`
        select pedido_externo_id::text as pedido_id, forma, valor
          from pedido_externo_pagamento
         where tenant_id = ${tenantId}::uuid and pedido_externo_id = any(${listaDeUuids(recebidos.slice(i, i + 1000))}::uuid[])
         order by pedido_externo_id, id`);
      for (const l of (d.rows ?? d) as any[]) divisao.set(l.pedido_id, [...(divisao.get(l.pedido_id) ?? []), { forma: l.forma, valor: l.valor }]);
    }
    // "Finalizado sozinho": a auditoria da rotina do pago entregue (AE-14), desde o começo do período.
    const pagosConcluidos = rows.filter((p) => p.status === 'concluido' && p.pago === true && !p.caixaSessaoId).map((p) => String(p.id));
    const sozinhos = new Set<string>();
    const desde = per.tipo === 'turno' ? sql`${new Date(per.inicio as string)}` : sql`(${per.dia}::date::timestamp at time zone ${FUSO_SQL})`;
    for (let i = 0; i < pagosConcluidos.length; i += 1000) {
      const a: any = await this.db.execute(sql`
        select distinct entidade_id::text as id
          from audit_log
         where tenant_id = ${tenantId}::uuid and acao = 'finalizou_sozinho' and created_at >= ${desde}
           and entidade_id = any(${listaDeUuids(pagosConcluidos.slice(i, i + 1000))}::uuid[])`);
      for (const l of (a.rows ?? a) as any[]) sozinhos.add(String(l.id));
    }
    return rows.map((p) => linhaDoRelatorio(p, divisao.get(String(p.id)) ?? [], sozinhos.has(String(p.id))));
  }

  /** O que a tela e a impressão leem: o período, os turnos, os pedidos e os entregadores do seletor. */
  private async montar(tenantId: string, atual: string | null, q: ConsultaDoRelatorio) {
    const { periodo, turnos } = await this.periodoDaConsulta(tenantId, atual, q);
    const [pedidos, ativos] = await Promise.all([
      this.pedidosDoPeriodo(tenantId, atual, periodo),
      this.delivery.entregadoresParaDespacho(tenantId),
    ]);
    const seletor = new Map<string, string | null>(ativos.map((a) => [a.id, a.nome]));
    for (const p of pedidos) if (p.entregadorId && !seletor.has(p.entregadorId)) seletor.set(p.entregadorId, p.entregadorNome);
    const entregadores = [...seletor.entries()]
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => String(a.nome ?? '').localeCompare(String(b.nome ?? ''), 'pt-BR') || a.id.localeCompare(b.id));
    const filtros: FiltrosDoRelatorio = { forma: q.forma, entregador: q.entregador, busca: q.busca, situacao: q.situacao };
    const r = montarRelatorio(pedidos, filtros);
    // Com um entregador escolhido: o que ele tem em aberto com a loja, de qualquer dia (abre o acerto dele).
    let emAberto: { comandas: number; apresentar: number } | null = null;
    if (q.entregador && ehUuid(q.entregador)) {
      const { comandas } = await this.comandasEmAberto(tenantId, atual, { id: q.entregador });
      emAberto = { comandas: comandas.length, apresentar: somarComandas(comandas).total.apresentar };
    }
    return { periodo, turnos, entregadores, filtros, ...r, emAberto };
  }

  /**
   * OS PEDIDOS DO DIA E DO TURNO (AE-15): hoje, outro dia ou um turno do caixa de entregas; os filtros por forma (o pedido
   * dividido entra com a parte de cada forma), por entregador (com "sem" e "canal"), a busca e a situação; as contagens de cada
   * situação dentro dos outros filtros; a soma por forma, fora os cancelados; a página (`limite`) — os filtros e as contagens
   * valem para o período inteiro, antes da página (V39).
   * `verFin` = "Ver valores em R$" (`ver_financeiro`, V48 c — a régua do relatório de entregas, ERR-1616): sem ela, o total e o
   * valor de cada forma do pedido, a soma e o "em aberto" vêm NULOS e `verFinanceiro: false` — as formas, as situações e as
   * quantidades seguem iguais, e a ordem é a da hora (nunca o valor). Padrão `false`: quem esquece de passar não entrega R$.
   */
  async relatorioPedidos(
    tenantId: string,
    atual: string | null,
    q: ConsultaDoRelatorio,
    verFin = false,
  ): Promise<{
    periodo: PeriodoDoRelatorio;
    turnos: TurnoDeEntrega[];
    entregadores: { id: string; nome: string | null }[];
    contagem: ContagemDoRelatorio;
    soma: SomaNaResposta;
    total: number;
    pedidos: PedidoNaResposta[];
    emAberto: { comandas: number; apresentar: number | null } | null;
    verFinanceiro: boolean;
  }> {
    const m = await this.montar(tenantId, atual, q);
    const pagina = m.lista.slice(0, q.limite);
    return {
      periodo: m.periodo,
      turnos: m.turnos,
      entregadores: m.entregadores,
      contagem: m.contagem,
      soma: verFin ? m.soma : somaSemValores(m.soma),
      total: m.lista.length,
      pedidos: verFin ? pagina : pagina.map(pedidoSemValores),
      emAberto: m.emAberto && { comandas: m.emAberto.comandas, apresentar: verFin ? m.emAberto.apresentar : null },
      verFinanceiro: verFin,
    };
  }

  /**
   * "🖨 IMPRIMIR A LISTA" (AE-15): todos os pedidos do filtro, montados no servidor, na impressora do caixa. `verFin`: a mesma
   * régua da tela — sem "Ver valores em R$", a lista sai sem nenhum valor (padrão `false`).
   */
  async imprimirLista(
    tenantId: string,
    atual: string | null,
    terminalId: string | null,
    quem: QuemConclui,
    q: ConsultaDoRelatorio,
    verFin = false,
  ) {
    const m = await this.montar(tenantId, atual, q);
    const linhas = linhasDaLista({
      periodo: m.periodo,
      filtros: m.filtros,
      nomeDoEntregador: q.entregador ? m.entregadores.find((e) => e.id === q.entregador)?.nome ?? null : null,
      pedidos: m.lista,
      soma: m.soma,
      cancelados: m.cancelados,
      emAberto: m.emAberto,
      impressoPor: await this.nomeDe(tenantId, quem.colaboradorId),
      agora: new Date(),
      comValores: verFin,
    });
    return this.producao.imprimirTextoNoCaixa(tenantId, atual, terminalId, linhas, { documento: 'caixa_delivery' });
  }
}
