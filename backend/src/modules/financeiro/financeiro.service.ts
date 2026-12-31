import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, getTableColumns, isNull, ne, sql } from 'drizzle-orm';
import { ehGestor } from '../../auth/niveis';
import { autorizarPorSenhaDeGestor } from '../../common/autorizacao-gestor';
import { exigirContaConferida, type OpcoesDaPorta } from '../../common/contas-conferidas';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  tituloFinanceiro,
  lancamentoCaixa,
  fornecedor,
  caixaSessao,
  colaborador,
  formaPagamento,
  entitlement,
  unidade,
  equipamento,
  ocorrencia,
  tipoOcorrencia,
  tipoSangria,
} from '../../db/schema';
import { AuditoriaService, type AuditEntry } from '../auditoria/auditoria.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ocorrenciasDaSerie, proximaData } from '../../common/regras-negocio';
import { SALDO_DEVIDO, SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { uuidDeChave } from '../../common/id-deterministico';
import { sqlUnidade, condUnidade } from '../../common/filtro-unidade';
import { gorjetaComanda, gorjetaPedido } from '../../common/faturamento';
import { exigirBooleano } from '../../common/exigir';
import { formaDoCaixa, naoEntraNoCaixa, somarPorFormaDoCaixa } from '../../common/forma-do-caixa';
import {
  contaDoCaixa,
  esperadoPorFormaDaSessao,
  foraDoCaixaDaSessao,
  lerForaDoCaixaDasSessoes,
  lerMovimentoDaSessao,
  lerRecebimentosDeOutroDia,
  rotuloDaFormaDoCaixa,
} from '../../common/apuracao-do-caixa';
import {
  juntarMaquininha,
  lerCartaoComoMaquininha,
  MAQUININHA,
  passaNaMaquininha,
  recalculadoComoOGravado,
  trocaEntreFormas,
} from '../../common/maquininha-no-fechamento';
import { ehPixTransferido, NOME_DO_PIX_TRANSFERIDO, PIX_TRANSFERIDO } from '../../common/pix-transferido';
import { chaveDoNome, GRUPO_DOS_ENTREGADORES, juntarTipoDaSangria, motivoDaSangria, SANGRIA_E_GASTO } from '../../common/tipo-de-sangria';
import { fraseDosAtrasados, servidoresAtrasados } from '../../common/servidores-da-empresa';
import {
  apurarFechamento,
  contadosDoFechamento,
  emReais,
  formasSemContarDoTurno,
  formasSemContarEscolhidas,
  naoConferidasDoGravado,
  resultadoDoFechamento,
  valorDeAbertura,
} from '../../common/contagem-do-caixa';
import { instanteDe } from '../../common/fuso-sql';
import { lerMovimentosDoTurno } from '../../common/movimentos-do-turno';
import { resumoDasVendasDosTurnos, vendasDoTurno } from '../../common/vendas-do-turno';
import { formatarReais, paraCentavos, paraReais, somarCentavos } from '../../util/dinheiro';
import { CreateTituloDto } from './dto/create-titulo.dto';
import { PagarTituloDto } from './dto/pagar-titulo.dto';
import { FLUXO_DIAS_MAX, FLUXO_DIAS_MSG } from './dto/fluxo-query.dto';
import { dataNoFusoDaLoja, hojeISO, somarDias } from '../../common/data';
import { idadeDoTurno, TURNO_LIMITE_HORAS } from '../../common/turno';
import { gravarEntitlement } from '../../common/gravar-entitlement';
import { bandeirasDoCadastro } from '../../common/bandeiras-de-pagamento';
import { agendadosParaDepois, baixarPendenciasAntigas, escopoDoTurno, EVENTO_CANCELADOS_NA_BAIXA, pendenciasDoTurno, TODOS_OS_AGENDADOS } from '../delivery/pendencias-turno';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O saldo em aberto do título `t` (valor − baixas líquidas — FIN-R1-02) e o que ele ainda DEVE, nunca negativo, para as somas
// (FIN-R4-02): a regra mora em `common/saldo-do-titulo.ts`, a MESMA do Mister (rodada 6).
/**
 * A situação que a conta TEM de fato (FIN-R4-02, parcial da rodada 5): a conta que versões antigas deixaram "aberta" mas já
 * coberta pelas baixas líquidas (saldo ≤ 0) aparece e age como QUITADA — ia para "A pagar" com saldo −R$ 10 e o "Pagar"
 * recusava por falta de saldo. O livro (os lançamentos) não muda.
 */
const STATUS_EFETIVO = sql`(case when t.status = 'aberto' and ${SALDO_DO_TITULO} <= 0 then 'pago' else t.status end)`;

/** A versão do servidor da loja que sabe deixar o Pix transferido fora da conta do turno (mig 638). */
const VERSAO_MINIMA_PIX_TRANSFERIDO = '1.30.25';

/** Tamanho mínimo do motivo para o gestor fechar o turno do delivery com entrega pendente. */
const JUSTIFICATIVA_MINIMA = 10;
/** Gerente ou presidente da loja — o técnico de suporte NÃO entra (ele passa no @Roles como gerente). */
const gerenteOuPresidente = (perfil?: string | null) => perfil === 'gerente' || perfil === 'presidente';
/**
 * A chave da INTENÇÃO que a tela manda (FIN-R2-02, 05, 06): uma por diálogo aberto, a mesma no reenvio depois de a resposta
 * se perder. Só texto curto de id (a tela usa um uuid); qualquer outra coisa é ignorada e o pedido segue como antes.
 */
const chaveDaIntencao = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(chave);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A ordem da lista de contas (FIN-R3-13): abertas primeiro, depois o vencimento (sem vencimento no fim). */
const ORDEM_GRUPO = sql`(case when ${STATUS_EFETIVO} = 'aberto' then 0 else 1 end)`;
const ORDEM_VENCIMENTO = sql`coalesce(t.vencimento, 'infinity'::date)`;

const RECORRENTES = new Set(['semanal', 'quinzenal', 'mensal']);
const NOME_DA_FORMA: Record<string, string> = { dinheiro: 'dinheiro', pix: 'Pix', cartao: 'cartão', transferencia: 'transferência' };

/**
 * A PRÓXIMA conta de uma recorrente nasce com o id do título anterior SÓ — não da data (FIN-R3-07 da auditoria de 29/11/2026).
 * O id antigo (`titulo-recorrente`, pai, data) mudava quando o vencimento mudava: pagar, estornar, mudar o vencimento e pagar
 * de novo criava uma SEGUNDA próxima (duas obrigações em aberto, e a projeção contava as duas séries). A próxima também guarda
 * o elo (`origem = 'recorrencia'`, `origem_id` = a anterior), que leva ao dia original da série.
 */
const idDaProxima = (anteriorId: string) => uuidDeChave('titulo-recorrente-proxima', anteriorId);
/**
 * A marca da próxima que o "Não repete" cancelou SOZINHO (FIN-R4-05): religar a recorrência reabre esta — a excluída pela
 * pessoa (origem de sempre) fica como está. O cancelamento continua na trilha da auditoria.
 */
const ORIGEM_DESLIGADA = 'recorrencia_desligada';
/**
 * O lançamento `l` que NÃO faz par de estorno (FIN-R5-05, parcial da rodada 7): nem é o inverso de outro, nem foi desfeito. Nas
 * leituras do que AINDA vai acontecer (a baixa com data futura que a versão anterior gravou), a baixa futura desfeita e o inverso
 * dela nunca tiveram efeito — sem isto, o "a pagar" contava o título reaberto E a baixa futura (dois R$ 100 até o dia dela).
 */
export const FORA_DE_PAR_DE_ESTORNO = sql`(l.estorno_de is null and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.estorno_de = l.id))`;
/**
 * O inverso (`l`) de uma baixa com data depois de `hoje` (FIN-R5-05, parcial da rodada 7): a baixa ainda não aconteceu, então o
 * inverso também não — fica fora do saldo de hoje. Vale para o inverso que a versão anterior gravou com a data de HOJE; o de agora
 * já nasce no dia da baixa (`estornar`). Passado o dia da baixa, os dois entram juntos e se anulam.
 */
const inversoDeBaixaFutura = (hoje: string) =>
  sql`(l.estorno_de is not null and exists (select 1 from lancamento_caixa o where o.tenant_id = l.tenant_id and o.id = l.estorno_de and o.data > ${hoje}::date))`;
/** Quantas próximas livres o reagendamento move de uma vez; além disso, recusa explícita (FIN-R3-07, parcial da rodada 5). */
const SERIE_MAX = 1000;
/** O id das próximas criadas antes da correção (pela data da anterior) — a série antiga continua sendo achada. */
const idDaProximaAntiga = (t: { id: string; vencimento: string | null; recorrencia: string }) => {
  const d = proximaData(t.vencimento, t.recorrencia);
  return d ? uuidDeChave('titulo-recorrente', t.id, d) : null;
};

/**
 * A taxa extra da forma de pagamento, em reais com 2 casas (`null` = não informada). FIN-R2-29 da auditoria de 29/11/2026:
 * a tela mandava o TEXTO digitado e aqui virava `String(Number(texto) || 0)` — "2,50" e "3,75" gravavam 0, "1.200"
 * gravava 1,2. Agora a tela lê com `lerValorDigitado` e manda o NÚMERO; aqui só passa número, ou o texto de número com
 * ponto decimal e até 2 casas (o "2.50" que volta do banco numa edição). Vírgula, ponto de milhar, letra ou negativo são
 * recusados com o motivo — nunca viram zero calado.
 */
export function taxaExtraDoCadastro(v: unknown): string | null {
  if (v === '' || v == null) return null;
  const texto = typeof v === 'string' ? v.trim() : null;
  if (texto === '') return null;
  const n = typeof v === 'number' ? v : texto !== null && /^\d+(\.\d{1,2})?$/.test(texto) ? Number(texto) : NaN;
  if (!Number.isFinite(n) || n < 0)
    throw new BadRequestException('Taxa extra inválida: informe o valor em reais, como 2,50.');
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * A versão da forma de pagamento (FIN-R3-11): o `updated_at` (carimbado pelo gatilho da mig 272 a cada mudança) em
 * microssegundos, como texto — a data em JS perde os microssegundos e a comparação falharia.
 */
const VERSAO_DA_FORMA = sql<string>`((extract(epoch from forma_pagamento.updated_at) * 1000000)::bigint)::text`;
/** Os campos que a tela edita na forma — todos presentes sem versão = o formulário inteiro da tela antiga (FIN-R3-11). */
const CAMPOS_DA_FORMA = ['nome', 'tipo', 'cardapio', 'tiposPedido', 'taxaExtra', 'obs', 'bandeiras'];
/** O valor gravado `a` é o mesmo que o pedido `b` (já normalizado por `valsForma`)? Taxa em centavos, listas sem ordem. */
function mesmoValorDaForma(campo: string, a: unknown, b: unknown): boolean {
  if (campo === 'taxaExtra') return (a == null ? null : Math.round(Number(a) * 100)) === (b == null ? null : Math.round(Number(b) * 100));
  if (Array.isArray(a) || Array.isArray(b)) {
    const ordenar = (v: unknown) => JSON.stringify([...(Array.isArray(v) ? v : [])].map(String).sort());
    return ordenar(a) === ordenar(b);
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return !!a === !!b;
  return String(a ?? '') === String(b ?? '');
}

@Injectable()
export class FinanceiroService {
  private readonly logger = new Logger('Financeiro');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly producao: ProducaoPedidoService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // Nome do operador e do terminal (para os cupons de caixa). Best-effort.
  private async dadosOperadorTerminal(atorId: string, terminalId?: string | null) {
    const [op] = await this.db
      .select({ nome: colaborador.nome })
      .from(colaborador)
      .where(eq(colaborador.id, atorId));
    let terminal: string | undefined;
    if (terminalId) {
      const [t] = await this.db
        .select({ nome: equipamento.nome })
        .from(equipamento)
        .where(eq(equipamento.id, terminalId));
      terminal = t?.nome;
    }
    return { operador: op?.nome, terminal };
  }

  /**
   * As contas em PÁGINAS (FIN-R3-13 da auditoria de 29/11/2026): o `limit 300` fixo escondia a 301ª conta em aberto — a tela
   * não tinha como chegar nela. A ordem é estável (abertas primeiro, vencimento, criação e o id para desempatar) e cada linha
   * traz a `posicao`; a página seguinte começa depois da posição da última (`apos`), sem pular nem repetir quando uma conta
   * muda no meio. Sem `limite`, as mesmas 300 de antes (quem chama sem paginar).
   */
  async listar(
    tenantId: string,
    tipo?: string,
    status?: string,
    atual: string | null = null,
    pagina: { limite?: number; apos?: string | null } = {},
  ) {
    const limite = pagina.limite ?? 300;
    if (!Number.isInteger(limite) || limite < 1 || limite > 500) throw new BadRequestException('Página inválida: peça de 1 a 500 contas.');
    let depois = sql``;
    if (pagina.apos) {
      const m = /^([01])\|(\d{4}-\d{2}-\d{2}|infinity)\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/i.exec(pagina.apos);
      if (!m || !UUID_RE.test(m[4])) throw new BadRequestException('Posição da lista inválida: recarregue a tela.');
      const [, grupo, venc, criado, id] = m;
      depois = sql`and (
        (${ORDEM_GRUPO}, ${ORDEM_VENCIMENTO}) > (${Number(grupo)}::int, ${venc}::date)
        or ((${ORDEM_GRUPO}, ${ORDEM_VENCIMENTO}) = (${Number(grupo)}::int, ${venc}::date)
            and (t.created_at < ${criado}::timestamptz or (t.created_at = ${criado}::timestamptz and t.id > ${id}::uuid))))`;
    }
    const res: any = await this.db.execute(sql`
      select t.id, t.tipo, t.descricao, t.categoria, t.valor, t.vencimento,
             case when ${STATUS_EFETIVO} = 'aberto' then ${SALDO_DO_TITULO} end as saldo,
             t.recorrencia, ${STATUS_EFETIVO} as status, t.origem, t.foto_ref as "fotoRef",
             t.fornecedor_id as "fornecedorId",
             t.created_at as "createdAt", f.nome as "fornecedorNome",
             concat_ws('|', ${ORDEM_GRUPO}, coalesce(t.vencimento::text, 'infinity'),
                       to_char(t.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), t.id::text) as posicao
      from titulo_financeiro t
      left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
      where t.tenant_id = ${tenantId} ${sqlUnidade('t.unidade_id', atual)}
      ${tipo ? sql`and t.tipo = ${tipo}` : sql``}
      ${status ? sql`and ${STATUS_EFETIVO} = ${status}` : sql``}
      ${depois}
      order by ${ORDEM_GRUPO}, ${ORDEM_VENCIMENTO}, t.created_at desc, t.id
      limit ${limite}
    `);
    return res.rows ?? res;
  }

  async criar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: CreateTituloDto,
    atual: string | null = null,
    // M3a: quem lança por fora da tela diz de onde veio (o Mister lança o boleto por foto com `origem: 'mister'`).
    // Com `tx` (as contas conferidas, `common/contas-conferidas.ts`), a conta nasce na transação de quem conferiu quem recebe — as
    // duas linhas juntas, ou nenhuma — e a trilha é de quem chama, depois de confirmar.
    opcoes: OpcoesDaPorta & { origem?: string; origemId?: string | null; tx?: any } = {},
  ) {
    exigirContaConferida(dto.tipo, opcoes, 'lancar');
    const ex: DrizzleDB = opcoes.tx ?? this.db;
    await this.exigirFornecedorDaEmpresa(tenantId, dto.fornecedorId, ex);
    // A chave da intenção (FIN-R3-06 da auditoria de 29/11/2026): uma por formulário aberto. O "Cadastrar conta" de novo depois
    // de a resposta se perder criava uma SEGUNDA conta igual (a mesma obrigação duas vezes no resumo e na projeção). Com a
    // chave, a conta nasce com o id dela e o reenvio devolve a que já existe.
    const idDaChave = chaveDaIntencao(dto.chave) ? uuidDeChave('criar-titulo', tenantId, dto.chave) : null;
    const [row] = await ex
      .insert(tituloFinanceiro)
      .values({
        ...(idDaChave ? { id: idDaChave } : {}),
        tenantId,
        unidadeId: atual ?? dto.unidadeId,
        tipo: dto.tipo ?? 'pagar',
        descricao: dto.descricao,
        categoria: dto.categoria,
        fornecedorId: dto.fornecedorId,
        valor: String(dto.valor),
        vencimento: dto.vencimento,
        recorrencia: dto.recorrencia ?? 'nenhuma',
        origem: opcoes.origem ?? 'manual',
        ...(opcoes.origemId ? { origemId: opcoes.origemId } : {}),
        fotoRef: dto.fotoRef,
        criadoPorId: atorId,
      })
      .onConflictDoNothing({ target: tituloFinanceiro.id })
      .returning();
    if (!row) {
      const [ja] = idDaChave
        ? await ex.select().from(tituloFinanceiro).where(and(eq(tituloFinanceiro.id, idDaChave), eq(tituloFinanceiro.tenantId, tenantId)))
        : [];
      if (!ja) throw new ConflictException('Não foi possível cadastrar a conta. Tente de novo.');
      // O reenvio com OUTRO conteúdo (mudou o valor depois da falha) não vira "cadastrei": diz o que ficou gravado. TODOS os
      // campos que a tela manda e a loja efetiva (FIN-R3-06, parcial da rodada 4: trocar fornecedor, categoria e foto voltava
      // "repetido" com o fornecedor, a categoria e o comprovante de antes).
      const texto = (v: unknown) => (v == null || v === '' ? null : String(v));
      const campos: [string, boolean][] = [
        ['o tipo', ja.tipo === (dto.tipo ?? 'pagar')],
        ['a descrição', ja.descricao === dto.descricao],
        ['o valor', Math.round(Number(ja.valor) * 100) === Math.round(Number(dto.valor) * 100)],
        ['o vencimento', texto(ja.vencimento) === texto(dto.vencimento)],
        ['a recorrência', ja.recorrencia === (dto.recorrencia ?? 'nenhuma')],
        ['o fornecedor', texto(ja.fornecedorId) === texto(dto.fornecedorId)],
        ['a categoria', texto(ja.categoria) === texto(dto.categoria)],
        ['o comprovante', texto(ja.fotoRef) === texto(dto.fotoRef)],
        ['a loja', texto(ja.unidadeId) === texto(atual ?? dto.unidadeId)],
      ];
      const diferentes = campos.filter(([, igual]) => !igual).map(([nome]) => nome);
      if (diferentes.length)
        throw new ConflictException({
          message: `Esta conta já foi cadastrada: ${ja.descricao}, ${formatarReais(Math.round(Number(ja.valor) * 100))}${ja.vencimento ? `, vence ${ja.vencimento}` : ''}${ja.categoria ? `, ${ja.categoria}` : ''} — com ${diferentes.join(', ')} diferente${diferentes.length > 1 ? 's' : ''} do que você mandou agora. Confira na lista e edite por lá.`,
          code: 'CONTA_JA_CADASTRADA',
          details: { conta: { id: ja.id, descricao: ja.descricao, valor: Number(ja.valor), vencimento: ja.vencimento, categoria: ja.categoria }, diferentes },
        });
      return { ...ja, repetido: true };
    }
    if (opcoes.tx) return row;
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'financeiro',
      acao: 'criou_titulo',
      entidadeTipo: 'titulo_financeiro',
      entidadeId: row.id,
      detalhe: { descricao: row.descricao, valor: Number(row.valor), tipo: row.tipo },
    });
    return row;
  }

  // Edição — só contas EM ABERTO (paga tem lançamento; estorne antes de editar).
  /**
   * Rodada 7, MIS-I-03 (ERR-661): o fornecedor da conta é da MESMA empresa (e não apagado). O DTO só conferia o formato do id, e o
   * banco liga só pelo id: a conta com o id do fornecedor de outra empresa mostrava o nome dele na lista e no Mister.
   */
  private async exigirFornecedorDaEmpresa(tenantId: string, fornecedorId: string | null | undefined, ex: Pick<DrizzleDB, 'execute'> = this.db): Promise<void> {
    if (!fornecedorId) return;
    const r: any = await ex.execute(sql`select 1 from fornecedor where id = ${fornecedorId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`);
    if (!(r?.rows ?? r ?? []).length) throw new BadRequestException('Fornecedor não encontrado.');
  }

  async atualizar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    dto: CreateTituloDto,
    atual: string | null = null,
  ) {
    await this.exigirFornecedorDaEmpresa(tenantId, dto.fornecedorId);
    // Com a linha do título TRAVADA e o que já foi pago lido na mesma transação (FIN-R2-04 da auditoria de 29/11/2026):
    // com baixa parcial, reduzir o valor abaixo do pago deixava saldo NEGATIVO (R$ −10 a pagar) e trocar "a pagar" por "a
    // receber" virava a saída de R$ 40 numa "entrada" a mais (R$ 140 a receber) — e o estorno não achava mais a baixa.
    const { row, quitada, prox, proximaQueSaiu, proximaQueFicou, canceladas, movidas, proximaReaberta, desligou } = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .select()
        .from(tituloFinanceiro)
        .where(and(eq(tituloFinanceiro.id, id), eq(tituloFinanceiro.tenantId, tenantId), condUnidade(tituloFinanceiro.unidadeId, atual)))
        .for('update');
      if (!t) throw new NotFoundException('Título não encontrado');
      // Só a conta AINDA aberta (F-01 da revisão de 24/11/2026): a trava acima espera a baixa que está gravando, e a conta
      // que ela quitou não se edita mais (estorne antes).
      if (t.status !== 'aberto')
        throw new BadRequestException('Só é possível editar contas em aberto.');
      const novoTipo = dto.tipo ?? t.tipo;
      const novoValorCent = Math.round(Number(dto.valor) * 100);
      // Contas conferidas (`common/contas-conferidas.ts`): o que foi conferido — o tipo, o valor, o fornecedor e a foto — não muda por
      // aqui. O vencimento, a descrição, a categoria e a repetição seguem como sempre.
      if (
        novoTipo !== t.tipo || novoValorCent !== Math.round(Number(t.valor) * 100) ||
        (dto.fornecedorId ?? null) !== (t.fornecedorId ?? null) || (dto.fotoRef ?? null) !== (t.fotoRef ?? null)
      )
        exigirContaConferida(t.tipo === 'pagar' ? 'pagar' : novoTipo, undefined, 'mudar');
      const pagoCent = await this.centavosBaixados(tx, tenantId, t.id, t.tipo);
      if (pagoCent !== 0 && novoTipo !== t.tipo)
        throw new BadRequestException(
          `Esta conta já tem ${formatarReais(pagoCent)} ${t.tipo === 'pagar' ? 'pago' : 'recebido'}. Estorne as baixas antes de trocar entre "a pagar" e "a receber".`,
        );
      if (novoValorCent < pagoCent)
        throw new BadRequestException(
          `O valor não pode ficar abaixo do que já foi ${t.tipo === 'pagar' ? 'pago' : 'recebido'} (${formatarReais(pagoCent)}). Estorne a baixa antes de reduzir.`,
        );
      // Valor igual ao que já foi pago: a conta está quitada — fecha como a baixa que quita, e a recorrente gera a próxima.
      const quitada = pagoCent > 0 && novoValorCent === pagoCent;
      // Mudou o vencimento (FIN-R3-07): a próxima que já existe (de um pagamento estornado) e ainda está na data que a série
      // daria é reagendada junto — lida ANTES de gravar, com a data e o dia da série de antes.
      const mudouData = (dto.vencimento ?? null) !== (t.vencimento ?? null);
      // Passou para "Não repete" (achado 2 da FIN3-B, 29/11/2026): a próxima da série que já existe (de um pagamento
      // estornado) e está livre — em aberto, sem baixa, na data da série — sai JUNTO, nesta mesma transação. Antes ela ficava
      // como uma obrigação a mais, de uma série que a pessoa acabou de desligar. A que já tem baixa (ou foi paga, ou datada à
      // mão) fica, e a resposta diz qual e por quê.
      const desligou = RECORRENTES.has(t.recorrencia) && (dto.recorrencia ?? 'nenhuma') === 'nenhuma';
      // Religou (FIN-R4-05): a próxima que o "Não repete" tinha cancelado sozinho volta (depois de gravar, com a data nova).
      const religou = !RECORRENTES.has(t.recorrencia) && RECORRENTES.has(dto.recorrencia ?? 'nenhuma');
      // Trocou só a frequência (semanal → mensal — FIN-R3-07, parcial da rodada 5): as próximas livres seguem a nova (data e
      // frequência). Antes a filha semanal ficava em 07/12 e a projeção contava a série semanal inteira.
      const mudouFrequencia = RECORRENTES.has(t.recorrencia) && RECORRENTES.has(dto.recorrencia ?? 'nenhuma') && dto.recorrencia !== t.recorrencia;
      // A cadeia de próximas LIVRES lida no estado de ANTES (FIN-R3-07, parcial da rodada 4): mover a conta leva a próxima E as
      // próximas dela que ainda estão livres; a primeira que não está (paga, com baixa, datada à mão) fica e vira aviso.
      const serie = mudouData || desligou || mudouFrequencia ? await this.serieLivre(tx, t) : { livres: [], ficou: null };
      const [row] = await tx
        .update(tituloFinanceiro)
        .set({
          tipo: novoTipo,
          descricao: dto.descricao,
          categoria: dto.categoria ?? null,
          fornecedorId: dto.fornecedorId ?? null,
          valor: String(dto.valor),
          vencimento: dto.vencimento ?? null,
          recorrencia: dto.recorrencia ?? 'nenhuma',
          fotoRef: dto.fotoRef ?? null,
          ...(quitada ? { status: 'pago' } : {}),
          // A data posta por uma pessoa vira a âncora da série: o dia original passa a ser o desta data.
          ...(mudouData && t.origem === 'recorrencia' ? { origem: 'manual' } : {}),
        })
        .where(and(eq(tituloFinanceiro.id, id), eq(tituloFinanceiro.tenantId, tenantId), eq(tituloFinanceiro.status, 'aberto')))
        .returning();
      if (!row) throw new BadRequestException('Só é possível editar contas em aberto.');
      let proximaQueSaiu: { id: string; vencimento: string | null } | null = null;
      const canceladas: string[] = [];
      let movidas = 0;
      const proximaQueFicou: { id: string; vencimento: string | null; motivo: string } | null = serie.ficou;
      if (desligou) {
        // A cadeia livre sai inteira, marcada como cancelada pelo "Não repete" (religar a reabre — FIN-R4-05).
        for (const s of serie.livres) {
          const [saiu] = await tx
            .update(tituloFinanceiro)
            .set({ status: 'cancelado', origem: ORIGEM_DESLIGADA })
            .where(and(eq(tituloFinanceiro.id, s.id), eq(tituloFinanceiro.tenantId, tenantId), eq(tituloFinanceiro.status, 'aberto')))
            .returning({ id: tituloFinanceiro.id, vencimento: tituloFinanceiro.vencimento });
          if (saiu) {
            proximaQueSaiu ??= saiu;
            canceladas.push(saiu.id);
          }
        }
      } else if ((mudouData || mudouFrequencia) && RECORRENTES.has(row.recorrencia) && row.vencimento) {
        // Cada próxima livre vai para a data que a série dá a partir da anterior já movida, no dia da conta datada agora, e
        // com a frequência de agora.
        const dia = row.recorrencia === 'mensal' ? Number(String(row.vencimento).slice(8, 10)) : undefined;
        let anterior: string = row.vencimento;
        let pai = row.id;
        for (const s of serie.livres) {
          const novaData = proximaData(anterior, row.recorrencia, dia);
          if (!novaData) break;
          await tx
            .update(tituloFinanceiro)
            .set({ vencimento: novaData, recorrencia: row.recorrencia, origem: 'recorrencia', origemId: pai })
            .where(and(eq(tituloFinanceiro.id, s.id), eq(tituloFinanceiro.tenantId, tenantId), eq(tituloFinanceiro.status, 'aberto')));
          movidas++;
          anterior = novaData;
          pai = s.id;
        }
      }
      const proximaReaberta = religou ? await this.reabrirProximaDesligada(tx, row) : null;
      const prox = quitada ? await this.criarProximaRecorrente(tx, row, atorId) : null;
      return { row, quitada, prox, proximaQueSaiu, proximaQueFicou, canceladas, movidas, proximaReaberta, desligou };
    });
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'financeiro',
      acao: 'editou_titulo',
      entidadeTipo: 'titulo_financeiro',
      entidadeId: id,
      detalhe: {
        descricao: row.descricao,
        valor: Number(row.valor),
        ...(quitada ? { quitadaPelaEdicao: true, recorrenteProx: prox } : {}),
        ...(proximaQueSaiu ? { recorrenciaDesligada: true, proximasCanceladas: canceladas } : {}),
        ...(movidas ? { proximasReagendadas: movidas } : {}),
        ...(proximaReaberta ? { recorrenciaReligada: true, proximaReaberta: proximaReaberta.id } : {}),
        ...(proximaQueFicou ? { proximaMantida: proximaQueFicou.id, motivo: proximaQueFicou.motivo } : {}),
      },
    });
    for (const c of canceladas)
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'cancelou_titulo',
        entidadeTipo: 'titulo_financeiro',
        entidadeId: c,
        detalhe: { motivo: 'recorrencia_desligada', contaAnterior: id },
      });
    if (proximaReaberta)
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'reabriu_titulo',
        entidadeTipo: 'titulo_financeiro',
        entidadeId: proximaReaberta.id,
        detalhe: { motivo: 'recorrencia_religada', contaAnterior: id, vencimento: proximaReaberta.vencimento },
      });
    const AVISO: Record<string, string> = {
      com_baixa: 'já tem baixa',
      paga: 'já foi paga',
      outra_data: 'foi datada à mão',
    };
    const sobre = (p: { vencimento: string | null }) => `A próxima conta desta série${p.vencimento ? ` (vence ${p.vencimento})` : ''}`;
    return {
      ...row,
      ...(proximaQueSaiu ? { proximaCancelada: proximaQueSaiu, proximasCanceladas: canceladas.length } : {}),
      ...(proximaReaberta ? { proximaReaberta } : {}),
      ...(proximaQueFicou
        ? {
            proximaMantida: {
              ...proximaQueFicou,
              aviso: desligou
                ? `${sobre(proximaQueFicou)} ${AVISO[proximaQueFicou.motivo] ?? 'não pôde sair'} e continua na lista — estorne ou exclua por lá se não for mais pagar.`
                : `${sobre(proximaQueFicou)} ${AVISO[proximaQueFicou.motivo] ?? 'não pôde mudar'} e ficou na data dela — mude por lá se precisar.`,
            },
          }
        : {}),
    };
  }

  /**
   * As próximas que já existem de cada conta (`pais`), achadas pelo elo e não pela data (FIN-R3-07): o id novo (só do pai), o
   * `origem_id` (as reagendadas e as criadas depois da correção) e o id antigo pela data (as criadas antes). Em lotes.
   */
  private async proximasExistentes(
    tx: any,
    tenantId: string,
    pais: { id: string; vencimento: string | null; recorrencia: string }[],
  ): Promise<Map<string, { id: string; status: string; vencimento: string | null; recorrencia: string; origem: string }[]>> {
    const mapa = new Map<string, { id: string; status: string; vencimento: string | null; recorrencia: string; origem: string }[]>();
    for (let i = 0; i < pais.length; i += 500) {
      const lote = pais.slice(i, i + 500);
      const doPai = new Map<string, string>();
      for (const p of lote) {
        doPai.set(idDaProxima(p.id), p.id);
        const antiga = idDaProximaAntiga(p);
        if (antiga) doPai.set(antiga, p.id);
      }
      const r: any = await tx.execute(sql`
        select x.id::text as id, x.status, x.vencimento::text as vencimento, x.recorrencia, x.origem, x.origem_id::text as "origemId"
          from titulo_financeiro x
         where x.tenant_id = ${tenantId}
           and (x.id in (${sql.join([...doPai.keys()].map((v) => sql`${v}::uuid`), sql`, `)})
                or (x.origem in ('recorrencia', 'manual', ${ORIGEM_DESLIGADA}) and x.origem_id in (${sql.join(lote.map((p) => sql`${p.id}::uuid`), sql`, `)})))`);
      const vistos = new Set<string>();
      for (const x of r.rows ?? r) {
        if (vistos.has(x.id)) continue;
        vistos.add(x.id);
        const pai = doPai.get(x.id) ?? x.origemId;
        if (!pai) continue;
        mapa.set(pai, [...(mapa.get(pai) ?? []), { id: x.id, status: x.status, vencimento: x.vencimento, recorrencia: x.recorrencia, origem: x.origem }]);
      }
    }
    return mapa;
  }

  /**
   * O DIA ORIGINAL de cada série mensal (decisão do dono de 29/11/2026): subindo pelo elo até a conta cujo dia não pode ter
   * sido cortado pelo fim do mês — a que não cai no último dia do mês, ou a que uma pessoa datou (a primeira da série ou a
   * reagendada). 31/01 → 28/02: o dia da série é 31, e a seguinte é 31/03, não 28/03. A conta sem elo (as próximas antigas)
   * fica com o próprio dia, como antes.
   */
  private async diasDaSerie(tx: any, tenantId: string, ids: string[]): Promise<Map<string, number>> {
    const dias = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 500) {
      const lote = ids.slice(i, i + 500);
      const r: any = await tx.execute(sql`
        with recursive sobe as (
          select t.id as alvo, t.vencimento, t.origem, t.origem_id, 0 as n
            from titulo_financeiro t
           where t.tenant_id = ${tenantId} and t.id in (${sql.join(lote.map((v) => sql`${v}::uuid`), sql`, `)})
          union all
          select s.alvo, p.vencimento, p.origem, p.origem_id, s.n + 1
            from sobe s
            join titulo_financeiro p on p.id = s.origem_id and p.tenant_id = ${tenantId}
           where s.origem = 'recorrencia' and s.n < 600
             and s.vencimento = (date_trunc('month', s.vencimento) + interval '1 month - 1 day')::date
        )
        select distinct on (alvo) alvo::text as id, extract(day from vencimento)::int as dia
          from sobe where vencimento is not null
         order by alvo, n desc`);
      for (const x of r.rows ?? r) dias.set(x.id, Number(x.dia));
    }
    return dias;
  }

  /**
   * A próxima da série que já existe a partir de `t` e se ela está LIVRE — em aberto, sem baixa e ainda na data que a série
   * daria (travada `for update` antes de somar as baixas, V111). Livre, o reagendamento de `t` a leva junto (FIN-R3-07) e o
   * "Não repete" a cancela junto (achado 2 da FIN3-B). Senão, o motivo de ficar: `com_baixa`, `paga` ou `outra_data` (alguém
   * a datou à mão). Sem próxima (ou só cancelada), `null`.
   */
  private async avaliarProxima(
    tx: any,
    t: any,
  ): Promise<{ id: string; vencimento: string | null; livre: boolean; motivo: 'com_baixa' | 'paga' | 'outra_data' | null } | null> {
    if (!RECORRENTES.has(t.recorrencia) || !t.vencimento) return null;
    const todas = ((await this.proximasExistentes(tx, t.tenantId, [t])).get(t.id) ?? []).filter((x) => x.status !== 'cancelado');
    if (!todas.length) return null;
    const dia = t.recorrencia === 'mensal' ? (await this.diasDaSerie(tx, t.tenantId, [t.id])).get(t.id) : undefined;
    const naData = new Set([proximaData(t.vencimento, t.recorrencia, dia), proximaData(t.vencimento, t.recorrencia)]);
    let ficou: { id: string; vencimento: string | null; livre: boolean; motivo: 'com_baixa' | 'paga' | 'outra_data' } | null = null;
    for (const c of todas) {
      const [s] = await tx
        .select()
        .from(tituloFinanceiro)
        .where(and(eq(tituloFinanceiro.id, c.id), eq(tituloFinanceiro.tenantId, t.tenantId)))
        .for('update');
      if (!s || s.status === 'cancelado') continue;
      const vencimento = s.vencimento ?? null;
      if (s.status !== 'aberto') ficou ??= { id: s.id, vencimento, livre: false, motivo: 'paga' };
      else if ((await this.centavosBaixados(tx, t.tenantId, s.id, s.tipo)) !== 0) ficou ??= { id: s.id, vencimento, livre: false, motivo: 'com_baixa' };
      else if (!naData.has(vencimento)) ficou ??= { id: s.id, vencimento, livre: false, motivo: 'outra_data' };
      else return { id: s.id, vencimento, livre: true, motivo: null };
    }
    return ficou;
  }

  /**
   * A cadeia de próximas LIVRES a partir de `t` (estado de antes de qualquer gravação), uma depois da outra: a próxima de `t`,
   * a próxima dela… até a primeira que não está livre (`ficou`, com o motivo) ou que não existe. FIN-R3-07 (parcial da rodada
   * 4): reagendar a 1ª de três ocorrências movia a 2ª e deixava a 3ª na data velha, ANTES da conta que a gerou.
   */
  private async serieLivre(
    tx: any,
    t: any,
  ): Promise<{ livres: any[]; ficou: { id: string; vencimento: string | null; motivo: 'com_baixa' | 'paga' | 'outra_data' } | null }> {
    // A série INTEIRA (FIN-R3-07, parcial da rodada 5): o teto de 100 voltas movia 100 de 101 e deixava a última antes da
    // penúltima, sem aviso. Agora anda até o fim, com detecção de ciclo; passar de SERIE_MAX é recusa explícita (a edição
    // inteira volta atrás — nada fica pela metade).
    const livres: any[] = [];
    const vistos = new Set<string>([t.id]);
    let atual = t;
    for (;;) {
      const p = await this.avaliarProxima(tx, atual);
      if (!p) return { livres, ficou: null };
      if (!p.livre) return { livres, ficou: p.motivo ? { id: p.id, vencimento: p.vencimento, motivo: p.motivo } : null };
      if (vistos.has(p.id)) throw new ConflictException({ message: 'A série desta conta volta para uma conta anterior: nada foi mudado. Fale com o suporte.', code: 'SERIE_EM_CICLO' });
      if (livres.length >= SERIE_MAX)
        throw new ConflictException({
          message: `Esta série tem mais de ${SERIE_MAX} contas em aberto à frente: nada foi mudado. Exclua as que não valem mais e tente de novo.`,
          code: 'SERIE_LONGA_DEMAIS',
        });
      vistos.add(p.id);
      const [s] = await tx.select().from(tituloFinanceiro).where(and(eq(tituloFinanceiro.id, p.id), eq(tituloFinanceiro.tenantId, t.tenantId)));
      if (!s) return { livres, ficou: null };
      livres.push(s);
      atual = s;
    }
  }

  /**
   * As próximas canceladas SOZINHAS pelo "Não repete" da versão anterior à marca (FIN-R4-05, parcial da rodada 5): ela não
   * marcava a origem, mas gravava na auditoria `cancelou_titulo` com o motivo `recorrencia_desligada` e o id da filha. A
   * exclusão feita pela pessoa grava sem esse motivo — fica como está.
   */
  private async canceladasPeloNaoRepete(tx: any, tenantId: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    // Decide pela ÚLTIMA ação sobre a filha (FIN-R4-05, parcial da rodada 6): desligar, religar (ela reabre) e depois a pessoa
    // EXCLUIR à mão — a trilha ainda tinha o cancelamento automático antigo, e pagar a mãe ressuscitava a filha excluída. Só
    // volta a que foi cancelada pelo "Não repete" e não foi tocada depois (nem reaberta, nem excluída pela pessoa).
    const r: any = await tx.execute(sql`
      select x.id from (
        select distinct on (a.entidade_id) a.entidade_id::text as id, a.acao, a.detalhe ->> 'motivo' as motivo
          from audit_log a
         where a.tenant_id = ${tenantId} and a.acao in ('cancelou_titulo', 'reabriu_titulo')
           and a.entidade_id in (${sql.join(ids.map((v) => sql`${v}::uuid`), sql`, `)})
         order by a.entidade_id, a.seq desc nulls last, a.created_at desc, a.id desc
      ) x
       where x.acao = 'cancelou_titulo' and x.motivo = 'recorrencia_desligada'`);
    return new Set((r.rows ?? r).map((x: any) => x.id));
  }

  /**
   * Religar a recorrência (FIN-R4-05 da auditoria de 29/11/2026): a próxima que o "Não repete" cancelou SOZINHO (marca
   * `recorrencia_desligada`) volta a ficar em aberto, na data que a série dá a partir de `t` — o mesmo id, sem duplicar.
   * Antes, a série ficava sem nenhuma parcela aberta e o pagamento seguinte ainda anunciava a próxima. A excluída pela pessoa
   * fica como está. Só quando não há nenhuma próxima viva.
   */
  private async reabrirProximaDesligada(tx: any, t: any): Promise<{ id: string; vencimento: string } | null> {
    if (!RECORRENTES.has(t.recorrencia) || !t.vencimento) return null;
    const ja = (await this.proximasExistentes(tx, t.tenantId, [t])).get(t.id) ?? [];
    if (ja.some((x) => x.status !== 'cancelado')) return null;
    // Pela marca (desde o #1511) ou pela trilha da auditoria (a versão de antes da marca).
    const semMarca = ja.filter((x) => x.status === 'cancelado' && x.origem !== ORIGEM_DESLIGADA).map((x) => x.id);
    const pelaTrilha = await this.canceladasPeloNaoRepete(tx, t.tenantId, semMarca);
    const desligada = ja.find((x) => x.status === 'cancelado' && (x.origem === ORIGEM_DESLIGADA || pelaTrilha.has(x.id)));
    if (!desligada) return null;
    const dia = t.recorrencia === 'mensal' ? (await this.diasDaSerie(tx, t.tenantId, [t.id])).get(t.id) : undefined;
    const data = proximaData(t.vencimento, t.recorrencia, dia);
    if (!data) return null;
    const [r] = await tx
      .update(tituloFinanceiro)
      .set({ status: 'aberto', vencimento: data, recorrencia: t.recorrencia, origem: 'recorrencia', origemId: t.id })
      .where(
        and(eq(tituloFinanceiro.id, desligada.id), eq(tituloFinanceiro.tenantId, t.tenantId), eq(tituloFinanceiro.status, 'cancelado')),
      )
      .returning({ id: tituloFinanceiro.id, vencimento: tituloFinanceiro.vencimento });
    return r ? { id: r.id, vencimento: String(r.vencimento) } : null;
  }

  /**
   * A próxima conta de uma recorrente quitada. Se ela já existe viva (pagar, estornar e pagar de novo — ERR-566; ou o
   * vencimento mudou no meio — FIN-R3-07), devolve a data dela e não cria outra. A cancelada pelo "Não repete" volta (FIN-R4-05);
   * a excluída pela pessoa não volta, e então NÃO há próxima a anunciar (null). Sem nenhuma, nasce com o id do título anterior e
   * o elo, no dia da série. Devolve o vencimento da próxima (null se não há obrigação futura).
   */
  private async criarProximaRecorrente(tx: any, t: any, atorId: string): Promise<string | null> {
    if (!RECORRENTES.has(t.recorrencia) || !t.vencimento) return null;
    const ja = (await this.proximasExistentes(tx, t.tenantId, [t])).get(t.id) ?? [];
    const vivas = ja.filter((x) => x.status !== 'cancelado');
    if (vivas.length) return (vivas.find((x) => x.status === 'aberto') ?? vivas[0]).vencimento;
    if (ja.length) return (await this.reabrirProximaDesligada(tx, t))?.vencimento ?? null;
    const dia = t.recorrencia === 'mensal' ? (await this.diasDaSerie(tx, t.tenantId, [t.id])).get(t.id) : undefined;
    const prox = proximaData(t.vencimento, t.recorrencia, dia);
    if (!prox) return null;
    await tx
      .insert(tituloFinanceiro)
      .values({
        id: idDaProxima(t.id),
        tenantId: t.tenantId,
        unidadeId: t.unidadeId,
        tipo: t.tipo,
        descricao: t.descricao,
        categoria: t.categoria,
        fornecedorId: t.fornecedorId,
        valor: t.valor,
        vencimento: prox,
        recorrencia: t.recorrencia,
        origem: 'recorrencia',
        origemId: t.id,
        criadoPorId: atorId,
      })
      .onConflictDoNothing({ target: tituloFinanceiro.id });
    return prox;
  }

  // "Excluir" = cancela a conta em aberto (mantém o registro para auditoria).
  async cancelar(tenantId: string, atorId: string, atorPerfil: string, id: string, atual: string | null = null, opcoes: OpcoesDaPorta = {}) {
    // Com a linha TRAVADA e as baixas conferidas na mesma transação (FIN-R2-21 da auditoria de 29/11/2026): a conta com
    // baixa parcial (R$ 40 de R$ 100) "excluída" sumia do resumo com os R$ 60 que faltavam, e a saída de R$ 40 ficava no
    // caixa sem estorno possível (conta cancelada não se estorna). Agora: estorne as baixas antes de excluir.
    const t = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .select()
        .from(tituloFinanceiro)
        .where(and(eq(tituloFinanceiro.id, id), eq(tituloFinanceiro.tenantId, tenantId), condUnidade(tituloFinanceiro.unidadeId, atual)))
        .for('update');
      if (!t) throw new NotFoundException('Título não encontrado');
      exigirContaConferida(t.tipo, opcoes, 'desfazer');
      await opcoes.aoTravar?.(tx, t.id);
      if (t.status !== 'aberto')
        throw new BadRequestException('Só é possível excluir contas em aberto.');
      const pagoCent = await this.centavosBaixados(tx, tenantId, t.id, t.tipo);
      if (pagoCent !== 0)
        throw new BadRequestException(
          `Esta conta já tem ${formatarReais(pagoCent)} ${t.tipo === 'pagar' ? 'pago' : 'recebido'}. Estorne as baixas antes de excluir — o lançamento fica no caixa até o estorno.`,
        );
      // Só a conta AINDA aberta (F-01): a trava acima espera a baixa que está gravando.
      const [cancelou] = await tx
        .update(tituloFinanceiro)
        .set({ status: 'cancelado' })
        .where(and(eq(tituloFinanceiro.id, id), eq(tituloFinanceiro.tenantId, tenantId), eq(tituloFinanceiro.status, 'aberto')))
        .returning({ id: tituloFinanceiro.id });
      if (!cancelou) throw new BadRequestException('Só é possível excluir contas em aberto.');
      await opcoes.antesDeConfirmar?.(tx, { tituloId: t.id, lancamentoId: null, centavos: 0, quitado: false });
      return t;
    });
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'financeiro',
      acao: 'cancelou_titulo',
      entidadeTipo: 'titulo_financeiro',
      entidadeId: id,
      detalhe: { descricao: t.descricao, valor: Number(t.valor) },
    });
    return { ok: true };
  }

  /**
   * A transação, e a auditoria só DEPOIS de confirmar (V136): a trilha tem conexão própria. Gravada com a transação aberta, a transação
   * esperava a trilha e a trilha podia esperar uma conexão livre ou uma trava que só a transação soltaria — e o que voltava atrás
   * ficava na trilha como feito.
   */
  private async auditandoDepois<T>(
    fazer: (tx: Parameters<Parameters<DrizzleDB['transaction']>[0]>[0], auditar: (e: AuditEntry) => void) => Promise<T>,
  ): Promise<T> {
    const trilha: AuditEntry[] = [];
    const feito = await this.db.transaction((tx) => fazer(tx, (e) => void trilha.push(e)));
    for (const e of trilha) await this.auditoria.registrar(e);
    return feito;
  }

  // Baixa: gera o lançamento de caixa. Baixa PARCIAL é permitida (docs/logica-negocio.md §2.1: saldo = valor − Σ baixas): a
  // conta só passa a "pago" quando a baixa quita o saldo — e só então a recorrente cria a próxima. FIN-R1-02 da auditoria de
  // 28/11/2026: antes, uma baixa de R$ 40 numa conta de R$ 100 fechava a conta e os R$ 60 sumiam das contas abertas.
  async pagar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    dto: PagarTituloDto,
    atual: string | null = null,
    opcoes: OpcoesDaPorta = {},
  ) {
    return this.auditandoDepois(async (tx, auditar) => {
      // Uma vez só (M3a parte 4: o "Já paguei" do Mister e a tela chamam este mesmo método): a linha do título é travada
      // ANTES de ler a situação e o saldo. Dois pedidos ao mesmo tempo: o segundo espera a trava e relê — a conta quitada
      // não está mais "aberto" (nada lança) e a baixa parcial seguinte enxerga o saldo que a primeira deixou.
      const [t] = await tx
        .select()
        .from(tituloFinanceiro)
        .where(and(eq(tituloFinanceiro.id, id), eq(tituloFinanceiro.tenantId, tenantId), condUnidade(tituloFinanceiro.unidadeId, atual)))
        .for('update');
      if (!t) throw new NotFoundException('Título não encontrado');
      exigirContaConferida(t.tipo, opcoes, 'baixar');
      await opcoes.aoTravar?.(tx, t.id);

      // A MESMA baixa repetida (FIN-R2-05 da auditoria de 29/11/2026): a tela manda a chave da intenção (uma por diálogo de
      // pagar) e o lançamento nasce com o id dela. A resposta que se perdeu e volta pelo "Pagar" de novo devolve o resultado
      // da primeira — antes, R$ 40 reenviados viravam duas saídas (caixa −R$ 80, saldo R$ 20). Duas parcelas de verdade do
      // mesmo valor têm chaves diferentes. Conferido ANTES da situação: a repetição da baixa que quitou não é "não aberto".
      const idBaixa = chaveDaIntencao(dto.chave) ? uuidDeChave('baixa-titulo', tenantId, t.id, String(dto.chave)) : null;
      if (idBaixa) {
        const [ja] = await tx
          .select({ id: lancamentoCaixa.id, valor: lancamentoCaixa.valor, forma: lancamentoCaixa.forma, data: lancamentoCaixa.data })
          .from(lancamentoCaixa)
          .where(and(eq(lancamentoCaixa.id, idBaixa), eq(lancamentoCaixa.tenantId, tenantId)));
        if (ja && dto.valor == null) {
          // A intenção da chave (FIN-R2-05, parcial da rodada 6): a baixa PARCIAL de R$ 40 reenviada com a mesma chave pedindo a
          // QUITAÇÃO (sem valor) voltava "repetido" com R$ 60 em aberto. Sem valor = "quitar o que faltava" — só é a mesma
          // intenção se a baixa gravada quitou o que faltava naquela hora (o saldo de antes dela, pelas baixas anteriores).
          const r: any = await tx.execute(sql`
            select coalesce(sum(case when tipo = ${t.tipo === 'pagar' ? 'saida' : 'entrada'} then valor else -valor end), 0)::text as v
              from lancamento_caixa
             where tenant_id = ${tenantId} and titulo_id = ${t.id} and id <> ${ja.id}
               and created_at < (select g.created_at from lancamento_caixa g where g.id = ${ja.id})`);
          const saldoAntesCent = Math.round(Number(t.valor) * 100) - Math.round(Number((r.rows ?? r)[0]?.v ?? 0) * 100);
          const gravadoCent = Math.round(Number(ja.valor) * 100);
          if (gravadoCent < saldoAntesCent)
            throw new ConflictException({
              message: `Esta chave registrou uma baixa PARCIAL de ${formatarReais(gravadoCent)}, não a quitação. Para quitar o que falta, abra o pagamento de novo.`,
              code: 'BAIXA_JA_REGISTRADA',
              details: { valor: gravadoCent / 100, forma: ja.forma ?? null, data: String(ja.data ?? '').slice(0, 10), parcial: true },
            });
        }
        if (ja) {
          // A chave vale para AQUELA baixa (FIN-R2-05, parcial da rodada 3): reenviada com outro valor ou outra forma (a pessoa
          // mudou o diálogo depois da falha), a resposta dizia "repetido" e a tela "baixa registrada" — com o valor e a forma
          // de antes. Agora diz o que ficou gravado e pede uma operação nova. A DATA informada também (parcial da rodada 5:
          // 27/11 reenviado voltava "repetido" com o lançamento em 28/11).
          const gravadoCent = Math.round(Number(ja.valor) * 100);
          const mesmoValor = dto.valor == null || Math.round(dto.valor * 100) === gravadoCent;
          const dataGravada = String(ja.data ?? '').slice(0, 10);
          const mesmaData = !dto.data || dto.data.slice(0, 10) === dataGravada;
          if (!mesmoValor || (dto.forma ?? null) !== (ja.forma ?? null) || !mesmaData)
            throw new ConflictException({
              message: `Esta baixa já foi registrada: ${formatarReais(gravadoCent)}${ja.forma ? ` em ${NOME_DA_FORMA[ja.forma] ?? ja.forma}` : ', sem forma informada'}, com data de ${dataGravada.split('-').reverse().join('/')}. Para lançar outra, abra o pagamento de novo.`,
              code: 'BAIXA_JA_REGISTRADA',
              details: { valor: gravadoCent / 100, forma: ja.forma ?? null, data: dataGravada },
            });
          const quitado = t.status === 'pago';
          const falta = Math.max(0, Math.round(Number(t.valor) * 100) - (await this.centavosBaixados(tx, tenantId, t.id, t.tipo)));
          // Só a próxima VIVA é anunciada (FIN-R4-05): a cancelada não é obrigação futura.
          const proxima = quitado ? ((await this.proximasExistentes(tx, tenantId, [t])).get(t.id) ?? []).find((x) => x.status !== 'cancelado') : undefined;
          return {
            ok: true,
            quitado,
            saldoRestante: quitado ? 0 : falta / 100,
            proximoVencimento: proxima?.vencimento ?? null,
            repetido: true,
          };
        }
      }
      if (t.status !== 'aberto') throw new BadRequestException('Título não está aberto');

      // A data da baixa vai no máximo até HOJE na loja da conta (FIN-R5-05 da auditoria de 30/11/2026): a baixa com data de
      // daqui a um mês quitava a conta na hora e punha o dinheiro no saldo de hoje — 30 dias antes de ele entrar.
      const hojeNaLoja = await this.dataNaLoja(tenantId, t.unidadeId ?? null, tx);
      if (dto.data && dto.data.slice(0, 10) > hojeNaLoja)
        throw new BadRequestException(
          `A data do pagamento não pode ser depois de hoje (${hojeNaLoja.split('-').reverse().join('/')}). Para um pagamento futuro, deixe a conta em aberto e dê a baixa quando ele acontecer.`,
        );

      // Em centavos (V113): o saldo é o valor menos as baixas que já existem (as estornadas se anulam com o inverso).
      const saldo = Math.round(Number(t.valor) * 100) - (await this.centavosBaixados(tx, tenantId, t.id, t.tipo));
      if (saldo <= 0) {
        // A conta já COBERTA pelas baixas líquidas e ainda "aberta" (versões antigas — FIN-R4-02, parcial da rodada 5) age como
        // quitada: fica quitada agora (o livro não muda) e a resposta diz isso; nada é lançado de novo.
        await tx
          .update(tituloFinanceiro)
          .set({ status: 'pago' })
          .where(and(eq(tituloFinanceiro.id, t.id), eq(tituloFinanceiro.tenantId, tenantId), eq(tituloFinanceiro.status, 'aberto')));
        const prox = await this.criarProximaRecorrente(tx, t, atorId);
        auditar({
          tenantId,
          atorId,
          atorPerfil,
          tipo: 'financeiro',
          acao: 'regularizou_titulo',
          entidadeTipo: 'titulo_financeiro',
          entidadeId: t.id,
          detalhe: { motivo: 'coberta_pelas_baixas', saldo: saldo / 100, recorrenteProx: prox },
        });
        return { ok: true, quitado: true, saldoRestante: 0, proximoVencimento: prox, jaCoberta: true };
      }
      const centavos = dto.valor != null ? Math.round(dto.valor * 100) : saldo;
      if (!(centavos > 0)) throw new BadRequestException('O valor da baixa precisa ser maior que zero.');
      // A baixa de valor igual ou maior que o saldo quita (a mais = juros ou multa pagos junto); a menor deixa a conta aberta.
      const quita = centavos >= saldo;
      const saldoRestante = quita ? 0 : (saldo - centavos) / 100;
      const valor = centavos / 100;
      // A prova (`antesDeConfirmar`) aponta para este lançamento: o id é conhecido antes de gravar.
      const lancamentoId = idBaixa ?? (opcoes.antesDeConfirmar ? randomUUID() : null);
      await tx.insert(lancamentoCaixa).values({
        ...(lancamentoId ? { id: lancamentoId } : {}),
        tenantId,
        unidadeId: t.unidadeId,
        tituloId: t.id,
        tipo: t.tipo === 'pagar' ? 'saida' : 'entrada',
        valor: String(valor),
        data: dto.data ? dto.data.slice(0, 10) : hojeNaLoja,
        categoria: t.categoria,
        forma: dto.forma,
        descricao: t.descricao,
        criadoPorId: atorId,
      });

      // Só a baixa que quita fecha a conta e gera a próxima recorrente (`criarProximaRecorrente`, id pelo título e vencimento).
      let prox: string | null = null;
      if (quita) {
        await tx
          .update(tituloFinanceiro)
          .set({ status: 'pago' })
          .where(and(eq(tituloFinanceiro.id, t.id), eq(tituloFinanceiro.tenantId, tenantId)));
        prox = await this.criarProximaRecorrente(tx, t, atorId);
      }
      await opcoes.antesDeConfirmar?.(tx, { tituloId: t.id, lancamentoId, centavos, quitado: quita });

      auditar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'pagou_titulo',
        entidadeTipo: 'titulo_financeiro',
        entidadeId: t.id,
        detalhe: { valor, forma: dto.forma ?? null, parcial: !quita, saldoRestante, recorrenteProx: prox },
      });
      return { ok: true, quitado: quita, saldoRestante, proximoVencimento: prox };
    });
  }

  // Quanto já foi baixado do título, em centavos: as baixas menos os estornos delas (o inverso tem o tipo contrário).
  private async centavosBaixados(tx: any, tenantId: string, tituloId: string, tipoTitulo: string): Promise<number> {
    const tipoBaixa = tipoTitulo === 'pagar' ? 'saida' : 'entrada';
    const r: any = await tx.execute(sql`
      select coalesce(sum(case when tipo = ${tipoBaixa} then valor else -valor end), 0)::text as v
        from lancamento_caixa
       where tenant_id = ${tenantId} and titulo_id = ${tituloId}`);
    return Math.round(Number((r.rows ?? r)[0]?.v ?? 0) * 100);
  }

  // Estorno = lançamento inverso da ÚLTIMA baixa ainda não estornada + a conta volta a aberta (nunca apaga). Com a baixa
  // parcial, a conta em aberto também pode ter baixa a estornar. O inverso leva a forma da baixa (FIN-R1-14, 28/11/2026:
  // antes saía sem forma, e o estorno de um Pix não aparecia como Pix).
  async estornar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    atual: string | null = null,
    /**
     * FIN-R2-06 (auditoria de 29/11/2026): `chave` = a intenção da tela (o inverso nasce com o id dela; a repetição devolve
     * o resultado da primeira) e `lancamentoId` = a baixa escolhida (já estornada → devolve o registrado). Sem os dois, o
     * estorno de sempre: a última baixa ainda não estornada. Antes, o reenvio do estorno de R$ 25 em dinheiro desfazia
     * também os R$ 30 em Pix da baixa anterior.
     */
    opcoes: OpcoesDaPorta & { chave?: string | null; lancamentoId?: string | null } = {},
  ) {
    if (opcoes.lancamentoId != null && !UUID_RE.test(String(opcoes.lancamentoId)))
      throw new BadRequestException('Pagamento inválido.');
    return this.auditandoDepois(async (tx, auditar) => {
      // Uma vez só: a linha do título é travada ANTES de achar a baixa. O segundo pedido ao mesmo tempo espera, e a baixa
      // que ele acharia já tem o inverso gravado — nada lança (antes, os dois estornavam o mesmo pagamento).
      const [t] = await tx
        .select()
        .from(tituloFinanceiro)
        .where(and(eq(tituloFinanceiro.id, id), eq(tituloFinanceiro.tenantId, tenantId), condUnidade(tituloFinanceiro.unidadeId, atual)))
        .for('update');
      if (!t) throw new NotFoundException('Título não encontrado');
      exigirContaConferida(t.tipo, opcoes, 'desfazer');
      await opcoes.aoTravar?.(tx, t.id);
      const idInverso = chaveDaIntencao(opcoes.chave) ? uuidDeChave('estorno-titulo', tenantId, t.id, String(opcoes.chave)) : null;
      if (idInverso) {
        const [ja] = await tx
          .select({ id: lancamentoCaixa.id, estornoDe: lancamentoCaixa.estornoDe })
          .from(lancamentoCaixa)
          .where(and(eq(lancamentoCaixa.id, idInverso), eq(lancamentoCaixa.tenantId, tenantId)));
        if (ja) {
          // A chave vale para AQUELE estorno (FIN-R2-06, parcial da rodada 5): reenviada com OUTRA baixa escolhida, respondia
          // "repetido" e só a primeira tinha sido desfeita. Agora diz qual lançamento foi desfeito.
          if (opcoes.lancamentoId && ja.estornoDe && ja.estornoDe !== opcoes.lancamentoId) {
            const [desfeito] = await tx
              .select({ id: lancamentoCaixa.id, valor: lancamentoCaixa.valor, forma: lancamentoCaixa.forma, data: lancamentoCaixa.data })
              .from(lancamentoCaixa)
              .where(and(eq(lancamentoCaixa.id, ja.estornoDe), eq(lancamentoCaixa.tenantId, tenantId)));
            const cent = Math.round(Number(desfeito?.valor ?? 0) * 100);
            throw new ConflictException({
              message: `Este estorno já desfez outro pagamento: ${formatarReais(cent)}${desfeito?.forma ? ` em ${NOME_DA_FORMA[desfeito.forma] ?? desfeito.forma}` : ''}${desfeito?.data ? ` de ${String(desfeito.data).slice(0, 10).split('-').reverse().join('/')}` : ''}. Para estornar este, faça um estorno novo.`,
              code: 'ESTORNO_JA_FEITO',
              details: { lancamentoDesfeito: ja.estornoDe },
            });
          }
          return { ok: true, repetido: true, lancamentoDesfeito: ja.estornoDe };
        }
      }
      if (t.status !== 'pago' && t.status !== 'aberto') throw new BadRequestException('Esta conta está cancelada: não há o que estornar.');
      const tipoBaixa = t.tipo === 'pagar' ? 'saida' : 'entrada';
      const r: any = await tx.execute(sql`
        select l.id, l.unidade_id as "unidadeId", l.valor::text as valor, l.categoria, l.forma, l.descricao, l.data::text as data,
               exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.estorno_de = l.id) as "jaEstornada"
          from lancamento_caixa l
         where l.tenant_id = ${tenantId} and l.titulo_id = ${t.id} and l.tipo = ${tipoBaixa} and l.estorno_de is null
           ${opcoes.lancamentoId
             ? sql`and l.id = ${opcoes.lancamentoId}::uuid`
             : sql`and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.estorno_de = l.id)`}
         order by l.created_at desc, l.id desc
         limit 1`);
      const lanc = (r.rows ?? r)[0];
      if (!lanc) throw new BadRequestException(opcoes.lancamentoId ? 'Este pagamento não é desta conta.' : 'Esta conta não tem pagamento para estornar.');
      // A baixa escolhida já tem o inverso: o estorno pedido já foi feito — devolve o resultado, sem lançar outro.
      if (lanc.jaEstornada) return { ok: true, repetido: true };

      // O dia de hoje na loja da baixa (FIN-R4-09/R5-05): o fuso de São Paulo punha o estorno de Manaus às 23h30 no dia seguinte.
      const hojeNaLoja = await this.dataNaLoja(tenantId, lanc.unidadeId ?? null, tx);
      // A baixa com data FUTURA (gravada pela versão anterior) ainda não teve efeito (FIN-R5-05, parcial da rodada 7): o inverso vale
      // no MESMO dia dela — o par nunca mexe no caixa. Antes, o inverso de hoje punha no caixa os R$ 100 que nunca saíram, e o "a
      // pagar" contava o título reaberto E a baixa futura. A baixa de hoje ou de antes (o dinheiro que já se moveu) volta hoje.
      const diaDoInverso = lanc.data && lanc.data > hojeNaLoja ? String(lanc.data) : hojeNaLoja;
      await tx.insert(lancamentoCaixa).values({
        ...(idInverso ? { id: idInverso } : {}),
        tenantId,
        unidadeId: lanc.unidadeId,
        tituloId: t.id,
        tipo: tipoBaixa === 'saida' ? 'entrada' : 'saida',
        valor: lanc.valor,
        data: diaDoInverso,
        categoria: lanc.categoria,
        forma: lanc.forma,
        descricao: `Estorno · ${lanc.descricao ?? ''}`,
        estornoDe: lanc.id,
        criadoPorId: atorId,
      });
      // Depois do inverso, o que SOBRA pago decide (FIN-R4-02 da auditoria de 29/11/2026): R$ 100 pagos com R$ 20 e depois
      // R$ 110 (com juros) — estornar os R$ 20 reabria a conta com saldo −R$ 10, e esse negativo zerava outra conta de R$ 10
      // no resumo e no fluxo. A obrigação continua coberta (R$ 110 ≥ R$ 100): a conta fica quitada. Descoberta, reabre.
      const pagoCent = await this.centavosBaixados(tx, tenantId, t.id, t.tipo);
      const valorCent = Math.round(Number(t.valor) * 100);
      const quitado = pagoCent >= valorCent;
      // A situação segue o que sobrou, nos dois sentidos: a conta "aberta" que versões antigas deixaram coberta (FIN-R4-02,
      // parcial da rodada 5) fica quitada se ainda estiver coberta depois do estorno.
      const novaSituacao = quitado ? 'pago' : 'aberto';
      if (t.status !== novaSituacao) {
        await tx
          .update(tituloFinanceiro)
          .set({ status: novaSituacao })
          .where(and(eq(tituloFinanceiro.id, t.id), eq(tituloFinanceiro.tenantId, tenantId)));
      }
      await opcoes.antesDeConfirmar?.(tx, { tituloId: t.id, lancamentoId: String(lanc.id), centavos: Math.round(Number(lanc.valor) * 100), quitado });

      auditar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'estornou_titulo',
        entidadeTipo: 'titulo_financeiro',
        entidadeId: id,
        detalhe: { valor: Number(lanc.valor), forma: lanc.forma ?? null, lancamento: lanc.id, ...(t.status !== novaSituacao ? { situacao: novaSituacao } : { continuaQuitada: quitado }) },
      });
      return { ok: true, quitado, saldoRestante: Math.max(0, valorCent - pagoCent) / 100, lancamentoDesfeito: lanc.id };
    });
  }

  // Resumo p/ o topo da tela (base do fluxo de caixa — H2).
  async resumo(tenantId: string, atual: string | null = null) {
    // O dia de hoje NA LOJA, lido antes da transação (V136: dentro dela, só o `tx`).
    const hoje = await this.dataNaLoja(tenantId, atual);
    // As contas e o saldo do caixa lidos no MESMO instantâneo (como a projeção, FIN-R2-24): eram duas leituras soltas, e a
    // conta paga entre elas aparecia ainda "a pagar" com a saída já tirada do saldo — o mesmo dinheiro contado duas vezes.
    const { r, c } = await this.db.transaction(
      async (tx: any) => ({
        // A baixa com data FUTURA que versões antigas gravaram (FIN-R5-05, parcial da rodada 6) ainda é obrigação: entra no
        // "a pagar/receber" até o dia dela, e fora do saldo de hoje. Desfeita, ela e o inverso nunca valeram (rodada 7): o título
        // reaberto já conta o saldo dele.
        r: await tx.execute(sql`
          select
            coalesce(sum(case when t.tipo='pagar' then ${SALDO_DEVIDO} else 0 end),0)
              + (select coalesce(sum(l.valor), 0) from lancamento_caixa l
                  where l.tenant_id=${tenantId} and l.titulo_id is not null and l.tipo='saida' and l.data > ${hoje}::date
                    and ${FORA_DE_PAR_DE_ESTORNO} ${sqlUnidade('l.unidade_id', atual)}) as "aPagar",
            coalesce(sum(case when t.tipo='receber' then ${SALDO_DEVIDO} else 0 end),0)
              + (select coalesce(sum(l.valor), 0) from lancamento_caixa l
                  where l.tenant_id=${tenantId} and l.titulo_id is not null and l.tipo='entrada' and l.data > ${hoje}::date
                    and ${FORA_DE_PAR_DE_ESTORNO} ${sqlUnidade('l.unidade_id', atual)}) as "aReceber"
          from titulo_financeiro t where t.tenant_id=${tenantId} and t.status='aberto' ${sqlUnidade('t.unidade_id', atual)}
        `),
        // O saldo de HOJE: só o que entrou e saiu até o dia da loja — sem o inverso de uma baixa que ainda não aconteceu.
        c: await tx.execute(sql`
          select coalesce(sum(case when l.tipo='entrada' then l.valor else -l.valor end),0) as "saldoCaixa"
          from lancamento_caixa l where l.tenant_id=${tenantId} and l.data <= ${hoje}::date and not ${inversoDeBaixaFutura(hoje)}
            ${sqlUnidade('l.unidade_id', atual)}
        `),
      }),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    const t = (r.rows ?? r)[0];
    const cx = (c.rows ?? c)[0];
    return {
      aPagar: Number(t.aPagar),
      aReceber: Number(t.aReceber),
      saldoCaixa: Number(cx.saldoCaixa),
    };
  }

  // Fluxo de caixa projetado: saldo atual + títulos abertos por vencimento,
  // com saldo acumulado dia a dia (vencidos entram no "hoje"). H2.
  async fluxoCaixa(tenantId: string, dias = 30, atual: string | null = null) {
    // O teto também aqui (achado 4 da FIN3-B), não só no DTO da rota: quem chama o serviço por dentro não passa da janela.
    if (!Number.isInteger(dias) || dias < 1 || dias > FLUXO_DIAS_MAX) throw new BadRequestException(FLUXO_DIAS_MSG);
    // O horizonte conta pelo dia da LOJA (FIN-R1-10, 28/11/2026): antes, `Date.now() + dias` virado em texto UTC punha um
    // dia a mais depois das 21h no Brasil. E no fuso GRAVADO da filial (parcial da rodada 5): às 23h30 de 31/12 em Manaus o
    // fuso de São Paulo já está em 01/01 — o limite andava um dia e os vencidos iam para 01/01. Sem loja escolhida, a operação.
    const hoje = await this.dataNaLoja(tenantId, atual);
    const limite = somarDias(hoje, dias);
    // O saldo do caixa e as contas lidos no MESMO instantâneo (FIN-R2-24 da auditoria de 29/11/2026): eram duas leituras
    // soltas, e a conta paga entre elas sumia das contas sem a saída ter entrado no saldo — R$ 100 de saldo "sobrando".
    const { saldoAtual, linhas, ocorrencias, futuros } = await this.db.transaction(
      async (tx: any) => {
        // O saldo de HOJE só com o que já aconteceu (FIN-R5-05, parcial da rodada 6): a baixa com data futura que a versão
        // anterior gravou punha +R$ 120 no saldo de hoje. Ela entra na projeção, no dia dela (`futuros`).
        // E sem o inverso de uma baixa que ainda não aconteceu (rodada 7): desfazer a baixa futura não põe nada no caixa de hoje.
        const c: any = await tx.execute(sql`
          select coalesce(sum(case when l.tipo='entrada' then l.valor else -l.valor end),0) as saldo
          from lancamento_caixa l where l.tenant_id=${tenantId} and l.data <= ${hoje}::date and not ${inversoDeBaixaFutura(hoje)}
            ${sqlUnidade('l.unidade_id', atual)}
        `);
        // O futuro sem o par desfeito (a baixa futura e o inverso dela nunca valeram).
        const f: any = await tx.execute(sql`
          select l.data::text as data,
                 coalesce(sum(l.valor) filter (where l.tipo = 'entrada'), 0)::text as entradas,
                 coalesce(sum(l.valor) filter (where l.tipo = 'saida'), 0)::text as saidas
            from lancamento_caixa l
           where l.tenant_id=${tenantId} and l.data > ${hoje}::date and l.data <= ${limite}::date and ${FORA_DE_PAR_DE_ESTORNO}
             ${sqlUnidade('l.unidade_id', atual)}
           group by l.data`);
        const t: any = await tx.execute(sql`
          select t.vencimento::text as data, t.tipo, coalesce(sum(${SALDO_DEVIDO}),0)::text as valor
          from titulo_financeiro t
          where t.tenant_id=${tenantId} and t.status='aberto' and t.vencimento is not null
            and t.vencimento <= ${limite} ${sqlUnidade('t.unidade_id', atual)}
            and ${SALDO_DO_TITULO} > 0
          group by t.vencimento, t.tipo
          order by t.vencimento asc
        `);
        return {
          saldoAtual: Number((c.rows ?? c)[0].saldo),
          linhas: t.rows ?? t,
          ocorrencias: await this.ocorrenciasRecorrentes(tx, tenantId, hoje, limite, atual),
          futuros: (f.rows ?? f) as { data: string; entradas: string; saidas: string }[],
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );

    // Agrega por data (vencidos → hoje), em CENTAVOS (FIN-R1-11: somado em reais, R$ 0,30 − 0,10 − 0,20 dava −0,00000…1 e a
    // tela pintava de "negativo" um saldo de R$ 0,00).
    const mapa = new Map<string, { aPagar: number; aReceber: number }>();
    for (const l of linhas) {
      const data = l.data < hoje ? hoje : l.data;
      const cur = mapa.get(data) ?? { aPagar: 0, aReceber: 0 };
      if (l.tipo === 'pagar') cur.aPagar += paraCentavos(l.valor);
      else cur.aReceber += paraCentavos(l.valor);
      mapa.set(data, cur);
    }
    for (const o of ocorrencias) {
      const cur = mapa.get(o.data) ?? { aPagar: 0, aReceber: 0 };
      if (o.tipo === 'pagar') cur.aPagar += o.centavos;
      else cur.aReceber += o.centavos;
      mapa.set(o.data, cur);
    }
    // Os lançamentos com data futura, no dia deles (FIN-R5-05, parcial da rodada 6).
    for (const m of futuros) {
      const cur = mapa.get(m.data) ?? { aPagar: 0, aReceber: 0 };
      cur.aReceber += paraCentavos(m.entradas);
      cur.aPagar += paraCentavos(m.saidas);
      mapa.set(m.data, cur);
    }

    let saldo = paraCentavos(saldoAtual);
    const datas = [...mapa.keys()].sort();
    const projecao = datas.map((data) => {
      const m = mapa.get(data)!;
      saldo += m.aReceber - m.aPagar;
      return {
        data,
        aPagar: paraReais(m.aPagar),
        aReceber: paraReais(m.aReceber),
        saldoProjetado: paraReais(saldo),
        atraso: data === hoje && datas.includes(hoje),
        negativo: saldo < 0,
      };
    });

    return {
      saldoAtual,
      horizonteDias: dias,
      totalAPagar: paraReais([...mapa.values()].reduce((s, m) => s + m.aPagar, 0)),
      totalAReceber: paraReais([...mapa.values()].reduce((s, m) => s + m.aReceber, 0)),
      saldoFinal: paraReais(saldo),
      projecao,
    };
  }

  /**
   * As PRÓXIMAS ocorrências das contas recorrentes em aberto dentro da janela (FIN-R2-22 da auditoria de 29/11/2026;
   * docs/logica-negocio.md §2.2 "títulos recorrentes projetam as próximas ocorrências dentro da janela"). A próxima conta
   * só nasce quando a atual é quitada (`criarProximaRecorrente`), então a projeção de 30 dias de um aluguel semanal mostrava
   * uma semana só (R$ 100 em vez de R$ 500).
   *
   * Cada ocorrência conta UMA vez: a série segue o elo da próxima conta (`proximasExistentes`, sem depender da data) — se
   * ela já existe em aberto, ela conta por si (e projeta a própria série); paga, a série segue sem contá-la; cancelada, a
   * série acabou. Só entram as datas de hoje em diante (as que já passaram sem conta não são "próximas"), no dia original
   * da série (mensal). Valor = o da conta. `id` = a última conta da série que existe, de onde saem o nome, a categoria e a
   * loja. Também é por aqui que o caixa da agenda de obrigações conta as próximas (só leitura).
   */
  async ocorrenciasRecorrentes(
    tx: any,
    tenantId: string,
    hoje: string,
    limite: string,
    atual: string | null,
  ): Promise<{ id: string; data: string; tipo: string; centavos: number }[]> {
    const r: any = await tx.execute(sql`
      select t.id::text as id, t.tipo, t.valor::text as valor, t.vencimento::text as vencimento, t.recorrencia
        from titulo_financeiro t
       where t.tenant_id = ${tenantId} and t.status = 'aberto' and t.vencimento is not null and t.vencimento <= ${limite}
         and t.recorrencia in ('semanal', 'quinzenal', 'mensal') ${sqlUnidade('t.unidade_id', atual)}`);
    // As próximas que JÁ existem, nível a nível pelo elo da série (FIN-R3-07): aberta, ela conta por si (e projeta a própria
    // série); cancelada, a série acabou; paga, a série segue a partir dela. A primeira que não existe encerra a busca — dali em
    // diante nenhuma existe, e as datas saem da conta, sem enumerar ids (FIN-R2-22: o teto de 400 voltas parava antes de hoje).
    type Ponta = { id: string; vencimento: string | null; recorrencia: string; tipo: string; centavos: number };
    let nivel: Ponta[] = (r.rows ?? r).map((c: any) => ({
      id: c.id,
      vencimento: c.vencimento,
      recorrencia: c.recorrencia,
      tipo: c.tipo,
      centavos: paraCentavos(c.valor),
    }));
    const pontas: Ponta[] = [];
    for (let volta = 0; nivel.length && volta < 1000; volta++) {
      const proximas = await this.proximasExistentes(tx, tenantId, nivel);
      const seguinte: Ponta[] = [];
      for (const p of nivel) {
        const ja = proximas.get(p.id) ?? [];
        if (!ja.length) pontas.push(p);
        else if (!ja.some((x) => x.status === 'aberto' || x.status === 'cancelado')) {
          const paga = ja[0];
          if (RECORRENTES.has(paga.recorrencia)) seguinte.push({ ...p, id: paga.id, vencimento: paga.vencimento, recorrencia: paga.recorrencia });
        }
      }
      nivel = seguinte;
    }
    const mensais = pontas.filter((p) => p.recorrencia === 'mensal').map((p) => p.id);
    const dias = mensais.length ? await this.diasDaSerie(tx, tenantId, mensais) : new Map<string, number>();
    const saida: { id: string; data: string; tipo: string; centavos: number }[] = [];
    for (const p of pontas)
      for (const data of ocorrenciasDaSerie(p.vencimento, p.recorrencia, dias.get(p.id), hoje, limite))
        saida.push({ id: p.id, data, tipo: p.tipo, centavos: p.centavos });
    return saida;
  }

  // DRE gerencial (regime de caixa) — receitas − despesas por categoria, do ledger. H3.
  // Valor pleno (receita de vendas, CMV, folha) chega com o PDV (Fase J) e a folha.
  async dreCaixa(tenantId: string, inicio: string, fim: string, atual: string | null = null) {
    // Exclui os estornos (estorno_de not null) E os lançamentos que foram
    // estornados (id referenciado por algum estorno) — assim reversões não
    // contam como receita/despesa na DRE.
    const estornados = sql`
      select estorno_de from lancamento_caixa
      where tenant_id=${tenantId} and estorno_de is not null
    `;
    // Sangria e suprimento só mudam o dinheiro de lugar (gaveta ↔ cofre): não são receita nem despesa (F-02 da revisão de
    // 24/11/2026 — antes, um suprimento de R$ 100 e uma sangria de R$ 60 davam R$ 40 de "resultado").
    const naoInterno = sql`coalesce(categoria, '') not in ('sangria', 'suprimento')`;
    const entradas = sql`
      from lancamento_caixa
      where tenant_id=${tenantId} and tipo='entrada' and estorno_de is null and ${naoInterno}
        and id not in (${estornados})
        and data between ${inicio} and ${fim} ${sqlUnidade('unidade_id', atual)}`;
    // As três leituras (entradas, gorjeta e despesas) no MESMO instantâneo (FIN-R3-10 da auditoria de 29/11/2026, como a
    // projeção no FIN-R2-24): a venda com gorjeta que entrava entre a leitura das entradas e a da gorjeta tirava das receitas
    // uma gorjeta que elas ainda não tinham — "Receitas" negativas na tela.
    return this.db.transaction(
      async (tx: any) => this.dreNoInstante(tx, tenantId, inicio, fim, atual, estornados, entradas),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async dreNoInstante(tx: any, tenantId: string, inicio: string, fim: string, atual: string | null, estornados: any, entradas: any) {
    const rec: any = await tx.execute(sql`select coalesce(sum(valor),0) as v ${entradas}`);
    // A gorjeta (taxa de serviço) entra no caixa junto com a venda, mas é repasse ao funcionário, não receita
    // (`common/faturamento.ts`): sai das receitas e aparece à parte — a de cada comanda uma vez, mesmo dividida em formas.
    // Só a gorjeta que ENTROU (PDV-F-02 da revisão de 25/11/2026): proporcional ao recebido da comanda no período, até o total
    // dela. O acerto do salão baixado com R$ 0 (quebra do garçom) deduzia a gorjeta inteira e a receita ficava negativa.
    // A GORJETA DO PEDIDO DE CANAL (FIN-R2-13, auditoria do Financeiro, 29/11/2026): a comanda do pedido não tem taxa de serviço
    // — a gorjeta vem nas taxas do pedido (`gorjetaPedido`, a mesma conta do faturamento). O pedido de R$ 110 (R$ 100 de
    // produtos + R$ 10 de gorjeta) conferido na porta entrava inteiro como receita. A gorjeta entra no caixa por ÚLTIMO: conta
    // a parte do que entrou da comanda que passa do valor sem gorjeta — o acumulado até o fim do período menos o de antes
    // dele. Assim a venda do marketplace lançada só pelos itens (a gorjeta nunca passou pelo caixa) não perde nada, e o sinal
    // num mês e o resto (com a gorjeta) no outro apropriam a gorjeta no mês em que ela entrou.
    const pedidoDaComanda = sql`(select sum(pex.total) as total, sum(${gorjetaPedido('pex')}) as g
                                   from pedido_externo pex where pex.comanda_id = c.id and pex.tenant_id = ${tenantId})`;
    const recebidoAntes = sql`(select coalesce(sum(l.valor), 0) as v from lancamento_caixa l
                                where l.tenant_id = ${tenantId} and l.comanda_id = c.id and l.tipo = 'entrada' and l.estorno_de is null
                                  and coalesce(l.categoria, '') not in ('sangria', 'suprimento') and l.id not in (${estornados})
                                  and l.data < ${inicio})`;
    // Em CENTAVOS por comanda (FIN-R6-08 da auditoria de 30/11/2026): a parte da gorjeta de cada comanda é arredondada NELA, e só
    // depois somada — R$ 0,954… por filial virava R$ 0,95 em cada loja e R$ 1,91 na rede (a soma das frações arredondada uma vez
    // só). Recebimentos em datas diferentes: a diferença dos ACUMULADOS arredondados (até o fim do período menos o de antes),
    // então os meses somam a gorjeta inteira da comanda, centavo a centavo.
    const gorj: any = await tx.execute(sql`
      select coalesce(sum(case
               when pc.total is not null then
                 round(least(pc.g, greatest(0, (ant.v + e.recebido) - (pc.total - pc.g))), 2) - round(least(pc.g, greatest(0, ant.v - (pc.total - pc.g))), 2)
               when c.total > 0 then
                 round(${gorjetaComanda('c')} * least(1, (ant.v + e.recebido) / c.total), 2) - round(${gorjetaComanda('c')} * least(1, ant.v / c.total), 2)
               else 0 end), 0) as v
        from (select comanda_id, sum(valor) as recebido ${entradas} and comanda_id is not null group by comanda_id) e
        join comanda c on c.id = e.comanda_id and c.tenant_id = ${tenantId}
        left join lateral ${pedidoDaComanda} pc on true
        left join lateral ${recebidoAntes} ant on true`);
    // A sangria de um tipo que é GASTO entra pelo grupo dele (SG-4 e SG-5, 27/12/2026): a feira paga com o dinheiro do caixa é despesa.
    // A sem tipo e a guardada no cofre seguem fora. O "Pagar entregador" entra no mesmo grupo da diária dada por sangria.
    const desp: any = await tx.execute(sql`
      select x.categoria, coalesce(sum(x.valor),0) as v
        from (select case when l.categoria = 'sangria' then ts.grupo
                          when l.categoria = 'pagamento_entregador' then ${GRUPO_DOS_ENTREGADORES}
                          else coalesce(l.categoria, 'outros') end as categoria, l.valor
                from lancamento_caixa l ${juntarTipoDaSangria('l')}
               where l.tenant_id=${tenantId} and l.tipo='saida' and l.estorno_de is null
                 and (coalesce(l.categoria, '') not in ('sangria', 'suprimento') or (l.categoria = 'sangria' and ${SANGRIA_E_GASTO}))
                 and l.id not in (${estornados})
                 and l.data between ${inicio} and ${fim} ${sqlUnidade('l.unidade_id', atual)}) x
       group by x.categoria
       order by v desc, x.categoria collate "C"
    `);
    // Em CENTAVOS inteiros (FIN-R4-11 da auditoria de 29/11/2026): somar R$ 0,10 + R$ 0,20 em número de ponto flutuante dava
    // totalDespesas = 0.30000000000000004 na API.
    const gorjetaCent = paraCentavos((gorj.rows ?? gorj)[0].v);
    const receitasCent = paraCentavos((rec.rows ?? rec)[0].v) - gorjetaCent;
    // "Outros" (o grupo) e "outros" (a conta sem categoria) são a mesma linha: fica o nome da maior.
    const porNome = new Map<string, { categoria: string; cent: number }>();
    for (const d of desp.rows ?? desp) {
      const chave = chaveDoNome(String(d.categoria));
      const linha = porNome.get(chave) ?? { categoria: d.categoria, cent: 0 };
      linha.cent += paraCentavos(d.v);
      porNome.set(chave, linha);
    }
    const despesas = [...porNome.values()].sort((a, b) => b.cent - a.cent).map((d) => ({ categoria: d.categoria, valor: paraReais(d.cent) }));
    const despesasCent = [...porNome.values()].reduce((s, d) => s + d.cent, 0);
    return {
      periodo: { inicio, fim },
      receitas: paraReais(receitasCent),
      // Repasse ao funcionário que passou pelo caixa — fora das receitas e do resultado.
      gorjeta: paraReais(gorjetaCent),
      despesas,
      totalDespesas: paraReais(despesasCent),
      resultado: paraReais(receitasCent - despesasCent),
    };
  }

  // ===== Caixa (J5) =====
  // Resolve a unidade de um terminal de PDV (equipamento tipo='pdv', ativo, do tenant).
  private async unidadeDoTerminal(
    tenantId: string,
    terminalId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ unidadeId: equipamento.unidadeId })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.id, terminalId),
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'pdv'),
          eq(equipamento.ativo, true),
        ),
      );
    return row?.unidadeId ?? null;
  }

  // origem separa a gaveta do balcão (pdv) da gaveta do delivery. No balcão a
  // sessão é POR TERMINAL (cada caixa físico tem a sua); no delivery é uma só.
  async sessaoAberta(tenantId: string, origem = 'pdv', terminalId?: string | null) {
    const conds = [
      eq(caixaSessao.tenantId, tenantId),
      eq(caixaSessao.status, 'aberta'),
      eq(caixaSessao.origem, origem),
    ];
    if (origem !== 'delivery') {
      conds.push(
        terminalId
          ? eq(caixaSessao.terminalId, terminalId)
          : isNull(caixaSessao.terminalId),
      );
    }
    const [s] = await this.db.select().from(caixaSessao).where(and(...conds));
    return s ?? null;
  }

  async abrirSessao(
    tenantId: string,
    atorId: string,
    dto: { valorAbertura?: unknown; origem?: string; terminalId?: string | null },
    atorPerfil = '',
  ) {
    const origem = dto.origem === 'delivery' ? 'delivery' : 'pdv';
    // O troco conferido ANTES de qualquer gravação (frente do caixa, 22/12/2026 — V111, V158): era gravado como viesse
    // (`String(dto.valorAbertura ?? 0)`), e "abc" ou −50 abriam o turno. Ausente continua R$ 0,00 (a chamada antiga).
    const aberturaCent = valorDeAbertura(dto.valorAbertura);
    // Balcão exige terminal pareado (F1); a unidade da sessão deriva do terminal.
    let terminalId: string | null = null;
    let unidadeId: string | null = null;
    if (origem !== 'delivery') {
      terminalId = dto.terminalId ?? null;
      if (!terminalId)
        throw new BadRequestException(
          'Terminal de PDV não pareado neste computador.',
        );
      unidadeId = await this.unidadeDoTerminal(tenantId, terminalId);
      if (unidadeId === null && terminalId)
        throw new BadRequestException('Terminal inválido ou inativo.');
    }
    // Conferir "já tem caixa aberto", numerar o turno e gravar numa transação, com a empresa travada (C-06 da revisão de
    // 24/11/2026): sem isso, dois toques em "Abrir" (ou dois terminais juntos) liam "nenhum aberto" e o mesmo número de
    // turno, e abriam dois caixas no mesmo terminal — as vendas se dividiam entre eles. `for no key update` não espera as
    // gravações que só apontam para a empresa (a chave estrangeira pede `for key share`): só outra abertura espera.
    const s = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select id from empresa where id = ${tenantId} for no key update`);
      const condAberta = [
        eq(caixaSessao.tenantId, tenantId),
        eq(caixaSessao.status, 'aberta'),
        eq(caixaSessao.origem, origem),
        ...(origem !== 'delivery' ? [terminalId ? eq(caixaSessao.terminalId, terminalId) : isNull(caixaSessao.terminalId)] : []),
      ];
      const [aberta] = await tx.select({ id: caixaSessao.id }).from(caixaSessao).where(and(...condAberta));
      if (aberta) throw new BadRequestException('Já existe um caixa aberto neste terminal.');
      // Nº do turno = sequencial por dia (fuso SP), por origem: 1º caixa do dia = Turno 1.
      const tn: any = await tx.execute(sql`
        select coalesce(max(turno_numero), 0) + 1 as n from caixa_sessao
        where tenant_id = ${tenantId} and origem = ${origem}
          and (aberta_em at time zone 'America/Sao_Paulo')::date
              = (now() at time zone 'America/Sao_Paulo')::date`);
      const turnoNumero = Number((tn.rows ?? tn)[0].n) || 1;
      const [s] = await tx
        .insert(caixaSessao)
        .values({
          tenantId,
          unidadeId,
          terminalId,
          origem,
          turnoNumero,
          valorAbertura: paraReais(aberturaCent).toFixed(2),
          abertaPorId: atorId,
        })
        .returning();
      return s;
    });
    // A ABERTURA NA AUDITORIA (frente do caixa, 22/12/2026): quem abriu, com que perfil, com quanto de troco e em qual terminal —
    // antes só o fechamento ficava na trilha, e o troco de R$ 363 da loja-piloto não tinha registro de quem o digitou. Depois do
    // commit (a auditoria nunca derruba a abertura). Com o turno anterior que fechou sem contar alguma forma: quais (sem valor).
    const anterior = await this.caixaAnterior(tenantId, origem, terminalId, s.id).catch(() => null);
    const { terminal } = await this.dadosOperadorTerminal(atorId, terminalId).catch(() => ({ terminal: undefined }));
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'financeiro',
      acao: 'abriu_caixa',
      unidadeId,
      entidadeTipo: 'caixa_sessao',
      entidadeId: s.id,
      detalhe: {
        valorAbertura: paraReais(aberturaCent),
        origem,
        terminalId,
        terminal: terminal ?? null,
        turno: s.turnoNumero,
        anteriorNaoConferidas: anterior?.naoConferidas.map((f) => f.chave) ?? [],
        anteriorId: anterior?.id ?? null,
      },
    });
    return s;
  }

  /**
   * O ÚLTIMO TURNO FECHADO deste caixa (frente do caixa, 22/12/2026): o do terminal (balcão) ou o do delivery (um só na
   * empresa). A tela de abrir mostra, ANTES do troco, que ele fechou sem contar alguma forma — para a pessoa contar a gaveta e
   * conferir o lote da maquininha e o Pix do turno anterior. Só o número, a hora e QUAIS formas: nenhum valor (o operador abre
   * sem ver o esperado de ninguém). `semEste` tira o turno que acabou de abrir.
   */
  async caixaAnterior(
    tenantId: string,
    origem: string,
    terminalId: string | null | undefined,
    semEste: string | null = null,
  ): Promise<{ id: string; turnoNumero: number | null; fechadaEm: Date | null; naoConferidas: { chave: string; rotulo: string }[] } | null> {
    const o = origem === 'delivery' ? 'delivery' : 'pdv';
    if (o === 'pdv' && !terminalId) return null;
    const r: any = await this.db.execute(sql`
      select id, turno_numero as "turnoNumero", fechada_em as "fechadaEm",
             valores_informados as informados, esperado_por_forma as esperados
        from caixa_sessao
       where tenant_id = ${tenantId} and status = 'fechada' and origem = ${o}
         ${o === 'pdv' ? sql`and terminal_id = ${terminalId}` : sql``}
         ${semEste ? sql`and id <> ${semEste}` : sql``}
       order by fechada_em desc nulls last, id desc
       limit 1`);
    const x = (r.rows ?? r)[0];
    if (!x) return null;
    return {
      id: String(x.id),
      turnoNumero: x.turnoNumero == null ? null : Number(x.turnoNumero),
      fechadaEm: x.fechadaEm ?? null,
      // A hora do fechamento decide como ler o zero gravado: o fechamento novo grava o branco como `null` e o zero é digitado.
      naoConferidas: naoConferidasDoGravado(x.informados, x.esperados, x.fechadaEm).map((chave) => ({ chave, rotulo: rotuloDaFormaDoCaixa(chave) })),
    };
  }

  // Caixa aberto + nome do operador (p/ o PDV mostrar "Turno N · Operador X").
  async caixaAtual(
    tenantId: string,
    origem = 'pdv',
    terminalId?: string | null,
    verValores = false,
    // Quem abre a tela: com ele, o turno diz se a sangria e o suprimento DELE pedem a senha de quem libera (`pedeSenha`).
    ator?: { id: string; perfil: string } | null,
  ) {
    const s = await this.sessaoAberta(tenantId, origem, terminalId);
    if (!s) return null;
    // Os pedidos de DIAS ANTERIORES recebidos neste turno (frente do caixa, 22/12/2026): a tela avisa "N recebimentos de pedidos
    // de dias anteriores". O valor só com "Ver valores em R$" (V48): na contagem cega, o operador não vê parte do esperado.
    const deOutroDia = await lerRecebimentosDeOutroDia(this.db, tenantId, s.id);
    let operadorNome: string | null = null;
    if (s.abertaPorId) {
      const [c] = await this.db
        .select({ nome: colaborador.nome })
        .from(colaborador)
        .where(eq(colaborador.id, s.abertaPorId));
      operadorNome = c?.nome ?? null;
    }
    const movimento = await lerMovimentoDaSessao(this.db, tenantId, s.id);
    // Há quanto tempo o turno está aberto, pelo relógio do servidor: passou de 24 h, a tela pede o fechamento (pedido do
    // dono, 12/11/2026 — `common/turno.ts`).
    return {
      ...s,
      operadorNome,
      ...idadeDoTurno(s.abertaEm),
      limiteHoras: TURNO_LIMITE_HORAS,
      formasParaContar: await this.formasParaContar(tenantId, s.id),
      recebidosOutroDia: { pedidos: deOutroDia.pedidos, valor: verValores ? paraReais(deOutroDia.valor) : null },
      // O que foi recebido no turno e NÃO entra na contagem (o Pix transferido, PX-1): a tela diz quantas vendas, para ninguém
      // procurar esse dinheiro na gaveta. O valor, com a mesma régua de cima.
      foraDoCaixa: foraDoCaixaDaSessao(movimento).map((x) => ({
        chave: x.chave,
        rotulo: rotuloDaFormaDoCaixa(x.chave),
        vendas: x.vendas,
        valor: verValores ? paraReais(x.valor) : null,
      })),
      // O turno tem algo a contar? Só o sim ou não (a contagem é cega): com tudo digitado zero, a tela pergunta se foi contado (FT-9).
      temOQueContar: Object.values(esperadoPorFormaDaSessao(movimento, s.valorAbertura)).some((v) => v !== 0),
      // Os tipos que a sangria oferece (SG-1). Vazio = a loja não cadastrou: o motivo escrito, como sempre foi.
      tiposDeSangria: (await this.tiposDeSangriaAtivos(tenantId)).map((t) => ({ id: t.id, nome: t.nome, pedeDescricao: t.pedeDescricao })),
      // A MESMA regra da gravação (pedido do dono, 23/12/2026): o campo da senha aparece antes de confirmar, nos dois tipos.
      pedeSenha: ator ? await this.pedeSenhaNoCaixa(tenantId, ator.id, ator.perfil) : null,
    };
  }

  /**
   * As formas que a contagem cega do fechamento pede (FIN-R1-08 da auditoria de 28/11/2026): as três de sempre e cada forma
   * ATIVA do cadastro, pela MESMA chave de conferência do fechamento (`formaDoCaixa`) — só o nome, nunca o valor esperado.
   * Antes a tela pedia só dinheiro, cartão e Pix: a venda em vale-refeição entrava no esperado e o contado dela era zero.
   * "Pago online" fica de fora (não se conta na loja). Leitura pura: não semeia o cadastro (o `listarFormasPagamento` semeia).
   *
   * Com o turno (`sessaoId`), também cada forma que JÁ ENTROU nele (FIN-R2-14 da auditoria de 29/11/2026): o gestor que
   * desativa o vale-refeição no meio do turno tirava o campo da contagem, e os R$ 42 recebidos viravam falta de −R$ 42.
   *
   * `naMaquininha` diz quais entram no total único da maquininha (FT-2, 27/12/2026). O Pix transferido não se conta: foi direto para a
   * conta do dono (PX-1).
   */
  async formasParaContar(tenantId: string, sessaoId?: string | null): Promise<{ chave: string; rotulo: string; naMaquininha: boolean }[]> {
    const saida = [
      { chave: 'dinheiro', rotulo: 'Dinheiro na gaveta', naMaquininha: false },
      { chave: 'cartao', rotulo: 'Cartão (terminal)', naMaquininha: true },
      { chave: 'pix', rotulo: 'Pix', naMaquininha: true },
    ];
    const vistas = new Set(saida.map((f) => f.chave));
    const cadastro = await this.formasDoCadastro(tenantId);
    const passa = this.quaisPassamNaMaquininha(cadastro);
    const ativas = cadastro.filter((f) => f.ativo);
    const doTurno: { nome: string }[] = [];
    if (sessaoId) {
      const r: any = await this.db.execute(sql`
        select distinct forma as nome from lancamento_caixa
         where tenant_id = ${tenantId} and sessao_id = ${sessaoId} and forma is not null and btrim(forma) <> ''
         order by 1`);
      doTurno.push(...(r.rows ?? r));
    }
    for (const f of [...ativas, ...doTurno]) {
      const chave = formaDoCaixa(f.nome);
      if (chave === 'online' || naoEntraNoCaixa(chave) || vistas.has(chave)) continue;
      vistas.add(chave);
      saida.push({ chave, rotulo: chave === 'vr' ? 'Vale-refeição' : String(f.nome).trim(), naMaquininha: passa(chave) });
    }
    return saida;
  }

  /** As formas do cadastro, também as desativadas: o turno pode ter recebido numa que saiu no meio dele. */
  private formasDoCadastro(tenantId: string): Promise<{ nome: string; tipo: string; ativo: boolean }[]> {
    return this.db
      .select({ nome: formaPagamento.nome, tipo: formaPagamento.tipo, ativo: formaPagamento.ativo })
      .from(formaPagamento)
      .where(eq(formaPagamento.tenantId, tenantId))
      .orderBy(formaPagamento.ordem, formaPagamento.nome);
  }

  /** Quais formas do caixa passam na maquininha, com o tipo do cadastro para a de nome próprio da loja ("Voucher", "Ticket"). */
  private quaisPassamNaMaquininha(cadastro: { nome: string; tipo: string }[]): (chave: string) => boolean {
    const tipos = new Map<string, string>();
    for (const f of cadastro) if (!tipos.has(formaDoCaixa(f.nome))) tipos.set(formaDoCaixa(f.nome), f.tipo);
    return (chave) => passaNaMaquininha(chave, tipos.get(chave));
  }

  // Config do caixa (presidente/C&O): atendente pode sangrar/suprir sem autorização?
  private async caixaLivre(tenantId: string): Promise<boolean> {
    const [e] = await this.db
      .select({ ativo: entitlement.ativo })
      .from(entitlement)
      .where(
        and(
          eq(entitlement.tenantId, tenantId),
          eq(entitlement.modulo, 'pdv_caixa_livre'),
        ),
      );
    return !!e?.ativo;
  }

  async getConfigCaixa(tenantId: string) {
    return { caixaLivre: await this.caixaLivre(tenantId) };
  }

  async setCaixaLivre(tenantId: string, ativo: boolean) {
    await gravarEntitlement(this.db, tenantId, 'pdv_caixa_livre', ativo); // dois salvamentos juntos: ERR-391
    return { caixaLivre: ativo };
  }

  // ===== Formas de pagamento (cadastro) =====
  private static readonly FORMAS_PADRAO = [
    { nome: 'Dinheiro', tipo: 'dinheiro' },
    { nome: 'Cartão de crédito', tipo: 'credito' },
    { nome: 'Cartão de débito', tipo: 'debito' },
    { nome: 'Pix', tipo: 'pix' },
    { nome: 'Vale refeição', tipo: 'vr' },
    { nome: 'Vale alimentação', tipo: 'vr' },
    { nome: 'Transferência', tipo: 'outro' },
  ];

  async listarFormasPagamento(tenantId: string, apenasAtivas = false) {
    // Cada forma com a `versao` (FIN-R3-11): a tela devolve na edição e o servidor confere.
    const rows = await this.db
      .select({ ...getTableColumns(formaPagamento), versao: VERSAO_DA_FORMA })
      .from(formaPagamento)
      .where(eq(formaPagamento.tenantId, tenantId))
      .orderBy(formaPagamento.ordem, formaPagamento.nome);
    // Semeia os padrões na primeira vez (sem quebrar a leitura). Cada padrão nasce com o id da chave de negócio
    // (empresa + nome, V42) e `on conflict do nothing`: duas primeiras leituras ao mesmo tempo (dois terminais, ou a
    // nuvem e o servidor da loja, que sincronizam a tabela nos dois sentidos) semeavam 7 cada — 14 formas, 7 nomes
    // repetidos (FIN-R2-37 da auditoria de 29/11/2026). Agora a segunda não insere nada e relê as mesmas 7.
    if (rows.length === 0) {
      await this.db
        .insert(formaPagamento)
        .values(
          FinanceiroService.FORMAS_PADRAO.map((f, i) => ({
            id: uuidDeChave('forma_pagamento_padrao', tenantId, f.nome),
            tenantId,
            nome: f.nome,
            tipo: f.tipo,
            ordem: i,
          })),
        )
        .onConflictDoNothing();
      return this.db
        .select({ ...getTableColumns(formaPagamento), versao: VERSAO_DA_FORMA })
        .from(formaPagamento)
        .where(
          apenasAtivas
            ? and(eq(formaPagamento.tenantId, tenantId), eq(formaPagamento.ativo, true))
            : eq(formaPagamento.tenantId, tenantId),
        )
        .orderBy(formaPagamento.ordem, formaPagamento.nome);
    }
    return apenasAtivas ? rows.filter((r) => r.ativo) : rows;
  }

  // Normaliza os campos ricos vindos do dto (compartilhado por criar/atualizar).
  private valsForma(dto: any) {
    const tipos = ['dinheiro', 'pix', PIX_TRANSFERIDO, 'credito', 'debito', 'vr', 'outro'];
    const tiposPed = ['delivery', 'retirada', 'balcao'];
    const vals: Record<string, unknown> = {};
    if (dto.nome != null) vals.nome = String(dto.nome).trim();
    if (dto.tipo != null) vals.tipo = tipos.includes(dto.tipo) ? dto.tipo : 'outro';
    if (dto.ativo != null) vals.ativo = !!dto.ativo;
    if (dto.cardapio != null) vals.cardapio = !!dto.cardapio;
    if (dto.tiposPedido != null)
      vals.tiposPedido = Array.isArray(dto.tiposPedido)
        ? dto.tiposPedido.filter((t: string) => tiposPed.includes(t))
        : [];
    if (dto.taxaExtra !== undefined) vals.taxaExtra = taxaExtraDoCadastro(dto.taxaExtra);
    if (dto.obs !== undefined) vals.obs = dto.obs?.trim() || null;
    // As bandeiras (cartão e vale — protótipo das bandeiras, BP-3): conferidas antes de gravar — lista de textos de até 30 letras,
    // até 30, sem repetir —, senão 400 com o motivo (`common/bandeiras-de-pagamento.ts`, a mesma regra que o atendente lê).
    const bandeiras = bandeirasDoCadastro(dto.bandeiras);
    if (bandeiras !== undefined) vals.bandeiras = bandeiras;
    return vals;
  }

  /**
   * O Pix transferido no cadastro (mig 638; PX-1 e PX-5): uma forma só, com o nome fixo — o caixa, a nota e a lista do dono o
   * reconhecem pelo nome —, nunca oferecida no cardápio digital. E nenhuma outra forma pode ter esse nome: o dinheiro dela sairia da
   * contagem do turno. Confere o que vai gravar (`vals`) contra a forma como está (`antes`, na edição); a recusa vem antes da gravação.
   */
  private conferirPixTransferidoNoCadastro(vals: Record<string, unknown>, antes: { nome: string; tipo: string } | null): void {
    const tipo = (vals.tipo as string | undefined) ?? antes?.tipo ?? 'outro';
    const nome = (vals.nome as string | undefined) ?? antes?.nome ?? '';
    if (antes && antes.tipo !== tipo && (antes.tipo === PIX_TRANSFERIDO || tipo === PIX_TRANSFERIDO))
      throw new BadRequestException(
        'O tipo do Pix transferido não muda: as vendas já recebidas nele contariam no caixa. Desative esta forma e crie outra.',
      );
    if (tipo !== PIX_TRANSFERIDO) {
      if (ehPixTransferido(nome))
        throw new BadRequestException(`O nome "${NOME_DO_PIX_TRANSFERIDO}" é da forma que não entra no caixa. Escolha o tipo Pix transferido, ou outro nome.`);
      return;
    }
    if (vals.nome !== undefined && !ehPixTransferido(nome))
      throw new BadRequestException(`Esta forma se chama sempre "${NOME_DO_PIX_TRANSFERIDO}".`);
    if (vals.cardapio === true)
      throw new BadRequestException('O Pix transferido é recebido por quem está na loja: ele não aparece no cardápio digital.');
    if (vals.nome !== undefined) vals.nome = NOME_DO_PIX_TRANSFERIDO;
  }

  // A forma nova com a chave da janela (FIN-R3-15 da auditoria de 29/11/2026): dois cliques em "Salvar", ou o reenvio depois de
  // a resposta se perder, criavam duas formas iguais. Com a chave, nasce com o id dela e a repetição devolve a mesma.
  async criarFormaPagamento(tenantId: string, dto: any, perfil?: string) {
    const novo = this.valsForma(dto);
    const transferido = novo.tipo === PIX_TRANSFERIDO;
    if (transferido && !novo.nome) novo.nome = NOME_DO_PIX_TRANSFERIDO;
    if (!novo.nome) throw new BadRequestException('Informe o nome.');
    this.conferirPixTransferidoNoCadastro(novo, null);
    if (transferido) {
      this.exigirPresidenteNoPixTransferido(perfil);
      await this.exigirPodeTerPixTransferido(tenantId);
    }
    // O Pix transferido é um por empresa: o id sai dela, e a segunda criação (outra tela, a nuvem e a loja juntas) acha a primeira.
    const idDaChave = transferido
      ? uuidDeChave('forma-pix-transferido', tenantId)
      : chaveDaIntencao(dto.chave)
        ? uuidDeChave('criar-forma-pagamento', tenantId, dto.chave)
        : null;
    const [row] = await this.db
      .insert(formaPagamento)
      .values({ ...(idDaChave ? { id: idDaChave } : {}), tenantId, ...novo } as any)
      .onConflictDoNothing({ target: formaPagamento.id })
      .returning({ ...getTableColumns(formaPagamento), versao: VERSAO_DA_FORMA });
    if (row) return row;
    const [ja] = idDaChave
      ? await this.db
          .select({ ...getTableColumns(formaPagamento), versao: VERSAO_DA_FORMA })
          .from(formaPagamento)
          .where(and(eq(formaPagamento.id, idDaChave), eq(formaPagamento.tenantId, tenantId)))
      : [];
    if (!ja) throw new ConflictException('Não foi possível criar a forma. Tente de novo.');
    // A chave vale para AQUELE conteúdo (FIN-R3-15, parcial da rodada 4): a resposta de R$ 2,50 se perdeu, a pessoa trocou a
    // taxa para R$ 7,50 e salvou de novo — o servidor dizia "repetido" e a janela fechava com sucesso, gravado R$ 2,50. Com o
    // conteúdo diferente, 409 com o que ficou gravado (a tela abre a forma gravada para corrigir pela edição).
    const diferentes = Object.keys(novo).filter((k) => !mesmoValorDaForma(k, (ja as any)[k], novo[k]));
    if (diferentes.length)
      throw new ConflictException({
        message: `Esta forma já foi criada${(ja as any).taxaExtra != null ? ` com taxa extra de ${formatarReais(Math.round(Number((ja as any).taxaExtra) * 100))}` : ''}. Abra "${ja.nome}" na lista para corrigir.`,
        code: 'FORMA_JA_CRIADA',
        details: { forma: ja, diferentes },
      });
    return { ...ja, repetido: true };
  }

  /** Quem liga o Pix transferido é o presidente: a conta é dele, e a forma tira da contagem do turno o que for recebido nela. */
  private exigirPresidenteNoPixTransferido(perfil: string | undefined): void {
    if (perfil !== 'presidente') throw new ForbiddenException('Só o presidente liga o Pix transferido: o dinheiro vai direto para a conta dele.');
  }

  /**
   * O Pix transferido só nasce com o servidor da loja na versão que o deixa fora da conta (V53, V20): na anterior, "Pix transferido"
   * somaria no Pix da maquininha e o turno fecharia com falta. E a forma antiga com esse nome (de outro tipo) se renomeia antes.
   */
  private async exigirPodeTerPixTransferido(tenantId: string): Promise<void> {
    const atrasados = await servidoresAtrasados(this.db, tenantId, VERSAO_MINIMA_PIX_TRANSFERIDO);
    if (atrasados.length)
      throw new ConflictException({
        message: `Para usar o Pix transferido, ${fraseDosAtrasados(atrasados, VERSAO_MINIMA_PIX_TRANSFERIDO)}. Até lá, ele entraria na conta do caixa.`,
        code: 'SERVIDOR_DA_LOJA_ATRASADO',
      });
    const mesmoNome = (await this.formasDoCadastro(tenantId)).find((x) => x.tipo !== PIX_TRANSFERIDO && ehPixTransferido(x.nome));
    if (mesmoNome)
      throw new ConflictException({
        message: `Já existe uma forma chamada "${mesmoNome.nome}" de outro tipo. Mude o nome dela antes de criar o Pix transferido.`,
        code: 'FORMA_COM_ESTE_NOME',
      });
  }

  // Editar com a VERSÃO lida (FIN-R3-11): a tela manda só o que mudou e a versão de quando abriu a janela; outra tela que
  // salvou depois muda a versão e esta edição é recusada (409) — salvar a observação não traz de volta a taxa antiga. Sem
  // versão: o pedido PARCIAL (outro chamador) passa como antes, mas o formulário COMPLETO sem versão é a tela antiga que
  // ficou aberta durante a atualização (parcial da rodada 4: ela mandava a forma inteira e devolvia a taxa velha) — recusado,
  // pedindo para reler a forma.
  async atualizarFormaPagamento(tenantId: string, id: string, dto: any, perfil?: string) {
    const vals = this.valsForma(dto);
    if (Object.keys(vals).length === 0) throw new BadRequestException('Nada para atualizar.');
    const versao = dto?.versao == null || dto.versao === '' ? null : String(dto.versao);
    if (versao !== null && !/^\d{1,20}$/.test(versao)) throw new BadRequestException('Versão da forma inválida: recarregue a tela.');
    if (versao === null && CAMPOS_DA_FORMA.every((k) => dto && k in dto))
      throw new ConflictException({
        message: 'Esta tela está com a forma de antes. Recarregue a página para ver o que está gravado e edite de novo.',
        code: 'FORMA_RELER',
      });
    if (vals.nome !== undefined || vals.tipo !== undefined || vals.cardapio === true || vals.ativo === true || vals.obs !== undefined) {
      const [antes] = await this.db
        .select({ nome: formaPagamento.nome, tipo: formaPagamento.tipo, ativo: formaPagamento.ativo, obs: formaPagamento.obs })
        .from(formaPagamento)
        .where(and(eq(formaPagamento.id, id), eq(formaPagamento.tenantId, tenantId)));
      if (!antes) throw new BadRequestException('Forma não encontrada.');
      this.conferirPixTransferidoNoCadastro(vals, antes);
      // A chave que o cliente usa mora na observação: trocá-la é trocar a conta em que o dinheiro cai.
      const religa = vals.ativo === true && !antes.ativo;
      const trocaAChave = vals.obs !== undefined && (vals.obs ?? null) !== (antes.obs ?? null);
      if (antes.tipo === PIX_TRANSFERIDO && (religa || trocaAChave)) this.exigirPresidenteNoPixTransferido(perfil);
    }
    const [row] = await this.db
      .update(formaPagamento)
      .set(vals)
      .where(
        and(
          eq(formaPagamento.id, id),
          eq(formaPagamento.tenantId, tenantId),
          versao !== null ? sql`${VERSAO_DA_FORMA} = ${versao}` : undefined,
        ),
      )
      .returning({ ...getTableColumns(formaPagamento), versao: VERSAO_DA_FORMA });
    if (!row) {
      if (versao !== null) {
        const [existe] = await this.db
          .select({ id: formaPagamento.id })
          .from(formaPagamento)
          .where(and(eq(formaPagamento.id, id), eq(formaPagamento.tenantId, tenantId)));
        if (existe)
          throw new ConflictException({
            message: 'Esta forma foi alterada em outra tela depois que você abriu. Abra de novo para ver o que está gravado.',
            code: 'FORMA_MUDOU',
          });
      }
      throw new BadRequestException('Forma não encontrada.');
    }
    return row;
  }

  // O Pix transferido se desativa, não se remove: sem a forma, a lista do que o dono ainda tem a conferir sumia da tela.
  async removerFormaPagamento(tenantId: string, id: string) {
    const [row] = await this.db
      .delete(formaPagamento)
      .where(and(eq(formaPagamento.id, id), eq(formaPagamento.tenantId, tenantId), ne(formaPagamento.tipo, PIX_TRANSFERIDO)))
      .returning();
    if (!row) {
      const [ficou] = await this.db
        .select({ id: formaPagamento.id })
        .from(formaPagamento)
        .where(and(eq(formaPagamento.id, id), eq(formaPagamento.tenantId, tenantId)));
      throw new BadRequestException(
        ficou ? 'O Pix transferido não se remove: a lista do que já entrou na conta do dono fica nele. Desative a forma.' : 'Forma não encontrada.',
      );
    }
    return { ok: true };
  }

  async setFormaPagamentoAtiva(tenantId: string, id: string, ativo: boolean, perfil?: string) {
    if (ativo && perfil !== 'presidente') {
      const [antes] = await this.db
        .select({ tipo: formaPagamento.tipo })
        .from(formaPagamento)
        .where(and(eq(formaPagamento.id, id), eq(formaPagamento.tenantId, tenantId)));
      if (antes?.tipo === PIX_TRANSFERIDO) this.exigirPresidenteNoPixTransferido(perfil);
    }
    // Devolve a forma como ficou gravada (a tela mostra este `ativo`, FIN-R3-16) e a versão nova.
    const [row] = await this.db
      .update(formaPagamento)
      .set({ ativo })
      .where(and(eq(formaPagamento.id, id), eq(formaPagamento.tenantId, tenantId)))
      .returning({ ...getTableColumns(formaPagamento), versao: VERSAO_DA_FORMA });
    if (!row) throw new BadRequestException('Forma não encontrada.');
    return row;
  }

  // A sangria de quem tem este perfil pede a senha de quem libera? (`sangria_pede_senha`, ligada pelo presidente em
  // Acessos & perfis). Lida do perfil ATUAL — desligar ou ligar a chave vale na próxima sangria, sem novo login.
  private async sangriaPedeSenha(tenantId: string, atorId: string): Promise<boolean> {
    // A sessão de suporte (`sup:<id>`) não tem perfil de acesso: comparar o texto com o `uuid` da coluna dava erro (500).
    if (!UUID_RE.test(String(atorId ?? ''))) return false;
    const r: any = await this.db.execute(sql`
      select (p.permissoes ->> 'sangria_pede_senha') = 'true' as pede
        from colaborador c
        join perfil_acesso p on p.id = c.perfil_acesso_id
       where c.tenant_id = ${tenantId} and c.id = ${atorId}`);
    return (r.rows ?? r)[0]?.pede === true;
  }

  /**
   * A sangria e o suprimento de quem está no caixa pedem a senha de quem libera? (pedido do dono, 23/12/2026: "pedidos de
   * sangria e suprimentos não tinha onde colocar a senha, feitos pelos perfis de execução"). UMA regra, lida na gravação
   * (`movimentarCaixa`) e no turno que a tela abre (`caixaAtual` → `pedeSenha`), para o campo aparecer ANTES de confirmar:
   * - o presidente, nunca;
   * - a sangria do perfil com `sangria_pede_senha` (Acessos & perfis), sempre — lida do perfil ATUAL;
   * - quem não é gestor com o caixa livre desligado: os dois. Antes era a recusa "Sangria/suprimento requer autorização de um
   *   gerente", sem lugar para a senha: o suprimento do perfil Execução só saía pelo login de um gestor. Agora a senha de quem
   *   libera (presidente, gerente ou supervisão — `NIVEIS_QUE_LIBERAM`, a mesma da sangria) faz o movimento, e quem liberou
   *   vai à auditoria e ao comprovante.
   */
  async pedeSenhaNoCaixa(tenantId: string, atorId: string, atorPerfil: string): Promise<{ sangria: boolean; suprimento: boolean }> {
    if (atorPerfil === 'presidente') return { sangria: false, suprimento: false };
    const semLiberacao = !ehGestor(atorPerfil) && !(await this.caixaLivre(tenantId));
    if (semLiberacao) return { sangria: true, suprimento: true };
    return { sangria: await this.sangriaPedeSenha(tenantId, atorId), suprimento: false };
  }

  /** Os tipos de sangria que o caixa oferece, na ordem da lista (mig 640). */
  tiposDeSangriaAtivos(tenantId: string): Promise<{ id: string; nome: string; pedeDescricao: boolean }[]> {
    return this.db
      .select({ id: tipoSangria.id, nome: tipoSangria.nome, pedeDescricao: tipoSangria.pedeDescricao })
      .from(tipoSangria)
      .where(and(eq(tipoSangria.tenantId, tenantId), eq(tipoSangria.ativo, true)))
      .orderBy(tipoSangria.ordem, tipoSangria.nome, tipoSangria.id);
  }

  /**
   * O tipo escolhido para uma sangria NOVA (SG-1): obrigatório quando a loja tem tipos, e sempre um que está na lista de agora — o que saiu
   * dela com a tela aberta é recusado, e a tela relê. Sem nenhum tipo cadastrado, a sangria segue só com o motivo escrito.
   */
  private async tipoDaSangriaNova(tenantId: string, escolhido: unknown, descricao: unknown): Promise<{ id: string; nome: string } | null> {
    const ativos = await this.tiposDeSangriaAtivos(tenantId);
    if (escolhido == null || escolhido === '') {
      if (!ativos.length) return null;
      throw new BadRequestException({ message: 'Escolha para que é o dinheiro. Se a lista não aparece, atualize a página.', code: 'SANGRIA_PEDE_TIPO' });
    }
    const tipo = ativos.find((t) => t.id === escolhido);
    if (!tipo) throw new BadRequestException({ message: 'Este tipo saiu da lista. Escolha outro.', code: 'TIPO_DE_SANGRIA_MUDOU' });
    if (tipo.pedeDescricao && !String(descricao ?? '').trim())
      throw new BadRequestException({ message: `Escreva o que foi: "${tipo.nome}" pede o detalhe.`, code: 'SANGRIA_PEDE_DETALHE' });
    return tipo;
  }

  private async nomeDoTipoDeSangria(tenantId: string, id: string | null): Promise<string | null> {
    if (!id) return null;
    const [t] = await this.db.select({ nome: tipoSangria.nome }).from(tipoSangria).where(and(eq(tipoSangria.id, id), eq(tipoSangria.tenantId, tenantId)));
    return t?.nome ?? null;
  }

  // Sangria (retira dinheiro) / suprimento (coloca dinheiro) — sempre em dinheiro.
  async movimentarCaixa(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: {
      tipo: 'sangria' | 'suprimento';
      valor: number;
      descricao?: string;
      origem?: string;
      terminalId?: string | null;
      senhaAutorizacao?: string | null; // a de quem libera, quando `pedeSenhaNoCaixa` pede (sangria ou suprimento)
      /** O turno que a tela mostrou (V112): a sangria/o suprimento só entra NESTE turno. */
      sessaoId?: string | null;
      /** A intenção da tela (FIN-R2-02): a mesma no reenvio — o movimento nasce com o id dela e não entra duas vezes. */
      chave?: string | null;
      /** Só na sangria: para que é o dinheiro (`tipo_sangria.id`, mig 640). Obrigatório quando a loja tem tipos cadastrados. */
      tipoSangriaId?: string | null;
    },
  ) {
    // A SENHA DE QUEM LIBERA (decisão do dono, 23/10/2026; o suprimento desde 23/12/2026): quando `pedeSenhaNoCaixa` pede, o
    // movimento só sai com a senha de presidente, gerente ou supervisão com acesso, e quem liberou vai para o comprovante e a
    // auditoria. Sem pedir: o presidente, o gestor, ou o caixa quando o presidente deixou o caixa livre.
    if (dto.tipo !== 'sangria' && dto.tipo !== 'suprimento') throw new BadRequestException('Tipo de movimento inválido.');
    let liberou: { id: string; nome: string } | null = null;
    if ((await this.pedeSenhaNoCaixa(tenantId, atorId, atorPerfil))[dto.tipo]) {
      liberou = await autorizarPorSenhaDeGestor(this.db, tenantId, dto.senhaAutorizacao, atorId);
    }
    if (!(Number(dto.valor) > 0))
      throw new BadRequestException('Informe um valor válido.');
    if (dto.tipoSangriaId && dto.tipo !== 'sangria') throw new BadRequestException('Só a sangria tem tipo.');
    const s = await this.sessaoAberta(
      tenantId,
      dto.origem === 'delivery' ? 'delivery' : 'pdv',
      dto.terminalId,
    );
    // O movimento é do turno que a tela mostrou (FIN-R1-07 da auditoria de 28/11/2026, a mesma regra do fechamento — V112):
    // a confirmação que chega depois de o turno A fechar e o B abrir no mesmo terminal caía no B. Agora ela é recusada.
    if (dto.sessaoId && (!s || s.id !== dto.sessaoId))
      throw new ConflictException({ message: 'Este turno já foi fechado. Atualize a tela para ver o turno aberto agora.', code: 'CAIXA_JA_FECHADO', codigo: 'CAIXA_JA_FECHADO' });
    if (!s) throw new BadRequestException('Nenhum caixa aberto.');
    this.exigeDonoDoTurno(s, atorId, atorPerfil);
    // O lançamento entra com o caixa TRAVADO e ainda aberto (C-01 da revisão de 24/11/2026): antes, o caixa era lido
    // fora de transação e o lançamento podia cair num caixa que fechou no meio, fora do esperado do fechamento. O
    // fechamento trava com `for update`; aqui `for share` (o suprimento não espera outra venda) e, na sangria,
    // `for no key update` — duas sangrias juntas passam uma de cada vez, e a segunda enxerga a primeira no esperado.
    const sangria = dto.tipo === 'sangria';
    const valorCent = paraCentavos(dto.valor);
    // O mesmo movimento reenviado (FIN-R2-02 da auditoria de 29/11/2026): a resposta do suprimento de R$ 50 se perdeu, o
    // operador confirmou de novo e o caixa ficou com R$ 100. O id do lançamento nasce da chave da intenção (uma por diálogo
    // aberto na tela): o reenvio acha o primeiro e devolve "ok" sem lançar, auditar nem imprimir de novo. Dois suprimentos
    // de verdade do mesmo valor são dois diálogos — duas chaves.
    const idMovimento = chaveDaIntencao(dto.chave) ? uuidDeChave('caixa-movimento', tenantId, dto.chave) : null;
    // O tipo é conferido só na sangria NOVA (V149): a repetição de uma já gravada responde pela gravada, mesmo que o tipo tenha saído da
    // lista no meio.
    const [jaGravado] = sangria && idMovimento
      ? await this.db.select({ id: lancamentoCaixa.id }).from(lancamentoCaixa).where(and(eq(lancamentoCaixa.id, idMovimento), eq(lancamentoCaixa.tenantId, tenantId)))
      : [];
    const tipo = sangria && !jaGravado ? await this.tipoDaSangriaNova(tenantId, dto.tipoSangriaId, dto.descricao) : null;
    let repetido = false;
    // O que ficou gravado com esta chave quando ela se repete (FIN-R2-02, rodada 3): o mesmo diálogo confirmado de novo com
    // OUTRO valor ("50" perdeu a resposta, a pessoa corrigiu para "60") não é "já estava registrado" — é outra intenção.
    let gravado: unknown = null;
    let idGravado: string | null = null;
    // A data do movimento é a da LOJA do turno (FIN-R4-09): o instante de agora no fuso gravado da unidade. Antes ia pelo fuso da
    // operação (São Paulo) e a sangria das 23h30 de 30/11 em Manaus entrava em 01/12 — no dia e no mês seguintes.
    const dataDoMovimento = await this.dataNaLoja(tenantId, s.unidadeId ?? null);
    const esperadoNaGaveta = await this.db.transaction(async (tx: any) => {
      const trava: any = await tx.execute(
        sangria
          ? sql`select id from caixa_sessao where id = ${s.id} and status = 'aberta' for no key update`
          : sql`select id from caixa_sessao where id = ${s.id} and status = 'aberta' for share`,
      );
      if (!(trava.rows ?? trava).length) throw new BadRequestException('Nenhum caixa aberto.');
      // O dinheiro que o sistema espera na gaveta antes da sangria (a mesma conta do fechamento: abertura + dinheiro).
      let esperadoCent: number | null = null;
      if (sangria) {
        // O dinheiro pela chave de conferência (PDV-C-01): a venda do balcão grava "Dinheiro", não "dinheiro".
        const d: any = await tx.execute(sql`
          select forma, coalesce(sum(case when tipo = 'entrada' then valor else -valor end), 0) as mov
            from lancamento_caixa where sessao_id = ${s.id} group by forma`);
        const movDinheiro = (d.rows ?? d)
          .filter((x: any) => formaDoCaixa(x.forma) === 'dinheiro')
          .reduce((soma: number, x: any) => somarCentavos(soma, paraCentavos(x.mov)), 0);
        esperadoCent = somarCentavos(movDinheiro, paraCentavos(s.valorAbertura));
      }
      const gravou = await tx
        .insert(lancamentoCaixa)
        .values({
          ...(idMovimento ? { id: idMovimento } : {}),
          tenantId,
          unidadeId: s.unidadeId,
          sessaoId: s.id,
          tipo: dto.tipo === 'suprimento' ? 'entrada' : 'saida',
          valor: String(dto.valor),
          data: dataDoMovimento,
          categoria: dto.tipo,
          forma: 'dinheiro',
          descricao: dto.descricao,
          tipoSangriaId: tipo?.id ?? null,
          criadoPorId: atorId,
        })
        .onConflictDoNothing({ target: lancamentoCaixa.id })
        .returning({ id: lancamentoCaixa.id });
      idGravado = gravou[0]?.id ?? null;
      if (!gravou.length) {
        repetido = true;
        // Lido na mesma transação: o `on conflict do nothing` esperou o primeiro terminar, e esta leitura já o enxerga.
        [gravado] = await tx
          .select({
            valor: lancamentoCaixa.valor, tipo: lancamentoCaixa.tipo, sessaoId: lancamentoCaixa.sessaoId, descricao: lancamentoCaixa.descricao,
            tipoSangriaId: lancamentoCaixa.tipoSangriaId,
          })
          .from(lancamentoCaixa)
          .where(and(eq(lancamentoCaixa.id, idMovimento!), eq(lancamentoCaixa.tenantId, tenantId)));
      }
      return esperadoCent;
    });
    if (repetido) {
      // (Gravado dentro da transação: o TypeScript não acompanha a atribuição feita na função.)
      const original = gravado as { valor: string; tipo: string; sessaoId: string | null; descricao: string | null; tipoSangriaId: string | null } | null;
      // A repetição só é "a mesma" com o mesmo valor, o mesmo tipo e o mesmo turno. Divergiu: devolve o original e pede a
      // decisão explícita — a tela mostra o que foi gravado e oferece lançar OUTRO movimento (outra chave), nunca em silêncio.
      const mesmo =
        !!original &&
        paraCentavos(original.valor) === valorCent &&
        original.tipo === (dto.tipo === 'suprimento' ? 'entrada' : 'saida') &&
        original.sessaoId === s.id &&
        (original.tipoSangriaId ?? null) === (dto.tipoSangriaId || null);
      if (!mesmo) {
        const nome = dto.tipo === 'sangria' ? 'sangria' : 'suprimento';
        const tipoGravado = await this.nomeDoTipoDeSangria(tenantId, original?.tipoSangriaId ?? null);
        const outroTipo = !!original && paraCentavos(original.valor) === valorCent && (original.tipoSangriaId ?? null) !== (dto.tipoSangriaId || null);
        throw new ConflictException({
          message: original
            ? outroTipo
              ? `Esta sangria já foi registrada ${tipoGravado ? `como "${tipoGravado}"` : 'sem tipo'}. O tipo se corrige em Financeiro › Sangrias e gastos.`
              : `${nome === 'sangria' ? 'Esta sangria já foi registrada' : 'Este suprimento já foi registrado'} com ${formatarReais(paraCentavos(original.valor))}, não com ${formatarReais(valorCent)}. Confira o caixa antes de lançar mais.`
            : 'Esta operação já foi usada para outro lançamento. Feche a janela e faça de novo.',
          code: 'CAIXA_MOVIMENTO_DIVERGENTE',
          codigo: 'CAIXA_MOVIMENTO_DIVERGENTE',
          details: original
            ? { original: { tipo: original.tipo === 'entrada' ? 'suprimento' : 'sangria', valor: paraReais(paraCentavos(original.valor)), descricao: original.descricao ?? null, tipoDaSangria: tipoGravado, mesmoTurno: original.sessaoId === s.id } }
            : null,
        });
      }
      return { ok: true, repetido: true, comprovante: { enfileirados: 0, aviso: null } };
    }
    // Sangria acima do dinheiro esperado (C-04): entra (a contagem é cega — recusar diria ao operador quanto o sistema
    // espera), mas fica marcada na auditoria com o esperado, para o gestor achar o erro de digitação antes do fechamento.
    const acimaDoEsperado = esperadoNaGaveta != null && valorCent > esperadoNaGaveta;
    if (acimaDoEsperado)
      this.logger.warn(`caixa ${s.id}: sangria acima do dinheiro esperado na gaveta`);
    // Toda sangria e suprimento na auditoria, com quem liberou quando o perfil pediu a senha.
    await this.auditoria.registrar({
      tenantId,
      unidadeId: s.unidadeId ?? null,
      atorId,
      atorPerfil,
      tipo: 'caixa',
      acao: dto.tipo,
      entidadeTipo: 'caixa_sessao',
      entidadeId: s.id,
      detalhe: {
        // O lançamento desta linha: Relatórios › Turnos lê daqui quem liberou cada um (`common/movimentos-do-turno.ts`).
        lancamentoId: idGravado,
        valor: Number(dto.valor),
        motivo: dto.descricao ?? null,
        ...(tipo ? { tipoDaSangria: tipo.nome, tipoSangriaId: tipo.id } : {}),
        ...(liberou ? { autorizadoPor: liberou.nome, autorizadoPorId: liberou.id } : {}),
        ...(esperadoNaGaveta != null ? { esperadoNaGaveta: paraReais(esperadoNaGaveta), acimaDoEsperado } : {}),
      },
      origem: 'web',
    });
    // Comprovante de sangria/suprimento (Fase 3). A falha não desfaz a operação, mas volta na resposta (antes era
    // engolida em silêncio): a tela avisa que o papel não saiu.
    let comprovante: { enfileirados: number; aviso: string | null };
    try {
      const { operador, terminal } = await this.dadosOperadorTerminal(atorId, dto.terminalId);
      comprovante = await this.producao.imprimirCupomCaixa(
        tenantId,
        s.unidadeId,
        dto.terminalId ?? null,
        dto.tipo,
        {
          tipoMovimento: dto.tipo === 'sangria' ? 'SANGRIA' : 'SUPRIMENTO',
          valorMovimento: Number(dto.valor),
          motivo: motivoDaSangria(tipo?.nome, dto.descricao),
          operador,
          terminal,
          turno: (s as any).turnoNumero,
          autorizadoPor: liberou?.nome,
        },
        null,
        // A sangria e o suprimento do caixa do delivery saem NO DELIVERY (pedido do dono, 26/12/2026; ERR-2023): iam para a lista
        // do "Caixa do delivery", que a loja pôs no balcão para o cancelamento e o fechamento.
        { documento: s.origem === 'delivery' ? 'sangria_delivery' : undefined },
      );
    } catch (e: any) {
      this.logger.warn(`caixa ${s.id}: o comprovante de ${dto.tipo} não saiu (${e?.message ?? e})`);
      comprovante = { enfileirados: 0, aviso: `O comprovante de ${dto.tipo} não foi impresso.` };
    }
    return { ok: true, comprovante };
  }

  /** A data de agora no fuso gravado da loja (FIN-R4-09); sem loja (ou loja de outra empresa), o fuso da operação. */
  private async dataNaLoja(tenantId: string, unidadeId: string | null, db: any = this.db): Promise<string> {
    if (!unidadeId) return hojeISO();
    // Dentro de uma transação, pelo `tx` dela (V136): o pool não é pedido de novo com a conexão da transação presa.
    const [u] = await db
      .select({ timezone: unidade.timezone })
      .from(unidade)
      .where(and(eq(unidade.id, unidadeId), eq(unidade.tenantId, tenantId)));
    return dataNoFusoDaLoja(new Date(), u?.timezone ?? null);
  }

  // Turno é do operador que abriu: só ele fecha/movimenta (gerente+ faz override).
  private exigeDonoDoTurno(s: any, atorId: string, atorPerfil: string) {
    const gestor = atorPerfil === 'gerente' || atorPerfil === 'presidente';
    if (s.abertaPorId && s.abertaPorId !== atorId && !gestor) {
      throw new ForbiddenException(
        'Este turno é de outro operador. Só quem abriu (ou um gerente) pode movimentar/fechar.',
      );
    }
  }

  // ===== Pendências do turno (pedidos ainda não baixados na hora de fechar) =====
  // O que a tela de fechar mostra ANTES da contagem: as entregas (turno do delivery) ou as
  // retiradas (turno do balcão) que ainda não foram concluídas nem canceladas.
  // A loja das pendências de um turno. O caixa do DELIVERY é um para a empresa inteira (`abrirSessao`, `sessaoAberta`):
  // quem o fecha responde pelas entregas de TODAS as lojas, então a lista, a baixa e a trava do fechamento olham a empresa
  // (C-03 da revisão de 24/11/2026 — antes, a entrega pendente de outra loja ficava fora). O do balcão é do terminal: a loja.
  private lojaDasPendencias(escopo: 'delivery' | 'pdv', unidadeAtual: string | null): string | null {
    return escopo === 'delivery' ? null : unidadeAtual;
  }

  async pendenciasDoTurno(tenantId: string, unidadeAtual: string | null, origem: string | undefined, atorPerfil: string) {
    const escopo = escopoDoTurno(origem);
    const loja = this.lojaDasPendencias(escopo, unidadeAtual);
    const [p, agendados] = await Promise.all([
      pendenciasDoTurno(this.db, tenantId, loja, escopo),
      // G8 (mig 455): no turno do delivery, os pedidos agendados para depois — a tela pergunta um por um.
      escopo === 'delivery' ? agendadosParaDepois(this.db, tenantId, loja) : Promise.resolve([]),
    ]);
    return {
      ...p,
      agendados,
      // delivery: pendência barra o fechamento; balcão: só avisa.
      bloqueia: escopo === 'delivery' && p.total > 0,
      // quem pode fechar o delivery justificando e quem pode baixar as antigas.
      gestor: gerenteOuPresidente(atorPerfil),
      justificativaMinima: JUSTIFICATIVA_MINIMA,
    };
  }

  // Baixa administrativa das pendências antigas (ver `pendencias-turno.ts`): um clique do
  // gerente/presidente, auditado. Não mexe em estoque, caixa nem canal; o pedido cancelado (nunca aceito) devolve ao
  // cliente o cashback e os pontos, como todo cancelamento (o delivery estorna, pelo evento).
  async baixarPendenciasAntigas(tenantId: string, atorId: string, atorPerfil: string, unidadeAtual: string | null, origem: string | undefined) {
    if (!gerenteOuPresidente(atorPerfil)) throw new ForbiddenException('Só gerente ou presidente baixa as pendências antigas.');
    const escopo = escopoDoTurno(origem);
    const r = await baixarPendenciasAntigas(this.db, tenantId, this.lojaDasPendencias(escopo, unidadeAtual), escopo);
    if (r.canceladosComCliente.length) this.events?.emit(EVENTO_CANCELADOS_NA_BAIXA, { tenantId, pedidos: r.canceladosComCliente });
    if (r.concluidos + r.cancelados > 0) {
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'delivery',
        acao: 'baixou_pendencias_antigas',
        entidadeTipo: 'pedido_externo',
        unidadeId: unidadeAtual,
        detalhe: {
          escopo,
          concluidos: r.concluidos,
          cancelados: r.cancelados,
          porCanal: r.porCanal,
          // a lista inteira não cabe no registro quando são centenas: os 200 primeiros e a contagem
          pedidos: r.ids.slice(0, 200),
          semEfeitos: 'não baixou estoque, não lançou no caixa, não avisou canal nem cliente; o cancelado devolveu cashback e pontos',
        },
      });
    }
    return { concluidos: r.concluidos, cancelados: r.cancelados, porCanal: r.porCanal, pendencias: await this.pendenciasDoTurno(tenantId, unidadeAtual, origem, atorPerfil) };
  }

  // Fechamento CEGO por forma: recebe o CONTADO por forma (o operador não vê o
  // esperado); calcula esperado e diferença por forma (dinheiro inclui a abertura
  // e sangrias/suprimentos) e devolve o comparativo. Diferença acima do limite da
  // unidade gera ocorrência automática + auditoria.
  async fecharSessao(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: {
      valorInformado?: number; // legado (dinheiro) — compat
      /** Contado por forma; a forma em branco (`null`, vazia ou ausente) fica NÃO CONFERIDA — nunca vira zero. */
      valoresInformados?: Record<string, number | string | null>;
      /** As formas que a pessoa escolheu fechar sem contar ("Fechar sem contar Cartão e Pix"), pela chave da forma. */
      fecharSemContar?: string[];
      /** Quem fecha contou a maquininha num total só (FT-2): o contado traz a chave `maquininha` no lugar de cartão, Pix e vale. */
      maquininhaJunta?: boolean;
      obs?: string;
      origem?: string;
      terminalId?: string | null;
      /** Loja selecionada por quem fecha (o caixa do delivery é da empresa; os pedidos são da loja). */
      unidadeAtual?: string | null;
      /** Só gerente/presidente: o motivo de fechar o turno do delivery com entrega pendente. */
      justificativaPendencias?: string;
      /** G8 (mig 455): os pedidos agendados para depois que a pessoa decidiu manter (os ids). */
      agendadosMantidos?: string[];
      /** O turno que a tela mostrou ao contar (PDV-C-03): a contagem só fecha ESTE turno. */
      sessaoId?: string | null;
    },
  ) {
    const s = await this.sessaoAberta(
      tenantId,
      dto.origem === 'delivery' ? 'delivery' : 'pdv',
      dto.terminalId,
    );
    // A contagem é do turno que a tela mostrou (PDV-C-03 da revisão de 25/11/2026): a confirmação atrasada de outra aba,
    // chegando depois de o turno A fechar e o B abrir, fechava o B com a contagem do A. Agora ela é recusada e o B segue aberto.
    if (dto.sessaoId && (!s || s.id !== dto.sessaoId))
      throw new ConflictException({ message: 'Este turno já foi fechado. Atualize a tela para ver o turno aberto agora.', code: 'CAIXA_JA_FECHADO', codigo: 'CAIXA_JA_FECHADO' });
    if (!s) throw new BadRequestException('Nenhum caixa aberto.');
    // Chamada sem os valores contados (corpo vazio/malformado) FECHAVA o caixa como se tivessem
    // contado R$ 0 — reproduzido (set/2026): diferença de −R$ 283,40 registrada. O PDV sempre
    // manda `valoresInformados` (mesmo vazio, no fechamento sem contagem).
    if (dto?.valoresInformados == null && dto?.valorInformado == null)
      throw new BadRequestException('Informe os valores contados (valoresInformados).');
    // EM BRANCO NÃO É ZERO (frente do caixa, 22/12/2026): o contado de cada forma é conferido antes de qualquer gravação (V86)
    // e a forma em branco fica `null` — não conferida. Antes o branco virava R$ 0,00 e o fechamento registrava como falta todo
    // o esperado dela (o Pix de R$ 574 da loja-piloto, o turno de R$ 7.341 com tudo em branco). Texto que não é número: 400.
    const contados = contadosDoFechamento(dto.valoresInformados, dto.valorInformado);
    const semContarPedidas = formasSemContarEscolhidas(dto.fecharSemContar);
    if (Object.keys(contados).some(naoEntraNoCaixa))
      throw new BadRequestException('O Pix transferido não entra na contagem do turno: ele foi direto para a conta do dono.');
    const maquininhaJunta = dto.maquininhaJunta === undefined ? false : exigirBooleano(dto.maquininhaJunta, 'maquininhaJunta');
    this.exigeDonoDoTurno(s, atorId, atorPerfil);
    // Um total só da maquininha (FT-2): o que entra nele é decidido pelo cadastro, e o total ao lado de uma das formas dele é recusado
    // aqui, antes de travar o caixa.
    const passaNela = maquininhaJunta ? this.quaisPassamNaMaquininha(await this.formasDoCadastro(tenantId)) : null;
    if (passaNela) juntarMaquininha({}, contados, passaNela);
    // Cada forma escolhida sem contar é DO TURNO (revisão de 22/12/2026, V74): as que a contagem pede (com as que já entraram nele)
    // e as do próprio contado — conferida pela forma, não pelo tamanho do nome (o teto de 60 letras recusava a forma de nome
    // longo do cadastro). A leitura só acontece quando há escolha; a recusa vem antes de qualquer gravação.
    const semContarEscolhidas = semContarPedidas.length
      ? formasSemContarDoTurno(semContarPedidas, [
          ...(await this.formasParaContar(tenantId, s.id)).map((f) => f.chave),
          ...Object.keys(contados),
        ]).filter((chave) => !passaNela || chave === MAQUININHA || !passaNela(chave))
      : [];

    // Turno do DELIVERY só fecha sem entrega pendente (decisão do dono, 02/10/2026). O operador é
    // barrado; gerente e presidente podem fechar mesmo assim ESCREVENDO o motivo, que vai para a
    // auditoria — sem isso, um pedido preso deixaria o caixa aberto para sempre. O balcão não é
    // barrado aqui: lá a tela só avisa das retiradas pendentes antes de fechar.
    // A conferência das pendências e dos agendados roda DENTRO da transação do fechamento, depois da trava do caixa
    // (FIN-R2-15 da auditoria de 29/11/2026): antes ela vinha antes da transação, e a entrega confirmada no meio (outra loja
    // da empresa, outro aparelho) passava — o turno do delivery fechava com uma entrega pendente e sem justificativa. O
    // pedido que confirma DEPOIS desta conferência é do turno seguinte: ele aparece como pendência no próximo fechamento.
    const conferirPendenciasDoDelivery = async (db: any) => {
    let fechouComPendencias: { total: number; justificativa: string; pedidos: string[] } | null = null;
    if (s.origem === 'delivery') {
      const pend = await pendenciasDoTurno(db, tenantId, this.lojaDasPendencias('delivery', dto.unidadeAtual ?? null), 'delivery');
      if (pend.total > 0) {
        const n = pend.total === 1 ? 'Há 1 entrega pendente' : `Há ${pend.total} entregas pendentes`;
        if (!gerenteOuPresidente(atorPerfil))
          throw new ConflictException({
            message: `${n}. Conclua ou cancele os pedidos antes de fechar o turno do delivery — ou chame um gerente.`,
            codigo: 'PENDENCIAS_DO_TURNO',
            total: pend.total,
          });
        const justificativa = String(dto.justificativaPendencias ?? '').replace(/\s+/g, ' ').trim();
        if (justificativa.length < JUSTIFICATIVA_MINIMA)
          throw new ConflictException({
            message: `${n}. Para fechar mesmo assim, escreva o motivo (pelo menos ${JUSTIFICATIVA_MINIMA} letras).`,
            codigo: 'PENDENCIAS_DO_TURNO_JUSTIFICAR',
            total: pend.total,
          });
        fechouComPendencias = { total: pend.total, justificativa: justificativa.slice(0, 300), pedidos: pend.itens.slice(0, 50).map((p) => p.id) };
      }
      // G8 (mig 455): os pedidos AGENDADOS para depois — o turno não fecha sem a resposta de cada um. "Manter" vem na lista
      // `agendadosMantidos`; mudar o horário ou cancelar tira o pedido da lista antes. Vale para todos (é uma pergunta,
      // não uma pendência a justificar).
      // TODOS: com mais de 100 agendados, o corte da tela deixava o 101º passar sem resposta (C-03, 2ª volta).
      const agendados = await agendadosParaDepois(db, tenantId, this.lojaDasPendencias('delivery', dto.unidadeAtual ?? null), new Date(), TODOS_OS_AGENDADOS);
      const mantidos = new Set(Array.isArray(dto.agendadosMantidos) ? dto.agendadosMantidos.map(String) : []);
      const faltam = agendados.filter((a) => !mantidos.has(a.id));
      if (faltam.length)
        throw new ConflictException({
          message:
            faltam.length === 1
              ? 'Há 1 pedido agendado para depois. Diga se ele fica (manter), muda de horário ou é cancelado antes de fechar o turno.'
              : `Há ${faltam.length} pedidos agendados para depois. Diga se cada um fica (manter), muda de horário ou é cancelado antes de fechar o turno.`,
          codigo: 'AGENDADOS_DO_TURNO',
          agendados: faltam,
        });
    }
    return fechouComPendencias;
    };

    // Esperado por forma = movimentos (entrada − saída) da sessão agrupados por
    // forma; sangrias/suprimentos já são lançamentos, então entram naturalmente.
    // A abertura conta como dinheiro (gaveta).
    // TUDO com o caixa travado (C-01 e C-02 da revisão de 24/11/2026). `for update` espera as vendas, sangrias e
    // recebimentos que estão gravando neste caixa (eles o travam com `for share`/`for key share`) e faz os que chegarem
    // depois esperarem o fechamento terminar — aí eles releem, veem "fechada" e recusam. Antes, a soma vinha de uma
    // leitura solta: o lançamento gravado no meio ficava fora do esperado (e dentro de um caixa já fechado), e dois
    // fechamentos juntos gravavam os dois, valendo a contagem do último, com duas auditorias e dois comprovantes.
    const limiteCent = await this.limiteDiferenca(tenantId, s.unidadeId);
    const fechou = await this.db.transaction(async (tx: any) => {
      const trava: any = await tx.execute(sql`select id from caixa_sessao where id = ${s.id} and status = 'aberta' for update`);
      if (!(trava.rows ?? trava).length)
        throw new ConflictException({ message: 'Este caixa acabou de ser fechado (outro fechamento terminou antes).', code: 'CAIXA_JA_FECHADO', codigo: 'CAIXA_JA_FECHADO' });
      const fechouComPendencias = await conferirPendenciasDoDelivery(tx);
      // A apuração do turno é a de `common/apuracao-do-caixa.ts` — a mesma que o cupom do turno em Relatórios mostra
      // (REL-R1-02): entrada − saída por forma, pela chave de conferência ("Dinheiro" e "dinheiro" são a mesma linha,
      // PDV-C-01), com a abertura no dinheiro.
      const movimento = await lerMovimentoDaSessao(tx, tenantId, s.id);
      const porForma = esperadoPorFormaDaSessao(movimento, s.valorAbertura);
      // Contada num total só, a maquininha se compara com o esperado de todas as formas dela juntas (FT-2).
      const junta = passaNela ? juntarMaquininha(porForma, contados, passaNela) : null;
      const espCent = junta?.esperado ?? porForma;
      const foraDoCaixa = foraDoCaixaDaSessao(movimento);
      // A forma em branco é NÃO CONFERIDA (frente do caixa, 22/12/2026): o contado e a diferença dela são `null`, ela fica fora
      // da diferença do turno e da ocorrência, e o fechamento diz quais ficaram assim (`naoConferidas`). A escolhida sem contar
      // na tela também entra na lista (mesmo sem esperado), para o registro dizer o que a pessoa decidiu.
      const ap = apurarFechamento(espCent, junta?.contados ?? contados, semContarEscolhidas);
      const formas = ap.formas.map((f) => f.chave);
      const esperadoPorForma: Record<string, number> = {};
      const informadoPorForma: Record<string, number | null> = {};
      const diferencaPorForma: Record<string, number | null> = {};
      for (const f of ap.formas) {
        esperadoPorForma[f.chave] = paraReais(f.esperado);
        informadoPorForma[f.chave] = f.contado === null ? null : paraReais(f.contado);
        diferencaPorForma[f.chave] = f.diferenca === null ? null : paraReais(f.diferenca);
      }
      // O esperado do turno é o de TODAS as formas; o contado e a diferença, só os das formas contadas — a forma não conferida
      // aparece à parte, com o esperado dela, e nunca como falta.
      const esperado = paraReais(ap.esperadoTotal);
      const esperadoContado = paraReais(ap.esperadoContado);
      const informado = paraReais(ap.contado);
      const diferenca = paraReais(ap.diferenca);
      // O TOTAL DECIDE (FT-7, regra do dono de 27/12/2026: "o importante é essa soma bater a soma das vendas… sem diferença"): a ocorrência
      // só nasce quando a soma de tudo o que foi contado passa do limite. O dinheiro que falta numa forma e sobra em outra não sumiu.
      const excedeu = Math.abs(ap.diferenca) > limiteCent;
      // Falta numa forma e a mesma sobra em outra (FT-4): a venda foi registrada numa e paga na outra. A tela explica e a auditoria guarda.
      const troca = trocaEntreFormas(ap.formas, limiteCent);
      const conta = contaDoCaixa(movimento, s.valorAbertura);
      const naoConferidas = ap.naoConferidas.map((f) => ({ chave: f.chave, rotulo: f.rotulo, esperado: paraReais(f.esperado) }));
      const recebidosOutroDia = await lerRecebimentosDeOutroDia(tx, tenantId, s.id);
      const dinheiro = ap.formas.find((f) => f.chave === 'dinheiro');

      const [row] = await tx
        .update(caixaSessao)
        .set({
          status: 'fechada',
          // Colunas legadas guardam o DINHEIRO (gaveta); o detalhe fica nos jsonb. O dinheiro em branco fica sem contado e sem
          // diferença (`null`), nunca R$ 0,00.
          valorInformado: dinheiro?.contado == null ? null : paraReais(dinheiro.contado).toFixed(2),
          valorEsperado: paraReais(dinheiro?.esperado ?? 0).toFixed(2),
          diferenca: dinheiro?.diferenca == null ? null : paraReais(dinheiro.diferenca).toFixed(2),
          valoresInformados: informadoPorForma,
          esperadoPorForma,
          diferencaPorForma,
          fechadaEm: new Date(),
          fechadaPorId: atorId,
          obs: dto.obs,
        })
        .where(and(eq(caixaSessao.id, s.id), eq(caixaSessao.status, 'aberta')))
        .returning();
      if (!row)
        throw new ConflictException({ message: 'Este caixa acabou de ser fechado (outro fechamento terminou antes).', code: 'CAIXA_JA_FECHADO', codigo: 'CAIXA_JA_FECHADO' });
      // A ocorrência da diferença acima do limite nasce JUNTO com o fechamento, num ponto de salvamento da mesma transação
      // (FIN-R2-16 da auditoria de 29/11/2026): antes ela era gravada depois, com a falha engolida, e a tela dizia
      // "ocorrência registrada para a gestão" sem ocorrência nenhuma. A falha dela não desfaz o fechamento (a contagem já foi
      // feita): a resposta diz `ocorrenciaRegistrada: false` e a tela avisa. O id nasce do turno — uma ocorrência por turno.
      let ocorrenciaRegistrada: boolean | null = null;
      if (excedeu) {
        try {
          await tx.transaction(async (sp: any) =>
            this.gerarOcorrenciaDiferenca(sp, tenantId, atorId, s.id, {
              esperado: esperadoContado, informado, diferenca, diferencaPorForma, limite: paraReais(limiteCent),
              naoConferidas: naoConferidas.map((f) => f.rotulo),
            }),
          );
          ocorrenciaRegistrada = true;
        } catch (e: any) {
          ocorrenciaRegistrada = false;
          this.logger.error(`caixa ${s.id}: a ocorrência da diferença de caixa não foi gravada (${e?.code ?? ''} ${e?.message ?? e})`);
        }
      }
      return {
        row, ap, formas, esperadoPorForma, informadoPorForma, diferencaPorForma, esperado, esperadoContado, informado, diferenca, excedeu,
        fechouComPendencias, ocorrenciaRegistrada, naoConferidas, recebidosOutroDia, conta,
        juntasNaMaquininha: junta?.juntas ?? null,
        foraDoCaixa: foraDoCaixa.map((x) => ({ chave: x.chave, rotulo: rotuloDaFormaDoCaixa(x.chave), vendas: x.vendas, valor: paraReais(x.valor) })),
        troca: troca && {
          registradoEm: rotuloDaFormaDoCaixa(troca.registradoEm),
          pagoEm: rotuloDaFormaDoCaixa(troca.pagoEm),
          valor: paraReais(troca.valor),
        },
      };
    });
    const {
      row, ap, formas, esperadoPorForma, informadoPorForma, diferencaPorForma, esperado, esperadoContado, informado, diferenca, excedeu,
      fechouComPendencias, ocorrenciaRegistrada, naoConferidas, recebidosOutroDia, conta, juntasNaMaquininha, foraDoCaixa, troca,
    } = fechou;

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'financeiro',
      acao: 'fechou_caixa',
      unidadeId: s.unidadeId,
      entidadeTipo: 'caixa_sessao',
      entidadeId: s.id,
      detalhe: {
        esperado, esperadoContado, informado, diferenca, esperadoPorForma, informadoPorForma, diferencaPorForma,
        naoConferidas: naoConferidas.map((f) => f.chave),
        recebidosOutroDia: { pedidos: recebidosOutroDia.pedidos, valor: paraReais(recebidosOutroDia.valor) },
        ...(juntasNaMaquininha ? { juntasNaMaquininha } : {}),
        ...(foraDoCaixa.length ? { foraDoCaixa } : {}),
        ...(troca ? { trocaEntreFormas: troca } : {}),
      },
    });
    // A FORMA FECHADA SEM CONTAR na trilha, à parte (frente do caixa, 22/12/2026): quais, com o esperado de cada uma, e se a
    // pessoa ESCOLHEU fechar assim na tela ("Fechar sem contar …") ou se o pedido chegou sem a escolha (a tela antiga, o
    // Mister). Append-only, depois do commit, como o `fechou_caixa`.
    if (naoConferidas.length) {
      const escolhidas = new Set(semContarEscolhidas);
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'fechou_caixa_sem_contar',
        unidadeId: s.unidadeId,
        entidadeTipo: 'caixa_sessao',
        entidadeId: s.id,
        detalhe: {
          formas: naoConferidas,
          escolhaExplicita: naoConferidas.every((f) => escolhidas.has(f.chave)),
          origem: s.origem,
          terminalId: s.terminalId ?? null,
          turno: s.turnoNumero ?? null,
        },
      });
    }
    if (fechouComPendencias) {
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'financeiro',
        acao: 'fechou_turno_com_pendencias',
        entidadeTipo: 'caixa_sessao',
        entidadeId: s.id,
        detalhe: fechouComPendencias,
      });
    }

    // Cupom de fechamento (Fase 3). A falha não desfaz o fechamento, mas volta na resposta (pedido do dono, 22/12/2026: o
    // comprovante do fechamento não saiu e ninguém soube — era um `catch {}` mudo, o defeito do ERR-289): a tela avisa.
    let comprovante: { enfileirados: number; aviso: string | null };
    try {
      const { operador, terminal } = await this.dadosOperadorTerminal(atorId, dto.terminalId);
      // As sangrias do turno por tipo (SG-1): quem confere o papel vê para onde foi o dinheiro.
      const porTipo: any = await this.db.execute(sql`
        select ts.nome, count(*)::int as n, sum(l.valor) as valor
          from lancamento_caixa l ${juntarTipoDaSangria('l')}
         where l.tenant_id = ${tenantId} and l.sessao_id = ${s.id} and l.categoria = 'sangria'
         group by ts.id, ts.nome, ts.ordem
         order by ts.ordem nulls last, ts.nome`);
      const sangriasPorTipo = (porTipo.rows ?? porTipo).map((x: any) => ({ nome: x.nome ?? 'Sem tipo', vezes: Number(x.n), valor: Number(x.valor) }));
      // O PAPEL DO FECHAMENTO POR FORMA (frente do caixa, 22/12/2026): antes saía só o esperado de cada forma e o total — a
      // diferença da loja-piloto não dizia que o cartão tinha sobrado, o dinheiro faltado e o Pix ficado sem contar.
      // Agora cada forma traz o esperado, o contado e a diferença, e a forma em branco sai "NAO CONFERIDO". É o mesmo
      // comparativo que a tela de resultado mostra a quem fecha, só deste turno (V48): nenhum dado de outra loja ou turno.
      comprovante = await this.producao.imprimirCupomCaixa(
        tenantId,
        s.unidadeId,
        dto.terminalId ?? null,
        'fechamento',
        {
          tipoMovimento: 'FECHAMENTO DE CAIXA',
          operador,
          terminal,
          turno: (s as any).turnoNumero,
          aberturaValor: Number(s.valorAbertura),
          porForma: ap.formas.map(emReais),
          resultado: resultadoDoFechamento(ap),
          vendasTotal: paraReais(conta.vendas),
          outrasSaidasTotal: conta.outrasSaidas ? paraReais(-conta.outrasSaidas) : null,
          sangriasTotal: paraReais(-conta.sangrias),
          sangriasPorTipo: sangriasPorTipo.some((x: any) => x.nome !== 'Sem tipo') ? sangriasPorTipo : [],
          suprimentosTotal: paraReais(conta.suprimentos),
          esperado: esperadoContado,
          informado,
          diferenca,
          naoConferidoValor: naoConferidas.length ? paraReais(ap.esperadoTotal - ap.esperadoContado) : null,
          recebidosOutroDia: recebidosOutroDia.pedidos
            ? { pedidos: recebidosOutroDia.pedidos, valor: paraReais(recebidosOutroDia.valor) }
            : null,
          foraDoCaixa,
        },
        null,
        // O caixa do delivery tem o lugar dele em "Onde cada documento sai" (pedido do dono, 22/12/2026).
        { documento: s.origem === 'delivery' ? 'caixa_delivery' : undefined },
      );
    } catch (e: any) {
      this.logger.warn(`caixa ${s.id}: o comprovante do fechamento não saiu (${e?.message ?? e})`);
      comprovante = { enfileirados: 0, aviso: 'O comprovante do fechamento não foi impresso.' };
    }

    return {
      comprovante,
      esperado, esperadoContado, informado, diferenca,
      // A conta do turno (FT-7): abertura + vendas + suprimentos − sangrias = o que tinha de ter. Saída e sangria vêm negativas.
      conta: {
        abertura: paraReais(conta.abertura), vendas: paraReais(conta.vendas), suprimentos: paraReais(conta.suprimentos),
        sangrias: paraReais(conta.sangrias), outrasSaidas: paraReais(conta.outrasSaidas),
      },
      esperadoPorForma, informadoPorForma, diferencaPorForma,
      // A forma em branco (frente do caixa, 22/12/2026): quais ficaram sem contar, com o esperado de cada uma.
      naoConferidas,
      // Os pedidos de dias anteriores recebidos neste turno (quantos e quanto entrou por eles).
      recebidosOutroDia: { pedidos: recebidosOutroDia.pedidos, valor: paraReais(recebidosOutroDia.valor) },
      // O que não entra na conta (o Pix transferido, PX-1) e a venda registrada numa forma e paga em outra (FT-4).
      foraDoCaixa,
      trocaEntreFormas: troca,
      formas, alertou: excedeu, limite: paraReais(limiteCent),
      // A tela só diz "ocorrência registrada" com `true` (null = não precisou: a diferença ficou no limite).
      ocorrenciaRegistrada,
      sessao: row,
    };
  }

  // Limite de diferença (em centavos) da unidade; default R$ 5,00.
  private async limiteDiferenca(tenantId: string, unidadeId: string | null) {
    if (!unidadeId) return paraCentavos(5);
    const [u] = await this.db
      .select({ limite: unidade.limiteDiferencaCaixa })
      .from(unidade)
      .where(and(eq(unidade.id, unidadeId), eq(unidade.tenantId, tenantId)));
    return paraCentavos(u?.limite ?? 5);
  }

  // Ocorrência automática para diferença de caixa acima do limite (get-or-create
  // de um tipo de sistema "Diferença de caixa").
  // O sinal é 'negativa' (o tipo `sinal_ocorrencia` do banco, mig 006, é 'positiva' | 'negativa'): gravava 'negativo', o
  // banco recusava SEMPRE e o erro era engolido — nenhuma ocorrência de diferença de caixa existia na produção em 29/11/2026
  // (achado ao provar o FIN-R2-16). O schema do Drizzle tipa a coluna como texto, então só o banco pega o valor errado.
  private async gerarOcorrenciaDiferenca(
    db: any,
    tenantId: string,
    atorId: string,
    sessaoId: string,
    info: {
      esperado: number;
      informado: number;
      diferenca: number;
      diferencaPorForma: Record<string, number | null>;
      limite: number;
      /** As formas que ficaram sem contar (o rótulo): a ocorrência diz quais, sem tratá-las como falta. */
      naoConferidas?: string[];
    },
  ) {
    let [tipo] = await db
      .select()
      .from(tipoOcorrencia)
      .where(and(eq(tipoOcorrencia.tenantId, tenantId), eq(tipoOcorrencia.nome, 'Diferença de caixa')));
    if (!tipo) {
      [tipo] = await db
        .insert(tipoOcorrencia)
        .values({ tenantId, nome: 'Diferença de caixa', sinal: 'negativa' })
        .returning();
    }
    const detalhe = Object.entries(info.diferencaPorForma)
      .filter(([, v]) => v !== null && Math.abs(Number(v)) > 0.001)
      .map(([f, v]) => `${f}: ${Number(v) >= 0 ? '+' : ''}R$ ${Number(v).toFixed(2)}`)
      .join(' · ');
    const semContar = info.naoConferidas?.length ? ` Não conferido: ${info.naoConferidas.join(', ')}.` : '';
    await db.insert(ocorrencia).values({
      id: uuidDeChave('ocorrencia-diferenca-caixa', tenantId, sessaoId),
      tenantId,
      colaboradorId: atorId,
      data: hojeISO(),
      tipoId: tipo.id,
      autorId: atorId,
      sinal: 'negativa',
      gravidade: Math.abs(info.diferenca) > info.limite * 2 ? 'grave' : 'leve',
      descricao:
        `Diferença no fechamento de caixa: total R$ ${info.diferenca.toFixed(2)} ` +
        `(esperado R$ ${info.esperado.toFixed(2)}, contado R$ ${info.informado.toFixed(2)}).` +
        (detalhe ? ` ${detalhe}` : '') +
        semContar,
      setorId: null,
    }).onConflictDoNothing({ target: ocorrencia.id });
  }

  // Relatório de fechamentos (gerente/presidente): sessões fechadas com operador e
  // diferenças, mais recentes primeiro. Filtro opcional por período (fechadaEm).
  // `comVendas`: o faturamento de cada turno, SÓ para o presidente (pedido do dono, 29/12/2026) — o gerente não recebe o campo.
  async fechamentos(tenantId: string, inicio?: string, fim?: string, atual: string | null = null, comVendas = false) {
    const cond = [eq(caixaSessao.tenantId, tenantId), eq(caixaSessao.status, 'fechada')];
    const cu = condUnidade(caixaSessao.unidadeId, atual);
    if (cu) cond.push(cu);
    // O dia da operação (fuso da loja) até o último microssegundo — como os relatórios (G-02, ERR-120): antes o texto cru
    // era lido no fuso da sessão do banco (UTC na nuvem) e o corte em 23:59:59 perdia o fim do dia.
    if (inicio) cond.push(sql`${caixaSessao.fechadaEm} >= ${instanteDe(`${inicio.slice(0, 10)} 00:00:00`)}`);
    if (fim) cond.push(sql`${caixaSessao.fechadaEm} <= ${instanteDe(`${fim.slice(0, 10)} 23:59:59.999999`)}`);
    const linhas = await this.db
      .select({
        id: caixaSessao.id,
        origem: caixaSessao.origem,
        turnoNumero: caixaSessao.turnoNumero,
        abertaEm: caixaSessao.abertaEm,
        fechadaEm: caixaSessao.fechadaEm,
        valorAbertura: caixaSessao.valorAbertura,
        valorEsperado: caixaSessao.valorEsperado,
        valorInformado: caixaSessao.valorInformado,
        diferenca: caixaSessao.diferenca,
        valoresInformados: caixaSessao.valoresInformados,
        esperadoPorForma: caixaSessao.esperadoPorForma,
        diferencaPorForma: caixaSessao.diferencaPorForma,
        operador: colaborador.nome,
        obs: caixaSessao.obs,
      })
      .from(caixaSessao)
      .leftJoin(colaborador, eq(colaborador.id, caixaSessao.fechadaPorId))
      .where(and(...cond))
      .orderBy(desc(caixaSessao.fechadaEm))
      .limit(300);
    const fora = await lerForaDoCaixaDasSessoes(this.db, tenantId, linhas.map((l) => l.id));
    const vendas = new Map((comVendas ? await resumoDasVendasDosTurnos(this.db, tenantId, linhas.map((l) => l.id)) : []).map((v) => [v.sessaoId, v]));
    // A leitura do turno em que o Cartão contado parece ser o total da maquininha (FT-5): só explica, o fechamento gravado não muda.
    return linhas.map(({ valoresInformados, ...f }) => {
      const l = lerCartaoComoMaquininha(valoresInformados, f.esperadoPorForma);
      return {
        ...f,
        ...(comVendas ? { vendasDoTurno: vendas.get(f.id) } : {}),
        foraDoCaixa: (fora.get(f.id) ?? []).map((x) => ({ chave: x.chave, rotulo: rotuloDaFormaDoCaixa(x.chave), vendas: x.vendas, valor: paraReais(x.valor) })),
        leitura: l && {
          juntas: l.juntas.map(rotuloDaFormaDoCaixa),
          contado: paraReais(l.contado),
          esperadoSoCartao: paraReais(l.esperadoSoCartao),
          esperadoJunto: paraReais(l.esperadoJunto),
          diferenca: paraReais(l.diferenca),
          diferencaDaMaquininha: paraReais(l.diferencaDaMaquininha),
          diferencaDasOutras: paraReais(l.diferencaDasOutras),
        },
      };
    });
  }

  // As vendas de um turno, uma a uma (só o presidente, na tela Relatórios › Turnos). O papel do fechamento não traz esta lista
  // nem o total dela: quem fecha o caixa continua contando sem ver o que a loja vendeu.
  async vendasDoTurno(tenantId: string, sessaoId: string, atual: string | null) {
    return { vendas: await vendasDoTurno(this.db, tenantId, await this.turnoDaLoja(tenantId, sessaoId, atual)) };
  }

  // As sangrias e os suprimentos de um turno, com o motivo e quem deu a permissão (pedido do dono, 31/12/2026).
  async movimentosDoTurno(tenantId: string, sessaoId: string, atual: string | null) {
    return { movimentos: await lerMovimentosDoTurno(this.db, tenantId, await this.turnoDaLoja(tenantId, sessaoId, atual)) };
  }

  /** O turno desta empresa, na loja em uso; fora dela, 404 (nunca diz que ele existe noutra loja). */
  private async turnoDaLoja(tenantId: string, sessaoId: string, atual: string | null): Promise<string> {
    const [s] = UUID_RE.test(sessaoId)
      ? await this.db
          .select({ id: caixaSessao.id })
          .from(caixaSessao)
          .where(and(eq(caixaSessao.id, sessaoId), eq(caixaSessao.tenantId, tenantId), condUnidade(caixaSessao.unidadeId, atual)))
      : [];
    if (!s) throw new NotFoundException('Turno não encontrado.');
    return s.id;
  }

  // ===== Verificador de reconciliação (P3) =====
  // NÃO recalcula nem corrige o fechamento — apenas RECOMPUTA o esperado por forma
  // a partir do ledger imutável (lancamento_caixa, append-only) e COMPARA com o que
  // ficou gravado na sessão no fechamento. Divergência = ledger foi mexido depois,
  // linha sumiu no sync, ou bug de cálculo. Se divergir, registra alerta em auditoria
  // (append-only). Só leitura + alerta; jamais muta a sessão. Presidente/C&O dispara.
  async reconciliarSessao(tenantId: string, sessaoId: string, atorId: string) {
    const [s] = await this.db
      .select()
      .from(caixaSessao)
      .where(and(eq(caixaSessao.id, sessaoId), eq(caixaSessao.tenantId, tenantId)));
    if (!s) throw new BadRequestException('Sessão de caixa não encontrada.');
    if (s.status !== 'fechada')
      throw new BadRequestException('Só é possível reconciliar uma sessão já fechada.');

    // Recompute idêntico ao fecharSessao — a MESMA função (`common/apuracao-do-caixa.ts`): (entrada − saída) por forma, pela
    // chave de conferência dos dois lados (PDV-C-01: o fechamento antigo gravou "Dinheiro" e "dinheiro" separados), + abertura
    // em dinheiro.
    const recalculado = esperadoPorFormaDaSessao(await lerMovimentoDaSessao(this.db, tenantId, s.id), s.valorAbertura);

    // Gravado no fechamento (jsonb por forma; fallback legado = só dinheiro).
    const gravado: Record<string, number> =
      (s.esperadoPorForma as Record<string, number>) ??
      (s.valorEsperado != null ? { dinheiro: Number(s.valorEsperado) } : {});
    const gravadoCrus: Record<string, number> = {};
    for (const [f, v] of Object.entries(gravado)) gravadoCrus[f] = paraCentavos(v);
    const gravadoCent = somarPorFormaDoCaixa(gravadoCrus);
    // O turno fechado com a maquininha num total só guarda o esperado junto: o recalculado se junta igual antes de comparar.
    const recalcCent =
      MAQUININHA in gravadoCent
        ? recalculadoComoOGravado(recalculado, gravadoCent, this.quaisPassamNaMaquininha(await this.formasDoCadastro(tenantId)))
        : recalculado;

    const formas = Array.from(new Set([...Object.keys(recalcCent), ...Object.keys(gravadoCent)])).sort();
    const porForma = formas.map((f) => {
      const rec = recalcCent[f] ?? 0;
      const grv = gravadoCent[f] ?? 0;
      const div = somarCentavos(rec, -grv);
      return {
        forma: f,
        gravado: paraReais(grv),
        recalculado: paraReais(rec),
        divergencia: paraReais(div),
        divergeCent: div,
      };
    });
    const totalDivCent = porForma.reduce((s2, p) => s2 + Math.abs(p.divergeCent), 0);
    const divergentes = porForma.filter((p) => p.divergeCent !== 0);
    const ok = divergentes.length === 0;

    if (!ok) {
      // Alerta append-only — não bloqueia nada, só deixa rastro para auditoria.
      await this.auditoria
        .registrar({
          tenantId,
          atorId,
          atorPerfil: '',
          tipo: 'financeiro',
          acao: 'reconciliacao_divergente',
          entidadeTipo: 'caixa_sessao',
          entidadeId: s.id,
          detalhe: {
            totalDivergencia: paraReais(totalDivCent),
            porForma: divergentes.map((p) => ({
              forma: p.forma,
              gravado: p.gravado,
              recalculado: p.recalculado,
              divergencia: p.divergencia,
            })),
          },
        })
        .catch(() => undefined);
    }

    return {
      ok,
      sessaoId: s.id,
      totalDivergencia: paraReais(totalDivCent),
      porForma: porForma.map(({ divergeCent, ...p }) => p),
    };
  }
}
