import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { periodoDaConsulta } from '../../common/periodo';
import { paraCentavos, paraReais, percentualCentavos } from '../../util/dinheiro';
import {
  categoriaProduto,
  fidelidadeAjuste,
  fidelidadeCliente,
  fidelidadePlano,
  fidelidadePonto,
  fidelidadeResgate,
  produto,
} from '../../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */
const soDigitos = (s?: string) => (s ?? '').replace(/\D/g, '');
const RECOMPENSAS = ['percentual_proximo', 'percentual_produtos', 'valor_fixo'];
const QUALIFICADORES = ['qualquer', 'categoria', 'produto'];

// Descrição legível do prêmio do plano (para UI pública e comprovante).
function descreverRecompensa(p: any): string {
  const v = Number(p.recompensaValor) || 0;
  if (p.recompensaTipo === 'valor_fixo') return `R$ ${v.toFixed(2)} de desconto no próximo pedido`;
  if (p.recompensaTipo === 'percentual_produtos') return `${v}% OFF em produtos selecionados`;
  return `${v}% OFF no próximo pedido`;
}

/**
 * O plano VALE — pontua e aparece na vitrine: ligado E na situação 'ativo' (PROMO-R1-37). A MESMA régua na pontuação, na
 * vitrine e no estado do cliente (V74): antes a vitrine olhava só o "ligado" e a pontuação, os dois — o plano finalizado e
 * reativado voltava à vitrine e o pedido ganhava zero ponto.
 */
export function planoValendo(p: { ativo?: boolean | null; status?: string | null }): boolean {
  return p.ativo === true && p.status === 'ativo';
}

@Injectable()
export class FidelidadeService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ===== Gestão (autenticado) =====
  listarPlanos(tenantId: string) {
    return this.db
      .select()
      .from(fidelidadePlano)
      .where(eq(fidelidadePlano.tenantId, tenantId))
      .orderBy(desc(fidelidadePlano.criadoEm));
  }

  async salvarPlano(tenantId: string, unidadeId: string | null, dto: any) {
    if (!dto?.nome?.trim()) throw new BadRequestException('Informe o nome do plano.');
    const vals = {
      nome: dto.nome.trim(),
      ativo: dto.ativo != null ? !!dto.ativo : true,
      qualificadorTipo: QUALIFICADORES.includes(dto.qualificadorTipo) ? dto.qualificadorTipo : 'qualquer',
      // Multi-categoria/produto (mig 233). Mantém qualificadorId (legado) = 1º id p/ compat.
      qualificadorIds:
        dto.qualificadorTipo === 'qualquer'
          ? []
          : Array.isArray(dto.qualificadorIds)
            ? dto.qualificadorIds.filter(Boolean)
            : dto.qualificadorId
              ? [dto.qualificadorId]
              : [],
      qualificadorId:
        dto.qualificadorTipo === 'qualquer'
          ? null
          : (Array.isArray(dto.qualificadorIds) ? dto.qualificadorIds.filter(Boolean)[0] : null) ?? dto.qualificadorId ?? null,
      pontosMeta: Math.max(1, Number(dto.pontosMeta) || 1),
      recompensaTipo: RECOMPENSAS.includes(dto.recompensaTipo) ? dto.recompensaTipo : 'percentual_proximo',
      recompensaValor: String(Number(dto.recompensaValor) || 0),
      recompensaProdutos: Array.isArray(dto.recompensaProdutos) ? dto.recompensaProdutos : [],
      prazoResgateDias: dto.prazoResgateDias ? Number(dto.prazoResgateDias) || null : null,
    };
    if (dto.id) {
      // PROMO-R1-37: "ligado" e a situação mudam JUNTOS. Reativar (marcar Ativo) o plano finalizado o devolve à situação
      // 'ativo' — antes ficava ligado e 'finalizando': a vitrine o mostrava e o pedido ganhava zero ponto. Desligar mantém a
      // situação (o finalizado segue finalizado; o ativo desligado fica pausado).
      const [row] = await this.db
        .update(fidelidadePlano)
        .set(vals.ativo ? { ...vals, status: 'ativo' } : vals)
        .where(and(eq(fidelidadePlano.id, dto.id), eq(fidelidadePlano.tenantId, tenantId)))
        .returning();
      if (!row) throw new NotFoundException('Plano não encontrado.');
      return row;
    }
    const [row] = await this.db
      .insert(fidelidadePlano)
      .values({ tenantId, unidadeId, status: 'ativo', ...vals })
      .returning();
    return row;
  }

  // Exclui o plano — todos os pontos e prêmios pendentes somem (aviso na UI).
  async removerPlano(tenantId: string, id: string) {
    const [p] = await this.db
      .select({ id: fidelidadePlano.id })
      .from(fidelidadePlano)
      .where(and(eq(fidelidadePlano.id, id), eq(fidelidadePlano.tenantId, tenantId)));
    if (!p) throw new NotFoundException('Plano não encontrado.');
    // fidelidade_cliente não tem FK para o plano — limpa manualmente.
    await this.db
      .delete(fidelidadeCliente)
      .where(and(eq(fidelidadeCliente.tenantId, tenantId), eq(fidelidadeCliente.planoId, id)));
    await this.db.delete(fidelidadePlano).where(eq(fidelidadePlano.id, id)); // cascade: ponto + resgate
    return { ok: true };
  }

  // Finaliza: não gera mais pontos, mas mantém os prêmios já conquistados até
  // que todos resgatem. Volta a 'ativo' se reativar.
  async finalizarPlano(tenantId: string, id: string) {
    const [row] = await this.db
      .update(fidelidadePlano)
      .set({ status: 'finalizando', ativo: false })
      .where(and(eq(fidelidadePlano.id, id), eq(fidelidadePlano.tenantId, tenantId)))
      .returning();
    if (!row) throw new NotFoundException('Plano não encontrado.');
    return row;
  }

  // Participantes de um plano (saldo por telefone), com busca opcional.
  async participantes(tenantId: string, planoId: string, telefone?: string) {
    const tel = soDigitos(telefone);
    const cond = [eq(fidelidadeCliente.tenantId, tenantId), eq(fidelidadeCliente.planoId, planoId)];
    if (tel) cond.push(sql`${fidelidadeCliente.telefone} like ${'%' + tel + '%'}`);
    return this.db
      .select()
      .from(fidelidadeCliente)
      .where(and(...cond))
      .orderBy(desc(fidelidadeCliente.pontos))
      .limit(200);
  }

  // Ajuste manual de pontos (adicionar/retirar) buscando pelo telefone.
  //
  // PROMO-R1-38: a retirada acima do saldo é RECUSADA (400 com o saldo que dá para retirar) e o saldo da resposta é o GRAVADO,
  // lido na mesma transação depois do recálculo. Antes o extrato gravava a retirada inteira (−3 com saldo 1), o gatilho
  // segurava o saldo em zero e a resposta fazia a conta à parte: o acréscimo seguinte "informava" 1 e o banco tinha 0 (os −3
  // ainda pesavam no extrato). Um ajuste por vez no saldo deste telefone neste plano (a trava da transação).
  async ajustarPontos(tenantId: string, planoId: string, dto: any) {
    const tel = soDigitos(dto?.telefone);
    if (!tel) throw new BadRequestException('Informe o telefone.');
    const delta = Math.trunc(Number(dto?.delta) || 0);
    if (!delta) throw new BadRequestException('Informe quantos pontos adicionar ou retirar.');
    return this.db.transaction(async (tx: any) => {
      const [plano] = await tx
        .select()
        .from(fidelidadePlano)
        .where(and(eq(fidelidadePlano.id, planoId), eq(fidelidadePlano.tenantId, tenantId)));
      if (!plano) throw new NotFoundException('Plano não encontrado.');
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fidelidade-saldo:${tenantId}`}), hashtext(${`${planoId}:${tel}`}))`);
      // O ajuste manual virou LANÇAMENTO (mig 274). Antes era escrito direto no número do
      // saldo — não aparecia em lugar nenhum, não sincronizava e, com o saldo passando a ser
      // recalculado do extrato, sumiria no ponto seguinte. O gatilho recalcula o saldo a
      // partir daqui; este método não escreve o número.
      const saldo = await this.saldo(tenantId, planoId, tel, tx);
      if (saldo + delta < 0)
        throw new BadRequestException(
          saldo > 0
            ? `O cliente tem ${saldo} ponto(s) neste plano: dá para retirar até ${saldo}.`
            : 'O cliente não tem pontos neste plano para retirar.',
        );
      await tx.insert(fidelidadeAjuste).values({
        tenantId,
        planoId,
        telefone: tel,
        clienteId: dto.clienteId ?? null,
        delta,
        motivo: typeof dto?.motivo === 'string' ? dto.motivo.slice(0, 200) : null,
      });
      let premios = 0;
      // Crédito manual pode cruzar a meta (gera prêmio) uma ou mais vezes — cada prêmio gerado desconta o custo dele no
      // recálculo do gatilho; o saldo de cada volta é o gravado.
      let novo = await this.saldo(tenantId, planoId, tel, tx);
      while (plano.pontosMeta >= 1 && novo >= plano.pontosMeta) {
        await this.gerarResgate(tenantId, plano, tel, dto.clienteId, undefined, tx);
        premios++;
        const depois = await this.saldo(tenantId, planoId, tel, tx);
        if (depois >= novo) break; // o recálculo não descontou: não gera outro (nunca um laço sem fim)
        novo = depois;
      }
      // Só o cadastro (nome/cliente) — o número vem do recálculo.
      await this.marcarCliente(tenantId, planoId, tel, dto.nome, dto.clienteId, tx);
      return { ok: true, saldo: await this.saldo(tenantId, planoId, tel, tx), premiosGerados: premios };
    });
  }

  // Relatório de prêmios resgatados por dia/semana/mês.
  async relatorioResgates(tenantId: string, periodo = 'dia') {
    const trunc = periodo === 'mes' ? 'month' : periodo === 'semana' ? 'week' : 'day';
    const r: any = await this.db.execute(sql`
      select to_char(date_trunc(${trunc}, ${noFuso('resgatado_em')}), 'YYYY-MM-DD') as periodo, -- o dia de Brasília (V46)
             count(*)::int as total
      from fidelidade_resgate
      where tenant_id = ${tenantId} and status = 'resgatado' and resgatado_em is not null
      group by 1 order by 1 desc limit 60
    `);
    return (r?.rows ?? r).map((x: any) => ({ periodo: x.periodo, total: Number(x.total) }));
  }

  // Relatório detalhado de resgates por período (data início/fim) + cliente.
  async relatorioPeriodo(tenantId: string, inicio?: string, fim?: string, telefone?: string) {
    const tel = soDigitos(telefone);
    // A irmã do PROMO-R1-12 (a mesma aba de Relatórios): o período é de DIAS da operação, no fuso dela, fim exclusivo (V46).
    const periodo = periodoDaConsulta(inicio, fim);
    const cond = [
      eq(fidelidadeResgate.tenantId, tenantId),
      eq(fidelidadeResgate.status, 'resgatado'),
      noPeriodoDeDias(fidelidadeResgate.resgatadoEm, periodo.inicio, periodo.fim),
    ];
    if (tel) cond.push(sql`${fidelidadeResgate.telefone} like ${'%' + tel + '%'}`);
    const rows = await this.db
      .select({
        id: fidelidadeResgate.id,
        telefone: fidelidadeResgate.telefone,
        resgatadoEm: fidelidadeResgate.resgatadoEm,
        plano: fidelidadePlano.nome,
        recompensaTipo: fidelidadePlano.recompensaTipo,
        recompensaValor: fidelidadePlano.recompensaValor,
      })
      .from(fidelidadeResgate)
      .leftJoin(fidelidadePlano, eq(fidelidadePlano.id, fidelidadeResgate.planoId))
      .where(and(...cond))
      .orderBy(desc(fidelidadeResgate.resgatadoEm))
      .limit(500);
    return rows.map((r) => ({
      id: r.id,
      telefone: r.telefone,
      resgatadoEm: r.resgatadoEm,
      premio: r.plano ?? 'Prêmio',
      detalhe: descreverRecompensa({ recompensaTipo: r.recompensaTipo, recompensaValor: r.recompensaValor }),
    }));
  }

  // ===== Motor de pontos (chamado no checkout) =====
  async pontuarPedido(
    tenantId: string,
    dados: { telefone?: string; clienteId?: string; nome?: string; pedidoId: string; produtoIds: string[] },
    intervaloHoras = 3,
  ) {
    const tel = soDigitos(dados.telefone);
    if (!tel) return { pontosGanhos: 0, premios: [] as any[], aguardeIntervalo: false };
    const planos = await this.planosQueValem(tenantId);
    if (!planos.length) return { pontosGanhos: 0, premios: [] as any[], aguardeIntervalo: false };

    // Anti-abuso: exige um intervalo mínimo entre pedidos que pontuam (o lojista
    // configura; padrão 3h). Sem isso, o cliente fatia pedidos p/ acumular rápido.
    const horas = Math.max(0, Number(intervaloHoras) || 0);
    let aguardeIntervalo = false;
    if (horas > 0) {
      const desde = new Date(Date.now() - horas * 3600000);
      const [recente] = await this.db
        .select({ id: fidelidadePonto.id })
        .from(fidelidadePonto)
        .where(
          and(
            eq(fidelidadePonto.tenantId, tenantId),
            eq(fidelidadePonto.telefone, tel),
            eq(fidelidadePonto.estornado, false),
            gte(fidelidadePonto.criadoEm, desde),
            sql`${fidelidadePonto.pedidoId} <> ${dados.pedidoId}`,
          ),
        )
        .limit(1);
      if (recente) {
        // Pontuou há menos que o intervalo → não credita agora (informa o cliente).
        return { pontosGanhos: 0, premios: [] as any[], aguardeIntervalo: true, intervaloHoras: horas };
      }
    }

    // Categorias dos produtos do pedido (para qualificador 'categoria').
    const ids = [...new Set(dados.produtoIds)].filter(Boolean);
    const prods = ids.length
      ? await this.db
          .select({ id: produto.id, categoriaId: produto.categoriaId })
          .from(produto)
          .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ids)))
      : [];
    const prodSet = new Set(prods.map((p) => p.id));
    const catSet = new Set(prods.map((p) => p.categoriaId).filter(Boolean) as string[]);

    let pontosGanhos = 0;
    const premios: any[] = [];
    for (const plano of planos) {
      // Alvos: multi-categoria/produto (qualificadorIds), com fallback ao legado.
      const alvos: string[] =
        Array.isArray(plano.qualificadorIds) && plano.qualificadorIds.length
          ? (plano.qualificadorIds as string[])
          : plano.qualificadorId
            ? [plano.qualificadorId]
            : [];
      const qualifica =
        plano.qualificadorTipo === 'qualquer'
          ? true
          : plano.qualificadorTipo === 'categoria'
            ? alvos.some((id) => catSet.has(id))
            : alvos.some((id) => prodSet.has(id));
      if (!qualifica) continue;
      // Dedupe: 1 ponto por pedido por plano (índice único pedido+plano).
      const ins = await this.db
        .insert(fidelidadePonto)
        .values({
          tenantId,
          planoId: plano.id,
          telefone: tel,
          clienteId: dados.clienteId,
          pedidoId: dados.pedidoId,
        })
        .onConflictDoNothing()
        .returning({ id: fidelidadePonto.id });
      if (!ins.length) continue; // pedido já pontuou nesse plano
      pontosGanhos++;
      // ⚠️ Ler DEPOIS do insert: desde a mig 274 o gatilho já somou este ponto ao saldo.
      // Somar +1 aqui daria o prêmio um ponto antes da meta.
      let novo = await this.saldo(tenantId, plano.id, tel);
      if (novo >= plano.pontosMeta) {
        novo -= plano.pontosMeta;
        const resg = await this.gerarResgate(tenantId, plano, tel, dados.clienteId, dados.pedidoId);
        premios.push({ plano: plano.nome, recompensa: descreverRecompensa(plano), resgateId: resg.id });
      }
      await this.marcarCliente(tenantId, plano.id, tel, dados.nome, dados.clienteId);
    }
    return { pontosGanhos, premios, aguardeIntervalo: false };
  }

  // Estorno da fidelidade num pedido cancelado (perda FIXA — a loja não configura):
  //  - devolve (rola) o ponto ganho por este pedido em cada plano;
  //  - se o ponto COMPLETOU a meta e gerou um prêmio, remove o prêmio e faz o rollback
  //    da pontuação (soma a meta de volta ao saldo) — desde que o prêmio ainda não
  //    tenha sido USADO em outro pedido;
  //  - restaura o prêmio que o cliente CONSUMIU neste pedido (volta a 'resgatado'),
  //    pois o pedido não aconteceu.
  // Idempotente: marca o ponto como estornado; roda só sobre pontos não estornados.
  async estornarPedido(tenantId: string, pedidoId: string) {
    const pontos = await this.db
      .select()
      .from(fidelidadePonto)
      .where(
        and(
          eq(fidelidadePonto.tenantId, tenantId),
          eq(fidelidadePonto.pedidoId, pedidoId),
          eq(fidelidadePonto.estornado, false),
        ),
      );
    let premiosPerdidos = 0;
    for (const pt of pontos) {
      const [plano] = await this.db
        .select({ pontosMeta: fidelidadePlano.pontosMeta })
        .from(fidelidadePlano)
        .where(eq(fidelidadePlano.id, pt.planoId));
      const meta = plano?.pontosMeta ?? 1;
      // Prêmio(s) que ESTE pedido gerou neste plano (e que ainda não foram usados).
      const gerados = await this.db
        .select({ id: fidelidadeResgate.id })
        .from(fidelidadeResgate)
        .where(
          and(
            eq(fidelidadeResgate.tenantId, tenantId),
            eq(fidelidadeResgate.geradoPorPedidoId, pedidoId),
            eq(fidelidadeResgate.planoId, pt.planoId),
            sql`${fidelidadeResgate.status} in ('disponivel','resgatado')`,
          ),
        );
      const saldo = await this.saldo(tenantId, pt.planoId, pt.telefone);
      if (gerados.length) {
        // Rollback da meta: o ponto tinha "dado a volta" no saldo. Remove o prêmio e
        // devolve a meta menos o ponto deste pedido.
        await this.db.delete(fidelidadeResgate).where(
          inArray(fidelidadeResgate.id, gerados.map((g) => g.id)),
        );
        premiosPerdidos += gerados.length;
        // saldo recalculado pelo gatilho (ponto estornado + prêmio removido)
      } else {
        // saldo recalculado pelo gatilho (ponto estornado)
      }
      await this.db
        .update(fidelidadePonto)
        .set({ estornado: true })
        .where(eq(fidelidadePonto.id, pt.id));
    }
    // Prêmio que o cliente USOU neste pedido volta a ficar disponível para resgate.
    const restaurados = await this.db
      .update(fidelidadeResgate)
      .set({ status: 'resgatado', pedidoId: null })
      .where(
        and(
          eq(fidelidadeResgate.tenantId, tenantId),
          eq(fidelidadeResgate.pedidoId, pedidoId),
          eq(fidelidadeResgate.status, 'usado'),
        ),
      )
      .returning({ id: fidelidadeResgate.id });
    return {
      estornados: pontos.length,
      premiosPerdidos,
      premiosRestaurados: restaurados.length,
    };
  }

  /** Os planos que VALEM (pontuam e aparecem na vitrine) — a régua do `planoValendo`, no banco (PROMO-R1-37, V74). */
  private planosQueValem(tenantId: string) {
    return this.db
      .select()
      .from(fidelidadePlano)
      .where(and(eq(fidelidadePlano.tenantId, tenantId), eq(fidelidadePlano.ativo, true), eq(fidelidadePlano.status, 'ativo')));
  }

  // ===== Público (por token, via CardapioService) =====
  async planosPublicos(tenantId: string) {
    // A MESMA régua da pontuação (PROMO-R1-37): antes só o "ligado" — o plano ligado e 'finalizando' aparecia e não pontuava.
    const planos = await this.planosQueValem(tenantId);
    return planos.map((p) => ({
      id: p.id,
      nome: p.nome,
      pontosMeta: p.pontosMeta,
      recompensa: descreverRecompensa(p),
    }));
  }

  async statusCliente(tenantId: string, telefone: string) {
    const tel = soDigitos(telefone);
    if (!tel) return { planos: [], resgates: [] };
    await this.expirarVencidos(tenantId, tel);
    const planos = await this.db
      .select()
      .from(fidelidadePlano)
      .where(
        and(
          eq(fidelidadePlano.tenantId, tenantId),
          sql`${fidelidadePlano.status} <> 'encerrado'`,
        ),
      );
    const saldos = await this.db
      .select()
      .from(fidelidadeCliente)
      .where(and(eq(fidelidadeCliente.tenantId, tenantId), eq(fidelidadeCliente.telefone, tel)));
    const saldoPorPlano = new Map(saldos.map((s) => [s.planoId, s.pontos]));
    const resgates = await this.db
      .select()
      .from(fidelidadeResgate)
      .where(and(eq(fidelidadeResgate.tenantId, tenantId), eq(fidelidadeResgate.telefone, tel)))
      .orderBy(desc(fidelidadeResgate.ganhoEm))
      .limit(50);
    const planoById = new Map(planos.map((p) => [p.id, p]));
    return {
      planos: planos
        .filter((p) => planoValendo(p) || (saldoPorPlano.get(p.id) ?? 0) > 0)
        .map((p) => ({
          id: p.id,
          nome: p.nome,
          pontos: saldoPorPlano.get(p.id) ?? 0,
          pontosMeta: p.pontosMeta,
          recompensa: descreverRecompensa(p),
          // "Ativo" = pontua agora: a régua da pontuação e da vitrine (PROMO-R1-37).
          ativo: planoValendo(p),
        })),
      resgates: resgates.map((r) => ({
        id: r.id,
        plano: planoById.get(r.planoId)?.nome ?? 'Prêmio',
        recompensa: planoById.get(r.planoId) ? descreverRecompensa(planoById.get(r.planoId)) : '',
        status: r.status,
        ganhoEm: r.ganhoEm,
        prazoEm: r.prazoEm,
      })),
    };
  }

  // Prêmios já resgatados (status 'resgatado') prontos para abater no pedido.
  async premiosParaUsar(tenantId: string, telefone: string) {
    const tel = soDigitos(telefone);
    if (!tel) return [];
    const agora = new Date();
    await this.expirarVencidos(tenantId, tel, agora);
    const lidos = await this.db
      .select()
      .from(fidelidadeResgate)
      .where(
        and(
          eq(fidelidadeResgate.tenantId, tenantId),
          eq(fidelidadeResgate.telefone, tel),
          eq(fidelidadeResgate.status, 'resgatado'),
        ),
      );
    // O MESMO critério do `avaliarPremio` (V74): o vencido não entra na lista — nem se a marcação acima não gravou.
    const rows = lidos.filter((r) => !FidelidadeService.premioVencido(r.prazoEm, agora));
    if (!rows.length) return [];
    const planoIds = [...new Set(rows.map((r) => r.planoId))];
    const planos = await this.db
      .select()
      .from(fidelidadePlano)
      .where(inArray(fidelidadePlano.id, planoIds));
    const byId = new Map(planos.map((p) => [p.id, p]));
    return rows
      .map((r) => {
        const p = byId.get(r.planoId);
        if (!p) return null;
        return {
          id: r.id,
          plano: p.nome,
          recompensa: descreverRecompensa(p),
          recompensaTipo: p.recompensaTipo,
          recompensaValor: Number(p.recompensaValor) || 0,
          recompensaProdutos: (p.recompensaProdutos as string[]) ?? [],
        };
      })
      .filter(Boolean);
  }

  // Calcula o desconto de um prêmio para um carrinho (não muta nada).
  // PROMO-R1-39: em CENTAVOS, com um arredondamento só (`percentualCentavos`, como os cupons — ERR-1374). Antes `toFixed(2)` em
  // ponto flutuante: 10% de R$ 10,05 dava R$ 1,00 (1,005 é 1,00499…) e de R$ 10,15, R$ 1,01 — o certo é R$ 1,01 e R$ 1,02.
  static descontoPremio(
    recompensaTipo: string,
    recompensaValor: number,
    recompensaProdutos: string[],
    itens: { produtoId: string; precoUnitario: number; quantidade: number }[],
    subtotal: number,
  ): number {
    const v = Number(recompensaValor) || 0;
    const subtotalCent = paraCentavos(subtotal);
    if (recompensaTipo === 'valor_fixo') return paraReais(Math.min(subtotalCent, paraCentavos(v)));
    if (recompensaTipo === 'percentual_produtos') {
      const sel = new Set(recompensaProdutos ?? []);
      const baseCent = itens
        .filter((i) => sel.has(i.produtoId))
        .reduce((a, i) => a + Math.round(paraCentavos(i.precoUnitario) * (Number(i.quantidade) || 0)), 0);
      return paraReais(percentualCentavos(baseCent, v));
    }
    return paraReais(percentualCentavos(subtotalCent, v)); // percentual_proximo
  }

  // Avalia o prêmio no checkout: valida posse/estado e devolve o desconto.
  async avaliarPremio(
    tenantId: string,
    resgateId: string | undefined,
    telefone: string,
    itens: any[],
    subtotal: number,
  ): Promise<{ desconto: number; resgateId?: string; plano?: string }> {
    if (!resgateId) return { desconto: 0 };
    const tel = soDigitos(telefone);
    const [r] = await this.db
      .select()
      .from(fidelidadeResgate)
      .where(and(eq(fidelidadeResgate.id, resgateId), eq(fidelidadeResgate.tenantId, tenantId)));
    if (!r || r.telefone !== tel || r.status !== 'resgatado') return { desconto: 0 };
    if (FidelidadeService.premioVencido(r.prazoEm)) return { desconto: 0 };
    const [plano] = await this.db
      .select()
      .from(fidelidadePlano)
      .where(eq(fidelidadePlano.id, r.planoId));
    if (!plano) return { desconto: 0 };
    const desconto = FidelidadeService.descontoPremio(
      plano.recompensaTipo,
      Number(plano.recompensaValor) || 0,
      (plano.recompensaProdutos as string[]) ?? [],
      itens,
      subtotal,
    );
    return { desconto, resgateId: r.id, plano: plano.nome };
  }

  /** Marca o prêmio como usado no pedido e diz se marcou (CAR-B-05): `false` = outro pedido já o usou. Na transação de quem chama. */
  async marcarPremioUsado(tenantId: string, resgateId: string, pedidoId: string, tx: any = this.db): Promise<boolean> {
    const r = await tx
      .update(fidelidadeResgate)
      .set({ status: 'usado', pedidoId })
      .where(
        and(
          eq(fidelidadeResgate.id, resgateId),
          eq(fidelidadeResgate.tenantId, tenantId),
          eq(fidelidadeResgate.status, 'resgatado'),
        ),
      )
      .returning({ id: fidelidadeResgate.id });
    return r.length > 0;
  }

  async resgatar(tenantId: string, resgateId: string, telefone: string) {
    const tel = soDigitos(telefone);
    const [r] = await this.db
      .select()
      .from(fidelidadeResgate)
      .where(and(eq(fidelidadeResgate.id, resgateId), eq(fidelidadeResgate.tenantId, tenantId)));
    if (!r || r.telefone !== tel) throw new NotFoundException('Prêmio não encontrado.');
    if (r.status !== 'disponivel')
      throw new BadRequestException(r.status === 'expirado' ? 'Prêmio expirado.' : 'Prêmio já resgatado.');
    if (FidelidadeService.premioVencido(r.prazoEm)) {
      await this.db
        .update(fidelidadeResgate)
        .set({ status: 'expirado' })
        .where(eq(fidelidadeResgate.id, r.id));
      throw new BadRequestException('Prêmio expirado.');
    }
    await this.db
      .update(fidelidadeResgate)
      .set({ status: 'resgatado', resgatadoEm: new Date() })
      .where(eq(fidelidadeResgate.id, r.id));
    return { ok: true };
  }

  // ===== Helpers de saldo/resgate =====
  /** O saldo GRAVADO (o gatilho recalcula do extrato). `executor`: a transação de quem chama (V136). */
  private async saldo(tenantId: string, planoId: string, tel: string, executor: any = this.db): Promise<number> {
    const [row] = await executor
      .select({ pontos: fidelidadeCliente.pontos })
      .from(fidelidadeCliente)
      .where(
        and(
          eq(fidelidadeCliente.tenantId, tenantId),
          eq(fidelidadeCliente.planoId, planoId),
          eq(fidelidadeCliente.telefone, tel),
        ),
      );
    return row?.pontos ?? 0;
  }

  // Guarda só o CADASTRO do participante (nome e ligação com o cliente). O número de
  // pontos NÃO é escrito aqui desde a mig 274: ele é recalculado por gatilho a partir dos
  // pontos, dos ajustes e dos prêmios — que sincronizam. Escrever o número à mão aqui
  // significaria somar duas vezes (o gatilho já somou) e desfazer o que chegou da nuvem.
  private async marcarCliente(
    tenantId: string,
    planoId: string,
    tel: string,
    nome?: string,
    clienteId?: string,
    executor: any = this.db,
  ) {
    if (!nome && !clienteId) return;
    const [ja] = await executor
      .select({ id: fidelidadeCliente.id })
      .from(fidelidadeCliente)
      .where(
        and(
          eq(fidelidadeCliente.tenantId, tenantId),
          eq(fidelidadeCliente.planoId, planoId),
          eq(fidelidadeCliente.telefone, tel),
        ),
      );
    if (ja) {
      await executor
        .update(fidelidadeCliente)
        .set({ nome: nome ?? undefined, clienteId: clienteId ?? undefined })
        .where(eq(fidelidadeCliente.id, ja.id));
      return;
    }
    await executor
      .insert(fidelidadeCliente)
      .values({ tenantId, planoId, telefone: tel, nome: nome ?? null, clienteId: clienteId ?? null, pontos: 0 });
  }

  /**
   * Gera o prêmio que completou a meta. PROMO-R1-30: o prêmio GUARDA quanto custou (`pontos_custo` = a meta de AGORA) e o
   * recálculo do saldo desconta esse número — editar a meta depois vale só para os próximos prêmios. Antes o gatilho
   * descontava a meta de hoje de cada prêmio já ganho: a cartela de 3 que virou 5 tirava 5 do prêmio que custou 3.
   */
  private async gerarResgate(
    tenantId: string,
    plano: any,
    tel: string,
    clienteId?: string,
    geradoPorPedidoId?: string,
    executor: any = this.db,
  ) {
    const prazoEm = plano.prazoResgateDias
      ? new Date(Date.now() + Number(plano.prazoResgateDias) * 86400000)
      : null;
    const [row] = await executor
      .insert(fidelidadeResgate)
      .values({
        tenantId,
        planoId: plano.id,
        telefone: tel,
        clienteId: clienteId ?? null,
        prazoEm,
        geradoPorPedidoId: geradoPorPedidoId ?? null,
        pontosCusto: Number(plano.pontosMeta) || null,
      })
      .returning({ id: fidelidadeResgate.id });
    return row;
  }

  /**
   * O prêmio passou do prazo? A ÚNICA régua do vencimento (PROMO-R1-11, V74): a lista de prêmios prontos, o desconto no pedido,
   * o "Resgatar" e a marcação de expirado usam esta — antes a lista mostrava o prêmio resgatado vencido e a aplicação dava zero.
   */
  static premioVencido(prazoEm: Date | string | null | undefined, agora: Date = new Date()): boolean {
    return !!prazoEm && new Date(prazoEm).getTime() < agora.getTime();
  }

  /**
   * Marca como 'expirado' o prêmio do telefone que passou do prazo — o GANHO ('disponivel') e o já RESGATADO e ainda não usado
   * (PROMO-R1-11: antes só o ganho; o resgatado vencido seguia "pronto para usar" na lista e o pedido dava desconto zero). A
   * hora é a do serviço (`agora`), a mesma do `premioVencido`.
   */
  private async expirarVencidos(tenantId: string, tel: string, agora: Date = new Date()) {
    await this.db
      .update(fidelidadeResgate)
      .set({ status: 'expirado' })
      .where(
        and(
          eq(fidelidadeResgate.tenantId, tenantId),
          eq(fidelidadeResgate.telefone, tel),
          inArray(fidelidadeResgate.status, ['disponivel', 'resgatado']),
          sql`${fidelidadeResgate.prazoEm} is not null and ${fidelidadeResgate.prazoEm} < ${agora}`,
        ),
      );
  }
}
