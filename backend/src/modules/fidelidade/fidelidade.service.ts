import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { uuidDeChave } from '../../common/id-deterministico';
import { noFuso, noPeriodoAte } from '../../common/fuso-sql';
import { periodoDaTela } from '../../common/periodo';
import { chaveTelefone, formasDaChaveTelefone, telefoneCadastro } from '../../common/telefone-chave';
import { sqlEsperaOPagamentoOnline } from '../delivery/deve-materializar';
import {
  categoriaProduto,
  fidelidadeAjuste,
  fidelidadeCliente,
  fidelidadePlano,
  fidelidadePonto,
  fidelidadeResgate,
  produto,
} from '../../db/schema';
import {
  CANAL_QUE_PONTUA,
  alvosDoPlano,
  contaNoPlano,
  contasDeFora,
  ehUuid,
  motivoDeFora,
  osDaquiJaContaram,
  produtosDosItens,
  regraDoPonto,
  type ProdutosDoPedido,
} from './quem-conta-ponto';
import { contaDoPremio, descricaoDoPremio, produtosDoPremio, type LinhaDoPremio, type PremioDoPlano } from './premio-do-plano';

/* eslint-disable @typescript-eslint/no-explicit-any */
const RECOMPENSAS = ['percentual_proximo', 'percentual_produtos', 'valor_fixo'];
const QUALIFICADORES = ['qualquer', 'categoria', 'produto'];
/** Quantos pedidos fora da conta se leem por cliente (o telefone genérico do balcão não traz a loja inteira). */
const LIMITE_DE_FORA = 500;

/** O prêmio de um plano como o cliente e a loja leem, com os produtos que ele pode escolher (os marcados à venda no cardápio). */
export type PremioDescrito = {
  recompensa: string;
  recompensaLoja: string;
  produtos: { id: string; nome: string }[];
  /** O nome de cada produto marcado, também o que saiu do cardápio (o que já está no pedido se acha por aqui). */
  nomePorId: Map<string, string>;
};

/** O prêmio conferido num pedido. `produto`: o que saiu por conta da loja. `semProduto`: o prêmio vale, e nenhum dos marcados está no pedido. */
export type PremioAvaliado = {
  desconto: number;
  resgateId?: string;
  plano?: string;
  recompensa?: string;
  produto?: string | null;
  semProduto?: { id: string; nome: string }[];
};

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
  private readonly logger = new Logger(FidelidadeService.name);
  private zerando = false;
  private refazendo = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ===== O saldo nunca fica negativo (regra do dono, 07/12/2026; ERR-1546) =====
  //
  // "Os pontos ou cashback nunca ficam negativos, ficam somente zerados. Cliente não pode dever cashback nem ponto de
  // fidelidade." Os pontos são a conta do extrato — pontos válidos + ajustes − o custo dos prêmios —, nunca abaixo de zero
  // (gatilho da 274/563). Mas a CONTA podia ficar negativa: o ponto de um pedido cancelado que já tinha pago um prêmio
  // usado saía, o saldo mostrava 0 e a dívida escondida comia os próximos pontos. A falta é ZERADA por um ajuste
  // (`fidelidade_ajuste`, que entra na conta e sincroniza) com exatamente a falta:
  //  - no estorno do pedido, na mesma transação e trava, com o id tirado do PONTO estornado (os dois lados que estornarem o
  //    mesmo ponto chegam ao mesmo id — V42);
  //  - de hora em hora, só na nuvem, para a conta negativa que sobrar (a de antes desta regra, ou o prêmio na loja e o estorno
  //    na nuvem ao mesmo tempo), com o id tirado da conta (ganhos, ajustes, custo) — e só depois de 10 min sem mexer, para a
  //    linha que a loja ainda está mandando (o ajuste do estorno, a exclusão do prêmio) chegar antes. A migration 567 faz a
  //    MESMA gravação para a conta negativa que já existia (V74).
  static readonly MOTIVO_ZERADO = 'Saldo zerado: o cliente nunca fica devendo pontos (o que já foi usado em prêmio se perde).';

  /**
   * O ajuste que zera a conta negativa de cada participante (`filtro` recorta, sobre `c` = `fidelidade_cliente`). `chave`: o id
   * do ajuste (o padrão sai da conta de agora; o estorno passa o do ponto). A conta é a do gatilho (`fidelidade_pontos_do_extrato`).
   */
  static lancarZerados(filtro: SQL, chave?: SQL): SQL {
    const id =
      chave ??
      sql`md5('fidelidade-zerado' || x.tenant_id::text || x.plano_id::text || x.telefone || x.ganhos::text || ':' || x.ajustes::text || ':' || x.custo::text)::uuid`;
    return sql`
      insert into fidelidade_ajuste (id, tenant_id, plano_id, telefone, cliente_id, delta, motivo)
      select ${id}, x.tenant_id, x.plano_id, x.telefone, x.cliente_id, -(x.ganhos + x.ajustes - x.custo),
             ${FidelidadeService.MOTIVO_ZERADO}
        from (${FidelidadeService.contas(filtro)}) x
       where x.ganhos + x.ajustes - x.custo < 0
      on conflict (id) do nothing
      returning id`;
  }

  /** A conta de cada participante (`filtro` recorta, sobre `c`): a do gatilho `fidelidade_pontos_do_extrato`, sem o piso de zero. */
  private static contas(filtro: SQL): SQL {
    return sql`
      select c.id, c.tenant_id, c.plano_id, c.telefone, c.cliente_id,
             (select count(*) from fidelidade_ponto p
               where p.tenant_id = c.tenant_id and p.plano_id = c.plano_id and p.telefone = c.telefone
                 and p.estornado = false)::int as ganhos,
             (select coalesce(sum(a.delta), 0) from fidelidade_ajuste a
               where a.tenant_id = c.tenant_id and a.plano_id = c.plano_id and a.telefone = c.telefone)::int as ajustes,
             (select coalesce(sum(coalesce(r.pontos_custo, coalesce(pl.pontos_meta, 0), 0)), 0) from fidelidade_resgate r
               where r.tenant_id = c.tenant_id and r.plano_id = c.plano_id and r.telefone = c.telefone)::int as custo
        from fidelidade_cliente c
        join fidelidade_plano pl on pl.id = c.plano_id and pl.tenant_id = c.tenant_id
       where c.plano_id is not null ${filtro}`;
  }

  /**
   * De hora em hora (no relógio, V104): zera a conta negativa dos participantes em zero que mexeram entre 2 dias e 10 minutos
   * atrás (os 10 min deixam chegar o que a loja ainda está mandando do mesmo estorno).
   * ONDE RODA: só na nuvem — o ajuste desce à loja pelo sincronismo (dois lados zerando pela conta = a falta devolvida duas vezes).
   */
  @Cron('0 40 * * * *')
  async rotinaDeZerarDividas(): Promise<void> {
    if (ehServidorLocal() || this.zerando) return;
    this.zerando = true;
    try {
      const n = await this.zerarDividas();
      if (n) this.logger.log(`fidelidade: ${n} saldo(s) com a conta negativa zerado(s)`);
    } catch (e: any) {
      this.logger.warn(`fidelidade: a rotina de zerar a conta negativa não rodou agora: ${e?.message ?? e}`);
    } finally {
      this.zerando = false;
    }
  }

  /**
   * A rotina acima, uma volta, numa transação: acha quem deve, pega a trava do saldo de cada um (a mesma da pontuação, do ajuste
   * e do estorno) e só então relê a conta e grava (V114). Sem a trava, um estorno no mesmo instante zerava a falta pelo id do
   * ponto e a rotina, pela conta lida antes dele, zerava de novo — a falta devolvida duas vezes. `tenantId`: só para os testes (V32).
   */
  async zerarDividas(tenantId?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    return this.db.transaction(async (tx: any) => {
      const lidos: any = await tx.execute(sql`
        select x.id from (${FidelidadeService.contas(sql`
          and c.pontos = 0
          and c.atualizado_em > now() - interval '2 days'
          and c.atualizado_em < now() - interval '10 minutes'
          ${tenantId ? sql`and c.tenant_id = ${tenantId}::uuid` : sql``}`)}) x
         where x.ganhos + x.ajustes - x.custo < 0`);
      const ids: string[] = (lidos.rows ?? lidos).map((l: any) => String(l.id));
      if (!ids.length) return 0;
      const nossos = sql`and c.id = any(string_to_array(${ids.join(',')}, ',')::uuid[])`;
      await tx.execute(sql`
        select pg_advisory_xact_lock(hashtext('fidelidade-saldo:' || c.tenant_id::text), hashtext(c.plano_id::text || ':' || c.telefone))
          from fidelidade_cliente c
         where true ${nossos}`);
      // Relida DEPOIS da trava (outra instrução, outra leitura): o estorno que terminou no meio já conta, e a falta dele não volta.
      const r: any = await tx.execute(FidelidadeService.lancarZerados(nossos));
      return (r.rows ?? r).length;
    });
  }

  /** Um movimento por vez no saldo deste telefone neste plano (a trava da transação — a mesma do ajuste manual). */
  private async travarSaldo(tx: any, tenantId: string, planoId: string, tel: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fidelidade-saldo:${tenantId}`}), hashtext(${`${planoId}:${tel}`}))`);
  }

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
    // O prêmio que o plano promete tem de existir (ERR-1977): sem valor o cliente lia "0% de desconto", acima de 100% a conta passaria
    // do preço, e o prêmio de produtos sem produto marcado nunca descontava nada. O painel confere o mesmo antes de mandar.
    const recompensaTipo = RECOMPENSAS.includes(dto.recompensaTipo) ? dto.recompensaTipo : 'percentual_proximo';
    const recompensaValor = Number(dto.recompensaValor) || 0;
    const recompensaProdutos = [...new Set<string>(Array.isArray(dto.recompensaProdutos) ? dto.recompensaProdutos.map(String) : [])].filter(ehUuid);
    if (recompensaValor <= 0) throw new BadRequestException('Informe quanto o prêmio dá de desconto.');
    if (recompensaTipo !== 'valor_fixo' && recompensaValor > 100) throw new BadRequestException('O desconto em porcentagem vai até 100%.');
    if (recompensaTipo === 'percentual_produtos' && !recompensaProdutos.length)
      throw new BadRequestException('Marque ao menos um produto para o prêmio.');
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
      recompensaTipo,
      recompensaValor: String(recompensaValor),
      recompensaProdutos,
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
    const tel = telefoneCadastro(telefone);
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
    const tel = telefoneCadastro(dto?.telefone);
    if (!tel) throw new BadRequestException('Informe o telefone.');
    const delta = Math.trunc(Number(dto?.delta) || 0);
    if (!delta) throw new BadRequestException('Informe quantos pontos adicionar ou retirar.');
    return this.db.transaction(async (tx: any) => {
      const [plano] = await tx
        .select()
        .from(fidelidadePlano)
        .where(and(eq(fidelidadePlano.id, planoId), eq(fidelidadePlano.tenantId, tenantId)));
      if (!plano) throw new NotFoundException('Plano não encontrado.');
      await this.travarSaldo(tx, tenantId, planoId, tel);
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
    const tel = telefoneCadastro(telefone);
    // A irmã do PROMO-R1-12 (a mesma aba de Relatórios): o período no fuso da operação, fim exclusivo (V46). Com a faixa de
    // horário da tela, as pontas levam a hora como nas outras abas (D2 da auditoria de Relatórios, REL-R1-06): a data pura vai
    // até a meia-noite do dia seguinte; a hora final entra inteira (o fim é o início do minuto seguinte).
    const periodo = periodoDaTela(inicio, fim);
    const cond = [
      eq(fidelidadeResgate.tenantId, tenantId),
      eq(fidelidadeResgate.status, 'resgatado'),
      noPeriodoAte(fidelidadeResgate.resgatadoEm, periodo.inicio, periodo.fimExclusivo),
    ];
    if (tel) cond.push(sql`${fidelidadeResgate.telefone} like ${'%' + tel + '%'}`);
    const rows = await this.db
      .select({
        id: fidelidadeResgate.id,
        telefone: fidelidadeResgate.telefone,
        resgatadoEm: fidelidadeResgate.resgatadoEm,
        plano: fidelidadePlano,
      })
      .from(fidelidadeResgate)
      .leftJoin(fidelidadePlano, eq(fidelidadePlano.id, fidelidadeResgate.planoId))
      .where(and(...cond))
      .orderBy(desc(fidelidadeResgate.resgatadoEm))
      .limit(500);
    const planos = [...new Map(rows.flatMap((r) => (r.plano ? [[r.plano.id, r.plano] as const] : []))).values()];
    const premios = await this.descreverPremios(tenantId, planos);
    return rows.map((r) => ({
      id: r.id,
      telefone: r.telefone,
      resgatadoEm: r.resgatadoEm,
      premio: r.plano?.nome ?? 'Prêmio',
      detalhe: (r.plano && premios.get(r.plano.id)?.recompensaLoja) ?? '',
    }));
  }

  // ===== Motor de pontos (chamado no checkout) =====
  /** O ponto do pedido no fechamento do cardápio: um por plano que ele atende, respeitando o intervalo da loja (padrão 3 h). */
  async pontuarPedido(
    tenantId: string,
    dados: { telefone?: string; clienteId?: string; nome?: string; pedidoId: string; produtoIds: string[] },
    intervaloHoras = 3,
  ) {
    return this.pontuar(tenantId, dados, intervaloHoras, null);
  }

  /**
   * O ponto de um pedido — o MESMO caminho no fechamento e na rotina do barrado (V74). `feitoEm`: a hora do pedido, quando o ponto é
   * dado depois dele (a rotina); `null` = agora (o fechamento).
   */
  private async pontuar(
    tenantId: string,
    dados: { telefone?: string; clienteId?: string; nome?: string; pedidoId: string; produtoIds: string[] },
    intervaloHoras: number,
    feitoEm: Date | null,
  ) {
    const nenhum = { pontosGanhos: 0, premios: [] as any[], aguardeIntervalo: false };
    // O telefone como o CADASTRO guarda (sem o 55), como em todo este serviço: o cliente que digitava "+55 21 9…" no cardápio ganhava
    // o ponto noutra conta, que nem o atendente nem o "Minha conta" leem (ERR-1916).
    const tel = telefoneCadastro(dados.telefone);
    if (!tel) return nenhum;
    const planos = (await this.planosQueValem(tenantId)).filter((p) => !feitoEm || p.criadoEm.getTime() <= feitoEm.getTime());
    if (!planos.length) return nenhum;

    // Anti-abuso: exige um intervalo mínimo entre pedidos que pontuam (o lojista
    // configura; padrão 3h). Sem isso, o cliente fatia pedidos p/ acumular rápido.
    const horas = Math.max(0, Number(intervaloHoras) || 0);
    const barrado = { pontosGanhos: 0, premios: [] as any[], aguardeIntervalo: true, intervaloHoras: horas };
    // Pontuou há menos que o intervalo → não credita agora (informa o cliente).
    if (horas > 0 && (await this.pontuouPerto(this.db, tenantId, tel, dados.pedidoId, horas, feitoEm))) return barrado;

    const doPedido = await this.produtosDoPedido(tenantId, dados.produtoIds);
    let pontosGanhos = 0;
    const ganhos: { plano: (typeof planos)[number]; resgateId: string }[] = [];
    for (const plano of planos) {
      if (!contaNoPlano(plano, doPedido)) continue;
      // O ponto, a leitura do saldo e o prêmio numa transação, sob a trava do saldo deste telefone neste plano (a mesma do ajuste
      // manual e do estorno). Antes eram gravações soltas: dois pedidos do mesmo telefone juntos liam o mesmo saldo na meta e os
      // DOIS geravam o prêmio — a conta ficava negativa e a dívida escondida comia os próximos pontos (ERR-1546).
      const r = await this.db.transaction(async (tx: any) => {
        // O intervalo conferido DE NOVO, um pedido deste telefone por vez (V98): dois pedidos juntos — ou a rotina do barrado e um
        // pedido novo — liam "nenhum ponto perto" ao mesmo tempo e os dois pontuavam.
        if (horas > 0) {
          await this.travarIntervalo(tx, tenantId, tel);
          if (await this.pontuouPerto(tx, tenantId, tel, dados.pedidoId, horas, feitoEm)) return 'perto' as const;
        }
        // O ponto dado depois do pedido: só se o pedido segue de pé agora (o cancelado no meio não pontua).
        if (feitoEm && !(await this.pedidoDePe(tx, tenantId, dados.pedidoId))) return null;
        await this.travarSaldo(tx, tenantId, plano.id, tel);
        // Dedupe: 1 ponto por pedido por plano (índice único pedido+plano).
        const ins = await tx
          .insert(fidelidadePonto)
          .values({
            tenantId,
            planoId: plano.id,
            telefone: tel,
            clienteId: dados.clienteId,
            pedidoId: dados.pedidoId,
            // A hora do PEDIDO, também no ponto dado depois: é por ela que o intervalo do próximo pedido se conta.
            ...(feitoEm ? { criadoEm: feitoEm } : {}),
          })
          .onConflictDoNothing()
          .returning({ id: fidelidadePonto.id });
        if (!ins.length) return null; // pedido já pontuou nesse plano
        // ⚠️ Ler DEPOIS do insert: desde a mig 274 o gatilho já somou este ponto ao saldo.
        // Somar +1 aqui daria o prêmio um ponto antes da meta.
        const novo = await this.saldo(tenantId, plano.id, tel, tx);
        const resg = novo >= plano.pontosMeta ? await this.gerarResgate(tenantId, plano, tel, dados.clienteId, dados.pedidoId, tx) : null;
        await this.marcarCliente(tenantId, plano.id, tel, dados.nome, dados.clienteId, tx);
        return { resg };
      });
      if (r === 'perto') {
        if (!pontosGanhos) return barrado;
        break;
      }
      if (!r) continue;
      pontosGanhos++;
      if (r.resg) ganhos.push({ plano, resgateId: r.resg.id });
    }
    const premios = await this.descreverPremios(tenantId, ganhos.map((g) => g.plano));
    return {
      pontosGanhos,
      premios: ganhos.map((g) => ({
        plano: g.plano.nome,
        recompensa: premios.get(g.plano.id)!.recompensa,
        produtosDoPremio: premios.get(g.plano.id)!.produtos.map((p) => p.nome),
        resgateId: g.resgateId,
      })),
      aguardeIntervalo: false,
    };
  }

  /** Os produtos do pedido e as categorias deles (para o plano por categoria), só os da empresa. */
  private async produtosDoPedido(tenantId: string, produtoIds: string[]): Promise<ProdutosDoPedido> {
    const ids = [...new Set(produtoIds)].filter(Boolean);
    const lidos = ids.length
      ? await this.db
          .select({ id: produto.id, categoriaId: produto.categoriaId })
          .from(produto)
          .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ids)))
      : [];
    return {
      produtos: new Set(lidos.map((p) => p.id)),
      categorias: new Set(lidos.map((p) => p.categoriaId).filter(Boolean) as string[]),
    };
  }

  /** Um pedido por vez deste telefone na conferência do intervalo (a trava da transação). Vem sempre ANTES da trava do saldo. */
  private async travarIntervalo(tx: any, tenantId: string, tel: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fidelidade-intervalo:${tenantId}`}), hashtext(${tel}))`);
  }

  /**
   * Há ponto de pé de OUTRO pedido deste telefone, em qualquer plano da empresa, a menos de `horas` do pedido? Dos dois lados: o
   * ponto dado depois (a rotina do barrado) também não pode ficar colado no pedido seguinte. A hora de agora é a do banco (V144). A
   * busca parte dos planos da empresa, para usar o índice do saldo (empresa, plano, telefone).
   */
  private async pontuouPerto(q: any, tenantId: string, tel: string, pedidoId: string, horas: number, feitoEm: Date | null): Promise<boolean> {
    const quando = sql`coalesce(${feitoEm}::timestamptz, now())`;
    const r: any = await q.execute(sql`
      select 1
        from fidelidade_plano pl
        join fidelidade_ponto pt on pt.tenant_id = pl.tenant_id and pt.plano_id = pl.id and pt.telefone = ${tel} and pt.estornado = false
       where pl.tenant_id = ${tenantId}::uuid
         and pt.pedido_id <> ${pedidoId}::uuid
         and pt.criado_em > ${quando} - ${horas}::float8 * interval '1 hour'
         and pt.criado_em < ${quando} + ${horas}::float8 * interval '1 hour'
       limit 1`);
    return (r.rows ?? r).length > 0;
  }

  /**
   * O pedido segue de pé? Com a linha presa até o fim da transação: o cancelamento que chega agora espera, e o estorno dele (que
   * roda depois) acha o ponto que esta transação gravou.
   */
  private async pedidoDePe(tx: any, tenantId: string, pedidoId: string): Promise<boolean> {
    const r: any = await tx.execute(sql`
      select 1 from pedido_externo
       where id = ${pedidoId}::uuid and tenant_id = ${tenantId}::uuid and status <> 'cancelado' and deleted_at is null
         for share`);
    return (r.rows ?? r).length > 0;
  }

  // ===== O ponto do pedido barrado por um pedido que caiu (24/12/2026, ERR-1915) =====
  //
  // O ponto sai na gravação do pedido, mesmo com o Pix ainda por pagar, e o intervalo da loja barra o ponto do pedido seguinte. Na
  // noite de 23/12/2026 um cliente fez o pedido no Pix, não pagou, refez 4 minutos depois e pagou: o segundo não pontuou ("aguarde
  // 3 h"), o primeiro venceu e o ponto dele foi estornado — o cliente pagou e ficou sem ponto nenhum. O intervalo só vale contra
  // pedido que FICOU de pé: quando o que barrou cai, o ponto do barrado é dado depois, com a hora do pedido.

  /**
   * A cada 10 minutos (no relógio, V104): o ponto do pedido que o intervalo barrou por causa de um pedido cancelado depois.
   * ONDE RODA: só na nuvem — o ponto desce à loja pelo sincronismo (dois lados dando o mesmo ponto brigariam no índice único).
   */
  @Cron('0 */10 * * * *')
  async rotinaDosBarrados(): Promise<void> {
    if (ehServidorLocal() || this.refazendo) return;
    this.refazendo = true;
    try {
      const n = await this.pontuarBarrados();
      if (n) this.logger.log(`fidelidade: ${n} pedido(s) barrado(s) por um pedido cancelado ganharam o ponto`);
    } catch (e: any) {
      this.logger.warn(`fidelidade: a rotina dos pedidos barrados não rodou agora: ${e?.message ?? e}`);
    } finally {
      this.refazendo = false;
    }
  }

  /**
   * A rotina acima, uma volta. Parte dos pontos estornados nos últimos 3 dias nas empresas com plano valendo (pelo índice (empresa,
   * atualizado_em)) e acha, no mesmo cadastro, os pedidos do cardápio feitos DEPOIS deles dentro do intervalo da loja, de pé, já na
   * loja (o que espera o Pix não conta) e sem ponto. Cada um passa pelo mesmo motor do fechamento, na ordem em que foi feito: a régua
   * do plano e o intervalo — contra os pedidos que ficaram de pé, antes e depois — decidem. O que não ganha é conferido de novo na
   * volta seguinte (o conjunto é pequeno e some em 3 dias). Um pedido que falha não para os outros. Devolve quantos ganharam.
   * `tenantId`: só para os testes (V32).
   */
  async pontuarBarrados(tenantId?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    const r: any = await this.db.execute(sql`
      select distinct on (p.criado_em, p.id)
             p.id, p.tenant_id, p.cliente_telefone, p.cliente_id, p.cliente_nome, p.criado_em, p.itens, g.horas
        from (select distinct tenant_id from fidelidade_plano
               where ativo and status = 'ativo' ${tenantId ? sql`and tenant_id = ${tenantId}::uuid` : sql``}) e
        join fidelidade_ponto pt on pt.tenant_id = e.tenant_id and pt.atualizado_em > now() - interval '3 days' and pt.estornado
        join pedido_externo p on p.cliente_id = pt.cliente_id and p.tenant_id = pt.tenant_id and p.id <> pt.pedido_id
        -- O ajuste da loja do pedido; sem linha dela, o da empresa (V59).
        cross join lateral (
          select c.fidelidade_ativa, c.fidelidade_intervalo_horas as horas
            from cardapio_config c
           where c.tenant_id = p.tenant_id and (c.unidade_id = p.unidade_id or c.unidade_id is null)
           order by (c.unidade_id is null)
           limit 1) g
       where p.canal = ${CANAL_QUE_PONTUA} and p.status <> 'cancelado' and p.deleted_at is null
         and not ${sqlEsperaOPagamentoOnline('p')}
         and g.fidelidade_ativa
         and p.criado_em > pt.criado_em and p.criado_em < pt.criado_em + g.horas * interval '1 hour'
         and not exists (select 1 from fidelidade_ponto x where x.pedido_id = p.id and x.tenant_id = p.tenant_id)
       order by p.criado_em, p.id`);
    let ganharam = 0;
    for (const p of (r.rows ?? r) as any[]) {
      try {
        const feito = await this.pontuar(
          String(p.tenant_id),
          {
            telefone: p.cliente_telefone,
            clienteId: p.cliente_id ?? undefined,
            nome: p.cliente_nome ?? undefined,
            pedidoId: String(p.id),
            produtoIds: produtosDosItens(p.itens),
          },
          Number(p.horas) || 0,
          new Date(p.criado_em),
        );
        if (feito.pontosGanhos) ganharam++;
      } catch (e: any) {
        this.logger.warn(`fidelidade: o pedido barrado ${p.id} não ganhou o ponto agora: ${e?.message ?? e}`);
      }
    }
    return ganharam;
  }

  /**
   * "CADÊ OS MEUS PONTOS?" (24/12/2026, ERR-1914): os pedidos deste cliente que não estão na conta, contados pelo motivo, e a regra em uma
   * frase — para o atendente explicar pelo que é, nunca por palpite. Pelo cadastro e pelo telefone (até 500: o telefone genérico
   * do balcão não traz a loja inteira); o Pix que venceu sem pagar nunca chegou à loja e não entra; dos outros canais, só os que
   * ficaram de pé. `null` = nada de fora (ou sem plano).
   */
  async pedidosForaDaConta(
    tenantId: string,
    quem: { telefone: string; clienteId?: string | null },
    intervaloHoras = 3,
  ): Promise<{ pedidos: Record<string, number>; regra: string; feitosAqui?: string } | null> {
    const tel = telefoneCadastro(quem.telefone);
    if (!tel) return null;
    const planos = await this.planosQueValem(tenantId);
    if (!planos.length) return null;
    const horas = Math.max(0, Number(intervaloHoras) || 0);
    const formas = formasDaChaveTelefone(chaveTelefone(tel));
    if (!formas.length) return null;
    const doTelefone = sql`(p.cliente_telefone in (${sql.join(formas.map((f) => sql`${f}`), sql`, `)})
                             and p.cliente_telefone is not null and p.cliente_telefone <> '')`;
    const r: any = await this.db.execute(sql`
      select p.id, p.canal, p.status, p.criado_em, case when p.canal = ${CANAL_QUE_PONTUA} then p.itens end as itens
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
         and ${quem.clienteId ? sql`(p.cliente_id = ${quem.clienteId}::uuid or ${doTelefone})` : doTelefone}
         and (p.canal = ${CANAL_QUE_PONTUA} or p.status <> 'cancelado')
         and not ${sqlEsperaOPagamentoOnline('p')}
         and not exists (select 1 from fidelidade_ponto x
                          where x.pedido_id = p.id and x.tenant_id = p.tenant_id and x.telefone = ${tel} and x.estornado = false)
       order by p.criado_em desc
       limit ${LIMITE_DE_FORA}`);
    const lidos = (r.rows ?? r) as any[];
    if (!lidos.length) return null;
    const categoriaDe = new Map<string, string | null>();
    const ids = [...new Set(lidos.flatMap((p) => produtosDosItens(p.itens)))];
    if (ids.length)
      for (const p of await this.db
        .select({ id: produto.id, categoriaId: produto.categoriaId })
        .from(produto)
        .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ids))))
        categoriaDe.set(p.id, p.categoriaId);
    const lista: Parameters<typeof contasDeFora>[0] = [];
    for (const p of lidos) {
      const criadoEm = new Date(p.criado_em);
      const produtos = produtosDosItens(p.itens).filter((id) => categoriaDe.has(id));
      const doPedido = { produtos: new Set(produtos), categorias: new Set(produtos.map((id) => categoriaDe.get(id)).filter(Boolean) as string[]) };
      const motivo = motivoDeFora({ canal: p.canal, status: p.status, criadoEm, pontoPerto: true }, planos, doPedido);
      // Só o que a régua deixaria contar pergunta ao extrato se havia outro ponto perto (são poucos).
      const perto = motivo !== 'intervalo' || (horas > 0 && (await this.pontuouPerto(this.db, tenantId, tel, String(p.id), horas, criadoEm)));
      lista.push({ motivo: perto ? motivo : 'sem_motivo', canal: p.canal });
    }
    const feitosAqui = osDaquiJaContaram(lista, lidos.length >= LIMITE_DE_FORA);
    return {
      pedidos: contasDeFora(lista, horas),
      regra: regraDoPonto(await this.nomesDosAlvos(tenantId, planos), horas),
      ...(feitosAqui ? { feitosAqui } : {}),
    };
  }

  /** Os nomes do que os planos pedem (categorias ou produtos, até 8); `null` = algum plano conta qualquer pedido. */
  private async nomesDosAlvos(tenantId: string, planos: (typeof fidelidadePlano.$inferSelect)[]): Promise<string[] | null> {
    if (planos.some((p) => p.qualificadorTipo === 'qualquer')) return null;
    const alvos = (tipo: string) => [...new Set(planos.filter((p) => p.qualificadorTipo === tipo).flatMap(alvosDoPlano))];
    const [cats, prods] = [alvos('categoria'), alvos('produto')];
    const [c, p] = await Promise.all([
      cats.length
        ? this.db
            .select({ nome: categoriaProduto.nome })
            .from(categoriaProduto)
            .where(and(eq(categoriaProduto.tenantId, tenantId), inArray(categoriaProduto.id, cats)))
        : [],
      prods.length
        ? this.db.select({ nome: produto.nome }).from(produto).where(and(eq(produto.tenantId, tenantId), inArray(produto.id, prods)))
        : [],
    ]);
    return [...c, ...p].map((x) => String(x.nome).trim()).slice(0, 8);
  }

  // Estorno da fidelidade num pedido cancelado (perda FIXA — a loja não configura):
  //  - devolve (rola) o ponto ganho por este pedido em cada plano;
  //  - se o ponto COMPLETOU a meta e gerou um prêmio, remove o prêmio e faz o rollback
  //    da pontuação (soma a meta de volta ao saldo) — desde que o prêmio ainda não
  //    tenha sido USADO em outro pedido;
  //  - restaura o prêmio que o cliente CONSUMIU neste pedido (volta a 'resgatado'),
  //    pois o pedido não aconteceu;
  //  - o saldo nunca fica devendo (regra do dono, 07/12/2026; ERR-1546): se o ponto que sai já tinha pago um prêmio que o
  //    cliente usou (ou que saiu de outro pedido), a conta ficaria negativa — a falta é zerada por um ajuste no mesmo passo.
  //    O que já foi usado em prêmio se perde; os próximos pontos são do cliente.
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
    let estornados = 0;
    for (const pt of pontos) {
      // Um ponto por transação, sob a trava do saldo deste telefone neste plano (a mesma da pontuação e do ajuste manual): o
      // prêmio do pedido, o ponto e a conta saem juntos, e nenhum outro movimento entra no meio. Tudo pelo `tx` (V136).
      await this.db.transaction(async (tx: any) => {
        await this.travarSaldo(tx, tenantId, pt.planoId, pt.telefone);
        // Quem marca o ponto é quem estorna (gravação condicional): duas chamadas juntas não tiram o prêmio duas vezes.
        const marcou = await tx
          .update(fidelidadePonto)
          .set({ estornado: true })
          .where(and(eq(fidelidadePonto.id, pt.id), eq(fidelidadePonto.estornado, false)))
          .returning({ id: fidelidadePonto.id });
        if (!marcou.length) return;
        estornados++;
        // Rollback da meta: o prêmio que ESTE pedido gerou neste plano, se o cliente ainda não o usou, sai — o ponto tinha
        // "dado a volta" no saldo (o gatilho refaz a conta: ponto estornado + prêmio removido).
        const removidos = await tx
          .delete(fidelidadeResgate)
          .where(
            and(
              eq(fidelidadeResgate.tenantId, tenantId),
              eq(fidelidadeResgate.geradoPorPedidoId, pedidoId),
              eq(fidelidadeResgate.planoId, pt.planoId),
              sql`${fidelidadeResgate.status} in ('disponivel','resgatado')`,
            ),
          )
          .returning({ id: fidelidadeResgate.id });
        premiosPerdidos += removidos.length;
        // A conta que ficou negativa (o ponto já tinha pago um prêmio usado) volta a zero — o id sai do ponto (V42).
        await tx.execute(
          FidelidadeService.lancarZerados(
            sql`and c.tenant_id = ${tenantId}::uuid and c.plano_id = ${pt.planoId}::uuid and c.telefone = ${pt.telefone}`,
            sql`${uuidDeChave('fidelidade-zerado-estorno', tenantId, pt.id)}::uuid`,
          ),
        );
      });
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
      estornados,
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

  /**
   * O que cada plano dá de prêmio, em palavras, e os produtos que o cliente pode escolher (`premio-do-plano.ts`) — uma consulta para
   * todos. "À venda" aqui é estar ativo e no cardápio; o que esgotou agora quem diz é o menu.
   */
  private async descreverPremios(tenantId: string, planos: (PremioDoPlano & { id: string })[]): Promise<Map<string, PremioDescrito>> {
    const ids = [...new Set(planos.flatMap(produtosDoPremio))].filter(ehUuid);
    const lidos = ids.length
      ? await this.db
          .select({ id: produto.id, nome: produto.nome, ativo: produto.ativo, noCardapio: produto.disponivelCardapio })
          .from(produto)
          .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ids), isNull(produto.deletedAt)))
      : [];
    const porNome = lidos
      .map((p) => ({ ...p, nome: p.nome.trim() }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
    return new Map(
      planos.map((plano) => {
        const ids = new Set(produtosDoPremio(plano));
        const marcados = porNome.filter((p) => ids.has(p.id));
        // O mesmo nome duas vezes (a cópia de um produto em outra categoria) aparece uma vez.
        const nomes = new Set<string>();
        const produtos = marcados.filter((p) => p.ativo && p.noCardapio && !nomes.has(p.nome) && nomes.add(p.nome)).map(({ id, nome }) => ({ id, nome }));
        // Nenhum à venda agora: a palavra ainda sai de todos os marcados ("1 trio"), e a lista para escolher fica vazia.
        const paraDizer = (produtos.length ? produtos : marcados).map((p) => p.nome);
        return [
          plano.id,
          {
            recompensa: descricaoDoPremio(plano, paraDizer),
            recompensaLoja: descricaoDoPremio(plano, paraDizer, 'loja'),
            produtos,
            nomePorId: new Map(marcados.map((p) => [p.id, p.nome])),
          },
        ];
      }),
    );
  }

  // ===== Público (por token, via CardapioService) =====
  async planosPublicos(tenantId: string) {
    // A MESMA régua da pontuação (PROMO-R1-37): antes só o "ligado" — o plano ligado e 'finalizando' aparecia e não pontuava.
    const planos = await this.planosQueValem(tenantId);
    const premios = await this.descreverPremios(tenantId, planos);
    return planos.map((p) => ({
      id: p.id,
      nome: p.nome,
      pontosMeta: p.pontosMeta,
      recompensa: premios.get(p.id)!.recompensa,
      // Entre quais produtos o cliente escolhe (vazio quando o prêmio não é de produto).
      produtosDoPremio: premios.get(p.id)!.produtos.map((x) => x.nome),
      // O que faz o pedido contar ponto: a sacola do cardápio diz se conta pela mesma régua da pontuação (`contaNoPlano`).
      pontua: { tipo: p.qualificadorTipo, ids: alvosDoPlano(p) },
    }));
  }

  /**
   * Quando o pedido deste telefone volta a somar ponto: a hora do último ponto de pé mais o intervalo da loja. `null` = já pode. A
   * sacola do cardápio não promete o ponto antes disso (ERR-1979): a régua é a do `pontuouPerto`, que barra na gravação.
   */
  private async voltaAPontuarEm(tenantId: string, tel: string, horas: number): Promise<Date | null> {
    if (!(horas > 0)) return null;
    const r: any = await this.db.execute(sql`
      select extract(epoch from max(pt.criado_em) + ${horas}::float8 * interval '1 hour')::float8 as em
        from fidelidade_plano pl
        join fidelidade_ponto pt on pt.tenant_id = pl.tenant_id and pt.plano_id = pl.id and pt.telefone = ${tel} and pt.estornado = false
       where pl.tenant_id = ${tenantId}::uuid
         and pt.criado_em > now() - ${horas}::float8 * interval '1 hour'`);
    const em = Number((r.rows ?? r)[0]?.em) || 0;
    return em > 0 ? new Date(em * 1000) : null;
  }

  /** O saldo do cliente em cada plano e os prêmios dele. `intervaloHoras`: com ele, diz também quando um pedido volta a somar ponto. */
  async statusCliente(tenantId: string, telefone: string, intervaloHoras = 0) {
    const tel = telefoneCadastro(telefone);
    if (!tel) return { planos: [], resgates: [], proximoPontoEm: null };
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
    const premios = await this.descreverPremios(tenantId, planos);
    return {
      proximoPontoEm: await this.voltaAPontuarEm(tenantId, tel, intervaloHoras),
      planos: planos
        .filter((p) => planoValendo(p) || (saldoPorPlano.get(p.id) ?? 0) > 0)
        .map((p) => ({
          id: p.id,
          nome: p.nome,
          pontos: saldoPorPlano.get(p.id) ?? 0,
          pontosMeta: p.pontosMeta,
          recompensa: premios.get(p.id)!.recompensa,
          produtosDoPremio: premios.get(p.id)!.produtos.map((x) => x.nome),
          // "Ativo" = pontua agora: a régua da pontuação e da vitrine (PROMO-R1-37).
          ativo: planoValendo(p),
        })),
      resgates: resgates.map((r) => {
        const plano = planoById.get(r.planoId);
        const premio = premios.get(r.planoId);
        return {
          id: r.id,
          plano: plano?.nome ?? 'Prêmio',
          recompensa: premio?.recompensa ?? '',
          produtosDoPremio: (premio?.produtos ?? []).map((x) => x.nome),
          // O que o plano dá, para a conta num pedido (`contaDoPremio`) antes de o cliente decidir usar.
          premio: plano
            ? { recompensaTipo: plano.recompensaTipo, recompensaValor: Number(plano.recompensaValor) || 0, recompensaProdutos: produtosDoPremio(plano) }
            : null,
          status: r.status,
          ganhoEm: r.ganhoEm,
          prazoEm: r.prazoEm,
        };
      }),
    };
  }

  // Prêmios já resgatados (status 'resgatado') prontos para abater no pedido.
  async premiosParaUsar(tenantId: string, telefone: string) {
    const tel = telefoneCadastro(telefone);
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
      .where(and(eq(fidelidadePlano.tenantId, tenantId), inArray(fidelidadePlano.id, planoIds)));
    const byId = new Map(planos.map((p) => [p.id, p]));
    const premios = await this.descreverPremios(tenantId, planos);
    return rows
      .map((r) => {
        const p = byId.get(r.planoId);
        if (!p) return null;
        return {
          id: r.id,
          plano: p.nome,
          recompensa: premios.get(p.id)!.recompensa,
          produtosDoPremio: premios.get(p.id)!.produtos.map((x) => x.nome),
          recompensaTipo: p.recompensaTipo,
          recompensaValor: Number(p.recompensaValor) || 0,
          recompensaProdutos: produtosDoPremio(p),
        };
      })
      .filter(Boolean);
  }

  /** Avalia o prêmio no fechamento: confere de quem é e a situação, e devolve o desconto (`contaDoPremio`). Não grava nada. */
  async avaliarPremio(
    tenantId: string,
    resgateId: string | undefined,
    telefone: string,
    itens: LinhaDoPremio[],
    subtotal: number,
  ): Promise<PremioAvaliado> {
    if (!resgateId) return { desconto: 0 };
    const tel = telefoneCadastro(telefone);
    const [r] = await this.db
      .select()
      .from(fidelidadeResgate)
      .where(and(eq(fidelidadeResgate.id, resgateId), eq(fidelidadeResgate.tenantId, tenantId)));
    if (!r || telefoneCadastro(r.telefone) !== tel || r.status !== 'resgatado') return { desconto: 0 };
    if (FidelidadeService.premioVencido(r.prazoEm)) return { desconto: 0 };
    const [plano] = await this.db
      .select()
      .from(fidelidadePlano)
      .where(and(eq(fidelidadePlano.id, r.planoId), eq(fidelidadePlano.tenantId, tenantId)));
    if (!plano) return { desconto: 0 };
    const { desconto, linha } = contaDoPremio(plano, itens, subtotal);
    const premio = (await this.descreverPremios(tenantId, [plano])).get(plano.id)!;
    const marcados = new Set(produtosDoPremio(plano));
    return {
      desconto,
      resgateId: r.id,
      plano: plano.nome,
      recompensa: premio.recompensa,
      produto: linha == null ? null : (premio.nomePorId.get(itens[linha].produtoId) ?? null),
      ...(marcados.size && !itens.some((i) => marcados.has(i.produtoId)) ? { semProduto: premio.produtos } : {}),
    };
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
    const tel = telefoneCadastro(telefone);
    const [r] = await this.db
      .select()
      .from(fidelidadeResgate)
      .where(and(eq(fidelidadeResgate.id, resgateId), eq(fidelidadeResgate.tenantId, tenantId)));
    if (!r || telefoneCadastro(r.telefone) !== tel) throw new NotFoundException('Prêmio não encontrado.');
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
