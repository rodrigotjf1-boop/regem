import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { regraDoLugar } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { lerAjuste } from './compras-ajustes.service';
import {
  agoraNaLoja, conflito, exigirLigada, lojaEmUso, lojasVisiveis, naAuditoria, naoAchei, naVezDaLoja, recusa, semOsDados, UUID, veValores, type Executor,
  type Loja,
} from './compras-prontas.comum';
import { ContaDaLojaService, lerQuandoFoiFeita } from './conta-da-loja.service';
import { AbrirDto, QuantidadesDto, VoltarDto } from './dto/compras-prontas.dto';
import { lerOQueFalta, type OQueFalta } from './o-que-falta.leitura';
import { lerDoEnvio } from './envio/do-envio.leitura';
import { lerDosPedidosAbertos } from './envio/envio.banco';
import { envioNaTela, jaResolvidoPorFora, type DoEnvio, type EnvioNaTela } from './envio/envio.telas';
import { lerNomesECategoria } from './insumos-da-loja.leitura';
import { escolhaAMarca, marcasDoPedido, mudouDesdeAConta, nomeDoRascunho, oQueVai, semItens, virarPedido } from './pedido-que-vai';
import { mudarQuantidades, quantidadeDe, totalDasLinhas } from './pedidos-prontos';
import {
  naGaveta, naLista, porQueFechou, quandoNaLoja, soInteiraPorExtenso, temCotado, type PedidoNaGaveta, type PedidoNaLista,
} from './pedidos-prontos.telas';
import { avisoDoPlastico, plasticoDe, type AvisoDoPlastico } from './plastico';
import { fecharRascunhos, gravarMudanca, lerRascunhos, quemE, type RascunhoLido } from './rascunhos.banco';

/** A lista de Estoque › Pedidos › "Prontos para mandar". */
export type ListaDosProntos = {
  /** Falso: o presidente desligou, ou a pessoa não vê loja nenhuma. A tela segue como sempre foi. */
  ligado: boolean;
  /** `em`: "hoje, às 07:00", ou nulo antes da primeira. `falhou`: a conta de agora não saiu, e o que aparece é a de antes. */
  conta: { em: string | null; proxima: string | null; falhou: boolean } | null;
  pedidos: PedidoNaLista[];
  falta: OQueFalta | null;
  /** O último envio pelo Regem de cada pedido que está em Estoque › Pedidos (`listaId`) e ainda não foi recebido. */
  enviados: EnvioNaTela[];
};

/**
 * O PEDIDO PRONTO NA MÃO DA PESSOA: ver, mudar, dispensar e abrir. "Abrir" cria o pedido de sempre em Estoque › Pedidos, e quem manda é a
 * pessoa, no WhatsApp dela. Quem manda pelo Regem é o `EnviosService`.
 */
@Injectable()
export class PedidosProntosService {
  private readonly log = new Logger('PedidosProntos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly conta: ContaDaLojaService,
    private readonly compras: ComprasService,
    private readonly auditoria: AuditoriaService,
    /** A lei do plástico na cidade da loja. Sem ela, o pedido segue sem o aviso. */
    @Optional() private readonly regras?: VencimentoRegrasService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa. */
  disponivel(): { ligado: boolean } {
    return { ligado: comprasProntasLigada() };
  }

  /** Com uma loja à vista, a conta velha se refaz antes. Em todas as lojas, quem refaz é a rotina: a lista não espera por todas. */
  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDosProntos> {
    exigirLigada();
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const daLoja = new Map(lojas.map((l) => [l.id, l]));
    const enviados = (await lerDosPedidosAbertos(this.db, u.tenantId, lojas.map((l) => l.id)))
      .filter((e) => !jaResolvidoPorFora(e))
      .map((e) => envioNaTela(e, daLoja.get(e.lojaId) as Loja, agora, veValores(u)));
    const ajuste = await lerAjuste(this.db, u.tenantId);
    if (!lojas.length || !ajuste.deixarPronto) return { ligado: false, conta: null, pedidos: [], falta: null, enviados };
    const uma = lojas.length === 1 ? lojas[0] : null;
    const falhou = uma ? !(await this.conta.refazerSeVelha(u.tenantId, uma, agora)) : false;

    const [rascunhos, feitas, falta] = await Promise.all([
      lerRascunhos(this.db, u.tenantId, lojas),
      lerQuandoFoiFeita(this.db, u.tenantId),
      lerOQueFalta(this.db, u.tenantId, uma),
    ]);
    const envio = await lerDoEnvio(this.db, u, ajuste, rascunhos, daLoja, agora);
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
      pedidos: rascunhos.map((r) => naLista(r, daLoja.get(r.loja.id) as Loja, agora, veValores(u), envio.get(r.id) as DoEnvio)),
      falta,
      enviados,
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
    return this.naTela(this.db, u, r, loja, agora);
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
      await gravarMudanca(tx, u.tenantId, loja.id, { id, linhas: m.linhas, totalCentavos: totalDasLinhas(m.linhas) }, agora, quemE(u));
      if (!m.linhas.some((l) => l.embalagens > 0)) await fecharRascunhos(tx, u.tenantId, [{ id, situacao: 'descartado' }], agora, quemE(u));
      return { antes: r, depois: await this.reler(tx, u, loja, id), mudancas: m.mudancas };
    });
    if (mudancas.length) {
      const nomes = new Map(antes.linhas.map((l) => [l.itemId, l.nome]));
      await this.anotar(u, depois.situacao === 'aberto' ? 'mudou_pedido_pronto' : 'dispensou_pedido_pronto', depois, {
        mudou: mudancas.map((m) => ({ produto: nomes.get(m.itemId) ?? null, de: m.de, para: m.para })),
      });
    }
    return this.naTela(this.db, u, depois, loja, agora);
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
      if (temCotado(r.linhas))
        throw conflito('Um dos produtos veio da cotação. Para não pedir, deixe a quantidade dele em zero.', 'PEDIDO_DA_COTACAO');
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

  /** O rascunho vira o pedido de sempre em Estoque › Pedidos, e a tela abre a mensagem dele: quem manda é a pessoa. */
  async abrir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<{ listaId: string; nome: string }> {
    exigirLigada();
    const d = lerPelaPorta(AbrirDto, corpo);
    const { loja } = await this.achar(u, unidade, id);
    const feito = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const r = await this.reler(tx, u, loja, id);
      const nome = nomeDoRascunho(r);
      if (r.situacao === 'virou_pedido' && r.listaId) return { r, listaId: r.listaId, nome, repetido: true };
      await this.exigirAberto(tx, u, r, loja, d.versao, agora);
      const vao = oQueVai(r);
      if (!vao.length) throw semItens();
      if (await mudouDesdeAConta(tx, u.tenantId, loja, r, vao, agora)) return null;
      const { marcas, faltam } = marcasDoPedido(vao, d.marcas ?? []);
      if (faltam.length) throw escolhaAMarca(faltam);
      return { r, listaId: await virarPedido(tx, this.compras, u.tenantId, loja, r, marcas, 'virou_pedido', agora, quemE(u)), nome, repetido: false };
    });
    if (!feito) throw await this.mudouPorFora(u, loja, id, agora);
    if (!feito.repetido) await this.anotar(u, 'abriu_pedido_pronto', feito.r, { pedido: feito.nome }, feito.listaId);
    return { listaId: feito.listaId, nome: feito.nome };
  }

  /** A conta se refaz, e a pessoa confere as quantidades de agora antes de o pedido ir. */
  async mudouPorFora(u: AuthUser, loja: Loja, id: string, agora: Date) {
    await this.conta.tentar(u.tenantId, loja, agora);
    return conflito(
      'Enquanto você olhava, chegou mercadoria ou alguém pediu parte destes produtos. Confira as quantidades de agora.',
      'RASCUNHO_MUDOU',
      { pedido: await this.ver(u, loja.id, id, agora) },
    );
  }

  // ─── As peças ──────────────────────────────────────────────────────────────

  private async naTela(ex: Executor, u: AuthUser, r: RascunhoLido, loja: Loja, agora: Date): Promise<PedidoNaGaveta> {
    const envio = await lerDoEnvio(ex, u, await lerAjuste(ex, u.tenantId), [r], new Map([[loja.id, loja]]), agora);
    return naGaveta(r, loja, agora, veValores(u), envio.get(r.id) as DoEnvio, await this.avisoDoPlastico(ex, u.tenantId, loja, r, agora));
  }

  /** O plástico que a cidade ou o estado da loja não deixa entregar, entre o que vai neste pedido. A regra só se lê quando há o que olhar. */
  async avisoDoPlastico(ex: Executor, tenantId: string, loja: Loja, r: RascunhoLido, agora: Date): Promise<AvisoDoPlastico | null> {
    const vao = oQueVai(r);
    if (!this.regras || !vao.length) return null;
    try {
      const cadastro = await lerNomesECategoria(ex, tenantId, vao.map((l) => l.itemId));
      const insumos = vao.map((l) => ({ nome: l.nome, ...(cadastro.get(l.itemId) ?? { nomes: [l.nome], categoria: null }) }));
      if (!insumos.some((i) => plasticoDe(i))) return null;
      const regras = await this.regras.ligadas(ex);
      const lugar = (await this.regras.lugaresDasLojas(tenantId, [loja.id], regras, ex)).get(loja.id)?.lugar ?? null;
      const hoje = agoraNaLoja(loja.fuso, agora).dia;
      return avisoDoPlastico(insumos, (tipo) => regraDoLugar(regras, tipo, lugar, hoje).regra);
    } catch (e) {
      // Dentro de uma transação, o erro já a derrubou: quem a abriu precisa saber.
      if (ex !== this.db) throw e;
      this.log.warn(`o aviso do plástico não saiu na loja ${loja.id}: ${semOsDados(e)}`);
      return null;
    }
  }

  /** O rascunho e a loja dele, se a pessoa vê essa loja. */
  async achar(u: AuthUser, unidade: string | null, id: string): Promise<{ r: RascunhoLido; loja: Loja }> {
    const lojas = UUID.test(id) ? await lojasVisiveis(this.db, u, unidade) : [];
    const [r] = await lerRascunhos(this.db, u.tenantId, lojas, id);
    if (!r) throw naoAchei('Pedido não encontrado.', 'RASCUNHO_NAO_ENCONTRADO');
    return { r, loja: lojas.find((l) => l.id === r.loja.id) as Loja };
  }

  /** O mesmo rascunho, como está agora: travado, dentro da vez da loja. */
  async reler(tx: Executor, u: AuthUser, loja: Loja, id: string, travar = true): Promise<RascunhoLido> {
    const [r] = await lerRascunhos(tx, u.tenantId, [loja], id, travar);
    if (!r) throw naoAchei('Pedido não encontrado.', 'RASCUNHO_NAO_ENCONTRADO');
    return r;
  }

  /** Ligado, aberto, sem mensagem de pé e na versão que a pessoa viu. Senão, 409 com o pedido de agora. */
  async exigirAberto(tx: Executor, u: AuthUser, r: RascunhoLido, loja: Loja, versao: number, agora: Date): Promise<void> {
    if (!(await lerAjuste(tx, u.tenantId)).deixarPronto) throw desligado();
    const fechou = porQueFechou(r);
    if (!fechou && !r.preso && r.versao === versao) return;
    const [porque, code] = fechou
      ? [fechou, 'RASCUNHO_FECHADO']
      : r.preso
        ? ['A mensagem deste pedido está saindo, ou não se sabe se foi. Confira antes de mexer nele.', 'RASCUNHO_PRESO']
        : ['O pedido mudou enquanto você olhava. Confira as quantidades de agora.', 'RASCUNHO_MUDOU'];
    throw conflito(porque, code, { pedido: await this.naTela(tx, u, r, loja, agora) });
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

export const desligado = () => conflito('O presidente desligou o pedido pronto. Faça o pedido em Novo pedido.', 'PEDIDO_PRONTO_DESLIGADO');
