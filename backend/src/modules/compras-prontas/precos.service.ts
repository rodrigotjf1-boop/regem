import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { lerCustosMedios } from '../../common/custo-loja';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lerPratos } from '../fichas/custo-do-prato';
import { carregarEstruturaDasFichas } from '../fichas/fichas-carga';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { lerAjuste, reguaDe } from './compras-ajustes.service';
import { agoraNaLoja, exigirLigada, exigirLojas, exigirValores, naAuditoria, naoAchei, recusa, UUID, type Loja } from './compras-prontas.comum';
import { parecidosNaConab, procurarNaConab } from './conab';
import { lerUso } from './consumo-do-insumo.leitura';
import { BuscarNoMercadoDto, DePropositoDto, LigarAoMercadoDto } from './dto/compras-prontas.dto';
import { lerIdsDosInsumos, lerInsumosDoPreco, type InsumoDoPreco } from './insumos-da-loja.leitura';
import type { Situacao } from './preco-do-insumo';
import { avisoDoPreco } from './preco-do-insumo.textos';
import {
  estadoDoMercado, lerCatalogo, lerGastoDoMes, lerMercado, lerNotas, lerUfs, chaveDoMercado, type EstadoDoMercado, type ProdutoDoMercado, type ProdutoPublicado,
} from './precos-do-insumo.leitura';
import {
  comoProposta, naGavetaDoPreco, naListaDosPrecos, naOrdem, olhar, pratosQueMudaram, precosComparados, SEM_MERCADO, semPrecoNovo, type ListaDosPrecos,
  type PratosNaGaveta, type PrecoNaGaveta, type PrecoOlhado, type ProdutoProposto, type Quadro,
} from './precos.telas';
import { arred, mediaDaSemana, usoPorDia } from './quanto-pedir';

/** De onde e de quando são os preços desta leitura. `loja` nula: todas as lojas da empresa. */
type Onde = { lojas: Loja[]; loja: Loja | null; hoje: string; estado: EstadoDoMercado };
/** O que a mudança fez nos pratos que levam este insumo. */
type NosPratos = (insumo: InsumoDoPreco, precos: { antes: number; agora: number }) => PratosNaGaveta | null;

/** O preço que mudou nestes dias, para o aviso: a frase da faixa e a mesma gaveta que a pessoa abre. */
export type PrecoParaAvisar = { situacao: SituacaoQueAvisa; dia: string; aviso: string; gaveta: PrecoNaGaveta };
type SituacaoQueAvisa = 'subiu' | 'aos_poucos' | 'barato';
const queAvisa = (s: Situacao): s is SituacaoQueAvisa => s === 'subiu' || s === 'aos_poucos' || s === 'barato';

/** Quantos a busca na Conab mostra de uma vez. */
const ACHADOS = 20;
/** "É de propósito" vale por este tempo; depois, a pergunta volta. */
const MESES_DE_PROPOSITO = 6;

const produtoLigado = ({ mercado: m }: InsumoDoPreco): ProdutoDoMercado | null =>
  (m.fonte === 'semanal' || m.fonte === 'ceasa') && m.chave ? { fonte: m.fonte, chave: m.chave } : null;

/**
 * ESTOQUE › PREÇOS: o que se pagou por cada insumo nas últimas notas, o preço público e o que a mudança fez em cada prato. Só quem vê
 * valores em R$. Nada aqui compra, manda nem troca fornecedor: as duas ações guardam o que a pessoa disse do insumo.
 */
@Injectable()
export class PrecosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDosPrecos> {
    const onde = await this.onde(u, unidade, agora);
    const { olhados, q } = await this.olhar(u.tenantId, onde, await lerInsumosDoPreco(this.db, u.tenantId, onde.loja));
    const semResposta = (p: PrecoOlhado) => p.insumo.mercado.fonte === null;
    const parecidos = onde.estado.uf && olhados.some(semResposta) ? parecidosNaConab(await lerCatalogo(this.db, onde.estado.uf, onde.hoje)) : () => [];
    return {
      precos: naOrdem(olhados).map((p) => naListaDosPrecos(p, q, semResposta(p) ? (parecidos(p.insumo.nomes)[0] ?? null) : null)),
      semPrecoNovo: semPrecoNovo(olhados, onde.estado),
      semMercado: onde.estado.motivo && olhados.some((p) => p.insumo.mercado.fonte !== 'nenhum') ? SEM_MERCADO[onde.estado.motivo] : null,
    };
  }

  async ver(u: AuthUser, unidade: string | null, itemId: string, agora = new Date()): Promise<PrecoNaGaveta> {
    const onde = await this.onde(u, unidade, agora);
    const insumo = await this.achar(u, onde, itemId);
    const { olhados: [p], q, semanas } = await this.olhar(u.tenantId, onde, [insumo]);
    if (!p) throw naoAchei('Ele ainda não tem nenhuma nota com preço.', 'SEM_NOTA');
    const comparados = precosComparados(p);
    const [uso, pratos, propostas] = await Promise.all([
      comparados ? this.usoPorDia(u.tenantId, onde, itemId, semanas) : null,
      comparados ? this.nosPratos(u.tenantId, onde).then((conta) => conta(insumo, comparados)) : null,
      insumo.mercado.fonte === null && onde.estado.uf ? lerCatalogo(this.db, onde.estado.uf, onde.hoje).then((c) => parecidosNaConab(c)(insumo.nomes)) : [],
    ]);
    return naGavetaDoPreco(p, q, { usoPorDia: uso, pratos, propostas, diaDe: this.diaNaLoja(onde) });
  }

  /**
   * Os que pedem um olhar nesta loja e têm nota destes últimos dias, o que mais pesa no gasto na frente. É para os avisos: não há pessoa pedindo,
   * e quem os entrega só os leva a quem vê valores.
   */
  async paraAvisar(tenantId: string, loja: Loja, o: { dias: number; ate: number }, agora = new Date()): Promise<PrecoParaAvisar[]> {
    exigirLigada();
    const onde = await this.nasLojas(tenantId, [loja], agora);
    const { olhados, q, semanas } = await this.olhar(tenantId, onde, await lerInsumosDoPreco(this.db, tenantId, loja));
    const desde = somarDias(onde.hoje, -o.dias);
    const novos = naOrdem(olhados)
      .flatMap((p) => {
        const [situacao, dia] = [p.situacoes[0], p.notas[p.notas.length - 1].dia];
        return queAvisa(situacao) && dia >= desde ? [{ p, situacao, dia }] : [];
      })
      .slice(0, o.ate);
    if (!novos.length) return [];
    const nosPratos = await this.nosPratos(tenantId, onde);
    const prontos: PrecoParaAvisar[] = [];
    for (const { p, situacao, dia } of novos) {
      const comparados = precosComparados(p);
      const usoPorDia = comparados ? await this.usoPorDia(tenantId, onde, p.insumo.id, semanas) : null;
      const pratos = comparados ? nosPratos(p.insumo, comparados) : null;
      const gaveta = naGavetaDoPreco(p, q, { usoPorDia, pratos, propostas: [], diaDe: this.diaNaLoja(onde) });
      prontos.push({ situacao, dia, aviso: avisoDoPreco(situacao, p) ?? gaveta.topo.titulo, gaveta });
    }
    return prontos;
  }

  // ── O produto da Conab: a pessoa procura, confirma ou diz que não tem ────────

  /** Sem busca, os mais parecidos com o nome do insumo. */
  async procurarNoMercado(u: AuthUser, unidade: string | null, itemId: string, consulta: unknown, agora = new Date()): Promise<{ produtos: ProdutoProposto[]; mais: boolean }> {
    const busca = this.lerCorpo(u, BuscarNoMercadoDto, consulta).busca?.trim() ?? '';
    const onde = await this.onde(u, unidade, agora);
    const insumo = await this.achar(u, onde, itemId);
    const catalogo = await this.catalogo(onde);
    const achados = busca ? procurarNaConab(catalogo, busca) : parecidosNaConab(catalogo)(insumo.nomes);
    return { produtos: achados.slice(0, ACHADOS).map(comoProposta), mais: achados.length > ACHADOS };
  }

  async ligarAoMercado(u: AuthUser, unidade: string | null, itemId: string, corpo: unknown, agora = new Date()): Promise<PrecoNaGaveta> {
    const d = this.lerCorpo(u, LigarAoMercadoDto, corpo);
    const escolheu = d.fonte !== null && d.fonte !== 'nenhum';
    if (!escolheu && d.chave !== undefined) throw recusa('chave: só com o produto escolhido.', 'CORPO_INVALIDO');
    const onde = await this.onde(u, unidade, agora);
    const insumo = await this.achar(u, onde, itemId);
    const produto = escolheu ? (await this.catalogo(onde)).find((x) => x.fonte === d.fonte && x.chave === d.chave) : null;
    if (produto === undefined) throw naoAchei('Este produto não está nas últimas publicações da Conab. Procure outro.', 'PRODUTO_NAO_PUBLICADO');

    const antes = insumo.mercado;
    if (antes.fonte !== d.fonte || antes.chave !== (produto?.chave ?? null)) {
      const quem = d.fonte === null ? null : { id: u.colaboradorId ?? null, nome: u.nome ?? null, em: agora.toISOString() };
      await this.db.execute(sql`
        insert into compra_insumo (item_id, tenant_id, mercado_fonte, mercado_chave, mercado_nome, mercado_em, mercado_por, mercado_por_nome, updated_at)
        values (${itemId}::uuid, ${u.tenantId}::uuid, ${d.fonte}, ${produto?.chave ?? null}, ${produto?.nome ?? null}, ${quem?.em ?? null}::timestamptz,
                ${quem?.id ?? null}::uuid, ${quem?.nome ?? null}, ${agora.toISOString()}::timestamptz)
        on conflict (item_id) do update
           set mercado_fonte = excluded.mercado_fonte, mercado_chave = excluded.mercado_chave, mercado_nome = excluded.mercado_nome,
               mercado_em = excluded.mercado_em, mercado_por = excluded.mercado_por, mercado_por_nome = excluded.mercado_por_nome, updated_at = excluded.updated_at`);
      const escolha = (fonte: string | null, nome: string | null) => (fonte === 'nenhum' ? 'sem preço público' : nome);
      await this.auditoria.registrar(
        naAuditoria(u, 'ligou_insumo_ao_preco_publico', { insumo: insumo.nome, de: escolha(antes.fonte, antes.nome), para: escolha(d.fonte, produto?.nome ?? null) }, 'item_estoque', itemId, onde.loja?.id ?? null),
      );
    }
    return this.ver(u, unidade, itemId, agora);
  }

  // ── "É de propósito": um fornecedor só ───────────────────────────────────────

  async dizerDeProposito(u: AuthUser, unidade: string | null, itemId: string, corpo: unknown, agora = new Date()): Promise<PrecoNaGaveta> {
    const { vale } = this.lerCorpo(u, DePropositoDto, corpo);
    const onde = await this.onde(u, unidade, agora);
    const insumo = await this.achar(u, onde, itemId);
    const ate = vale ? somarMeses(onde.hoje, MESES_DE_PROPOSITO) : null;
    if (vale !== !!(insumo.umSo && insumo.umSo.ate >= onde.hoje)) {
      const em = agora.toISOString();
      await this.db.execute(sql`
        insert into compra_insumo (item_id, tenant_id, um_so_ate, um_so_em, um_so_por, um_so_por_nome, updated_at)
        values (${itemId}::uuid, ${u.tenantId}::uuid, ${ate}::date, ${em}::timestamptz, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${em}::timestamptz)
        on conflict (item_id) do update
           set um_so_ate = excluded.um_so_ate, um_so_em = excluded.um_so_em, um_so_por = excluded.um_so_por, um_so_por_nome = excluded.um_so_por_nome,
               updated_at = excluded.updated_at`);
      await this.auditoria.registrar(
        naAuditoria(u, vale ? 'um_fornecedor_so_de_proposito' : 'voltou_a_avisar_um_fornecedor_so', { insumo: insumo.nome, ate }, 'item_estoque', itemId, onde.loja?.id ?? null),
      );
    }
    return this.ver(u, unidade, itemId, agora);
  }

  // ── As leituras ──────────────────────────────────────────────────────────────

  /** O corpo só é lido de quem pode: a recusa por falta de acesso vem antes da recusa pelo campo. */
  private lerCorpo<T extends object>(u: AuthUser, classe: new () => T, corpo: unknown): T {
    exigirLigada();
    exigirValores(u);
    return lerPelaPorta(classe, corpo);
  }

  private async onde(u: AuthUser, unidade: string | null, agora: Date): Promise<Onde> {
    exigirLigada();
    exigirValores(u);
    return this.nasLojas(u.tenantId, await exigirLojas(this.db, u, unidade), agora);
  }
  private async nasLojas(tenantId: string, lojas: Loja[], agora: Date): Promise<Onde> {
    const loja = lojas.length === 1 ? lojas[0] : null;
    return { lojas, loja, hoje: agoraNaLoja(loja?.fuso ?? null, agora).dia, estado: estadoDoMercado(await lerUfs(this.db, tenantId, lojas)) };
  }
  private diaNaLoja(onde: Onde): (em: string) => string {
    return (em) => agoraNaLoja(onde.loja?.fuso ?? null, new Date(em)).dia;
  }

  private async achar(u: AuthUser, onde: Onde, itemId: string): Promise<InsumoDoPreco> {
    const [insumo] = UUID.test(itemId) ? await lerInsumosDoPreco(this.db, u.tenantId, onde.loja, [itemId]) : [];
    if (!insumo) throw naoAchei('Insumo não encontrado.', 'INSUMO_NAO_ENCONTRADO');
    return insumo;
  }

  private async catalogo(onde: Onde): Promise<ProdutoPublicado[]> {
    const { estado, hoje } = onde;
    if (estado.motivo) throw recusa(SEM_MERCADO[estado.motivo], 'SEM_ESTADO');
    return lerCatalogo(this.db, estado.uf, hoje);
  }

  /** Só os que têm nota com preço. O gasto é o de todos os insumos, também na gaveta de um só: o peso é o mesmo nos dois lugares. */
  private async olhar(tenantId: string, onde: Onde, insumos: readonly InsumoDoPreco[]): Promise<{ olhados: PrecoOlhado[]; q: Quadro; semanas: number }> {
    const [notas, gastos, mercado, ajuste] = await Promise.all([
      lerNotas(this.db, tenantId, onde.loja, insumos.map((i) => i.id), onde.hoje),
      lerIdsDosInsumos(this.db, tenantId).then((ids) => lerGastoDoMes(this.db, tenantId, onde.loja, ids, onde.hoje)),
      lerMercado(this.db, onde.estado.uf, insumos.flatMap((i) => produtoLigado(i) ?? [])),
      lerAjuste(this.db, tenantId),
    ]);
    const q: Quadro = { hoje: onde.hoje, estado: onde.estado, regua: reguaDe(ajuste), gastoTotal: arred([...gastos.values()].reduce((s, g) => s + g, 0)) };
    const olhados = insumos.flatMap((insumo) => {
      const dele = notas.get(insumo.id);
      const produto = produtoLigado(insumo);
      if (!dele?.length) return [];
      return [olhar({ insumo, notas: dele, gasto: gastos.get(insumo.id) ?? 0, serie: (produto && mercado.get(chaveDoMercado(produto))) || null }, q)];
    });
    return { olhados, q, semanas: ajuste.janelaSemanas };
  }

  /** A média de todos os dias, com os de jogo dentro: aqui ela diz o que se gasta num mês, e não o que falta até a entrega. */
  private async usoPorDia(tenantId: string, onde: Onde, item: string, semanas: number): Promise<number | null> {
    const lido = (await lerUso(this.db, tenantId, onde.loja, { hoje: onde.hoje, semanas, eventos: [], item })).get(item);
    const uso = lido ? usoPorDia(lido, { hoje: onde.hoje, semanas, comEvento: new Set() }) : null;
    return uso ? mediaDaSemana(uso) : null;
  }

  /** Lê as fichas, os custos e os pratos uma vez; a conta de cada insumo sai dali, sem voltar ao banco. */
  private async nosPratos(tenantId: string, onde: Onde): Promise<NosPratos> {
    const [estrutura, custos, pratos] = await Promise.all([
      carregarEstruturaDasFichas(this.db, tenantId),
      lerCustosMedios(this.db, tenantId),
      lerPratos(this.db, tenantId, onde.loja && !onde.loja.sozinha ? onde.loja.id : null),
    ]);
    const lojas = new Map(onde.lojas.map((l) => [l.id, l.nome]));
    return (insumo, { antes, agora }) =>
      pratosQueMudaram({ estrutura, pratos, insumo, antes, agora, custoDe: (id) => custos(id, onde.loja?.id ?? null), lojas });
  }
}
