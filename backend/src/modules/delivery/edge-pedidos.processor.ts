import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pedidoExterno } from '../../db/schema';
import { ehServidorLocal } from '../../common/modo';
import { EsperaPorFalha } from '../../common/espera-por-falha';
import { DeliveryService } from './delivery.service';
import { deveMaterializar, sqlForaOTotemAPagar } from './deve-materializar';

// Pedido que desceu cancelado com a venda de pé (O3): a janela olhada e a espera pela nuvem (ver `desfazerCanceladosQueDesceram`).
const CANCELADO_JANELA = '2 days';
const CANCELADO_ESPERA_NUVEM = '3 minutes';
const CANCELADO_POR_CICLO = 20;
const CANCELADO_NOVA_TENTATIVA_MS = 10 * 60 * 1000;
/** O pedido aceito fora cuja impressão falhou espera isto antes de voltar à consulta (IMP-R1-21). */
export const ACEITO_NOVA_TENTATIVA_MS = 2 * 60 * 1000;

/**
 * P1b — Processador de pedidos ONLINE no EDGE.
 *
 * Pedidos online (cardápio/marketplaces) nascem na NUVEM. Quando a loja está em
 * modo local, a nuvem NÃO materializa a produção (deixa o pedido em `novo` sem
 * comanda) e ele DESCE pelo sync. Aqui, no edge (EDGE_MODE), pegamos esses pedidos
 * (`status='novo'` e `comanda_id IS NULL`) e chamamos `delivery.aceitar` — que cria
 * a comanda + produção LOCALMENTE (KDS/garçom) e faz a baixa de estoque no edge.
 *
 * Idempotente: `aceitar` seta `comanda_id`; no próximo ciclo o pedido já não entra.
 * Só roda no edge — na nuvem o EDGE_MODE é falso e o intervalo retorna cedo.
 */
@Injectable()
export class EdgePedidosProcessor {
  private readonly logger = new Logger('EdgePedidos');
  private rodando = false;
  private ultimoAvisoOrfaos = 0; // throttle do aviso de comanda ausente (ms)
  // A pergunta "este processo é o servidor da loja?" num lugar só (V2): `true`/`1`, sem diferença de caixa ou espaço.
  private readonly isEdge = ehServidorLocal();
  // Pedido cancelado cuja venda não se desfez (erro do banco): fica FORA da consulta até esta hora (ms), para não ocupar
  // a frente dos outros nem repetir o erro a cada 15 s (V84).
  private readonly canceladoFalhouAte = new Map<string, number>();
  /** Pedido aceito fora cuja impressão falhou → quando volta a ser tentado (IMP-R1-21). */
  private readonly aceitoFalhouAte = new Map<string, number>();
  // Pedido cujo ACEITE falha seguidas vezes (V84, ERR-493): as duas primeiras falhas tentam de novo no ciclo seguinte (a
  // falha passageira não atrasa ninguém); a partir da terceira ele sai da consulta por 2, 4, 6… min (teto de 10) — não
  // toma a vez dos outros no lote de 50 nem repete o erro a cada 15 s. Segue "novo" no painel, para alguém aceitar à mão.
  private readonly aceiteFalhou = new EsperaPorFalha();
  /** Pedidos por ciclo (o teste diminui para provar que o que falha não toma o lote). */
  lote = 50;
  // Unidade DESTE edge (F2 — roteamento por loja). Setada → só materializa/imprime os
  // pedidos DESTA loja (o edge da matriz NUNCA pega o pedido da filial). Vazia (1 loja
  // ou edge antigo sem EDGE_UNIDADE_ID) → tenant-wide, comportamento atual preservado.
  private readonly unidadeId = (process.env.EDGE_UNIDADE_ID || '').trim() || null;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: DeliveryService,
  ) {}

  @Interval(15000)
  async processar() {
    if (!this.isEdge || this.rodando) return;
    this.rodando = true;
    try {
      // Pedidos que desceram da nuvem e ainda não viraram produção local.
      const conds = [
        eq(pedidoExterno.status, 'novo'),
        isNull(pedidoExterno.comandaId),
        // Só pedidos ONLINE (têm cliente/canal externo) — evita mexer em rascunhos.
        sql`(${pedidoExterno.canal} is not null and ${pedidoExterno.canal} <> 'balcao')`,
        // Pix/cartão online (ou o sinal) ainda não pago espera FORA da leitura: com o pulo só no laço, 50 deles na frente
        // (o `limit`) travariam o aceite dos outros (V84). `deveMaterializar` confere de novo.
        sql`coalesce(${pedidoExterno.statusPagamento}, '') <> 'aguardando' and coalesce(${pedidoExterno.sinalStatus}, '') <> 'pendente'`,
        // O totem que espera pagamento também fica FORA da leitura (INT-R1-09): 50 deles na frente travavam o iFood pago atrás.
        sqlForaOTotemAPagar(),
      ];
      // F2: escopo por unidade quando o edge é de uma loja específica (nunca matriz→filial).
      if (this.unidadeId) conds.push(eq(pedidoExterno.unidadeId, this.unidadeId));
      // O que está em espera por falha repetida fica fora deste ciclo.
      const emEspera = this.aceiteFalhou.emEspera();
      if (emEspera.length) conds.push(sql`${pedidoExterno.id} not in (${sql.join(emEspera.map((id) => sql`${id}::uuid`), sql`, `)})`);
      const pendentes = await this.db
        .select({
          id: pedidoExterno.id,
          tenantId: pedidoExterno.tenantId,
          canal: pedidoExterno.canal,
          pago: pedidoExterno.pago,
          // Retido de cartão/PIX nunca vai para a cozinha antes de aprovar (deveMaterializar).
          formaPagamento: pedidoExterno.formaPagamento,
          statusPagamento: pedidoExterno.statusPagamento,
          sinalStatus: pedidoExterno.sinalStatus,
        })
        .from(pedidoExterno)
        .where(and(...conds))
        // Quem espera há mais tempo primeiro; o parado há mais de 12 h (pendência antiga — o totem "a pagar" que o
        // cliente largou —, não cliente esperando) por último: sem ordem, o lote podia vir só com eles.
        .orderBy(sql`(${pedidoExterno.criadoEm} < now() - interval '12 hours')`, asc(pedidoExterno.criadoEm))
        .limit(this.lote);

      // "Produz só depois de pago" é config por loja; lê uma vez por tenant do lote.
      const aposPagamento = new Map<string, boolean>();
      for (const t of new Set(pendentes.map((p) => p.tenantId))) {
        aposPagamento.set(t, await this.delivery.totemAposPagamento(t));
      }

      for (const p of pendentes) {
        // Totem em dinheiro é "a pagar no balcão": o cupom do cliente diz que só produz
        // depois de pago. Sem isto, este ciclo mandava para a cozinha em 15s.
        if (!deveMaterializar(p, aposPagamento.get(p.tenantId) ?? true)) continue;
        try {
          await this.delivery.aceitar(p.tenantId, null, p.id);
          this.aceiteFalhou.deuCerto(p.id);
          this.logger.log(`pedido online ${p.id} materializado no edge (comanda + produção)`);
        } catch (e: any) {
          const espera = this.aceiteFalhou.falhou(p.id);
          const depois = espera
            ? ` — ${this.aceiteFalhou.vezes(p.id)} falhas seguidas: nova tentativa em ${Math.round(espera / 60_000)} min (o pedido segue "novo" no painel)`
            : '';
          this.logger.warn(`falha ao materializar ${p.id}: ${e?.message ?? e}${depois}`);
        }
      }

      await this.desfazerCanceladosQueDesceram();

      await this.imprimirAceitosFora();

      // Reconciliação (SÓ observabilidade — NÃO re-materializa p/ não duplicar estoque/
      // avisos): pedido ONLINE que a NUVEM materializou (comanda_id preenchido) mas cuja
      // comanda NÃO desceu para o edge fica invisível no painel local. Isso é o sintoma
      // clássico do cursor pulando/janela (ver keyset do pull). Aqui só surfamos a
      // contagem (throttle 5 min) — com o keyset a comanda desce e a contagem zera. A
      // re-materialização segura (sem baixa dupla) fica p/ validação em edge real.
      const orfaos: any[] = await this.db.execute(sql`
        select pe.id
        from pedido_externo pe
        where pe.comanda_id is not null
          and pe.canal is not null and pe.canal <> 'balcao'
          ${this.unidadeId ? sql`and pe.unidade_id = ${this.unidadeId}` : sql``}
          and pe.criado_em >= now() - interval '2 days'
          and pe.criado_em <  now() - interval '3 minutes'
          and not exists (select 1 from comanda c where c.id = pe.comanda_id)
        limit 50
      `).then((r: any) => r.rows ?? r);
      if (orfaos.length && Date.now() - this.ultimoAvisoOrfaos > 5 * 60 * 1000) {
        this.ultimoAvisoOrfaos = Date.now();
        const amostra = orfaos.slice(0, 3).map((o) => o.id).join(', ');
        this.logger.warn(
          `${orfaos.length} pedido(s) materializado(s) na nuvem SEM comanda local ` +
            `(provável descida do pull) — ex.: ${amostra}. O keyset deve fechar; ` +
            `se persistir, verificar sync da tabela comanda.`,
        );
      }
    } catch (e: any) {
      this.logger.warn(`ciclo falhou: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * PEDIDO QUE DESCEU CANCELADO COM A VENDA DE PÉ (auditoria do KDS, 11/11/2026, O3). O canal cancelou NA NUVEM (lá ainda
   * sem venda) e este servidor, que ainda não tinha recebido o cancelamento, aceitou segundos depois: venda, lançamento e
   * cartão na cozinha AQUI. O sincronismo faz o cancelamento descer mesmo mais velho (sync-daemon, `condicaoSobrescrever`:
   * concluido > cancelado > os demais) e guarda o vínculo com a venda daqui (`valorDaNuvem`); quem desfaz a venda é esta
   * rotina, pelo MESMO serviço do cancelamento pelo canal na nuvem (`desfazerCanceladoQueDesceu`). Uma vez: a venda
   * desfeita (comanda 'cancelada') sai da consulta. Tudo o que decide quem entra está na CONSULTA (V84):
   *  • pedido de canal 'cancelado' com a venda NESTE banco ainda não cancelada, da loja deste servidor (F2);
   *  • cancelado nos últimos 2 dias: a loja que volta de uma queda longa não mexe em histórico;
   *  • QUEM DESFAZ: quando a nuvem CONHECIA a venda (o aceite daqui subiu antes do cancelamento), ela mesma a desfaz e o
   *    desfeito desce — se esta rotina também desfizesse, o estorno do caixa sairia em DOBRO (o lançamento de estorno tem
   *    id próprio em cada lado). A cópia cancelada de uma nuvem que nunca viu o aceite chega SEM `confirmado_em` (lá o
   *    pedido nunca foi confirmado; o vínculo com a venda é o daqui, guardado no pull): essa é desfeita na hora. As outras
   *    esperam 3 min depois do cancelamento — o ciclo do sincronismo é de 1 min e o desfeito pela nuvem chega antes; o que
   *    continua de pé depois disso é desfeito aqui (repara também o cancelamento daqui cuja venda não se desfez);
   *  • a que falhou (erro do banco) volta à consulta só depois de 10 min, fora da frente das outras.
   * Nunca derruba o ciclo: a falha vira log com o motivo.
   */
  private async desfazerCanceladosQueDesceram() {
    try {
      const agora = Date.now();
      for (const [id, ate] of this.canceladoFalhouAte) if (ate <= agora) this.canceladoFalhouAte.delete(id);
      const fora = [...this.canceladoFalhouAte.keys()];
      const r: any = await this.db.execute(sql`
        select pe.id, pe.tenant_id as "tenantId", pe.comanda_id as "comandaId", pe.canal,
               pe.cliente_telefone as "clienteTelefone", pe.motivo_cancelamento as "motivoCancelamento"
          from pedido_externo pe
          join comanda c on c.id = pe.comanda_id and c.tenant_id = pe.tenant_id
         where pe.status = 'cancelado'
           and pe.comanda_id is not null
           and pe.deleted_at is null
           and pe.canal is not null and pe.canal <> 'balcao'
           and c.status <> 'cancelada'
           ${this.unidadeId ? sql`and pe.unidade_id = ${this.unidadeId}` : sql``}
           and coalesce(pe.cancelado_em, pe.updated_at) > now() - ${CANCELADO_JANELA}::interval
           and (pe.confirmado_em is null or coalesce(pe.cancelado_em, pe.updated_at) < now() - ${CANCELADO_ESPERA_NUVEM}::interval)
           ${fora.length ? sql`and pe.id not in (${sql.join(fora.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
         order by coalesce(pe.cancelado_em, pe.updated_at) asc
         limit ${CANCELADO_POR_CICLO}
      `);
      for (const p of r.rows ?? r) {
        let feito: 'desfeita' | 'sem_venda' | 'falhou' = 'falhou';
        try {
          feito = await this.delivery.desfazerCanceladoQueDesceu(p.tenantId, p);
        } catch (e: any) {
          this.logger.error(`pedido ${p.id} desceu cancelado, mas a venda (comanda ${p.comandaId}) NÃO foi desfeita: ${e?.message ?? e}`);
        }
        if (feito === 'desfeita') {
          this.logger.warn(
            `pedido ${p.id} (${p.canal}) desceu CANCELADO com a venda de pé neste servidor: venda estornada e cozinha avisada ` +
              `aqui (comanda ${p.comandaId}) — ${p.motivoCancelamento ?? 'sem motivo informado'}`,
          );
        } else if (feito === 'falhou') {
          this.canceladoFalhouAte.set(p.id, Date.now() + CANCELADO_NOVA_TENTATIVA_MS);
        }
      }
    } catch (e: any) {
      this.logger.warn(`pedidos que desceram cancelados: a conferência falhou (tenta no próximo ciclo) — ${e?.message ?? e}`);
    }
  }

  /**
   * Pedido de canal que chegou JÁ ACEITO (a nuvem aceitou enquanto este servidor estava fora do
   * ar, ou alguém aceitou no painel da nuvem): o ciclo acima só pega 'novo', e o materializador
   * de vendas da nuvem pula pedido de canal — nada saía no papel (ERR-251). Aqui sai a via e a
   * produção, UMA vez:
   *  • só 'confirmado' (em produção) e chegado há menos de 2 h: pronto, despachado ou concluído
   *    já passou da cozinha; a loja que volta de uma queda longa não recebe pilha de pedido velho;
   *  • folga de 30 s depois do aceite: o aceite feito AQUI enfileira na hora (e marca o pedido);
   *  • a comanda já desceu e nenhuma via saiu para ela; nem o pedido nem a comanda marcados em
   *    `impressao_edge_feito`;
   *  • sem impressora: tenta por até 20 min (dá tempo de configurar) e desiste com aviso.
   */
  private async imprimirAceitosFora() {
    // IMP-R1-21 (auditoria de Impressão, 28/11/2026): o pedido cuja impressão falhou volta à consulta só depois de um tempo,
    // FORA da frente — antes, 20 pedidos falhando sempre ocupavam o lote e o 21º, pronto para sair, nunca entrava (V84).
    const agora = Date.now();
    for (const [id, ate] of this.aceitoFalhouAte) if (ate <= agora) this.aceitoFalhouAte.delete(id);
    const adiados = [...this.aceitoFalhouAte.keys()];
    const r: any = await this.db.execute(sql`
      select pe.id, pe.tenant_id as "tenantId", pe.comanda_id as "comandaId", pe.canal, pe.tipo,
             pe.unidade_id as "unidadeId", pe.criado_em as "criadoEm"
        from pedido_externo pe
       where pe.status = 'confirmado'
         and pe.comanda_id is not null
         and pe.deleted_at is null
         and pe.canal is not null and pe.canal <> 'balcao'
         ${this.unidadeId ? sql`and pe.unidade_id = ${this.unidadeId}` : sql``}
         and pe.criado_em > now() - interval '2 hours'
         and coalesce(pe.confirmado_em, pe.criado_em) < now() - interval '30 seconds'
         and exists (select 1 from comanda c where c.id = pe.comanda_id and c.status = 'fechada')
         -- A via fiscal (DANFE mandada pela nuvem) é outro documento: não conta como "a via já saiu" (IMP-R1-02 — a DANFE
         -- que entrava primeiro impedia a via do caixa e a produção do pedido aceito fora). E cada documento conta por si
         -- (IMP-R2-02): a via do caixa na fila sem a da produção ainda é pedido a tratar — o que falta sai, o que já está não.
         and (not exists (select 1 from impressao_job j where j.comanda_id = pe.comanda_id and j.via = 'cliente')
              or not exists (select 1 from impressao_job j where j.comanda_id = pe.comanda_id and j.via = 'producao'))
         and not exists (select 1 from impressao_edge_feito f where f.comanda_id in (pe.id, pe.comanda_id))
         ${adiados.length ? sql`and pe.id not in (${sql.join(adiados.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
       order by pe.criado_em asc
       limit 20
    `);
    const GRACA_MIN = 20;
    for (const p of r.rows ?? r) {
      let enfileirados = 0;
      let erro = false;
      let esperaCartao = false;
      try {
        const res = await this.delivery.imprimirPedidoAceitoFora(p.tenantId, p);
        enfileirados = res.enfileirados;
        esperaCartao = !!res.esperaCartao;
        if (enfileirados > 0) this.logger.log(`pedido ${p.id} chegou já aceito: via e produção impressas aqui (${enfileirados})`);
      } catch (e: any) {
        erro = true; // falha passageira: tenta de novo — depois de uma espera, fora da frente das outras (IMP-R1-21)
        this.aceitoFalhouAte.set(p.id, Date.now() + ACEITO_NOVA_TENTATIVA_MS);
        this.logger.warn(`pedido ${p.id} chegou já aceito, mas a impressão falhou (tenta de novo em 2 min): ${e?.message ?? e}`);
      }
      const idadeMin = (Date.now() - new Date(p.criadoEm).getTime()) / 60000;
      // IMP-R2-02 (a), rodada 3: o cartão da cozinha ainda não desceu — o pedido NÃO foi marcado; volta depois (fora da frente)
      // e faz só a produção. Passada a carência sem o cartão, desiste com aviso (a cozinha precisa saber pelo KDS/telefone).
      if (esperaCartao) {
        if (idadeMin <= GRACA_MIN) {
          this.aceitoFalhouAte.set(p.id, Date.now() + ACEITO_NOVA_TENTATIVA_MS);
          this.logger.log(`pedido ${p.id} chegou já aceito: a via do caixa saiu; a da cozinha espera o cartão descer da nuvem`);
        } else {
          await this.db
            .execute(sql`insert into impressao_edge_feito (comanda_id) values (${p.id}) on conflict do nothing`)
            .catch(() => undefined);
          this.logger.error(`pedido ${p.id} chegou já aceito e a via da COZINHA não saiu: o cartão não desceu em ${GRACA_MIN} min`);
        }
        continue;
      }
      // Zero vias sem erro dentro da carência (sem impressora AINDA — dá tempo de configurar): é tentativa adiada, como a que
      // falhou — sai da frente da fila por um tempo. Antes ficava na frente a cada ciclo e 20 assim seguravam o 21º, pronto
      // para sair (IMP-R1-21, rodada 2 da auditoria da Impressão).
      if (!erro && enfileirados === 0 && idadeMin <= GRACA_MIN) this.aceitoFalhouAte.set(p.id, Date.now() + ACEITO_NOVA_TENTATIVA_MS);
      if (!erro && enfileirados === 0 && idadeMin > GRACA_MIN) {
        await this.db
          .execute(sql`insert into impressao_edge_feito (comanda_id) values (${p.id}) on conflict do nothing`)
          .catch(() => undefined);
        this.logger.warn(`pedido ${p.id} chegou já aceito e NÃO foi impresso: sem impressora para ele (desisti após ${GRACA_MIN} min)`);
      }
    }
  }
}
