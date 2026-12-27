import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { chaveUnidade } from '../../../common/conversao-unidade';
import { ehDia } from '../../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { somarDias } from '../../perfil-cliente/calendario-regra';
import { lerAjuste } from '../compras-ajustes.service';
import {
  agoraNaLoja, conflito, exigirLigada, exigirLojas, exigirValores, instanteNaLoja, linhas, lojaEmUso, lojasVisiveis, naAuditoria, naoAchei, naVezDaLoja,
  recusa, UUID, type Executor, type Loja,
} from '../compras-prontas.comum';
import { baseDaConta, ContaDaLojaService, lerForaDaVez, montarInsumoDaConta, type Lido } from '../conta-da-loja.service';
import { CriarCotacaoDto, EncerrarDto, LerRespostaDto, PedirComDto, PropostaDto } from '../dto/cotacao.dto';
import { anotarResposta, lerQuemRecebe, lerUltimos } from '../envio/envio.banco';
import { fraseDeEnviar } from '../envio/envio.textos';
import { lerEstoqueEPedidos, lerQuemEntrega, type InsumoDaLoja } from '../insumos-da-loja.leitura';
import { contarInsumo, quantidadeDe, soInteira, totalDasLinhas, type InsumoDaConta, type LinhaDoRascunho, type OQueHa } from '../pedidos-prontos';
import { desligado } from '../pedidos-prontos.service';
import { medidasDoPreco } from '../preco-do-insumo';
import { arred, HORIZONTE, mediaDaSemana } from '../quanto-pedir';
import { diaPorExtenso, porUnidade, quanto } from '../quanto-pedir.textos';
import {
  fecharRascunhos, gravarMudanca, gravarPlano, lerRascunhos, lerRascunhosAbertos, marcarDaCotacao, quemE, tirarInsumo, type RascunhoLido,
} from '../rascunhos.banco';
import {
  contaDaProposta, embalagemDaMedida, medidaDeDentro, medidasParaAnotar, quandoDaProposta, quantasCobrem, type Medida, type Proposta,
} from './cotacao';
import { criarCotacao, fecharCotacao, gravarNoTexto, lerCotacoes, type CotacaoLida, type TextoDaCotacao } from './cotacao.banco';
import { cotacaoNaLista, cotacaoNaTela, medidaPorExtenso, type CotacaoNaLista, type CotacaoNaTela, type ParaCotar } from './cotacao.telas';
import { DE_UMA_SEMANA, DO_PEDIDO_PRONTO, porQueFechou, relacao } from './cotacao.textos';
import { LeituraDaPropostaService, type RespostaLida } from './leitura-da-proposta.service';

/** Por quantos dias um preço vale: depois disso, a cotação se fecha sozinha. */
export const DIAS_DA_COTACAO = 15;
/** Até onde alguém marca a entrega de um pedido de agora. */
const ENTREGA_ATE = 365;

/** O pedido que nasceu da cotação está em Estoque › Pedidos, e só sai com o "enviar" e o número. */
export type PediuCom = { pedido: { id: string; numero: number }; frase: string; avisos: string[]; cotacao: CotacaoNaTela };

/** A cotação mudou, ou se fechou, enquanto a pessoa olhava. A de agora se monta fora da vez da loja: a leitura dela é demorada. */
class Mudou extends Error {
  constructor(readonly porque: string, readonly code: string) {
    super(code);
  }
}

/** O insumo como a conta do pedido o vê agora. */
type NaConta = { cadastro: InsumoDaLoja; insumo: InsumoDaConta; h: Pick<OQueHa, 'agora' | 'base' | 'eventos'>; acabaEm: string | null };

/**
 * A COTAÇÃO (CF-8): o mesmo pedido de preço a até três fornecedores, o que cada um respondeu, e a comparação. Quem manda a mensagem é o
 * `EnviosService`, com o "enviar" e os números. Aqui nada sai, nada se compra e ninguém é escolhido sozinho: o que ele escreve é dado, o preço
 * vale depois que uma pessoa o anota, e "Pedir com…" deixa um pedido pronto, que ainda precisa do "enviar" (CF-2). Só para quem vê valores.
 */
@Injectable()
export class CotacoesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly conta: ContaDaLojaService,
    private readonly leitura: LeituraDaPropostaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O que o diálogo "Pedir cotação" já traz: quanto, em que medida e a quem. */
  async preparar(u: AuthUser, unidade: string | null, itemId: string, agora = new Date()): Promise<ParaCotar> {
    this.exigirAcesso(u);
    const loja = await lojaEmUso(this.db, u, unidade);
    const lido = UUID.test(itemId) ? await lerForaDaVez(this.db, u.tenantId, loja, agora, itemId) : null;
    const i = lido && (await this.naConta(this.db, u.tenantId, loja, itemId, lido, agora));
    if (!i) throw semInsumo();
    const { cadastro, insumo } = i;
    const [medida] = medidasDoPreco(cadastro.unidade, insumo.embalagem);
    const deQuem = [insumo.fornecedorId, cadastro.principal, ...cadastro.ligados, ...[...(lido.notas.get(cadastro.id) ?? [])].reverse().map((n) => n.fornecedorId)];
    const ids = [...new Set(deQuem.filter((f): f is string => !!f))];
    const [[aberta], rascunhos, recebem, todos] = await Promise.all([
      lerCotacoes(this.db, u.tenantId, [loja], { itemId }, agora),
      lerRascunhos(this.db, u.tenantId, [loja]),
      lerQuemRecebe(this.db, u.tenantId, ids),
      this.lerFornecedores(u.tenantId),
    ]);
    const ate = lido.ajuste.cotarCom;
    return {
      produto: { id: cadastro.id, nome: cadastro.nome },
      aberta: aberta?.situacao === 'aberta' ? aberta.id : null,
      ...quantoPropor(medida, i, rascunhos),
      unidade: medida.unidade,
      embalagem: medidaPorExtenso(medida, cadastro.unidade),
      inteira: soInteira(embalagemDaMedida(medida)),
      acaba: i.acabaEm ? diaPorExtenso(i.acabaEm) : null,
      ate,
      fornecedores: ids
        .flatMap((id) => recebem.get(id) ?? [])
        .map((f, n) => ({ id: f.id, nome: f.nome, relacao: relacao(f.id === insumo.fornecedorId, f.vendeu), marcado: n < ate })),
      outros: todos.filter((f) => !recebem.has(f.id)),
    };
  }

  /** "Escrever o texto": um rascunho numerado por fornecedor. Nada sai daqui. */
  async criar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<CotacaoNaTela> {
    const d = this.lerCorpo(u, CriarCotacaoDto, corpo);
    const loja = await lojaEmUso(this.db, u, unidade);
    const lido = await lerForaDaVez(this.db, u.tenantId, loja, agora, d.itemId);
    const { id, repetido } = await naVezDaLoja(this.db, loja.id, async (tx) => {
      // O mesmo toque de novo vem antes de tudo o que pode ter mudado desde o primeiro (V149).
      const [deste] = await lerCotacoes(tx, u.tenantId, [loja], { chave: d.chave }, agora);
      if (deste && !mesmoToque(deste, d)) throw outroToque();
      return deste ? { id: deste.id, repetido: true } : { id: await this.gravarNova(tx, u, loja, d, lido, agora), repetido: false };
    });
    const { c } = await this.achar(u, loja.id, id, agora);
    if (!repetido) await this.anotarNaAuditoria(u, 'abriu_cotacao', c, { fornecedores: c.textos.map((t) => t.fornecedor.nome) });
    return this.naTela(u, c, loja, agora);
  }

  /** As abertas, a mais nova primeiro. */
  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<{ cotacoes: CotacaoNaLista[] }> {
    this.exigirAcesso(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const abertas = await lerCotacoes(this.db, u.tenantId, lojas, 'abertas', agora);
    return { cotacoes: abertas.map((c) => cotacaoNaLista(c, lojas.find((l) => l.id === c.loja.id) as Loja, agora)) };
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<CotacaoNaTela> {
    this.exigirAcesso(u);
    const { c, loja } = await this.achar(u, unidade, id, agora);
    return this.naTela(u, c, loja, agora);
  }

  /** "Ler a resposta": a IA da empresa separa o que ele disse, e a pessoa confere ao lado do texto. Nada é gravado (CF-9). */
  async ler(u: AuthUser, unidade: string | null, id: string, textoId: string, corpo: unknown, agora = new Date()): Promise<RespostaLida> {
    const colado = this.lerCorpo(u, LerRespostaDto, corpo).texto?.trim();
    const { c, loja } = await this.achar(u, unidade, id, agora);
    const t = textoDe(c, textoId);
    const diaDe = (em: string) => agoraNaLoja(loja.fuso, new Date(em)).dia;
    const guardadas = [...((await lerUltimos(this.db, u.tenantId, [t.id])).get(t.id)?.respostas ?? []), ...(t.dados.colado ? [t.dados.colado] : [])];
    const mensagens = colado ? [{ dia: agoraNaLoja(loja.fuso, agora).dia, texto: colado }] : guardadas.map((r) => ({ dia: diaDe(r.em), texto: r.texto }));
    if (!mensagens.length) throw recusa('Cole o que ele escreveu, ou preencha os campos.', 'NADA_PARA_LER');
    const lido = await lerEstoqueEPedidos(this.db, u.tenantId, loja, [c.item.id]);
    return this.leitura.ler({ tenantId: u.tenantId, unidadeId: loja.id }, c.item.nome, mensagens, medidasParaAnotar(c, lido.insumos[0] ?? null));
  }

  /** "Anotar o preço": o que vale na comparação é o que uma pessoa conferiu, e não o que chegou escrito. */
  async anotar(u: AuthUser, unidade: string | null, id: string, textoId: string, corpo: unknown, agora = new Date()): Promise<CotacaoNaTela> {
    const d = this.lerCorpo(u, PropostaDto, corpo);
    const { loja } = await this.achar(u, unidade, id, agora);
    const { dia: hoje } = agoraNaLoja(loja.fuso, agora);
    if (d.chegaEm !== null && (!ehDia(d.chegaEm) || d.chegaEm < hoje || d.chegaEm > somarDias(hoje, ENTREGA_ATE)))
      throw recusa('O dia da entrega é de hoje em diante.', 'DIA_INVALIDO');
    const texto = d.texto?.trim();
    const anotou = await this.naVez(u, loja, id, agora, async (tx, c) => {
      const t = textoDe(c, textoId);
      exigirAberta(c);
      const { insumos: [cadastro] } = await lerEstoqueEPedidos(tx, u.tenantId, loja, [c.item.id]);
      const proposta: Proposta = {
        ...medidaDita(c, medidasParaAnotar(c, cadastro ?? null), d), precoCentavos: d.precoCentavos, freteCentavos: d.freteCentavos, chegaEm: d.chegaEm, pagaDias: d.pagaDias,
      };
      const envio = (await lerUltimos(tx, u.tenantId, [t.id])).get(t.id);
      const jaTem = !texto || t.dados.colado?.texto === texto || !!envio?.respostas.some((r) => r.texto === texto);
      // A resposta que se perdeu e veio de novo: já está anotado assim.
      if (t.dados.proposta && mesmaProposta(t.dados.proposta, proposta) && jaTem) return null;
      if (t.versao !== d.versao) throw new Mudou('Alguém anotou outro preço enquanto você olhava. Confira o de agora.', 'COTACAO_MUDOU');

      const [em, quem] = [agora.toISOString(), u.nome ?? null];
      // Quem anota o preço já tem a resposta: a mensagem que foi pelo Regem deixa de esperar por ela.
      const foi = envio?.situacao === 'mandado';
      if (foi) await anotarResposta(tx, u.tenantId, envio.id, texto && !jaTem ? { id: null, em, texto, quem } : null, agora);
      await gravarNoTexto(tx, u.tenantId, c.id, t.id, { proposta: { ...proposta, em, quem }, ...(texto && !jaTem && !foi ? { colado: { em, texto, quem } } : {}) });
      return { c, t };
    });
    if (anotou) await this.anotarNaAuditoria(u, 'anotou_preco_da_cotacao', anotou.c, { fornecedor: anotou.t.fornecedor.nome });
    return this.ver(u, loja.id, id, agora);
  }

  /** "Pedir com…": o preço escolhido vira um pedido pronto, em Estoque › Pedidos. Nada sai agora, e o fornecedor de sempre não muda. */
  async pedir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<PediuCom> {
    const d = this.lerCorpo(u, PedirComDto, corpo);
    const { c: vista, loja } = await this.achar(u, unidade, id, agora);
    const lido = await lerForaDaVez(this.db, u.tenantId, loja, agora, vista.item.id);
    const { t, pedido, avisos, repetido } = await this.naVez(u, loja, id, agora, async (tx, c) => {
      const t = textoDe(c, d.rascunhoId);
      if (t.dados.virou) return { t, pedido: t.dados.virou, avisos: [], repetido: true };
      exigirAberta(c, d.versao);
      return { t, ...(await this.deixarPronto(tx, u, loja, c, t, lido, agora)), repetido: false };
    });
    if (!repetido) {
      await this.anotarNaAuditoria(u, 'pediu_com_a_cotacao', vista, { fornecedor: t.fornecedor.nome, pedido: pedido.numero });
      // O produto entrou num pedido, e pode ter saído de outro: a conta dos dois se refaz.
      await this.conta.tentar(u.tenantId, loja, agora);
    }
    return { pedido, frase: fraseDeEnviar([pedido.numero]), avisos, cotacao: await this.ver(u, loja.id, id, agora) };
  }

  /** "Encerrar a cotação": ninguém foi escolhido. A mensagem que está saindo se fecha pelo próprio desfecho. */
  async encerrar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<CotacaoNaTela> {
    const d = this.lerCorpo(u, EncerrarDto, corpo);
    const { loja } = await this.achar(u, unidade, id, agora);
    const encerrada = await this.naVez(u, loja, id, agora, async (tx, c) => {
      if (c.situacao === 'encerrada') return null;
      exigirAberta(c, d.versao);
      await fecharCotacao(tx, u.tenantId, c.id, 'encerrada', agora, quemE(u));
      return c;
    });
    if (encerrada) await this.anotarNaAuditoria(u, 'encerrou_cotacao', encerrada, {});
    return this.ver(u, loja.id, id, agora);
  }

  // ─── Gravar ────────────────────────────────────────────────────────────────

  /** Tudo o que a pessoa viu no diálogo, conferido de novo na vez da loja. */
  private async gravarNova(tx: Executor, u: AuthUser, loja: Loja, d: CriarCotacaoDto, lido: Lido, agora: Date): Promise<string> {
    const i = await this.naConta(tx, u.tenantId, loja, d.itemId, lido, agora);
    if (!i) throw semInsumo();
    const { nome, unidade, id: itemId } = i.cadastro;
    const [medida] = medidasDoPreco(unidade, i.insumo.embalagem);
    if (chaveUnidade(medida.unidade) !== chaveUnidade(d.unidade))
      throw conflito(`${nome} passou a ser comprado em ${medida.unidade}. Abra de novo e confira a quantidade.`, 'MEDIDA_MUDOU');
    if (soInteira(embalagemDaMedida(medida)) && !Number.isInteger(d.quantidade)) throw recusa(`${nome}: em ${medida.unidade}, só número inteiro.`, 'QUANTIDADE_INTEIRA');
    const { cotarCom } = await lerAjuste(tx, u.tenantId);
    if (d.fornecedores.length > cotarCom)
      throw recusa(`Aqui se cota com até ${cotarCom}. O presidente muda isso em Configurações › Compras.`, 'FORNECEDORES_DEMAIS');
    if ((await lerQuemRecebe(tx, u.tenantId, d.fornecedores)).size < d.fornecedores.length)
      throw conflito('Um dos fornecedores não está mais no cadastro. Abra de novo e escolha.', 'FORNECEDOR_FORA');

    const [antes] = await lerCotacoes(tx, u.tenantId, [loja], { itemId }, agora, true);
    if (antes?.situacao === 'aberta') throw conflito(`Já há uma cotação aberta de ${nome}. Abra a que já existe.`, 'COTACAO_ABERTA', { cotacaoId: antes.id });
    if (antes) await fecharCotacao(tx, u.tenantId, antes.id, 'venceu', agora);
    const id = await criarCotacao(
      tx, u.tenantId, loja.id,
      {
        itemId, quantidade: quantidadeDe(d.quantidade, medida), unidade, medida, fornecedores: d.fornecedores, chave: d.chave,
        venceEm: instanteNaLoja(somarDias(i.h.agora.dia, DIAS_DA_COTACAO), '23:59', loja.fuso),
      },
      agora, quemE(u),
    );
    if (!id) throw outroToque();
    return id;
  }

  /** O pedido pronto com este produto, na quantidade cotada e pelo preço que ele disse. O produto sai do pedido em que estava (V148). */
  private async deixarPronto(
    tx: Executor, u: AuthUser, loja: Loja, c: CotacaoLida, t: TextoDaCotacao, lido: Lido, agora: Date,
  ): Promise<{ pedido: { id: string; numero: number }; avisos: string[] }> {
    if (!(await lerAjuste(tx, u.tenantId)).deixarPronto) throw desligado();
    const { fornecedor } = t;
    const relogio = agoraNaLoja(loja.fuso, agora);
    const p = this.exigirProposta(t, relogio.dia);
    const i = await this.naConta(tx, u.tenantId, loja, c.item.id, lido, agora);
    if (!i) throw conflito(`${c.item.nome} não está mais no cadastro desta loja.`, 'ITEM_FORA');
    if (i.cadastro.unidade !== c.unidade) throw conflito(`O estoque de ${c.item.nome} passou a ser contado em outra unidade. Peça outra cotação.`, 'UNIDADE_MUDOU');

    const abertos = await lerRascunhosAbertos(tx, u.tenantId, loja.id);
    const jaPassou = abertos.filter((r) => r.entregaEm < relogio.dia);
    await fecharRascunhos(tx, u.tenantId, jaPassou.map((r) => ({ id: r.id, situacao: 'passou' })), agora);
    const valem = abertos.filter((r) => !jaPassou.includes(r));
    const dele = valem.find((r) => r.fornecedorId === fornecedor.id);
    const outro = valem.find((r) => r !== dele && r.linhas.some((l) => l.itemId === c.item.id));
    const preso = [dele, outro].find((r) => r?.preso);
    if (preso)
      throw conflito(`A mensagem do pedido nº ${preso.numero} está saindo, ou não se sabe se foi. Confira antes, em Estoque › Pedidos.`, 'RASCUNHO_PRESO');
    if (outro) await tirarInsumo(tx, u.tenantId, outro, c.item.id, agora);

    const entrega = (await lerQuemEntrega(tx, u.tenantId)).find((f) => f.id === fornecedor.id) ?? null;
    const quando = dele
      ? { chega: dele.entregaEm, volta: dele.seguinteEm, limiteDia: dele.limiteDia, limiteHora: dele.limiteHora }
      : quandoDaProposta(p.chegaEm, entrega, relogio);
    const linha = this.linhaDaProposta(c, p, contarInsumo(i.h, i.insumo, quando, embalagemDaMedida(p)), i.cadastro.marcas, agoraNaLoja(loja.fuso, new Date(p.em)).dia, agora, u);
    const pedido = dele ? { id: dele.id, numero: dele.numero } : await this.novoPedido(tx, u, loja, c, { fornecedorId: fornecedor.id, quando, entregaAs: entrega?.entregaAs ?? null, linha }, agora);
    if (dele) {
      const linhasDele = [...dele.linhas.filter((l) => l.itemId !== c.item.id), linha];
      await gravarMudanca(tx, u.tenantId, loja.id, { id: dele.id, linhas: linhasDele, totalCentavos: totalDasLinhas(linhasDele) }, agora, quemE(u));
    }
    await gravarNoTexto(tx, u.tenantId, c.id, t.id, { virou: pedido });
    await fecharCotacao(tx, u.tenantId, c.id, 'virou_pedido', agora, quemE(u));
    return {
      pedido,
      avisos: [
        ...(dele && dele.entregaEm !== p.chegaEm
          ? [`${fornecedor.nome} já tinha um pedido pronto, para ${diaPorExtenso(dele.entregaEm)}: ${c.item.nome} entrou nele. Combine o dia com ele.`]
          : []),
        ...(outro ? [`${c.item.nome} saiu do pedido nº ${outro.numero}.`] : []),
      ],
    };
  }

  /** O preço e o dia que ele disse, ou o que falta para pedir a ele. */
  private exigirProposta(t: TextoDaCotacao, hoje: string): NonNullable<TextoDaCotacao['dados']['proposta']> & { chegaEm: string } {
    const { nome, noCadastro } = t.fornecedor;
    const { proposta } = t.dados;
    if (!noCadastro) throw conflito(`${nome} não está mais no cadastro de fornecedores.`, 'FORNECEDOR_FORA');
    if (!proposta) throw recusa(`Anote antes o preço de ${nome}.`, 'FALTA_O_PRECO');
    const { chegaEm } = proposta;
    if (!chegaEm) throw recusa(`Falta o dia em que ${nome} entrega. Pergunte e anote: o pedido é para um dia.`, 'FALTA_O_DIA');
    if (chegaEm < hoje) throw recusa(`${nome} entregaria em ${diaPorExtenso(chegaEm)}, e esse dia já passou. Confira com ele e anote o dia novo.`, 'DIA_PASSOU');
    return { ...proposta, chegaEm };
  }

  /** A linha da conta, com a quantidade e o preço da cotação. Com mais de uma marca no cadastro, quem manda o pedido escolhe: a cotação não a perguntou. */
  private linhaDaProposta(c: CotacaoLida, p: Proposta, naConta: LinhaDoRascunho, marcas: readonly string[], cotadoEm: string, agora: Date, u: AuthUser): LinhaDoRascunho {
    const { embalagens, quantidade } = contaDaProposta(c.quantidade, p);
    return {
      ...naConta, embalagens, quantidade, precoCentavos: p.precoCentavos, marca: marcas.length === 1 ? marcas[0] : null,
      conta: { ...naConta.conta, cotado: { em: cotadoEm, freteCentavos: p.freteCentavos } }, mexidoEm: agora.toISOString(), mexidoPorNome: u.nome ?? null,
    };
  }

  private async novoPedido(
    tx: Executor, u: AuthUser, loja: Loja, c: CotacaoLida,
    r: { fornecedorId: string; quando: ReturnType<typeof quandoDaProposta>; entregaAs: string | null; linha: LinhaDoRascunho }, agora: Date,
  ): Promise<{ id: string; numero: number }> {
    const { linha, ...cabecalho } = r;
    const [novo] = await gravarPlano(
      tx, u.tenantId, loja.id, { fechar: [], gravar: [{ id: null, versao: 1, ...cabecalho, linhas: [linha], totalCentavos: totalDasLinhas([linha]) }] }, agora,
    );
    await marcarDaCotacao(tx, u.tenantId, novo.id, c.id, agora, quemE(u));
    return novo;
  }

  // ─── Ler ───────────────────────────────────────────────────────────────────

  private exigirAcesso(u: AuthUser): void {
    exigirLigada();
    exigirValores(u);
  }

  /** O corpo só é lido de quem pode: a recusa por falta de acesso vem antes da recusa pelo campo. */
  private lerCorpo<T extends object>(u: AuthUser, classe: new () => T, corpo: unknown): T {
    this.exigirAcesso(u);
    return lerPelaPorta(classe, corpo);
  }

  /** A cotação e a loja dela, se a pessoa vê essa loja. */
  private async achar(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<{ c: CotacaoLida; loja: Loja }> {
    const lojas = UUID.test(id) ? await lojasVisiveis(this.db, u, unidade) : [];
    const [c] = await lerCotacoes(this.db, u.tenantId, lojas, { id }, agora);
    if (!c) throw naoAchei('Cotação não encontrada.', 'COTACAO_NAO_ENCONTRADA');
    return { c, loja: lojas.find((l) => l.id === c.loja.id) as Loja };
  }

  /** `fn` com a cotação de agora, travada, na vez da loja. O que mudou enquanto a pessoa olhava volta com a cotação inteira. */
  private async naVez<T>(u: AuthUser, loja: Loja, id: string, agora: Date, fn: (tx: Executor, c: CotacaoLida) => Promise<T>): Promise<T> {
    try {
      return await naVezDaLoja(this.db, loja.id, async (tx) => fn(tx, (await lerCotacoes(tx, u.tenantId, [loja], { id }, agora, true))[0]));
    } catch (e) {
      if (e instanceof Mudou) throw conflito(e.porque, e.code, { cotacao: await this.ver(u, loja.id, id, agora) });
      throw e;
    }
  }

  private async naTela(u: AuthUser, c: CotacaoLida, loja: Loja, agora: Date): Promise<CotacaoNaTela> {
    const lido = await lerForaDaVez(this.db, u.tenantId, loja, agora, c.item.id);
    const [i, envios, recebem] = await Promise.all([
      this.naConta(this.db, u.tenantId, loja, c.item.id, lido, agora),
      lerUltimos(this.db, u.tenantId, c.textos.map((t) => t.id)),
      lerQuemRecebe(this.db, u.tenantId, c.textos.map((t) => t.fornecedor.id)),
    ]);
    return cotacaoNaTela({
      c, loja, agora, envios, recebem, deCostume: i?.insumo.fornecedorId ?? null, acabaEm: c.situacao === 'aberta' ? (i?.acabaEm ?? null) : null,
      medidas: medidasParaAnotar(c, i?.cadastro ?? null),
    });
  }

  /** `lido` vem de fora da transação (`lerForaDaVez`); o estoque e os pedidos, de dentro dela. Nulo: não é um insumo desta loja. */
  private async naConta(ex: Executor, tenantId: string, loja: Loja, itemId: string, lido: Lido, agora: Date): Promise<NaConta | null> {
    const relogio = agoraNaLoja(loja.fuso, agora);
    const h = { agora: relogio, base: baseDaConta(relogio.dia, lido), eventos: lido.eventos.proximos };
    const { insumos: [cadastro], pedidos } = await lerEstoqueEPedidos(ex, tenantId, loja, [itemId]);
    if (!cadastro) return null;
    const insumo = montarInsumoDaConta(cadastro, lido.uso.get(cadastro.id), lido.notas.get(cadastro.id) ?? [], pedidos.get(cadastro.id) ?? [], h.base);
    // Quando o que tem acaba não depende de entrega nenhuma: o período vai até onde se olha, com todos os jogos e feriados conhecidos.
    const quando = { chega: relogio.dia, volta: somarDias(relogio.dia, HORIZONTE), limiteDia: relogio.dia, limiteHora: null };
    return { cadastro, insumo, h, acabaEm: contarInsumo(h, insumo, quando, insumo.embalagem).conta.conta.acabaEm };
  }

  private async lerFornecedores(tenantId: string): Promise<{ id: string; nome: string }[]> {
    return linhas(
      await this.db.execute(sql`select id::text as id, nome from fornecedor where tenant_id = ${tenantId}::uuid and deleted_at is null order by lower(nome), id`),
    ).map((f) => ({ id: String(f.id), nome: String(f.nome ?? '') }));
  }

  /** Quem fez, de que produto e com quem: sem preço, endereço nem o que o fornecedor escreveu. */
  private anotarNaAuditoria(u: AuthUser, acao: string, c: CotacaoLida, detalhe: Record<string, unknown>): Promise<void> {
    return this.auditoria.registrar(naAuditoria(u, acao, { produto: c.item.nome, ...detalhe }, 'compra_cotacao', c.id, c.loja.id));
  }
}

// ─── As conferências ─────────────────────────────────────────────────────────

const semInsumo = () => naoAchei('Insumo não encontrado.', 'INSUMO_NAO_ENCONTRADO');
const outroToque = () => conflito('Este toque já abriu outra cotação. Feche, abra de novo e confira.', 'CHAVE_DE_OUTRA');

function textoDe(c: CotacaoLida, id: string): TextoDaCotacao {
  const t = c.textos.find((x) => x.id === id);
  if (!t) throw naoAchei('Este fornecedor não está nesta cotação.', 'FORNECEDOR_FORA_DA_COTACAO');
  return t;
}

function exigirAberta(c: CotacaoLida, versao = c.versao): void {
  const fechou = porQueFechou(c);
  if (fechou) throw new Mudou(fechou, 'COTACAO_FECHADA');
  if (c.versao !== versao) throw new Mudou('A cotação mudou enquanto você olhava. Confira os preços de agora.', 'COTACAO_MUDOU');
}

/** O que está no pedido pronto; sem ele, uma semana de uso. */
function quantoPropor(medida: Medida, { cadastro, insumo }: NaConta, rascunhos: readonly RascunhoLido[]): Pick<ParaCotar, 'quantidade' | 'porque'> {
  for (const r of rascunhos) {
    const l = r.linhas.find((x) => x.itemId === cadastro.id && x.quantidade > 0 && x.conta.unidade === cadastro.unidade);
    if (l) return { quantidade: quantasCobrem(l.quantidade, medida), porque: DO_PEDIDO_PRONTO(r.numero) };
  }
  const semana = insumo.uso ? arred(mediaDaSemana(insumo.uso) * 7) : 0;
  return semana > 0 ? { quantidade: quantasCobrem(semana, medida), porque: DE_UMA_SEMANA } : { quantidade: null, porque: null };
}

const mesmoToque = (c: CotacaoLida, d: CriarCotacaoDto): boolean =>
  c.item.id === d.itemId.toLowerCase() &&
  chaveUnidade(c.medida.unidade) === chaveUnidade(d.unidade) &&
  c.quantidade === quantidadeDe(d.quantidade, c.medida) &&
  c.textos.map((t) => t.fornecedor.id).sort().join() === d.fornecedores.map((f) => f.toLowerCase()).sort().join();

const mesmaProposta = (a: Proposta, b: Proposta): boolean =>
  (['precoCentavos', 'unidade', 'fator', 'freteCentavos', 'chegaEm', 'pagaDias'] as const).every((campo) => a[campo] === b[campo]);

/** A medida do preço. A que o cadastro conhece vale como está lá; a outra, com o que a pessoa disse que vem dentro. */
function medidaDita(c: CotacaoLida, medidas: readonly Medida[], d: Pick<PropostaDto, 'unidade' | 'traz'>): Medida {
  const doCadastro = medidas.find((m) => chaveUnidade(m.unidade) === chaveUnidade(d.unidade));
  const traz = d.traz === null ? null : arred(d.traz * medidaDeDentro(c).fator);
  if (doCadastro) {
    if (traz !== null && traz !== doCadastro.fator)
      throw recusa(
        `No cadastro, ${porUnidade(doCadastro.unidade)} traz ${quanto(doCadastro.fator, c.unidade)}. Se a dele é outra, dê outro nome a ela: "${doCadastro.unidade} grande".`,
        'MEDIDA_DO_CADASTRO',
      );
    return { unidade: doCadastro.unidade, fator: doCadastro.fator };
  }
  const unidade = d.unidade.replace(/\s+/g, ' ').trim();
  if (traz === null) throw recusa(`Diga quanto vem em cada ${unidade}.`, 'FALTA_O_QUE_TRAZ');
  return { unidade, fator: traz };
}
