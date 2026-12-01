import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { comanda, equipamento, tefConfig, pagamentoTef } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { idConfigDaLoja, uuidDeChave } from '../../common/id-deterministico';
import { configTefEfetiva } from './config-efetiva';
import { HORAS_DA_COBRANCA_SEM_VENDA, SITUACOES_APTAS, travarVendaDaCobranca } from './reserva-da-venda';

/** A chave que o PDV gera para cada cobrança (venda + parte + tentativa), antes da primeira requisição (FIN-R3-01). */
const chaveDaCobranca = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,120}$/.test(chave);
/**
 * A VENDA e a PARCELA que vêm na chave da cobrança (FIN-R10-01): o PDV monta `<chave da venda>:p<posição da parte>:<tentativa>`
 * (`chaveDaCobranca` em `frontend/src/lib/balcao.ts`). Outra forma de chave (PDV antigo) não tem parcela: só a chave inteira vale.
 */
export function parcelaDaChave(chave: unknown): { venda: string; parte: number } | null {
  if (!chaveDaCobranca(chave)) return null;
  const m = /^(.{8,100}):p(\d{1,2}):[A-Za-z0-9_-]{1,40}$/.exec(chave);
  return m ? { venda: m[1], parte: Number(m[2]) } : null;
}
/** O id de uma cobrança mandado pela tela (a resolução explícita da cobrança sem venda — FIN-R11). */
const idDeCobranca = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
/** O lote que o agente TEF grava no disco antes de pedir as pendentes (FIN-R3-02). */
const loteDoAgente = (lote: unknown): lote is string => typeof lote === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(lote);

/* eslint-disable @typescript-eslint/no-explicit-any */
@Injectable()
export class TefService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ===== PDV cria a cobrança (o agente do edge processa no pinpad) =====
  // A CHAVE DA COBRANÇA (FIN-R3-01, auditoria do Financeiro, rodada 3): o PDV gera uma por parte da venda ANTES da primeira
  // requisição e a manda em toda repetição. Antes, a resposta da criação que se perdia na rede deixava a cobrança criada no
  // servidor sem o PDV saber dela; a nova tentativa criava OUTRA, e o agente mandava as duas ao pinpad — duas aprovações para
  // uma venda. Agora o id nasce da chave (empresa + chave): a repetição devolve a MESMA cobrança, com a situação de agora; a
  // chave usada para outro valor ou outra forma é recusada (409) com a cobrança que existe, para o PDV conferir.
  async criar(
    tenantId: string,
    atorId: string,
    dto: {
      valor: number;
      forma?: string;
      parcelas?: number;
      comandaId?: string;
      unidadeId?: string | null;
      chave?: string | null;
      /** A resolução explícita da cobrança sem venda gravada (FIN-R11): "é desta venda" (o id) ou "é de outra venda" (os ids). */
      usarAnterior?: unknown;
      anterioresConferidas?: unknown;
    },
    terminalId?: string | null,
  ) {
    if (!(Number(dto.valor) > 0))
      throw new BadRequestException('Valor inválido.');
    const forma = ['credito', 'debito', 'pix'].includes(dto.forma ?? '')
      ? dto.forma!
      : 'credito';
    const valor = String(Number(dto.valor).toFixed(2));
    const id = chaveDaCobranca(dto.chave) ? uuidDeChave('pagamento-tef', tenantId, String(dto.chave)) : null;
    if (id) {
      const ja = await this.get(tenantId, id);
      if (ja) return this.mesmaCobranca(ja, valor, forma);
    }
    // A FILIAL DA COBRANÇA SAI DO TERMINAL DO PDV (FIN-R4-03, auditoria do Financeiro, rodada 4), como a venda já faz: antes a
    // cobrança nascia sem loja e a maquininha de OUTRA filial a pegava primeiro (o cliente da filial A pagava no pinpad da B).
    const unidadeId = await this.lojaDaCobranca(tenantId, terminalId ?? null, dto.unidadeId ?? null);
    // UMA COBRANÇA APTA POR PARCELA DA VENDA (FIN-R10-01, auditoria do Financeiro, rodada 10): a venda com R$ 20,00 aprovados e a 2ª
    // parcela em aberto voltava em DUAS abas (a aba duplicada copia a sessão); retomada nas duas, cada uma mandava a parcela com uma
    // chave diferente (o sufixo é por tentativa) e as duas cobranças iam ao pinpad — R$ 71,80 numa venda de R$ 45,90. A trava da
    // tela vive na memória de cada aba; a reserva é do SERVIDOR, na transação, por empresa, venda e parcela: a venda já registrada
    // não recebe cobrança nova; a cobrança em curso ou aprovada da parcela é reaproveitada (com o mesmo valor e a mesma forma);
    // outra só depois da recusa confirmada (negada ou cancelada — a "sem resposta" fica até o gestor resolver no painel TEF).
    const parcela = parcelaDaChave(dto.chave);
    if (parcela && id) return this.criarNaParcela(tenantId, atorId, dto, { id, unidadeId, valor, forma, parcela });
    // O provedor que VALE para a loja da cobrança: o da loja, senão o da rede (FIN-R5-02 — antes, a filial sem linha própria
    // gravava `mock` com o SiTef na rede).
    const cfg = await configTefEfetiva(this.db, tenantId, unidadeId);
    // A maquininha DESLIGADA para a loja não recebe cobrança NOVA (FIN-R5-03, reteste da rodada 6): a aba do PDV aberta antes de
    // desligarem o TEF ainda mandava o débito ao pinpad. A repetição de uma cobrança que já existe (a mesma chave, acima) segue
    // valendo — o PDV confere as anteriores pelo mesmo identificador. O PDV relê a configuração ao receber este 409.
    if (!cfg.ativo)
      throw new ConflictException({
        message: 'A maquininha (TEF) está desligada nesta loja. A tela vai reler a configuração: receba de novo, sem a maquininha.',
        code: 'TEF_DESLIGADO',
      });
    const criada = await this.db
      .insert(pagamentoTef)
      .values({
        ...(id ? { id } : {}),
        tenantId,
        unidadeId,
        comandaId: dto.comandaId ?? null,
        valor,
        forma,
        parcelas: Number(dto.parcelas) || 1,
        provedor: cfg.provedor,
        status: 'pendente',
        criadoPorId: atorId,
      })
      .onConflictDoNothing({ target: pagamentoTef.id })
      .returning();
    if (criada[0]) return criada[0];
    // A repetição chegou junto da primeira (as duas leram "não existe"): a outra gravou — devolve a dela.
    const outra = id ? await this.get(tenantId, id) : null;
    if (!outra) throw new ConflictException('Esta cobrança já existe em outro lugar. Receba de novo.');
    return this.mesmaCobranca(outra, valor, forma);
  }

  /** A criação com a reserva da parcela (FIN-R10-01) — tudo pelo `tx`, em sequência (V136), com a trava da TRANSAÇÃO (V10). */
  private criarNaParcela(
    tenantId: string,
    atorId: string,
    dto: { parcelas?: number; comandaId?: string; usarAnterior?: unknown; anterioresConferidas?: unknown },
    c: { id: string; unidadeId: string | null; valor: string; forma: string; parcela: { venda: string; parte: number } },
  ): Promise<any> {
    return this.db.transaction(async (tx: any) => {
      // A trava é da VENDA (rodada 11): a mesma do fechamento — a cobrança criada junto do fechamento nunca passa com ele.
      await travarVendaDaCobranca(tx, tenantId, c.parcela.venda);
      // A venda JÁ registrada (outra aba fechou com esta chave) não recebe cobrança nova.
      const [vendida] = await tx
        .select({ id: comanda.id })
        .from(comanda)
        .where(and(eq(comanda.tenantId, tenantId), eq(comanda.idempotencyKey, c.parcela.venda)))
        .limit(1);
      if (vendida)
        throw new ConflictException({
          message: 'Esta venda já foi registrada (em outra aba ou tela). Nada foi cobrado de novo — o pedido sai desta tela.',
          code: 'VENDA_JA_REGISTRADA',
          details: { comandaId: vendida.id },
        });
      // A cobrança apta desta parcela (de qualquer aba): reaproveitada — a mesma volta para a tela, que acompanha o resultado dela.
      const [apta] = await tx
        .select()
        .from(pagamentoTef)
        .where(
          and(
            eq(pagamentoTef.tenantId, tenantId),
            eq(pagamentoTef.chaveVenda, c.parcela.venda),
            eq(pagamentoTef.parcela, c.parcela.parte),
            inArray(pagamentoTef.status, SITUACOES_APTAS),
          ),
        )
        .orderBy(pagamentoTef.criadoEm)
        .limit(1);
      if (apta) return this.mesmaCobranca(apta, c.valor, c.forma);
      // A COBRANÇA SEM VENDA GRAVADA (FIN-R10-01 parcial, rodada 11): a aprovada antes da mig 535 (ou pedida pelo PDV sem chave) não tem
      // venda nem parcela — a outra aba, com outro sufixo, abria uma 2ª cobrança da mesma parcela. A apta da mesma loja, do mesmo valor e
      // forma, sem venda ligada e recente é um VÍNCULO INCERTO: antes de cobrar de novo, o operador confere — "é desta venda" (`usarAnterior`:
      // passa a ser desta parcela) ou "é de outra venda" (`anterioresConferidas`: segue, e só ela não pede de novo).
      const candidatas: any[] = await tx
        .select()
        .from(pagamentoTef)
        .where(
          and(
            eq(pagamentoTef.tenantId, tenantId),
            // do MESMO operador: a aba duplicada leva o mesmo login; a cobrança de outro caixa da loja não pede conferência aqui
            eq(pagamentoTef.criadoPorId, atorId),
            isNull(pagamentoTef.chaveVenda),
            isNull(pagamentoTef.comandaId),
            inArray(pagamentoTef.status, SITUACOES_APTAS),
            c.unidadeId ? eq(pagamentoTef.unidadeId, c.unidadeId) : isNull(pagamentoTef.unidadeId),
            eq(pagamentoTef.forma, c.forma),
            sql`round(${pagamentoTef.valor} * 100)::int = ${Math.round(Number(c.valor) * 100)}`,
            sql`${pagamentoTef.criadoEm} > now() - make_interval(hours => ${HORAS_DA_COBRANCA_SEM_VENDA})`,
          ),
        )
        .orderBy(pagamentoTef.criadoEm)
        .limit(10);
      if (dto.usarAnterior !== undefined) {
        const escolhida = idDeCobranca(dto.usarAnterior) ? candidatas.find((x) => x.id === dto.usarAnterior) : undefined;
        if (!escolhida)
          throw new ConflictException({
            message: 'A cobrança anterior escolhida não está mais disponível para esta venda (já foi usada, recusada ou cancelada). Receba de novo.',
            code: 'TEF_ANTERIOR_INDISPONIVEL',
          });
        // Passa a ser DESTA venda e parcela — a gravação condicional confere de novo (V43), na trava da venda.
        const [usada] = await tx
          .update(pagamentoTef)
          .set({ chaveVenda: c.parcela.venda, parcela: c.parcela.parte })
          .where(and(eq(pagamentoTef.id, escolhida.id), eq(pagamentoTef.tenantId, tenantId), isNull(pagamentoTef.chaveVenda), isNull(pagamentoTef.comandaId)))
          .returning();
        if (!usada) throw new ConflictException({ message: 'A cobrança anterior acabou de ser usada em outro lugar. Receba de novo.', code: 'TEF_ANTERIOR_INDISPONIVEL' });
        return { ...usada, reaproveitada: true };
      }
      const conferidas = new Set(Array.isArray(dto.anterioresConferidas) ? dto.anterioresConferidas.filter(idDeCobranca).slice(0, 10) : []);
      const aConferir = candidatas.filter((x) => !conferidas.has(x.id));
      if (aConferir.length)
        throw new ConflictException({
          message:
            'Há uma cobrança na maquininha do mesmo valor, de antes da atualização do sistema, sem venda ligada. Confira se ela é desta venda antes de cobrar de novo.',
          code: 'TEF_CONFERIR_ANTERIOR',
          details: {
            parte: c.parcela.parte,
            cobrancas: aConferir.map((x) => ({ id: x.id, valor: Number(x.valor), forma: x.forma, status: x.status, criadoEm: x.criadoEm })),
          },
        });
      const cfg = await configTefEfetiva(tx, tenantId, c.unidadeId);
      if (!cfg.ativo)
        throw new ConflictException({
          message: 'A maquininha (TEF) está desligada nesta loja. A tela vai reler a configuração: receba de novo, sem a maquininha.',
          code: 'TEF_DESLIGADO',
        });
      const [criada] = await tx
        .insert(pagamentoTef)
        .values({
          id: c.id,
          tenantId,
          unidadeId: c.unidadeId,
          comandaId: dto.comandaId ?? null,
          valor: c.valor,
          forma: c.forma,
          parcelas: Number(dto.parcelas) || 1,
          provedor: cfg.provedor,
          status: 'pendente',
          criadoPorId: atorId,
          chaveVenda: c.parcela.venda,
          parcela: c.parcela.parte,
        })
        .onConflictDoNothing({ target: pagamentoTef.id })
        .returning();
      if (criada) return criada;
      // A mesma chave já tinha sido gravada (a repetição da criação que já passou): devolve a que existe.
      const [mesma] = await tx.select().from(pagamentoTef).where(and(eq(pagamentoTef.id, c.id), eq(pagamentoTef.tenantId, tenantId)));
      if (!mesma) throw new ConflictException('Esta cobrança já existe em outro lugar. Receba de novo.');
      return this.mesmaCobranca(mesma, c.valor, c.forma);
    });
  }

  /**
   * A loja da cobrança (FIN-R4-03): a do terminal de PDV pareado (o mesmo de `vendas.service`, `vendaBalcao` — tipo 'pdv', ativo,
   * desta empresa); sem terminal, a informada; terminal que não é desta empresa ou está desligado recusa a cobrança.
   */
  private async lojaDaCobranca(tenantId: string, terminalId: string | null, informada: string | null): Promise<string | null> {
    if (!terminalId) return informada;
    const [t] = await this.db
      .select({ unidadeId: equipamento.unidadeId })
      .from(equipamento)
      .where(and(eq(equipamento.id, terminalId), eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'pdv'), eq(equipamento.ativo, true)));
    if (!t) throw new BadRequestException('Terminal de PDV inválido ou inativo.');
    return t.unidadeId ?? informada;
  }

  /** A cobrança que já existe com esta chave vale para a repetição só com o mesmo valor e a mesma forma (FIN-R3-01). */
  private mesmaCobranca(ja: any, valor: string, forma: string) {
    if (Number(ja.valor).toFixed(2) === valor && ja.forma === forma) return { ...ja, repetida: true };
    throw new ConflictException({
      message: 'Já existe uma cobrança na maquininha para esta parte da venda, com outro valor ou outra forma. Confira-a antes de cobrar de novo.',
      code: 'TEF_CHAVE_DIVERGENTE',
      details: { cobranca: { id: ja.id, valor: Number(ja.valor), forma: ja.forma, status: ja.status } },
    });
  }

  /**
   * A cobrança criada com esta chave, se o servidor a recebeu (FIN-R3-01): o PDV que perdeu a resposta da criação confere
   * por aqui antes de decidir — sem criar nada. `null` = a criação não chegou (nada foi para a maquininha).
   */
  async porChave(tenantId: string, chave: string) {
    if (!chaveDaCobranca(chave)) throw new BadRequestException('Chave da cobrança inválida.');
    const propria = await this.get(tenantId, uuidDeChave('pagamento-tef', tenantId, chave));
    if (propria) return propria;
    // A RECUPERAÇÃO PELA PARCELA (FIN-R11-01, auditoria do Financeiro, rodada 11): a 2ª aba pediu a parcela com outro sufixo e o
    // servidor devolveu a cobrança que já existia (a da 1ª); a resposta se perdeu, e a consulta pelo id DESTA tentativa voltava vazia
    // — a tela tirava a cobrança, o operador trocava a parte para dinheiro e a aprovação de R$ 25,90 ficava sem venda. A chave que tem
    // venda e parcela devolve a cobrança DA PARCELA — a apta, senão a mais recente (com o desfecho dela) — marcada `reaproveitada`: a
    // tela passa a acompanhar essa. Nunca "vazio" enquanto existe cobrança da parcela.
    const p = parcelaDaChave(chave);
    if (!p) return null;
    const [daParcela] = await this.db
      .select()
      .from(pagamentoTef)
      .where(and(eq(pagamentoTef.tenantId, tenantId), eq(pagamentoTef.chaveVenda, p.venda), eq(pagamentoTef.parcela, p.parte)))
      .orderBy(sql`case when ${pagamentoTef.status} in ('pendente', 'processando', 'aprovado') then 0 else 1 end`, desc(pagamentoTef.criadoEm))
      .limit(1);
    return daParcela ? { ...daParcela, reaproveitada: true } : null;
  }

  get(tenantId: string, id: string) {
    return this.db
      .select()
      .from(pagamentoTef)
      .where(and(eq(pagamentoTef.id, id), eq(pagamentoTef.tenantId, tenantId)))
      .then((r) => r[0] ?? null);
  }

  listar(tenantId: string, limite = 50) {
    return this.db
      .select()
      .from(pagamentoTef)
      .where(eq(pagamentoTef.tenantId, tenantId))
      .orderBy(desc(pagamentoTef.criadoEm))
      .limit(limite);
  }

  // Antes: corpo vazio → `update ... set {}` → 500 ("No values to set"); comanda de OUTRA empresa
  // era aceita (sem conferir o tenant); e respondia ok mesmo sem o pagamento existir.
  async vincularComanda(tenantId: string, id: string, comandaId: string) {
    if (!comandaId || !/^[0-9a-f-]{36}$/i.test(String(comandaId)))
      throw new BadRequestException('Informe a comanda (comandaId).');
    const [c] = await this.db
      .select({ id: comanda.id, chave: comanda.idempotencyKey })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Comanda não encontrada.');
    // A aprovação de OUTRA venda não se liga a esta (rodada 11): a gravada com a chave de uma venda só vai à venda dessa chave; a sem
    // venda gravada (anterior à mig 535, ou do PDV sem chave) segue como antes.
    const alvo = await this.get(tenantId, id);
    if (alvo?.chaveVenda && alvo.chaveVenda !== c.chave)
      throw new ConflictException({
        message: 'Este pagamento da maquininha é de OUTRA venda. Confira no painel TEF.',
        code: 'TEF_DE_OUTRA_VENDA',
        details: { cobranca: { id: alvo.id, valor: Number(alvo.valor), forma: alvo.forma, status: alvo.status } },
      });
    // A aprovação já ligada a OUTRA venda não muda de dono (FIN-R4-01, auditoria do Financeiro, rodada 4): o pedido guardado
    // (F8) durante a espera da maquininha virava uma segunda venda com a MESMA aprovação, e o vínculo da segunda apagava o da
    // primeira — R$ 91,80 em duas comandas com um cartão de R$ 45,90. Ligar de novo à mesma venda segue valendo (repetição).
    const [p] = await this.db
      .update(pagamentoTef)
      .set({ comandaId })
      .where(
        and(
          eq(pagamentoTef.id, id),
          eq(pagamentoTef.tenantId, tenantId),
          sql`(${pagamentoTef.comandaId} is null or ${pagamentoTef.comandaId} = ${comandaId})`,
        ),
      )
      .returning({ id: pagamentoTef.id });
    if (!p) {
      if (!(await this.get(tenantId, id))) throw new NotFoundException('Pagamento não encontrado');
      throw new ConflictException({
        message: 'Este pagamento da maquininha já está ligado a outra venda. Confira no painel TEF antes de receber de novo.',
        code: 'TEF_JA_VINCULADO',
      });
    }
    return { ok: true };
  }

  // Cancelar uma cobrança. Dois casos (FIN-R2-25, auditoria do Financeiro, rodada 2):
  //  • `soPendente` — o que o PDV manda sozinho quando a espera acaba: cancela SÓ a cobrança que a maquininha ainda não
  //    pegou. Antes, depois de 4 min sem conseguir ler o pagamento, o PDV marcava "cancelado" uma cobrança JÁ APROVADA
  //    (com o NSU) sem a adquirente estornar nada — o cartão cobrado e a venda perdida. Agora a resposta diz se cancelou
  //    (`cancelado: true`) ou devolve a situação de verdade (`aprovado`, `processando`…) para o PDV conferir.
  //  • manual — a pessoa marca como cancelada. A cobrança que a maquininha já pegou ou aprovou só o GESTOR marca (depois
  //    de conferir/estornar na maquininha: o estorno de verdade é feito lá, aqui só se registra).
  async cancelar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    opcoes: { soPendente?: boolean; gestor?: boolean } = {},
  ) {
    const p = await this.get(tenantId, id);
    if (!p) throw new NotFoundException('Pagamento não encontrado');
    if (opcoes.soPendente) {
      const [cancelada] = await this.db
        .update(pagamentoTef)
        .set({ status: 'cancelado', canceladoEm: new Date() })
        .where(and(eq(pagamentoTef.id, id), eq(pagamentoTef.tenantId, tenantId), eq(pagamentoTef.status, 'pendente')))
        .returning();
      if (!cancelada) return { ...((await this.get(tenantId, id)) ?? p), cancelado: false };
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'cancelou_tef',
        entidadeTipo: 'pagamento_tef',
        entidadeId: id,
        detalhe: { valor: Number(p.valor), forma: p.forma, motivo: 'tempo esgotado no PDV' },
      });
      return { ...cancelada, cancelado: true };
    }
    if (p.status === 'cancelado')
      throw new BadRequestException('Pagamento já cancelado.');
    if (p.status !== 'pendente' && !opcoes.gestor)
      throw new ForbiddenException(
        'Esta cobrança já foi para a maquininha. Só o gestor a marca como cancelada, depois de conferir (ou estornar) na maquininha.',
      );
    const [row] = await this.db
      .update(pagamentoTef)
      .set({ status: 'cancelado', canceladoEm: new Date() })
      // Gravação condicional: a situação lida é a que se cancela (o resultado da maquininha que chegou no meio não some).
      .where(and(eq(pagamentoTef.id, id), eq(pagamentoTef.tenantId, tenantId), eq(pagamentoTef.status, p.status)))
      .returning();
    if (!row) throw new BadRequestException('A situação deste pagamento mudou agora. Atualize e confira antes de cancelar.');
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'financeiro',
      acao: 'cancelou_tef',
      entidadeTipo: 'pagamento_tef',
      entidadeId: id,
      detalhe: { valor: Number(p.valor), forma: p.forma },
    });
    return row;
  }

  /**
   * Que cobranças a maquininha deste agente pode receber (FIN-R4-03, auditoria do Financeiro, rodada 4). Antes valia "da loja do
   * agente OU sem loja" — e a cobrança do balcão nascia sem loja: o agente da filial B, consultando antes, levava a cobrança da A.
   *  • empresa com UMA loja: como antes (a do agente e as sem loja; o agente sem loja recebe todas);
   *  • empresa com várias lojas: só as da loja do agente. A cobrança antiga sem loja não vai a nenhuma maquininha — fica para
   *    conferência no painel TEF (na produção, `pagamento_tef` não tinha nenhuma linha quando a regra entrou); o agente sem loja
   *    não recebe nada (não há como saber de qual pinpad é).
   */
  private async filtroDaLojaDoAgente(tenantId: string, unidadeId: string | null) {
    const r: any = await this.db.execute(sql`select count(*)::int as n from unidade where tenant_id = ${tenantId} and deleted_at is null`);
    const lojas = Number((r.rows ?? r)[0]?.n ?? 0);
    if (lojas <= 1) return unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``;
    return unidadeId ? sql`and unidade_id = ${unidadeId}` : sql`and false`;
  }

  // ===== Agente do edge (token servidor_local) =====
  // As cobranças que o agente vai mandar à maquininha, JÁ RESERVADAS para ele (FIN-R2-27): a leitura muda a situação para
  // `processando` na mesma instrução, pulando as que outra leitura está pegando (`skip locked`). Antes era uma leitura
  // solta: dois ciclos do agente (ou dois agentes) liam a mesma pendente e o cliente era cobrado duas vezes na maquininha.
  // Só as da loja do agente (`filtroDaLojaDoAgente`, FIN-R4-03). O agente antigo segue funcionando: ele lê esta lista e manda
  // o resultado.
  //
  // O LOTE (FIN-R3-02, auditoria do Financeiro, rodada 3): se a resposta desta leitura se perdia, as cobranças ficavam
  // "processando" sem agente nenhum — o PDV esperava uma maquininha que nunca foi chamada. O agente novo grava um lote no
  // disco ANTES de pedir e o manda: a repetição com o mesmo lote devolve as que já foram reservadas para ele; o agente
  // confirma o recebimento (`confirmarRecebimento`) antes do pinpad; a reserva de lote que ninguém confirmou em 2 minutos
  // (o agente perdeu a resposta e o disco) volta para a fila.
  async reservarPendentes(tenantId: string, unidadeId: string | null, limite = 20, lote?: string | null) {
    const daLoja = await this.filtroDaLojaDoAgente(tenantId, unidadeId);
    const comLote = loteDoAgente(lote);
    if (comLote) {
      await this.db.execute(sql`
        update pagamento_tef set status = 'pendente', reserva_lote = null, reservado_em = null
         where tenant_id = ${tenantId} and status = 'processando' ${daLoja}
           and reserva_lote is not null and reserva_lote <> ${lote}
           and reserva_confirmada_em is null and reservado_em < now() - interval '2 minutes'`);
    }
    const reservar = (exec: any) =>
      exec
        .update(pagamentoTef)
        .set(comLote ? { status: 'processando', reservaLote: lote!, reservadoEm: new Date() } : { status: 'processando' })
        .where(
          sql`${pagamentoTef.id} in (
            select id from pagamento_tef
             where tenant_id = ${tenantId} and status = 'pendente'
               ${daLoja}
             order by criado_em
             limit ${limite}
             for update skip locked)`,
        )
        .returning() as Promise<any[]>;
    // O agente antigo (sem lote): a reserva é só a gravação — duas leituras juntas pegam conjuntos diferentes, cada um uma vez.
    if (!comLote) return reservar(this.db);
    // A DECISÃO ("este lote já tem cobranças?") e a RESERVA são uma operação só por empresa, loja e lote (FIN-R3-02, reteste da
    // rodada 7): as duas PRIMEIRAS leituras do mesmo lote juntas (a do agente e a repetição dela) viam o lote vazio e cada uma
    // reservava 20 — o `skip locked` dava conjuntos diferentes e a repetição seguinte devolvia 40. A trava é da TRANSAÇÃO (nunca
    // de sessão, com o pool — V10): a segunda espera a primeira gravar e devolve o MESMO conjunto; o próximo lote recebe o resto.
    return this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pagamento-tef-lote'), hashtext(${`${tenantId}:${unidadeId ?? ''}:${lote}`}))`);
      // As que este lote já tinha (a repetição depois da resposta perdida) — lidas DEPOIS da trava, ANTES de reservar as novas.
      // Só as da LOJA do agente (FIN-R4-03, condição vizinha — rodada 8): o lote é do disco do agente, e o estado recuperado no
      // PC de OUTRA filial (a cópia do disco, a restauração) pedia o mesmo lote — a filial B recebia a cobrança reservada da A e
      // a mandava ao pinpad dela. O mesmo filtro da 1ª reserva vale na releitura e na confirmação.
      const jaDoLote: any[] = await tx
        .select()
        .from(pagamentoTef)
        .where(
          sql`${pagamentoTef.tenantId} = ${tenantId} and ${pagamentoTef.status} = 'processando' and ${pagamentoTef.reservaLote} = ${lote} ${daLoja}`,
        )
        .orderBy(pagamentoTef.criadoEm);
      // A REPETIÇÃO do lote devolve o lote ORIGINAL, do mesmo tamanho (FIN-R3-02, reteste da rodada 6): antes, cada repetição
      // (a resposta perdida) reservava mais 20 — com 120 cobranças e as 5 primeiras respostas perdidas, o lote chegou a 120, a
      // confirmação parou em 100 e 20 ficaram "processando" sem ninguém até vencer. O lote que ainda tem cobranças não cresce.
      if (jaDoLote.length) return jaDoLote;
      return reservar(tx);
    });
  }

  /**
   * O agente recebeu o lote (FIN-R3-02): marca a confirmação das cobranças DESTE lote que ainda estão reservadas para ele e
   * devolve quais ficaram confirmadas — só essas vão ao pinpad (a que venceu voltou para a fila e pode estar com outro).
   * Só as da LOJA do agente (FIN-R4-03, rodada 8): o mesmo lote vindo de outra filial não confirma a cobrança desta.
   */
  async confirmarRecebimento(tenantId: string, unidadeId: string | null, lote: string, ids: unknown) {
    if (!loteDoAgente(lote)) throw new BadRequestException('Lote inválido.');
    const lista = (Array.isArray(ids) ? ids : []).filter((i) => typeof i === 'string' && /^[0-9a-f-]{36}$/i.test(i)).slice(0, 100);
    if (!lista.length) return { confirmadas: [] as string[] };
    const daLoja = await this.filtroDaLojaDoAgente(tenantId, unidadeId);
    const r: any[] = await this.db
      .update(pagamentoTef)
      .set({ reservaConfirmadaEm: sql`coalesce(${pagamentoTef.reservaConfirmadaEm}, now())` })
      .where(
        and(
          eq(pagamentoTef.tenantId, tenantId),
          eq(pagamentoTef.reservaLote, lote),
          eq(pagamentoTef.status, 'processando'),
          inArray(pagamentoTef.id, lista),
          sql`true ${daLoja}`,
        ),
      )
      .returning({ id: pagamentoTef.id });
    return { confirmadas: r.map((x) => x.id) };
  }

  // Resultado da maquininha reportado pelo agente do edge.
  async resultado(
    tenantId: string,
    id: string,
    dto: {
      status: 'aprovado' | 'negado';
      nsu?: string;
      autorizacao?: string;
      bandeira?: string;
      mensagem?: string;
    },
  ) {
    const p = await this.get(tenantId, id);
    if (!p) throw new NotFoundException('Pagamento não encontrado');
    const status = dto.status === 'aprovado' ? 'aprovado' : 'negado';
    // A MESMA resposta repetida (FIN-R2-26): o agente manda de novo quando a primeira resposta se perdeu na rede. Ela já
    // está gravada — devolve a linha, sem erro; antes vinha "não está pendente" e o agente não sabia se tinha chegado.
    const mesma = (x: any) => x.status === status && (x.nsu ?? null) === (dto.nsu ?? null);
    if (mesma(p)) return p;
    if (p.status !== 'pendente' && p.status !== 'processando')
      throw new BadRequestException('Pagamento não está pendente.');
    const [row] = await this.db
      .update(pagamentoTef)
      .set({
        status,
        nsu: dto.nsu,
        autorizacao: dto.autorizacao,
        bandeira: dto.bandeira,
        mensagem: dto.mensagem,
        processadoEm: new Date(),
      })
      // Só o pendente (ou o que o agente reservou, `processando`): duas respostas juntas do pinpad (aprovado e negado) não
      // sobrescrevem uma à outra. A segunda espera a trava da linha, relê a situação e não acha mais "pendente" (ERR-566).
      .where(
        and(
          eq(pagamentoTef.id, id),
          eq(pagamentoTef.tenantId, tenantId),
          inArray(pagamentoTef.status, ['pendente', 'processando']),
        ),
      )
      .returning();
    if (!row) {
      // Perdeu a corrida para a MESMA resposta (o reenvio chegou junto da primeira): já está gravada, não é erro.
      const atual = await this.get(tenantId, id);
      if (atual && mesma(atual)) return atual;
      throw new BadRequestException('Pagamento não está pendente.');
    }
    return row;
  }

  // ===== Config =====
  private async configRaw(tenantId: string, unidadeId?: string | null) {
    const [row] = await this.db
      .select()
      .from(tefConfig)
      .where(
        and(
          eq(tefConfig.tenantId, tenantId),
          unidadeId ? eq(tefConfig.unidadeId, unidadeId) : sql`unidade_id is null`,
        ),
      );
    return row;
  }

  /**
   * O que o PDV precisa saber do TEF (FIN-R5-02): se a maquininha está LIGADA para a loja do terminal — a configuração que vale
   * (loja → rede → padrão). Só o liga/desliga e a loja; o provedor é da distribuição.
   */
  async configDoPdv(tenantId: string, terminalId: string | null, unidadeAtual: string | null) {
    const unidadeId = terminalId ? await this.lojaDaCobranca(tenantId, terminalId, unidadeAtual) : unidadeAtual;
    const cfg = await configTefEfetiva(this.db, tenantId, unidadeId);
    return { ativo: cfg.ativo, unidadeId: unidadeId ?? null };
  }

  async getConfig(tenantId: string, unidadeId?: string | null) {
    const row = await this.configRaw(tenantId, unidadeId);
    return row ?? { ativo: false, provedor: 'mock' };
  }

  async setConfig(tenantId: string, unidadeId: string | null, dto: any) {
    const row = await this.configRaw(tenantId, unidadeId);
    const vals = {
      ativo: dto.ativo != null ? !!dto.ativo : row?.ativo ?? false,
      provedor: dto.provedor ?? row?.provedor ?? 'mock',
      terminalId: dto.terminalId ?? row?.terminalId ?? null,
    };
    if (row) {
      await this.db
        .update(tefConfig)
        .set({ ...vals, updatedAt: new Date() })
        .where(eq(tefConfig.id, row.id));
    } else {
      // id pela chave (mig 339): a linha que a nuvem e o servidor da loja criam é a MESMA. Outro salvamento pode criá-la
      // ao mesmo tempo (dois únicos — ERR-391): "não faz nada" e grava por cima pela chave.
      const criada = await this.db
        .insert(tefConfig)
        .values({ id: idConfigDaLoja('tef_config', tenantId, unidadeId), tenantId, unidadeId, ...vals })
        .onConflictDoNothing()
        .returning({ id: tefConfig.id });
      if (!criada.length)
        await this.db
          .update(tefConfig)
          .set({ ...vals, updatedAt: new Date() })
          .where(and(eq(tefConfig.tenantId, tenantId), unidadeId ? eq(tefConfig.unidadeId, unidadeId) : sql`${tefConfig.unidadeId} is null`));
    }
    return this.getConfig(tenantId, unidadeId);
  }
}
