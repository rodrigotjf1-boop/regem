import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { GATEWAYS_DO_PIX, PRAZO_DEVOLUCAO_PIX_DIAS, PRAZO_DO_DESFECHO_DIAS, diasDesdeOPagamento } from '../../common/prazo-estorno-pix';
import { GatewayError } from '../../common/gateway-erro';
import { uuidDeChave } from '../../common/id-deterministico';
import {
  TENTATIVAS_DA_DEVOLUCAO,
  reaisDe,
  textoDaDevolucaoCaiu,
  textoDaDevolucaoNaoSaiu,
} from '../pedido-alterado/devolucao-pix';
import { CardapioService } from './cardapio.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DEVOLUÇÃO PARCIAL DO PIX (mig 557; pedido do dono de 05/12/2026 — "bem feito e testado para só estornar o valor correto";
// protótipo `mockups/regem-estorno-parcial-pix.html`, versão 1 aprovada no mesmo dia, EP-1 a EP-11). Só na NUVEM (os gateways, o
// robô e os avisos moram lá). A linha da fila nasce:
//   - na MESMA transação da alteração aplicada na nuvem (`DeliveryService.alterar`) — o item sai e a devolução fica pendente
//     juntos (EP-4); ou
//   - aqui (`enfileirar`), quando sobe a alteração que o SERVIDOR DA LOJA aplicou (`pedido_alteracao` com `devolverNoPix`).
// A cada volta (de 30 em 30 s, todas as lojas numa consulta):
//   1. PEGA A VEZ (`for update skip locked`; `processando` com o carimbo `atualizado_em`; a réplica que caiu devolve em 5 min) e
//      RENOVA a vez logo antes de falar com o gateway (a família do FIN-R2-20 do estorno total);
//   2. LÊ NO BANCO o que já voltou desse pagamento (Mercado Pago e PagBank): o que já voltou além das devoluções conferidas é a
//      resposta de um pedido que se perdeu → `feito`, nunca outro pedido; o saldo que não cobre o valor → a equipe;
//   3. pede a devolução PARCIAL com o valor explícito (o Mercado Pago com a chave `refund-<pagamento>-dev-<alteração>`). Saiu →
//      `feito`; em processamento → o protocolo fica e o desfecho se confere a cada 30 min; recusada → conta a tentativa; na 3ª,
//      `falhou` + um caso URGENTE no Atendimento, NA MESMA TRANSAÇÃO. A Rede não deixa ler o que já voltou: a falha AMBÍGUA dela
//      (tempo esgotado, 5xx) não se repete às cegas — vira o caso "a confirmar" na hora;
//   4. AVISA o cliente uma vez (`cliente_avisado_em`, gravação condicional): "caiu" ou "não saiu, a equipe devolve".
// O "devolvi" só depois de o banco confirmar (EP-5). O estorno do cancelamento espera as devoluções abertas do pedido e pede só o
// resto (EP-7, `estorno-pix.service.ts`).

const POR_VOLTA = 20;
/** Entre as tentativas sem protocolo (a recusa do gateway): espera um pouco antes de pedir de novo. */
const ESPERA_ENTRE_TENTATIVAS_S = 60;
/** De quanto em quanto a devolução em processamento no banco é conferida (o painel diz "a cada 30 minutos"). */
const CONFERIR_DESFECHO_MIN = 30;

export type Devolvedor = Pick<CardapioService, 'devolverParteDoPix' | 'devolvidoDoPagamento' | 'conferirEstorno'>;

const NOME: Record<string, string> = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' };
const nomeDo = (p: string) => NOME[p] ?? p;
const artigo = (p: string) => (p === 'rede' ? 'da' : 'do');
const cent = (v: unknown) => Math.round(Number(v) * 100);
const daEmpresa = (coluna: SQL, tenantId?: string) => (tenantId ? sql`and ${coluna} = ${tenantId}::uuid` : sql``);
const linhas = (r: any): any[] => (r?.rows ?? r) as any[];

/** O resultado de uma devolução, como a rotina e o atendente leem. */
export type SituacaoDaDevolucao = 'pendente' | 'processando' | 'feito' | 'falhou';

type Placar = { feitos: number; emProcessamento: number; falhas: number; casos: number };

@Injectable()
export class DevolucaoPixService {
  private readonly logger = new Logger('DevolucaoPix');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(CardapioService) private readonly cardapio: Devolvedor,
    private readonly evolution: WhatsappService,
    private readonly cloud: WhatsappCloudService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * As alterações APLICADAS com devolução (o servidor da loja aplicou; a da nuvem já entra na transação dela) que ainda não têm
   * linha ganham uma. Fora: a que o estorno do cancelamento já cobre (o pedido cancelado com a linha de estorno — o total pede
   * tudo o que falta). `soDaEmpresa` só nos testes (V72/V84).
   */
  async enfileirar(soDaEmpresa?: string): Promise<number> {
    const r = linhas(
      await this.db.execute(sql`
        insert into pedido_devolucao_pix (id, tenant_id, unidade_id, pedido_id, telefone, via, descricao, valor, desconto, provedor)
        select a.id, a.tenant_id, a.unidade_id, a.pedido_id,
               coalesce(nullif(a.pedido -> 'contatoDaDevolucao' ->> 'telefone', ''), pe.cliente_telefone),
               nullif(a.pedido -> 'contatoDaDevolucao' ->> 'via', ''),
               coalesce(nullif(a.depois -> 'devolucaoPix' ->> 'descricao', ''), 'item tirado'),
               (a.depois -> 'devolucaoPix' ->> 'valor')::numeric,
               coalesce((a.depois -> 'devolucaoPix' ->> 'desconto')::numeric, 0),
               pe.gateway_provider
          from pedido_alteracao a
          join pedido_externo pe on pe.id = a.pedido_id and pe.tenant_id = a.tenant_id
         where a.situacao = 'aplicada' and (a.pedido ->> 'devolverNoPix') is not null
           and (a.depois -> 'devolucaoPix' ->> 'valor') is not null
           and (a.depois -> 'devolucaoPix' ->> 'valor')::numeric > 0
           and pe.gateway_provider in (${sql.join(GATEWAYS_DO_PIX.map((g) => sql`${g}`), sql`, `)})
           and not exists (select 1 from pedido_devolucao_pix d where d.id = a.id)
           and not exists (select 1 from pedido_estorno e where e.pedido_id = a.pedido_id)
           ${daEmpresa(sql`a.tenant_id`, soDaEmpresa)}
         order by a.created_at
         limit ${POR_VOLTA}
        on conflict (id) do nothing
        returning id`),
    );
    return r.length;
  }

  /** As colunas que a volta usa de cada devolução (a linha, o pagamento do pedido e as outras devoluções FEITAS do mesmo pedido). */
  private colunas() {
    return sql`d.id, d.atualizado_em::text as "vez", d.tenant_id as "tenantId", d.unidade_id as "unidadeId", d.pedido_id as "pedidoId",
               d.provedor, d.valor, d.desconto, d.descricao, d.tentativas, d.estorno_id as "protocolo", d.protocolo_em as "protocoloEm",
               d.telefone, d.via, pe.gateway_payment_id as "pagamento", pe.display_id as "numero", pe.cliente_nome as "cliente",
               pe.cliente_telefone as "telefonePedido", pe.criado_em as "criadoEm", pe.total as "totalPedido",
               (select coalesce(sum(o.valor), 0) from pedido_devolucao_pix o
                 where o.pedido_id = d.pedido_id and o.id <> d.id and o.situacao = 'feito') as "outrasFeitas"`;
  }

  /** Pega a vez de até POR_VOLTA devoluções (as que esperam; a em processamento no banco só a cada CONFERIR_DESFECHO_MIN). */
  private async pegar(soDaEmpresa?: string): Promise<any[]> {
    return linhas(
      await this.db.execute(sql`
        with alvo as (
          select d.id from pedido_devolucao_pix d
           where ((d.situacao = 'pendente'
                   and ((d.estorno_id is null
                         and (d.tentativas = 0 or d.atualizado_em < now() - make_interval(secs => ${ESPERA_ENTRE_TENTATIVAS_S})))
                        or d.atualizado_em < now() - make_interval(mins => ${CONFERIR_DESFECHO_MIN})))
               or (d.situacao = 'processando' and d.atualizado_em < now() - interval '5 minutes'))
             ${daEmpresa(sql`d.tenant_id`, soDaEmpresa)}
           order by d.atualizado_em
           limit ${POR_VOLTA}
           for update skip locked
        )
        update pedido_devolucao_pix d
           set situacao = 'processando', atualizado_em = clock_timestamp()
          from alvo, pedido_externo pe
         where d.id = alvo.id and pe.id = d.pedido_id
        returning ${this.colunas()}`),
    );
  }

  /** A vez de UMA devolução nova (a tentativa na hora do atendente): só a pendente sem protocolo e sem tentativa. */
  private async pegarUma(tenantId: string, id: string): Promise<any | null> {
    const [d] = linhas(
      await this.db.execute(sql`
        with alvo as (
          select d.id from pedido_devolucao_pix d
           where d.tenant_id = ${tenantId}::uuid and d.id = ${id}::uuid and d.situacao = 'pendente' and d.estorno_id is null and d.tentativas = 0
           for update skip locked
        )
        update pedido_devolucao_pix d
           set situacao = 'processando', atualizado_em = clock_timestamp()
          from alvo, pedido_externo pe
         where d.id = alvo.id and pe.id = d.pedido_id
        returning ${this.colunas()}`),
    );
    return d ?? null;
  }

  private daVez(d: any) {
    return sql`id = ${d.id}::uuid and situacao = 'processando' and atualizado_em = ${d.vez}::timestamptz`;
  }

  private async renovarAVez(d: any): Promise<boolean> {
    const [r] = linhas(
      await this.db.execute(sql`update pedido_devolucao_pix set atualizado_em = clock_timestamp() where ${this.daVez(d)} returning atualizado_em::text as vez`),
    );
    if (!r) return false;
    d.vez = r.vez;
    return true;
  }

  private async gravarFeito(d: any, protocolo: string | null, contaTentativa: boolean, devolvido: number | null): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        update pedido_devolucao_pix
           set situacao = 'feito', estorno_id = coalesce(${protocolo}, estorno_id), erro = null, devolvido = ${devolvido},
               tentativas = tentativas + ${contaTentativa ? 1 : 0}, feito_em = clock_timestamp(), atualizado_em = clock_timestamp()
         where ${this.daVez(d)}
        returning id`),
    );
    return r.length > 0;
  }

  /** Volta à fila (pendente), com o motivo e, se pedido, a tentativa contada. */
  private async voltar(d: any, erro: string | null, contaTentativa: boolean, extra: SQL = sql``): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        update pedido_devolucao_pix
           set situacao = 'pendente', erro = ${erro}, tentativas = tentativas + ${contaTentativa ? 1 : 0}, atualizado_em = clock_timestamp() ${extra}
         where ${this.daVez(d)}
        returning id`),
    );
    return r.length > 0;
  }

  /** O texto do caso URGENTE (o protótipo, "Atendimento · o caso quando a devolução não sai"). */
  private mensagemDoCaso(d: any, motivo: string, aConfirmar = false): string {
    const valor = reaisDe(cent(d.valor));
    const nome = nomeDo(String(d.provedor));
    const pedido = d.numero ? `pedido ${d.numero}` : 'pedido';
    const total = d.totalPedido != null ? `, que agora é de ${reaisDe(cent(d.totalPedido))}` : '';
    const inicio =
      `Devolver ${valor} no Pix · ${pedido}. O cliente tirou ${d.descricao} pelo atendente. O item já saiu do pedido${total}. `;
    if (aConfirmar)
      return (
        inicio +
        `O pedido de devolução de ${valor} ficou sem resposta ${artigo(String(d.provedor))} ${nome} (${motivo}). ANTES de devolver à mão, ` +
        `confira no app ${artigo(String(d.provedor))} ${nome} (pagamento ${d.pagamento ?? '—'}) se a devolução já saiu.`
      );
    return (
      inicio +
      `A devolução de ${valor} não saiu. Resposta ${artigo(String(d.provedor))} ${nome}: ${motivo}. Devolva ${valor} pelo app ` +
      `${artigo(String(d.provedor))} ${nome} (pagamento ${d.pagamento ?? '—'}, "Devolver parte"), depois de conferir lá que ela não saiu.`
    );
  }

  /** `falhou` + o caso urgente NA MESMA TRANSAÇÃO (um caso por devolução — o id pela chave). `false` = a vez não era desta volta. */
  private async fecharComCaso(d: any, erro: string, contaTentativa: boolean, aConfirmar = false): Promise<boolean> {
    let caso: any = null;
    try {
      caso = await this.db.transaction(async (tx: any) => {
        const fechou = linhas(
          await tx.execute(sql`
            update pedido_devolucao_pix
               set situacao = 'falhou', erro = ${erro}, tentativas = tentativas + ${contaTentativa ? 1 : 0}, atualizado_em = clock_timestamp()
             where ${this.daVez(d)}
            returning id`),
        );
        if (!fechou.length) return null;
        const [c] = linhas(
          await tx.execute(sql`
            insert into atendimento_chamado (id, tenant_id, unidade_id, tipo, cliente, telefone, pedido_numero, pedido_id, mensagem, prioridade)
            values (${uuidDeChave('devolucao-pix-falhou', String(d.id))}::uuid, ${d.tenantId}::uuid, ${d.unidadeId}::uuid, 'atendimento',
                    ${d.cliente ?? null}, ${d.telefone ?? d.telefonePedido ?? null}, ${d.numero ?? null}, ${d.pedidoId}::uuid,
                    ${this.mensagemDoCaso(d, erro, aConfirmar)}, 'urgente')
            on conflict (id) do nothing
            returning *`),
        );
        return { c: c ?? null };
      });
    } catch (err: any) {
      this.logger.error(`devolução ${d.id}: o caso do Atendimento não gravou — a vez volta em 5 min (${err?.message ?? err})`);
      return false;
    }
    if (!caso) return false;
    if (caso.c) this.events?.emit('atendimento.novo', { tenantId: d.tenantId, chamado: caso.c });
    return true;
  }

  /** Uma volta: enfileira, trata a vez e manda os avisos que faltam. */
  async volta(soDaEmpresa?: string): Promise<{ enfileirados: number; avisados: number } & Placar> {
    const enfileirados = await this.enfileirar(soDaEmpresa).catch((err: any) => {
      this.logger.warn(`devolução do Pix: enfileirar falhou — tenta na próxima volta (${err?.message ?? err})`);
      return 0;
    });
    const placar: Placar = { feitos: 0, emProcessamento: 0, falhas: 0, casos: 0 };
    for (const d of await this.pegar(soDaEmpresa)) {
      try {
        await this.tratar(d, placar);
      } catch (err: any) {
        this.logger.error(`devolução ${d.id}: ${err?.message ?? err}`);
      }
    }
    const avisados = await this.avisarClientes(soDaEmpresa).catch((err: any) => {
      this.logger.error(`aviso das devoluções: ${err?.message ?? err}`);
      return 0;
    });
    return { enfileirados, avisados, ...placar };
  }

  /**
   * A tentativa NA HORA, logo depois do "Tirar e devolver" (o atendente espera até `prazoMs` para dizer "devolvi"). Nunca rejeita:
   * o que não termina no prazo segue em segundo plano e a rotina continua. Devolve a situação no fim do prazo.
   */
  async tentarAgora(tenantId: string, id: string, prazoMs = 10_000): Promise<SituacaoDaDevolucao> {
    const trabalho = (async (): Promise<SituacaoDaDevolucao> => {
      const d = await this.pegarUma(tenantId, id);
      if (d) await this.tratar(d, { feitos: 0, emProcessamento: 0, falhas: 0, casos: 0 });
      return this.situacao(tenantId, id);
    })().catch((err: any) => {
      this.logger.warn(`devolução ${id}: a tentativa na hora falhou — a rotina continua (${err?.message ?? err})`);
      return 'pendente' as SituacaoDaDevolucao;
    });
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const prazo = new Promise<SituacaoDaDevolucao>((ok) => {
      relogio = setTimeout(() => ok('pendente'), prazoMs);
    });
    try {
      return await Promise.race([trabalho, prazo]);
    } finally {
      if (relogio) clearTimeout(relogio);
    }
  }

  /** A situação gravada da devolução (`pendente` quando não há linha — ela ainda vai entrar). */
  async situacao(tenantId: string, id: string): Promise<SituacaoDaDevolucao> {
    const [r] = linhas(
      await this.db.execute(sql`select situacao, estorno_id from pedido_devolucao_pix where tenant_id = ${tenantId}::uuid and id = ${id}::uuid`),
    );
    if (!r) return 'pendente';
    if (r.situacao === 'pendente' && r.estorno_id) return 'processando';
    return r.situacao as SituacaoDaDevolucao;
  }

  /**
   * O aviso ao cliente é DESTA chamada? (gravação condicional de `cliente_avisado_em`: uma mensagem só — o atendente na hora OU
   * a rotina depois). `true` = quem chamou manda.
   */
  async pegarOAviso(tenantId: string, id: string): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        update pedido_devolucao_pix set cliente_avisado_em = clock_timestamp()
         where tenant_id = ${tenantId}::uuid and id = ${id}::uuid and cliente_avisado_em is null and situacao in ('feito', 'falhou')
        returning id`),
    );
    return r.length > 0;
  }

  private async tratar(d: any, placar: Placar): Promise<void> {
    if (d.protocolo) return this.conferirDesfecho(d, placar);
    const nome = nomeDo(String(d.provedor));
    // O Pix só devolve até 90 dias do pagamento (a regra do Banco Central — `common/prazo-estorno-pix.ts`).
    if (diasDesdeOPagamento(d.criadoEm) > PRAZO_DEVOLUCAO_PIX_DIAS) {
      if (await this.fecharComCaso(d, `o Pix só aceita devolução até ${PRAZO_DEVOLUCAO_PIX_DIAS} dias depois do pagamento`, false)) placar.casos++;
      return;
    }
    if (!(await this.renovarAVez(d))) return;
    // O que o banco diz que já voltou, ANTES de pedir (Mercado Pago e PagBank; a Rede não informa).
    let banco: { total: number | null; devolvido: number } | null = null;
    try {
      banco = await this.cardapio.devolvidoDoPagamento(d.tenantId, String(d.provedor), String(d.pagamento ?? ''));
    } catch (err: any) {
      // Sem a leitura, a PRIMEIRA tentativa pode pedir (nada foi pedido antes). Depois de uma tentativa, só o Mercado Pago (que tem a
      // chave de idempotência) pede às cegas; o PagBank espera a leitura — a resposta perdida poderia virar devolução em dobro.
      if (Number(d.tentativas) > 0 && d.provedor !== 'mercadopago') {
        const motivo = `a consulta ${artigo(String(d.provedor))} ${nome} não respondeu (${String(err?.message ?? err).slice(0, 120)})`;
        if (Number(d.tentativas) + 1 >= TENTATIVAS_DA_DEVOLUCAO) {
          if (await this.fecharComCaso(d, motivo, true, true)) placar.casos++;
        } else if (await this.voltar(d, motivo, true)) placar.falhas++;
        return;
      }
    }
    const valorCent = cent(d.valor);
    if (banco) {
      const antesCent = cent(d.outrasFeitas);
      if (cent(banco.devolvido) >= antesCent + valorCent) {
        // Já voltou o que esta devolução pede (a resposta de um pedido anterior se perdeu, ou a loja devolveu à mão): feito, sem pedir.
        if (await this.gravarFeito(d, null, false, null)) {
          placar.feitos++;
          this.logger.log(`devolução ${d.id}: o ${nome} já mostra o valor devolvido — feito sem pedir de novo`);
        }
        return;
      }
      if (banco.total != null && cent(banco.total) - cent(banco.devolvido) < valorCent) {
        const motivo = `o pagamento tem ${reaisDe(cent(banco.total) - cent(banco.devolvido))} para devolver, menos que os ${reaisDe(valorCent)}`;
        if (await this.fecharComCaso(d, motivo, false)) placar.casos++;
        return;
      }
    }
    let r: Awaited<ReturnType<Devolvedor['devolverParteDoPix']>>;
    try {
      r = await this.cardapio.devolverParteDoPix(
        d.tenantId,
        String(d.provedor),
        String(d.pagamento ?? ''),
        Number(d.valor),
        `refund-${d.pagamento}-dev-${d.id}`,
      );
    } catch (err: any) {
      const motivo = String(err?.message ?? err).slice(0, 300);
      // A Rede sem resposta (tempo esgotado, 5xx): pode ter saído, e ela não deixa ler — o caso "a confirmar", nunca outro pedido.
      if (d.provedor === 'rede' && err instanceof GatewayError && err.ambiguo) {
        if (await this.fecharComCaso(d, `sem resposta da Rede: ${motivo}`, true, true)) placar.casos++;
        return;
      }
      if (Number(d.tentativas) + 1 >= TENTATIVAS_DA_DEVOLUCAO) {
        if (await this.fecharComCaso(d, motivo, true)) placar.casos++;
      } else if (await this.voltar(d, motivo, true)) placar.falhas++;
      this.logger.warn(`devolução ${d.id} falhou (tentativa ${Number(d.tentativas) + 1}/${TENTATIVAS_DA_DEVOLUCAO}): ${motivo}`);
      return;
    }
    const protocolo = r?.id ? String(r.id) : null;
    if (r?.situacao === 'processando' && protocolo) {
      if (await this.voltar(d, null, true, sql`, estorno_id = ${protocolo}, protocolo_em = coalesce(protocolo_em, clock_timestamp())`))
        placar.emProcessamento++;
      return;
    }
    if (await this.gravarFeito(d, protocolo, true, r?.devolvido != null ? Number(r.devolvido) : null)) {
      placar.feitos++;
      this.logger.log(`devolução feita: pedido ${d.pedidoId} (${d.provedor}, ${reaisDe(valorCent)})`);
    }
  }

  /** A devolução em processamento no banco: confere o desfecho pelo protocolo. */
  private async conferirDesfecho(d: any, placar: Placar): Promise<void> {
    let desfecho: 'feito' | 'processando' | 'negado' = 'processando';
    try {
      desfecho = (await this.cardapio.conferirEstorno(d.tenantId, String(d.provedor), String(d.pagamento ?? ''), String(d.protocolo))).situacao;
    } catch (err: any) {
      this.logger.warn(`devolução ${d.id}: a conferência do desfecho falhou — confere na próxima (${err?.message ?? err})`);
    }
    const nome = nomeDo(String(d.provedor));
    if (desfecho === 'feito') {
      if (await this.gravarFeito(d, null, false, null)) placar.feitos++;
      return;
    }
    if (desfecho === 'negado') {
      const motivo = `o ${nome} negou a devolução (protocolo ${d.protocolo})`;
      if (Number(d.tentativas) >= TENTATIVAS_DA_DEVOLUCAO) {
        if (await this.fecharComCaso(d, motivo, false)) placar.casos++;
      } else if (await this.voltar(d, motivo, false, sql`, estorno_id = null, protocolo_em = null`)) placar.falhas++;
      return;
    }
    const dias = d.protocoloEm ? (Date.now() - new Date(d.protocoloEm).getTime()) / 86_400_000 : 0;
    if (dias > PRAZO_DO_DESFECHO_DIAS) {
      if (await this.fecharComCaso(d, `sem o desfecho do ${nome} em ${PRAZO_DO_DESFECHO_DIAS} dias (protocolo ${d.protocolo})`, false, true))
        placar.casos++;
      return;
    }
    if (await this.voltar(d, null, false)) placar.emProcessamento++;
  }

  /** Os avisos que faltam ao cliente (feito: "caiu"; falhou: "a equipe devolve"), um por devolução. */
  async avisarClientes(soDaEmpresa?: string): Promise<number> {
    const pendentes = linhas(
      await this.db.execute(sql`
        select d.id, d.tenant_id as "tenantId", d.situacao, d.valor, d.telefone, d.via, pe.cliente_telefone as "telefonePedido",
               pe.display_id as "numero"
          from pedido_devolucao_pix d join pedido_externo pe on pe.id = d.pedido_id
         where d.situacao in ('feito', 'falhou') and d.cliente_avisado_em is null
           ${daEmpresa(sql`d.tenant_id`, soDaEmpresa)}
         order by d.atualizado_em
         limit ${POR_VOLTA}`),
    );
    let avisados = 0;
    for (const d of pendentes) {
      if (!(await this.pegarOAviso(String(d.tenantId), String(d.id)))) continue;
      const numero = d.numero != null ? String(d.numero) : null;
      const texto = d.situacao === 'feito' ? textoDaDevolucaoCaiu(numero, cent(d.valor)) : textoDaDevolucaoNaoSaiu(numero, cent(d.valor));
      if (await this.enviar(d, texto)) avisados++;
    }
    return avisados;
  }

  /** A mensagem pela via da conversa (oficial ou Evolution). Falhou: fica no log (o caso e o painel seguem com a situação). */
  private async enviar(d: any, texto: string): Promise<boolean> {
    const telefone = String(d.telefone ?? d.telefonePedido ?? '').trim();
    if (!telefone) return false;
    try {
      let via: string | null = d.via ?? null;
      if (!via) {
        const [c] = linhas(
          await this.db.execute(sql`select provedor from cardapio_config where tenant_id = ${d.tenantId}::uuid and unidade_id is null limit 1`),
        );
        via = c?.provedor ?? 'evolution';
      }
      if (via === 'cloud') await this.cloud.enviarTexto(String(d.tenantId), telefone, texto);
      else await this.evolution.enviar(String(d.tenantId), telefone, texto);
      return true;
    } catch (err: any) {
      this.logger.warn(`devolução ${d.id}: a mensagem ao cliente não saiu (${err?.message ?? err})`);
      return false;
    }
  }
}
