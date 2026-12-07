import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  fichaTecnica,
  fichaIngrediente,
  movimentoEstoque,
  itemEstoque,
} from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { qtdBaixaExplosao } from '../../common/regras-negocio';
import { custoMedioDaSaida, ponderarCustoDaEntrada } from '../../common/custo-loja';
import { ProduzirDto } from './dto/produzir.dto';
import { diaDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { consumirLotes } from '../../common/lotes';
import { normalizarUnidade } from '../estoque/unidades';

/* eslint-disable @typescript-eslint/no-explicit-any */

@Injectable()
export class ProducaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    // O aviso "o saldo mudou" para a pausa por estoque (EST-R1-02). Opcional: os testes montam sem ele.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * O produto de saída tem de servir para a ficha — conferido na criação da ordem (avulsa e recorrente), na conclusão e na
   * produção direta (`db` = a transação de quem chama, V136):
   *  • não pode ser feito por OUTRA ficha (EST-R1-52 da auditoria do Estoque): a gaveta Nova ordem trocava a ficha do pesto pela
   *    do molho de tomate e mantinha o "Pesto pronto" escolhido para o pesto — a ordem de 3 kg de molho dava entrada de 3 kg de
   *    pesto. O produto feito por uma ficha é o do cadastro do produto no estoque (`item_estoque.ficha_id`, mig 314); o produto sem
   *    ficha ligada (ou com a ficha excluída — "ficha excluída = sem ligação") segue podendo ser escolhido pelo gestor. A tela usa a
   *    MESMA régua (`frontend/src/lib/saida-da-ficha.ts`, V74);
   *  • tem de ser contado na unidade em que a ficha rende (EST-F-01 da revisão de 25/11/2026) — a mesma régua de
   *    `conferirFichaDoProduto` (fichas-carga.ts).
   * Recusa (400) dizendo o motivo; `comoCorrigir` troca a dica do fim da frase (a ordem já criada pede outro caminho).
   */
  async exigirSaidaDaFicha(db: any, tenantId: string, fichaId: string, itemSaidaId: string, comoCorrigir?: string): Promise<void> {
    const [f] = await db
      .select({ nome: fichaTecnica.nome, rende: fichaTecnica.rendimentoUnidade })
      .from(fichaTecnica)
      .where(and(eq(fichaTecnica.id, fichaId), eq(fichaTecnica.tenantId, tenantId)));
    const [it] = await db
      .select({ nome: itemEstoque.nome, unidade: itemEstoque.unidadeMedida, fichaId: itemEstoque.fichaId })
      .from(itemEstoque)
      .where(and(eq(itemEstoque.id, itemSaidaId), eq(itemEstoque.tenantId, tenantId), isNull(itemEstoque.deletedAt)));
    if (!f) throw new NotFoundException('Ficha técnica não encontrada.');
    if (!it) throw new BadRequestException('O produto de saída não existe mais no estoque.');
    if (it.fichaId && it.fichaId !== fichaId) {
      const [outra] = await db
        .select({ nome: fichaTecnica.nome })
        .from(fichaTecnica)
        .where(and(eq(fichaTecnica.id, it.fichaId), eq(fichaTecnica.tenantId, tenantId), isNull(fichaTecnica.deletedAt)));
      if (outra)
        throw new BadRequestException({
          code: 'SAIDA_DE_OUTRA_FICHA',
          message:
            `O produto "${it.nome}" é feito pela ficha "${outra.nome}" (cadastro do produto no estoque), não pela ficha "${f.nome}". ` +
            (comoCorrigir ?? 'Escolha o produto feito por esta ficha, um produto sem ficha ligada ou nenhum (a produção só baixa os insumos).'),
        });
    }
    const rende = normalizarUnidade(f.rende);
    if (!rende || rende !== (normalizarUnidade(it.unidade) ?? it.unidade))
      throw new BadRequestException(
        `A ficha "${f.nome}" rende em "${f.rende || 'unidade não informada'}" e o produto "${it.nome}" é contado em "${it.unidade}". ` +
          'Para a produção dar entrada nele, a ficha tem de render na unidade principal do produto.',
      );
  }

  // Explode `qtdProduzir` unidades da ficha nos ITENS-RAIZ (acumula em consumoPorItem)
  // e devolve o custo teórico total. Sub-fichas explodem recursivamente; `visitados`
  // barra ciclo (A usa B usa A). Um item que aparece por vários caminhos é agregado.
  private async explodir(
    tx: any,
    tenantId: string,
    fichaId: string,
    qtdProduzir: number,
    consumoPorItem: Map<string, number>,
    visitados: Set<string>,
    // Loja da produção e a origem (mig 257): o custo do insumo é o DA LOJA que produz.
    loja: { unidadeId: string | null; refId: string },
  ): Promise<number> {
    if (visitados.has(fichaId)) {
      throw new BadRequestException('Ciclo de fichas detectado na explosão.');
    }
    const [ficha] = await tx
      .select()
      .from(fichaTecnica)
      .where(and(eq(fichaTecnica.id, fichaId), eq(fichaTecnica.tenantId, tenantId), isNull(fichaTecnica.deletedAt)));
    // Ficha EXCLUÍDA não baixa estoque (mesma regra da venda, `vendas.acumularFicha`): como
    // sub-receita ela é pulada — não consome nem soma custo; como a ficha a produzir, não há
    // o que produzir.
    if (!ficha) {
      if (visitados.size > 0) return 0;
      throw new NotFoundException('Ficha não encontrada');
    }
    const rendimento = Number(ficha.rendimento) || 1;

    const ings = await tx
      .select()
      .from(fichaIngrediente)
      // Ingrediente removido (soft-delete da mig 242) não entra na produção nem no custo.
      .where(and(eq(fichaIngrediente.fichaId, fichaId), isNull(fichaIngrediente.deletedAt)));

    const proximos = new Set(visitados);
    proximos.add(fichaId);
    let custoTotal = 0;

    for (const ing of ings) {
      // Linha `somente_delivery` (mig 147) é embalagem de pedido EXTERNO: só a venda de
      // delivery a consome. A venda já pulava (`vendas.acumularFicha`); a produção não,
      // então produzir uma ficha com caixa de delivery baixava caixa do estoque e ainda
      // somava o custo dela no custo do item produzido. Vale para sub-fichas também,
      // porque a recursão passa por aqui.
      // A embalagem do BALCÃO (mig 317) é igual: só a venda de balcão a consome.
      if (ing.somenteDelivery || ing.somenteBalcao) continue;
      const baixa = qtdBaixaExplosao(
        Number(ing.quantidade),
        Number(ing.fatorCorrecao),
        qtdProduzir,
        rendimento,
      );
      if (baixa <= 0) continue;

      if (ing.subFichaId) {
        // Sub-receita: explode `baixa` unidades dela nos itens-raiz.
        custoTotal += await this.explodir(
          tx,
          tenantId,
          ing.subFichaId,
          baixa,
          consumoPorItem,
          proximos,
          loja,
        );
      } else if (ing.itemId) {
        const cm = await custoMedioDaSaida(
          tx, tenantId, ing.itemId, loja.unidadeId, 'producao', loja.refId,
        );
        const custoUnit = Number(cm ?? ing.custoUnitario) || 0;
        consumoPorItem.set(
          ing.itemId,
          (consumoPorItem.get(ing.itemId) ?? 0) + baixa,
        );
        custoTotal += baixa * custoUnit;
      } else {
        // Insumo avulso (sem estoque): entra só no custo teórico.
        custoTotal += baixa * (Number(ing.custoUnitario) || 0);
      }
    }
    return custoTotal;
  }

  // Explosão de ficha (§1.2): baixa insumos (saída ao custo médio) e, se houver
  // item de saída, dá entrada do produto ao custo teórico. Idempotente por refId.
  //
  // `txExterna`: quando o chamador já está numa transação (a ordem de produção trava
  // a linha e conclui no mesmo commit), a explosão roda NA MESMA transação. Abrir uma
  // transação própria aqui significaria commit independente — estoque baixado com a
  // ordem não encerrada se o passo seguinte falhasse.
  async produzir(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: ProduzirDto,
    txExterna?: any,
    // Loja da produção (mig 253). Vem do CÓDIGO, nunca do corpo do request: a ordem passa
    // a dela; a produção manual, a loja da sessão. Sem ela, o gatilho resolve pela ordem.
    unidadeId?: string | null,
  ) {
    const refId = dto.refId ?? randomUUID();
    const qtd = Number(dto.quantidade);

    try {
      const corpo = async (tx: any) => {
        // UMA DATA CIVIL PARA A PRODUÇÃO INTEIRA, A DA LOJA (EST-R1-101 da auditoria do Estoque): cada movimento gravava o seu
        // `hojeISO()` — o dia de São Paulo. A ordem concluída em Manaus às 23h30 de 06/12 (03h30 UTC de 07/12) entrava no razão
        // com as duas movimentações (a saída dos insumos e a entrada do produzido) em 07/12, o dia seguinte ao da loja. Agora o
        // dia sai do fuso gravado da loja da produção (`diaDaLojaDoEstoque`, a régua das outras entradas do Estoque), uma vez,
        // e vale para todas as linhas desta produção (e para o lote do produzido).
        const dia = await diaDaLojaDoEstoque(tx, tenantId, unidadeId ?? null);
        // Explosão recursiva (fichas aninhadas): agrega consumo nos itens-raiz.
        const consumoPorItem = new Map<string, number>();
        const custoTotal = await this.explodir(
          tx,
          tenantId,
          dto.fichaId,
          qtd,
          consumoPorItem,
          new Set(),
          { unidadeId: unidadeId ?? null, refId },
        );

        // Lança a saída (uma por item agregado).
        let baixados = 0;
        for (const [itemId, quantidade] of consumoPorItem) {
          const custoMedio = await custoMedioDaSaida(
            tx, tenantId, itemId, unidadeId, 'producao', refId,
          );
          const [mov] = await tx
            .insert(movimentoEstoque)
            .values({
              tenantId,
              unidadeId: unidadeId ?? undefined,
              itemId,
              tipo: 'saida',
              quantidade: String(quantidade),
              custoUnitario: custoMedio ?? undefined,
              motivo: 'producao',
              refTipo: 'producao',
              refId,
              data: dia,
            })
            .returning({ id: movimentoEstoque.id });
          // PVPS/FEFO (mig 248): o insumo que entra na receita sai do lote mais velho.
          await consumirLotes(tx, tenantId, itemId, quantidade, mov.id);
          baixados++;
        }

        // Entrada do produto acabado ao custo teórico (opcional).
        const custoUnitProduzido = qtd > 0 ? custoTotal / qtd : 0;
        if (dto.itemSaidaId) {
          // A entrada é na unidade em que a ficha RENDE (EST-F-01 da revisão de 25/11/2026): a ficha que rende 1 kg com o
          // produto de saída contado em grama dava entrada de 1 g a R$ 20/g. A mesma regra da ficha ligada ao produto
          // (`conferirFichaDoProduto`): só com as duas unidades iguais. E o produto feito por OUTRA ficha não recebe a entrada
          // desta (EST-R1-52).
          await this.exigirSaidaDaFicha(tx, tenantId, dto.fichaId, dto.itemSaidaId);
          const [entrada] = await tx.insert(movimentoEstoque).values({
            tenantId,
            unidadeId: unidadeId ?? undefined,
            itemId: dto.itemSaidaId,
            tipo: 'entrada',
            quantidade: String(qtd),
            custoUnitario: String(custoUnitProduzido),
            motivo: 'producao',
            refTipo: 'producao',
            refId,
            data: dia,
          }).returning({ id: movimentoEstoque.id });
          // Custo médio do produzido DA LOJA que produziu (mig 257).
          await ponderarCustoDaEntrada(
            tx, tenantId, entrada.id, dto.itemSaidaId, qtd, custoUnitProduzido,
          );
        }

        return {
          refId,
          fichaId: dto.fichaId,
          quantidade: qtd,
          insumosBaixados: baixados,
          custoTotal: Number(custoTotal.toFixed(2)),
          custoUnitProduzido: Number(custoUnitProduzido.toFixed(2)),
        };
      };
      const res = txExterna
        ? await corpo(txExterna)
        : await this.db.transaction(corpo);

      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'estoque',
        acao: 'produziu_ficha',
        // A loja da produção fica no registro: é por ela que o relatório separa (ERR-187).
        unidadeId: unidadeId ?? undefined,
        entidadeTipo: 'ficha_tecnica',
        entidadeId: dto.fichaId,
        detalhe: { refId, quantidade: qtd, custoTotal: res.custoTotal },
      });
      // Baixou os insumos e entrou o produzido → o cardápio recalcula a pausa por estoque (EST-R1-02). Dentro da transação
      // da ordem de produção o recálculo roda um pouco depois (`CardapioService.onEstoqueBaixado`), depois do commit dela.
      this.events?.emit('estoque.baixado', { tenantId });
      return res;
    } catch (e: any) {
      if (e?.code === '23505') {
        throw new BadRequestException(
          'Produção já registrada (refId duplicado) — operação idempotente.',
        );
      }
      throw e;
    }
  }
}
