import { ehServidorLocal } from '../../common/modo';
import { PREFIXO_BALCAO, PREFIXO_DELIVERY, PREFIXO_TOTEM, rotuloSenha } from '../../common/senha-origem';
import {
  JUSTIFICATIVA_CUPOM_NAO_IMPRESSO,
  NfceDoTotem,
  PRAZO_AUTORIZACAO_TOTEM_MS,
  erroDaVendaDesfeita,
  motivoVendaDesfeita,
  nfceNaoEmitida,
} from '../fiscal/nfce-totem';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ehVendaDoTotem, gravarAvisoCancelamentoTotem, resultadoDoAviso } from '../gogem/aviso-gogem';
import { GogemAvisoService } from '../gogem/gogem-aviso.service';
import { ModuloService } from '../modulo/modulo.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ehGestor } from '../../auth/niveis';
import { and, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { perfilEfetivo } from '../delivery/cupom-perfis';
import { documentoDaVia } from '../delivery/documento-da-via';
import { blocoDaVia } from '../delivery/pacote-da-via';
import { dadosDaViaDoDelivery } from '../delivery/via-do-delivery';
import { recusarSeEstaNaLoja } from '../delivery/pedido-na-loja';
import { linhasDaViaDoRepetido, marcaAbertaDoPedido } from '../pedido-repetido/pedido-repetido';
import { canalNaVia, ehDoTotem } from '../../common/via-do-pedido';
import { apelidoNoCupom } from '../../common/nome-no-cupom';
import { origemDaChaveCW } from '../integracoes/cardapio-web/catalogo-cw';
import {
  mesa,
  comanda,
  comandaItem,
  comandaPagamento,
  comandaItemComplemento,
  complemento,
  complementoGrupo,
  complementoOpcao,
  opcao,
  produto,
  produtoVariacao,
  produtoComboItem,
  fichaTecnica,
  fichaIngrediente,
  movimentoEstoque,
  lancamentoCaixa,
  acertoSubpdv,
  caixaSessao,
  entitlement,
  colaborador,
  equipamento,
  deliveryConfig,
  produtoFaixaPreco,
  producaoPedido,
  pedidoExterno,
  desperdicio,
} from '../../db/schema';
import { precoComAtacado } from '../../common/preco-atacado';
import { uuidDeChave } from '../../common/id-deterministico';
import { gravarEntitlement } from '../../common/gravar-entitlement';
import { MOTIVO_PERDA_CANCELAMENTO } from '../desperdicio/motivos';
import { lerItensDaPerda, type ItemDaPerda, type ParteDaPerda } from './itens-da-perda';
import { atribuirConsumoRegistrado, consumoGravadoPorLinha, ratearConsumoRegistrado, type ItemDaVenda } from './consumo-registrado';
import { divisaoQueBateComARegistrada, perdaDasPartes, type ParteDoItem, type PerdaDaParte } from './partes-da-perda';
export type { ItemDaPerda } from './itens-da-perda';

/** Um item da venda escolhido para a perda: a linha, quanto dela (o item inteiro, quando vêm as partes) e as partes escolhidas. */
type EscolhidoDaPerda = { it: any; qtd: number; partes: ParteDaPerda[] | null };
import {
  adicionaisDoCanalPorItem,
  agruparEscolhas,
  codigosDasEscolhasDoCanal,
  escolhasDoCanalQueFaltam,
  escolhasDoTexto,
  MAX_REPETICAO_SEM_LIMITE,
  REGRA_COM_REPETICAO,
  SEPARADOR_ESCOLHAS,
  rotuloDaEscolha,
  separarEscolhas,
  textoDasEscolhas,
  vezesPorOpcao,
  type Escolha,
} from '../../common/adicionais';
import { documentoDoCancelamento, type DocumentoImpressao } from '../../common/regras-impressao';
import { AuditoriaService } from '../auditoria/auditoria.service';
import {
  ProducaoPedidoService,
  ItemProducao,
  produtoDoCanalSemCadastro,
  type ItemForaDaProducao,
} from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { OrdemProducaoService } from '../ordem-producao/ordem-producao.service';
import { VendaBalcaoDto } from './dto/venda-balcao.dto';
import { VendaExternaPdvDto } from './dto/venda-externa-pdv.dto';
import { VendaExternaFalhaDto } from './dto/venda-externa-falha.dto';
import type { VendaExternaConferirDto } from './dto/venda-externa-conferir.dto';
import {
  RECUSA_DO_TOTEM,
  contaDoTotem,
  emReais,
  recusaDosItens,
  textoDoServidorParado,
  type ConferenciaDoTotem,
  type RecusaDoTotem,
} from './conferencia-do-totem';
import { foraDeVendaNoTotem } from '../totem/fora-de-venda-no-totem';
import { servidorDaLojaParadoHa } from '../../common/edge-ativo';
import { avisosQueSeguiram, MOTIVO_NA_TRILHA } from '../../common/aviso-da-conta';
import { exigirEmVenda, foraDeVendaAqui, recusaForaDeVenda } from '../../common/fora-de-venda';
import { TerceiroIndisponivelException } from '../../common/errors/terceiro-indisponivel';
import { diaDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { paraCentavos } from '../../util/dinheiro';
import { ondeCancelar, pedidoDaVenda } from './pedido-delivery-da-venda';
import { buscarCuponsDoBalcao, origemDaVenda, ultimosCuponsDoBalcao, type CupomDoBalcao } from './cupons-do-balcao';
import { MENSAGEM_PRAZO_DO_PIX, podeCancelarPagoNoPix } from '../../common/prazo-estorno-pix';
import { EVENTO_CANCELADOS_NA_BAIXA } from '../delivery/pendencias-turno';
import { linhaEntra, PEDIDO_EXTERNO, SO_INGREDIENTES, type VendaDaFicha } from '../../common/embalagem-da-ficha';
import { mesmaEmbalagemDaEmpresa } from '../fichas/fichas-carga';
import { instanteDe } from '../../common/fuso-sql';
import { periodoDaTela } from '../../common/periodo';
import { SEM_OPERADOR, termoDaBusca, type ConsultaDasRetiradas } from './consulta-das-retiradas';
import { pedidosDeCancelamento, pedirCancelamento, tirarPedidoDeCancelamento } from './pedido-de-cancelamento';
import { consumirLotes, devolverLotes } from '../../common/lotes';
import { custoMedioDaSaida } from '../../common/custo-loja';
import { travarInsumos } from '../../common/trava-do-insumo';
import { condUnidadeOuRede, sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { taxaNaVia } from '../../common/taxa-na-via';
import { centavosDaLinha, totalDaVenda } from '../../common/total-da-venda';
import { vincularTefNaVenda } from '../tef/vincular-na-venda';
import { conferirAprovacoesDaVenda, conferirCobrancasNoFechamento, planoDosPagamentosDaVenda } from '../tef/pagamentos-da-venda';
import { exigirSemCobrancaSemVenda } from '../tef/cobranca-sem-venda';
import { configTefEfetiva } from '../tef/config-efetiva';
import { autorizarPorSenhaDeGestor, NIVEIS_QUE_LIBERAM } from '../../common/autorizacao-gestor';
import { dataDaLoja } from '../../common/data-da-loja';
import { conferirPixTransferido, type PixTransferidoConferido } from '../../common/pix-transferido';
import { precoBaseDoCanal, type CanalDoPreco } from '../../common/preco-do-canal';
import { motivoDoCancelamentoNaTrilha } from '../../common/cancelamento-pelo-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O teto da quantidade de uma linha (unidade, quilo ou litro). */
export const QUANTIDADE_MAXIMA_DA_LINHA = 100_000;

/**
 * A quantidade de uma linha da venda do balcão ou da comanda (A-04 da revisão de 24/11/2026). Antes era
 * `Number(q) || 1`: zero virava UMA unidade cobrada e o negativo era pulado em silêncio — a venda fechava vazia, de R$ 0.
 * Agora: número finito, maior que zero e até o teto; a fração vale (produto por peso). Fora disso, a venda inteira é
 * recusada antes de gravar.
 */
export function quantidadeDaLinha(q: unknown): number {
  const n = typeof q === 'number' ? q : Number(q);
  if (!Number.isFinite(n) || n <= 0 || n > QUANTIDADE_MAXIMA_DA_LINHA)
    throw new BadRequestException(`Quantidade inválida: use um número maior que zero (até ${QUANTIDADE_MAXIMA_DA_LINHA.toLocaleString('pt-BR')}).`);
  return n;
}

/**
 * Quantas unidades inteiras cabem no saldo (EST-R5-01 da auditoria do Estoque, rodada 5). A divisão no binário erra para baixo
 * no múltiplo exato: 0,300 kg ÷ 0,100 kg = 2,9999999999999996 e o `Math.floor` dava 2 — a 3ª porção, que cabia no saldo, ia para
 * a encomenda. As quantidades gravadas são decimais (`numeric`); o erro do binário é de poucas casas no fim do número, então o
 * quociente ganha uma folga de 1e-9 (ou 1e-12 dele, se for maior) antes do piso: 0,299 ÷ 0,100 continua 2.
 */
export function unidadesQueCabem(saldo: number, porUnidade: number): number {
  const q = saldo / porUnidade;
  return Math.floor(q + Math.max(1e-9, Math.abs(q) * 1e-12));
}

/** Soma o consumo de uma linha ao da comanda (insumo → quantidade). */
function somarConsumo(total: Map<string, number>, daLinha: ReadonlyMap<string, number>): void {
  for (const [insumo, q] of daLinha) total.set(insumo, (total.get(insumo) ?? 0) + q);
}

// A coluna do consumo por linha (mig 536) existe neste banco? Guardado só o SIM (a coluna não some depois de criada): o servidor
// da loja que ainda não aplicou a mig 536 pergunta de novo a cada venda e, sem ela, a venda segue sem gravar o consumo por linha
// — uma instrução que falhasse dentro da transação desfaria a venda inteira.
let temColunaDoConsumoPorLinha = false;
async function temConsumoPorLinha(tx: any): Promise<boolean> {
  if (temColunaDoConsumoPorLinha) return true;
  const r: any = await tx.execute(sql`
    select 1 from information_schema.columns
     where table_schema = current_schema() and table_name = 'comanda_item' and column_name = 'consumo_registrado'`);
  temColunaDoConsumoPorLinha = (r.rows ?? r).length > 0;
  return temColunaDoConsumoPorLinha;
}

@Injectable()
export class VendasService {
  private readonly logger = new Logger('Vendas');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly events: EventEmitter2,
    private readonly producao: ProducaoPedidoService,
    private readonly fiscal: FiscalService,
    private readonly ordemProducao: OrdemProducaoService,
    // Aviso de venda do totem cancelada ao GoGeM (quem estorna o cartão/PIX). Opcional: sem ele
    // o aviso é gravado do mesmo jeito e sai pelo job da fila.
    @Optional() private readonly gogemAviso?: GogemAvisoService,
    // Módulos ativáveis: a venda do balcão só aceita mesa com "Mesas e comandas" ligado na loja.
    @Optional() private readonly modulos?: ModuloService,
  ) {}

  // ===== Atacado: disponibilidade + encomenda (mig 184/185) =====

  // Saldo atual de UM item de estoque no ledger (entrada − saída), opcionalmente
  // por unidade. Base para decidir quanto dá pra vender no ato.
  // ⚠️ SEM filtro por unidade, de propósito. Havia aqui um
  // `and (unidade_id = ... or unidade_id is null)` sobre `movimento_estoque` — coluna
  // que NÃO EXISTE nessa tabela (conferido no schema, nas migrations e no dump real).
  // Com unidade preenchida a query devolvia 42703 e derrubava dois caminhos:
  //   • POST /vendas/atacado/preview → 500 (o front engolia e o preview nunca aparecia);
  //   • venda de balcão com encomenda de atacado → a exceção estourava DENTRO da
  //     transação da venda, revertendo comanda, itens e caixa com o dinheiro já cobrado.
  // Quem carrega a unidade é `item_estoque`, e a query já filtra por `item_id` — logo a
  // unidade está implícita no item. (Insumo com `unidade_id` NULO somando a rede toda é
  // outro assunto, do achado "ficha da REDE × insumo da LOJA", que é decisão de modelo.)
  // Saldo do insumo NA LOJA da venda (mig 253). A encomenda de atacado decide quanto vende
  // agora e quanto vira ordem de produção pelo estoque da loja que vende — não pelo das
  // duas lojas juntas.
  private async saldoItem(
    tenantId: string,
    itemId: string,
    unidadeId: string | null = null,
    db: any = this.db, // a leitura de quem chama (EST-R2-05: a disponibilidade lê tudo num retrato só)
  ): Promise<number> {
    const r: any = await db.execute(sql`
      select coalesce(sum(case tipo
               when 'entrada' then quantidade
               when 'saida'   then -quantidade
               else quantidade end), 0) as saldo
      from movimento_estoque
      where tenant_id = ${tenantId} and item_id = ${itemId}
        ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
    `);
    return Number((r?.rows ?? r)?.[0]?.saldo ?? 0);
  }

  // Quantas unidades do produto dá pra atender AGORA com o estoque disponível.
  // `disponivel: null` = produto sem controle de estoque (ilimitado). Explode a
  // ficha para 1 unidade e divide o saldo de cada insumo pelo consumo por unidade
  // (piso do gargalo). `podeEncomendar` = tem ficha → o excedente pode virar ordem.
  // Sem `unidadeId`: o saldo sai do ledger do ITEM, e o item já pertence a uma unidade.
  // O parâmetro existia só para alimentar o filtro quebrado do `saldoItem` — manter um
  // argumento que não faz nada é convite para o mesmo bug voltar.
  async disponibilidadeProduto(
    tenantId: string,
    produtoId: string,
    unidadeId: string | null = null,
  ): Promise<{ disponivel: number | null; podeEncomendar: boolean }> {
    // UM RETRATO SÓ (EST-R2-05 da auditoria do Estoque, rodada 3): a árvore do combo é lida combo a combo e os saldos insumo a
    // insumo, cada um numa consulta. O combo com dois ramos que usam o MESMO subcombo, consultado durante a troca de "3 latas" por
    // "4 sucos", lia um ramo antes e outro depois da troca (3 latas + 4 sucos) e respondia 4 — antes e depois, 2. Agora tudo é
    // lido numa transação `repeatable read` só de leitura: a mesma composição em todas as ocorrências e os saldos do mesmo instante.
    return this.db.transaction(
      async (tx) => {
        const [p] = await tx
          .select()
          .from(produto)
          .where(and(eq(produto.id, produtoId), eq(produto.tenantId, tenantId)));
        if (!p) return { disponivel: 0, podeEncomendar: false };
        const { disponivel } = await this.disponivelNoPedido(tx, tenantId, p, unidadeId, new Map());
        return { disponivel, podeEncomendar: !!p.fichaId };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /**
   * Quantas unidades do produto ainda dá para atender AGORA com o saldo da loja MENOS o que as linhas anteriores do MESMO
   * pedido já prometeram (EST-R4-03 da auditoria do Estoque, rodada 4): dois sanduíches de fichas diferentes que usam o mesmo
   * pão, 6 pães, 5 de cada com data de encomenda — cada linha olhava o saldo inteiro (6), as duas saíam com 5 imediatas, o
   * cupom cobrava 10, nenhuma ordem nascia e o saldo ia a −4. `prometido` = insumo → quantidade já reservada pelas linhas de
   * antes (na venda, o próprio consumo acumulado da baixa). `porUnidade` = o consumo de 1 unidade (só os ingredientes), para
   * quem precisa acumular. `disponivel: null` = ilimitado (sem controle de estoque ou sem insumo). Só lê, pelo `db` de quem
   * chama (V136: dentro da venda, a transação dela).
   * `fatorFicha` e `complementos` = a composição ESCOLHIDA na linha (a variação e as escolhas), a mesma que a baixa usa
   * (EST-R4-03, reteste da rodada 5): a porção dupla (fator 2) reservava 1 pão por unidade e a baixa levava 2 — com 6 pães e
   * pedido de 5, a prévia prometia 5 imediatas e a venda baixava 10.
   */
  private async disponivelNoPedido(
    db: any,
    tenantId: string,
    p: any,
    unidadeId: string | null,
    prometido: ReadonlyMap<string, number>,
    fatorFicha = 1,
    complementos: any[] = [],
  ): Promise<{ disponivel: number | null; porUnidade: Map<string, number> }> {
    const porUnidade = new Map<string, number>();
    if (!p.controlaEstoque) return { disponivel: null, porUnidade };
    await this.acumularProduto(db, tenantId, p, fatorFicha, 1, complementos, porUnidade);
    if (porUnidade.size === 0) return { disponivel: null, porUnidade };
    let disp = Infinity;
    for (const [itemId, porUn] of porUnidade) {
      if (!(porUn > 0)) continue;
      const saldo = (await this.saldoItem(tenantId, itemId, unidadeId, db)) - (prometido.get(itemId) ?? 0);
      disp = Math.min(disp, unidadesQueCabem(saldo, porUn)); // EST-R5-01: 0,3 ÷ 0,1 = 3, não 2
    }
    return { disponivel: Number.isFinite(disp) ? Math.max(disp, 0) : null, porUnidade };
  }

  /** O produto de atacado que DIVIDE em imediato e encomenda (a mesma regra na prévia e na venda): atacado ligado e ficha. */
  private static divideEncomenda(p: any): boolean {
    return p?.atacadoAtivo === true && !!p?.fichaId;
  }

  /**
   * M3c (o relatório por insumo do Mister): o consumo de UMA unidade de cada produto vendido, com a variação, pela MESMA
   * conta da baixa da venda (`acumularProduto`; só os ingredientes, sem adicionais nem a embalagem do delivery). Só lê. A
   * chave é `produtoId|variacaoId` (vazio sem variação). Os produtos e as variações saem numa consulta cada; a ficha de
   * cada par é explodida uma vez.
   */
  async consumoPorUnidade(
    tenantId: string,
    pares: Array<{ produtoId: string; variacaoId: string | null }>,
  ): Promise<Map<string, Map<string, number>>> {
    const fora = new Map<string, Map<string, number>>();
    const ids = [...new Set(pares.map((x) => x.produtoId).filter(Boolean))];
    if (!ids.length) return fora;
    const produtos = await this.db
      .select()
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ids)));
    const porId = new Map(produtos.map((p: any) => [String(p.id), p]));
    const variacoes = [...new Set(pares.map((x) => x.variacaoId).filter(Boolean))] as string[];
    const fatores = new Map<string, number>();
    if (variacoes.length) {
      const vs = await this.db
        .select({ id: produtoVariacao.id, fatorFicha: produtoVariacao.fatorFicha })
        .from(produtoVariacao)
        .where(and(eq(produtoVariacao.tenantId, tenantId), inArray(produtoVariacao.id, variacoes)));
      for (const v of vs) fatores.set(String(v.id), Number(v.fatorFicha) || 1);
    }
    for (const par of pares) {
      const chave = `${par.produtoId}|${par.variacaoId ?? ''}`;
      const p = porId.get(par.produtoId);
      if (fora.has(chave) || !p) continue;
      const consumo = new Map<string, number>();
      await this.acumularProduto(this.db, tenantId, p, par.variacaoId ? (fatores.get(par.variacaoId) ?? 1) : 1, 1, [], consumo);
      fora.set(chave, consumo);
    }
    return fora;
  }

  // Preview do split de atacado: por item, quanto sai no ato e quanto vira
  // encomenda, dado o estoque disponível. Somente leitura (não vende nem baixa).
  async preverEncomendaAtacado(
    tenantId: string,
    itens: { produtoId: string; quantidade: number; variacaoId?: string | null; complementos?: string[] | null }[],
    unidadeId: string | null = null,
  ) {
    // A MESMA conta da venda (`vendaBalcao`, EST-R4-03): o disponível de cada linha desconta o que as linhas de ANTES já
    // prometeram (dois produtos com o mesmo insumo não prometem o mesmo pão duas vezes), tudo num retrato só. E com a
    // composição escolhida da linha — a variação (fator de ficha) e as escolhas —, como a venda (reteste da rodada 5).
    return this.db.transaction(
      async (tx) => {
        const out: any[] = [];
        const prometido = new Map<string, number>();
        for (const it of itens ?? []) {
          const qtd = Number(it.quantidade) || 0;
          const [p] = await tx
            .select()
            .from(produto)
            .where(and(eq(produto.id, it.produtoId), eq(produto.tenantId, tenantId)));
          if (!p) continue;
          const v = await this.variacaoDoProduto(tx, tenantId, p.id, it.variacaoId);
          const fatorFicha = v ? Number(v.fatorFicha) || 1 : 1;
          const opcoes = Array.isArray(it.complementos) ? it.complementos.filter(Boolean).map(String) : [];
          const { snapshots } = await this.resolverComplementos(tx, tenantId, p.id, opcoes);
          const { disponivel, porUnidade } = await this.disponivelNoPedido(tx, tenantId, p, unidadeId, prometido, fatorFicha, snapshots);
          const divide = VendasService.divideEncomenda(p);
          // Ilimitado (disponivel null) → tudo imediato, sem encomenda.
          const imediato = disponivel == null ? qtd : Math.min(qtd, Math.max(disponivel, 0));
          const encomenda = Math.max(qtd - imediato, 0);
          // O que esta linha leva do estoque na venda: o produto que divide leva só o imediato; o outro sai inteiro.
          const leva = divide ? imediato : qtd;
          for (const [insumo, porUn] of porUnidade) prometido.set(insumo, (prometido.get(insumo) ?? 0) + porUn * leva);
          out.push({
            produtoId: p.id,
            nome: p.nome,
            atacadoAtivo: p.atacadoAtivo === true,
            solicitado: qtd,
            disponivel,
            imediato,
            encomenda,
            // Só vira encomenda o excedente do produto de atacado com ficha (o que a venda faz).
            podeEncomendar: encomenda > 0 && divide,
          });
        }
        return out;
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  // Faixas de atacado (mig 184) de UM produto: só as com desconto > 0, ordenadas
  // por qtd_min. Aceita `tx` (dentro de transação) ou usa this.db. Vazio = sem
  // atacado. Usado no PDV/comanda para descontar o preço unitário pela quantidade.
  private async faixasAtacadoDe(
    db: any,
    tenantId: string,
    produtoId: string,
  ): Promise<{ qtdMin: number; descontoPct: number }[]> {
    const rows = await db
      .select({
        qtdMin: produtoFaixaPreco.qtdMin,
        descontoPct: produtoFaixaPreco.descontoPct,
      })
      .from(produtoFaixaPreco)
      .where(
        and(
          eq(produtoFaixaPreco.tenantId, tenantId),
          eq(produtoFaixaPreco.produtoId, produtoId),
        ),
      )
      .orderBy(produtoFaixaPreco.qtdMin);
    return rows
      .map((r: any) => ({ qtdMin: Number(r.qtdMin) || 0, descontoPct: Number(r.descontoPct) || 0 }))
      .filter((f: any) => f.descontoPct > 0);
  }

  // ACUMULA (não insere) o consumo por item da explosão de UMA ficha no mapa
  // `consumo`. `remover` = ids de ficha_ingrediente que NÃO devem baixar (opcionais
  // "sem X"). Sub-fichas explodem recursivamente; `visitados` barra ciclo.
  private async acumularFicha(
    tx: any,
    tenantId: string,
    fichaId: string,
    multiplicador: number,
    consumo: Map<string, number>,
    remover: Set<string>,
    // Em que venda: o pedido externo baixa também a embalagem do delivery; balcão, mesa e totem,
    // a do balcão (ou a do delivery, se a empresa usa a mesma nos dois) — `common/embalagem-da-ficha.ts`.
    venda: VendaDaFicha = SO_INGREDIENTES,
    visitados: Set<string> = new Set(),
  ) {
    if (visitados.has(fichaId)) return;
    const [ficha] = await tx
      .select({ rendimento: fichaTecnica.rendimento })
      .from(fichaTecnica)
      .where(and(eq(fichaTecnica.id, fichaId), eq(fichaTecnica.tenantId, tenantId), isNull(fichaTecnica.deletedAt)));
    // Ficha EXCLUÍDA não baixa estoque (decisão do dono, 07/10/2026) — nem como ficha do
    // produto, nem como sub-receita de outra. A exclusão só marca `deleted_at` e o produto
    // segue apontando para ela: sem este corte a receita apagada continuava consumindo insumo
    // a cada venda, sem ninguém conseguir vê-la nem editá-la.
    if (!ficha) return;
    const rendimento = Number(ficha.rendimento) || 1;
    const ings = await tx
      .select()
      // Ingrediente removido (soft-delete da mig 242) não baixa estoque.
      .from(fichaIngrediente)
      .where(and(eq(fichaIngrediente.fichaId, fichaId), isNull(fichaIngrediente.deletedAt)));
    const proximos = new Set(visitados);
    proximos.add(fichaId);
    for (const ing of ings) {
      if (remover.has(ing.id)) continue; // opcional removido ("sem alface")
      if (!linhaEntra(ing, venda.canal, venda.mesmaEmbalagem)) continue; // embalagem de outro canal
      const c =
        ((Number(ing.quantidade) * Number(ing.fatorCorrecao)) / rendimento) *
        multiplicador;
      if (c <= 0) continue;
      if (ing.subFichaId) {
        // Sub-receita: remoção só vale no nível do produto → set vazio na recursão.
        await this.acumularFicha(tx, tenantId, ing.subFichaId, c, consumo, new Set(), venda, proximos);
        continue;
      }
      if (!ing.itemId) continue;
      consumo.set(ing.itemId, (consumo.get(ing.itemId) ?? 0) + c);
    }
  }

  // Sessão de caixa aberta (para amarrar a venda ao turno) — null se caixa fechado.
  // Caixa aberto do BALCÃO (origem 'pdv'). O caixa do delivery é uma gaveta
  // separada e não deve satisfazer/receber uma venda de balcão.
  private async sessaoAbertaId(
    tx: any,
    tenantId: string,
    terminalId?: string | null,
    ator?: { id: string; categoria: string } | null,
  ): Promise<string | null> {
    // `for share`: o caixa não fecha no meio desta venda, e a que chega durante um fechamento espera, relê e encontra o
    // caixa fechado (C-01 da revisão de 24/11/2026 — antes ela gravava num caixa já fechado, fora do esperado). Dentro
    // da transação a trava dura até o fim da venda; fora dela (abrir mesa só confere) solta na hora.
    const [s] = await tx
      .select({ id: caixaSessao.id, abertaPorId: caixaSessao.abertaPorId })
      .from(caixaSessao)
      .where(
        and(
          eq(caixaSessao.tenantId, tenantId),
          eq(caixaSessao.status, 'aberta'),
          eq(caixaSessao.origem, 'pdv'),
          terminalId
            ? eq(caixaSessao.terminalId, terminalId)
            : isNull(caixaSessao.terminalId),
        ),
      )
      .for('share');
    if (!s) return null;
    // S2c (RBAC de modo): na NUVEM, registrar/alterar no turno aberto por OUTRA
    // pessoa é exclusivo do presidente (dono). No SERVIDOR LOCAL (edge) não há
    // restrição — a operação de balcão é compartilhada no terminal. Só vale quando
    // o chamador passa `ator` (fluxos de venda); aberturas/leituras internas não.
    if (
      ator &&
      !ehServidorLocal() &&
      ator.categoria !== 'presidente' &&
      s.abertaPorId &&
      s.abertaPorId !== ator.id
    ) {
      throw new ForbiddenException(
        'Na nuvem, só o presidente pode registrar ou alterar no turno aberto por outra pessoa. Faça pelo servidor local da loja.',
      );
    }
    return s.id;
  }

  // ESTORNO DE CAIXA de uma comanda: uma SAÍDA para cada lançamento de ENTRADA ainda não
  // estornado, com a MESMA forma e o mesmo valor.
  // Antes: só o PRIMEIRO lançamento e SEM a forma. Reproduzido (set/2026): venda de R$ 50 em
  // dinheiro + R$ 41,70 em PIX cancelada → estornou só R$ 50, e como "forma nula" (o fechamento
  // conta forma nula como DINHEIRO) — o PIX seguia como entrada e o fechamento acusava diferença.
  //  `sessaoId`: caixa onde o estorno entra; `undefined` = o mesmo do lançamento original.
  private async estornarLancamentos(
    tx: any,
    tenantId: string,
    comandaId: string,
    sessaoId: string | null | undefined,
    descricao: string,
    atorId: string | null,
  ) {
    const entradas = await tx
      .select()
      .from(lancamentoCaixa)
      .where(
        and(
          eq(lancamentoCaixa.tenantId, tenantId),
          eq(lancamentoCaixa.comandaId, comandaId),
          eq(lancamentoCaixa.tipo, 'entrada'),
          sql`not exists (select 1 from lancamento_caixa e where e.estorno_de = ${lancamentoCaixa.id})`,
        ),
      );
    for (const l of entradas) {
      await tx.insert(lancamentoCaixa).values({
        tenantId,
        unidadeId: l.unidadeId,
        sessaoId: sessaoId === undefined ? await this.caixaDoEstorno(tx, tenantId, l.sessaoId) : sessaoId,
        comandaId,
        tipo: 'saida',
        valor: l.valor,
        data: await dataDaLoja(tx, tenantId, l.unidadeId), // o fuso da loja do movimento (FIN-R6-05)
        categoria: 'estorno',
        forma: l.forma,
        estornoDe: l.id,
        descricao,
        criadoPorId: atorId,
      });
    }
  }

  /**
   * O caixa do estorno quando quem chama manda "o do lançamento original" (PDV-D-02 da revisão de 25/11/2026). A entrada fora
   * de caixa estorna fora de caixa. A recebida num caixa estorna nele se ele AINDA está aberto; se já fechou, no caixa aberto
   * agora do mesmo lugar (a mesma origem e, no balcão, o mesmo terminal); sem nenhum aberto, fora de caixa. Antes, a saída
   * entrava no caixa já fechado e mudava a conta de um turno que já tinha sido contado. Trava o caixa escolhido (`for share`):
   * ele não fecha no meio deste estorno.
   */
  private async caixaDoEstorno(tx: any, tenantId: string, sessaoOriginal: string | null): Promise<string | null> {
    if (!sessaoOriginal) return null;
    const r: any = await tx.execute(sql`
      select id, status, origem, terminal_id from caixa_sessao where id = ${sessaoOriginal} and tenant_id = ${tenantId} for share`);
    const orig = (r.rows ?? r)[0];
    if (!orig) return null;
    if (orig.status === 'aberta') return orig.id;
    const a: any = await tx.execute(sql`
      select id from caixa_sessao
       where tenant_id = ${tenantId} and status = 'aberta' and origem = ${orig.origem}
         and ${orig.origem === 'delivery' ? sql`true` : orig.terminal_id ? sql`terminal_id = ${orig.terminal_id}` : sql`terminal_id is null`}
       order by aberta_em desc limit 1 for share`);
    return (a.rows ?? a)[0]?.id ?? null;
  }

  // Venda de balcão, mesa ou totem: a ficha baixa os ingredientes e a embalagem do BALCÃO — ou a
  // do delivery, se a empresa usa a mesma nos dois. Uma leitura da chave por venda.
  private async vendaDeBalcao(tx: any, tenantId: string): Promise<VendaDaFicha> {
    return { canal: 'balcao', mesmaEmbalagem: await mesmaEmbalagemDaEmpresa(tx, tenantId) };
  }

  // ACUMULA o consumo por item de um produto vendido (simples/variável/combo)
  // + complementos: opcionais 'remover' suprimem ingredientes; 'adicionar' baixam
  // itens extras. Respeita controla_estoque para a ficha; adicionais sempre baixam.
  private async acumularProduto(
    tx: any,
    tenantId: string,
    p: any,
    fatorFicha: number,
    quantidade: number,
    complementos: any[],
    consumo: Map<string, number>,
    venda: VendaDaFicha = SO_INGREDIENTES, // balcão, pedido externo ou só os ingredientes
    // Combos já abertos nesta venda: o combo dentro de combo que aponta de volta para um deles (ciclo) para aqui.
    combosEmCurso: ReadonlySet<string> = new Set(),
  ) {
    const remover = new Set<string>(
      complementos
        .filter((c) => c.tipo === 'remover' && c.fichaIngredienteId)
        .map((c) => c.fichaIngredienteId),
    );
    if (p.controlaEstoque) {
      if (p.tipo === 'combo') {
        const abertos = new Set(combosEmCurso).add(p.id);
        for (const c of await this.componentesDoCombo(tx, tenantId, p.id))
          await this.acumularComponenteDoCombo(tx, tenantId, c, quantidade, fatorFicha, consumo, venda, abertos);
      } else if (p.fichaId) {
        await this.acumularFicha(
          tx,
          tenantId,
          p.fichaId,
          quantidade * fatorFicha,
          consumo,
          remover,
          venda,
        );
      } else if (p.itemId) {
        // Revenda (industrializado): baixa direta do item de estoque vinculado, na unidade
        // escolhida na ligação (mig 309): fardo de 12 vendido por unidade → 1/12 de fardo.
        const q = quantidade * fatorFicha * (Number(p.itemFator) || 1);
        if (q > 0) consumo.set(p.itemId, (consumo.get(p.itemId) ?? 0) + q);
      }
    }
    // Adicionais (extra bacon): item de estoque próprio → baixa sempre.
    for (const c of complementos.filter((x) => x.tipo === 'adicionar' && x.itemId)) {
      const q = (Number(c.quantidade) || 1) * quantidade;
      if (q > 0) consumo.set(c.itemId, (consumo.get(c.itemId) ?? 0) + q);
    }
    // Adicional ligado a uma FICHA TÉCNICA (opção do catálogo "preparado na loja"): a ficha da
    // opção é explodida como a de um produto — é ela que diz o que sai do estoque e, pelo custo
    // médio de cada insumo, quanto o adicional custou (dono, 08/10/2026: "a ficha é o custo").
    // Cada escolha vale UMA porção da ficha; repetida, uma porção por vez.
    const fichaDoAdicional = await this.fichasDosAdicionais(tx, tenantId, complementos);
    for (const c of complementos) {
      const fichaId = c.opcaoId ? fichaDoAdicional.get(c.opcaoId) : undefined;
      if (!fichaId) continue;
      const q = (Number(c.quantidade) || 1) * quantidade;
      if (q > 0)
        await this.acumularFicha(tx, tenantId, fichaId, q, consumo, new Set(), venda);
    }
    // Combo por etapa (L5): opção 'escolha' vinculada a um produto real (ex.: a
    // bebida escolhida) → explode a ficha/estoque do produto referenciado.
    for (const c of complementos.filter((x) => x.produtoRefId)) {
      const [ref] = await tx
        .select({
          id: produto.id,
          tipo: produto.tipo,
          fichaId: produto.fichaId,
          itemId: produto.itemId,
          itemFator: produto.itemFator,
          controlaEstoque: produto.controlaEstoque,
        })
        .from(produto)
        .where(and(eq(produto.tenantId, tenantId), eq(produto.id, c.produtoRefId)));
      if (!ref) continue;
      const q = (Number(c.quantidade) || 1) * quantidade;
      await this.acumularProduto(tx, tenantId, ref, 1, q, [], consumo, venda);
    }
  }

  /** Os componentes vivos de um combo (`linhaId` = a linha de `produto_combo_item`, a chave da parte na perda). */
  private async componentesDoCombo(tx: any, tenantId: string, comboId: string): Promise<any[]> {
    return tx
      .select({
        linhaId: produtoComboItem.id,
        id: produto.id,
        nome: produto.nome,
        tipo: produto.tipo,
        fichaId: produto.fichaId,
        itemId: produto.itemId,
        itemFator: produto.itemFator,
        controla: produto.controlaEstoque,
        q: produtoComboItem.quantidade,
      })
      .from(produtoComboItem)
      .innerJoin(produto, eq(produto.id, produtoComboItem.componenteProdutoId))
      .where(
        and(
          eq(produtoComboItem.tenantId, tenantId),
          eq(produtoComboItem.comboProdutoId, comboId),
          isNull(produtoComboItem.deletedAt), // componente retirado do combo (mig 242)
        ),
      )
      .orderBy(produtoComboItem.createdAt, produtoComboItem.id);
  }

  /**
   * O consumo de UM componente do combo, para `quantidade` combos — a conta da baixa (`acumularProduto`) e a da parte do combo na
   * perda do cancelamento (`partesDoItem`) passam por aqui, então as partes somam o que a venda baixou.
   */
  private async acumularComponenteDoCombo(
    tx: any,
    tenantId: string,
    c: any,
    quantidade: number,
    fatorFicha: number,
    consumo: Map<string, number>,
    venda: VendaDaFicha,
    abertos: ReadonlySet<string>,
  ) {
    // Combo DENTRO de combo (EST-R1-01, 28/11/2026): o de dentro não tem ficha nem item — baixa os produtos DELE, pela
    // mesma regra (o custo já resolvia assim, `custo-do-combo.ts`). Antes, as latas do combo de dentro não saíam do
    // estoque. Ciclo (A dentro de B dentro de A) para no combo já aberto.
    if (c.tipo === 'combo') {
      if (!abertos.has(c.id))
        await this.acumularProduto(
          tx,
          tenantId,
          { id: c.id, tipo: 'combo', controlaEstoque: c.controla },
          1,
          quantidade * fatorFicha * (Number(c.q) || 1),
          [],
          consumo,
          venda,
          abertos,
        );
      return;
    }
    if (c.fichaId && c.controla)
      await this.acumularFicha(
        tx,
        tenantId,
        c.fichaId,
        quantidade * fatorFicha * (Number(c.q) || 1),
        consumo,
        new Set(), // remoção não se aplica a itens de combo
        venda,
      );
    // Componente de REVENDA (a lata do combo): baixa direta do item, como quando é vendido
    // sozinho. Antes só o componente com ficha baixava — a lata do combo não saía do estoque.
    else if (c.itemId && c.controla) {
      const q = quantidade * fatorFicha * (Number(c.q) || 1) * (Number(c.itemFator) || 1);
      if (q > 0) consumo.set(c.itemId, (consumo.get(c.itemId) ?? 0) + q);
    }
  }

  // Ficha técnica de cada adicional escolhido: opção do item (`complemento_opcao.id`) → ficha.
  //
  // O vínculo mora na opção REUTILIZÁVEL do catálogo (`opcao.ficha_id`, tipo "ficha"); a opção
  // do produto aponta para ela por `origem_opcao_id`. Baixa pela MESMA regra do adicional ligado
  // a insumo: opção real (com código PDV) e com "Controlar estoque" ligado.
  //
  // Sem filtro de `deleted_at` de propósito: o catálogo, ao ser salvo, recria as opções do
  // produto e marca as anteriores como apagadas — a comanda aberta antes disso aponta para a
  // linha antiga, e o que foi vendido precisa sair do estoque do mesmo jeito. A ficha excluída,
  // essa sim, não baixa (`acumularFicha`).
  private async fichasDosAdicionais(
    tx: any,
    tenantId: string,
    complementos: any[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        complementos
          .filter((c) => c.tipo !== 'remover' && c.opcaoId)
          .map((c) => String(c.opcaoId)),
      ),
    ];
    if (!ids.length) return new Map();
    const rows = await tx
      .select({ id: complementoOpcao.id, fichaId: opcao.fichaId })
      .from(complementoOpcao)
      .innerJoin(
        opcao,
        and(eq(opcao.id, complementoOpcao.origemOpcaoId), eq(opcao.tenantId, tenantId)),
      )
      .where(
        and(
          eq(complementoOpcao.tenantId, tenantId),
          inArray(complementoOpcao.id, ids),
          eq(opcao.tipo, 'ficha'),
          isNotNull(opcao.fichaId),
          eq(complementoOpcao.controlaEstoque, true),
          sql`btrim(coalesce(${complementoOpcao.codigoPdv}, '')) <> ''`,
        ),
      );
    return new Map(rows.map((r: any) => [String(r.id), String(r.fichaId)]));
  }

  // Insere um movimento de saída por item agregado (ref = venda/comanda → reversível).
  // `linhas` = o consumo de CADA linha da comanda (EST-R3-02, reteste da rodada 5): gravado em `comanda_item.consumo_registrado`
  // (mig 536) quando ESTA chamada gravou todas as saídas — a baixa repetida (o índice recusa) não regrava, e a perda do
  // cancelamento parte do que cada linha levou, não da composição de agora.
  private async lancarSaidas(
    tx: any,
    tenantId: string,
    consumo: Map<string, number>,
    comandaId: string,
    linhas: { id: string; consumo: Map<string, number> }[] = [],
  ) {
    let tentadas = 0;
    let novas = 0;
    let dia: string | null = null; // o dia da venda na loja da comanda, lido na primeira saída (EST-R1-60)
    for (const [itemId, bruto] of consumo) {
      if (bruto <= 0) continue;
      tentadas++;
      // Sem o ruído do binário (EST-R5-01, rodada 5): 3 × 0,100 kg somava 0,30000000000000004 e o saldo do insumo ficava em
      // −4e-17 depois de vender exatamente o que havia. 12 algarismos significativos guardam qualquer medida real.
      const qtd = Number(bruto.toPrecision(12));
      // Custo médio DA LOJA da comanda (mig 257), pela mesma função que o gatilho usa para
      // gravar a loja do movimento — o custo e a loja gravados nunca divergem.
      const custoMedio = await custoMedioDaSaida(tx, tenantId, itemId, null, 'venda', comandaId);
      // A LOJA do movimento não é passada aqui de propósito: o gatilho da mig 253 a tira da
      // própria comanda (`ref_id`), que é a fonte da verdade — uma definição só, a mesma
      // que preenche o histórico e os movimentos que chegam do servidor local.
      const [mov] = await tx
        .insert(movimentoEstoque)
        .values({
          tenantId,
          itemId,
          tipo: 'saida',
          quantidade: String(qtd),
          custoUnitario: custoMedio ?? undefined,
          motivo: 'venda',
          refTipo: 'venda',
          refId: comandaId,
          // O dia NA LOJA da comanda (EST-R1-60): às 23h30 de 31/12 em Manaus (São Paulo já em 01/01) a baixa entrava em
          // 01/01/2027 — no mês e no ano seguintes —, e o caixa da mesma venda em 31/12. Os 4 caminhos de venda passam aqui.
          data: (dia ??= await this.diaDaVenda(tx, tenantId, comandaId)),
        })
        // Idempotência real: índice único parcial idx_movimento_ref
        // (tenant, ref_tipo, ref_id, item_id). Uma 2ª baixa do mesmo pedido
        // (ex.: delivery concluído duas vezes) é ignorada em vez de estourar.
        //
        // ⚠️ O índice guarda UMA saída por (comanda, insumo) e o conflito é tratado como
        // "já baixado". Isso só está certo porque hoje a baixa roda sempre com o TOTAL
        // da comanda e nenhuma comanda fechada volta a receber item (`adicionarItem`
        // exige 'aberta', nada reabre; o delivery não sai de concluido/cancelado).
        // Quem criar "reabrir comanda" ou "reabrir pedido" precisa baixar a DIFERENÇA
        // entre o total novo e o já baixado — senão o acréscimo nunca sai do estoque,
        // e um pedido estornado e reconcluído fica com o estoque inflado (auditoria
        // #68 e #41, latentes até lá). Não resolver com UPDATE na quantidade: o ledger
        // é append-only e sincroniza por `created_at`, e `movimento_lote` aponta para a
        // linha com quantidade fixa — o update não subiria e desalinharia o lote.
        .onConflictDoNothing()
        .returning({ id: movimentoEstoque.id });
      // PVPS/FEFO (mig 248). `mov` vazio = a baixa JÁ existia (o índice acima
      // recusou a segunda): o consumo do lote herda essa idempotência de graça, em
      // vez de consumir duas vezes o mesmo lote no delivery concluído em dobro.
      if (mov) {
        novas++;
        await consumirLotes(tx, tenantId, itemId, qtd, mov.id);
      }
    }
    // Também com ZERO saídas (EST-R1-51): a venda que não baixou nada (produto sem ficha) grava `{}` em cada linha — é a marca de
    // "a baixa desta comanda já aconteceu" que a entrega confere (`baixaDaComandaFeita`); a perda segue a regra de antes (sem
    // saída registrada, `consumoRegistradoDaPerda` devolve nulo antes de ler o registro).
    if (novas === tentadas) await this.gravarConsumoDasLinhas(tx, tenantId, linhas);
    // Avisa o cardápio para recomputar esgotados (auto-pausa por estoque). O
    // listener recomputa do ledger; se rodar antes do commit, o próximo movimento
    // ou o render do menu (que também computa) corrige — sem estado inconsistente.
    if (consumo.size) this.events.emit('estoque.baixado', { tenantId });
  }

  /**
   * O DIA DE AGORA NA LOJA DA VENDA (YYYY-MM-DD) — EST-R1-60, auditoria do Estoque R1b: a data dos movimentos que a venda grava
   * (a baixa, a devolução do estorno, a perda do cancelamento) é a do fuso da loja da comanda (`diaDaLojaDoEstoque`, a régua do
   * estoque e do caixa), nunca o `hojeISO()` de São Paulo. Comanda sem loja: a única loja da empresa, senão o fuso da operação.
   * `tx` = a transação de quem grava.
   */
  private async diaDaVenda(tx: any, tenantId: string, comandaId: string): Promise<string> {
    const r: any = await tx.execute(sql`select unidade_id from comanda where id = ${comandaId} and tenant_id = ${tenantId}`);
    return diaDaLojaDoEstoque(tx, tenantId, (r.rows ?? r)[0]?.unidade_id ?? null);
  }

  /**
   * Grava o consumo de cada linha (`comanda_item.consumo_registrado`, mig 536 — EST-R3-02): insumo → quantidade para a
   * quantidade inteira da linha. Uma instrução para a comanda inteira; só onde ainda está vazio (a primeira baixa vale). Banco
   * sem a coluna (servidor da loja ainda sem a mig 536): não grava — o cancelamento segue a regra de antes.
   */
  private async gravarConsumoDasLinhas(tx: any, tenantId: string, linhas: { id: string; consumo: Map<string, number> }[]) {
    if (!linhas.length || !(await temConsumoPorLinha(tx))) return;
    const dados = linhas.map((l) => ({
      id: l.id,
      c: Object.fromEntries([...l.consumo].filter(([, q]) => q > 0).map(([insumo, q]) => [insumo, Number(q.toPrecision(12))])),
    }));
    await tx.execute(sql`
      update comanda_item ci set consumo_registrado = x.c
        from jsonb_to_recordset(${JSON.stringify(dados)}::jsonb) as x(id uuid, c jsonb)
       where ci.tenant_id = ${tenantId} and ci.id = x.id and ci.consumo_registrado is null`);
  }

  // Item escolhido pelo OPERADOR no seletor compartilhado (pedido manual do delivery, item
  // acrescentado a um pedido): preço e descrição saem do BANCO — produto, variação e escolhas —,
  // no formato do nosso cardápio: "Suco · Grande (2x Bacon, Sem gelo)". As escolhas voltam como
  // ids (já com a repetição que a etapa permite) para quem cria a venda gravá-las.
  // null = o produto não é desta empresa.
  // `canalDoPreco` (mig 609): o pedido de ENTREGA lançado à mão e o item acrescentado a um pedido do cardápio digital cobram o
  // preço do cardápio (vazio = o do balcão; sem promoção, como sempre foi aqui); o resto, o do balcão (`canalDoPedidoDoDelivery`).
  async itemDeOrigemInterna(
    tx: any,
    tenantId: string,
    pedido: { produtoId: string; variacaoId?: string | null; complementos?: string[] | null },
    canalDoPreco: CanalDoPreco = 'balcao',
  ): Promise<{
    produto: any;
    variacaoId: string | null;
    descricao: string;
    precoUnitario: number;
    opcaoIds: string[];
    snapshots: any[];
  } | null> {
    const [p] = await tx
      .select()
      .from(produto)
      .where(and(eq(produto.id, pedido.produtoId), eq(produto.tenantId, tenantId)));
    if (!p) return null;
    const v = await this.variacaoDoProduto(tx, tenantId, p.id, pedido.variacaoId);
    const { snapshots, precoDelta } = await this.resolverComplementos(
      tx,
      tenantId,
      p.id,
      (pedido.complementos ?? []).filter(Boolean),
    );
    const base = v ? `${p.nome} · ${v.nome}` : p.nome;
    const rotulos = agruparEscolhas(snapshots).map((g) => rotuloDaEscolha(g.nome, g.vezes));
    return {
      produto: p,
      variacaoId: v?.id ?? null,
      descricao: rotulos.length ? `${base} (${rotulos.join(', ')})` : base,
      precoUnitario: (v ? precoBaseDoCanal(canalDoPreco, v.precoVenda, v.precoCardapio) : precoBaseDoCanal(canalDoPreco, p.precoVenda, p.precoCardapio)) + precoDelta,
      opcaoIds: snapshots.map((s: any) => String(s.opcaoId)),
      snapshots,
    };
  }

  // A variação escolhida tem de ser DESTE produto, desta empresa e não apagada. Era lida só pelo
  // id — no balcão, na mesa e no cardápio do cliente: a variação de OUTRO produto (mais barata),
  // ou de outra empresa, era aceita com o preço e o fator de baixa dela.
  async variacaoDoProduto(
    tx: any,
    tenantId: string,
    produtoId: string,
    variacaoId: string | null | undefined,
  ) {
    if (!variacaoId) return null;
    const [v] = await tx
      .select()
      .from(produtoVariacao)
      .where(
        and(
          eq(produtoVariacao.id, variacaoId),
          eq(produtoVariacao.tenantId, tenantId),
          eq(produtoVariacao.produtoId, produtoId),
          isNull(produtoVariacao.deletedAt),
        ),
      );
    if (!v) throw new BadRequestException('Variação inválida para este produto.');
    return v;
  }

  // As variações de TODAS as linhas de um pedido numa leitura só (DES-R1-08, auditoria de desempenho, rodada 1: o cardápio
  // relia uma por linha). A função devolvida faz, por linha, a MESMA conferência do `variacaoDoProduto` — deste produto, desta
  // empresa, não apagada; senão 400 "Variação inválida para este produto.". Id fora do formato canônico (maiúscula, sem hífen,
  // texto qualquer) não entra no lote: a linha dele lê sozinha pelo `variacaoDoProduto`, como antes — o banco dá o mesmo
  // resultado, ou o mesmo erro de formato, na mesma linha.
  async variacoesDoPedido(
    tx: any,
    tenantId: string,
    linhas: { produtoId: string; variacaoId?: string | null }[],
  ): Promise<(produtoId: string, variacaoId: string | null | undefined) => Promise<any>> {
    const canonico = (x: unknown): x is string =>
      typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
    const ids = [...new Set(linhas.filter((l) => canonico(l.variacaoId) && canonico(l.produtoId)).map((l) => l.variacaoId as string))];
    const lidas: any[] = ids.length
      ? await tx
          .select()
          .from(produtoVariacao)
          .where(and(eq(produtoVariacao.tenantId, tenantId), inArray(produtoVariacao.id, ids), isNull(produtoVariacao.deletedAt)))
      : [];
    const porId = new Map(lidas.map((v) => [v.id as string, v]));
    return async (produtoId, variacaoId) => {
      if (!variacaoId) return null;
      if (!canonico(variacaoId) || !canonico(produtoId)) return this.variacaoDoProduto(tx, tenantId, produtoId, variacaoId);
      const v = porId.get(variacaoId);
      if (!v || v.produtoId !== produtoId) throw new BadRequestException('Variação inválida para este produto.');
      return v;
    };
  }

  // Resolve os complementos de um pedido de canal EXTERNO pelo CÓDIGO PDV.
  //
  // Irmão do `resolverComplementos` (que casa por opcaoId, nosso id interno). Marketplace
  // não conhece nossos ids — o elo é o código PDV, o mesmo que já liga o PRODUTO.
  //
  // ⚠️ Opção SEM código não é erro: é o discriminador da mig 126 — "sem código PDV a
  // opção é INFORMATIVA (ponto de carne, talheres): não baixa estoque, não soma preço".
  // Por isso ela sai daqui em silêncio. Avisar sobre cada "sem cebola" encheria o log de
  // falso positivo e enterraria o caso que importa.
  //
  // O que MERECE aviso é o outro: veio COM código e não casou com nada no catálogo. Aí
  // sim há um adicional real vendido que não está linkado — e o lojista precisa saber.
  private async resolverComplementosPorCodigo(
    tx: any,
    tenantId: string,
    produtoId: string,
    escolhidos: { nome: string; codigo?: string; quantidade: number; origem?: string }[],
  ): Promise<{ snapshots: any[]; naoLigados: string[] }> {
    const naoLigados: string[] = []; // só código que NÃO casou (ver nota acima)
    const codigos = escolhidos.map((c) => c.codigo).filter(Boolean) as string[];
    // INT-R1-51 (auditoria de Integrações, rodada 2, 04/12/2026): a IDENTIDADE da opção no canal (mig 552, `origem_externa`) — a
    // que o pedido trouxe (Cardápio Web: grupo + opção) e, como reserva, a escondida na chave estável do código do pedido
    // recebido antes dela. O código PDV é do dono (V57) e pode estar diferente do que o canal manda agora (a loja preencheu,
    // trocou ou tirou o `external_code` lá): sem a identidade, a venda não achava a opção.
    const derivada = (c: { codigo?: string }) => origemDaChaveCW(c.codigo);
    const origens = [...new Set(escolhidos.flatMap((c) => [c.origem, derivada(c)]).filter(Boolean) as string[])];
    if (!codigos.length && !origens.length) return { snapshots: [], naoLigados };
    const porQual = [
      ...(codigos.length ? [inArray(complementoOpcao.codigoPdv, codigos)] : []),
      ...(origens.length ? [inArray(complementoOpcao.origemExterna, origens)] : []),
    ];

    const opcoes = await tx
      .select({
        id: complementoOpcao.id,
        nome: complementoOpcao.nome,
        precoDelta: complementoOpcao.precoDelta,
        fichaIngredienteId: complementoOpcao.fichaIngredienteId,
        itemId: complementoOpcao.itemId,
        produtoRefId: complementoOpcao.produtoRefId,
        quantidade: complementoOpcao.quantidade,
        codigoPdv: complementoOpcao.codigoPdv,
        origemExterna: complementoOpcao.origemExterna,
        controlaEstoque: complementoOpcao.controlaEstoque,
        tipo: complementoGrupo.tipo,
      })
      .from(complementoOpcao)
      .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
      .where(
        and(
          eq(complementoOpcao.tenantId, tenantId),
          // Escopo: só opção de um grupo DESTE produto — código repetido em outro
          // produto não pode baixar o insumo errado.
          eq(complementoGrupo.produtoId, produtoId),
          porQual.length === 1 ? porQual[0] : or(...porQual),
          // Só a opção VIVA: salvar o catálogo recria as opções do produto e deixa as antigas
          // marcadas como apagadas, com o MESMO código — o pedido que chega agora vale pelo
          // cadastro de agora (vínculo, "Controlar estoque", quantidade).
          isNull(complementoOpcao.deletedAt),
          isNull(complementoGrupo.deletedAt),
        ),
      );
    const porCodigo = new Map(opcoes.filter((o: any) => o.codigoPdv != null).map((o: any) => [String(o.codigoPdv), o]));
    const porOrigem = new Map(opcoes.filter((o: any) => o.origemExterna != null).map((o: any) => [String(o.origemExterna), o]));

    const snapshots: any[] = [];
    for (const esc of escolhidos) {
      // A identidade que o canal mandou vence (é a opção exata dele); depois o código; por fim a identidade da chave estável do
      // pedido de antes da mig 552 — a reserva vem DEPOIS do código: um código de outro canal com a mesma forma nunca passa à frente.
      const d = derivada(esc);
      const o: any =
        (esc.origem ? porOrigem.get(esc.origem) : undefined) ??
        (esc.codigo ? porCodigo.get(String(esc.codigo)) : undefined) ??
        (d ? porOrigem.get(d) : undefined);
      if (!o) {
        // Sem código = informativa (mig 126), silenciosa. Com código e sem par no
        // catálogo = adicional real não linkado, que é o que o lojista precisa ver.
        if (esc.codigo) naoLigados.push(`${esc.nome} (${esc.codigo})`);
        continue;
      }
      snapshots.push({
        opcaoId: o.id,
        codigoPdv: o.codigoPdv,
        tipo: o.tipo === 'remover' ? 'remover' : 'adicionar',
        nome: o.nome,
        precoDelta: Number(o.precoDelta) || 0,
        fichaIngredienteId: o.fichaIngredienteId,
        // O insumo do adicional só baixa com "Controlar estoque desta opção" ligado — a regra do
        // balcão (`resolverComplementos`). Antes o canal baixava mesmo com o controle desligado.
        itemId: o.controlaEstoque ? o.itemId : null,
        produtoRefId: o.produtoRefId,
        // Quantas vezes o canal pediu a opção, e quanto do estoque sai a cada vez — é com isso
        // que a venda grava UMA LINHA POR VEZ (`linhasPorVez`), como no balcão.
        vezes: Number(esc.quantidade) || 1,
        quantidadePorVez: Number(o.quantidade) || 1,
        // Quantidade do CANAL × a quantidade configurada na opção (ex.: "2x bacon"
        // numa opção que já vale 2 fatias = 4 fatias).
        quantidade: (Number(o.quantidade) || 1) * (Number(esc.quantidade) || 1),
      });
    }
    return { snapshots, naoLigados };
  }

  // Escolhas resolvidas por CÓDIGO → as linhas a gravar na venda: uma por vez escolhida (quem
  // soma preço, escreve "+ 2x Bacon" ou baixa estoque lendo as linhas chega ao total certo).
  // Quantidade quebrada (o canal mandou 1,5) não se parte em linhas: fica uma só, com o total.
  private linhasPorVez(snapshots: any[]): any[] {
    const linhas: any[] = [];
    for (const sn of snapshots) {
      const vezes = Number(sn.vezes) || 1;
      if (!Number.isInteger(vezes) || vezes < 1 || vezes > MAX_REPETICAO_SEM_LIMITE) {
        linhas.push(sn);
        continue;
      }
      for (let i = 0; i < vezes; i++) linhas.push({ ...sn, quantidade: sn.quantidadePorVez ?? sn.quantidade });
    }
    return linhas;
  }

  // AS LINHAS QUE O TOTEM MANDA → itens de venda, com os adicionais dentro.
  //
  // O totem (GoGeM) manda cada opção COM código PDV como uma linha própria, logo depois do
  // produto dela e com a quantidade do item — `[{LT1, 2}, {AD1, 2}]` = 2 lanches, cada um com 1
  // bacon. O código da opção não é de produto: todo código era procurado entre os produtos e a
  // venda INTEIRA era recusada ("Código(s) PDV não encontrado(s)") — no cartão, depois de o
  // cliente pagar. Regra: código de produto abre um item; código que não é de produto vale como
  // adicional do item ANTERIOR, se for opção viva dele. O que não é nem um nem outro continua
  // recusado, dizendo qual. Preço sempre do banco: produto + adicionais.
  //
  // CÓDIGO QUE É DOS DOIS (ERR-1866, 21/12/2026): o código da opção é o dos canais (V57), e o combo
  // tem a batata e a bebida com o MESMO código do produto avulso — 18 códigos assim na loja real. A
  // linha virava produto avulso (R$ 16 em vez de + R$ 5) e a venda paga era recusada por valor. Agora
  // a linha com código de produto é ESCOLHA do item anterior quando é opção viva dele, veio com a
  // quantidade dele (o totem manda a opção assim) e o grupo da opção ainda tem vaga (o máximo de
  // escolhas); sem vaga ou com outra quantidade, é o produto avulso, como antes.
  async itensDoTotem(
    tx: any,
    tenantId: string,
    linhas: { codigoPdv?: string; quantidade?: number; observacao?: string | null }[],
  ): Promise<{
    produto: any;
    quantidade: number;
    observacao: string | null;
    precoUnitario: number;
    escolhidos: { nome: string; codigo: string; quantidade: number }[];
    escolhas: any[]; // linhas para `comanda_item_complemento`
  }[]> {
    const codigos = [...new Set((linhas ?? []).map((i) => (i.codigoPdv ?? '').trim()).filter(Boolean))];
    if (!codigos.length)
      throw new BadRequestException({ code: RECUSA_DO_TOTEM.itemSemCodigo, message: 'Itens sem codigoPdv.' });
    const prods = await tx
      .select()
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), inArray(produto.codigo, codigos), isNull(produto.deletedAt)));
    const porCodigo = new Map<string, any>(prods.filter((p: any) => p.codigo).map((p: any) => [p.codigo as string, p]));

    // Os grupos VIVOS dos produtos da venda com uma opção de um destes códigos, na ordem do produto,
    // com o máximo de escolhas (`null` = sem limite) — uma consulta para a venda inteira.
    const gruposDaOpcao = new Map<string, { grupoId: string; max: number | null }[]>(); // `${produtoId}|${codigo}`
    if (prods.length) {
      const linhasDosGrupos = await tx
        .select({ produtoId: complementoGrupo.produtoId, grupoId: complementoGrupo.id, max: complementoGrupo.max, codigo: complementoOpcao.codigoPdv })
        .from(complementoOpcao)
        .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
        .where(
          and(
            eq(complementoOpcao.tenantId, tenantId),
            eq(complementoGrupo.tenantId, tenantId),
            inArray(complementoGrupo.produtoId, prods.map((p: any) => p.id)),
            inArray(complementoOpcao.codigoPdv, codigos),
            isNull(complementoOpcao.deletedAt),
            isNull(complementoGrupo.deletedAt),
          ),
        )
        .orderBy(complementoGrupo.ordem, complementoGrupo.id);
      for (const g of linhasDosGrupos) {
        const chave = `${g.produtoId}|${String(g.codigo).trim()}`;
        const lista = gruposDaOpcao.get(chave) ?? [];
        if (!lista.some((x) => x.grupoId === g.grupoId)) lista.push({ grupoId: g.grupoId, max: g.max == null ? null : Number(g.max) });
        gruposDaOpcao.set(chave, lista);
      }
    }
    // Quantas escolhas cada item já pôs em cada grupo (o máximo do grupo vale por unidade do item).
    const ocupados = new Map<any, Map<string, number>>();
    const grupoComVaga = (dono: any, codigo: string, vezes: number) => {
      const usados = ocupados.get(dono) ?? new Map<string, number>();
      return (gruposDaOpcao.get(`${dono.produto.id}|${codigo}`) ?? []).find(
        (g) => g.max == null || (usados.get(g.grupoId) ?? 0) + vezes <= g.max,
      );
    };
    const ocupar = (dono: any, codigo: string, vezes: number) => {
      const g = grupoComVaga(dono, codigo, vezes) ?? gruposDaOpcao.get(`${dono.produto.id}|${codigo}`)?.[0];
      if (!g) return;
      const usados = ocupados.get(dono) ?? new Map<string, number>();
      usados.set(g.grupoId, (usados.get(g.grupoId) ?? 0) + vezes);
      ocupados.set(dono, usados);
    };

    const itens: any[] = [];
    const semDono: string[] = []; // código que não é produto e veio antes de qualquer produto
    for (const l of linhas ?? []) {
      const codigo = (l.codigoPdv ?? '').trim();
      if (!codigo) continue;
      const p = porCodigo.get(codigo);
      const dono = itens[itens.length - 1];
      // Código de produto que também é opção do item anterior: é a escolha dele só com a quantidade
      // do item e vaga no grupo (ver o comentário da função).
      const escolhaDoAnterior =
        !!p && !!dono && (Number(l.quantidade) || dono.quantidade) === dono.quantidade && !!grupoComVaga(dono, codigo, 1);
      if (p && !escolhaDoAnterior) {
        itens.push({ produto: p, quantidade: Number(l.quantidade) || 1, observacao: l.observacao ?? null, escolhidos: [] });
        continue;
      }
      if (!dono) {
        semDono.push(codigo);
        continue;
      }
      // O totem manda a opção com a quantidade do ITEM: vezes por unidade = uma coisa pela outra.
      const porUnidade = (Number(l.quantidade) || dono.quantidade) / dono.quantidade;
      const vezes = porUnidade > 0 ? porUnidade : 1;
      dono.escolhidos.push({ nome: codigo, codigo, quantidade: vezes });
      ocupar(dono, codigo, vezes);
    }

    const faltando = [...semDono];
    for (const it of itens) {
      const { snapshots, naoLigados } = await this.resolverComplementosPorCodigo(tx, tenantId, it.produto.id, it.escolhidos);
      // `naoLigados` vem como "nome (código)"; aqui o nome É o código.
      faltando.push(...naoLigados.map((n) => n.replace(/ \(.*\)$/, '')));
      it.escolhas = this.linhasPorVez(snapshots);
      it.escolhidos = snapshots.map((sn: any) => ({ nome: sn.nome, codigo: String(sn.codigoPdv), quantidade: sn.vezes }));
      it.precoUnitario =
        (Number(it.produto.precoVenda) || 0) +
        snapshots.reduce((s: number, sn: any) => s + (Number(sn.precoDelta) || 0) * (Number(sn.vezes) || 1), 0);
    }
    if (faltando.length)
      throw new BadRequestException({
        code: RECUSA_DO_TOTEM.codigoNaoEncontrado,
        message: `Código(s) PDV não encontrado(s) neste tenant: ${[...new Set(faltando)].join(', ')}`,
      });
    return itens;
  }

  // Resolve os complementos escolhidos (por opcaoId) validando que pertencem ao
  // produto; devolve snapshots + delta de preço. (Segurança: preço vem do banco.)
  private async resolverComplementos(
    tx: any,
    tenantId: string,
    produtoId: string,
    opcaoIds: string[],
  ): Promise<{ snapshots: any[]; precoDelta: number }> {
    if (!opcaoIds?.length) return { snapshots: [], precoDelta: 0 };
    const opcoes = await tx
      .select({
        id: complementoOpcao.id,
        nome: complementoOpcao.nome,
        precoDelta: complementoOpcao.precoDelta,
        fichaIngredienteId: complementoOpcao.fichaIngredienteId,
        itemId: complementoOpcao.itemId,
        produtoRefId: complementoOpcao.produtoRefId,
        quantidade: complementoOpcao.quantidade,
        codigoPdv: complementoOpcao.codigoPdv,
        controlaEstoque: complementoOpcao.controlaEstoque,
        tipo: complementoGrupo.tipo,
        gProduto: complementoGrupo.produtoId,
        gMax: complementoGrupo.max,
        // A regra da etapa vem do complemento reutilizável de origem (o grupo não a guarda).
        regra: complemento.regra,
      })
      .from(complementoOpcao)
      .innerJoin(
        complementoGrupo,
        eq(complementoGrupo.id, complementoOpcao.grupoId),
      )
      .leftJoin(
        complemento,
        and(
          eq(complemento.id, complementoGrupo.origemComplementoId),
          eq(complemento.tenantId, tenantId),
        ),
      )
      .where(
        and(
          eq(complementoOpcao.tenantId, tenantId),
          inArray(complementoOpcao.id, [...new Set(opcaoIds.filter(Boolean))]),
        ),
      );
    const porId = new Map<string, any>(opcoes.map((o: any) => [String(o.id), o]));
    // A MESMA opção pode vir N vezes ("+1 fatia de bacon" duas vezes): N preços e N baixas —
    // só onde a etapa permite repetir (a mesma regra do cardápio). Antes, a repetição era
    // engolida aqui (`inArray`): o cliente da mesa escolhia 3 e a comanda cobrava e baixava 1.
    const vezes = vezesPorOpcao(
      opcaoIds,
      (id) => porId.get(id)?.regra === REGRA_COM_REPETICAO,
    );
    const snapshots: any[] = [];
    let precoDelta = 0;
    // Na ordem em que a pessoa escolheu (a do banco não é garantida).
    for (const [id, pedidas] of vezes) {
      const o = porId.get(id);
      if (!o) continue; // id que não existe → ignora
      // Teto: o máximo da etapa, ou 99 — cada vez vira uma linha gravada, e este caminho também
      // recebe o pedido do cliente na mesa (QR), que não passa pela validação do cardápio.
      const n = Math.min(pedidas, o.gMax != null ? Math.max(1, Number(o.gMax) || 1) : MAX_REPETICAO_SEM_LIMITE);
      if (o.gProduto !== produtoId) continue; // não é deste produto → ignora
      // mig 126 — SEM código PDV a opção é INFORMATIVA (observação de preparo:
      // "ponto de carne", "talheres"): não soma preço nem baixa estoque; entra só
      // como snapshot/nota na comanda e no ticket de produção.
      const informativa = !(o.codigoPdv ?? '').trim();
      if (!informativa) precoDelta += (Number(o.precoDelta) || 0) * n;
      // Uma linha por vez escolhida: quem soma preço ou baixa estoque lendo as linhas da
      // comanda chega ao total certo sem saber de repetição.
      for (let i = 0; i < n; i++)
        snapshots.push({
          opcaoId: o.id,
          tipo: o.tipo,
          nome: o.nome,
          precoDelta: informativa ? '0' : o.precoDelta,
          informativa,
          // Links de baixa só valem para opção real COM controle de estoque.
          fichaIngredienteId: o.fichaIngredienteId, // 'remover' vale mesmo informativa
          itemId: informativa || !o.controlaEstoque ? null : o.itemId,
          produtoRefId: informativa ? null : o.produtoRefId,
          quantidade: o.quantidade,
        });
    }
    return { snapshots, precoDelta };
  }

  // Venda balcão rápida: paga na hora → comanda fechada + baixa + caixa + pedido KDS.
  async vendaBalcao(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: VendaBalcaoDto,
    terminalId?: string | null,
  ) {
    if (!dto.itens?.length)
      throw new BadRequestException('Adicione ao menos um item.');
    // Toda quantidade conferida ANTES de gravar qualquer coisa (A-04).
    for (const it of dto.itens) quantidadeDaLinha(it?.quantidade);

    // Terminal de PDV (F2): a venda pertence ao terminal — a unidade da comanda
    // e o caixa a receber derivam dele (fecha o multi-unidade e o multi-balcão).
    if (terminalId) {
      const [t] = await this.db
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
      if (!t) throw new BadRequestException('Terminal de PDV inválido ou inativo.');
      if (t.unidadeId) dto.unidadeId = t.unidadeId;
    }

    // Mesa na venda do balcão só com o módulo "Mesas e comandas" ligado NA LOJA DA VENDA (a do
    // terminal). A tela esconde o botão; a trava é aqui. Texto em branco conta como "sem mesa".
    dto.mesa = dto.mesa?.trim() || undefined;
    if (dto.mesa && this.modulos && !(await this.modulos.ativo(tenantId, dto.unidadeId ?? null, 'mesas')))
      throw new ForbiddenException('Mesas e comandas está desligado nesta loja: a venda do balcão não aceita mesa.');

    // Idempotência (offline-first): mesma chave → não reprocessa (não duplica baixa/caixa).
    if (dto.idempotencyKey) {
      const [existente] = await this.db
        .select({ id: comanda.id })
        .from(comanda)
        .where(
          and(
            eq(comanda.tenantId, tenantId),
            eq(comanda.idempotencyKey, dto.idempotencyKey),
          ),
        );
      if (existente) return { comandaId: existente.id, idempotente: true };
    }

    // A senha do gestor da parte recebida por fora com o TEF ligado (FIN-R5-03), conferida ANTES da transação da venda, com a
    // trava de quem pede (AG0, A21): a errada conta mesmo com a venda recusada (403 aqui, nada gravado); a transação só usa
    // quem liberou. A tela manda a senha só quando o diálogo pediu.
    const senhaGestor = typeof (dto as any).senhaGestor === 'string' ? (dto as any).senhaGestor : '';
    const gestorDaParteFora = senhaGestor ? await autorizarPorSenhaDeGestor(this.db, tenantId, senhaGestor, atorId) : null;
    // O Pix transferido (27/12/2026): o comprovante visto e a resposta do dono, antes de gravar qualquer coisa.
    const pixTransferido = await conferirPixTransferido(this.db, tenantId, dto.pagamentos?.length ? dto.pagamentos : [{ forma: dto.forma }]);
    // O TIRADO DE VENDA (`common/fora-de-venda.ts`) não passa no balcão. A exceção é o dinheiro que já saiu do cliente (o cartão aprovado
    // na maquininha, o Pix transferido): recusar deixaria a cobrança sem venda. Aí ela entra e a resposta diz o que não pode ser entregue.
    const foraDeVenda = await foraDeVendaAqui(
      this.db,
      tenantId,
      dto.unidadeId ?? null,
      dto.itens.map((it) => it.produtoId),
      dto.itens.flatMap((it) => ((it as any).complementos ?? []) as string[]),
    );
    const jaPago = !!dto.tefPagamentoIds?.length || !!dto.pagamentos?.some((p) => (p as any).tefPagamentoId) || pixTransferido.some(Boolean);
    if (foraDeVenda.length && !jaPago) throw recusaForaDeVenda(foraDeVenda);

    // Encomendas de atacado a criar APÓS o commit (evita ordem órfã se a venda
    // falhar/rolar back). Preenchido no loop de itens quando há split.
    const encomendas: any[] = [];
    // Quem liberou com a senha a parte recebida por fora da maquininha com o TEF ligado (FIN-R5-03, rodada 9) — vai à auditoria.
    const liberacaoFora: { por: { id: string; nome: string } | null } = { por: null };
    let res: any;
    try {
      res = await this.db.transaction(async (tx) => {
      // ATACADO COM ENCOMENDA (EST-R4-03): o saldo que decide o imediato é lido NESTA transação, com os insumos dos produtos que
      // dividem travados antes (V114, em ordem de id — `travarInsumos`): duas vendas de atacado juntas não prometem o mesmo
      // pão. A venda comum não espera (a saída pega só `for key share`). E cada linha desconta o que as anteriores já levam
      // (`consumo`), como a prévia. A trava vem ANTES de qualquer gravação: a venda que espera não pode estar segurando o
      // marcador do sync de uma tabela (o gatilho `marcar_mudanca_sync` trava um "balde" sorteado a cada comando) — senão a
      // que tem o pão precisa desse balde e as duas se travam (impasse medido com a trava depois da comanda gravada).
      if (dto.encomendaDataEntrega) {
        const insumos: string[] = [];
        for (const it of dto.itens) {
          const [p] = await tx
            .select()
            .from(produto)
            .where(and(eq(produto.id, it.produtoId), eq(produto.tenantId, tenantId)));
          if (!p || !VendasService.divideEncomenda(p) || !p.controlaEstoque) continue;
          const porUnidade = new Map<string, number>();
          // Com as escolhas da linha: a reserva lê também o insumo delas (EST-R4-03, rodada 5) — travado antes, como o resto.
          const { snapshots } = await this.resolverComplementos(tx, tenantId, p.id, (it as any).complementos ?? []);
          await this.acumularProduto(tx, tenantId, p, 1, 1, snapshots, porUnidade);
          insumos.push(...porUnidade.keys());
        }
        await travarInsumos(tx, tenantId, insumos);
      }
      // Fase A: venda exige caixa aberto (deste terminal).
      const sessaoId = await this.sessaoAbertaId(tx, tenantId, terminalId, {
        id: atorId,
        categoria: atorPerfil,
      });
      if (!sessaoId)
        throw new BadRequestException('Abra o caixa para registrar vendas.');

      const taxa = Number(dto.taxaServicoPct) || 0;
      // Senha central (F4): só no balcão (mesa usa o número da mesa).
      const senha = dto.mesa
        ? null
        : await this.producao.proximaSenha(tx, tenantId, dto.unidadeId ?? null, PREFIXO_BALCAO);
      const [cmd] = await tx
        .insert(comanda)
        .values({
          tenantId,
          unidadeId: dto.unidadeId,
          mesa: dto.mesa,
          consumo: dto.consumo ?? null, // comer aqui / viagem (mig 310): a cozinha lê do pedido de produção
          senha,
          senhaPrefixo: dto.mesa ? null : PREFIXO_BALCAO,
          status: 'fechada',
          idempotencyKey: dto.idempotencyKey,
          taxaServicoPct: String(taxa),
          forma: (dto as any).pagamentos?.length
            ? (dto as any).pagamentos.length > 1 ? 'multiplo' : (dto as any).pagamentos[0].forma
            : dto.forma,
          fechadaEm: new Date(),
          abertaPorId: atorId,
          // Equipamento de origem do cupom (PDV/caixa que fez a venda) — pro card
          // de Cupons mostrar "de onde saiu" (totem já grava; balcão faltava).
          origemEquipamentoId: terminalId ?? null,
        })
        .returning();

      // As aprovações da maquininha são ligadas mais abaixo, depois de conferir cada parte do pagamento contra elas (FIN-R5-01/03).
      let tefVinculados = 0;
      // O preço de cada item desta venda (na ordem do pedido): volta ao PDV quando o preço mudou durante o pagamento (FIN-R5-01).
      const precosDosItens: (number | null)[] = [];

      // As linhas da conta: o total sai da regra única (`common/total-da-venda.ts`, FIN-R2-07) — a mesma da tela e do troco.
      const linhasDaConta: { precoUnitario: number; quantidade: number }[] = [];
      const itensProducao: ItemProducao[] = [];
      const foraDaProducao: ItemForaDaProducao[] = []; // o resto da venda — só na via completa da produção
      const viaClienteItens: any[] = []; // p/ cupom do cliente
      const consumo = new Map<string, number>(); // baixa agregada por item
      const consumoDasLinhas: { id: string; consumo: Map<string, number> }[] = []; // o de cada linha (EST-R3-02, mig 536)
      const vendaDaFicha = await this.vendaDeBalcao(tx, tenantId); // embalagem do balcão

      for (const it of dto.itens) {
        const [p] = await tx
          .select()
          .from(produto)
          .where(and(eq(produto.id, it.produtoId), eq(produto.tenantId, tenantId)));
        if (!p) throw new BadRequestException('Produto inválido');
        const qtd = quantidadeDaLinha(it.quantidade);

        // A composição ESCOLHIDA da linha (a variação e as escolhas), lida ANTES da divisão do atacado: a reserva usa a mesma
        // da baixa (EST-R4-03, reteste da rodada 5 — a porção dupla reservava 1 pão por unidade e a baixa levava 2).
        let preco = Number(p.precoVenda);
        let descricao = p.nome;
        let fatorFicha = 1;
        const v = await this.variacaoDoProduto(tx, tenantId, p.id, it.variacaoId);
        if (v) {
          preco = Number(v.precoVenda);
          descricao = `${p.nome} · ${v.nome}`;
          fatorFicha = Number(v.fatorFicha) || 1;
        }

        // Complementos escolhidos (opcionais/adicionais) — preço vem do banco.
        const { snapshots, precoDelta } = await this.resolverComplementos(
          tx,
          tenantId,
          p.id,
          (it as any).complementos ?? [],
        );

        // Atacado + encomenda (mig 185): com data de entrega e item de atacado
        // produzível (tem ficha), o que passa do estoque disponível AGORA vira
        // ordem de produção agendada; vende só o disponível no ato.
        let qtdVenda = qtd;
        if (dto.encomendaDataEntrega && VendasService.divideEncomenda(p)) {
          const { disponivel } = await this.disponivelNoPedido(tx, tenantId, p, dto.unidadeId ?? null, consumo, fatorFicha, snapshots);
          if (disponivel != null && qtd > disponivel) {
            qtdVenda = Math.max(disponivel, 0);
            const encQtd = qtd - qtdVenda;
            if (encQtd > 0)
              encomendas.push({
                produtoId: p.id,
                fichaId: p.fichaId,
                itemSaidaId: p.itemId ?? null,
                unidade: p.unidadeMedida ?? 'un',
                quantidade: encQtd,
                // A ordem produz a FICHA: a porção dupla (fator 2) pede 2 fichas por unidade encomendada.
                quantidadeDaFicha: encQtd * fatorFicha,
                descricao,
              });
          }
        }
        // Tudo virou encomenda → nada a vender/baixar agora nesta linha.
        if (qtdVenda <= 0) {
          precosDosItens.push(null);
          continue;
        }

        preco += precoDelta;
        // Atacado por volume (mig 184): desconto por quantidade sobre o preço
        // unitário da linha (grava já descontado; o subtotal segue a soma).
        if (p.atacadoAtivo) {
          const faixas = await this.faixasAtacadoDe(tx, tenantId, p.id);
          // Desconto pela quantidade TOTAL pedida (qtd), não só a vendida no ato.
          preco = precoComAtacado(preco, faixas, qtd);
        }
        linhasDaConta.push({ precoUnitario: preco, quantidade: qtdVenda });
        precosDosItens.push(preco);

        const obs = (it as any).observacao || null;
        const [ci] = await tx
          .insert(comandaItem)
          .values({
            tenantId,
            comandaId: cmd.id,
            produtoId: p.id,
            variacaoId: it.variacaoId,
            fichaId: p.fichaId,
            descricao,
            quantidade: String(qtdVenda),
            precoUnitario: String(preco),
            observacao: obs,
            criadoPorId: atorId,
          })
          .returning();

        for (const s of snapshots) {
          await tx.insert(comandaItemComplemento).values({
            tenantId,
            comandaItemId: ci.id,
            opcaoId: s.opcaoId,
            tipo: s.tipo,
            nome: s.nome,
            precoDelta: String(s.precoDelta),
            fichaIngredienteId: s.fichaIngredienteId,
            itemId: s.itemId,
            produtoRefId: s.produtoRefId,
            quantidade: String(s.quantidade),
          });
        }

        const daLinha = new Map<string, number>();
        await this.acumularProduto(tx, tenantId, p, fatorFicha, qtdVenda, snapshots, daLinha, vendaDaFicha);
        somarConsumo(consumo, daLinha);
        consumoDasLinhas.push({ id: ci.id, consumo: daLinha });

        const compTexto = textoDasEscolhas(snapshots);
        viaClienteItens.push({
          quantidade: qtdVenda,
          descricao,
          precoUnitario: preco,
          complementosTexto: compTexto,
        });
        if (p.vaiParaProducao)
          itensProducao.push({
            produto: p,
            descricao,
            quantidade: qtdVenda,
            complementosTexto: compTexto,
            observacao: obs,
            comandaItemId: ci.id,
            opcaoIds: snapshots.map((s: any) => s.opcaoId), // roteamento por opção/etapa (Fase 1)
          });
        else foraDaProducao.push({ quantidade: qtdVenda, descricao });
      }

      await this.lancarSaidas(tx, tenantId, consumo, cmd.id, consumoDasLinhas);

      // Pedidos de produção duráveis (um por destino) — roteados por produto.
      const producaoPayloads = await this.producao.criarPedidos(
        tx,
        {
          tenantId,
          unidadeId: dto.unidadeId ?? null,
          comandaId: cmd.id,
          senha,
          senhaPrefixo: dto.mesa ? null : PREFIXO_BALCAO,
          origem: dto.mesa ? 'mesa' : 'balcao',
          mesa: dto.mesa ?? null,
          consumo: dto.consumo ?? null,
        },
        itensProducao,
        foraDaProducao,
      );

      // Tudo em centavos (A-03 da revisão de 24/11/2026): o total gravado na venda e a soma do que entra no caixa são o
      // MESMO número. Antes, a comanda ficava com R$ 50,00 e o caixa com R$ 49,96 (a tolerância de 5 centavos aceitava a
      // soma e cada parte era gravada como veio). E o total é o da regra ÚNICA (FIN-R2-07): antes, R$ 10,95 + 10% dava
      // R$ 12,05 aqui e R$ 12,04 na tela (troco errado), e 500 g a R$ 19,99/kg dava R$ 9,99.
      const conta = totalDaVenda(linhasDaConta, taxa);
      const totalCent = conta.totalCentavos;
      await tx
        .update(comanda)
        .set({ total: (totalCent / 100).toFixed(2) })
        .where(eq(comanda.id, cmd.id));

      const pagamentos = (dto as any).pagamentos as
        | { forma: string; valor: number; formaPagamentoId?: string }[]
        | undefined;
      const descBase = dto.mesa ? `Venda balcão · mesa ${dto.mesa}` : 'Venda balcão';
      // A data do caixa é a da LOJA da venda (FIN-R5-08): o instante no fuso gravado da unidade.
      const dataDaVenda = await dataDaLoja(tx, tenantId, dto.unidadeId ?? null);
      // O TEF que vale para a loja da venda (loja → rede → padrão, FIN-R5-02): ligado, o cartão só entra com a aprovação.
      const tefAtivo = (await configTefEfetiva(tx, tenantId, dto.unidadeId ?? null)).ativo;
      if (pagamentos?.length) {
        // Dividir conta / multi-pagamento: cada parte maior que zero, e a soma bate com o total. Até 5 centavos de
        // diferença (arredondamento da tela) vão para a maior parte SEM aprovação da maquininha — o caixa soma exatamente o total
        // da venda e a parte aprovada grava o valor aprovado (FIN-R5-01). As aprovações são conferidas e ligadas AQUI, na
        // transação da venda (FIN-R4-01, R5-03).
        const plano = await planoDosPagamentosDaVenda(tx, {
          tenantId,
          unidadeId: dto.unidadeId ?? null,
          atorId,
          pagamentos,
          tefPagamentoIds: dto.tefPagamentoIds,
          totalCent,
          tefAtivo,
          precosDosItens,
          totalCentavosDaTela: Number.isInteger((dto as any).totalCentavosDaTela) ? (dto as any).totalCentavosDaTela : null,
          gestorDaParteFora,
          // As cobranças gravadas com a chave desta venda são conferidas no fechamento (FIN-R11-01): nenhuma aprovada fica solta.
          chaveDaVenda: dto.idempotencyKey ?? null,
        });
        liberacaoFora.por = plano.foraAutorizadoPor;
        const partes = plano.centavos;
        // As aprovações de cada parte e as da lista da venda (o PDV da rodada 4 manda só a lista) — todas ligadas a esta venda.
        const ids = [...new Set([...(plano.aprovacoes.filter(Boolean) as string[]), ...(dto.tefPagamentoIds ?? [])])];
        tefVinculados = await vincularTefNaVenda(tx, tenantId, ids, cmd.id, dto.idempotencyKey ?? null);
        for (const [i, p] of pagamentos.entries()) {
          const valorDaParte = (partes[i] / 100).toFixed(2);
          await tx.insert(comandaPagamento).values({
            tenantId,
            comandaId: cmd.id,
            forma: p.forma,
            formaPagamentoId: p.formaPagamentoId ?? null,
            valor: valorDaParte,
          });
          // Um lançamento de caixa por forma → fechamento "por forma" correto.
          await tx.insert(lancamentoCaixa).values({
            tenantId,
            unidadeId: dto.unidadeId,
            sessaoId,
            comandaId: cmd.id,
            tipo: 'entrada',
            valor: valorDaParte,
            data: dataDaVenda,
            categoria: 'venda',
            forma: p.forma,
            descricao: descBase,
            criadoPorId: atorId,
            conferencia: pixTransferido[i]?.conferencia ?? null,
          });
        }
        await this.anotarPagador(tx, tenantId, cmd.id, pixTransferido);
      } else {
        // A cobrança sem venda gravada da loja para também este caminho (I3 — rodada 12; a mesma regra do da lista).
        await exigirSemCobrancaSemVenda(tx, { tenantId, unidadeId: dto.unidadeId ?? null });
        // Forma única (cliente antigo, sem a lista): o cartão com o TEF ligado também só entra pela maquininha (FIN-R5-03) — este
        // caminho não traz a aprovação.
        if (tefAtivo && /cart[aã]o|cr[eé]dito|d[eé]bito/i.test(String(dto.forma ?? '')) && !dto.tefPagamentoIds?.length)
          throw new ConflictException({
            message: 'A maquininha (TEF) está ligada nesta loja: o cartão passa por ela. Atualize a página (F5) e receba de novo.',
            code: 'TEF_EXIGE_MAQUININHA',
          });
        // As cobranças da venda também aqui (FIN-R11-01): nenhuma aprovada da venda fica solta, nenhuma na maquininha passa.
        if (dto.idempotencyKey)
          await conferirCobrancasNoFechamento(tx, { tenantId, chaveDaVenda: dto.idempotencyKey, ligadas: dto.tefPagamentoIds ?? [] });
        // E cada aprovação mandada é DESTA venda (nunca a de outra venda aberta).
        await conferirAprovacoesDaVenda(tx, { tenantId, chaveDaVenda: dto.idempotencyKey ?? null, ids: dto.tefPagamentoIds ?? [] });
        tefVinculados = await vincularTefNaVenda(tx, tenantId, dto.tefPagamentoIds, cmd.id, dto.idempotencyKey ?? null);
        await tx.insert(lancamentoCaixa).values({
          tenantId,
          unidadeId: dto.unidadeId,
          sessaoId,
          comandaId: cmd.id,
          tipo: 'entrada',
          valor: (totalCent / 100).toFixed(2),
          data: dataDaVenda,
          categoria: 'venda',
          forma: dto.forma,
          descricao: descBase,
          criadoPorId: atorId,
        });
      }

      return {
        comandaId: cmd.id,
        tefVinculados,
        senha,
        senhaPrefixo: dto.mesa ? null : PREFIXO_BALCAO,
        subtotal: conta.subtotalCentavos / 100,
        taxaServicoPct: taxa,
        total: totalCent / 100,
        producaoPayloads,
        viaClienteItens,
        unidadeId: dto.unidadeId ?? null,
      };
      });
    } catch (e: any) {
      // Corrida: outra requisição com a mesma chave inseriu primeiro (unique).
      if (e?.code === '23505' && dto.idempotencyKey) {
        const [existente] = await this.db
          .select({ id: comanda.id })
          .from(comanda)
          .where(
            and(
              eq(comanda.tenantId, tenantId),
              eq(comanda.idempotencyKey, dto.idempotencyKey),
            ),
          );
        if (existente) return { comandaId: existente.id, idempotente: true };
      }
      throw e;
    }

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'venda',
      acao: 'venda_balcao',
      entidadeTipo: 'comanda',
      entidadeId: res.comandaId,
      detalhe: {
        total: res.total,
        itens: dto.itens.length,
        // A parte recebida por fora da maquininha com o TEF ligado, liberada pela senha deste gestor (FIN-R5-03, rodada 9).
        ...(liberacaoFora.por ? { recebidoForaDaMaquininhaLiberadoPor: { id: liberacaoFora.por.id, nome: liberacaoFora.por.nome } } : {}),
      },
    });
    await this.anotarAvisos(tenantId, atorId, atorPerfil, res.comandaId, res.unidadeId, dto.avisosDaConta);

    // Encomendas de atacado (mig 185): cria as ordens de produção do excedente
    // APÓS o commit da venda, amarradas à comanda, com a data combinada. Falha
    // aqui não desfaz a venda já concluída (best-effort + auditoria da ordem).
    const encomendasCriadas: any[] = [];
    for (const e of encomendas) {
      try {
        const ordem = await this.ordemProducao.criar(tenantId, atorId, {
          fichaId: e.fichaId,
          quantidadePlanejada: e.quantidadeDaFicha ?? e.quantidade,
          // A quantidade já vem em FICHAS (`quantidadeDaFicha`), não na unidade do produto: "unidade" é a conta de fichas da ordem.
          // Com a unidade entrando na conta da ordem (EST-R1-82), mandar a do produto ("kg") leria as fichas como quilos — ou a
          // ordem seria recusada e a venda engoliria o erro calada, sem a ordem do excedente.
          unidade: 'unidade',
          unidadeId: res.unidadeId ?? null,
          dataProducao: (dto as any).encomendaDataEntrega,
          dataEntrega: (dto as any).encomendaDataEntrega,
          itemSaidaId: e.itemSaidaId,
          comandaId: res.comandaId,
          origem: 'encomenda_atacado',
          obs: `Encomenda de atacado: ${e.quantidade}× ${e.descricao}`,
          liberar: true,
        });
        encomendasCriadas.push({
          ordemId: ordem?.id,
          produtoId: e.produtoId,
          descricao: e.descricao,
          quantidade: e.quantidade,
          dataEntrega: (dto as any).encomendaDataEntrega,
        });
      } catch {
        // não derruba a venda; o gestor pode recriar a ordem manualmente
      }
    }

    // Notifica destinos (KDS/impressora) dos novos pedidos duráveis (tempo real).
    this.producao.emitirNovos(res.producaoPayloads);

    // Via do cliente (balcão): imprime o cupom na impressora DESTE terminal
    // (fallback: cupom da unidade). Corrige o disparo em todas as 'cupom'.
    await this.imprimirViaCliente(
      tenantId,
      res.comandaId,
      res.unidadeId,
      atorId,
      {
        senha: res.senha,
      senhaPrefixo: res.senhaPrefixo ?? null,
        mesa: dto.mesa ?? null,
        itens: res.viaClienteItens,
        total: res.total,
        taxaServicoPct: res.taxaServicoPct,
        forma: dto.forma ?? null,
      },
      terminalId,
      null,
      null,
      { documento: 'balcao' }, // "onde cada documento sai" (mig 327); sem regra, como sempre
    );

    // NFC-e automática (se o fiscal estiver ativo na unidade E este terminal emitir — mig 288).
    // Não bloqueia a venda.
    const nota = await this.fiscal.emitirSeAtivo(
      tenantId,
      atorId,
      res.comandaId,
      res.unidadeId,
      { terminalId },
    );
    return {
      ...res,
      nfce: nota ? { status: nota.status, chave: nota.chave, numero: nota.numero } : null,
      encomendas: encomendasCriadas,
      // Já estava pago quando o prato saiu de venda: a tela manda não entregar e devolver o valor dele.
      ...(foraDeVenda.length ? { foraDeVenda: foraDeVenda.map((p) => p.nome) } : {}),
    };
  }

  // Renderiza + enfileira a via do cliente (cupom). Silencioso se não há impressora 'cupom'.
  private async imprimirViaCliente(
    tenantId: string,
    comandaId: string,
    unidadeId: string | null,
    atorId: string | null,
    // `taxaServicoPct` é obrigatória: quem chama diz se a venda tem os 10%, e a via os mostra à parte (`common/taxa-na-via.ts`).
    dados: {
      senha?: number | null;
      senhaPrefixo?: string | null;
      mesa?: string | null;
      itens: any[];
      total: number;
      taxaServicoPct: number | string | null;
      forma?: string | null;
    },
    terminalId?: string | null,
    alvoPreferido?: string | string[] | null, // a lista: a via do pedido alterado numa gravação só (IMP-R1-31, rodada 3)
    qrData?: string | null,
    // `cabecalho`: texto pronto que vai no ALTO da via (o destaque do pedido alterado, mig 362).
    opcoes: {
      reimpressao?: boolean;
      documento?: DocumentoImpressao;
      terminalDoPdv?: string | null;
      cabecalho?: string;
      junto?: any[];
      peloServidorDaLoja?: boolean;
      primeiroNoPdv?: boolean;
    } = {},
    // O pedido de CANAL da venda (`pedidoDeCanalDaComanda`): com ele, sai a via do DELIVERY — o perfil "Cliente —
    // delivery", com os dados do pedido —, não a do balcão.
    pedidoDeCanal?: any | null,
  ) {
    // atorId pode ser nulo (materialização no edge de uma venda que desceu) — sem
    // ator o cupom sai sem "atendente"; evita consultar colaborador com id inválido.
    const [ator] = atorId
      ? await this.db
          .select({ nome: colaborador.nome, usuario: colaborador.usuario })
          .from(colaborador)
          .where(eq(colaborador.id, atorId))
      : [undefined as { nome: string; usuario: string | null } | undefined];
    // Layout + perfis do cupom da loja (unidade → rede). Vazio = padrão.
    const dcs = await this.db
      .select({ unidadeId: deliveryConfig.unidadeId, cupomLayout: deliveryConfig.cupomLayout, cupomPerfis: deliveryConfig.cupomPerfis })
      .from(deliveryConfig)
      .where(
        and(
          eq(deliveryConfig.tenantId, tenantId),
          unidadeId
            ? or(eq(deliveryConfig.unidadeId, unidadeId), isNull(deliveryConfig.unidadeId))
            : isNull(deliveryConfig.unidadeId),
        ),
      );
    const linhaCfg = dcs.find((d) => d.unidadeId === unidadeId) ?? dcs.find((d) => d.unidadeId == null);
    const layout = (linhaCfg?.cupomLayout as any) ?? {};
    const perfis = ((linhaCfg?.cupomPerfis as any) ?? {}) as Record<string, any>;
    // Pedido de canal → perfil "Cliente — delivery"; o resto (balcão, mesa, totem) → "Cliente — balcão" (Fase 3).
    const perfil = perfilEfetivo(pedidoDeCanal ? 'entregador' : 'caixa', pedidoDeCanal ? perfis.entregador : perfis.caixa);
    // O que o pacote da entrega contém e o lacre, na loja que ligou (mig 628): na própria via ou na etiqueta que sai junto com ela.
    const pacote = pedidoDeCanal ? await blocoDaVia(this.db, { tenantId, unidadeId, pedido: pedidoDeCanal, comandaId }) : null;
    // "Pedir documento com foto", só no pedido que leva bebida alcoólica.
    const documento = pedidoDeCanal ? await documentoDaVia(this.db, { tenantId, pedido: pedidoDeCanal, comandaId, cupomLayout: layout }) : [];
    let conteudo = pedidoDeCanal
      ? this.producao.renderCupomPerfil(
          perfil,
          dadosDaViaDoDelivery(pedidoDeCanal, dados.itens, {
            senha: dados.senha,
            senhaPrefixo: dados.senhaPrefixo,
            forma: dados.forma,
            nomeLoja: (typeof layout.cabecalho === 'string' && layout.cabecalho.trim()) || undefined,
            qrData,
            mostrarValoresItem: layout.mostrarValoresItem !== false,
            documento,
            pacote: pacote?.naVia,
          }),
          undefined,
          typeof layout.rodape === 'string' ? layout.rodape : undefined,
        )
      : this.producao.renderViaCliente({ ...dados, atendente: apelidoNoCupom(ator) }, layout, perfil); // nunca o nome completo (ERR-2024)
    // Pedido externo (delivery) com QR de despacho na comanda: o entregador escaneia direto da via do caixa (aposenta o
    // cupom do entregador separado). Na via do delivery o QR sai no lugar do campo dele; sem o campo no perfil, no fim.
    const qrNoPerfil = !!pedidoDeCanal && perfil.campos.some((c) => c.key === 'qrcode' && c.visivel);
    if (qrData && !qrNoPerfil) conteudo += `\n@C\n@QR:${qrData}\n`;
    // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o aviso no ALTO da via do caixa e do entregador.
    const repetido = pedidoDeCanal ? await marcaAbertaDoPedido(this.db, tenantId, pedidoDeCanal) : null;
    if (repetido) conteudo = linhasDaViaDoRepetido(repetido) + conteudo;
    // Pedido ALTERADO (mig 362): "PEDIDO ALTERADO / Descarte TODAS as vias anteriores" e o que mudou, acima de tudo.
    if (opcoes.cabecalho) conteudo = opcoes.cabecalho + conteudo;
    return this.producao.enfileirarViaCliente(
      tenantId,
      unidadeId,
      comandaId,
      conteudo,
      terminalId,
      alvoPreferido,
      'cliente',
      perfil.impressoras, // S5 — impressoras direcionadas ao perfil ("caixa" ou "entregador")
      pacote?.etiquetas.length ? { ...opcoes, junto: [...(opcoes.junto ?? []), ...pacote.etiquetas] } : opcoes,
    );
  }

  // ===== S3 — Materialização de impressão no EDGE =====
  // Uma venda registrada no MODO NUVEM (presidente) desce pelo sync (S1), mas a
  // impressora do caixa é LOCAL — a nuvem não a alcança. No edge, reconstruímos a
  // via do cliente (cupom) a partir da comanda que desceu e enfileiramos na
  // impressora de cupom LOCAL. Chamado pelo processador do edge (idempotência lá).
  // Best-effort: quem chama trata a falha (não derruba o ciclo).
  async materializarImpressaoLocal(
    tenantId: string,
    comandaId: string,
  ): Promise<{ enfileirados: number; aviso: string | null }> {
    const [c] = await this.db
      .select()
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c || c.status !== 'fechada') return { enfileirados: 0, aviso: 'comanda não fechada' };

    const itens = await this.db
      .select()
      .from(comandaItem)
      .where(eq(comandaItem.comandaId, comandaId));

    const viaClienteItens: any[] = [];
    for (const it of itens) {
      const comps = await this.db
        .select({ tipo: comandaItemComplemento.tipo, nome: comandaItemComplemento.nome })
        .from(comandaItemComplemento)
        .where(eq(comandaItemComplemento.comandaItemId, it.id));
      // Pedido do nosso cardápio já traz as escolhas na descrição do item: não repete.
      const compTexto = textoDasEscolhas(comps, it.descricao);
      viaClienteItens.push({
        quantidade: Number(it.quantidade),
        descricao: it.descricao,
        precoUnitario: Number(it.precoUnitario),
        complementosTexto: compTexto,
        observacao: it.observacao,
      });
    }

    // Cupom (via do cliente) com o TERMINAL que vendeu (pedido do dono, 22/12/2026: o PDV 2 passou a vender pela nuvem e a via
    // saía em todas as impressoras de cupom — nas estações —, não na do PDV 2, a USB do servidor). A venda grava o PDV em
    // `origem_equipamento_id` (o mesmo id nos dois bancos); aqui ele volta a valer como na venda feita no servidor (`vendaBalcao`):
    // a regra do balcão com "a impressora do PDV que vendeu" e, sem regra, a impressora deste terminal. A conta da MESA segue o
    // fechamento da mesa no servidor: sem o terminal direto, e "a impressora do PDV" é a do caixa (o ponto de salão que abriu a
    // mesa vale pelo PDV principal dele, `terminalCaixa`). Sem terminal gravado (venda antiga) ou terminal que não é PDV (totem),
    // como antes: as de cupom.
    // A mesa ABERTA num PDV e PAGA noutro (achado 5 da revisão de 22/12/2026): o `origem_equipamento_id` é de quem abriu (o ponto
    // de salão); o caixa que RECEBEU está no lançamento da venda — o terminal da sessão dele (`caixa_sessao` e `lancamento_caixa`
    // descem ao servidor). Sem lançamento (a mesa fechada no salão, o acerto do sub-PDV), o caixa de quem abriu, como antes.
    const origem = c.origemEquipamentoId ?? null;
    const terminal = c.mesaId ? null : origem;
    const terminalDoPdv = c.mesaId
      ? (await this.terminalDoCaixaQueRecebeu(tenantId, comandaId)) ?? (await this.terminalCaixa(tenantId, origem))
      : origem;
    const cupom = await this.imprimirViaCliente(
      tenantId,
      comandaId,
      c.unidadeId ?? null,
      c.abertaPorId ?? null,
      {
        senha: c.senha,
        senhaPrefixo: c.senhaPrefixo ?? null,
        mesa: c.mesa,
        itens: viaClienteItens,
        total: Number(c.total),
        taxaServicoPct: c.taxaServicoPct,
        forma: c.forma ?? null,
      },
      terminal,
      null,
      null,
      { documento: 'balcao', terminalDoPdv },
    );

    // Vias de PRODUÇÃO (cozinha/setores) — best-effort, não derruba o cupom.
    let producao = 0;
    try {
      producao = await this.producao.materializarProducaoLocal(tenantId, comandaId);
    } catch {
      /* produção é best-effort; o cupom já saiu */
    }

    return {
      enfileirados: (cupom.enfileirados || 0) + producao,
      aviso: cupom.aviso,
    };
  }

  // (O pedido de CANAL que chega JÁ ACEITO ao servidor da loja tem as duas vias feitas em `DeliveryService.imprimirPedidoAceitoFora`,
  // cada documento conferido na fila — IMP-R2-02.)
  // P/ pedido EXTERNO no edge: imprime SÓ a via do caixa (cupom) da comanda — a
  // produção já saiu no aceitar (emitirNovos). Com `qrData`, a via leva o QR de
  // despacho (o entregador escaneia direto da comanda). Best-effort; silencioso se
  // não há impressora de cupom. Idempotência é de quem chama (aceitar roda 1x).
  //  `documento` (mig 327): 'delivery' para o pedido de delivery (iFood, 99, cardápio, telefone) —
  //  sai nas impressoras escolhidas para a via do delivery; ausente (totem) = como sempre.
  async materializarCupomCaixa(
    tenantId: string,
    comandaId: string,
    qrData?: string | null,
    documento?: DocumentoImpressao,
    // Pedido ALTERADO (mig 362): o destaque no alto, o "<< NOVO" nos itens que entraram e a impressora que já tinha
    // imprimido a via (sem ela, a regra de sempre escolhe).
    // `forma`: a que sai na via no lugar da gravada na venda (o totem cobrado no balcão, "PAGO NO CAIXA" — 16/11/2026).
    // `alvo` pode ser a LISTA das impressoras que já imprimiram a via (IMP-R1-31, rodada 3): uma gravação só para todas.
    // `junto`: as vias da cozinha do pedido alterado, na MESMA gravação da via do caixa (IMP-R1-31, rodada 4).
    // `terminal` e `peloServidorDaLoja`: a via da RETIRADA na entrega (pedido do dono, 24/12/2026) sai na impressora do PDV que
    // entregou ou cobrou; feita na nuvem numa loja com servidor, vai por comando a ele (nada desce que a refaça lá).
    alterado?: {
      cabecalho: string;
      novos?: Set<string>;
      alvo?: string | string[] | null;
      forma?: string;
      junto?: any[];
      terminal?: string | null;
      peloServidorDaLoja?: boolean;
      primeiroNoPdv?: boolean; // a impressora do `terminal` antes das direcionadas ao perfil (o totem em dinheiro, ERR-2022)
    },
  ): Promise<{ enfileirados: number; aviso: string | null }> {
    const [c] = await this.db
      .select()
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c || c.status !== 'fechada') return { enfileirados: 0, aviso: 'comanda não fechada' };

    // O pedido de CANAL da venda (null no balcão e no totem): o texto dos adicionais que ele mandou completa o que não virou
    // escolha gravada — o adicional sem vínculo de código PDV (IMP-R1-13). A mesma montagem da reimpressão (`itensDaViaCliente`).
    const pedCanal = await this.pedidoDeCanalDaComanda(tenantId, comandaId);
    const viaClienteItens = (await this.itensDaViaCliente(tenantId, comandaId, pedCanal)).map(({ itemId, ...it }) => ({
      ...it,
      novo: !!alterado?.novos?.has(itemId),
    }));

    return this.imprimirViaCliente(
      tenantId,
      comandaId,
      c.unidadeId ?? null,
      c.abertaPorId ?? null,
      {
        senha: c.senha,
        senhaPrefixo: c.senhaPrefixo ?? null,
        mesa: c.mesa,
        itens: viaClienteItens,
        total: Number(c.total),
        taxaServicoPct: c.taxaServicoPct,
        forma: alterado?.forma ?? c.forma ?? null,
      },
      alterado?.terminal ?? null,
      alterado?.alvo ?? null,
      qrData,
      // Com a lista das que já imprimiram (o destino), o documento ainda dá a QUANTIDADE de vias de cada uma (IMP-R4-05, rodada 4).
      {
        documento,
        cabecalho: alterado?.cabecalho,
        junto: alterado?.junto,
        ...(alterado?.terminal ? { terminalDoPdv: alterado.terminal } : {}),
        ...(alterado?.peloServidorDaLoja ? { peloServidorDaLoja: true } : {}),
        ...(alterado?.primeiroNoPdv ? { primeiroNoPdv: true } : {}),
      },
      pedCanal,
    );
  }

  /**
   * Os itens da via do CLIENTE (o caixa) montados da venda — uma montagem só para a 1ª via e a reimpressão (IMP-R1-13 da
   * auditoria da Impressão, rodada 2, 29/11/2026: a reimpressão não juntava o adicional do canal sem vínculo, e a 2ª via saía
   * sem o "Queijo extra" da 1ª). Os itens vêm na ordem em que foram gravados — sem ordem, a edição da observação de um item
   * invertia a leitura e dois itens de mesmo nome trocavam de adicional (IMP-R2-05); o do canal casa pela descrição e pela
   * quantidade (`adicionaisDoCanalPorItem`).
   */
  private async itensDaViaCliente(tenantId: string, comandaId: string, pedCanal: any | null) {
    const itens = await this.db
      .select()
      .from(comandaItem)
      .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId)))
      .orderBy(comandaItem.createdAt, comandaItem.id);
    const escolhasGravadas = itens.length
      ? await this.db
          .select({
            itemId: comandaItemComplemento.comandaItemId,
            tipo: comandaItemComplemento.tipo,
            nome: comandaItemComplemento.nome,
            // O elo com o nome que o app usa (ERR-2018): "Coca cola" no iFood é a "Coca Cola - Lata" do Regem.
            codigo: complementoOpcao.codigoPdv,
            origem: complementoOpcao.origemExterna,
          })
          .from(comandaItemComplemento)
          .leftJoin(complementoOpcao, and(eq(complementoOpcao.id, comandaItemComplemento.opcaoId), eq(complementoOpcao.tenantId, tenantId)))
          .where(inArray(comandaItemComplemento.comandaItemId, itens.map((it) => it.id)))
          .orderBy(comandaItemComplemento.id)
      : [];
    const doCanal = adicionaisDoCanalPorItem(itens, pedCanal?.itens);
    const codigosDoCanal = codigosDasEscolhasDoCanal(pedCanal?.itens);
    return itens.map((it, i) => {
      const gravadas = escolhasGravadas.filter((e) => e.itemId === it.id);
      const comps = gravadas.map(({ tipo, nome }) => ({ tipo, nome }));
      // Pedido do nosso cardápio já traz as escolhas na descrição do item: não repete.
      let compTexto = textoDasEscolhas(comps, it.descricao);
      let escolhas: { tipo: string | null; nome: string }[] = comps;
      const faltam = escolhasDoCanalQueFaltam(doCanal[i], gravadas, codigosDoCanal);
      if (faltam) {
        compTexto = [compTexto, faltam].filter(Boolean).join(SEPARADOR_ESCOLHAS);
        if (comps.length) escolhas = [...comps, ...escolhasDoTexto(faltam)];
      }
      return {
        itemId: it.id,
        quantidade: Number(it.quantidade),
        descricao: it.descricao,
        precoUnitario: Number(it.precoUnitario),
        complementosTexto: compTexto,
        observacao: it.observacao,
        escolhas, // a via tira da descrição e destaca numa linha própria
      };
    });
  }

  /**
   * Os itens da venda de um pedido de delivery para a TELA (Delivery › Cupons e Relatórios de entrega › Pedidos), pela mesma montagem da
   * via: `descricao` como está gravada (quem tira um item do pedido lê por ela), `nome` sem a lista de escolhas e `complementos` com
   * elas. Até 02/01/2027 a tela recebia só a descrição, e os adicionais do pedido do iFood e da 99 não apareciam.
   */
  async itensDoPedidoNaTela(tenantId: string, comandaId: string) {
    const itens = await this.itensDaViaCliente(tenantId, comandaId, await this.pedidoDeCanalDaComanda(tenantId, comandaId));
    return itens.map(({ itemId, descricao, quantidade, precoUnitario, observacao, complementosTexto, escolhas }) => {
      const aParte = separarEscolhas(descricao, escolhas);
      return { id: itemId, descricao, nome: aParte.descricao, complementos: aParte.escolhas ?? complementosTexto, quantidade, precoUnitario, observacao };
    });
  }

  // O pedido de CANAL de uma venda (delivery, retirada, telefone, marketplaces), ou null. O do totem fica de fora: é venda
  // de balcão, e a via dele segue o modelo do balcão, como sempre.
  private async pedidoDeCanalDaComanda(tenantId: string, comandaId: string): Promise<any | null> {
    // Uma venda é de um pedido só; se um aceite em dobro deixou dois apontando para ela (ERR-251), vale o mais novo.
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.comandaId, comandaId)))
      .orderBy(desc(pedidoExterno.criadoEm), desc(pedidoExterno.id))
      .limit(1);
    return ped && !ehDoTotem(ped.canal) ? ped : null;
  }

  // Venda por canal externo (delivery). Sem caixa: baixa estoque, cria produção
  // (F1), lança no financeiro como 'online' e emite NFC-e se ativo. Reaproveita
  // a mesma lógica da venda de balcão.
  async venderExterno(
    tenantId: string,
    atorId: string | null,
    dto: {
      unidadeId?: string | null;
      cliente?: string | null;
      forma?: string | null;
      origem?: string;
      setorId?: string | null; // setor de produção (ex.: delivery)
      plataforma?: string | null; // ex.: "Cardápio", "iFood"
      senhaPlataforma?: string | null; // senha/nº do pedido na plataforma
      pedidoNumero?: number | null; // nº do pedido no painel do delivery ("PEDIDO #10" na via de produção)
      tipoPedido?: string | null; // DELIVERY | RETIRADA | ENCOMENDA — a linha do tipo na via de produção
      consumo?: string | null; // 'local' | 'viagem' — o pedido do totem: MESA ou VIAGEM na via da cozinha e no KDS
      // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o aviso no alto da via de produção.
      repetido?: { deNumero: number | null; deEm: string | null } | null;
      // Série da senha (R6). Padrão D (delivery) — o comportamento de sempre. O TOTEM
      // manda B: é venda de BALCÃO, e balcão tem uma série só, sem número repetido.
      senhaPrefixo?: string | null;
      // Senha JÁ reservada na criação do pedido (totem em dinheiro): o cliente saiu do
      // totem com esse número impresso; tirar outra aqui faria a cozinha chamar um
      // número diferente do que está na mão dele.
      senhaReservada?: number | null;
      // O ACEITE de um pedido de canal (CAR-C-05 da revisão de 25/11/2026): a reserva do pedido ('novo' → 'confirmado'), a venda e
      // o vínculo da comanda entram NESTA transação — ou tudo, ou o pedido continua 'novo'. Antes eram três gravações: uma queda
      // depois da reserva deixava o pedido 'confirmado' sem comanda (fora da lista de chegada e de toda retomada), e uma queda
      // depois da venda deixava a comanda sem pedido.
      reservarPedido?: string | null;
      // Na NUVEM (ERR-1921): o pedido que o servidor da loja já recebeu é aceito por ELE. A conferência é aqui, depois da reserva
      // e na mesma transação — antes dela, a entrega à loja cruzava com o aceite e o pedido virava duas vendas.
      recusarSeEstaNaLoja?: boolean;
      itens: {
        produtoId?: string | null;
        descricao: string;
        quantidade: number;
        precoUnitario: number;
        observacao?: string | null;
        complementos?: string[] | null; // opcaoIds escolhidos (roteamento por opção/etapa — Fase 1)
        variacaoId?: string | null; // resolvida pelo CÓDIGO PDV no canal externo
        // Adicionais do canal externo, com código PDV. Resolvidos aqui contra
        // `complemento_opcao.codigo_pdv` — é o que permite o adicional baixar estoque.
        complementosCanal?: { nome: string; codigo?: string; quantidade: number; origem?: string }[] | null;
      }[];
    },
  ) {
    if (!dto.itens?.length)
      throw new BadRequestException('Pedido sem itens.');
    const res = await this.db.transaction(async (tx) => {
      // A reserva do pedido, PRIMEIRO e na mesma transação (CAR-C-05): dois aceites juntos — o segundo espera a trava da linha e,
      // relendo, não acha mais 'novo'. Se qualquer passo da venda falhar, a reserva volta junto (o pedido segue 'novo').
      if (dto.reservarPedido) {
        const reservado = await tx
          .update(pedidoExterno)
          .set({ status: 'confirmado', confirmadoEm: new Date(), autoAceiteFalhou: false })
          .where(and(eq(pedidoExterno.id, dto.reservarPedido), eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.status, 'novo'), isNull(pedidoExterno.comandaId)))
          .returning({ id: pedidoExterno.id, unidadeId: pedidoExterno.unidadeId });
        if (!reservado.length) throw new BadRequestException('Pedido já foi aceito.');
        if (dto.recusarSeEstaNaLoja) await recusarSeEstaNaLoja(tx, tenantId, reservado[0].id, reservado[0].unidadeId);
      }
      // Senha LOCAL do PDV (sequência central) — o KDS exibe esta; a senha da
      // plataforma vai como metadado ao lado.
      // Delivery numera a PRÓPRIA sequência (mig 275): com um contador só, a nuvem e o
      // PDV local chegam ao mesmo número quando a internet da loja cai.
      const senhaPrefixo = dto.senhaPrefixo ?? PREFIXO_DELIVERY;
      const senha =
        dto.senhaReservada ??
        (await this.producao.proximaSenha(tx, tenantId, dto.unidadeId ?? null, senhaPrefixo));
      const [cmd] = await tx
        .insert(comanda)
        .values({
          tenantId,
          unidadeId: dto.unidadeId,
          cliente: dto.cliente,
          consumo: dto.consumo ?? null,
          status: 'fechada',
          senha,
          senhaPrefixo,
          forma: dto.forma ?? 'online',
          fechadaEm: new Date(),
          abertaPorId: atorId,
        })
        .returning();

      // Em centavos pela regra única (`common/total-da-venda.ts`, FIN-R2-07): o unitário do canal pode vir com 6 casas (o
      // total da linha ÷ quantidade, INT-R1-01) e a soma em ponto flutuante com `toFixed(2)` perdia o centavo.
      let totalCentavos = 0;
      const itensProducao: ItemProducao[] = [];
      const foraDaProducao: ItemForaDaProducao[] = []; // o resto do pedido — só na via completa da produção
      for (const it of dto.itens) {
        const qtd = Number(it.quantidade) || 1;
        const preco = Number(it.precoUnitario) || 0;
        totalCentavos += centavosDaLinha(preco, qtd);
        let escolhasDaVia: Escolha[] | undefined; // as do nosso cardápio, para a via destacar
        let p: any = null;
        if (it.produtoId) {
          [p] = await tx
            .select()
            .from(produto)
            .where(and(eq(produto.id, it.produtoId), eq(produto.tenantId, tenantId)));
        }
        const [ci] = await tx
          .insert(comandaItem)
          .values({
            tenantId,
            comandaId: cmd.id,
            produtoId: p?.id ?? null,
            // Variação resolvida pelo código PDV do canal: é o `fator_ficha` dela que
            // faz a de 1L baixar mais que a de 500ml.
            variacaoId: it.variacaoId ?? null,
            fichaId: p?.fichaId ?? null,
            descricao: it.descricao,
            quantidade: String(qtd),
            precoUnitario: String(preco),
            observacao: it.observacao ?? null,
            criadoPorId: atorId,
          })
          .returning();
        // Adicionais do canal: resolve por código PDV e PERSISTE. A baixa do delivery
        // acontece só na conclusão (`baixarEstoqueExterno`), que relê daqui — sem
        // gravar, o adicional se perde entre o aceite e a entrega.
        if (p && it.complementosCanal?.length) {
          const { snapshots, naoLigados } = await this.resolverComplementosPorCodigo(
            tx, tenantId, p.id, it.complementosCanal,
          );
          // Uma linha por vez pedida ("2x bacon" = duas linhas), como no balcão.
          for (const sn of this.linhasPorVez(snapshots))
            await tx.insert(comandaItemComplemento).values({
              tenantId,
              comandaItemId: ci.id,
              opcaoId: sn.opcaoId,
              tipo: sn.tipo,
              nome: sn.nome,
              precoDelta: String(sn.precoDelta),
              fichaIngredienteId: sn.fichaIngredienteId,
              itemId: sn.itemId,
              produtoRefId: sn.produtoRefId,
              quantidade: String(sn.quantidade),
            });
          if (naoLigados.length)
            // Loga o MOTIVO real: o lojista precisa saber QUAL adicional não está
            // linkado, senão o estoque some sem explicação.
            this.logger.warn(
              `${dto.plataforma ?? 'canal'}: adicional sem vínculo de código PDV em ` +
                `"${it.descricao}" — não baixou estoque: ${naoLigados.join(', ')}`,
            );
        } else if (p && it.complementos?.length) {
          // Escolhas feitas no NOSSO cardápio (ids das opções). Antes só serviam para rotear a
          // cozinha: nada era gravado, e a conclusão do pedido — que relê daqui — baixava o
          // produto sem o adicional e sem respeitar o "sem cebola". Gravadas como as do balcão,
          // pela mesma regra (código PDV, "Controlar estoque", repetição onde a etapa permite).
          // O preço não muda: o cardápio já mandou o unitário com os adicionais somados.
          const { snapshots } = await this.resolverComplementos(tx, tenantId, p.id, it.complementos);
          for (const sn of snapshots)
            await tx.insert(comandaItemComplemento).values({
              tenantId,
              comandaItemId: ci.id,
              opcaoId: sn.opcaoId,
              tipo: sn.tipo,
              nome: sn.nome,
              precoDelta: String(sn.precoDelta),
              fichaIngredienteId: sn.fichaIngredienteId,
              itemId: sn.itemId,
              produtoRefId: sn.produtoRefId,
              quantidade: String(sn.quantidade),
            });
          escolhasDaVia = snapshots.map((sn: any) => ({ tipo: sn.tipo, nome: sn.nome }));
        }
        // Item do canal que NÃO casou com produto nenhum (código PDV sem cadastro): vai para a cozinha com o nome que o canal
        // mandou. Antes ficava fora do cartão do KDS e só aparecia numa via completa (quando a loja tinha uma) — a cozinha
        // não fazia o item (auditoria do KDS, 11/11/2026; regra do ERR-257: item sem produto tem de aparecer). Sem produto,
        // não tem destino marcado: no papel, sai na impressora padrão da cozinha.
        const doCanalSemCadastro = !p;
        if (p?.vaiParaProducao || doCanalSemCadastro)
          itensProducao.push({
            produto: p ?? produtoDoCanalSemCadastro(it.descricao),
            descricao: it.descricao,
            quantidade: qtd,
            observacao: it.observacao ?? null,
            complementosTexto: (it as any).complementosTexto ?? null,
            comandaItemId: ci.id,
            opcaoIds: (it as any).complementos ?? [], // roteamento por opção/etapa (Fase 1)
            escolhas: escolhasDaVia,
          });
        else foraDaProducao.push({ quantidade: qtd, descricao: it.descricao });
      }
      // Delivery NÃO baixa estoque no aceite: a baixa ocorre só na CONCLUSÃO
      // (entrega). Pedido cancelado antes disso não movimenta estoque.
      const producaoPayloads = await this.producao.criarPedidos(
        tx,
        {
          tenantId,
          unidadeId: dto.unidadeId ?? null,
          comandaId: cmd.id,
          origem: dto.origem ?? 'delivery',
          setorId: dto.setorId ?? null,
          mesa: null,
          senha,
          senhaPrefixo,
          plataforma: dto.plataforma ?? null,
          senhaPlataforma: dto.senhaPlataforma ?? null,
          cliente: dto.cliente ?? null,
          consumo: dto.consumo ?? null,
          tipoPedido: dto.tipoPedido ?? null,
          pedidoNumero: dto.pedidoNumero ?? null,
          repetido: dto.repetido ?? null,
        },
        itensProducao,
        foraDaProducao,
      );
      const total = totalCentavos / 100;
      await tx
        .update(comanda)
        .set({ total: String(total.toFixed(2)) })
        .where(eq(comanda.id, cmd.id));
      // Financeiro: lançamento 'online' sem sessão de caixa (delivery é pré-pago).
      await tx.insert(lancamentoCaixa).values({
        tenantId,
        unidadeId: dto.unidadeId,
        comandaId: cmd.id,
        tipo: 'entrada',
        valor: String(total.toFixed(2)),
        data: await dataDaLoja(tx, tenantId, dto.unidadeId ?? null), // o fuso da loja (FIN-R6-05)
        categoria: 'venda',
        forma: dto.forma ?? 'online',
        descricao: `Venda ${dto.origem ?? 'delivery'}`,
        criadoPorId: atorId,
      });
      // O vínculo da comanda ao pedido reservado, no MESMO commit da venda (CAR-C-05).
      if (dto.reservarPedido)
        await tx.update(pedidoExterno).set({ comandaId: cmd.id }).where(eq(pedidoExterno.id, dto.reservarPedido));
      return { comandaId: cmd.id, total: Number(total.toFixed(2)), producaoPayloads };
    });

    this.producao.emitirNovos(res.producaoPayloads);
    await this.fiscal.emitirSeAtivo(tenantId, atorId, res.comandaId, dto.unidadeId ?? null);
    return res;
  }

  /**
   * A VENDA DO TOTEM CONFERIDA ANTES DE COBRAR: estes itens, com este total, virariam venda agora — e a cozinha saberia
   * dela? Não grava nada — nem comanda, nem senha, nem estoque. Ver `conferencia-do-totem.ts`.
   *
   * O servidor da loja parado é 503, só aqui: a venda que chega já foi paga e é aceita de qualquer jeito.
   */
  async conferirVendaTotem(
    tenantId: string,
    ctx: { unidadeId: string | null; equipamentoId: string | null },
    dto: VendaExternaConferirDto,
  ): Promise<ConferenciaDoTotem> {
    let recusa: RecusaDoTotem | null;
    let itens: Awaited<ReturnType<VendasService['itensDoTotem']>> = [];
    try {
      itens = await this.itensDoTotem(this.db, tenantId, dto.itens);
      recusa = await this.impedimentoDaVendaTotem(tenantId, ctx, itens, dto);
    } catch (e) {
      recusa = recusaDosItens(e);
      if (!recusa) throw e; // falha nossa não é recusa: o totem segue como sempre
    }
    if (recusa) {
      this.logger.warn(
        `venda do totem barrada antes de cobrar: ${recusa.code} — ${recusa.message} (tenant ${tenantId}, equipamento ${ctx.equipamentoId ?? '-'})`,
      );
      return { confere: false, ...recusa };
    }
    const paradoHa = await servidorDaLojaParadoHa(this.db, tenantId, ctx.unidadeId ?? null).catch((e: any) => {
      this.logger.warn(`conferência do totem: não li a situação do servidor da loja (${e?.message ?? e})`);
      return null;
    });
    if (paradoHa != null) throw new TerceiroIndisponivelException(textoDoServidorParado(paradoHa), 'servidor da loja');
    let pausados: string[] = []; // os esgotados e os pausados: o tirado de venda já foi recusado acima
    try {
      pausados = await foraDeVendaNoTotem(this.db, tenantId, ctx.unidadeId ?? null, itens);
    } catch (e: any) {
      this.logger.warn(`conferência do totem: não li o que está fora de venda (${e?.message ?? e})`);
    }
    return { confere: true, totalCentavos: dto.totalCentavos, pausados };
  }

  /**
   * O pedido do totem leva um produto TIRADO DE VENDA (`common/fora-de-venda.ts`)? Sai com o código que o GoGeM já conhece (o de item que
   * não está mais no cardápio): o cliente lê que um item saiu e que nada foi cobrado, e refaz o pedido. Só ANTES de cobrar: a venda que
   * chega paga é aceita (`venderTotem`).
   */
  async foraDeVendaAntesDoTotem(
    tenantId: string,
    unidadeId: string | null,
    itens: { produto: any; escolhas?: { opcaoId?: string | null }[] | null }[],
  ): Promise<RecusaDoTotem | null> {
    const travados = await foraDeVendaAqui(
      this.db,
      tenantId,
      unidadeId,
      itens.map((it) => it.produto.id as string),
      itens.flatMap((it) => (it.escolhas ?? []).map((e) => e.opcaoId)),
    );
    if (!travados.length) return null;
    return { code: RECUSA_DO_TOTEM.codigoNaoEncontrado, message: `Fora de venda nesta loja: ${travados.map((p) => p.nome).join(', ')}. Nada foi cobrado.` };
  }

  /**
   * O que faria esta venda ser recusada DEPOIS de o cliente pagar: um produto tirado de venda, o total que o totem cobraria não é o da
   * venda, ou a nota fiscal não sairia. Nulo = pode cobrar. Vale para o pagamento feito no totem; o dinheiro é cobrado no caixa.
   */
  async impedimentoDaVendaTotem(
    tenantId: string,
    ctx: { unidadeId: string | null; equipamentoId?: string | null },
    itens: { produto: any; quantidade: number; precoUnitario: number; escolhas?: { opcaoId?: string | null }[] | null }[],
    cobranca: { totalCentavos: number; taxaServicoPct?: number },
  ): Promise<RecusaDoTotem | null> {
    const travado = await this.foraDeVendaAntesDoTotem(tenantId, ctx.unidadeId ?? null, itens);
    if (travado) return travado;
    const conta = contaDoTotem(itens, cobranca.taxaServicoPct);
    if (cobranca.totalCentavos !== conta.totalCentavos)
      return {
        code: RECUSA_DO_TOTEM.totalDiferente,
        message: `O totem cobraria R$ ${emReais(cobranca.totalCentavos)} e a venda dá R$ ${emReais(conta.totalCentavos)} pelo cadastro do Regem. Nada foi cobrado.`,
      };
    const motivo = await this.fiscal.conferirParaTotem(
      tenantId,
      ctx.unidadeId ?? null,
      ctx.equipamentoId ?? null,
      itens.map((it) => ({ ...it.produto, descricao: it.produto.nome, quantidade: it.quantidade, precoUnitario: it.precoUnitario })),
      Number(cobranca.taxaServicoPct) || 0,
    );
    return motivo ? { code: RECUSA_DO_TOTEM.notaNaoSairia, message: motivo } : null;
  }

  // L-VEN-1 — Venda de origem externa PAGA por código PDV (totem/autoatendimento).
  // Autenticada por dispositivo (X-Sync-Token). Diferenças vs. venderExterno:
  //  • itens vêm por `codigoPdv` (de-para) — o preço é resolvido no servidor;
  //  • baixa de estoque IMEDIATA (a venda já foi concluída e paga no totem);
  //  • pagamento pré-pago (TEF/PIX) → lançamento por forma, SEM sessão de caixa;
  //  • idempotência pela chave do totem (reenvio nunca duplica venda/baixa/caixa).
  async venderTotem(
    tenantId: string,
    ctx: { unidadeId: string | null; equipamentoId: string | null },
    dto: VendaExternaPdvDto,
  ) {
    if (!dto.itens?.length) throw new BadRequestException('Pedido sem itens.');
    if (!dto.pagamentos?.length)
      throw new BadRequestException('Venda de totem é pré-paga: informe o pagamento.');
    if (!dto.idempotencyKey?.trim())
      throw new BadRequestException('idempotencyKey é obrigatória.');

    const unidadeId = dto.unidadeId ?? ctx.unidadeId ?? null;

    // Idempotência (chave do totem): mesma chave → a MESMA venda, com a MESMA nota. É assim que
    // o totem recupera o cupom quando a primeira resposta se perdeu na rede.
    const [existente] = await this.db
      .select({ id: comanda.id })
      .from(comanda)
      .where(
        and(
          eq(comanda.tenantId, tenantId),
          eq(comanda.idempotencyKey, dto.idempotencyKey),
        ),
      );
    if (existente) return this.retomarVendaTotem(tenantId, existente.id, ctx, unidadeId);

    // De-para: resolve produtos — e os adicionais de cada um — por codigo_pdv. Preço vem do
    // banco (nunca do cliente). Ver `itensDoTotem`.
    const itensTotem = await this.itensDoTotem(this.db, tenantId, dto.itens);

    // O QUE FOI COBRADO TEM DE SER O TOTAL DA VENDA, centavo a centavo (FIN-R2-08). O pagamento do totem já foi capturado
    // (cartão/PIX): antes, até 5 centavos de diferença passavam — a comanda ficava com R$ 50,00 e o caixa com R$ 49,96, sem
    // ninguém saber. Os preços vêm do mesmo cadastro que o totem usa, então diferença é preço velho no totem (ou conta
    // errada): a venda é recusada ANTES de gravar qualquer coisa, com os dois valores, e o totem segue o caminho de
    // pagamento que não virou venda (estorno pelo GoGeM). A recusa fica na trilha com os valores.
    const conta = contaDoTotem(itensTotem, dto.taxaServicoPct);
    const cobradoCentavos = dto.pagamentos.reduce((s, p) => s + Math.round((Number(p.valor) || 0) * 100), 0);
    if (dto.pagamentos.some((p) => !(Number(p.valor) > 0)) || cobradoCentavos !== conta.totalCentavos) {
      await this.auditoria.registrar({
        tenantId,
        atorId: null,
        atorPerfil: 'servico',
        tipo: 'venda',
        acao: 'venda_totem_recusada_valor',
        unidadeId,
        detalhe: {
          idempotencyKey: dto.idempotencyKey,
          totalCentavos: conta.totalCentavos,
          cobradoCentavos,
          pagamentos: dto.pagamentos.map((p) => ({ forma: p.forma, centavos: Math.round((Number(p.valor) || 0) * 100) })),
          equipamentoId: ctx.equipamentoId,
        },
      });
      this.logger.warn(
        `venda do totem recusada: cobrado ${cobradoCentavos} centavos, a venda vale ${conta.totalCentavos} (tenant ${tenantId}, equipamento ${ctx.equipamentoId ?? '-'})`,
      );
      throw new BadRequestException({
        code: RECUSA_DO_TOTEM.totalDiferente,
        message: `O valor cobrado (R$ ${emReais(cobradoCentavos)}) não é o total da venda (R$ ${emReais(conta.totalCentavos)}). A venda não foi registrada: o pagamento precisa ser estornado.`,
        totalCentavos: conta.totalCentavos,
        cobradoCentavos,
      });
    }

    // COM NFC-e, A COZINHA SÓ RECEBE DEPOIS DA NOTA. No totem a compra só termina com o cupom
    // fiscal na mão do cliente: se a nota não sair, a venda é desfeita e o pagamento estornado —
    // e aí a comida já estaria sendo feita para um pedido que não existe mais. A via da cozinha
    // e o cartão do KDS nascem DENTRO da transação (`criarPedidos`), então é ela que espera, não
    // só o aviso (`emitirNovos`). Sem NFC-e (loja sem fiscal, ou este totem desmarcado), nada muda.
    const comNfce = await this.fiscal.totemEmiteNfce(tenantId, unidadeId, ctx.equipamentoId ?? null);

    let res: any;
    try {
      res = await this.db.transaction(async (tx) => {
        const taxa = Number(dto.taxaServicoPct) || 0;
        // Senha do TOTEM (série T, só dele — `common/senha-origem.ts`: na série B do PDV, o contador da nuvem e o do
        // servidor da loja chegavam ao mesmo número). Quando o pedido já ficou retido aguardando o pagamento, ele JÁ tem
        // senha impressa no cupom do cliente — reaproveita.
        const senha =
          (dto as any).senhaReservada ??
          (await this.producao.proximaSenha(tx, tenantId, unidadeId, PREFIXO_TOTEM));
        const formaResumo =
          dto.pagamentos.length > 1 ? 'multiplo' : dto.pagamentos[0].forma;
        const [cmd] = await tx
          .insert(comanda)
          .values({
            tenantId,
            unidadeId,
            cliente: dto.cliente ?? null,
            cpf: dto.cpf ?? null,
            consumo: dto.consumo ?? null,
            senha,
            senhaPrefixo: PREFIXO_TOTEM,
            status: 'fechada',
            idempotencyKey: dto.idempotencyKey,
            taxaServicoPct: String(taxa),
            forma: formaResumo,
            origemEquipamentoId: ctx.equipamentoId,
            fechadaEm: new Date(),
          })
          .returning();

        const itensProducao: ItemProducao[] = [];
        const foraDaProducao: ItemForaDaProducao[] = []; // o resto da venda — só na via completa da produção
        const consumo = new Map<string, number>(); // baixa agregada por item
        const consumoDasLinhas: { id: string; consumo: Map<string, number> }[] = []; // o de cada linha (EST-R3-02, mig 536)
        const vendaDaFicha = await this.vendaDeBalcao(tx, tenantId); // embalagem do balcão

        for (const it of itensTotem) {
          const p = it.produto;
          const qtd = it.quantidade;
          const preco = it.precoUnitario; // produto + adicionais
          const obs = it.observacao ?? null;
          const [ci] = await tx
            .insert(comandaItem)
            .values({
              tenantId,
              comandaId: cmd.id,
              produtoId: p.id,
              fichaId: p.fichaId,
              descricao: p.nome,
              quantidade: String(qtd),
              precoUnitario: String(preco),
              observacao: obs,
            })
            .returning();
          // Os adicionais do item (linhas de opção que o totem mandou depois do produto):
          // gravados na venda, baixam o estoque e vão para a cozinha junto do item.
          for (const sn of it.escolhas)
            await tx.insert(comandaItemComplemento).values({
              tenantId,
              comandaItemId: ci.id,
              opcaoId: sn.opcaoId,
              tipo: sn.tipo,
              nome: sn.nome,
              precoDelta: String(sn.precoDelta),
              fichaIngredienteId: sn.fichaIngredienteId,
              itemId: sn.itemId,
              produtoRefId: sn.produtoRefId,
              quantidade: String(sn.quantidade),
            });
          const daLinha = new Map<string, number>();
          await this.acumularProduto(tx, tenantId, p, 1, qtd, it.escolhas, daLinha, vendaDaFicha);
          somarConsumo(consumo, daLinha);
          consumoDasLinhas.push({ id: ci.id, consumo: daLinha });
          if (p.vaiParaProducao)
            itensProducao.push({
              produto: p,
              descricao: p.nome,
              quantidade: qtd,
              complementosTexto: textoDasEscolhas(it.escolhas),
              observacao: obs,
              comandaItemId: ci.id,
              opcaoIds: it.escolhas.map((s: any) => s.opcaoId), // roteamento por opção/etapa
            });
          else foraDaProducao.push({ quantidade: qtd, descricao: p.nome });
        }

        // Totem: venda concluída e paga → baixa estoque IMEDIATA (difere do delivery).
        await this.lancarSaidas(tx, tenantId, consumo, cmd.id, consumoDasLinhas);

        const producaoPayloads = comNfce
          ? [] // a produção sai em `liberarProducaoTotem`, depois da nota
          : await this.producao.criarPedidos(
              tx,
              {
                tenantId,
                unidadeId,
                comandaId: cmd.id,
                origem: 'totem',
                setorId: null,
                mesa: null,
                senha,
                senhaPrefixo: PREFIXO_TOTEM,
                plataforma: dto.plataforma ?? 'Totem',
                senhaPlataforma: dto.senhaPlataforma ?? null,
                consumo: dto.consumo ?? null,
                cliente: dto.cliente ?? null,
              },
              itensProducao,
              foraDaProducao,
            );

        // O total da regra única, já conferido com o que foi cobrado antes da transação (FIN-R2-07/08): comanda = caixa.
        await tx
          .update(comanda)
          .set({ total: (conta.totalCentavos / 100).toFixed(2) })
          .where(eq(comanda.id, cmd.id));

        // Pré-pago no totem (TEF/PIX): sem sessão de caixa; cada forma entra com o valor EXATO que foi capturado. A data é a da
        // LOJA do totem (FIN-R5-08): às 23h30 de 31/12 em Manaus as parcelas entravam em 01/01 — no exercício seguinte da DRE.
        const dataDoTotem = await dataDaLoja(tx, tenantId, unidadeId);
        for (const pg of dto.pagamentos) {
          await tx.insert(comandaPagamento).values({
            tenantId,
            comandaId: cmd.id,
            forma: pg.forma,
            formaPagamentoId: pg.formaPagamentoId ?? null,
            valor: String(Number(pg.valor).toFixed(2)),
          });
          const ref = [
            pg.nsu ? `NSU ${pg.nsu}` : null,
            pg.autorizacao ? `aut ${pg.autorizacao}` : null,
          ]
            .filter(Boolean)
            .join(' · ');
          await tx.insert(lancamentoCaixa).values({
            tenantId,
            unidadeId,
            comandaId: cmd.id,
            tipo: 'entrada',
            valor: String(Number(pg.valor).toFixed(2)),
            data: dataDoTotem,
            categoria: 'venda',
            forma: pg.forma,
            descricao: ref ? `Venda totem · ${ref}` : 'Venda totem',
          });
        }

        return {
          comandaId: cmd.id,
          senha,
          senhaPrefixo: PREFIXO_TOTEM,
          subtotal: conta.subtotalCentavos / 100,
          taxaServicoPct: taxa,
          total: conta.totalCentavos / 100,
          producaoPayloads,
          itensProducao,
        };
      });
    } catch (e: any) {
      // Corrida: outra requisição com a mesma chave inseriu primeiro (unique). Ela é a dona da
      // venda; esta devolve o resultado dela (esperando, se ainda estiver emitindo a nota).
      if (e?.code === '23505') {
        const [ex] = await this.db
          .select({ id: comanda.id })
          .from(comanda)
          .where(
            and(
              eq(comanda.tenantId, tenantId),
              eq(comanda.idempotencyKey, dto.idempotencyKey),
            ),
          );
        if (ex) return this.retomarVendaTotem(tenantId, ex.id, ctx, unidadeId);
      }
      throw e;
    }

    const { itensProducao, ...venda } = res;
    await this.auditoria.registrar({
      tenantId,
      atorId: null,
      atorPerfil: 'servico',
      tipo: 'venda',
      acao: 'venda_totem',
      entidadeTipo: 'comanda',
      entidadeId: venda.comandaId,
      detalhe: {
        total: venda.total,
        itens: dto.itens.length,
        origem: 'totem',
        equipamentoId: ctx.equipamentoId,
        comNfce,
      },
    });

    let nfce: NfceDoTotem = null;
    if (!comNfce) {
      this.producao.emitirNovos(venda.producaoPayloads);
    } else {
      // K6 — quem imprime o DANFE desta venda é o TOTEM, na impressora ao lado do cliente (a
      // loja não imprime). A resposta segue o contrato de `fiscal/nfce-totem.ts`: o resumo
      // COMPLETO da nota (QR, protocolo, número e série, avisos) e o `danfe` pronto — ou, se a
      // nota não saiu, `nao_emitida` com a etapa e o motivo, e a venda desfeita.
      nfce = await this.concluirFiscalTotem(tenantId, venda.comandaId, unidadeId, ctx.equipamentoId ?? null, {
        itens: itensProducao,
        plataforma: dto.plataforma ?? 'Totem',
        senhaPlataforma: dto.senhaPlataforma ?? null,
      });
    }
    return { ...venda, nfce };
  }

  // ===== O RESULTADO FISCAL DA VENDA DO TOTEM (contrato em `fiscal/nfce-totem.ts`) =====

  /**
   * Emite a nota da venda do totem e, pelo resultado: libera a cozinha (autorizada, contingência)
   * ou DESFAZ a venda (não emitida — o totem estorna o pagamento). Nunca lança por causa do
   * fiscal: a resposta ao totem é sempre um dos casos do contrato.
   */
  private async concluirFiscalTotem(
    tenantId: string,
    comandaId: string,
    unidadeId: string | null,
    terminalId: string | null,
    producao?: { itens?: ItemProducao[]; plataforma?: string | null; senhaPlataforma?: string | null },
  ): Promise<NfceDoTotem> {
    const r = await this.fiscal.emitirParaTotem(tenantId, comandaId, unidadeId, terminalId);
    if (r.erro) {
      try {
        await this.desfazerVendaTotem(tenantId, comandaId, motivoVendaDesfeita(r.erro), {
          acao: 'venda_totem_desfeita_sem_nfce',
          descricaoEstorno: 'Estorno · venda do totem sem NFC-e',
        });
      } catch (e: any) {
        // A nota não saiu e a venda NÃO foi desfeita: o totem vai estornar mesmo assim (é o que
        // o contrato manda), e o caixa da loja fica com uma venda que não aconteceu. Tem de ficar
        // gritado no log — é conserto manual (V11).
        this.logger.error(
          `Venda do totem ${comandaId} ficou SEM NFC-e e NÃO foi desfeita — conferir estoque e caixa: ${e?.message ?? e}`,
        );
      }
      return r.nfce;
    }
    // Autorizada ou em contingência — ou o fiscal foi desligado no meio (null): a venda vale.
    await this.liberarProducaoTotem(tenantId, comandaId, producao);
    return r.nfce;
  }

  /**
   * Cria a produção (KDS + via da cozinha) da venda do totem UMA vez só: a comanda fica travada
   * na transação e, se já houver pedido de produção, nada é criado. A repetição da liberação
   * passa por aqui também — é o que conserta a venda cuja nota saiu e o processo caiu antes da
   * cozinha. Só a venda FECHADA produz: a desfeita não, e o pagamento que não passou ('falha') nem é venda.
   */
  private async liberarProducaoTotem(
    tenantId: string,
    comandaId: string,
    producao?: { itens?: ItemProducao[]; plataforma?: string | null; senhaPlataforma?: string | null },
  ) {
    const payloads = await this.db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(comanda)
        .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)))
        .for('update');
      if (c?.status !== 'fechada') return [];
      const [ja] = await tx
        .select({ id: producaoPedido.id })
        .from(producaoPedido)
        .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.comandaId, comandaId)))
        .limit(1);
      if (ja) return [];
      // Os itens da venda: a produção (se a lista da primeira requisição se perdeu, é refeita daqui) e o resto, que só a
      // via completa mostra.
      const linhas = await tx
        .select({ item: comandaItem, prod: produto })
        .from(comandaItem)
        .leftJoin(produto, eq(produto.id, comandaItem.produtoId))
        .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId)));
      const foraDaProducao = linhas
        .filter((l) => !l.prod?.vaiParaProducao)
        .map((l) => ({ quantidade: Number(l.item.quantidade) || 1, descricao: l.item.descricao }));
      let itens = producao?.itens;
      if (!itens) {
        // Retomada (a lista da primeira requisição se perdeu): reconstrói dos itens da comanda — com os ADICIONAIS de
        // cada um. Sem eles, a cozinha fazia o lanche sem o bacon que o cliente pagou.
        const escolhas = linhas.length
          ? await tx
              .select({
                comandaItemId: comandaItemComplemento.comandaItemId,
                opcaoId: comandaItemComplemento.opcaoId,
                tipo: comandaItemComplemento.tipo,
                nome: comandaItemComplemento.nome,
              })
              .from(comandaItemComplemento)
              .where(
                and(
                  eq(comandaItemComplemento.tenantId, tenantId),
                  inArray(comandaItemComplemento.comandaItemId, linhas.map((l) => l.item.id)),
                ),
              )
              .orderBy(comandaItemComplemento.createdAt, comandaItemComplemento.nome, comandaItemComplemento.id)
          : [];
        itens = linhas
          .filter((l) => l.prod?.vaiParaProducao)
          .map((l) => {
            const doItem = escolhas.filter((e) => e.comandaItemId === l.item.id);
            return {
              produto: l.prod,
              descricao: l.item.descricao,
              quantidade: Number(l.item.quantidade) || 1,
              complementosTexto: textoDasEscolhas(doItem),
              observacao: l.item.observacao ?? null,
              comandaItemId: l.item.id,
              opcaoIds: doItem.map((e) => e.opcaoId).filter((id): id is string => !!id),
            };
          });
      }
      if (!itens.length) return [];
      return this.producao.criarPedidos(
        tx,
        {
          tenantId,
          unidadeId: c.unidadeId ?? null,
          comandaId,
          origem: 'totem',
          setorId: null,
          mesa: null,
          senha: c.senha ?? null,
          senhaPrefixo: c.senhaPrefixo ?? PREFIXO_TOTEM,
          plataforma: producao?.plataforma ?? 'Totem',
          senhaPlataforma: producao?.senhaPlataforma ?? null,
          consumo: c.consumo ?? null,
          cliente: c.cliente ?? null,
        },
        itens,
        foraDaProducao,
      );
    });
    this.producao.emitirNovos(payloads);
  }

  /** Quanto dura, no máximo, uma liberação viva: 10 s de SEFAZ + contingência + folga. */
  private static readonly ESPERA_VENDA_TOTEM_MS = 25_000;

  /**
   * A REPETIÇÃO da venda do totem (mesma chave, ou a liberação chamada de novo): devolve o
   * resultado que a primeira teve — a mesma nota, com o DANFE remontado do XML, ou a mesma
   * `nao_emitida`. Se a primeira ainda está emitindo, ESPERA por ela (nunca dispara uma segunda
   * emissão em paralelo — seriam duas notas para a mesma venda). Se a primeira morreu no meio
   * (a venda está parada há mais que o tempo de uma liberação viva), ASSUME e conclui.
   */
  async retomarVendaTotem(
    tenantId: string,
    comandaId: string,
    ctx: { unidadeId: string | null; equipamentoId?: string | null },
    unidadeId: string | null,
  ): Promise<any> {
    const limite = Date.now() + VendasService.ESPERA_VENDA_TOTEM_MS;
    for (;;) {
      const [c] = await this.db
        .select()
        .from(comanda)
        .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
      if (!c) throw new NotFoundException('Venda não encontrada.');
      const base = {
        comandaId: c.id,
        senha: c.senha ?? null,
        senhaPrefixo: c.senhaPrefixo ?? null,
        total: Number(c.total) || 0,
        idempotente: true,
      };
      if (c.status === 'cancelada')
        return {
          ...base,
          nfce: nfceNaoEmitida(
            erroDaVendaDesfeita(c.motivoCancelamento) ?? {
              etapa: 'interno',
              codigo: null,
              motivo: `A venda foi desfeita${c.motivoCancelamento ? `: ${c.motivoCancelamento}` : '.'}`.slice(0, 400),
              repete: false,
            },
          ),
        };
      // A chave é de um pagamento que o totem JÁ registrou como falha: não existe venda. Devolver sucesso daria senha a
      // quem não tem pedido — quem chamou devolve o pagamento.
      if (c.status === 'falha')
        throw new ConflictException({
          code: RECUSA_DO_TOTEM.registradoComoFalha,
          message: `Este pagamento já está registrado como não concluído${c.motivoCancelamento ? ` (${c.motivoCancelamento})` : ''}: a venda não existe, e o pagamento precisa ser estornado.`.slice(0, 400),
        });

      const emitida = await this.fiscal.nfceDaComandaParaTotem(tenantId, comandaId);
      if (emitida) {
        await this.liberarProducaoTotem(tenantId, comandaId);
        return { ...base, nfce: emitida };
      }
      const loja = c.unidadeId ?? unidadeId;
      if (!(await this.fiscal.totemEmiteNfce(tenantId, loja, ctx.equipamentoId ?? null))) {
        await this.liberarProducaoTotem(tenantId, comandaId);
        return { ...base, nfce: null };
      }
      // NFC-e esperada e ainda sem desfecho: a primeira liberação está emitindo agora — ou morreu.
      if (await this.assumirVendaTotemParada(tenantId, comandaId)) {
        this.logger.warn(`Venda do totem ${comandaId} estava parada sem nota: retomada pela repetição.`);
        const nfce = await this.concluirFiscalTotem(tenantId, comandaId, loja, ctx.equipamentoId ?? null);
        return { ...base, nfce };
      }
      if (Date.now() > limite)
        throw new ServiceUnavailableException(
          'A venda ainda está sendo concluída (a nota fiscal está em emissão). Tente de novo em instantes.',
        );
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  /**
   * Trava otimista para a retomada: só UMA repetição assume, e só quando a venda está parada há
   * mais que o tempo de uma liberação viva — a primeira requisição, se viva, termina antes disso.
   * O `update` é atômico: duas repetições ao mesmo tempo, uma leva e a outra volta a esperar.
   */
  private async assumirVendaTotemParada(tenantId: string, comandaId: string): Promise<boolean> {
    const segundos = VendasService.ESPERA_VENDA_TOTEM_MS / 1000;
    const r: any = await this.db.execute(sql`
      update comanda set updated_at = now()
       where id = ${comandaId}::uuid and tenant_id = ${tenantId}::uuid
         and status = 'fechada'
         and updated_at < now() - make_interval(secs => ${segundos})
      returning id`);
    return ((r.rows ?? r) as any[]).length > 0;
  }

  /**
   * Desfaz a venda do totem: estoque volta, caixa estornado (cada lançamento na sua forma), a
   * cozinha cancela o que recebeu, e a comanda fica cancelada com o motivo. É o `estornar` da
   * venda externa, com o rótulo do totem.
   */
  private async desfazerVendaTotem(
    tenantId: string,
    comandaId: string,
    motivo: string,
    opts: { acao: string; descricaoEstorno: string },
  ) {
    return this.estornarVendaExterna(tenantId, null, 'servico', comandaId, motivo, true, opts);
  }

  /**
   * F — o DANFE não saiu no papel do totem. A compra só termina com o cupom na mão do cliente,
   * então: o pedido de cancelamento das notas fica GRAVADO primeiro (se o processo cair, o job
   * o executa), a venda é desfeita, e a nota autorizada é cancelada já (110111). A de
   * contingência não se inutiliza — fica agendada para quando a fila a autorizar.
   * Idempotente: repetir devolve a mesma situação, sem desfazer duas vezes.
   */
  async desfazerVendaTotemSemCupom(tenantId: string, comandaId: string, motivo?: string | null) {
    const [c] = await this.db
      .select({ id: comanda.id, status: comanda.status })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Venda não encontrada.');
    await this.fiscal.agendarCancelamentosDaVenda(tenantId, comandaId, JUSTIFICATIVA_CUPOM_NAO_IMPRESSO);
    if (c.status !== 'cancelada')
      await this.desfazerVendaTotem(
        tenantId,
        comandaId,
        `Cupom fiscal não impresso no totem${motivo?.trim() ? `: ${motivo.trim()}` : ''}`.slice(0, 400),
        { acao: 'venda_totem_desfeita_sem_cupom', descricaoEstorno: 'Estorno · cupom fiscal não impresso no totem' },
      );
    return this.fiscal.cancelarNotasDaVendaDesfeita(tenantId, comandaId, JUSTIFICATIVA_CUPOM_NAO_IMPRESSO, {
      prazoMs: PRAZO_AUTORIZACAO_TOTEM_MS,
    });
  }

  // Estorna uma venda externa (delivery cancelado). Como não passa por caixa,
  // reverte estoque (entrada inversa) e o lançamento 'online', sem exigir sessão.
  // `reaproveitado` (mig 128): true = o insumo baixado foi REUTILIZADO → devolve ao
  // estoque (entrada inversa). false = virou PERDA → a saída permanece (o insumo se
  // perdeu) e a decisão fica registrada na comanda para relatório.
  async estornarVendaExterna(
    tenantId: string,
    atorId: string | null,
    atorPerfil: string,
    comandaId: string,
    motivo?: string,
    reaproveitado = true,
    // O totem desfaz a venda por outro motivo (nota que não saiu, cupom que não imprimiu) e o
    // lançamento/auditoria têm de dizer isso — "delivery cancelado" ali confundiria o caixa.
    rotulo: { acao?: string; descricaoEstorno?: string } = {},
  ) {
    // Quantas saídas de estoque a venda tinha: quem chama diz ao operador o que ACONTECEU com o
    // insumo (voltou, ficou baixado como perda, ou nada tinha saído) — não o que se supõe.
    let saidasDaVenda = 0;
    // A venda já estava desfeita (outro estorno chegou antes): nada a repetir — nem a cozinha nem a auditoria (INT-R1-03).
    let jaEstavaCancelada = false;
    await this.db.transaction(async (tx) => {
      // `for update` (PDV-D-01 da revisão de 25/11/2026), como o `cancelar` do PDV: dois estornos juntos da mesma venda
      // externa (o painel e o canal, duas abas) — o segundo espera, relê "cancelada" e sai. Antes, os dois passavam pela
      // conferência de "já estornado" e lançavam duas saídas contra a mesma entrada.
      const [c] = await tx
        .select()
        .from(comanda)
        .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)))
        .for('update');
      if (!c) throw new NotFoundException('Comanda não encontrada');
      if (c.status === 'cancelada') {
        jaEstavaCancelada = true;
        return;
      }

      const saidas = await tx
        .select()
        .from(movimentoEstoque)
        .where(
          and(
            eq(movimentoEstoque.tenantId, tenantId),
            eq(movimentoEstoque.refTipo, 'venda'),
            eq(movimentoEstoque.refId, comandaId),
          ),
        );
      saidasDaVenda = saidas.length;
      // Só devolve ao estoque se o insumo foi REUTILIZADO. Em caso de PERDA a saída
      // original permanece (o insumo realmente se perdeu) — nada a estornar.
      if (reaproveitado) {
        const diaDoEstorno = saidas.length ? await this.diaDaVenda(tx, tenantId, comandaId) : null; // o dia na loja (EST-R1-60)
        for (const m of saidas) {
          const [volta] = await tx
            .insert(movimentoEstoque)
            .values({
              tenantId,
              itemId: m.itemId,
              tipo: 'entrada',
              quantidade: m.quantidade,
              custoUnitario: m.custoUnitario ?? undefined,
              motivo: 'estorno',
              refTipo: 'estorno',
              refId: comandaId,
              data: diaDoEstorno!,
            })
            .returning({ id: movimentoEstoque.id });
          // Volta para o lote de ORIGEM (mig 248). Devolver só ao estoque geral
          // deixaria o lote consumido para sempre e o alerta de validade cego para
          // mercadoria que voltou à prateleira.
          if (volta) await devolverLotes(tx, tenantId, m.id, volta.id);
        }
      }
      // Registra a decisão (só quando houve baixa de fato) para relatório/auditoria.
      if (saidas.length) {
        await tx
          .update(comanda)
          .set({ estoqueReaproveitado: reaproveitado, updatedAt: new Date() })
          .where(eq(comanda.id, comandaId));
      }
      // Venda externa paga fora do caixa: o estorno fica fora de sessão, como o lançamento original. A que foi recebida
      // num caixa (retirada paga no balcão, dinheiro da entrega) estorna no caixa dela se ele ainda está aberto, senão no
      // caixa aberto agora do mesmo lugar (PDV-D-02 — `estornarLancamentos`). Cada entrada na sua forma.
      await this.estornarLancamentos(
        tx, tenantId, comandaId, undefined, rotulo.descricaoEstorno ?? 'Estorno · delivery cancelado', atorId,
      );
      await tx
        .update(comanda)
        .set({
          status: 'cancelada',
          canceladaEm: new Date(),
          canceladaPorId: atorId,
          motivoCancelamento: motivo,
        })
        .where(eq(comanda.id, comandaId));
    });
    // O segundo estorno da mesma venda (o canal repetindo o cancelamento enquanto o primeiro desfazia) não refaz o aviso à
    // cozinha nem grava outra auditoria: antes a transação saía cedo, mas o que vem depois dela rodava de novo.
    if (jaEstavaCancelada) return { ok: true, saidasDaVenda: 0, jaEstavaCancelada: true };
    // Avisa a produção/KDS: os pedidos dessa comanda saem da fila (cancelados).
    await this.producao
      .cancelarPorComanda(tenantId, atorId, comandaId, motivo)
      .catch(() => {});
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'venda',
      acao: rotulo.acao ?? 'cancelou_delivery',
      entidadeTipo: 'comanda',
      entidadeId: comandaId,
      detalhe: { motivo: motivoDoCancelamentoNaTrilha(motivo) },
    });
    return { ok: true, saidasDaVenda };
  }

  // Emite a NFC-e de uma comanda (botão "NF" do delivery). Usa a config fiscal.
  async emitirNf(tenantId: string, atorId: string, comandaId: string) {
    return this.fiscal.emitir(tenantId, atorId, comandaId);
  }

  // Baixa de estoque do delivery na CONCLUSÃO (entrega). Idempotente pelo ref
  // (índice único em lancarSaidas). Recalcula o consumo a partir dos itens.
  // `comEmbalagem = false`: o pedido foi cancelado como PERDA ainda na cozinha — o insumo da
  // receita se perdeu, mas a embalagem e os outros custos só de delivery nem chegaram a ser usados.
  // `txDeQuemChama` (EST-R2-06): o reflexo da conclusão do canal grava o status E a baixa na MESMA transação — a baixa que
  // falha desfaz o "concluído" e o canal repete o aviso, em vez de o pedido ficar concluído sem a saída do estoque.
  // A VENDA JÁ DESFEITA não baixa (EST-R4-02 da auditoria do Estoque, rodada 4): a baixa que caiu na conclusão é refeita
  // depois (a rotina `BaixaDoConcluidoProcessor`, o "concluído" repetido do canal), e o gerente pode cancelar o cupom no meio —
  // a rotina lançava as 3 latas como venda de um cupom cancelado. Agora a baixa pega a MESMA trava do cancelamento (`for
  // update` na comanda, como `cancelar` e `estornarVendaExterna`) e relê a situação na transação que grava as saídas:
  // cancelada → 'venda_desfeita', nada sai (o reaproveitamento ou a perda que o cancelamento registrou valem). Quem chegou
  // primeiro decide: o cancelamento que espera a baixa vê a saída e a devolve.
  // A BAIXA DA COMANDA JÁ FEITA não se refaz (EST-R1-51, auditoria do Estoque R1b): a venda paga no totem baixa NA HORA (o pão e a
  // embalagem do balcão, `venderTotem`), e a entrega do mesmo pedido (`entregarBalcao`, o pronto que conclui, o "Receber") chamava
  // esta conta de novo — o índice da saída recusava o pão repetido, mas a embalagem do DELIVERY (outro insumo) entrava como saída
  // nova, e a ficha trocada no meio fazia sair o pão novo junto do antigo. Agora, com a comanda travada, a baixa que já aconteceu
  // decide (`baixaDaComandaFeita`: a saída de venda gravada, ou o consumo registrado em todas as linhas — também quando deu zero)
  // e nada é recalculado: 'ja_baixada'. O pedido cobrado na entrega, que ainda não baixou nada, faz aqui a primeira baixa.
  async baixarEstoqueExterno(
    tenantId: string,
    comandaId: string,
    comEmbalagem = true,
    txDeQuemChama?: any,
  ): Promise<'baixou' | 'ja_baixada' | 'venda_desfeita'> {
    const baixar = async (tx: any): Promise<'baixou' | 'ja_baixada' | 'venda_desfeita'> => {
      const [c] = await tx
        .select({ status: comanda.status })
        .from(comanda)
        .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)))
        .for('update');
      if (c?.status === 'cancelada') return 'venda_desfeita';
      if (await this.baixaDaComandaFeita(tx, tenantId, comandaId)) return 'ja_baixada';
      const itens = await tx
        .select()
        .from(comandaItem)
        .where(
          and(
            eq(comandaItem.tenantId, tenantId),
            eq(comandaItem.comandaId, comandaId),
          ),
        );
      const consumo = new Map<string, number>();
      const consumoDasLinhas: { id: string; consumo: Map<string, number> }[] = []; // o de cada linha (EST-R3-02, mig 536)
      for (const it of itens) {
        // pedido externo → baixa também a embalagem do delivery
        const doItem = await this.consumoDoItem(tx, tenantId, it, comEmbalagem ? PEDIDO_EXTERNO : SO_INGREDIENTES);
        somarConsumo(consumo, doItem);
        consumoDasLinhas.push({ id: it.id, consumo: doItem });
      }
      await this.lancarSaidas(tx, tenantId, consumo, comandaId, consumoDasLinhas);
      return 'baixou';
    };
    if (txDeQuemChama) return baixar(txDeQuemChama);
    return this.db.transaction(baixar);
  }

  /**
   * A baixa da comanda INTEIRA já aconteceu? (EST-R1-51) Decide pelo que está GRAVADO, nunca pela ficha de agora (V143): alguma
   * saída de venda da comanda (`ref_tipo = 'venda'`) — a baixa é sempre da comanda inteira, numa transação (`lancarSaidas`) —, ou,
   * sem saída nenhuma, o consumo registrado em TODAS as linhas (`comanda_item.consumo_registrado`, mig 536): é a marca da baixa que
   * deu zero (`{}`), gravada pela própria `lancarSaidas`. Banco sem a coluna (servidor da loja sem a mig 536): só a saída decide.
   * Roda na transação de quem chama, com a comanda já travada.
   */
  private async baixaDaComandaFeita(tx: any, tenantId: string, comandaId: string): Promise<boolean> {
    const saida: any = await tx.execute(sql`
      select exists (
        select 1 from movimento_estoque
         where tenant_id = ${tenantId} and ref_tipo = 'venda' and ref_id = ${comandaId} and tipo = 'saida'
      ) as saiu`);
    if ((saida.rows ?? saida)[0]?.saiu === true) return true;
    if (!(await temConsumoPorLinha(tx))) return false;
    const linhas: any = await tx.execute(sql`
      select count(*)::int as linhas, count(*) filter (where consumo_registrado is null)::int as sem_registro
        from comanda_item
       where tenant_id = ${tenantId} and comanda_id = ${comandaId}`);
    const l = (linhas.rows ?? linhas)[0];
    return Number(l?.linhas) > 0 && Number(l?.sem_registro) === 0;
  }

  /**
   * O CONSUMO de UM item da venda (insumo → quantidade, para a quantidade inteira do item): produto, variação, combo,
   * ficha técnica e os adicionais gravados dele — a MESMA conta da baixa da venda (`acumularProduto`). Só lê.
   */
  private async consumoDoItem(tx: any, tenantId: string, it: any, venda: VendaDaFicha): Promise<Map<string, number>> {
    const consumo = new Map<string, number>();
    if (!it.produtoId) return consumo;
    const [p] = await tx
      .select()
      .from(produto)
      .where(and(eq(produto.id, it.produtoId), eq(produto.tenantId, tenantId)));
    if (!p) return consumo;
    // ANTES: passava `1` de fator e `[]` de complementos — literalmente descartando
    // a variação e TODOS os adicionais. Resultado: adicional vendido no canal saía
    // do estoque sem registro, e a variação de 1L baixava a mesma ficha da de 500ml.
    const fatorFicha = await this.fatorDaVariacao(tx, tenantId, it.variacaoId);
    const comps = await this.escolhasDaLinha(tx, tenantId, it.id);
    await this.acumularProduto(tx, tenantId, p, fatorFicha, Number(it.quantidade) || 1, comps, consumo, venda);
    return consumo;
  }

  /** O fator da ficha da variação vendida (a de 1 L baixa o dobro da de 500 ml); sem variação, 1. */
  private async fatorDaVariacao(tx: any, tenantId: string, variacaoId: string | null | undefined): Promise<number> {
    if (!variacaoId) return 1;
    const [v] = await tx
      .select({ fatorFicha: produtoVariacao.fatorFicha })
      .from(produtoVariacao)
      .where(and(eq(produtoVariacao.id, variacaoId), eq(produtoVariacao.tenantId, tenantId)));
    return v ? Number(v.fatorFicha) || 1 : 1;
  }

  /**
   * As escolhas gravadas numa linha da venda (`comanda_item_complemento`). A ordem é a da lista na tela: a venda grava todas na
   * mesma transação (o `created_at` empata, ERR-379), então o nome desempata — a lista sai sempre igual.
   */
  private async escolhasDaLinha(tx: any, tenantId: string, comandaItemId: string): Promise<any[]> {
    return tx
      .select()
      .from(comandaItemComplemento)
      .where(and(eq(comandaItemComplemento.comandaItemId, comandaItemId), eq(comandaItemComplemento.tenantId, tenantId)))
      .orderBy(comandaItemComplemento.createdAt, comandaItemComplemento.nome, comandaItemComplemento.id);
  }

  /**
   * As PARTES de uma linha da venda, para a perda do cancelamento (pedido do dono, 06/12/2026 — "a perda é somente a batata"): o
   * próprio produto (`base`: a ficha, com o que foi tirado, ou o item de revenda; no combo, um `combo:` por componente) e cada
   * escolha que não é "tirar" (`comp:`). O consumo de cada uma é o pedaço da MESMA conta da baixa (`acumularProduto`) — a soma
   * das partes é o consumo da linha (`partes-da-perda.ts`). Parte que não baixa nada (sem ficha ligada, "Controlar estoque"
   * desligado) também aparece: a linha de Desperdício é o registro do que se perdeu. Só lê.
   */
  private async partesDoItem(tx: any, tenantId: string, it: any, venda: VendaDaFicha): Promise<ParteDoItem[]> {
    const partes: ParteDoItem[] = [];
    if (!it.produtoId) return partes;
    const [p] = await tx
      .select()
      .from(produto)
      .where(and(eq(produto.id, it.produtoId), eq(produto.tenantId, tenantId)));
    if (!p) return partes;
    const fatorFicha = await this.fatorDaVariacao(tx, tenantId, it.variacaoId);
    const comps = await this.escolhasDaLinha(tx, tenantId, it.id);
    const qtd = Number(it.quantidade) || 1;
    const tirar = comps.filter((c: any) => c.tipo === 'remover');
    if (p.tipo === 'combo') {
      const abertos = new Set<string>([p.id]);
      for (const c of await this.componentesDoCombo(tx, tenantId, p.id)) {
        const consumo = new Map<string, number>();
        if (p.controlaEstoque)
          await this.acumularComponenteDoCombo(tx, tenantId, c, qtd, fatorFicha, consumo, venda, abertos);
        partes.push({ chave: `combo:${c.linhaId}`, descricao: String(c.nome ?? 'Componente'), porUnidade: Number(c.q) || 1, consumo });
      }
      // O "tirar" não mexe no combo; o que ele leva por conta própria (nada, no cadastro de hoje) fica numa parte do combo.
      const resto = new Map<string, number>();
      await this.acumularProduto(tx, tenantId, { controlaEstoque: false }, 1, qtd, tirar, resto, venda);
      if (resto.size) partes.push({ chave: 'base', descricao: String(p.nome), porUnidade: 1, consumo: resto });
    } else {
      // O produto com o que foi TIRADO dele ("sem cebola" não sai do estoque). No trio, é o lanche: o nome da ficha.
      const consumo = new Map<string, number>();
      await this.acumularProduto(tx, tenantId, p, fatorFicha, qtd, tirar, consumo, venda);
      let descricao = String(p.nome);
      if (p.fichaId) {
        const [f] = await tx
          .select({ nome: fichaTecnica.nome })
          .from(fichaTecnica)
          .where(and(eq(fichaTecnica.id, p.fichaId), eq(fichaTecnica.tenantId, tenantId)));
        if (f?.nome) descricao = String(f.nome);
      }
      partes.push({ chave: 'base', descricao, porUnidade: 1, consumo });
    }
    for (const c of comps) {
      if (c.tipo === 'remover') continue;
      const consumo = new Map<string, number>();
      await this.acumularProduto(tx, tenantId, { controlaEstoque: false }, 1, qtd, [c], consumo, venda);
      partes.push({ chave: `comp:${c.id}`, descricao: String(c.nome ?? 'Escolha'), porUnidade: Number(c.quantidade) || 1, consumo });
    }
    return partes;
  }

  /**
   * PERDA DOS ITENS MARCADOS no cancelamento (pedido do dono, 28/10/2026: "abrir o pedido com os itens marcados; o que
   * não se perdeu o usuário desmarca; só os outros dão baixa, considerando a ficha técnica"). Para cada item:
   *  • uma linha em `desperdicio` — o que aparece em Estoque › Desperdício ("Cancelamento · Pedido #10 · 2× X-Burger"),
   *    com o custo dos insumos (custo médio da loja da venda);
   *  • a saída dos insumos dele como DESPERDÍCIO (`motivo`/`ref_tipo` 'desperdicio', ref = a linha acima): o CMV conta
   *    como perda, não como venda — antes a perda saía como "venda" e nunca aparecia em Desperdício.
   * `selecao`: os itens (e quanto de cada um; sem quantidade, o item inteiro) ou 'todos'. Item de outra venda = 400.
   * PARTES (pedido do dono, 06/12/2026 — "o trio: tem momentos que a perda é somente a batata"): o item com `partes` lança uma linha
   * em Desperdício por parte marcada ("1× Batata Frita - Media (TRIO 07)"), com a saída só dos insumos dela; o resto do item volta
   * ao estoque com o estorno da venda, como o item desmarcado. A parte sai do registrado da linha (`partes-da-perda.ts`).
   * Ids tirados do item e da parte (V42): registrar de novo — ou a outra ponta do sincronismo — não registra duas vezes.
   * Roda na transação de quem chama. Devolve quantos itens entraram (o item com partes conta uma vez) e o custo total.
   */
  async registrarPerdaDosItens(
    tx: any,
    tenantId: string,
    comandaId: string,
    selecao: ItemDaPerda[] | 'todos',
    opts: { venda: VendaDaFicha; atorId: string | null; rotulo: string },
  ): Promise<{ itens: number; custo: number }> {
    const [c] = await tx
      .select({ unidadeId: comanda.unidadeId })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Venda não encontrada.');
    const escolhidos = await this.itensDaPerda(tx, tenantId, comandaId, selecao);
    // O CONSUMO REGISTRADO da venda (EST-R3-02 da auditoria do Estoque, rodada 3): a perda sai do que a venda REALMENTE baixou,
    // atribuído a cada item (`consumo-registrado.ts`) — não da composição de agora. O combo de 3 latas que passou a ter 4 sucos,
    // cancelado com 1 de 2 perdido, lançava 4 sucos como desperdício; agora, 3 latas. Sem saída registrada, a composição de agora.
    // A atribuição que não é certa (rodada 4) recusa com 409 — nada muda na transação de quem chama.
    const doRegistrado = await this.consumoRegistradoDaPerda(tx, tenantId, comandaId, escolhidos);
    // As partes escolhidas, conferidas contra o registrado da linha (a composição que mudou depois da venda recusa com 409).
    const dasPartes = await this.perdaDasPartesEscolhidas(tx, tenantId, comandaId, escolhidos, doRegistrado, opts.venda);
    const unidadeId = c.unidadeId ?? null;
    // O dia da perda na loja da venda (EST-R1-60): o desperdício e a saída dele, como a baixa da venda.
    const dia = escolhidos.length ? await diaDaLojaDoEstoque(tx, tenantId, unidadeId) : '';
    let n = 0;
    let custoTotal = 0;
    for (const { it, qtd, partes } of escolhidos) {
      if (partes) {
        let entrou = false;
        for (const pp of dasPartes.get(it.id) ?? []) {
          const qtdDaParte = Number((pp.qtd * pp.parte.porUnidade).toFixed(4));
          const custo = await this.lancarPerda(tx, tenantId, unidadeId, opts.atorId, {
            id: uuidDeChave('perda-cancelamento', tenantId, it.id, pp.parte.chave),
            descricao: `Cancelamento · ${opts.rotulo} · ${qtdDaParte}× ${pp.parte.descricao} (${it.descricao})`,
            quantidade: qtdDaParte,
            consumo: pp.consumo,
            dia,
          });
          if (custo == null) continue; // já registrada (aqui ou do outro lado do sync)
          entrou = true;
          custoTotal += custo;
        }
        if (entrou) n++;
        continue;
      }
      const inteiro = doRegistrado ? (doRegistrado.get(it.id) ?? new Map<string, number>()) : await this.consumoDoItem(tx, tenantId, it, opts.venda);
      const fracao = qtd / (Number(it.quantidade) || 1);
      const consumo = new Map<string, number>();
      for (const [insumo, q] of inteiro) if (q * fracao > 0) consumo.set(insumo, q * fracao);
      const custo = await this.lancarPerda(tx, tenantId, unidadeId, opts.atorId, {
        id: uuidDeChave('perda-cancelamento', tenantId, it.id),
        descricao: `Cancelamento · ${opts.rotulo} · ${qtd}× ${it.descricao}`,
        quantidade: qtd,
        consumo,
        dia,
      });
      if (custo == null) continue; // já registrado (aqui ou do outro lado do sync)
      n++;
      custoTotal += custo;
    }
    if (n) this.events.emit('estoque.baixado', { tenantId });
    return { itens: n, custo: Number(custoTotal.toFixed(2)) };
  }

  /**
   * UMA linha da perda: a linha em `desperdicio` (o que aparece em Estoque › Desperdício, com o custo médio dos insumos na loja da
   * venda) e a saída de cada insumo como DESPERDÍCIO (ref = a linha), com os lotes. Devolve o custo, ou `null` se a linha já
   * existia (o id é da chave: nada se repete). `l.dia` = o dia de agora na loja da venda (EST-R1-60), nunca o de São Paulo.
   */
  private async lancarPerda(
    tx: any,
    tenantId: string,
    unidadeId: string | null,
    atorId: string | null,
    l: { id: string; descricao: string; quantidade: number; consumo: Map<string, number>; dia: string },
  ): Promise<number | null> {
    const consumo: { insumo: string; q: number; custo: number | null }[] = [];
    let custoTotal = 0;
    for (const [insumo, q] of l.consumo) {
      if (q <= 0) continue;
      const custo = await custoMedioDaSaida(tx, tenantId, insumo, unidadeId);
      if (custo != null) custoTotal += Number(custo) * q;
      consumo.push({ insumo, q, custo: custo != null ? Number(custo) : null });
    }
    const [d] = await tx
      .insert(desperdicio)
      .values({
        id: l.id,
        tenantId,
        unidadeId,
        descricao: l.descricao.slice(0, 300),
        quantidade: String(l.quantidade),
        unidadeMedida: 'un',
        custoUnitario: consumo.length ? String(Number((custoTotal / l.quantidade).toFixed(4))) : null,
        motivo: MOTIVO_PERDA_CANCELAMENTO,
        registradoPorId: atorId ?? null,
        data: l.dia,
      })
      .onConflictDoNothing()
      .returning({ id: desperdicio.id });
    if (!d) return null;
    for (const m of consumo) {
      const [mov] = await tx
        .insert(movimentoEstoque)
        .values({
          id: uuidDeChave('perda-cancelamento-mov', l.id, m.insumo),
          tenantId,
          itemId: m.insumo,
          tipo: 'saida',
          quantidade: String(m.q),
          custoUnitario: m.custo != null ? String(m.custo) : undefined,
          motivo: 'desperdicio',
          refTipo: 'desperdicio',
          refId: l.id,
          data: l.dia,
        })
        .onConflictDoNothing()
        .returning({ id: movimentoEstoque.id });
      if (mov) await consumirLotes(tx, tenantId, m.insumo, m.q, mov.id);
    }
    return custoTotal;
  }

  /**
   * Os itens da perda, conferidos contra a venda: item de outra venda ou quantidade fora do item = 400. O item com `partes` segue
   * com elas (`qtd` = o item inteiro; quem confere cada parte é `perdaDasPartesEscolhidas`).
   */
  private async itensDaPerda(
    db: any,
    tenantId: string,
    comandaId: string,
    selecao: ItemDaPerda[] | 'todos',
  ): Promise<EscolhidoDaPerda[]> {
    const itens = await db
      .select()
      .from(comandaItem)
      .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId)));
    if (selecao === 'todos') return itens.map((it: any) => ({ it, qtd: Number(it.quantidade) || 1, partes: null }));
    if (!Array.isArray(selecao)) throw new BadRequestException('Mande a lista dos itens que se perderam.');
    const porId = new Map<string, any>(itens.map((it: any) => [it.id, it]));
    const vistos = new Set<string>();
    return selecao.map((s) => {
      const it = porId.get(String(s?.comandaItemId ?? ''));
      if (!it) throw new BadRequestException('Um item marcado não é desta venda. Abra o pedido de novo.');
      if (vistos.has(it.id)) throw new BadRequestException(`"${it.descricao}" veio duas vezes na lista da perda.`);
      vistos.add(it.id);
      const total = Number(it.quantidade) || 1;
      if (s.partes != null) {
        if (s.quantidade != null)
          throw new BadRequestException(`"${it.descricao}" veio com a quantidade e as partes: mande só as partes que se perderam.`);
        if (!Array.isArray(s.partes) || !s.partes.length)
          throw new BadRequestException(`Marque ao menos uma parte de "${it.descricao}".`);
        return { it, qtd: total, partes: s.partes };
      }
      const qtd = s.quantidade == null ? total : Number(s.quantidade);
      if (!Number.isFinite(qtd) || qtd <= 0 || qtd > total)
        throw new BadRequestException(`A quantidade perdida de "${it.descricao}" vai de 1 a ${total}.`);
      return { it, qtd, partes: null };
    });
  }

  /**
   * A perda das PARTES escolhidas (pedido do dono, 06/12/2026): cada item com `partes` é dividido nas partes da baixa
   * (`partesDoItem`) e cada escolha conferida (400: a parte não é do item, quantidade fora). Com a venda tendo baixado, a divisão
   * só vale se reproduzir o que a LINHA baixou (V143) — conferida em cada forma possível da baixa; nenhuma bate (a composição
   * mudou depois da venda) = 409, e nada muda. Sem baixa nenhuma, a composição de agora pela forma de quem chama.
   */
  private async perdaDasPartesEscolhidas(
    db: any,
    tenantId: string,
    comandaId: string,
    escolhidos: EscolhidoDaPerda[],
    doRegistrado: Map<string, Map<string, number>> | null,
    venda: VendaDaFicha,
  ): Promise<Map<string, PerdaDaParte[]>> {
    const fora = new Map<string, PerdaDaParte[]>();
    const comPartes = escolhidos.filter((e) => e.partes);
    if (!comPartes.length) return fora;
    const formas = doRegistrado ? await this.formasDaBaixa(db, tenantId, comandaId) : [venda];
    for (const e of comPartes) {
      const registradoDaLinha = doRegistrado ? (doRegistrado.get(e.it.id) ?? new Map<string, number>()) : null;
      const { primeira, valida } = await this.divisaoDoItem(db, tenantId, e.it, formas, registradoDaLinha);
      const args = { descricaoDoItem: String(e.it.descricao), quantidadeDoItem: Number(e.it.quantidade) || 1, escolhidas: e.partes! };
      perdaDasPartes({ ...args, partes: primeira }); // a escolha errada é 400 antes do 409: as chaves são as mesmas em toda forma
      if (!valida)
        throw new ConflictException({
          code: 'PERDA_AMBIGUA',
          message:
            `A composição de "${e.it.descricao}" mudou depois da venda, e não dá para saber quanto de cada parte saiu do estoque. ` +
            'Marque o item inteiro, ou cancele com os insumos reaproveitados e lance a perda em Estoque › Desperdício.',
        });
      fora.set(e.it.id, perdaDasPartes({ ...args, partes: valida }));
    }
    return fora;
  }

  /**
   * As partes de um item calculadas pela forma mais provável da baixa (`primeira`) e a divisão que VALE para a perda (`valida`):
   * a primeira forma cuja soma reproduz o que a linha baixou (`null` = nenhuma; sem registro, a primeira). Calcula as outras
   * formas só quando a primeira não bate.
   */
  private async divisaoDoItem(
    db: any,
    tenantId: string,
    it: any,
    formas: VendaDaFicha[],
    registradoDaLinha: Map<string, number> | null,
  ): Promise<{ primeira: ParteDoItem[]; valida: ParteDoItem[] | null }> {
    const primeira = await this.partesDoItem(db, tenantId, it, formas[0]);
    if (divisaoQueBateComARegistrada(registradoDaLinha, [primeira])) return { primeira, valida: primeira };
    for (const v of formas.slice(1)) {
      const outra = await this.partesDoItem(db, tenantId, it, v);
      if (divisaoQueBateComARegistrada(registradoDaLinha, [outra])) return { primeira, valida: outra };
    }
    return { primeira, valida: null };
  }

  /** A forma da baixa que gerou as saídas desta venda: o pedido de canal baixa como pedido externo (com a embalagem do delivery). */
  private async vendaDaBaixaDe(db: any, tenantId: string, comandaId: string): Promise<VendaDaFicha> {
    const externo: any = await db.execute(sql`
      select 1 from pedido_externo where tenant_id = ${tenantId} and comanda_id = ${comandaId} limit 1`);
    return (externo.rows ?? externo).length ? PEDIDO_EXTERNO : await this.vendaDeBalcao(db, tenantId);
  }

  /**
   * Todas as formas com que a baixa desta venda pode ter saído, a mais provável primeiro: o pedido de canal cancelado como perda
   * ainda na cozinha baixou só os ingredientes (`baixarEstoqueExterno(…, false)`), e a comanda do salão, como balcão (V133: conferir
   * pelos possíveis, nunca pelo padrão calado).
   */
  private async formasDaBaixa(db: any, tenantId: string, comandaId: string): Promise<VendaDaFicha[]> {
    const todas = [await this.vendaDaBaixaDe(db, tenantId, comandaId), SO_INGREDIENTES, PEDIDO_EXTERNO, await this.vendaDeBalcao(db, tenantId)];
    const vistas = new Set<string>();
    return todas.filter((v) => {
      const k = `${v.canal}|${v.mesmaEmbalagem}`;
      if (vistas.has(k)) return false;
      vistas.add(k);
      return true;
    });
  }

  /**
   * Os itens de uma venda com as PARTES de cada um, para a lista "O que se perdeu?" do cancelamento (pedido do dono, 06/12/2026:
   * marcar o trio inteiro, como sempre, ou abrir e marcar só a batata). Cada parte com a quantidade por unidade do item e se ela
   * sai do estoque (`baixa`). `soInteiro`: o motivo quando as partes deste item não podem ser marcadas (a composição mudou depois
   * da venda) — a tela mostra o item sem "Escolher as partes". Só lê.
   */
  async partesDaPerda(tenantId: string, comandaId: string) {
    const db = this.db;
    const [c] = await db
      .select({ id: comanda.id })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Venda não encontrada.');
    const itens = await db
      .select()
      .from(comandaItem)
      .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId)))
      .orderBy(comandaItem.createdAt, comandaItem.descricao, comandaItem.id); // a mesma transação empata o horário (ERR-379)
    const a = await this.atribuicaoDoRegistrado(db, tenantId, comandaId);
    const formas = a ? await this.formasDaBaixa(db, tenantId, comandaId) : [await this.vendaDaBaixaDe(db, tenantId, comandaId)];
    const fora: {
      id: string;
      descricao: string;
      quantidade: number;
      partes: { chave: string; descricao: string; quantidade: number; baixa: boolean }[];
      soInteiro: string | null;
    }[] = [];
    for (const it of itens) {
      const registradoDaLinha = a ? (a.porItem.get(it.id) ?? new Map<string, number>()) : null;
      const { primeira, valida } = await this.divisaoDoItem(db, tenantId, it, formas, registradoDaLinha);
      const partes = valida ?? primeira;
      const dividir = !a || (a.certo && !!valida);
      fora.push({
        id: it.id,
        descricao: it.descricao,
        quantidade: Number(it.quantidade) || 1,
        partes: partes.map((p) => ({
          chave: p.chave,
          descricao: p.descricao,
          quantidade: p.porUnidade,
          baixa: [...p.consumo.values()].some((q) => q > 0),
        })),
        soInteiro:
          dividir || partes.length < 2
            ? null
            : 'A composição deste item mudou depois da venda: só dá para marcar o item inteiro.',
      });
    }
    return fora;
  }

  /**
   * O consumo REGISTRADO da venda atribuído a cada item, para a perda (`null` = a venda não baixou nada: vale a composição de
   * agora). A COMPOSIÇÃO AMBÍGUA (EST-R3-02, reteste da rodada 4): um combo de 3 latas e UMA lata avulsa, o combo mudou para 4
   * sucos e só o combo se perdeu — o rateio dava as 4 latas à lata avulsa e ZERO ao combo, com "1 item lançado como PERDA".
   * Agora o que a venda baixou vai primeiro aos itens que não mudaram, e a sobra ao que mudou (`atribuirConsumoRegistrado`).
   * Quando nem assim dá para saber o que cada item baixou (a quantidade de um item mudou, dois itens mudaram), a perda de PARTE
   * da venda é recusada com 409 (pede conferência); a perda da venda inteira continua (é o que a venda baixou, somado). E o item
   * escolhido nunca sai com zero se a composição dele baixa algo.
   * A conta do teórico é a da baixa que gerou as saídas: o pedido de canal baixa como pedido externo (com a embalagem do delivery).
   */
  private async consumoRegistradoDaPerda(
    db: any,
    tenantId: string,
    comandaId: string,
    escolhidos: EscolhidoDaPerda[],
  ): Promise<Map<string, Map<string, number>> | null> {
    const a = await this.atribuicaoDoRegistrado(db, tenantId, comandaId);
    if (!a) return null;
    if (!a.comTeorico) return a.porItem; // o gravado por linha (mig 536)
    const teoricoDe = new Map(a.comTeorico.map((i) => [i.id, i.teorico]));
    const zerado = escolhidos.some(({ it }) => !(a.porItem.get(it.id)?.size) && [...(teoricoDe.get(it.id) ?? new Map()).values()].some((q) => q > 0));
    if (a.certo && !zerado) return a.porItem;
    // A venda inteira perdida: a soma é o que ela baixou — a divisão entre os itens só muda a descrição de cada linha. O item com
    // PARTES nunca é "inteiro" aqui: a parte precisa do que a linha dela baixou.
    const inteira =
      escolhidos.length === a.comTeorico.length &&
      escolhidos.every(({ it, qtd, partes }) => !partes && qtd >= (Number(it.quantidade) || 1));
    if (inteira) return ratearConsumoRegistrado(a.registrado, a.comTeorico);
    throw new ConflictException({
      code: 'PERDA_AMBIGUA',
      message:
        'A composição de um produto desta venda mudou depois dela, e não dá para saber quanto deste item saiu do estoque. ' +
        'Marque a venda inteira como perdida, ou cancele com os insumos reaproveitados e lance a perda em Estoque › Desperdício.',
    });
  }

  /**
   * O que a venda baixou (as saídas `ref_tipo = 'venda'`), atribuído a cada linha: pelo gravado por linha (mig 536 — `comTeorico`
   * nulo, `certo`) ou, na venda antiga, pela composição de agora (`atribuirConsumoRegistrado`, com a certeza). `null` = a venda
   * não baixou nada.
   */
  private async atribuicaoDoRegistrado(
    db: any,
    tenantId: string,
    comandaId: string,
  ): Promise<{
    registrado: Map<string, number>;
    porItem: Map<string, Map<string, number>>;
    certo: boolean;
    comTeorico: ItemDaVenda[] | null;
  } | null> {
    const saidas: any = await db.execute(sql`
      select item_id as "itemId", coalesce(sum(quantidade), 0)::float8 as q
        from movimento_estoque
       where tenant_id = ${tenantId} and ref_tipo = 'venda' and ref_id = ${comandaId} and tipo = 'saida'
       group by item_id`);
    const registrado = new Map<string, number>((saidas.rows ?? saidas).map((x: any) => [String(x.itemId), Number(x.q) || 0]));
    if (!registrado.size) return null;
    // O consumo GRAVADO POR LINHA na venda (EST-R3-02, reteste da rodada 5 — mig 536): o kit A (3 latas) e o kit B (1 suco), com
    // as duas composições trocadas depois da venda, batiam com o total e a perda só de A lançava 1 suco "certo". Com o registro de
    // todas as linhas, e a soma delas igual às saídas, a perda parte do que cada linha levou. Sem isso (venda antiga), a regra de
    // antes. `to_jsonb(ci)`: o banco ainda sem a coluna devolve nulo em vez de derrubar a transação de quem chama.
    const gravado: any = await db.execute(sql`
      select ci.id::text as id, to_jsonb(ci) -> 'consumo_registrado' as gravado
        from comanda_item ci
       where ci.tenant_id = ${tenantId} and ci.comanda_id = ${comandaId}`);
    const porLinha = consumoGravadoPorLinha(
      registrado,
      (gravado.rows ?? gravado).map((x: any) => ({ id: String(x.id), gravado: x.gravado })),
    );
    if (porLinha) return { registrado, porItem: porLinha, certo: true, comTeorico: null };
    const todos = await db
      .select()
      .from(comandaItem)
      .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId)));
    const vendaDaBaixa = await this.vendaDaBaixaDe(db, tenantId, comandaId);
    const comTeorico: ItemDaVenda[] = [];
    for (const x of todos)
      comTeorico.push({ id: x.id, quantidade: Number(x.quantidade) || 1, teorico: await this.consumoDoItem(db, tenantId, x, vendaDaBaixa) });
    const { porItem, certo } = atribuirConsumoRegistrado(registrado, comTeorico);
    return { registrado, porItem, certo, comTeorico };
  }

  /**
   * Confere a lista da perda ANTES de desfazer a venda (o cancelamento não pode parar no meio) — a composição ambígua e as partes
   * (a parte que não é do item, a composição que mudou depois da venda) também. `venda`: a forma de quem vai registrar (vale só
   * quando a venda não baixou nada).
   */
  async conferirItensDaPerda(tenantId: string, comandaId: string, selecao: ItemDaPerda[], venda: VendaDaFicha = SO_INGREDIENTES): Promise<void> {
    const escolhidos = await this.itensDaPerda(this.db, tenantId, comandaId, selecao);
    const doRegistrado = await this.consumoRegistradoDaPerda(this.db, tenantId, comandaId, escolhidos);
    await this.perdaDasPartesEscolhidas(this.db, tenantId, comandaId, escolhidos, doRegistrado, venda);
  }

  /** `registrarPerdaDosItens` na sua própria transação. */
  registrarPerda(
    tenantId: string,
    comandaId: string,
    selecao: ItemDaPerda[] | 'todos',
    opts: { venda: VendaDaFicha; atorId: string | null; rotulo: string },
  ) {
    return this.db.transaction((tx) => this.registrarPerdaDosItens(tx, tenantId, comandaId, selecao, opts));
  }

  // Reimprime as vias (via do cliente) a partir do estado atual da comanda. Sai num lugar SÓ
  // (`reimpressao`, ERR-247): a impressora escolhida, a de cupom do PC que pediu (`terminalId`, o
  // terminal pareado que o pedido trouxe) ou onde a via saiu antes.
  async reimprimirViasExterno(
    tenantId: string,
    atorId: string,
    comandaId: string,
    alvoPreferido?: string | null,
    qrData?: string | null,
    terminalId?: string | null,
  ) {
    const [c] = await this.db
      .select()
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Comanda não encontrada');
    // A 2ª via é o mesmo documento da 1ª (ERR-247): pedido de canal reimprime a via do delivery — e com a MESMA montagem dos
    // itens, inclusive o adicional do canal sem vínculo (IMP-R1-13).
    const pedCanal = await this.pedidoDeCanalDaComanda(tenantId, comandaId);
    const itensDaVia = (await this.itensDaViaCliente(tenantId, comandaId, pedCanal)).map(({ itemId: _id, ...it }) => it);
    const res = await this.imprimirViaCliente(
      tenantId,
      comandaId,
      c.unidadeId,
      atorId,
      {
        senha: c.senha,
        senhaPrefixo: c.senhaPrefixo ?? null,
        mesa: c.mesa,
        itens: itensDaVia,
        total: Number(c.total),
        taxaServicoPct: c.taxaServicoPct,
        forma: c.forma,
      },
      terminalId ?? null,
      alvoPreferido,
      qrData,
      { reimpressao: true },
      pedCanal,
    );
    return { ok: (res?.enfileirados ?? 0) > 0, ...res };
  }

  // Reimprime a 2ª via do comprovante de um cupom (balcão/mesa/delivery).
  // Reaproveita a via do cliente a partir do estado atual da comanda.
  reimprimirCupom(tenantId: string, atorId: string, comandaId: string, alvoPreferido?: string | null, terminalId?: string | null) {
    return this.reimprimirViasExterno(tenantId, atorId, comandaId, alvoPreferido, null, terminalId);
  }

  /**
   * A alteração do pedido põe um produto TIRADO DE VENDA (`common/fora-de-venda.ts`)? Recusa (409) antes de gravar. Conta o que entra A
   * MAIS: deixar o mesmo item com menos quantidade, ou só mexer no resto do pedido que já o levava, não é vender de novo.
   */
  async exigirItensNovosEmVenda(
    tenantId: string,
    comandaId: string,
    adicionar: { produtoId: string; quantidade?: number; complementos?: string[] | null }[],
    remover: string[],
  ): Promise<void> {
    if (!adicionar.length) return;
    const [c] = await this.db
      .select({ unidadeId: comanda.unidadeId })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    const saem: any[] = remover.length
      ? await this.db
          .select({ produtoId: comandaItem.produtoId, quantidade: comandaItem.quantidade })
          .from(comandaItem)
          .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId), inArray(comandaItem.id, [...new Set(remover)])))
      : [];
    const saldo = new Map<string, number>();
    for (const it of adicionar) saldo.set(it.produtoId, (saldo.get(it.produtoId) ?? 0) + (Number(it.quantidade) || 1));
    for (const it of saem) if (it.produtoId) saldo.set(it.produtoId, (saldo.get(it.produtoId) ?? 0) - Number(it.quantidade));
    const aMais = adicionar.filter((it) => (saldo.get(it.produtoId) ?? 0) > 0);
    await exigirEmVenda(
      this.db,
      tenantId,
      c?.unidadeId ?? null,
      aMais.map((it) => it.produtoId),
      aMais.flatMap((it) => it.complementos ?? []),
    );
  }

  // Altera os itens de um pedido de canal (comanda 'fechada') DENTRO da transação da alteração (`DeliveryService.alterar`,
  // mig 362): tira e põe itens, recalcula o total da venda e ajusta o lançamento no financeiro. A baixa de estoque só
  // ocorre na conclusão, então NÃO há estorno aqui. A cozinha (cartões, NOVO/TIRAR) e as vias ficam com quem chama —
  // antes daqui saía um cartão separado, sem canal e sem número, e o item tirado sumia sem aviso.
  async alterarItensExterno(
    tx: any,
    tenantId: string,
    atorId: string,
    comandaId: string,
    dto: {
      adicionar?: {
        produtoId: string;
        quantidade?: number;
        observacao?: string;
        variacaoId?: string | null;
        complementos?: string[] | null;
        // O preço do item JÁ CONFERIDO com o cliente pela conta do cardápio (o robô — promoção e atacado entram). Só por
        // chamada interna: quem chama pela tela nunca manda (`DeliveryService.alterar` tira). Sem ele, o preço de sempre.
        precoUnitario?: number | null;
      }[];
      remover?: string[];
    },
    // O preço do item posto (mig 609): o do cardápio digital no pedido do cardápio e na entrega lançada à mão; senão o do balcão.
    canalDoPreco: CanalDoPreco = 'balcao',
  ): Promise<{
    total: number;
    // `produtoId`/`variacaoId` (mig 557): a devolução do Pix confere que a linha que volta com menos é a MESMA coisa que saiu.
    tirados: { comandaItemId: string; descricao: string; quantidade: number; precoUnitario: number; produtoId: string | null; variacaoId: string | null }[];
    postos: (ItemProducao & { precoUnitario: number; produtoId: string; variacaoId: string | null })[];
  }> {
    const [c] = await tx
      .select()
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Comanda não encontrada');

    const remover = [...new Set((dto.remover ?? []).filter((x) => typeof x === 'string' && x))];
    const daVenda: any[] = remover.length
      ? await tx
          .select()
          .from(comandaItem)
          .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, comandaId), inArray(comandaItem.id, remover)))
      : [];
    if (daVenda.length !== remover.length) throw new BadRequestException('Um dos itens a tirar não é deste pedido (a lista mudou — abra o pedido de novo).');
    const tirados = daVenda.map((it) => ({
      comandaItemId: it.id as string,
      descricao: it.descricao as string,
      quantidade: Number(it.quantidade),
      precoUnitario: Number(it.precoUnitario),
      produtoId: (it.produtoId as string | null) ?? null,
      variacaoId: (it.variacaoId as string | null) ?? null,
    }));
    if (remover.length) {
      await tx.delete(comandaItemComplemento).where(inArray(comandaItemComplemento.comandaItemId, remover));
      await tx.delete(comandaItem).where(and(eq(comandaItem.comandaId, comandaId), inArray(comandaItem.id, remover)));
    }

    const postos: (ItemProducao & { precoUnitario: number; produtoId: string; variacaoId: string | null })[] = [];
    for (const add of dto.adicionar ?? []) {
      // A variação e os adicionais escolhidos no seletor entram no item: preço, descrição,
      // escolhas gravadas (é delas que a conclusão do pedido baixa o estoque). Antes só o
      // produto e o preço-base entravam.
      const escolhido = await this.itemDeOrigemInterna(tx, tenantId, add, canalDoPreco);
      if (!escolhido) throw new BadRequestException('Produto não encontrado no cardápio da loja.');
      const p = escolhido.produto;
      const qtd = Number(add.quantidade) || 1;
      const informado = add.precoUnitario != null && Number.isFinite(Number(add.precoUnitario)) && Number(add.precoUnitario) >= 0;
      const preco = informado ? Math.round(Number(add.precoUnitario) * 100) / 100 : Number(escolhido.precoUnitario);
      const [item] = await tx
        .insert(comandaItem)
        .values({
          tenantId,
          comandaId,
          produtoId: p.id,
          variacaoId: escolhido.variacaoId,
          fichaId: p.fichaId,
          descricao: escolhido.descricao,
          quantidade: String(qtd),
          precoUnitario: String(preco),
          observacao: add.observacao || null,
          criadoPorId: atorId,
        })
        .returning();
      for (const sn of escolhido.snapshots)
        await tx.insert(comandaItemComplemento).values({
          tenantId,
          comandaItemId: item.id,
          opcaoId: sn.opcaoId,
          tipo: sn.tipo,
          nome: sn.nome,
          precoDelta: String(sn.precoDelta),
          fichaIngredienteId: sn.fichaIngredienteId,
          itemId: sn.itemId,
          produtoRefId: sn.produtoRefId,
          quantidade: String(sn.quantidade),
        });
      const escolhas = escolhido.snapshots.map((s: any) => ({ tipo: s.tipo, nome: s.nome }));
      postos.push({
        produto: p,
        produtoId: p.id,
        variacaoId: escolhido.variacaoId ?? null,
        descricao: escolhido.descricao,
        quantidade: qtd,
        precoUnitario: preco,
        observacao: add.observacao || null,
        comandaItemId: item.id,
        opcaoIds: escolhido.opcaoIds, // roteamento por opção/etapa
        // Os adicionais no cartão do KDS (antes o item posto chegava sem eles).
        complementosTexto: textoDasEscolhas(escolhas, escolhido.descricao),
        escolhas,
      });
    }

    // Recalcula o total a partir dos itens restantes.
    const itens = await tx
      .select()
      .from(comandaItem)
      .where(
        and(
          eq(comandaItem.tenantId, tenantId),
          eq(comandaItem.comandaId, comandaId),
        ),
      );
    // A regra única do total (`common/total-da-venda.ts`, FIN-R2-07): cada linha exata em centavos, meio-para-cima — o
    // mesmo número da venda que nasceu (`venderExterno`) e da tela. Antes, a soma em ponto flutuante com `toFixed(2)`.
    const total = itens.reduce((s: number, it: any) => s + centavosDaLinha(it.precoUnitario, it.quantidade), 0) / 100;
    await tx
      .update(comanda)
      .set({ total: String(total.toFixed(2)) })
      .where(eq(comanda.id, comandaId));
    // Ajusta a receita lançada (delivery = 'venda'/'entrada') pela DIFERENÇA, em centavos — nunca regravando o total em
    // cada lançamento. Achado de passagem da auditoria de Integrações (INT-F, 29/11/2026): o `update` punha o total NOVO dos
    // itens em TODOS os lançamentos de venda da comanda. O pedido já recebido no caixa ainda em "confirmado"/"pronto" tem a
    // venda repartida (`lancarRecebimentoNoCaixa`: o sinal online + o resto na porta, ou uma linha por forma do pagamento
    // dividido) e o recebido inteiro leva o frete: trocar um item pelo mesmo preço dobrava o caixa (R$ 30 + R$ 70 viravam
    // R$ 100 + R$ 100) ou tirava o frete do lançamento (R$ 105 → R$ 100).
    // Sem o total de antes gravado (venda antiga), a diferença não se sabe: o lançamento único ainda a receber leva o total
    // novo, como sempre; o já recebido fica como está.
    const semTotalAntes = c.total == null || String(c.total).trim() === '';
    const deltaCent = semTotalAntes ? null : Math.round(total * 100) - paraCentavos(c.total);
    if (deltaCent !== 0) {
      const lancados: any[] = await tx
        .select()
        .from(lancamentoCaixa)
        .where(
          and(
            eq(lancamentoCaixa.tenantId, tenantId),
            eq(lancamentoCaixa.comandaId, comandaId),
            eq(lancamentoCaixa.categoria, 'venda'),
            eq(lancamentoCaixa.tipo, 'entrada'),
            isNull(lancamentoCaixa.estornoDe),
          ),
        )
        .orderBy(lancamentoCaixa.createdAt)
        .for('update');
      const aReceber = lancados.length === 1 && !lancados[0].sessaoId ? lancados[0] : null;
      if (aReceber) {
        // Ainda não recebido: a venda é um lançamento só, fora do turno — ele leva a diferença.
        const novo = deltaCent == null ? Math.round(total * 100) : paraCentavos(aReceber.valor) + deltaCent;
        if (novo < 0) throw new BadRequestException('O pedido ficaria com valor negativo.');
        await tx.update(lancamentoCaixa).set({ valor: (novo / 100).toFixed(2) }).where(eq(lancamentoCaixa.id, aReceber.id));
      } else if (lancados.length && deltaCent != null) {
        // Já recebido (no turno ou repartido): o que entrou não muda. A diferença só chega aqui paga na hora (o Pix do
        // adicional, `pagoNaHora` — a alteração do pedido pago por outro caminho é recusada antes, `valoresDepois`): ela entra
        // como mais uma venda ONLINE, fora da gaveta. Diminuir o que já foi recebido não se faz por aqui.
        if (deltaCent < 0)
          throw new BadRequestException('O pedido já foi recebido: tirar valor dele não se faz pela alteração (estorne pelo caixa).');
        const base = lancados[0];
        await tx.insert(lancamentoCaixa).values({
          tenantId,
          unidadeId: base.unidadeId,
          comandaId,
          tipo: 'entrada',
          valor: (deltaCent / 100).toFixed(2),
          data: await dataDaLoja(tx, tenantId, base.unidadeId ?? null), // o fuso da loja (FIN-R6-05)
          categoria: 'venda',
          forma: 'online',
          descricao: `${base.descricao ?? 'Venda delivery'} (diferença da alteração)`,
          criadoPorId: atorId,
        });
      }
    }
    return { total: Number(total.toFixed(2)), tirados, postos };
  }

  // ===== Mesas & comandas (J3) =====
  async abrirComanda(
    tenantId: string,
    atorId: string,
    dto: { mesa?: string; cliente?: string; unidadeId?: string },
  ) {
    return this.db.transaction(async (tx) => {
      // Comanda avulsa (sem mesa) recebe senha central; comanda de mesa não.
      const senha = dto.mesa
        ? null
        : await this.producao.proximaSenha(tx, tenantId, dto.unidadeId ?? null, PREFIXO_BALCAO);
      const [c] = await tx
        .insert(comanda)
        .values({
          tenantId,
          unidadeId: dto.unidadeId,
          mesa: dto.mesa,
          senha,
          senhaPrefixo: dto.mesa ? null : PREFIXO_BALCAO,
          cliente: dto.cliente,
          status: 'aberta',
          abertaPorId: atorId,
        })
        .returning();
      return c;
    });
  }

  /**
   * As comandas avulsas abertas. `unidadeId` = a loja de quem pede (`@UnidadeAtual()`): a dela e as "da rede" (sem loja, V4);
   * null = o presidente na rede toda. ERR-645 (rodada 7, MIS-B-02): filtrava só a empresa — a loja via as das outras.
   */
  async listarComandas(tenantId: string, unidadeId: string | null = null) {
    const res: any = await this.db.execute(sql`
      select c.id, c.mesa, c.cliente, c.aberta_em as "abertaEm",
             coalesce(sum(ci.quantidade * ci.preco_unitario),0) as total,
             count(ci.id) as itens
      from comanda c
      left join comanda_item ci on ci.comanda_id = c.id
      where c.tenant_id = ${tenantId} and c.status = 'aberta' and c.mesa_id is null
        ${sqlUnidadeOuRede('c.unidade_id', unidadeId)}
      group by c.id
      order by c.aberta_em desc
    `);
    return res.rows ?? res;
  }

  // ===== Mesas (Fase F2) =====
  // Sub-PDV salão (mig 133): se o terminal atuante for um ponto de salão (equipamento
  // tipo='salao'), devolve { id, nome, pdvMainId }; senão null. Serve para exigir o
  // caixa do PDV main aberto e carimbar o cabeçalho de emissão da cozinha.
  private async pontoSalao(tenantId: string, terminalId?: string | null) {
    if (!terminalId) return null;
    const [e] = await this.db
      .select({
        id: equipamento.id,
        nome: equipamento.nome,
        tipo: equipamento.tipo,
        pdvMainId: equipamento.pdvMainId,
        unidadeId: equipamento.unidadeId,
      })
      .from(equipamento)
      .where(and(eq(equipamento.id, terminalId), eq(equipamento.tenantId, tenantId)));
    if (!e || e.tipo !== 'salao') return null;
    return { id: e.id, nome: e.nome, pdvMainId: e.pdvMainId, unidadeId: e.unidadeId };
  }

  // O terminal do caixa que RECEBEU a venda (achado 5 da revisão de 22/12/2026): o da sessão do 1º lançamento de entrada da
  // comanda (o pagamento), na ordem em que entraram. Sem lançamento numa sessão com terminal: null (quem chama decide).
  // A entrada ESTORNADA não conta: o estorno é uma linha nova de saída que aponta o original em `estorno_de` (o original fica
  // com `estorno_de` vazio) — a mesma régua do `FORA_DE_PAR_DE_ESTORNO` do financeiro.
  private async terminalDoCaixaQueRecebeu(tenantId: string, comandaId: string): Promise<string | null> {
    const r: any = await this.db.execute(sql`
      select s.terminal_id
        from lancamento_caixa l
        join caixa_sessao s on s.id = l.sessao_id and s.tenant_id = l.tenant_id
       where l.tenant_id = ${tenantId} and l.comanda_id = ${comandaId}
         and l.tipo = 'entrada' and l.estorno_de is null and s.terminal_id is not null
         and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.estorno_de = l.id)
       order by l.created_at, l.id
       limit 1`);
    const id = (r.rows ?? r)[0]?.terminal_id;
    return id ? String(id) : null;
  }

  // Terminal cujo caixa recebe o fechamento: o próprio PDV, ou — se for salão — o
  // PDV main a que o ponto está atrelado (o valor cai no caixa principal).
  private async terminalCaixa(tenantId: string, terminalId?: string | null) {
    const salao = await this.pontoSalao(tenantId, terminalId);
    return salao ? salao.pdvMainId ?? null : terminalId ?? null;
  }

  // Abre a mesa (dono = quem abriu). Modo 'mesa' já cria 1 comanda; 'comandas' fica vazia.
  // Sub-PDV salão só abre mesa com o turno do PDV main aberto.
  async abrirMesa(
    tenantId: string,
    atorId: string,
    dto: { numero: string; nome?: string; modo?: string; unidadeId?: string },
    terminalId?: string | null,
  ) {
    if (!dto.numero?.trim())
      throw new BadRequestException('Informe o número/nome da mesa.');
    const salao = await this.pontoSalao(tenantId, terminalId);
    if (salao) {
      const sessao = await this.sessaoAbertaId(this.db, tenantId, salao.pdvMainId);
      if (!sessao)
        throw new BadRequestException('Abra o caixa do PDV principal para abrir mesas no salão.');
    }
    const modo = dto.modo === 'comandas' ? 'comandas' : 'mesa';
    const [m] = await this.db
      .insert(mesa)
      .values({
        tenantId,
        unidadeId: dto.unidadeId,
        numero: dto.numero.trim(),
        nome: dto.nome,
        modo,
        donoId: atorId,
        equipamentoId: salao ? salao.id : null,
        abertaPorId: atorId,
      })
      .returning();
    if (modo === 'mesa') {
      await this.db.insert(comanda).values({
        tenantId,
        unidadeId: dto.unidadeId,
        mesaId: m.id,
        mesa: m.numero,
        status: 'aberta',
        origemEquipamentoId: salao ? salao.id : null,
        abertaPorId: atorId,
      });
    }
    return m;
  }

  async listarMesas(tenantId: string, unidadeId?: string) {
    const res: any = await this.db.execute(sql`
      select m.id, m.numero, m.nome, m.modo, m.dono_id as "donoId",
             m.aberta_em as "abertaEm",
             count(distinct c.id) as comandas,
             coalesce(sum(ci.quantidade * ci.preco_unitario),0) as total
      from mesa m
      left join comanda c on c.mesa_id = m.id and c.status = 'aberta'
      left join comanda_item ci on ci.comanda_id = c.id
      where m.tenant_id = ${tenantId} and m.status = 'aberta'
        ${unidadeId ? sql`and m.unidade_id = ${unidadeId}` : sql``}
      group by m.id
      order by m.aberta_em desc
    `);
    return res.rows ?? res;
  }

  // Mesa + suas comandas abertas (cada uma com itens e total). `unidadeId` = a loja de quem pede (null = todas): a mesa de
  // outra loja é "não encontrada" (ERR-645).
  async getMesa(tenantId: string, mesaId: string, unidadeId: string | null = null) {
    const [m] = await this.db
      .select()
      .from(mesa)
      .where(and(eq(mesa.id, mesaId), eq(mesa.tenantId, tenantId), condUnidadeOuRede(mesa.unidadeId, unidadeId)));
    if (!m) throw new NotFoundException('Mesa não encontrada');
    const comandas = await this.db
      .select()
      .from(comanda)
      .where(and(eq(comanda.mesaId, mesaId), eq(comanda.status, 'aberta')));
    // Os itens de TODAS as comandas numa consulta só (DES-R1-07, auditoria de desempenho, rodada 1): era uma consulta por
    // comanda — a mesa de 80 comandas fazia 82 idas ao banco; agora são 3. Cada item vai para a sua comanda na ordem em que o
    // banco o devolve (a mesma de antes: a consulta não tinha `order by`), e a comanda sem item fica com a lista vazia.
    const itensDe = new Map<string, (typeof comandaItem.$inferSelect)[]>(comandas.map((c) => [c.id, []]));
    if (comandas.length) {
      const todos = await this.db
        .select()
        .from(comandaItem)
        .where(inArray(comandaItem.comandaId, [...itensDe.keys()]));
      for (const it of todos) itensDe.get(it.comandaId)?.push(it);
    }
    const comComItens = comandas.map((c) => {
      const itens = itensDe.get(c.id) ?? [];
      // A mesma regra do fechamento (FIN-R2-07): o que a mesa mostra aberta é o subtotal que a comanda vai fechar.
      const total = itens.reduce((s, it) => s + centavosDaLinha(it.precoUnitario, it.quantidade), 0) / 100;
      return { ...c, itens, total };
    });
    return { ...m, comandas: comComItens };
  }

  // Abre uma comanda dentro da mesa (modo 'comandas' = por cliente/pulseira).
  async abrirComandaNaMesa(
    tenantId: string,
    atorId: string,
    mesaId: string,
    dto: { identificador?: string; cliente?: string },
  ) {
    const [m] = await this.db
      .select()
      .from(mesa)
      .where(and(eq(mesa.id, mesaId), eq(mesa.tenantId, tenantId)));
    if (!m) throw new NotFoundException('Mesa não encontrada');
    if (m.status !== 'aberta')
      throw new BadRequestException('Mesa não está aberta.');
    const [c] = await this.db
      .insert(comanda)
      .values({
        tenantId,
        unidadeId: m.unidadeId,
        mesaId: m.id,
        mesa: m.numero,
        identificador: dto.identificador,
        cliente: dto.cliente,
        status: 'aberta',
        abertaPorId: atorId,
      })
      .returning();
    return c;
  }

  // Fecha a mesa inteira: fecha cada comanda aberta (baixa + caixa) e marca a mesa.
  async fecharMesa(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    mesaId: string,
    dto: { forma?: string; taxaServicoPct?: number; conferencia?: unknown },
    terminalId?: string | null,
  ) {
    await conferirPixTransferido(this.db, tenantId, [dto ?? {}]); // antes de mexer na primeira comanda da mesa
    const [m] = await this.db
      .select()
      .from(mesa)
      .where(and(eq(mesa.id, mesaId), eq(mesa.tenantId, tenantId)));
    if (!m) throw new NotFoundException('Mesa não encontrada');
    if (m.status !== 'aberta')
      throw new BadRequestException('Mesa já fechada.');
    const comandas = await this.db
      .select({ id: comanda.id })
      .from(comanda)
      .where(and(eq(comanda.mesaId, mesaId), eq(comanda.status, 'aberta')));

    const cupons: any[] = [];
    for (const c of comandas) {
      // "Vazia ou com itens" se decide com a comanda TRAVADA (PDV-B-01 da revisão de 25/11/2026): antes a contagem era uma
      // leitura solta e o item lançado entre ela e a exclusão ia junto com a comanda (a chave estrangeira apaga em cascata)
      // — o garçom recebia "lançado" e o item sumia da conta. Agora o lançamento espera; depois da exclusão, ele é recusado.
      const vazia = await this.db.transaction(async (tx: any) => {
        const [aberta] = await tx
          .select({ id: comanda.id })
          .from(comanda)
          .where(and(eq(comanda.id, c.id), eq(comanda.tenantId, tenantId), eq(comanda.status, 'aberta')))
          .for('update');
        if (!aberta) return null; // fechada ou cancelada por outro caminho enquanto a mesa fechava
        const cnt: any = await tx.execute(sql`select count(*)::int as n from comanda_item where comanda_id = ${c.id}`);
        if (Number((cnt.rows ?? cnt)[0].n) > 0) return false;
        // Comanda vazia (B-04 da revisão de 24/11/2026): sai, como na exclusão da mesa — senão ficava "fechada" com R$ 0 e
        // contava como VENDA. Se algo ainda aponta para ela (o pedido da cozinha de um item tirado), fica cancelada com o
        // motivo; a exclusão roda num ponto de salvamento, para a recusa dela não desfazer a transação.
        await tx
          .transaction((sp: any) => sp.delete(comanda).where(eq(comanda.id, c.id)))
          .catch(() =>
            tx
              .update(comanda)
              .set({ status: 'cancelada', canceladaEm: new Date(), canceladaPorId: atorId, motivoCancelamento: 'Comanda vazia, encerrada com a mesa' })
              .where(eq(comanda.id, c.id)),
          );
        return true;
      });
      if (vazia === false) {
        // reaproveita o fechamento por comanda (baixa + lançamento + auditoria).
        const r = await this.fecharComanda(tenantId, atorId, atorPerfil, c.id, dto, terminalId);
        cupons.push(r);
      }
    }
    await this.db
      .update(mesa)
      .set({ status: 'fechada', fechadaEm: new Date(), fechadaPorId: atorId })
      .where(eq(mesa.id, mesaId));

    const total = cupons.reduce((s, x) => s + Number(x.total || 0), 0);
    return { mesaId, comandas: cupons.length, total: Number(total.toFixed(2)), cupons };
  }

  /** A comanda com os itens. `unidadeId` = a loja de quem pede (null = todas): a de outra loja é "não encontrada" (ERR-645). */
  async getComanda(tenantId: string, id: string, unidadeId: string | null = null) {
    const [c] = await this.db
      .select()
      .from(comanda)
      .where(and(eq(comanda.id, id), eq(comanda.tenantId, tenantId), condUnidadeOuRede(comanda.unidadeId, unidadeId)));
    if (!c) throw new NotFoundException('Comanda não encontrada');
    const itens = await this.db
      .select()
      .from(comandaItem)
      .where(eq(comandaItem.comandaId, id));
    const comps = itens.length
      ? await this.db
          .select()
          .from(comandaItemComplemento)
          .where(
            inArray(
              comandaItemComplemento.comandaItemId,
              itens.map((i) => i.id),
            ),
          )
      : [];
    // Os adicionais agrupados por item UMA vez (DES-R1-34, auditoria de Desempenho R2): antes, cada item filtrava a lista
    // inteira (40 itens × 120 adicionais = 4.800 leituras). Cada grupo fica na ordem em que o banco devolveu, como o `filter`.
    const compsDoItem = new Map<string, (typeof comandaItemComplemento.$inferSelect)[]>();
    for (const x of comps) {
      const itemId = x.comandaItemId;
      const grupo = compsDoItem.get(itemId);
      if (grupo) grupo.push(x);
      else compsDoItem.set(itemId, [x]);
    }
    const itensCom = itens.map((i) => {
      const complementos = compsDoItem.get(i.id) ?? [];
      return {
        ...i,
        complementos,
        // O texto pronto ("+ 2x Bacon · sem Cebola"); null quando a descrição já traz as
        // escolhas (pedido do nosso cardápio). A tela usa este campo em vez de montar o dela.
        complementosTexto: textoDasEscolhas(complementos, i.descricao),
      };
    });
    return { ...c, itens: itensCom };
  }

  async adicionarItem(
    tenantId: string,
    atorId: string,
    comandaId: string,
    dto: {
      produtoId: string;
      variacaoId?: string;
      quantidade: number;
      complementos?: string[];
      observacao?: string;
      avisosDaConta?: unknown;
    },
    terminalId?: string | null,
  ) {
    const [c] = await this.db
      .select()
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
    if (!c) throw new NotFoundException('Comanda não encontrada');
    if (c.status !== 'aberta')
      throw new BadRequestException('Comanda não está aberta');
    // Sub-PDV salão: ponto que está lançando (carimba origem + cabeçalho cozinha).
    const salao = await this.pontoSalao(tenantId, terminalId);

    const [p] = await this.db
      .select()
      .from(produto)
      .where(and(eq(produto.id, dto.produtoId), eq(produto.tenantId, tenantId)));
    if (!p) throw new BadRequestException('Produto inválido');

    let preco = Number(p.precoVenda);
    let descricao = p.nome;
    const v = await this.variacaoDoProduto(this.db, tenantId, p.id, dto.variacaoId);
    if (v) {
      preco = Number(v.precoVenda);
      descricao = `${p.nome} · ${v.nome}`;
    }
    const { snapshots, precoDelta } = await this.resolverComplementos(
      this.db,
      tenantId,
      p.id,
      dto.complementos ?? [],
    );
    preco += precoDelta;
    const qtd = quantidadeDaLinha(dto.quantidade);
    // O tirado de venda não entra na comanda nem na mesa (`common/fora-de-venda.ts`): recusa antes de gravar e antes da cozinha.
    await exigirEmVenda(this.db, tenantId, c.unidadeId ?? null, [p.id], snapshots.map((s: any) => s.opcaoId));
    // Atacado por volume (mig 184): desconto por quantidade nesta linha da comanda.
    if (p.atacadoAtivo) {
      const faixas = await this.faixasAtacadoDe(this.db, tenantId, p.id);
      preco = precoComAtacado(preco, faixas, qtd);
    }
    const obs = dto.observacao || null;
    // O item, as escolhas e o pedido da cozinha entram juntos, com a comanda travada e ainda ABERTA (B-01 da revisão de
    // 24/11/2026): antes, a conferência de "aberta" era uma leitura solta — o item lançado enquanto outra pessoa fechava a
    // conta entrava numa comanda já fechada, fora do valor cobrado e da baixa, e ia para a cozinha.
    const { item, payloads } = await this.db.transaction(async (tx: any) => {
    const [aberta] = await tx
      .select({ id: comanda.id })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId), eq(comanda.status, 'aberta')))
      .for('share');
    if (!aberta) throw new BadRequestException('Comanda não está aberta');
    const [item] = await tx
      .insert(comandaItem)
      .values({
        tenantId,
        comandaId,
        produtoId: p.id,
        variacaoId: dto.variacaoId,
        fichaId: p.fichaId,
        descricao,
        quantidade: String(qtd),
        precoUnitario: String(preco),
        observacao: obs,
        origemEquipamentoId: salao ? salao.id : null,
        criadoPorId: atorId,
      })
      .returning();
    for (const s of snapshots) {
      await tx.insert(comandaItemComplemento).values({
        tenantId,
        comandaItemId: item.id,
        opcaoId: s.opcaoId,
        tipo: s.tipo,
        nome: s.nome,
        precoDelta: String(s.precoDelta),
        fichaIngredienteId: s.fichaIngredienteId,
        itemId: s.itemId,
        produtoRefId: s.produtoRefId,
        quantidade: String(s.quantidade),
      });
    }

    // Cozinha começa já (o pedido de produção vai ao destino ao lançar, não ao fechar).
    let payloads: any[] = [];
    if (p.vaiParaProducao) {
      payloads = await this.producao.criarPedidos(
        tx,
        {
          tenantId,
          unidadeId: c.unidadeId,
          comandaId,
          senha: c.senha,
          senhaPrefixo: c.senhaPrefixo ?? null,
          origem: c.mesa ? 'mesa' : 'comanda',
          mesa: c.mesa,
          emitidoDe: salao ? salao.nome : null,
          cliente: c.cliente ?? null, // nome de quem está na mesa/comanda, quando foi informado
        },
        [
          {
            produto: p,
            descricao,
            quantidade: qtd,
            complementosTexto: textoDasEscolhas(snapshots),
            observacao: obs,
            comandaItemId: item.id,
            opcaoIds: snapshots.map((s: any) => s.opcaoId), // roteamento por opção/etapa (Fase 1)
          },
        ],
      );
    }
    return { item, payloads };
    });
    // A cozinha é avisada só depois de gravar.
    if (payloads.length) this.producao.emitirNovos(payloads);
    await this.anotarAvisos(tenantId, atorId, null, comandaId, c.unidadeId, dto.avisosDaConta);

    // Se a comanda pertence a uma mesa, avisa em tempo real o PDV dono (garçom → PDV).
    if (c.mesaId) {
      const [m] = await this.db
        .select({ donoId: mesa.donoId })
        .from(mesa)
        .where(eq(mesa.id, c.mesaId));
      this.events.emit('mesa.evento', {
        tenantId,
        donoId: m?.donoId ?? null,
        mesaId: c.mesaId,
        comandaId,
        tipo: 'item',
        descricao,
        quantidade: qtd,
      });
    }
    return item;
  }

  /**
   * O motivo de quem viu o aviso de uma cobrança e seguiu (regras do salão, ST2): fica na trilha, ligado à conta, e nunca muda a venda. Só depois de
   * ela gravada; a falha vai ao log do `registrar`.
   */
  private async anotarAvisos(tenantId: string, atorId: string, atorPerfil: string | null, comandaId: string, unidadeId: string | null, avisos: unknown): Promise<void> {
    for (const { cobranca, motivo } of avisosQueSeguiram(avisos))
      await this.auditoria.registrar({ tenantId, atorId, atorPerfil, tipo: 'venda', acao: MOTIVO_NA_TRILHA, entidadeTipo: 'comanda', entidadeId: comandaId, unidadeId, detalhe: { cobranca, motivo } });
  }

  // Remove um item de uma comanda ABERTA (correção de pedido). Como a baixa só
  // ocorre no fechamento, não há estorno; avisa a produção (KDS) da alteração.
  async removerItem(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    itemId: string,
    justificativa?: string,
  ) {
    // Autorização: atendente só remove se o presidente liberou (mesmo gate do
    // cancelamento); gerente+ sempre. E a justificativa é SEMPRE obrigatória
    // (alimenta o relatório de retiradas).
    if (!ehGestor(atorPerfil) && !(await this.cancelamentoLivre(tenantId))) {
      throw new ForbiddenException('Remoção de item requer autorização de um gerente.');
    }
    const just = (justificativa ?? '').trim();
    if (!just) throw new BadRequestException('Informe a justificativa da remoção.');
    const [it] = await this.db
      .select()
      .from(comandaItem)
      .where(and(eq(comandaItem.id, itemId), eq(comandaItem.tenantId, tenantId)));
    if (!it) throw new NotFoundException('Item não encontrado');
    // Com a comanda travada e ainda aberta (B-01): o item tirado enquanto outra pessoa fecha a conta não some de uma venda
    // já cobrada — ou a remoção vem antes do fechamento, ou é recusada depois dele.
    // E a cozinha NA MESMA transação (auditoria do KDS, rodada 6 — KDS-R6-02): a linha apagada da venda e gravada, com o cartão
    // mexido depois, deixava a linha viva no KDS se algo caísse no meio — e repetir dava 404. Os avisos às telas vão depois.
    const avisosDaCozinha = await this.db.transaction(async (tx: any) => {
      const [c] = await tx
        .select({ status: comanda.status })
        .from(comanda)
        .where(and(eq(comanda.id, it.comandaId), eq(comanda.tenantId, tenantId)))
        .for('share');
      if (!c) throw new NotFoundException('Comanda não encontrada');
      if (c.status !== 'aberta')
        throw new BadRequestException(
          'Só é possível alterar itens de comanda aberta. Para venda fechada, use o cancelamento.',
        );
      await tx
        .delete(comandaItemComplemento)
        .where(eq(comandaItemComplemento.comandaItemId, itemId));
      await tx
        .delete(comandaItem)
        .where(and(eq(comandaItem.id, itemId), eq(comandaItem.tenantId, tenantId)));
      // Marca o item nos pedidos de produção como removido (cancela o pedido se vazio) — na mesma gravação.
      return this.producao.removerItemComanda(tenantId, itemId, tx);
    });
    this.producao.emitirNovos(avisosDaCozinha);

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'venda',
      acao: 'removeu_item_comanda',
      entidadeTipo: 'comanda_item',
      entidadeId: itemId,
      // O produto, a quantidade e o preço (OL2): sem eles, a conferência do caixa não sabe o valor do item que saiu.
      detalhe: {
        descricao: it.descricao, comandaId: it.comandaId, justificativa: just, produtoId: it.produtoId ?? null, variacaoId: it.variacaoId ?? null, quantidade: Number(it.quantidade),
        precoUnitario: Number(it.precoUnitario),
      },
    });
    return { ok: true };
  }

  // Fecha a comanda: baixa por explosão de todos os itens + caixa. (Pedido já foi ao KDS.)
  // ===== Acerto de contas do sub-PDV (mig 143) =====
  // Fila do caixa: "o que ainda me devem prestar contas". Mostra quem fechou, a
  // mesa, o valor e a forma — o operador confere contra o dinheiro na mão.
  async listarAcertos(tenantId: string, terminalId?: string | null, unidadeId?: string | null) {
    const r: any = await this.db.execute(sql`
      select a.id, a.valor_centavos as "valorCentavos", a.forma, a.status,
             a.fechado_em as "fechadoEm", a.mesa_id as "mesaId",
             c.mesa, c.senha,
             sub.nome as "subPdvNome",
             col.nome as "fechadoPorNome"
        from acerto_subpdv a
        left join comanda c on c.id = a.comanda_id
        left join equipamento sub on sub.id = a.sub_pdv_id
        left join colaborador col on col.id = a.fechado_por_id
       where a.tenant_id = ${tenantId}
         and a.status = 'pendente'
         ${terminalId ? sql`and a.caixa_destino_id = ${terminalId}` : sql``}
         ${unidadeId ? sql`and a.unidade_id = ${unidadeId}` : sql``}
       order by a.fechado_em asc
    `);
    return r?.rows ?? r;
  }

  // O caixa recebeu e conferiu: agora sim o valor entra na gaveta. `recebido`
  // permite registrar diferença (quebra), no mesmo espírito do fechamento cego.
  async baixarAcerto(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    dto: { recebidoCentavos?: number; observacao?: string },
    terminalId?: string | null,
  ) {
    const caixaTerminalId = await this.terminalCaixa(tenantId, terminalId);
    // O valor recebido que o caixa digita: centavos inteiros, não negativos (antes, um NaN ou um negativo iam direto ao caixa).
    if (dto.recebidoCentavos != null && !(Number.isSafeInteger(dto.recebidoCentavos) && dto.recebidoCentavos >= 0))
      throw new BadRequestException('Informe o valor recebido em centavos (número inteiro, zero ou mais).');
    const res = await this.db.transaction(async (tx) => {
      const [lido] = await tx
        .select({ comandaId: acertoSubpdv.comandaId })
        .from(acertoSubpdv)
        .where(and(eq(acertoSubpdv.id, id), eq(acertoSubpdv.tenantId, tenantId)));
      if (!lido) throw new NotFoundException('Acerto não encontrado.');
      // Travas na ordem comanda → acerto, a mesma do cancelamento (sem impasse entre os dois). A venda cancelada enquanto o
      // garçom ainda devia o valor não entra mais no caixa (D-02); duas baixas juntas do mesmo acerto: a segunda espera,
      // relê "baixado" e é recusada (B-03 — antes, as duas lançavam a entrada).
      const [venda] = lido.comandaId
        ? await tx
            .select({ status: comanda.status })
            .from(comanda)
            .where(and(eq(comanda.id, lido.comandaId), eq(comanda.tenantId, tenantId)))
            .for('share')
        : [{ status: 'fechada' }];
      const [a] = await tx
        .select()
        .from(acertoSubpdv)
        .where(and(eq(acertoSubpdv.id, id), eq(acertoSubpdv.tenantId, tenantId)))
        .for('update');
      if (!a) throw new NotFoundException('Acerto não encontrado.');
      if (a.status !== 'pendente')
        throw new BadRequestException(a.status === 'cancelado' ? 'A venda deste acerto foi cancelada.' : 'Este acerto já foi baixado.');
      if (!venda || venda.status === 'cancelada')
        throw new BadRequestException('A venda deste acerto foi cancelada.');

      // O dinheiro entra na sessão aberta AGORA (não na de quando fechou a mesa):
      // é neste momento que ele fisicamente chega ao caixa.
      const sessaoId = await this.sessaoAbertaId(tx, tenantId, caixaTerminalId, {
        id: atorId,
        categoria: atorPerfil,
      });
      if (!sessaoId) throw new BadRequestException('Abra o caixa para dar baixa no acerto.');

      const recebido = dto.recebidoCentavos ?? a.valorCentavos;
      const dif = recebido - a.valorCentavos;

      await tx.insert(lancamentoCaixa).values({
        tenantId,
        unidadeId: a.unidadeId,
        sessaoId,
        comandaId: a.comandaId,
        tipo: 'entrada',
        valor: String((recebido / 100).toFixed(2)),
        data: await dataDaLoja(tx, tenantId, a.unidadeId ?? null), // o fuso da loja, no instante da baixa (FIN-R6-05)
        categoria: 'venda',
        forma: a.forma ?? undefined,
        descricao: 'Acerto do salão',
        criadoPorId: atorId,
      });
      await tx
        .update(acertoSubpdv)
        .set({
          status: 'baixado',
          recebidoCentavos: recebido,
          diferencaCentavos: dif,
          baixadoPorId: atorId,
          baixadoEm: new Date(),
          caixaSessaoId: sessaoId,
          observacao: dto.observacao,
          updatedAt: new Date(),
        })
        .where(eq(acertoSubpdv.id, id));
      return { id, recebidoCentavos: recebido, diferencaCentavos: dif };
    });

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'venda',
      acao: 'baixou_acerto_salao',
      entidadeTipo: 'acerto_subpdv',
      entidadeId: id,
      detalhe: res,
    });
    return res;
  }

  /** Quem pagou em Pix transferido vira o nome da venda que ainda não tem um: é o que o dono procura no extrato dele. */
  private async anotarPagador(tx: any, tenantId: string, comandaId: string, partes: readonly (PixTransferidoConferido | null)[]): Promise<void> {
    const pagador = partes.find((p) => p?.pagador)?.pagador;
    if (!pagador) return;
    await tx
      .update(comanda)
      .set({ cliente: pagador })
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId), sql`coalesce(btrim(${comanda.cliente}), '') = ''`));
  }

  async fecharComanda(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    comandaId: string,
    dto: { forma?: string; taxaServicoPct?: number; conferencia?: unknown },
    terminalId?: string | null,
  ) {
    const [pixTransferido] = await conferirPixTransferido(this.db, tenantId, [dto ?? {}]);
    // Sub-PDV salão: o fechamento cai no caixa do PDV main (não no ponto do salão).
    const caixaTerminalId = await this.terminalCaixa(tenantId, terminalId);
    const salao = await this.pontoSalao(tenantId, terminalId);
    const res = await this.db.transaction(async (tx) => {
      // `for update` (B-01 da revisão de 24/11/2026): o segundo fechamento da mesma comanda — outro caixa, outra aba —
      // espera este terminar, relê "fechada" e é recusado; quem lança ou tira item espera e encontra a conta fechada.
      // Antes, os dois liam "aberta" e lançavam a entrada no caixa duas vezes.
      const [c] = await tx
        .select()
        .from(comanda)
        .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)))
        .for('update');
      if (!c) throw new NotFoundException('Comanda não encontrada');
      if (c.status !== 'aberta')
        throw new BadRequestException('Comanda não está aberta');

      const sessaoId = await this.sessaoAbertaId(tx, tenantId, caixaTerminalId, {
        id: atorId,
        categoria: atorPerfil,
      });
      if (!sessaoId)
        throw new BadRequestException('Abra o caixa para fechar a comanda.');

      const itens = await tx
        .select()
        .from(comandaItem)
        .where(eq(comandaItem.comandaId, comandaId))
        .orderBy(comandaItem.createdAt, comandaItem.descricao, comandaItem.id); // a via do cliente na ordem em que os itens entraram
      if (!itens.length)
        throw new BadRequestException('Comanda sem itens');

      const consumo = new Map<string, number>();
      const consumoDasLinhas: { id: string; consumo: Map<string, number> }[] = []; // o de cada linha (EST-R3-02, mig 536)
      const vendaDaFicha = await this.vendaDeBalcao(tx, tenantId); // comanda/mesa: embalagem do balcão
      for (const it of itens) {
        const daLinha = new Map<string, number>();
        consumoDasLinhas.push({ id: it.id, consumo: daLinha });
        const [p] = await tx
          .select()
          .from(produto)
          .where(eq(produto.id, it.produtoId as string));
        if (p) {
          let fator = 1;
          if (it.variacaoId) {
            const [v] = await tx
              .select()
              .from(produtoVariacao)
              .where(eq(produtoVariacao.id, it.variacaoId));
            if (v) fator = Number(v.fatorFicha) || 1;
          }
          const comps = await tx
            .select()
            .from(comandaItemComplemento)
            .where(eq(comandaItemComplemento.comandaItemId, it.id));
          await this.acumularProduto(
            tx,
            tenantId,
            p,
            fator,
            Number(it.quantidade),
            comps,
            daLinha,
            vendaDaFicha,
          );
          somarConsumo(consumo, daLinha);
        }
      }
      await this.lancarSaidas(tx, tenantId, consumo, comandaId, consumoDasLinhas);

      const taxa =
        dto.taxaServicoPct != null
          ? dto.taxaServicoPct
          : Number(c.taxaServicoPct) || 0;
      // A regra única do total (FIN-R2-07): a comanda, o caixa e o acerto do garçom são o MESMO número. Antes, R$ 10,95 + 10%
      // gravava a comanda com R$ 12,04 (`toFixed`) e o acerto com R$ 12,05 (`Math.round`).
      const conta = totalDaVenda(
        itens.map((it) => ({ precoUnitario: it.precoUnitario, quantidade: it.quantidade })),
        taxa,
      );
      const totalTexto = (conta.totalCentavos / 100).toFixed(2);
      // Sub-PDV de salão (mig 143): o dinheiro fica com o garçom, então NÃO entra
      // no caixa agora — vira pendência de acerto. O caixa responsável confere
      // quando receber e só aí lança. Fechamento no próprio PDV entra direto — e o Pix transferido também, no salão: ele foi para a
      // conta do dono, o garçom não tem nada a acertar.
      if (salao && !pixTransferido) {
        await tx.insert(acertoSubpdv).values({
          tenantId,
          // Nunca nulo: sem a loja, a pendência sumiria da fila filtrada por
          // unidade e o caixa nunca saberia que tem dinheiro a receber.
          unidadeId: c.unidadeId ?? salao.unidadeId,
          comandaId,
          mesaId: c.mesaId ?? null,
          subPdvId: salao.id,
          caixaDestinoId: caixaTerminalId,
          valorCentavos: conta.totalCentavos,
          forma: dto.forma,
          fechadoPorId: atorId,
        });
      } else {
        await tx.insert(lancamentoCaixa).values({
          tenantId,
          unidadeId: c.unidadeId,
          sessaoId,
          comandaId,
          tipo: 'entrada',
          valor: totalTexto,
          data: await dataDaLoja(tx, tenantId, c.unidadeId ?? null), // o fuso da loja, no instante do fechamento (FIN-R6-05)
          categoria: 'venda',
          forma: dto.forma,
          descricao: c.mesa ? `Comanda · mesa ${c.mesa}` : 'Comanda',
          criadoPorId: atorId,
          conferencia: pixTransferido?.conferencia ?? null,
        });
        await this.anotarPagador(tx, tenantId, comandaId, [pixTransferido]);
      }
      await tx
        .update(comanda)
        .set({
          status: 'fechada',
          fechadaEm: new Date(),
          taxaServicoPct: String(taxa),
          total: totalTexto,
          forma: dto.forma,
        })
        .where(eq(comanda.id, comandaId));

      return {
        comandaId,
        subtotal: conta.subtotalCentavos / 100,
        taxaServicoPct: taxa,
        total: conta.totalCentavos / 100,
        senha: c.senha,
        senhaPrefixo: c.senhaPrefixo ?? null,
        mesa: c.mesa,
        unidadeId: c.unidadeId,
        viaClienteItens: itens.map((it) => ({
          quantidade: Number(it.quantidade),
          descricao: it.descricao,
          precoUnitario: Number(it.precoUnitario),
        })),
      };
    });

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'venda',
      acao: 'fechou_comanda',
      entidadeTipo: 'comanda',
      entidadeId: comandaId,
      detalhe: { total: res.total },
    });

    // Via do cliente sai ao fechar a conta (mesa/comanda). Com a regra do balcão (mig 327), a
    // "impressora do PDV" é a do caixa que fechou (no sub-PDV de salão, o PDV principal).
    await this.imprimirViaCliente(
      tenantId,
      comandaId,
      res.unidadeId,
      atorId,
      {
        senha: res.senha,
        senhaPrefixo: res.senhaPrefixo ?? null,
        mesa: res.mesa,
        itens: res.viaClienteItens,
        total: res.total,
        taxaServicoPct: res.taxaServicoPct,
        forma: dto.forma ?? null,
      },
      null,
      null,
      null,
      { documento: 'balcao', terminalDoPdv: caixaTerminalId ?? terminalId ?? null },
    );
    // NFC-e automática ao fechar a conta (se ativo na unidade).
    // O documento fiscal acompanha o CAIXA que recebe o dinheiro: no sub-PDV de salão, é o PDV
    // principal (`terminalCaixa`), não a maquininha do garçom.
    await this.fiscal.emitirSeAtivo(tenantId, atorId, comandaId, res.unidadeId, {
      terminalId: await this.terminalCaixa(tenantId, terminalId),
    });
    return res;
  }

  // ===== Cupons & cancelamento (Fase C) =====
  // Cupons = vendas fechadas/canceladas (as comandas). Consulta pelo atendente/gerente.
  // Pedido de totem que NÃO foi pago (erro no checkout do GoGeM). SÓ informativo:
  // entra na lista de Cupons como 'falha' + motivo, sem baixar estoque e sem caixa.
  // Endpoint SEPARADO da venda (via GoGeM, best-effort) para NUNCA virar venda/caixa.
  async registrarFalhaTotem(
    tenantId: string,
    ctx: { unidadeId: string | null; equipamentoId: string | null },
    dto: VendaExternaFalhaDto,
  ) {
    if (!dto.idempotencyKey?.trim())
      throw new BadRequestException('idempotencyKey é obrigatória.');
    const motivo = (dto.motivo ?? '').trim() || 'Falha no pagamento (totem).';

    // Idempotência: mesma chave → devolve o registro já criado (reenvio não duplica).
    const [existente] = await this.db
      .select({ id: comanda.id })
      .from(comanda)
      .where(
        and(
          eq(comanda.tenantId, tenantId),
          eq(comanda.idempotencyKey, dto.idempotencyKey),
        ),
      );
    if (existente) return { comandaId: existente.id, idempotente: true };

    // Resolve itens por codigo_pdv SÓ para a descrição (informativo). NÃO baixa
    // estoque, NÃO cria produção, NÃO lança caixa.
    const codigos = [
      ...new Set((dto.itens ?? []).map((i) => (i.codigoPdv ?? '').trim()).filter(Boolean)),
    ];
    const prods = codigos.length
      ? await this.db
          .select()
          .from(produto)
          .where(
            and(
              eq(produto.tenantId, tenantId),
              inArray(produto.codigo, codigos),
              isNull(produto.deletedAt),
            ),
          )
      : [];
    const porCodigo = new Map<string, any>(
      prods.filter((p) => p.codigo).map((p) => [p.codigo as string, p]),
    );

    const total = dto.totalCentavos != null ? Number(dto.totalCentavos) / 100 : null;
    try {
      const [cmd] = await this.db
        .insert(comanda)
        .values({
          tenantId,
          unidadeId: ctx.unidadeId ?? null,
          status: 'falha',
          idempotencyKey: dto.idempotencyKey,
          forma: dto.formaTentada ?? null,
          total: total != null ? String(total.toFixed(2)) : null,
          origemEquipamentoId: ctx.equipamentoId ?? null,
          // Reusa a coluna de motivo (sem migration) para a causa da falha.
          motivoCancelamento: motivo,
          obs: dto.senhaPlataforma ? `Totem #${dto.senhaPlataforma}` : null,
        })
        .returning();

      for (const it of dto.itens ?? []) {
        const p = porCodigo.get((it.codigoPdv ?? '').trim());
        const qtd = Number(it.quantidade) || 1;
        await this.db.insert(comandaItem).values({
          tenantId,
          comandaId: cmd.id,
          produtoId: p?.id ?? null,
          descricao: p?.nome ?? (it.codigoPdv ?? 'item'),
          quantidade: String(qtd),
          precoUnitario: p ? String(Number(p.precoVenda)) : '0',
        });
      }

      await this.auditoria.registrar({
        tenantId,
        atorId: null,
        atorPerfil: 'servico',
        tipo: 'venda',
        acao: 'falha_pagamento_totem',
        entidadeTipo: 'comanda',
        entidadeId: cmd.id,
        detalhe: {
          motivo,
          forma: dto.formaTentada ?? null,
          total,
          origem: 'totem',
          equipamentoId: ctx.equipamentoId,
        },
      });
      return { comandaId: cmd.id, status: 'falha' };
    } catch (e: any) {
      // Corrida: mesma chave inseriu primeiro (unique) → devolve o existente.
      if (e?.code === '23505') {
        const [ex] = await this.db
          .select({ id: comanda.id })
          .from(comanda)
          .where(
            and(
              eq(comanda.tenantId, tenantId),
              eq(comanda.idempotencyKey, dto.idempotencyKey),
            ),
          );
        if (ex) return { comandaId: ex.id, idempotente: true };
      }
      throw e;
    }
  }

  // PDV · Balcão › Cupons: as últimas vendas do balcão, da mesa, do totem e da retirada, da loja em uso (`cupons-do-balcao.ts`). A de
  // entrega está em Delivery › Cupons (pedido do dono, 02/01/2027). Inclui 'falha' (pedido de totem que não foi pago — informativo).
  listarCupons(tenantId: string, unidadeId: string | null = null, limite = 50): Promise<CupomDoBalcao[]> {
    return ultimosCuponsDoBalcao(this.db, tenantId, unidadeId, limite);
  }

  // O cupom, e — se for venda de um pedido de delivery ainda em andamento — o pedido: a tela troca o "Cancelar venda"
  // pelo caminho do painel do delivery (o servidor recusa o cancelamento por aqui de qualquer jeito).
  async getCupom(tenantId: string, id: string) {
    const c: any = await this.getComanda(tenantId, id);
    const ligado = await pedidoDaVenda(this.db, tenantId, id);
    const ped = ligado?.emAndamento ? { id: ligado.id, rotulo: ligado.rotulo, canal: ligado.canal, status: ligado.status, tipo: ligado.tipo } : null;
    // Quem pediu o cancelamento em aberto (mig 626), pelo nome: quem autoriza sabe com quem falar.
    const [pediu] = c.cancelamentoPedidoPorId
      ? await this.db
          .select({ nome: colaborador.nome })
          .from(colaborador)
          .where(and(eq(colaborador.tenantId, tenantId), eq(colaborador.id, c.cancelamentoPedidoPorId)))
      : [];
    // `taxaNaVia`: o subtotal e a taxa de serviço separados, prontos para o cupom impresso pelo navegador (null = sem taxa).
    return {
      ...c,
      cancelamentoPedidoPorNome: pediu?.nome ?? null,
      pedidoDelivery: ped,
      origem: origemDaVenda(c, ligado?.tipo), // "Balcão", "Mesa 3", "Retirada", "Delivery": como a tela chama a venda
      // O que o cancelamento devolve ao cliente pelo Pix, e o pago no aplicativo do canal (que só o aplicativo devolve).
      voltaNoPix: c.status === 'fechada' ? ligado?.voltaNoPix ?? null : null,
      pagoNoApp: ligado?.pagoNoApp ? ligado.rotulo : null,
      taxaNaVia: taxaNaVia(c.total, c.taxaServicoPct, c.itens),
    };
  }

  // As vendas do balcão com a senha digitada ("42", "B-42"), TODAS as que a têm, a mais nova primeiro: a tela mostra a lista quando há
  // mais de uma (pedido do dono, 02/01/2027: "quando as senhas são as mesmas no filtro abre a primeira que encontra").
  async buscarCupons(tenantId: string, unidadeId: string | null, senha: unknown): Promise<CupomDoBalcao[]> {
    const achados = await buscarCuponsDoBalcao(this.db, tenantId, unidadeId, senha);
    if (!achados.length) throw new NotFoundException('Nenhum cupom do balcão com essa senha. Se for pedido de entrega, procure em Delivery › Cupons.');
    return achados;
  }

  // O formato de antes (um cupom só, o mais novo): a tela aberta antes da atualização ainda pede assim.
  async buscarCupomPorSenha(tenantId: string, unidadeId: string | null, senha: unknown) {
    const [c] = await this.buscarCupons(tenantId, unidadeId, senha);
    return this.getCupom(tenantId, c.id);
  }

  /** Quem só tem a área "Delivery" mexe só na venda de pedido de ENTREGA (Delivery › Cupons); a do balcão continua com o balcão. */
  async exigirVendaDeEntrega(tenantId: string, comandaId: string): Promise<void> {
    const p = await pedidoDaVenda(this.db, tenantId, comandaId);
    if (p?.tipo !== 'entrega') throw new ForbiddenException('Seu perfil de acesso cancela só venda de pedido de entrega. Esta é do balcão.');
  }

  // Configuração do presidente/C&O: se o cancelamento é livre para o atendente.
  // D1: exclui uma mesa VAZIA (sem item lançado). Se tiver item, bloqueia.
  async excluirMesa(tenantId: string, atorId: string, mesaId: string) {
    const [m] = await this.db
      .select()
      .from(mesa)
      .where(and(eq(mesa.id, mesaId), eq(mesa.tenantId, tenantId)));
    if (!m) throw new NotFoundException('Mesa não encontrada.');
    const r: any = await this.db.execute(sql`
      select count(ci.id)::int as n
      from comanda c left join comanda_item ci on ci.comanda_id = c.id
      where c.mesa_id = ${mesaId} and c.tenant_id = ${tenantId}`);
    const n = Number((r.rows ?? r)[0].n) || 0;
    if (n > 0) {
      throw new BadRequestException('A mesa tem itens lançados. Remova os itens ou feche a mesa antes de excluir.');
    }
    await this.db.delete(comanda).where(and(eq(comanda.mesaId, mesaId), eq(comanda.tenantId, tenantId)));
    await this.db.delete(mesa).where(and(eq(mesa.id, mesaId), eq(mesa.tenantId, tenantId)));
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil: '',
      tipo: 'venda',
      acao: 'excluiu_mesa',
      entidadeTipo: 'mesa',
      entidadeId: mesaId,
      detalhe: { numero: m.numero, nome: m.nome },
    });
    return { ok: true };
  }

  /**
   * As retiradas de item do período e da loja (o `from … where` das duas leituras abaixo), lidas da auditoria. O PERÍODO é o das
   * telas de Relatórios (`common/periodo.ts` `periodoDaTela`, REL-R1-06): a data pura vai até a meia-noite do dia seguinte, fim
   * EXCLUSIVO, no relógio da operação (ERR-120) — antes o fim era `23:59:59` e a retirada das 23:59:59,5 ficava fora. Ausente =
   * sem aquele limite. A LOJA (ERR-187): o registro da auditoria não guarda a loja — vale a da comanda de onde o item saiu; sem
   * loja (presidente pedindo o total, ou empresa de uma loja), vem tudo. Quem retirou: o colaborador DA EMPRESA (V130).
   */
  private retiradasDoPeriodo(tenantId: string, inicio: string | undefined, fim: string | undefined, atual: string | null) {
    const p = periodoDaTela(inicio, fim);
    return sql`from audit_log a
      left join colaborador col on col.id = a.actor_id and col.tenant_id = a.tenant_id
     where a.tenant_id = ${tenantId} and a.acao = 'removeu_item_comanda'
       ${p.inicio ? sql`and a.created_at >= ${instanteDe(p.inicio)}` : sql``}
       ${p.fimExclusivo ? sql`and a.created_at < ${instanteDe(p.fimExclusivo)}` : sql``}
       ${
         atual
           ? sql`and exists (select 1 from comanda c
                     where c.tenant_id = ${tenantId} and c.unidade_id = ${atual}
                       and c.id = case when a.detalhe->>'comandaId' ~ '^[0-9a-fA-F-]{36}$' then (a.detalhe->>'comandaId')::uuid end)`
           : sql``
       }`;
  }

  // D2: relatório de retiradas de item (com justificativa), lido da auditoria — a lista de sempre, as 300 mais recentes: é a que
  // o Mister lê (`cancelamentos`) e a que a tela de versão anterior pede. A tela de agora pede em páginas (`remocoesItensPagina`).
  async remocoesItens(tenantId: string, inicio?: string, fim?: string, atual: string | null = null) {
    const r: any = await this.db.execute(sql`
      select a.id, a.created_at, col.nome as ator,
             coalesce(a.detalhe->>'descricao', '—') as descricao, coalesce(a.detalhe->>'justificativa', '') as justificativa
        ${this.retiradasDoPeriodo(tenantId, inicio, fim, atual)}
       order by a.created_at desc, a.id desc
       limit 300`);
    return ((r.rows ?? r) as any[]).map((x) => ({
      id: x.id,
      data: x.created_at,
      ator: x.ator ?? '—',
      descricao: x.descricao,
      justificativa: x.justificativa,
    }));
  }

  /**
   * CANCELAMENTOS DE ITENS EM PÁGINAS (REL-R1-19, V39): a busca (o item, quem retirou ou a justificativa, sem acento), a situação
   * (com ou sem justificativa) e quem retirou valem no `where`, ANTES da página — antes a rota parava nas 300 mais recentes e a tela
   * buscava só nelas (a retirada mais antiga de 301 não aparecia na tela nem no CSV). A página segue a posição da última linha
   * (`created_at desc, id desc`: ordem total, os instantes iguais não se repetem nem somem — V168). As contagens são lidas no
   * MESMO retrato da página (transação REPEATABLE READ só de leitura, V64):
   *  · `total` — as retiradas do período e da loja, sem filtro;
   *  · `contagens` — com a busca e quem retirou, por situação (as fichas da tela);
   *  · `filtrados` — com todos os filtros (o "N de M" da tela);
   *  · `operadores` — quem retirou no período e na loja (as opções do filtro), pelo id (dois "Alex Silva" são duas pessoas).
   * `proxima` = a posição para "Mostrar mais" (null = acabou).
   */
  async remocoesItensPagina(tenantId: string, inicio: string | undefined, fim: string | undefined, consulta: ConsultaDasRetiradas, atual: string | null = null) {
    const { busca, situacao, operador, apos, limite } = consulta;
    const base = this.retiradasDoPeriodo(tenantId, inicio, fim, atual);
    // Sem acento e sem diferença de maiúsculas: o acento sai ANTES do `lower` (no banco da loja, de `locale=C`, o `lower` não
    // mexe em "Á").
    const semAcento = (x: SQL) =>
      sql`lower(translate(regexp_replace(${x}, '[[:space:]]+', ' ', 'g'), 'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN'))`;
    const termo = busca ? termoDaBusca(busca) : '';
    const padrao = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const daBusca = termo
      ? sql`and (${semAcento(sql`coalesce(a.detalhe->>'descricao', '')`)} like ${padrao}
             or ${semAcento(sql`coalesce(col.nome, '')`)} like ${padrao}
             or ${semAcento(sql`coalesce(a.detalhe->>'justificativa', '')`)} like ${padrao})`
      : sql``;
    const doOperador = !operador ? sql`` : operador === SEM_OPERADOR ? sql`and col.id is null` : sql`and col.id = ${operador}::uuid`;
    const comJustificativa = sql`(coalesce(a.detalhe->>'justificativa', '') ~ '[^[:space:]]')`;
    const daSituacao =
      situacao === 'com_justificativa' ? sql`and ${comJustificativa}` : situacao === 'sem_justificativa' ? sql`and not ${comJustificativa}` : sql``;
    const { linhas, conta, operadores } = await this.db.transaction(
      async (tx) => {
        const r: any = await tx.execute(sql`
          select a.id, a.created_at, a.actor_id, col.id as col_id, col.nome as ator,
                 coalesce(a.detalhe->>'descricao', '—') as descricao, coalesce(a.detalhe->>'justificativa', '') as justificativa,
                 to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || a.id::text as posicao
            ${base} ${daBusca} ${doOperador} ${daSituacao}
            ${apos ? sql`and (a.created_at, a.id) < (${apos.criado}::timestamptz, ${apos.id}::uuid)` : sql``}
           order by a.created_at desc, a.id desc
           limit ${limite + 1}`);
        const c: any = await tx.execute(sql`
          select count(*)::int as total,
                 (count(*) filter (where true ${daBusca} ${doOperador}))::int as todas,
                 (count(*) filter (where not ${comJustificativa} ${daBusca} ${doOperador}))::int as sem,
                 (count(*) filter (where ${comJustificativa} ${daBusca} ${doOperador}))::int as com
            ${base}`);
        const o: any = await tx.execute(sql`
          select x.id, x.nome from (
            select case when col.id is null then ${SEM_OPERADOR} else col.id::text end as id, coalesce(min(col.nome), '—') as nome
              ${base}
             group by 1) x
           order by x.nome collate "C", x.id`);
        return { linhas: (r.rows ?? r) as any[], conta: ((c.rows ?? c)[0] ?? {}) as Record<string, number>, operadores: (o.rows ?? o) as any[] };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    const pagina = linhas.slice(0, limite);
    const contagens = { todas: Number(conta.todas) || 0, semJustificativa: Number(conta.sem) || 0, comJustificativa: Number(conta.com) || 0 };
    return {
      itens: pagina.map((x) => ({
        id: x.id,
        data: x.created_at,
        atorId: x.col_id ?? null,
        ator: x.ator ?? '—',
        descricao: x.descricao,
        justificativa: x.justificativa,
      })),
      /** As retiradas do período e da loja, sem filtro. */
      total: Number(conta.total) || 0,
      /** Com a busca, quem retirou e a situação. */
      filtrados: situacao === 'com_justificativa' ? contagens.comJustificativa : situacao === 'sem_justificativa' ? contagens.semJustificativa : contagens.todas,
      contagens,
      operadores: operadores.map((x) => ({ id: String(x.id), nome: String(x.nome) })),
      proxima: linhas.length > limite && pagina.length ? String(pagina[pagina.length - 1].posicao) : null,
    };
  }

  private async cancelamentoLivre(tenantId: string): Promise<boolean> {
    const [e] = await this.db
      .select({ ativo: entitlement.ativo })
      .from(entitlement)
      .where(
        and(
          eq(entitlement.tenantId, tenantId),
          eq(entitlement.modulo, 'pdv_cancelamento_livre'),
        ),
      );
    return !!e?.ativo;
  }

  // Config do PDV (presidente/C&O): estado dos flags configuráveis.
  async getConfig(tenantId: string) {
    return { cancelamentoLivre: await this.cancelamentoLivre(tenantId) };
  }

  // Liga/desliga o cancelamento livre pelo atendente (upsert do entitlement).
  async setCancelamentoLivre(tenantId: string, ativo: boolean) {
    await gravarEntitlement(this.db, tenantId, 'pdv_cancelamento_livre', ativo); // dois salvamentos juntos: ERR-391
    return { cancelamentoLivre: ativo };
  }

  // O PEDIDO DE CANCELAMENTO (mig 626, pedido do dono, 26/12/2026): quem não cancela sozinho pede; o gestor autoriza pelo
  // `cancelar`, abaixo, ou recusa. Regras em `pedido-de-cancelamento.ts`; aqui, a auditoria de cada passo.
  pedidosDeCancelamento(tenantId: string, unidadeId: string | null) {
    return pedidosDeCancelamento(this.db, tenantId, unidadeId);
  }

  async pedirCancelamento(user: { tenantId: string; colaboradorId: string; categoria: string }, unidadeId: string | null, comandaId: string, motivo: unknown) {
    const r = await pedirCancelamento(this.db, { tenantId: user.tenantId, unidadeId, atorId: user.colaboradorId }, comandaId, motivo);
    if (!r.jaPedido)
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'venda',
        acao: 'pediu_cancelamento_venda',
        entidadeTipo: 'comanda',
        entidadeId: comandaId,
        detalhe: { motivo: r.motivo },
      });
    return r;
  }

  async tirarPedidoDeCancelamento(user: { tenantId: string; colaboradorId: string; categoria: string }, unidadeId: string | null, comandaId: string) {
    const r = await tirarPedidoDeCancelamento(
      this.db,
      { tenantId: user.tenantId, unidadeId, atorId: user.colaboradorId, gestor: ehGestor(user.categoria) || (NIVEIS_QUE_LIBERAM as readonly string[]).includes(user.categoria) },
      comandaId,
    );
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'venda',
      acao: r.desistiu ? 'desistiu_do_cancelamento_venda' : 'recusou_cancelamento_venda',
      entidadeTipo: 'comanda',
      entidadeId: comandaId,
      detalhe: { motivo: r.motivo, pedidoPor: r.porId },
    });
    return { ok: true, desistiu: r.desistiu };
  }

  // Cancela uma venda fechada: estorna estoque (entrada inversa) + caixa (lançamento
  // de estorno) e marca a comanda como cancelada. Reversível pois a baixa carrega
  // ref_tipo='venda'/ref_id=comanda.
  // `reaproveitado` (mig 128/132): insumo já baixado da venda foi REUTILIZADO (volta ao estoque via estorno) ou virou
  // PERDA. Default true. Perda parcial (dono, 28/10/2026): `perdaItens` = os itens marcados como perdidos (sem a lista, a
  // venda inteira); a venda volta ao estoque por inteiro e SÓ o marcado sai, pela ficha, como desperdício (Estoque ›
  // Desperdício) — antes a perda ficava como saída de VENDA.
  async cancelar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    comandaId: string,
    dto: { motivo?: string; reaproveitado?: boolean; perdaItens?: unknown; senhaAutorizacao?: unknown },
    terminalId: string | null = null,
  ) {
    // O motivo dito agora ou, no cancelamento que alguém pediu (mig 626), o do pedido.
    let motivo = dto.motivo;
    const reaproveitado = dto.reaproveitado !== false;
    const perdaItens = reaproveitado ? null : lerItensDaPerda(dto.perdaItens);
    let perda = null as { itens: number; custo: number } | null; // gravado dentro da transação
    // Autorização: atendente só cancela se o presidente liberou; gerente+ sempre. Quem não cancela sozinho pede o cancelamento
    // (`pedirCancelamento`) ou, com quem libera ao lado, manda a senha dele (presidente, gerente ou supervisão — a mesma regra do
    // cancelamento do pedido de delivery): o comprovante e a auditoria dizem quem liberou.
    let liberou: { id: string; nome: string } | null = null;
    if (!ehGestor(atorPerfil) && !(await this.cancelamentoLivre(tenantId))) {
      if (typeof dto.senhaAutorizacao !== 'string' || !dto.senhaAutorizacao)
        throw new ForbiddenException('Cancelamento requer autorização de um gerente.');
      liberou = await autorizarPorSenhaDeGestor(this.db, tenantId, dto.senhaAutorizacao, atorId);
    }

    let aviso = null as { id: string | null; erro?: string } | null;
    let cancelada: any = null; // a venda e se havia insumo a estornar — para o comprovante
    let houveBaixa = false;
    let devolvidos: { id: string; clienteTelefone: string | null }[] = []; // pedidos de delivery concluídos devolvidos (D-03)
    await this.db.transaction(async (tx) => {
      // `for update` (D-01 da revisão de 24/11/2026): dois cancelamentos do mesmo cupom — dois caixas, dois toques — não
      // devolvem o dinheiro duas vezes: o segundo espera, relê "cancelada" e ouve "Já cancelado.". Antes, os dois liam
      // "fechada" e cada um lançava a saída do estorno (a conferência de "já estornado" não enxerga o que o outro ainda
      // não gravou).
      const [c] = await tx
        .select()
        .from(comanda)
        .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)))
        .for('update');
      if (!c) throw new NotFoundException('Cupom não encontrado');
      if (c.status !== 'fechada')
        throw new BadRequestException(
          c.status === 'cancelada' ? 'Já cancelado.' : 'Só cancela venda fechada.',
        );
      const ped = await pedidoDaVenda(tx, tenantId, comandaId);
      if (ped?.emAndamento)
        throw new ConflictException({
          code: 'PEDIDO_DE_DELIVERY',
          pedidoId: ped.id,
          message: `Esta venda é do pedido de delivery ${ped.rotulo}, que ainda está em andamento. Cancele em ${ondeCancelar(ped)}: lá o cancelamento avisa o canal e devolve o cashback e os pontos do cliente.`,
        });
      // O pedido concluído pago no Pix: o cancelamento devolve o valor (`estorno-pix.service.ts`), e o Pix só volta até 90 dias depois.
      if (ped?.voltaNoPix != null && !podeCancelarPagoNoPix(ped.criadoEm)) throw new BadRequestException(MENSAGEM_PRAZO_DO_PIX);
      const daEntrega = ped?.tipo === 'entrega';
      cancelada = c;
      motivo = dto.motivo || c.cancelamentoPedidoMotivo || undefined;

      // O estorno entra no caixa ABERTO: o deste terminal (como a venda) — antes passava
      // `null` e procurava um caixa SEM terminal, que não existe quando o PDV abre o caixa no
      // terminal pareado: todo cancelamento respondia "Abra o caixa" (reproduzido set/2026).
      // Sem terminal (gestor pelo navegador) → o caixa aberto da LOJA da venda.
      // A venda de pedido de ENTREGA nunca passou pelo caixa do balcão (o pago no aplicativo ou no Pix, nem pelo do delivery): o estorno
      // vai ao caixa de onde a entrada veio (`caixaDoEstorno`), como no cancelamento do painel — sem exigir um caixa do balcão aberto.
      let sessaoId: string | null | undefined = daEntrega
        ? undefined
        : await this.sessaoAbertaId(tx, tenantId, terminalId, { id: atorId, categoria: atorPerfil });
      if (!daEntrega && !sessaoId && !terminalId) {
        const [s] = await tx
          .select({ id: caixaSessao.id })
          .from(caixaSessao)
          .where(
            and(
              eq(caixaSessao.tenantId, tenantId),
              eq(caixaSessao.status, 'aberta'),
              eq(caixaSessao.origem, 'pdv'),
              c.unidadeId ? eq(caixaSessao.unidadeId, c.unidadeId) : sql`true`,
            ),
          )
          .orderBy(desc(caixaSessao.abertaEm))
          .limit(1)
          .for('share'); // o estorno não cai num caixa que fecha no meio (C-01)
        sessaoId = s?.id ?? null;
      }
      if (!daEntrega && !sessaoId) throw new BadRequestException('Abra o caixa para cancelar a venda.');

      // A venda volta ao estoque por inteiro (entrada inversa de cada saída de venda); na PERDA, os itens marcados saem
      // de novo logo abaixo, como desperdício — o CMV conta como perda, e Estoque › Desperdício mostra.
      const saidas = await tx
        .select()
        .from(movimentoEstoque)
        .where(
          and(
            eq(movimentoEstoque.tenantId, tenantId),
            eq(movimentoEstoque.refTipo, 'venda'),
            eq(movimentoEstoque.refId, comandaId),
          ),
        );
      houveBaixa = saidas.length > 0;
      {
        const diaDoEstorno = houveBaixa ? await diaDaLojaDoEstoque(tx, tenantId, c.unidadeId ?? null) : null; // na loja (EST-R1-60)
        for (const m of saidas) {
          const [volta] = await tx
            .insert(movimentoEstoque)
            .values({
              tenantId,
              itemId: m.itemId,
              tipo: 'entrada',
              quantidade: m.quantidade,
              custoUnitario: m.custoUnitario ?? undefined,
              motivo: 'estorno',
              refTipo: 'estorno',
              refId: comandaId,
              data: diaDoEstorno!,
            })
            .returning({ id: movimentoEstoque.id });
          // Volta para o lote de ORIGEM (mig 248). Devolver só ao estoque geral
          // deixaria o lote consumido para sempre e o alerta de validade cego para
          // mercadoria que voltou à prateleira.
          if (volta) await devolverLotes(tx, tenantId, m.id, volta.id);
        }
      }
      if (!reaproveitado) {
        // Na mesma transação: item de outra venda = 400 e nada muda (nem o caixa, nem a comanda).
        const rotulo = c.mesa ? `Mesa ${c.mesa}` : c.senha != null ? `Senha ${rotuloSenha(c.senha, c.senhaPrefixo)}` : 'Venda do balcão';
        perda = await this.registrarPerdaDosItens(tx, tenantId, comandaId, perdaItens ?? 'todos', {
          venda: await this.vendaDeBalcao(tx, tenantId),
          atorId,
          rotulo,
        });
        if (perda.itens > 0) houveBaixa = true;
      }

      // Estorna o caixa: TODOS os lançamentos de entrada da venda, cada um na sua forma,
      // no caixa aberto (sessaoId) — ou, na entrega (`undefined`), no de onde cada um veio.
      await this.estornarLancamentos(tx, tenantId, comandaId, sessaoId, 'Estorno · cancelamento venda', atorId);
      // Venda fechada no ponto do salão com o valor ainda com o garçom (D-02): o acerto pendente sai da fila e não pode
      // mais entrar no caixa. O acerto já baixado tem a entrada no caixa, e ela foi estornada logo acima.
      await tx
        .update(acertoSubpdv)
        .set({ status: 'cancelado', updatedAt: new Date() })
        .where(and(eq(acertoSubpdv.tenantId, tenantId), eq(acertoSubpdv.comandaId, comandaId), eq(acertoSubpdv.status, 'pendente')));
      // Devolução depois da entrega (D-03 da revisão de 24/11/2026): a venda de um pedido de delivery JÁ CONCLUÍDO, desfeita
      // aqui. O pedido continua "concluído" (a sincronização dá precedência ao concluído sobre o cancelado — auditoria do KDS
      // de 11/11 —, e o canal já tinha terminado), mas sai do faturamento pela definição única (`pedidoVale`: venda
      // cancelada não conta), e o cashback e os pontos voltam pelo mesmo caminho do cancelamento do delivery (o evento logo
      // depois de gravar). Antes, o pedido seguia contando como venda e o cliente ficava com o benefício do pedido devolvido.
      const dev: any = await tx.execute(sql`
        select id, cliente_telefone as "clienteTelefone" from pedido_externo
         where tenant_id = ${tenantId} and comanda_id = ${comandaId} and status = 'concluido'
           and canal not in ('totem', 'gogem')`);
      devolvidos = (dev.rows ?? dev) as { id: string; clienteTelefone: string | null }[];

      await tx
        .update(comanda)
        .set({
          status: 'cancelada',
          canceladaEm: new Date(),
          canceladaPorId: atorId,
          motivoCancelamento: motivo,
          // Registra a decisão só quando houve baixa a estornar ou perda lançada (senão n/a).
          estoqueReaproveitado: houveBaixa ? reaproveitado : null,
        })
        .where(eq(comanda.id, comandaId));

      // VENDA DO TOTEM: o caixa foi estornado aqui, mas o dinheiro do cartão/PIX quem devolve é o
      // GoGeM (só ele tem as credenciais do Mercado Pago). O aviso nasce NESTA transação: existe o
      // cancelamento, existe o pedido de estorno — e ele sai mesmo que a rede caia agora.
      if (ehVendaDoTotem(c))
        aviso = await gravarAvisoCancelamentoTotem(tx, {
          tenantId,
          unidadeId: c.unidadeId ?? null,
          idempotencyKey: String(c.idempotencyKey),
          regemComandaId: c.id,
          motivo: motivo ?? null,
          canceladoPor: 'pessoa', // o usuário logado que cancelou (`atorId`) — F5-10
          referenciaTipo: 'comanda',
          referenciaId: c.id,
        });
    });

    // Avisa a produção/KDS: os pedidos dessa comanda saem da fila (cancelados).
    await this.producao
      .cancelarPorComanda(tenantId, atorId, comandaId, motivo)
      .catch(() => {});
    // O pedido de delivery devolvido devolve o cashback e os pontos do cliente (o delivery estorna, pelo evento — D-03).
    if (devolvidos.length) this.events.emit(EVENTO_CANCELADOS_NA_BAIXA, { tenantId, pedidos: devolvidos });

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'venda',
      acao: 'cancelou_venda',
      entidadeTipo: 'comanda',
      entidadeId: comandaId,
      detalhe: {
        motivo,
        ...(cancelada?.cancelamentoPedidoEm ? { pedidoPor: cancelada.cancelamentoPedidoPorId } : {}),
        ...(liberou ? { autorizadoPor: liberou.id } : {}),
        ...(aviso ? { avisoGogem: aviso.id ?? 'nao_gravado' } : {}),
      },
    });
    // O operador vê o resultado do estorno se o GoGeM responder a tempo; senão, que ele sai sozinho.
    const estornoGogem = await resultadoDoAviso(
      aviso,
      this.gogemAviso ? (id) => this.gogemAviso!.enviarAgora(id) : undefined,
    );
    const comprovante = await this.imprimirComprovanteCancelamento(tenantId, atorId, atorPerfil, cancelada, {
      motivo,
      liberou: liberou?.nome ?? null,
      reaproveitado: houveBaixa ? reaproveitado : null,
      terminalId,
    });
    return {
      ok: true,
      comprovante,
      // O que aconteceu com o estoque, dito pelo que foi FEITO.
      estoqueAviso: reaproveitado
        ? houveBaixa
          ? 'Os insumos desta venda voltaram ao estoque (reutilizados).'
          : null
        : perda && perda.itens > 0
          ? `${perda.itens === 1 ? '1 item lançado' : `${perda.itens} itens lançados`} como PERDA em Estoque › Desperdício: os insumos saíram do estoque.`
          : 'Nenhum item marcado como perdido: o que tinha saído voltou ao estoque.',
      ...(perda ? { perda } : {}),
      ...(estornoGogem ? { estornoGogem } : {}),
    };
  }

  // COMPROVANTE DO CANCELAMENTO da venda do balcão (pedido do dono, 22/10/2026) — o mesmo perfil "Caixa —
  // cancelamento" do pedido de canal. Quem libera aqui é quem cancelou: o gestor, ou o caixa quando o presidente deixou
  // o cancelamento livre. Nunca desfaz o cancelamento: o resultado volta na resposta, para a tela avisar.
  private async imprimirComprovanteCancelamento(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    c: any,
    d: { motivo?: string; liberou?: string | null; reaproveitado: boolean | null; terminalId: string | null },
  ): Promise<{ enfileirados: number; aviso: string | null }> {
    try {
      const nomeDe = async (id: string | null | undefined): Promise<string | undefined> => {
        if (!id) return undefined;
        const [p] = await this.db
          .select({ nome: colaborador.nome })
          .from(colaborador)
          .where(and(eq(colaborador.tenantId, tenantId), eq(colaborador.id, id)));
        return p?.nome;
      };
      const ator = await nomeDe(atorId);
      // O cancelamento que alguém PEDIU (mig 626): o atendente é quem pediu; quem autorizou é quem cancelou.
      const pediu = c?.cancelamentoPedidoEm ? await nomeDe(c.cancelamentoPedidoPorId) : undefined;
      // A venda de um pedido de canal que já tinha terminado (Delivery › Cupons): o papel leva o canal e o número do pedido, e a
      // entrega sai onde sai o "Cancelamento do delivery" (02/01/2027).
      const [ped] = c?.id
        ? await this.db
            .select({ tipo: pedidoExterno.tipo, canal: pedidoExterno.canal, displayId: pedidoExterno.displayId, numero: pedidoExterno.numero })
            .from(pedidoExterno)
            .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.comandaId, c.id), notInArray(pedidoExterno.canal, ['totem', 'gogem'])))
            .limit(1)
        : [];
      return await this.producao.imprimirCupomCaixa(
        tenantId,
        c?.unidadeId ?? null,
        d.terminalId,
        'cancelamento',
        {
          tipoMovimento: 'CANCELAMENTO',
          senha: c?.senha ?? null,
          senhaPrefixo: c?.senhaPrefixo ?? null,
          mesa: c?.mesa ?? null,
          ...(ped ? { ...canalNaVia(ped.canal, ped.displayId, ped.numero), pedidoRegem: ped.numero != null ? `#${ped.numero}` : undefined } : {}),
          motivo: d.motivo || undefined,
          atendente: pediu ?? ator,
          autorizadoPor: d.liberou ?? (ehGestor(atorPerfil) ? ator : 'cancelamento liberado para o caixa'),
          reaproveitado: d.reaproveitado,
          totalGeral: c?.total != null ? Number(c.total) : undefined,
        },
        c?.id ?? null,
        ped ? { documento: documentoDoCancelamento(ped) } : undefined,
      );
    } catch (e: any) {
      this.logger.warn(`venda ${c?.id}: o comprovante do cancelamento não saiu (${e?.message ?? e})`);
      return { enfileirados: 0, aviso: 'O comprovante do cancelamento não foi impresso.' };
    }
  }
}
