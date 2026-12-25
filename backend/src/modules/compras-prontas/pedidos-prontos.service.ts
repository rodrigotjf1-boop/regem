import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import type { CreateCompraListaDto } from '../compras/dto/create-compra-lista.dto';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lerAjuste } from './compras-ajustes.service';
import {
  agoraNaLoja, conflito, exigirLigada, lojaEmUso, lojasVisiveis, naAuditoria, naoAchei, naVezDaLoja, recusa, UUID, veValores, type Executor, type Loja,
} from './compras-prontas.comum';
import { ContaDaLojaService, lerQuandoFoiFeita } from './conta-da-loja.service';
import { AbrirDto, QuantidadesDto, VoltarDto } from './dto/compras-prontas.dto';
import { lerEstoqueEPedidos } from './insumos-da-loja.leitura';
import { lerOQueFalta, type OQueFalta } from './o-que-falta.leitura';
import { chegouOuPediram, mudarQuantidades, nomeDoPedido, quantidadeDe, totalDasLinhas } from './pedidos-prontos';
import { naGaveta, naLista, porQueFechou, quandoNaLoja, soInteiraPorExtenso, type PedidoNaGaveta, type PedidoNaLista } from './pedidos-prontos.telas';
import { fecharRascunhos, gravarMudanca, lerRascunhos, type LinhaLida, type Quem, type RascunhoLido } from './rascunhos.banco';

/** A lista de Estoque › Pedidos › "Prontos para mandar". */
export type ListaDosProntos = {
  /** Falso: o presidente desligou, ou a pessoa não vê loja nenhuma. A tela segue como sempre foi. */
  ligado: boolean;
  /** `em`: "hoje, às 07:00", ou nulo antes da primeira. `falhou`: a conta de agora não saiu, e o que aparece é a de antes. */
  conta: { em: string | null; proxima: string | null; falhou: boolean } | null;
  pedidos: PedidoNaLista[];
  falta: OQueFalta | null;
};

/**
 * O PEDIDO PRONTO NA MÃO DA PESSOA: ver, mudar, dispensar e abrir. Nada sai do Regem por aqui: "abrir" cria o pedido de sempre em
 * Estoque › Pedidos, e quem manda é a pessoa, no WhatsApp dela.
 */
@Injectable()
export class PedidosProntosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly conta: ContaDaLojaService,
    private readonly compras: ComprasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa. */
  disponivel(): { ligado: boolean } {
    return { ligado: comprasProntasLigada() };
  }

  /** Com uma loja à vista, a conta velha se refaz antes. Em todas as lojas, quem refaz é a rotina: a lista não espera por todas. */
  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDosProntos> {
    exigirLigada();
    const lojas = await lojasVisiveis(this.db, u, unidade);
    if (!lojas.length || !(await lerAjuste(this.db, u.tenantId)).deixarPronto) return { ligado: false, conta: null, pedidos: [], falta: null };
    const uma = lojas.length === 1 ? lojas[0] : null;
    const falhou = uma ? !(await this.conta.refazerSeVelha(u.tenantId, uma, agora)) : false;

    const [rascunhos, feitas, falta] = await Promise.all([
      lerRascunhos(this.db, u.tenantId, lojas),
      lerQuandoFoiFeita(this.db, u.tenantId),
      lerOQueFalta(this.db, u.tenantId, uma),
    ]);
    const daLoja = new Map(lojas.map((l) => [l.id, l]));
    // Em todas as lojas, vale a conta mais antiga e a próxima mais perto: a tela não promete mais do que há.
    const vezes = lojas.flatMap((l) => (feitas.has(l.id) ? [{ loja: l, ...feitas.get(l.id)! }] : []));
    const antiga = vezes.filter((v) => v.em).sort((a, b) => (a.em! < b.em! ? -1 : 1))[0];
    const perto = [...vezes].sort((a, b) => (a.proxima < b.proxima ? -1 : 1))[0];
    return {
      ligado: true,
      conta: {
        em: antiga ? quandoNaLoja(antiga.em!, antiga.loja, agora) : null,
        proxima: perto && perto.proxima > agora.toISOString() ? quandoNaLoja(perto.proxima, perto.loja, agora) : null,
        falhou,
      },
      pedidos: rascunhos.map((r) => naLista(r, daLoja.get(r.loja.id) as Loja, agora, veValores(u))),
      falta,
    };
  }

  /** "Refazer a conta agora": o saldo, o mínimo ou o dia de entrega acabou de mudar. */
  async refazer(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDosProntos> {
    exigirLigada();
    const loja = await lojaEmUso(this.db, u, unidade);
    if (!(await lerAjuste(this.db, u.tenantId)).deixarPronto) throw desligado();
    const feita = await this.conta.tentar(u.tenantId, loja, agora);
    const lista = await this.listar(u, loja.id, agora);
    return feita || !lista.conta ? lista : { ...lista, conta: { ...lista.conta, falhou: true } };
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<PedidoNaGaveta> {
    exigirLigada();
    const { r, loja } = await this.achar(u, unidade, id);
    return naGaveta(r, loja, agora, veValores(u));
  }

  /** As quantidades que a pessoa escreveu ficam, e a conta não passa mais por cima. Tudo em zero: ela não pede desta vez. */
  async mudarQuantidades(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<PedidoNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(QuantidadesDto, corpo);
    const { loja } = await this.achar(u, unidade, id);
    const { antes, depois, mudancas } = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const r = await this.reler(tx, u, loja, id);
      const m = mudarQuantidades(r.linhas, d.itens, { em: agora.toISOString(), nome: u.nome ?? null });
      // A resposta que se perdeu e veio de novo: já está gravado assim.
      if (!m.fora.length && !m.mudancas.length) return { antes: r, depois: r, mudancas: m.mudancas };
      await this.exigirAberto(tx, u, r, loja, d.versao, agora);
      if (m.fora.length) throw recusa('Um dos produtos não está mais neste pedido. Abra de novo e confira.', 'ITEM_FORA', { itens: m.fora });
      const quebradas = r.linhas.filter((l) => m.quebradas.includes(l.itemId));
      if (quebradas.length) throw recusa(quebradas.map(soInteiraPorExtenso).join(' '), 'QUANTIDADE_INTEIRA', { itens: m.quebradas });
      await gravarMudanca(tx, u.tenantId, loja.id, { id, linhas: m.linhas, totalCentavos: totalDasLinhas(m.linhas) }, agora, quem(u));
      if (!m.linhas.some((l) => l.embalagens > 0)) await fecharRascunhos(tx, u.tenantId, [{ id, situacao: 'descartado' }], agora, quem(u));
      return { antes: r, depois: await this.reler(tx, u, loja, id), mudancas: m.mudancas };
    });
    if (mudancas.length) {
      const nomes = new Map(antes.linhas.map((l) => [l.itemId, l.nome]));
      await this.anotar(u, depois.situacao === 'aberto' ? 'mudou_pedido_pronto' : 'dispensou_pedido_pronto', depois, {
        mudou: mudancas.map((m) => ({ produto: nomes.get(m.itemId) ?? null, de: m.de, para: m.para })),
      });
    }
    return naGaveta(depois, loja, agora, veValores(u));
  }

  /** "Voltar à conta do Regem": o que a pessoa mudou sai, e a conta de agora entra inteira. */
  async voltar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<PedidoNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(VoltarDto, corpo);
    const { loja } = await this.achar(u, unidade, id);
    const desfeito = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const r = await this.reler(tx, u, loja, id);
      if (r.situacao === 'aberto' && !r.mexido) return null;
      await this.exigirAberto(tx, u, r, loja, d.versao, agora);
      const linhas = r.linhas.map((l) => ({
        ...l, embalagens: l.embalagensDaConta, quantidade: quantidadeDe(l.embalagensDaConta, l.conta.conta.embalagem), mexidoEm: null, mexidoPorNome: null,
      }));
      await gravarMudanca(tx, u.tenantId, loja.id, { id, linhas, totalCentavos: totalDasLinhas(linhas) }, agora, null);
      return r;
    });
    if (desfeito) {
      await this.anotar(u, 'voltou_a_conta_do_pedido', desfeito, {});
      // O que estava preso aqui pode ir a outro rascunho, e a conta ao lado pode ser de horas atrás.
      await this.conta.tentar(u.tenantId, loja, agora);
    }
    return this.ver(u, loja.id, id, agora);
  }

  /**
   * O rascunho vira o pedido de sempre em Estoque › Pedidos, e a tela abre a mensagem dele. Sem o preço nas linhas: o da última nota é só
   * referência, e o pedido é o que se combina com o fornecedor.
   */
  async abrir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<{ listaId: string; nome: string }> {
    exigirLigada();
    const d = lerPelaPorta(AbrirDto, corpo);
    const { loja } = await this.achar(u, unidade, id);
    const feito = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const r = await this.reler(tx, u, loja, id);
      const nome = nomeDoPedido({ fornecedor: r.fornecedor.nome, entregaEm: r.entregaEm, numero: r.numero });
      if (r.situacao === 'virou_pedido' && r.listaId) return { r, listaId: r.listaId, nome, repetido: true };
      await this.exigirAberto(tx, u, r, loja, d.versao, agora);
      const vao = r.linhas.filter((l) => l.embalagens > 0);
      if (!vao.length) throw recusa('O pedido está sem nenhuma quantidade.', 'SEM_ITENS');

      const { insumos, pedidos } = await lerEstoqueEPedidos(tx, u.tenantId, loja, vao.map((l) => l.itemId));
      const deAgora = new Map(insumos.map((i) => [i.id, i]));
      const hoje = agoraNaLoja(loja.fuso, agora).dia;
      if (vao.some((l) => chegouOuPediram(l, deAgora.get(l.itemId), pedidos.get(l.itemId) ?? [], hoje, r.seguinteEm))) return null;

      const marcas = this.marcasDe(vao, d.marcas ?? []);
      const lista = await this.compras.createLista(
        u.tenantId,
        {
          chave: `rascunho:${id}`, nome, fornecedorId: r.fornecedorId, dataRecebimento: r.entregaEm,
          itens: vao.map((l) => ({ itemId: l.itemId, quantidade: l.quantidade, marca: marcas.get(l.itemId), unidade: l.conta.unidade })),
        } as CreateCompraListaDto,
        loja.id,
        tx,
      );
      await fecharRascunhos(tx, u.tenantId, [{ id, situacao: 'virou_pedido', listaId: lista.id }], agora, quem(u));
      return { r, listaId: lista.id as string, nome, repetido: false };
    });
    if (!feito) {
      await this.conta.tentar(u.tenantId, loja, agora);
      throw conflito(
        'Enquanto você olhava, chegou mercadoria ou alguém pediu parte destes produtos. Confira as quantidades de agora.',
        'RASCUNHO_MUDOU',
        { pedido: await this.ver(u, loja.id, id, agora) },
      );
    }
    if (!feito.repetido) await this.anotar(u, 'abriu_pedido_pronto', feito.r, { pedido: feito.nome }, feito.listaId);
    return { listaId: feito.listaId, nome: feito.nome };
  }

  // ─── As peças ──────────────────────────────────────────────────────────────

  /** O rascunho e a loja dele, se a pessoa vê essa loja. */
  private async achar(u: AuthUser, unidade: string | null, id: string): Promise<{ r: RascunhoLido; loja: Loja }> {
    const lojas = UUID.test(id) ? await lojasVisiveis(this.db, u, unidade) : [];
    const [r] = await lerRascunhos(this.db, u.tenantId, lojas, id);
    if (!r) throw naoAchei('Pedido não encontrado.', 'RASCUNHO_NAO_ENCONTRADO');
    return { r, loja: lojas.find((l) => l.id === r.loja.id) as Loja };
  }

  /** O mesmo rascunho, dentro da vez da loja e travado. */
  private async reler(tx: Executor, u: AuthUser, loja: Loja, id: string): Promise<RascunhoLido> {
    const [r] = await lerRascunhos(tx, u.tenantId, [loja], id, true);
    if (!r) throw naoAchei('Pedido não encontrado.', 'RASCUNHO_NAO_ENCONTRADO');
    return r;
  }

  /** Ligado, aberto e na versão que a pessoa viu. Senão, 409 com o pedido de agora. */
  private async exigirAberto(tx: Executor, u: AuthUser, r: RascunhoLido, loja: Loja, versao: number, agora: Date): Promise<void> {
    if (!(await lerAjuste(tx, u.tenantId)).deixarPronto) throw desligado();
    const fechou = porQueFechou(r);
    const pedido = naGaveta(r, loja, agora, veValores(u));
    if (fechou) throw conflito(fechou, 'RASCUNHO_FECHADO', { pedido });
    if (r.versao !== versao) throw conflito('O pedido mudou enquanto você olhava. Confira as quantidades de agora.', 'RASCUNHO_MUDOU', { pedido });
  }

  /** A marca de cada produto que tem mais de uma: a que a pessoa escolheu ou a da última compra. Sem nenhuma, ela escolhe. */
  private marcasDe(vao: readonly LinhaLida[], escolhidas: readonly { itemId: string; marca: string }[]): Map<string, string> {
    const escolhida = new Map(escolhidas.map((m) => [m.itemId, m.marca]));
    const marcas = new Map<string, string>();
    const faltam: LinhaLida[] = [];
    for (const l of vao) {
      if (l.marcas.length < 2) continue;
      const m = escolhida.get(l.itemId) ?? l.marca;
      if (m && l.marcas.includes(m)) marcas.set(l.itemId, m);
      else faltam.push(l);
    }
    if (faltam.length)
      throw recusa(`Escolha a marca de ${faltam.map((l) => l.nome).join(', ')}.`, 'ESCOLHA_A_MARCA', {
        itens: faltam.map((l) => ({ itemId: l.itemId, nome: l.nome, marcas: l.marcas })),
      });
    return marcas;
  }

  private anotar(u: AuthUser, acao: string, r: RascunhoLido, detalhe: Record<string, unknown>, listaId?: string): Promise<void> {
    return this.auditoria.registrar(
      naAuditoria(
        u, acao, { numero: r.numero, fornecedor: r.fornecedor.nome, entrega: r.entregaEm, ...detalhe }, listaId ? 'compra_lista' : 'compra_rascunho', listaId ?? r.id,
        r.loja.id,
      ),
    );
  }
}

const quem = (u: AuthUser): Quem => ({ id: u.colaboradorId ?? null, nome: u.nome ?? null });
const desligado = () => conflito('O presidente desligou o pedido pronto. Faça o pedido em Novo pedido.', 'PEDIDO_PRONTO_DESLIGADO');
