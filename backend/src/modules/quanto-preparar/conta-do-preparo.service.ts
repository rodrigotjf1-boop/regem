import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { agoraNaLoja } from '../compras-prontas/compras-prontas.comum';
import { carregarFichas, custoPorUnidadeDaFicha } from '../fichas/fichas-carga';
import { lerPratos } from '../fichas/custo-do-prato';
import { lerDoLixo } from '../lixo/lixo.leitura';
import { doLixoNaLista } from '../lixo/na-lista-do-preparo';
import { lerCadastro, lerCombos } from '../lucro-do-prato/custos-dos-pratos';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { diasDoRitmo, marcaDaConta, montarConta, type ContaDaLoja, type LeituraDaLoja } from './conta-do-preparo';
import { SEMANAS } from './dias-parecidos';
import { oQueTirarDoFreezer, type AjusteDoPreparo, type AoVivo, type InsumoCongelado, type TirarDoFreezer } from './lista-do-preparo';
import { gravarPrevisoes, guardarConta, lerAjuste, lerContaGuardada, lerDitos, lerGravadas } from './preparo.banco';
import { hojeNaLoja, linhas, listaPg, type Executor, type Loja } from './preparo.comum';
import {
  chuvaQueConta, DIAS_DO_ITEM, DIAS_DOS_PEDIDOS, lerChuva, lerDatas, lerDiasContados, lerFechados, lerItens, lerOrdensDoDia, lerPedidosPorDia, lerRitmo, lerSaidas, lerSaldos, lerTempos, lerVendaDosPratos,
  semOQueERotina, type DiaContado, type OrdemLida,
} from './preparo.leitura';
import { porPratoVendido, quantoVaiDoItem, quemUsa, saidasPelaVenda, usadosComoReceita, type ItemPreparado, type QuemUsa } from './receita-do-preparo';

/** Até onde se olha para a frente: a data que diz a partir de quando a conta vale pula os feriados que vêm. */
const DIAS_A_FRENTE = 35;
const PRATOS_NA_GAVETA = 30;

export type LojaDeAgora = { loja: Loja; conta: ContaDaLoja; vivo: AoVivo; freezer: TirarDoFreezer[] };

/**
 * A CONTA DE UMA LOJA: lê, monta (`conta-do-preparo.ts`) e guarda. O que ela diz não muda durante o dia, e por isso se guarda; o saldo, as
 * ordens e o que a pessoa disse se leem a cada vez. A lista, a gaveta, quem abre a ordem e a rotina passam por aqui.
 */
@Injectable()
export class ContaDoPreparoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A de hoje: a guardada, se ainda vale; senão, refaz. */
  async daLoja(tenantId: string, loja: Loja, agora: Date): Promise<ContaDaLoja> {
    const { dia: hoje } = hojeNaLoja(loja, agora);
    const [ajuste, contados] = await Promise.all([lerAjuste(this.db, tenantId), lerDiasContados(this.db, tenantId, loja.id, somarDias(hoje, -DIAS_DO_ITEM))]);
    const marca = marcaDaConta(ajuste.versao, contados);
    const guardada = await lerContaGuardada(this.db, tenantId, loja.id, hoje, marca, agora);
    if (guardada) return guardada;
    const conta = montarConta(await this.ler(tenantId, loja, hoje, ajuste, contados));
    await guardarConta(this.db, tenantId, loja.id, marca, conta, agora);
    return conta;
  }

  /** A conta e o que muda a toda hora. Quem abre a lista também grava a previsão do dia, se ninguém gravou ainda. */
  async deAgora(tenantId: string, loja: Loja, agora: Date): Promise<LojaDeAgora> {
    const conta = await this.daLoja(tenantId, loja, agora);
    const vivo = await this.aoVivo(tenantId, loja, conta, agora);
    await gravarPrevisoes(this.db, tenantId, loja.id, conta, vivo.ajuste, vivo.dito);
    return { loja, conta, vivo, freezer: await this.freezer(tenantId, conta, vivo) };
  }

  /** Só a previsão do dia, para quem não vai mostrar a lista. Diz quantas gravou agora: a que já estava gravada fica como foi feita. */
  async preverODia(tenantId: string, loja: Loja, agora: Date): Promise<number> {
    const [conta, ajuste, dito] = [await this.daLoja(tenantId, loja, agora), await lerAjuste(this.db, tenantId), await lerDitos(this.db, tenantId, loja.id)];
    return gravarPrevisoes(this.db, tenantId, loja.id, conta, ajuste, dito);
  }

  async aoVivo(tenantId: string, loja: Loja, conta: Pick<ContaDaLoja, 'hoje' | 'itens'>, agora = new Date()): Promise<AoVivo> {
    const { hoje, itens } = conta;
    const doEstoque = itens.filter((i) => !i.pelaReceita).map((i) => i.id);
    const pelaReceita = itens.filter((i) => i.pelaReceita).map(preparado);
    const [ajuste, dito, saldos, ordens, lixo] = await Promise.all([
      lerAjuste(this.db, tenantId), lerDitos(this.db, tenantId, loja.id), lerSaldos(this.db, tenantId, loja, doEstoque, hoje),
      lerOrdensDoDia(this.db, tenantId, loja, [...new Set(itens.map((i) => i.fichaId))], hoje),
      lerDoLixo(this.db, tenantId, loja.id, somarDias(hoje, -1), hoje, agoraNaLoja(loja.fuso, agora).dia),
    ]);
    const saiuHoje = new Map<string, number>();
    for (const [item, dias] of await lerSaidas(this.db, tenantId, loja, doEstoque, hoje, hoje)) saiuHoje.set(item, dias.get(hoje) ?? 0);
    if (pelaReceita.length) for (const [item, dias] of (await this.pelaReceita(tenantId, loja, pelaReceita, hoje, hoje)).saidas) saiuHoje.set(item, dias.get(hoje) ?? 0);
    const porFicha = new Map<string, OrdemLida[]>();
    for (const o of ordens) porFicha.set(o.fichaId, [...(porFicha.get(o.fichaId) ?? []), o]);
    return { hoje, ajuste, dito, saldos, saiuHoje, ordens: porFicha, lixo: doLixoNaLista(lixo, itens, hoje) };
  }

  /** A venda de cada prato vezes a receita de hoje. As fichas e o cadastro voltam junto, para quem ainda precisa deles. */
  private async pelaReceita(tenantId: string, loja: Loja, itens: readonly ItemPreparado[], de: string, ate: string, lido?: Lido): Promise<{ saidas: Map<string, Map<string, number>> }> {
    const { fichas, cadastro } = lido ?? (await this.lerFichas(tenantId, loja));
    const [combos, vendas] = await Promise.all([lerCombos(this.db, tenantId), lerVendaDosPratos(this.db, tenantId, loja, de, ate)]);
    return { saidas: new Map(itens.map((i) => [i.itemId, saidasPelaVenda(vendas, porPratoVendido(fichas, i, cadastro, combos))])) };
  }
  private async lerFichas(tenantId: string, loja: Loja) {
    const [fichas, cadastro] = await Promise.all([carregarFichas(this.db, tenantId, loja.id), lerCadastro(this.db, tenantId)]);
    return { fichas, cadastro };
  }

  /** Uma leitura de cada coisa por loja; o resto é conta em memória (V166). */
  private async ler(tenantId: string, loja: Loja, hoje: string, ajuste: AjusteDoPreparo, contados: DiaContado[]): Promise<LeituraDaLoja> {
    const [ontem, desde, primeiro, frente] = [somarDias(hoje, -1), somarDias(hoje, -DIAS_DO_ITEM), somarDias(hoje, -DIAS_DOS_PEDIDOS), somarDias(hoje, DIAS_A_FRENTE)];
    const [itens, lido] = await Promise.all([lerItens(this.db, tenantId, loja), this.lerFichas(tenantId, loja)]);
    const preparados = itens.map(preparado);
    const pelaReceita = usadosComoReceita(lido.fichas, preparados, lido.cadastro);
    const [saidas, pedidos] = await Promise.all([
      lerSaidas(this.db, tenantId, loja, itens.filter((i) => !pelaReceita.has(i.id)).map((i) => i.id), desde, ontem),
      lerPedidosPorDia(this.db, tenantId, loja, somarDias(primeiro, -7 * SEMANAS), ontem),
    ]);
    if (pelaReceita.size) {
      const vendidos = await this.pelaReceita(tenantId, loja, preparados.filter((i) => pelaReceita.has(i.itemId)), desde, ontem, lido);
      for (const [item, dias] of vendidos.saidas) saidas.set(item, dias);
    }
    const [{ fechados, primeiroDia }, achadas, chuva, ritmo] = await Promise.all([
      lerFechados(this.db, tenantId, loja, pedidos, hoje, frente), lerDatas(this.db, tenantId, loja, primeiro, frente), lerChuva(this.db, tenantId, loja, primeiro, somarDias(hoje, 1)),
      lerRitmo(this.db, tenantId, loja, diasDoRitmo(contados, hoje)),
    ]);
    const [tempos, gravadas, pratos] = await Promise.all([
      lerTempos(this.db, tenantId, loja, itens, hoje), lerGravadas(this.db, tenantId, loja.id, hoje), lerPratos(this.db, tenantId, loja.id),
    ]);
    const custo = new Map<string, number>();
    const usam = new Map<string, QuemUsa[]>();
    for (const i of itens) {
      const centavos = i.passo === null ? 0 : custoPorUnidadeDaFicha(i.fichaId, lido.fichas.mapa) * 100;
      if (centavos > 0) custo.set(i.id, centavos);
      usam.set(i.id, quemUsa(lido.fichas, preparado(i), pratos).slice(0, PRATOS_NA_GAVETA));
    }
    return {
      hoje, itens, custo, pelaReceita, saidas, pedidos, primeiroDia, fechados, datas: semOQueERotina(achadas, hoje), chuva: chuvaQueConta(chuva, hoje), comChuvaEDatas: ajuste.chuvaEDatas,
      contados, ritmo, tempos, gravadas, quemUsa: usam,
    };
  }

  // ─── O freezer ─────────────────────────────────────────────────────────────

  /** Só lê as fichas quando a loja marcou algum insumo congelado. */
  private async freezer(tenantId: string, conta: ContaDaLoja, vivo: AoVivo): Promise<TirarDoFreezer[]> {
    const marcados = [...vivo.dito].flatMap(([id, d]) => (d.pacote === null ? [] : [{ id, pacote: d.pacote }]));
    if (!marcados.length || !vivo.ajuste.freezer) return [];
    const [insumos, fichas] = [await lerNomes(this.db, tenantId, marcados.map((m) => m.id)), await carregarFichas(this.db, tenantId, null)];
    const congelados: InsumoCongelado[] = marcados.flatMap(({ id, pacote }) => {
      const i = insumos.get(id);
      // O que vai em 1 unidade do item é o que vai em 1 unidade do que a ficha dele rende.
      const quanto = quantoVaiDoItem(fichas, { itemId: id, fichaId: '' });
      return i ? [{ id, ...i, pacote, porUnidade: new Map(conta.itens.filter((x) => x.passo !== null).map((x) => [x.id, quanto({ fichaId: x.fichaId, itemId: null, fator: 1 })])) }] : [];
    });
    return oQueTirarDoFreezer(conta, vivo, congelados).sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.item < b.item ? -1 : 1));
  }

  /** Os insumos que entram na receita do que a loja prepara: é entre eles que se marca o que fica congelado. */
  async podemSerCongelados(tenantId: string, loja: Loja): Promise<{ id: string; nome: string; unidade: string }[]> {
    const fichas = (await lerItens(this.db, tenantId, loja)).map((i) => i.fichaId);
    if (!fichas.length) return [];
    return linhas(
      await this.db.execute(sql`
        select distinct on (lower(coalesce(nullif(btrim(i.nome_comercial), ''), i.nome)) collate "C", i.id)
               i.id::text as id, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida as unidade
          from ficha_ingrediente f
          join item_estoque i on i.id = f.item_id and i.tenant_id = f.tenant_id and i.deleted_at is null and (i.unidade_id is null or i.unidade_id = ${loja.id}::uuid)
         where f.tenant_id = ${tenantId}::uuid and f.ficha_id = any(${listaPg(fichas)}::uuid[])
         order by lower(coalesce(nullif(btrim(i.nome_comercial), ''), i.nome)) collate "C", i.id`),
    );
  }
}
type Lido = { fichas: Awaited<ReturnType<typeof carregarFichas>>; cadastro: Awaited<ReturnType<typeof lerCadastro>> };
const preparado = (i: { id: string; fichaId: string }): ItemPreparado => ({ itemId: i.id, fichaId: i.fichaId });

export async function lerNomes(ex: Executor, tenantId: string, itens: readonly string[]): Promise<Map<string, { nome: string; unidade: string }>> {
  if (!itens.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select id::text as id, coalesce(nullif(btrim(nome_comercial), ''), nome) as nome, unidade_medida as unidade from item_estoque
       where tenant_id = ${tenantId}::uuid and deleted_at is null and id = any(${listaPg(itens)}::uuid[])`),
  );
  return new Map(lidos.map((l) => [l.id, { nome: String(l.nome), unidade: String(l.unidade) }]));
}
