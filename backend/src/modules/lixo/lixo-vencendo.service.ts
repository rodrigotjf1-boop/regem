import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { custosMediosNaLoja } from '../../common/custo-loja';
import { fusoValido } from '../../common/dia-util';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { agoraNaLoja, veValores } from '../compras-prontas/compras-prontas.comum';
import { sqlDasSaidas } from '../compras-prontas/consumo-do-insumo.leitura';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lerPratos } from '../fichas/custo-do-prato';
import { carregarFichas } from '../fichas/fichas-carga';
import { VIRADA_DO_DIA } from '../mister/mister-analises';
import { somarDias } from '../perfil-cliente/calendario-regra';
import type { ContaDoItem } from '../quanto-preparar/conta-do-preparo';
import { ContaDoPreparoService } from '../quanto-preparar/conta-do-preparo.service';
import type { AoVivo } from '../quanto-preparar/lista-do-preparo';
import { exigirGestao, exigirLigado, exigirLojas, hojeNaLoja, linhas, naoAchei, semOsDados, type Loja } from '../quanto-preparar/preparo.comum';
import { diasEntre, lerFechados, lerItens, lerPedidosPorDia } from '../quanto-preparar/preparo.leitura';
import { pratosQueLevam } from '../quanto-preparar/receita-do-preparo';
import { lerAjusteDoLixo } from '../sobra-do-dia/lixo-ajuste';
import { lerItemDaLoja, lerLotes, type LoteLido } from '../sobra-do-dia/sobra.leitura';
import { DoItemDto } from './dto/lixo.dto';
import { lerPrimeiros } from './lixo.leitura';
import { compara } from './o-que-se-repete';
import { oQueVence, ritmoDoItem, SEMANAS_DO_RITMO, type LoteQueVence } from './o-que-vence';

export type LoteVencendo = LoteQueVence & {
  loja: string;
  nome: string;
  unidade: string;
  codigo: string | null;
  /** O que deve sobrar, em centavos; nulo sem o custo, sem o ritmo ou para quem não vê os valores. */
  centavos: number | null;
  /** A loja faz o item: dá para parar de preparar até o lote acabar. */
  preparado: boolean;
  primeiro: boolean;
  naoPreparar: boolean;
};
export type VencendoNaLoja = { hoje: string; lotes: LoteVencendo[]; /** Os que já passaram da data: só para dizer que não se usam. */ vencidos: LoteLido[] };
const PRATOS = 30;
/** Os pratos à venda que levam um item, com quanto vai em cada um. */
export type PratosDoItem = Awaited<ReturnType<LixoVencendoService['pratos']>>;

/**
 * O QUE VENCE ANTES DE SER USADO: os lotes que vencem logo, quanto a loja deve usar até lá e quanto deve sobrar. O dia da validade é o do
 * calendário. O uso previsto é o da lista do preparo, no item que a loja faz; no insumo, o ritmo das últimas semanas.
 */
@Injectable()
export class LixoVencendoService {
  private readonly log = new Logger('Lixo');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contas: ContaDoPreparoService,
  ) {}

  /** A loja que falhar não esconde as outras: ela vem em `falharam`, e a tela diz. */
  async tela(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const [lojas, { diasAntes, doar }] = [await exigirLojas(this.db, u, unidade), await lerAjusteDoLixo(this.db, u.tenantId)];
    const valores = veValores(u);
    const lotes: LoteVencendo[] = [];
    const falharam: { id: string; nome: string }[] = [];
    for (const loja of lojas)
      try {
        lotes.push(...(await this.daLoja(u.tenantId, loja, diasAntes, agora)).lotes);
      } catch (e) {
        this.log.error(`o que vence na loja ${loja.id} não foi lido: ${semOsDados(e)}`);
        falharam.push({ id: loja.id, nome: loja.nome });
      }
    return {
      dias: diasAntes, doar, valores, lojas: lojas.map(({ id, nome }) => ({ id, nome })), falharam,
      lotes: lotes.map((l) => ({ ...l, centavos: valores ? l.centavos : null })).sort((a, b) => compara(a.validade, b.validade) || compara(a.nome, b.nome) || compara(a.id, b.id)),
    };
  }

  async daLoja(tenantId: string, loja: Loja, dias: number, agora: Date): Promise<VencendoNaLoja> {
    const { dia: hoje } = agoraNaLoja(loja.fuso, agora);
    const ate = somarDias(hoje, dias);
    const lidos = (await lerLotes(this.db, tenantId, loja, { ate })).filter((l) => l.validade !== null);
    const vencidos = lidos.filter((l) => l.validade! < hoje);
    const itens = [...new Set(lidos.filter((l) => l.validade! >= hoje).map((l) => l.item))];
    if (!itens.length) return { hoje, lotes: [], vencidos };

    const preparados = new Set((await lerItens(this.db, tenantId, loja)).map((i) => i.id));
    const conta = itens.some((i) => preparados.has(i)) ? await this.contas.daLoja(tenantId, loja, agora) : null;
    const vivo = conta && (await this.contas.aoVivo(tenantId, loja, { hoje: conta.hoje, itens: conta.itens.filter((i) => itens.includes(i.id)) }, agora));
    const daConta = new Map((conta?.itens ?? []).map((i) => [i.id, i]));
    const { saiu, fechados, trabalho } = await this.ritmo(tenantId, loja, itens, agora, ate);
    const [custos, primeiros] = [await custosMediosNaLoja(this.db, tenantId, itens, loja.id), new Map((await lerPrimeiros(this.db, tenantId, [loja.id], hoje)).map((p) => [p.lote, p]))];

    const lotes = itens.flatMap((item): LoteVencendo[] => {
      const c = daConta.get(item);
      // O preparado que entra no prato pela receita não tem saldo que se possa ler: o lote dele nunca diminui, e a conta mentiria.
      if (c?.pelaReceita) return [];
      const doItem = lidos.filter((l) => l.item === item && l.validade! >= hoje);
      const [{ nome, unidade }] = doItem;
      const uso = usoPrevisto(ritmoDoItem(saiu.get(item) ?? new Map(), fechados, trabalho), c && vivo ? { conta: c, vivo } : null, { trabalho, fechados, jaSaiu: saiu.get(item)?.get(trabalho) ?? 0 });
      // O custo zero é cadastro em branco: "não sei", e nunca R$ 0,00.
      const custo = custos.get(item) || null;
      return oQueVence(doItem.map((l) => ({ id: l.id, item, validade: l.validade!, resta: l.resta })), uso, unidade, hoje, dias).map((l) => ({
        ...l, loja: loja.id, nome, unidade, codigo: doItem.find((x) => x.id === l.id)!.codigo, centavos: l.sobra === null || custo === null ? null : Math.round(l.sobra * custo * 100),
        preparado: preparados.has(item), primeiro: primeiros.has(l.id), naoPreparar: primeiros.get(l.id)?.naoPreparar ?? false,
      }));
    });
    return { hoje, lotes, vencidos };
  }

  /** Tudo o que resta nos lotes da loja, com o que vence primeiro na frente, e o que a cozinha já recebeu o recado de usar primeiro. */
  async lotesDaLoja(tenantId: string, loja: Loja, agora: Date): Promise<{ hoje: string; lotes: (LoteLido & { preparado: boolean; primeiro: boolean; naoPreparar: boolean })[] }> {
    const { dia: hoje } = agoraNaLoja(loja.fuso, agora);
    const [lotes, itens] = [await lerLotes(this.db, tenantId, loja), await lerItens(this.db, tenantId, loja)];
    const [preparados, primeiros] = [new Set(itens.map((i) => i.id)), new Map((await lerPrimeiros(this.db, tenantId, [loja.id], hoje)).map((p) => [p.lote, p]))];
    return { hoje, lotes: lotes.map((l) => ({ ...l, preparado: preparados.has(l.item), primeiro: primeiros.has(l.id), naoPreparar: primeiros.get(l.id)?.naoPreparar ?? false })) };
  }

  /** O que saiu de cada item nas últimas 8 semanas, pela venda e pelo que virou outra receita, e os dias em que a loja não abre. */
  private async ritmo(tenantId: string, loja: Loja, itens: readonly string[], agora: Date, ate: string) {
    const trabalho = hojeNaLoja(loja, agora).dia;
    const de = somarDias(trabalho, -7 * SEMANAS_DO_RITMO);
    const saiu = new Map<string, Map<string, number>>();
    for (const l of linhas(await this.db.execute(sqlDasSaidas(tenantId, loja, diasEntre(de, trabalho), undefined, { itens, fuso: fusoValido(loja.fuso), virada: VIRADA_DO_DIA })))) {
      const q = Number(l.venda) + Number(l.producao);
      if (q > 0 && l.dia >= de && l.dia <= trabalho) saiu.set(l.item, (saiu.get(l.item) ?? new Map()).set(l.dia, Number(q.toPrecision(12))));
    }
    const pedidos = await lerPedidosPorDia(this.db, tenantId, loja, de, somarDias(trabalho, -1));
    return { saiu, trabalho, fechados: (await lerFechados(this.db, tenantId, loja, pedidos, trabalho, ate)).fechados };
  }

  /** "Prato do dia": os pratos à venda que levam o item, do que leva mais ao que leva menos. Nada muda sozinho: a pessoa decide em Cadastros. */
  async pratos(u: AuthUser, unidade: string | null, consulta: unknown) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(DoItemDto, consulta);
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === p.loja);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const item = await lerItemDaLoja(this.db, u.tenantId, loja.id, p.item);
    if (!item) throw naoAchei('Este produto não está no estoque desta loja.', 'ITEM_NAO_ENCONTRADO');
    const [fichas, pratos, preparados] = [await carregarFichas(this.db, u.tenantId, loja.id), await lerPratos(this.db, u.tenantId, loja.id), await lerItens(this.db, u.tenantId, loja)];
    const levam = pratosQueLevam(fichas, { itemId: item.id, fichaId: preparados.find((i) => i.id === item.id)?.fichaId ?? '' }, pratos).slice(0, PRATOS);
    return { nome: item.nome, unidade: item.unidade, pratos: levam.map(({ prato, quanto }) => ({ produto: prato.produtoId, variacao: prato.variacaoId, nome: prato.nome, quanto })) };
  }
}

/**
 * Quanto deve sair em cada dia do calendário, de hoje em diante. Hoje, só o que ainda falta sair. Na lista do preparo, `previsao` é a de hoje e
 * `amanha` a do dia seguinte; depois dela, e no insumo, o ritmo do item. Nulo: não se sabe.
 */
export function usoPrevisto(
  ritmo: ((dia: string) => number) | null,
  preparo: { conta: Pick<ContaDoItem, 'id' | 'previsao' | 'amanha'>; vivo: Pick<AoVivo, 'hoje' | 'saiuHoje'> } | null,
  d: { /** O dia de trabalho: até as 6h da manhã, ainda é o de ontem. */ trabalho: string; fechados: ReadonlySet<string>; jaSaiu: number },
): ((dia: string) => number) | null {
  const previsto = new Map<string, number>();
  const { previsao, amanha } = preparo?.conta ?? {};
  if (previsao) previsto.set(d.trabalho, previsao.valor);
  if (amanha) previsto.set(somarDias(d.trabalho, 1), amanha.valor);
  if (!ritmo && !previsto.size) return null;
  const ultimo = [...previsto.values()].pop() ?? 0;
  const jaSaiu = preparo ? (preparo.vivo.saiuHoje.get(preparo.conta.id) ?? d.jaSaiu) : d.jaSaiu;
  return (dia) => {
    if (d.fechados.has(dia)) return 0;
    const q = previsto.get(dia) ?? ritmo?.(dia) ?? ultimo;
    return dia === d.trabalho ? Math.max(0, q - jaSaiu) : q;
  };
}
