import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { comanda, equipamento, tefConfig, pagamentoTef } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { idConfigDaLoja, uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { configTefEfetiva } from './config-efetiva';
import { exigirTefSemServidorDaLoja } from './servidor-da-loja';
import { SITUACOES_APTAS, travarVendaDaCobranca } from './reserva-da-venda';
import { CAMINHO_DO_PAINEL_TEF, exigirSemCobrancaSemVenda, telaAntiga } from './cobranca-sem-venda';
import {
  LIMITE_MAXIMO_DA_RESERVA,
  TAMANHO_DO_NSU,
  corpoDaCriacao,
  loteDoAgente,
  resultadoDaMaquininha,
  textoNormalizado,
} from './porta-do-tef';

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

/**
 * A cobrança SEM VENDA (sem a chave da venda e sem comanda) que NINGUÉM confirmou ainda fica de fora da releitura e da confirmação do
 * lote (FIN-R13-01 parcial, rodada 14): ninguém a mandou ao pinpad, e não vai ser agora. Colunas sem tabela: vale em instrução sobre
 * `pagamento_tef` (o `select` da releitura e o `update` da confirmação).
 */
const SEM_VENDA_NAO_CONFIRMADA_FORA = sql`not (chave_venda is null and comanda_id is null and reserva_confirmada_em is null)`;

/* eslint-disable @typescript-eslint/no-explicit-any */
@Injectable()
export class TefService {
  private readonly logger = new Logger(TefService.name);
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
  async criar(tenantId: string, atorId: string, corpo: unknown, terminalId?: string | null) {
    // O CORPO PELA PORTA DO TEF (rodada 13): só valor, forma e chave (o que o PDV manda), mais parcelas e loja com a regra exata. A
    // comanda junto da chave da parcela é 409 (FIN-R13-02); forma, valor e parcelas fora da regra são 400 — antes viravam crédito, o
    // valor arredondado e `Number(x) || 1` (aceitava -3 e 999), calados.
    const dto = corpoDaCriacao(corpo, telaAntiga, (chave) => parcelaDaChave(chave) != null);
    const { valor, forma } = dto;
    // A loja informada (sem terminal) é uma loja viva DESTA empresa (V86) — conferida antes de qualquer resposta.
    if (dto.unidadeId) await this.exigirLojaDaEmpresa(tenantId, dto.unidadeId);
    const id = chaveDaCobranca(dto.chave) ? uuidDeChave('pagamento-tef', tenantId, String(dto.chave)) : null;
    if (id) {
      const ja = await this.get(tenantId, id);
      if (ja) {
        // M-L1 (auditoria do Edge, frente M): a repetição também é escrita do TEF — a loja da LINHA com o servidor ligado é dele.
        await exigirTefSemServidorDaLoja(this.db, tenantId, ja.unidadeId);
        return this.mesmaCobranca(ja, valor, forma);
      }
    }
    // NADA CRIA COBRANÇA SEM VENDA (I1 — rodada 12): a chave sem a venda e a parcela (ou sem chave) é a da aba do PDV antigo — a única
    // que criava cobrança sem venda gravada. O PDV de agora sempre manda `<venda>:p<parte>:<tentativa>`, e nenhum outro caminho cria
    // cobrança (nem com `comandaId`): 409, nada gravado. A repetição de uma chave que JÁ existe segue acima (a mesma cobrança).
    const parcela = parcelaDaChave(dto.chave);
    if (!parcela || !id) throw telaAntiga();
    // A FILIAL DA COBRANÇA SAI DO TERMINAL DO PDV (FIN-R4-03, auditoria do Financeiro, rodada 4), como a venda já faz: antes a
    // cobrança nascia sem loja e a maquininha de OUTRA filial a pegava primeiro (o cliente da filial A pagava no pinpad da B).
    const unidadeId = await this.lojaDaCobranca(tenantId, terminalId ?? null, dto.unidadeId);
    // A loja da cobrança é a do terminal (FIN-R4-03): outra informada junto é recusada (rodada 13), nunca trocada em silêncio.
    if (dto.unidadeId && unidadeId !== dto.unidadeId)
      throw new BadRequestException({ message: 'A loja informada não é a do terminal deste PDV.', code: 'TEF_LOJA_INVALIDA' });
    // M-L1: a loja do PEDIDO (a do terminal) com o servidor ligado cobra pelo servidor dela — na nuvem, 409 antes da transação que grava.
    await exigirTefSemServidorDaLoja(this.db, tenantId, unidadeId);
    // UMA COBRANÇA APTA POR PARCELA DA VENDA (FIN-R10-01, auditoria do Financeiro, rodada 10): a venda com R$ 20,00 aprovados e a 2ª
    // parcela em aberto voltava em DUAS abas (a aba duplicada copia a sessão); retomada nas duas, cada uma mandava a parcela com uma
    // chave diferente (o sufixo é por tentativa) e as duas cobranças iam ao pinpad — R$ 71,80 numa venda de R$ 45,90. A trava da
    // tela vive na memória de cada aba; a reserva é do SERVIDOR, na transação, por empresa, venda e parcela: a venda já registrada
    // não recebe cobrança nova; a cobrança em curso ou aprovada da parcela é reaproveitada (com o mesmo valor e a mesma forma);
    // outra só depois da recusa confirmada (negada ou cancelada — a "sem resposta" fica até o gestor resolver no painel TEF).
    return this.criarNaParcela(tenantId, atorId, dto, { id, unidadeId, valor, forma, parcela });
  }

  /** A criação com a reserva da parcela (FIN-R10-01) — tudo pelo `tx`, em sequência (V136), com a trava da TRANSAÇÃO (V10). */
  private criarNaParcela(
    tenantId: string,
    atorId: string,
    dto: { parcelas: number },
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
      // A COBRANÇA SEM VENDA GRAVADA DA LOJA (I3 — rodada 12): não se adivinha de qual venda ela é (pelo valor, pelo operador, por uma
      // janela de tempo); enquanto existir uma apta, nada é cobrado de novo — um gestor confere no painel TEF antes.
      await exigirSemCobrancaSemVenda(tx, { tenantId, unidadeId: c.unidadeId });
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
          // A cobrança nasce SEM comanda, sempre (FIN-R13-02): a venda se liga depois, pelo vínculo condicional à chave da venda
          // (`vincularTefNaVenda`, `vincularComanda`) — a primeira gravação nunca junta a chave de uma venda à comanda de outra.
          comandaId: null,
          valor: c.valor,
          forma: c.forma,
          parcelas: dto.parcelas,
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

  /** A loja informada no corpo (sem terminal, na configuração): viva e DESTA empresa (V86) — senão 400, nada gravado. */
  async exigirLojaDaEmpresa(tenantId: string, unidadeId: string): Promise<void> {
    const r: any = await this.db.execute(
      sql`select 1 from unidade where id = ${unidadeId} and tenant_id = ${tenantId} and deleted_at is null limit 1`,
    );
    if (!(r.rows ?? r).length)
      throw new BadRequestException({ message: 'Loja inválida: não é uma loja ativa desta empresa.', code: 'TEF_LOJA_INVALIDA' });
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

  async listar(tenantId: string, limite = 50) {
    const recentes: any[] = await this.db
      .select()
      .from(pagamentoTef)
      .where(eq(pagamentoTef.tenantId, tenantId))
      .orderBy(desc(pagamentoTef.criadoEm))
      .limit(limite);
    // A cobrança SEM VENDA ainda apta aparece SEMPRE, mesmo fora das 50 mais novas (FIN-R12, rodada 12): ela para a cobrança e o
    // fechamento da loja (`exigirSemCobrancaSemVenda`) e só o gestor a confere e marca cancelada AQUI — com o `limit` sozinho, a
    // antiga sumia da lista e a loja ficava parada sem ter onde conferir (V39).
    const semVenda: any[] = await this.db
      .select()
      .from(pagamentoTef)
      .where(
        and(
          eq(pagamentoTef.tenantId, tenantId),
          isNull(pagamentoTef.chaveVenda),
          isNull(pagamentoTef.comandaId),
          inArray(pagamentoTef.status, [...SITUACOES_APTAS]),
        ),
      )
      .orderBy(desc(pagamentoTef.criadoEm));
    const vistos = new Set(recentes.map((p) => p.id));
    return [...recentes, ...semVenda.filter((p) => !vistos.has(p.id))];
  }

  // Antes: corpo vazio → `update ... set {}` → 500 ("No values to set"); comanda de OUTRA empresa
  // era aceita (sem conferir o tenant); e respondia ok mesmo sem o pagamento existir.
  async vincularComanda(tenantId: string, id: string, comandaId: string) {
    if (!comandaId || !/^[0-9a-f-]{36}$/i.test(String(comandaId)))
      throw new BadRequestException('Informe a comanda (comandaId).');
    // M-L1: a loja da LINHA (o pagamento pelo id, nesta empresa) com o servidor ligado — o vínculo é do servidor dela.
    await this.exigirSemServidorDaLojaDaCobranca(tenantId, id);
    const [c] = await this.db
      .select({ id: comanda.id, chave: comanda.idempotencyKey })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Comanda não encontrada.');
    // O VÍNCULO CONFERE A VENDA NA PRÓPRIA INSTRUÇÃO (I4 — rodada 12, FIN-R12-02): antes ele lia a linha, outra aba a adotava para a
    // venda A no meio, e o UPDATE (que só testava `comanda_id`) gravava a comanda de B — a chave de A e a comanda de B na mesma linha.
    // Agora só liga a cobrança da chave DESTA venda (a sem venda gravada nunca entra — I2) e livre ou já desta comanda; zero linhas →
    // relê para dizer o motivo. A aprovação já ligada a OUTRA venda não muda de dono (FIN-R4-01): ligar de novo à mesma vale.
    const [p] = c.chave
      ? await this.db
          .update(pagamentoTef)
          .set({ comandaId })
          .where(
            and(
              eq(pagamentoTef.id, id),
              eq(pagamentoTef.tenantId, tenantId),
              eq(pagamentoTef.chaveVenda, c.chave),
              sql`(${pagamentoTef.comandaId} is null or ${pagamentoTef.comandaId} = ${comandaId})`,
            ),
          )
          .returning({ id: pagamentoTef.id })
      : [];
    if (!p) {
      const agora = await this.get(tenantId, id);
      if (!agora) throw new NotFoundException('Pagamento não encontrado');
      const cobranca = { id: agora.id, valor: Number(agora.valor), forma: agora.forma, status: agora.status };
      if (agora.chaveVenda == null)
        throw new ConflictException({
          message: `Este pagamento da maquininha não tem venda ligada (de antes da atualização do sistema). Um gestor confere em ${CAMINHO_DO_PAINEL_TEF}.`,
          code: 'TEF_COBRANCA_SEM_VENDA',
          details: { cobrancas: [cobranca], painel: CAMINHO_DO_PAINEL_TEF },
        });
      if (agora.chaveVenda !== c.chave)
        throw new ConflictException({
          message: 'Este pagamento da maquininha é de OUTRA venda. Confira no painel TEF.',
          code: 'TEF_DE_OUTRA_VENDA',
          details: { cobranca },
        });
      throw new ConflictException({
        message: 'Este pagamento da maquininha já está ligado a outra venda. Confira no painel TEF antes de receber de novo.',
        code: 'TEF_JA_VINCULADO',
      });
    }
    return { ok: true };
  }

  /**
   * M-L1 (auditoria do Edge, frente M — V53/V130): a loja da cobrança `id` — lida pelo id NESTA empresa (a do token) — com o servidor
   * ligado recusa a escrita feita pela nuvem. A cobrança que não existe segue para o caminho de sempre (o 404 dele). No servidor da
   * loja, nem lê (lá nada muda).
   */
  private async exigirSemServidorDaLojaDaCobranca(tenantId: string, id: string): Promise<void> {
    if (ehServidorLocal()) return;
    const [linha] = await this.db
      .select({ unidadeId: pagamentoTef.unidadeId })
      .from(pagamentoTef)
      .where(and(eq(pagamentoTef.id, id), eq(pagamentoTef.tenantId, tenantId)));
    if (linha) await exigirTefSemServidorDaLoja(this.db, tenantId, linha.unidadeId);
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
    // M-L1 (auditoria do Edge, frente M): o "Marcar cancelada" da tela aberta pela nuvem, e o tempo esgotado do PDV, numa loja com o
    // servidor ligado gravavam na CÓPIA que subiu — a loja nunca sabia e a próxima mudança dela passava por cima. 409 antes de gravar.
    await exigirTefSemServidorDaLoja(this.db, tenantId, p.unidadeId);
    // A COBRANÇA SEM VENDA (chave da venda e comanda nulas — de antes da mig 535) SÓ O GESTOR CANCELA, em qualquer situação (FIN-R13-01,
    // rodada 13): ela para a loja inteira (`exigirSemCobrancaSemVenda`) até alguém conferir NA MAQUININHA. Antes a pendente saía por
    // dois caminhos sem gestor — o tempo esgotado do PDV (a repetição de uma chave antiga devolvia a pendente antiga, e o PDV a
    // cancelava com o perfil de execução) e o cancelamento manual de quem não é gestor (a regra só pedia gestor fora de "pendente").
    // A regra vai na PRÓPRIA instrução (V43): a gravação de quem não é gestor só pega a cobrança COM venda.
    const comVenda = sql`(${pagamentoTef.chaveVenda} is not null or ${pagamentoTef.comandaId} is not null)`;
    const semVenda = p.chaveVenda == null && p.comandaId == null;
    if (opcoes.soPendente) {
      // A pendente MODERNA (com a venda) continua saindo pelo tempo esgotado do PDV; a sem venda volta com a situação, sem gravar.
      const [cancelada] = await this.db
        .update(pagamentoTef)
        .set({ status: 'cancelado', canceladoEm: new Date() })
        .where(and(eq(pagamentoTef.id, id), eq(pagamentoTef.tenantId, tenantId), eq(pagamentoTef.status, 'pendente'), comVenda))
        .returning();
      if (!cancelada) {
        const agora = (await this.get(tenantId, id)) ?? p;
        const aindaSemVenda = agora.chaveVenda == null && agora.comandaId == null;
        return { ...agora, cancelado: false, ...(aindaSemVenda ? { semVenda: true, painel: CAMINHO_DO_PAINEL_TEF } : {}) };
      }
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
    if (semVenda && !opcoes.gestor)
      throw new ForbiddenException(
        `Esta cobrança não tem venda ligada (de antes da atualização do sistema). Só o gestor a marca como cancelada, depois de conferir (ou estornar) na maquininha, em ${CAMINHO_DO_PAINEL_TEF}.`,
      );
    if (p.status !== 'pendente' && !opcoes.gestor)
      throw new ForbiddenException(
        'Esta cobrança já foi para a maquininha. Só o gestor a marca como cancelada, depois de conferir (ou estornar) na maquininha.',
      );
    const [row] = await this.db
      .update(pagamentoTef)
      .set({ status: 'cancelado', canceladoEm: new Date() })
      // Gravação condicional: a situação lida é a que se cancela (o resultado da maquininha que chegou no meio não some). Quem não é
      // gestor só cancela a pendente COM venda — a regra na instrução (V43), não só no `if` de cima.
      .where(
        and(
          eq(pagamentoTef.id, id),
          eq(pagamentoTef.tenantId, tenantId),
          eq(pagamentoTef.status, p.status),
          opcoes.gestor ? sql`true` : and(eq(pagamentoTef.status, 'pendente'), comVenda),
        ),
      )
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
    // O teto da reserva (rodada 13): o agente nunca leva mais que `LIMITE_MAXIMO_DA_RESERVA` por leitura, venha o que vier.
    limite = Math.min(Math.max(Math.trunc(Number(limite)) || 1, 1), LIMITE_MAXIMO_DA_RESERVA);
    // M-L1 (auditoria do Edge, frente M): o agente da loja com o servidor ligado, apontado para a NUVEM por engano, reservava a CÓPIA
    // que subiu e a mandava ao pinpad — a loja nunca sabia, e a mudança dela passava por cima da aprovação. A loja do AGENTE (a que
    // decide o que a reserva pega — `filtroDaLojaDoAgente`) com o servidor ligado: 409 antes de mover qualquer linha.
    await exigirTefSemServidorDaLoja(this.db, tenantId, unidadeId);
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
          // A SEM VENDA NUNCA VAI À MAQUININHA (FIN-R13-01, rodada 13): a pendente sem a chave da venda é a de antes da mig 535 — o
          // agente a reservava, o "negado" a tirava das aptas e a loja se liberava sem o gestor. Fica para o gestor, no painel TEF.
          // A condição no `where` da reserva (V84): a sem venda não ocupa o lugar das outras no `limit`.
          sql`${pagamentoTef.id} in (
            select id from pagamento_tef
             where tenant_id = ${tenantId} and status = 'pendente' and chave_venda is not null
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
      // O LOTE RETOMADO (FIN-R13-01 parcial, rodada 14): a API ANTIGA reservou neste lote uma cobrança SEM VENDA, a resposta se perdeu e
      // ninguém confirmou o recebimento. A releitura a devolvia, a confirmação a aceitava e o agente chamava o provedor pela 1ª vez — a
      // negativa liberava a loja sem o gestor. A sem venda AINDA NÃO CONFIRMADA não volta na releitura (a mesma regra da 1ª reserva): fica
      // `processando`, a loja segue parada e o gestor a cancela no painel. A já confirmada antes (o agente pode estar com o comprovante)
      // segue como sempre.
      const jaDoLote: any[] = await tx
        .select()
        .from(pagamentoTef)
        .where(
          sql`${pagamentoTef.tenantId} = ${tenantId} and ${pagamentoTef.status} = 'processando' and ${pagamentoTef.reservaLote} = ${lote} ${daLoja}
              and ${SEM_VENDA_NAO_CONFIRMADA_FORA}`,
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
    // M-L1: a confirmação é o que manda a cobrança ao pinpad — a do agente da loja com o servidor ligado é do servidor dela.
    await exigirTefSemServidorDaLoja(this.db, tenantId, unidadeId);
    const lista = (Array.isArray(ids) ? ids : []).filter((i) => typeof i === 'string' && /^[0-9a-f-]{36}$/i.test(i)).slice(0, 100);
    if (!lista.length) return { confirmadas: [] as string[] };
    const daLoja = await this.filtroDaLojaDoAgente(tenantId, unidadeId);
    // A PRIMEIRA CONFIRMAÇÃO de uma cobrança SEM VENDA (FIN-R13-01 parcial, rodada 14): é ela que manda a cobrança ao pinpad. A sem
    // venda que ninguém confirmou ainda (a do lote retomado — a API antiga a reservou) NÃO é confirmada: 409 com a lista, nada gravado.
    // A decisão e a gravação numa transação, com as linhas travadas; e a regra também na instrução (V43). A já confirmada antes segue
    // confirmada (o `coalesce` mantém a hora — a repetição do agente que perdeu a resposta).
    return this.db.transaction(async (tx: any) => {
      const doLote: any[] = await tx
        .select({
          id: pagamentoTef.id,
          chaveVenda: pagamentoTef.chaveVenda,
          comandaId: pagamentoTef.comandaId,
          reservaConfirmadaEm: pagamentoTef.reservaConfirmadaEm,
          valor: pagamentoTef.valor,
          forma: pagamentoTef.forma,
          status: pagamentoTef.status,
          criadoEm: pagamentoTef.criadoEm,
          nsu: pagamentoTef.nsu,
        })
        .from(pagamentoTef)
        .where(
          and(
            eq(pagamentoTef.tenantId, tenantId),
            eq(pagamentoTef.reservaLote, lote),
            eq(pagamentoTef.status, 'processando'),
            inArray(pagamentoTef.id, lista),
            sql`true ${daLoja}`,
          ),
        )
        .orderBy(pagamentoTef.id)
        .for('update');
      const semVenda = doLote.filter((p) => p.chaveVenda == null && p.comandaId == null && p.reservaConfirmadaEm == null);
      if (semVenda.length)
        throw new ConflictException({
          message: `Cobrança sem venda ligada neste lote: não vai à maquininha. Um gestor confere em ${CAMINHO_DO_PAINEL_TEF}. Nada foi confirmado.`,
          code: 'TEF_COBRANCA_SEM_VENDA',
          details: {
            cobrancas: semVenda.map((p) => ({ id: p.id, valor: Number(p.valor), forma: p.forma, status: p.status, criadoEm: p.criadoEm, nsu: p.nsu ?? null })),
            painel: CAMINHO_DO_PAINEL_TEF,
          },
        });
      const r: any[] = await tx
        .update(pagamentoTef)
        .set({ reservaConfirmadaEm: sql`coalesce(${pagamentoTef.reservaConfirmadaEm}, now())` })
        .where(
          and(
            eq(pagamentoTef.tenantId, tenantId),
            eq(pagamentoTef.reservaLote, lote),
            eq(pagamentoTef.status, 'processando'),
            inArray(pagamentoTef.id, lista),
            sql`true ${daLoja}`,
            SEM_VENDA_NAO_CONFIRMADA_FORA,
          ),
        )
        .returning({ id: pagamentoTef.id });
      return { confirmadas: r.map((x) => x.id) };
    });
  }

  // Resultado da maquininha reportado pelo agente do edge.
  async resultado(tenantId: string, id: string, corpo: unknown) {
    // O resultado pela porta do TEF (rodada 13 — V20): EXATO no significado (só aprovado ou negado — antes qualquer outra virava "negado"
    // calada e tirava a cobrança das aptas) e TOLERANTE na forma (`resultadoDaMaquininha`: campo a mais ignorado, número em texto, texto
    // longo cortado, NSU não obrigatório — o agente ANTIGO, copiado à mão, manda o resultado cru do provedor). O simulador passa por aqui.
    const dto = resultadoDaMaquininha(corpo);
    // O agente é copiado à mão no PC da loja e toda versão dele vale: o campo a mais do resultado (o antigo manda o resultado cru do
    // provedor) é ignorado, não recusado — só os NOMES vão ao log local, nunca os valores (podem ter dado do cartão).
    if (dto.ignorados.length)
      this.logger.warn(`TEF ${id}: resultado com campo(s) ignorado(s) (agente de outra versão): ${dto.ignorados.join(', ')}`);
    const p = await this.get(tenantId, id);
    if (!p) throw new NotFoundException('Pagamento não encontrado');
    // M-L1: a loja da LINHA com o servidor ligado — a cópia que subiu não recebe resultado na nuvem (a mudança da loja passaria por cima
    // e o comprovante se perderia). O agente guarda o comprovante recusado nos `conflitos` dele, para a conciliação (FIN-R2-26).
    await exigirTefSemServidorDaLoja(this.db, tenantId, p.unidadeId);
    const status = dto.status;
    // A MESMA resposta repetida (FIN-R2-26): o agente manda de novo quando a primeira resposta se perdeu na rede. Ela já
    // está gravada — devolve a linha, sem erro; antes vinha "não está pendente" e o agente não sabia se tinha chegado.
    // Os DOIS lados com a MESMA normalização (FIN-R14-02, V74): o NSU gravado cru pela API antiga (espaços no fim, 65 caracteres) e o
    // recebido agora. Comprovantes realmente diferentes continuam diferentes.
    const mesma = (x: any) => x.status === status && textoNormalizado(x.nsu, TAMANHO_DO_NSU) === dto.nsu;
    if (mesma(p)) return p;
    // A SEM VENDA AINDA PENDENTE não recebe resultado (FIN-R13-01, rodada 13): ninguém a mandou ao pinpad (a reserva não a pega mais) —
    // um "negado" a tirava das aptas e liberava a loja sem o gestor. A sem venda já `processando` (reservada antes da atualização)
    // segue recebendo o resultado real da maquininha. A regra também na gravação (V43).
    const semVendaPendente = (x: any) => x.chaveVenda == null && x.comandaId == null && x.status === 'pendente';
    if (semVendaPendente(p)) throw this.resultadoSemVenda(p);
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
          sql`not (${pagamentoTef.chaveVenda} is null and ${pagamentoTef.comandaId} is null and ${pagamentoTef.status} = 'pendente')`,
        ),
      )
      .returning();
    if (!row) {
      // Perdeu a corrida para a MESMA resposta (o reenvio chegou junto da primeira): já está gravada, não é erro.
      const atual = await this.get(tenantId, id);
      if (atual && mesma(atual)) return atual;
      if (atual && semVendaPendente(atual)) throw this.resultadoSemVenda(atual);
      throw new BadRequestException('Pagamento não está pendente.');
    }
    return row;
  }

  /**
   * O simulador do painel (gestor): aprova ou nega como se fosse o pinpad — SÓ a cobrança do provedor de TESTE (`mock`), rodada 13. Antes
   * qualquer gestor "aprovava" a cobrança de um provedor de verdade sem cartão nenhum (e qualquer situação virava "aprovado"). Passa pela
   * MESMA regra do resultado do agente (a sem venda pendente é recusada).
   */
  async simular(tenantId: string, id: string, status: 'aprovado' | 'negado') {
    const p = await this.get(tenantId, id);
    if (!p) throw new NotFoundException('Pagamento não encontrado');
    // M-L1: o simulador do painel aberto pela nuvem, na loja com o servidor ligado, aprovava a CÓPIA que subiu.
    await exigirTefSemServidorDaLoja(this.db, tenantId, p.unidadeId);
    if (p.provedor !== 'mock')
      throw new ConflictException({
        message: 'O simulador só vale para a maquininha de teste. Esta cobrança é de uma maquininha de verdade: o resultado vem dela.',
        code: 'TEF_SIMULADOR_SO_TESTE',
      });
    return this.resultado(tenantId, id, {
      status,
      nsu: String(Date.now()).slice(-9),
      autorizacao: '123456',
      bandeira: 'VISA',
      mensagem: 'Simulado',
    });
  }

  /** 409 do resultado para a sem venda ainda pendente (FIN-R13-01): ninguém a mandou à maquininha; o gestor confere no painel. */
  private resultadoSemVenda(p: any): ConflictException {
    return new ConflictException({
      message: `Esta cobrança não tem venda ligada e não foi mandada à maquininha: nenhum resultado vale para ela. Um gestor confere em ${CAMINHO_DO_PAINEL_TEF}.`,
      code: 'TEF_COBRANCA_SEM_VENDA',
      details: {
        cobrancas: [{ id: p.id, valor: Number(p.valor), forma: p.forma, status: p.status, criadoEm: p.criadoEm, nsu: p.nsu ?? null }],
        painel: CAMINHO_DO_PAINEL_TEF,
      },
    });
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
