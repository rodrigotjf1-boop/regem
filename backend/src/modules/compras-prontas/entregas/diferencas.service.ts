import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { contasConferidasLigada } from '../../../common/contas-conferidas';
import { ehFotoDaEmpresa } from '../../../common/foto-da-empresa';
import { ehDia } from '../../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { AbatimentoDaContaService, porQueNaoAbate, type Abater, type ContaDoFornecedor, type DeQuemEOnde } from '../../contas-a-pagar/abatimento-da-conta.service';
import { quemFaz } from '../../contas-a-pagar/contas.comum';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { MidiaService } from '../../midia/midia.service';
import { somarDias } from '../../perfil-cliente/calendario-regra';
import { lerAjuste } from '../compras-ajustes.service';
import { ComprasPinService, faltaPin } from '../compras-pin.service';
import {
  agoraNaLoja, conflito, exigirLigada, exigirLojas, exigirPresidente, exigirValores, linhas, naAuditoria, naVezDaLoja, recusa, semOsDados, UUID, veValores,
  type Executor, type Loja,
} from '../compras-prontas.comum';
import { lerUso } from '../consumo-do-insumo.leitura';
import { AbaterDto, AcertarDto, ConferirDto, DesfazerAbateDto, FotoDto, RespostaDeleDto, SoAVersaoDto } from '../dto/entregas.dto';
import { CABE_NO_PDF, MAXIMO_DAS_FOTOS, type FotoAberta } from '../envio/entrega.service';
import { lerEnvio } from '../envio/envio.banco';
import { envioNaTela } from '../envio/envio.telas';
import { mediaDaSemana, usoPorDia } from '../quanto-pedir';
import { asOutrasDaEntrega, cabeNaOutra, comOQueElaDisse, jaDisse, sobreOQue, type OQueElaDisse } from './conferencia';
import { aberta, parteQueChegou, porOrdem, respostaQueVale } from './diferenca';
import { ABATER } from './diferenca.textos';
import {
  gravarAsContas, gravarCobrancas, gravarPasso, gravarPlano, lerCobrancasAbertas, lerDiferencas, lerGuardadas, MOTIVO, type DiferencaLida, type Quais,
} from './diferencas.banco';
import { planejarCobrancas, planejarDiferencas } from './diferencas.plano';
import {
  acoesDaDiferenca, asOutrasDaMensagem, comASituacao, contaNaTela, conversando, esperaDesdeODia, listaNaTela, naGaveta, naLista, perguntaDaValidade, propostaDaValidade,
  respondida, SO_DO_PRESIDENTE, vazioPorExtenso, type Acao, type ContaParaAbater, type ContasDoAbate, type DiferencaNaGaveta, type DiferencaNaLista,
  type ListaDeDiferencas, type Vista,
} from './diferencas.telas';
import { DIAS_PARA_NASCER, lerEntregas, lerLinhasRecebidas, lerQuantoChegou, lerQuemConferiu } from './entregas.leitura';
import { daCobranca, type DaCobranca } from './mensagens-da-entrega';
import { naoAcheiADiferenca } from './recusas';

/** Por quantos dias a acertada ainda aparece na lista. */
const DIAS_NA_LISTA = 90;
/** Quantas entregas a frase da lista vazia olha. */
const ULTIMAS = 6;
/** Cada preço do recebimento se arredonda sozinho: a soma pode diferir da conta por isto. */
const FOLGA_CENTAVOS = 2;

export type Achada = { v: Vista; loja: Loja };
export type DiferencaDoFornecedor = Pick<DiferencaNaLista, 'id' | 'titulo' | 'produto' | 'dia' | 'selo' | 'tom'>;
/** O que o passo fez, para a auditoria: sem valor em R$, que nem todos que a leem podem ver. */
type Feito = { acao: string; detalhe?: Record<string, unknown>; financeiro?: boolean };
type Passo = {
  acao: Acao;
  /** O mesmo toque de novo: já está feito, e nada se grava outra vez. */
  jaEsta: (v: Vista, ex: Executor) => boolean | Promise<boolean>;
  /** Dentro da transação, com a diferença travada. */
  faz: (tx: any, v: Vista, loja: Loja) => Promise<Feito>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** Ele confirmou o valor de antes: com outro, a confirmação é outra. Quem lê a frase de baixo já sabe disso antes de mudar. */
const SEM_A_RESPOSTA = sql`resposta_diz = null, resposta_texto = null, resposta_dia = null, resposta_lida_em = null, resposta_por = null, resposta_de = null`;

/** O que a pessoa olhava não é mais o que vale. A gaveta de agora se monta depois do rollback: dentro dele, ela contaria o que se desfez. */
class MudouNoMeio extends Error {
  constructor(readonly code: 'DIFERENCA_MUDOU' | 'NAO_CABE') {
    super(code);
  }
}
function exigirQueCabe(v: Vista, u: AuthUser, versao: number, acao: Acao): void {
  if (v.versao !== versao) throw new MudouNoMeio('DIFERENCA_MUDOU');
  if (!acoesDaDiferenca(v, u).includes(acao)) throw new MudouNoMeio('NAO_CABE');
}

/**
 * O QUE CHEGOU DIFERENTE DO PEDIDO (CF-10 e CF-11). A diferença nasce sozinha do recebimento de sempre, a cobrança dela é um rascunho numerado que
 * só sai com o "enviar" e o PIN do presidente (`EnviosService`), e o crédito só abate a conta com a confirmação escrita dele guardada.
 *
 * Quem olha a lista refaz a conta da loja: o recebimento corrigido em Movimentações muda ou tira a diferença que ninguém cobrou ainda. A que já
 * foi cobrada fica como o fornecedor a leu, e a tela diz o que mudou depois. Tudo se grava na vez da loja, a mesma do envio.
 */
@Injectable()
export class DiferencasService {
  private readonly log = new Logger('DiferencasDaEntrega');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pin: ComprasPinService,
    private readonly midia: MidiaService,
    /** Só na nuvem, e só vale com a conferência de contas ligada. */
    @Optional() private readonly contas?: AbatimentoDaContaService,
  ) {}

  // ─── Olhar ─────────────────────────────────────────────────────────────────

  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDeDiferencas> {
    exigirLigada();
    const lojas = await exigirLojas(this.db, u, unidade);
    await this.porEmDia(u.tenantId, lojas, agora);
    const { cobrarDeCentavos } = await lerAjuste(this.db, u.tenantId);
    const vistas = await this.vistas(this.db, u.tenantId, lojas, { desde: somarDias(agoraNaLoja(lojas[0].fuso, agora).dia, -DIAS_NA_LISTA) });
    const vazio = vistas.some(({ v }) => aberta(v.situacao)) ? null : await this.semNenhumaAberta(u.tenantId, lojas, vistas, agora);
    return listaNaTela(vistas, agora, cobrarDeCentavos, veValores(u), vazio);
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    const loja = await this.achar(u, unidade, id);
    await this.refazerSemDerrubar(u.tenantId, loja, agora);
    return this.gaveta(u, loja, id, agora);
  }

  /** As deste fornecedor, para a gaveta dele em Cadastros. Sem valor: quem edita o cadastro nem sempre vê os valores em R$. */
  async doFornecedor(tenantId: string, lojas: readonly Loja[], fornecedor: string, agora: Date): Promise<DiferencaDoFornecedor[]> {
    const desde = somarDias(agoraNaLoja(lojas[0].fuso, agora).dia, -DIAS_NA_LISTA);
    const { cobrarDeCentavos } = await lerAjuste(this.db, tenantId);
    return (await this.vistas(this.db, tenantId, lojas, { desde, fornecedor }))
      .filter(({ v }) => v.acertada?.como !== 'so_o_que_chegou')
      .map(({ v, loja }) => naLista(v, loja, agora, cobrarDeCentavos, false))
      .sort(porOrdem)
      .map(({ id, titulo, produto, dia, selo, tom }) => ({ id, titulo, produto, dia, selo, tom }));
  }

  /** As abertas destas lojas com a conta de agora. É para os avisos: não há pessoa pedindo, e quem os entrega só os leva ao presidente. */
  async paraAvisar(tenantId: string, lojas: readonly Loja[], agora = new Date()): Promise<Achada[]> {
    exigirLigada();
    await this.porEmDia(tenantId, lojas, agora);
    return this.vistas(this.db, tenantId, lojas, { desde: null });
  }

  // ─── Refazer a conta da loja ───────────────────────────────────────────────

  /** As lojas à vista com a conta de agora. A que não se refaz fica como estava, e quem olha não deixa de ver. */
  async porEmDia(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<void> {
    for (const loja of lojas) await this.refazerSemDerrubar(tenantId, loja, agora);
  }

  /** O que nasce, muda e some, e as cobranças prontas com isso. Sem nada a mudar, só lê e não segura ninguém. Verdadeiro: mudou. */
  async refazer(tenantId: string, loja: Loja, agora: Date): Promise<boolean> {
    if (!(await this.passada(this.db, tenantId, loja, agora, false))) return false;
    await naVezDaLoja(this.db, loja.id, (tx) => this.passada(tx, tenantId, loja, agora, true));
    return true;
  }
  /** O mesmo, para quem já está na vez da loja (o envio). */
  atualizar(tx: Executor, tenantId: string, loja: Loja, agora: Date): Promise<boolean> {
    return this.passada(tx, tenantId, loja, agora, true);
  }

  private async passada(ex: Executor, tenantId: string, loja: Loja, agora: Date, grava: boolean): Promise<boolean> {
    const desde = somarDias(agoraNaLoja(loja.fuso, agora).dia, -DIAS_PARA_NASCER);
    const guardadas = await lerGuardadas(ex, tenantId, loja.id, desde);
    const recebidas = await lerLinhasRecebidas(ex, tenantId, loja, { desde, so: guardadas.map((g) => g.linhaId) });
    const plano = planejarDiferencas(recebidas, guardadas);
    const muda = Object.values(plano).some((parte) => parte.length > 0);
    if (muda && !grava) return true;
    if (muda) await gravarPlano(ex, tenantId, loja.id, plano, await lerQuemConferiu(ex, tenantId, plano.nascem), agora);

    const { cobrarDeCentavos } = await lerAjuste(ex, tenantId);
    const abertas = (await this.vistas(ex, tenantId, [loja], { desde: null })).map(({ v }) => v);
    const cobrancas = planejarCobrancas(abertas, await lerCobrancasAbertas(ex, tenantId, loja.id), cobrarDeCentavos);
    if (!cobrancas.gravar.length && !cobrancas.fechar.length) return muda;
    if (grava) await gravarCobrancas(ex, tenantId, loja.id, cobrancas, agora);
    return true;
  }

  /** A lista e a gaveta mostram o que está gravado mesmo quando a conta de agora não saiu. */
  private async refazerSemDerrubar(tenantId: string, loja: Loja, agora: Date): Promise<void> {
    try {
      await this.refazer(tenantId, loja, agora);
    } catch (e) {
      this.log.warn(`as diferenças da loja ${loja.id} não se refizeram: ${semOsDados(e)}`);
    }
  }

  // ─── O que a pessoa diz ────────────────────────────────────────────────────

  /** Quanto a nota cobrou, quantas não servem, o preço ou de quem veio: uma pergunta por vez. */
  async conferir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    const { versao, paraTodas, ...d } = lerPelaPorta(ConferirDto, corpo);
    const dito: OQueElaDisse = d;
    const sobre = sobreOQue(dito);
    if (paraTodas && !dito.notaIgual) throw recusa('Só a resposta igual para todas vale para as outras desta entrega.', 'SO_ESTA');
    if (dito.preco) exigirValores(u);
    if (dito.fornecedorId) await this.exigirFornecedor(u.tenantId, dito.fornecedorId);
    return this.passo(u, unidade, id, versao, agora, {
      acao: 'conferir',
      jaEsta: (v) => jaDisse(v, dito),
      faz: async (tx, v, loja) => {
        const outras = paraTodas
          ? asOutrasDaEntrega(v, (await this.vistas(tx, u.tenantId, [loja], { desde: null }, true)).map((o) => o.v)).filter((o) => cabeNaOutra(o, dito.notaIgual as 'pedido' | 'chegou'))
          : [];
        await gravarAsContas(tx, u.tenantId, [v, ...outras].map((o) => comOQueElaDisse(o, dito)), agora);
        const confirmou = respondida(v);
        if (confirmou) await gravarPasso(tx, u.tenantId, [id], SEM_A_RESPOSTA, agora);
        return { acao: 'conferiu_diferenca', detalhe: { sobre, quantas: 1 + outras.length, ...(confirmou ? { pedeAConfirmacaoDeNovo: true } : {}) } };
      },
    });
  }

  async porFoto(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(FotoDto, corpo);
    if (!ehFotoDaEmpresa(d.foto, u.tenantId)) throw recusa('Esta foto não foi enviada pelo Regem. Tire ou escolha outra.', 'FOTO_INVALIDA');
    return this.passo(u, unidade, id, d.versao, agora, {
      acao: 'foto',
      jaEsta: (v) => v.fotoDita && v.fotoRef === d.foto,
      faz: async (tx, v) => {
        await gravarPasso(tx, u.tenantId, [id], sql`foto_ref = ${d.foto}, foto_dita = true`, agora);
        return { acao: 'pos_foto_na_diferenca', detalhe: { trocou: !!v.fotoRef } };
      },
    });
  }

  /** "Eu falo com ele": a pessoa cobra por fora, e na próxima entrega o Regem pergunta se o crédito veio. */
  falo(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    return this.passoSimples(u, unidade, id, corpo, agora, {
      acao: 'falar',
      jaEsta: conversando,
      faz: async (tx) => {
        await gravarPasso(tx, u.tenantId, [id], sql`falou_em = ${agora.toISOString()}::timestamptz, falou_por = ${u.colaboradorId ?? null}::uuid`, agora);
        return { acao: 'ficou_de_falar_com_fornecedor' };
      },
    });
  }

  /** O que a resposta dele vale: a que chegou ao Regem, ou a que a pessoa colou. É esta leitura que deixa abater a conta. */
  async responder(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    exigirPresidente(u);
    const d = lerPelaPorta(RespostaDeleDto, corpo);
    const colada = d.texto === undefined ? null : { texto: d.texto.trim(), dia: d.dia };
    if ((d.em === undefined) === (colada === null) || (d.em !== undefined && d.dia !== undefined))
      throw recusa('Escolha a resposta que chegou, ou cole o que ele escreveu e diga o dia.', 'DIGA_A_RESPOSTA');
    if (colada && colada.texto.length < 3) throw recusa('Cole o que ele escreveu.', 'DIGA_A_RESPOSTA');

    return this.passo(u, unidade, id, d.versao, agora, {
      acao: 'ler_a_resposta',
      jaEsta: (v) => !!respostaQueVale(v) && v.resposta?.diz === d.diz && v.resposta.texto === (colada?.texto ?? v.envio?.respostas.find((r) => r.em === d.em)?.texto),
      faz: async (tx, v, loja) => {
        const dela = colada ? { ...colada, dia: this.diaDaResposta(colada.dia, v, loja, agora) } : this.aQueChegou(v, d.em as string, loja);
        const outras = d.paraTodas ? asOutrasDaMensagem(v, (await this.vistas(tx, u.tenantId, [loja], { desde: null }, true)).map((o) => o.v)) : [];
        await gravarPasso(
          tx, u.tenantId, [id, ...outras.map((o) => o.id)],
          sql`resposta_diz = ${d.diz}, resposta_texto = ${dela.texto}, resposta_dia = ${dela.dia}::date, resposta_lida_em = ${agora.toISOString()}::timestamptz,
              resposta_por = ${u.colaboradorId ?? null}::uuid, resposta_de = ${colada ? 'colada' : 'envio'}`,
          agora,
        );
        return { acao: 'leu_resposta_do_fornecedor', detalhe: { diz: d.diz, colada: !!colada, quantas: 1 + outras.length } };
      },
    });
  }

  /** "Já acertei": o crédito veio de outro jeito, ou a pessoa desistiu dele. */
  async acertar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    exigirPresidente(u);
    const d = lerPelaPorta(AcertarDto, corpo);
    return this.passo(u, unidade, id, d.versao, agora, {
      acao: 'acertar',
      jaEsta: (v) => v.acertada?.como === 'pessoa',
      faz: async (tx) => {
        await gravarPasso(
          tx, u.tenantId, [id],
          sql`acertada_em = ${agora.toISOString()}::timestamptz, acertada_por = ${u.colaboradorId ?? null}::uuid, acertada_como = 'pessoa', acertada_texto = ${d.texto?.trim() || null}`,
          agora,
        );
        return { acao: 'acertou_diferenca' };
      },
    });
  }

  reabrir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    return this.passoSimples(u, unidade, id, corpo, agora, {
      acao: 'reabrir',
      jaEsta: (v) => !v.acertada,
      faz: async (tx) => {
        await gravarPasso(tx, u.tenantId, [id], sql`acertada_em = null, acertada_por = null, acertada_como = null, acertada_texto = null`, agora);
        return { acao: 'reabriu_diferenca' };
      },
    });
  }

  // ─── Abater na conta dele ──────────────────────────────────────────────────

  /**
   * O crédito que ele confirmou por escrito sai da conta que a pessoa escolheu, com o PIN. Muda só o valor a pagar aqui: nada é pago, e nada é dito
   * ao fornecedor. Tudo o que impede vem antes do PIN, e se confere de novo com a conta travada.
   */
  async abater(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    exigirPresidente(u);
    const d = lerPelaPorta(AbaterDto, corpo);
    const contas = this.exigirContas();
    const { tenantId } = u;
    const loja = await this.achar(u, unidade, id);
    // A conta sem a conferência ganha a linha dela na hora de abater: o mesmo toque, ou o do outro aparelho, a encontra pelo outro id.
    const jaEsta = async (v: Vista, ex: Executor): Promise<boolean> =>
      v.acertada?.como === 'abatida' && !!v.abate && [d.contaId, await contas.qualE(ex, tenantId, d.contaId)].includes(v.abate.contaId);
    const oAbate = (ex: Executor, v: Vista): Abater => ({
      ...daEntrega(v), id: d.contaId, versao: d.contaVersao, creditoCentavos: v.valorCentavos as number,
      porQueNao: (c) => this.semFolga(ex, tenantId, loja, v, c), detalhe: { diferenca: id, motivo: MOTIVO[v.motivo], entrega: v.dia, nota: v.notaRef },
    });

    const jaFeito = await this.antesDoPin(u, loja, id, d.versao, agora, 'abater', jaEsta, (v) => contas.exigirQueServe(this.db, tenantId, oAbate(this.db, v)));
    if (!jaFeito) await this.comPin(u, d.pin, 'Para abater na conta, digite o seu PIN de aprovação.');
    return this.passo(u, unidade, id, d.versao, agora, {
      acao: 'abater',
      jaEsta,
      faz: async (tx, v) => {
        const { contaId } = await contas.abater(tx, quemFaz(u), oAbate(tx, v));
        await gravarPasso(
          tx, tenantId, [id],
          sql`conta_id = ${contaId}::uuid, abatido_centavos = ${v.valorCentavos}::bigint, acertada_em = ${agora.toISOString()}::timestamptz,
              acertada_por = ${u.colaboradorId ?? null}::uuid, acertada_como = 'abatida', acertada_texto = null`,
          agora,
        );
        return { acao: 'abateu_credito_na_conta', detalhe: { conta: contaId }, financeiro: true };
      },
    });
  }

  /** O valor volta para a conta, e a diferença volta a esperar o desconto. */
  async desfazerAbate(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<DiferencaNaGaveta> {
    exigirLigada();
    exigirPresidente(u);
    const d = lerPelaPorta(DesfazerAbateDto, corpo);
    const contas = this.exigirContas();
    const loja = await this.achar(u, unidade, id);
    const jaEsta = (v: Vista): boolean => !v.abate && !v.acertada;
    const jaFeito = await this.antesDoPin(u, loja, id, d.versao, agora, 'desfazer', jaEsta, (v) => contas.exigirQueVolta(this.db, u.tenantId, (v.abate as { contaId: string }).contaId));
    if (!jaFeito) await this.comPin(u, d.pin, 'Para desfazer, digite o seu PIN de aprovação.');
    return this.passo(u, unidade, id, d.versao, agora, {
      acao: 'desfazer',
      jaEsta,
      faz: async (tx, v) => {
        const { contaId, centavos } = v.abate as { contaId: string; centavos: number };
        const voltou = await contas.desfazer(tx, quemFaz(u), { contaId, creditoCentavos: centavos, detalhe: { diferenca: id, motivo: MOTIVO[v.motivo], entrega: v.dia, nota: v.notaRef } });
        await gravarPasso(
          tx, u.tenantId, [id],
          sql`conta_id = null, abatido_centavos = null, acertada_em = null, acertada_por = null, acertada_como = null, acertada_texto = null`,
          agora,
        );
        return { acao: 'desfez_abatimento_na_conta', detalhe: { conta: contaId, voltou: !!voltou }, financeiro: true };
      },
    });
  }

  // ─── Para a mensagem ao fornecedor ─────────────────────────────────────────

  /** O que esta cobrança leva agora. */
  async paraCobrar(ex: Executor, tenantId: string, loja: Loja, rascunhoId: string): Promise<DaCobranca[]> {
    return (await this.vistas(ex, tenantId, [loja], { rascunho: rascunhoId })).map(({ v }) => daCobranca(v));
  }

  /** As fotos da conferência, abertas fora de toda transação (V167). A que não abre segura a mensagem: o texto diz que ela vai junto. */
  async abrirFotos(tenantId: string, fotos: readonly { ref: string; titulo: string }[], emPdf: boolean): Promise<FotoAberta[]> {
    const abertas: FotoAberta[] = [];
    let soma = 0;
    for (const [i, { ref, titulo }] of fotos.entries()) {
      const a = await this.midia.abrirDaEmpresa(tenantId, ref, MAXIMO_DAS_FOTOS).catch((e) => {
        this.log.warn(`a foto de uma cobrança não abriu: ${semOsDados(e)}`);
        return null;
      });
      if (!a || (emPdf && !CABE_NO_PDF.includes(a.mime)))
        throw conflito(`A foto de ${titulo} não abriu. Abra a diferença, troque a foto e mande de novo.`, 'FOTO_NAO_ABRIU');
      soma += a.buffer.length;
      if (soma > MAXIMO_DAS_FOTOS) throw conflito('As fotos desta cobrança são grandes demais para uma mensagem. Troque por fotos menores.', 'FOTOS_DEMAIS');
      abertas.push({ titulo, nome: `conferencia-${i + 1}.${a.mime.split('/')[1].replace('jpeg', 'jpg')}`, mime: a.mime, conteudo: a.buffer });
    }
    return abertas;
  }

  // ─── As peças ──────────────────────────────────────────────────────────────

  /** A loja da diferença, se a pessoa a vê. */
  private async achar(u: AuthUser, unidade: string | null, id: string): Promise<Loja> {
    const lojas = await exigirLojas(this.db, u, unidade);
    const [d] = UUID.test(id)
      ? linhas(await this.db.execute(sql`select unidade_id::text as loja from compra_diferenca where tenant_id = ${u.tenantId}::uuid and id = ${id}::uuid`))
      : [];
    const loja = d && lojas.find((l) => l.id === d.loja);
    if (!loja) throw naoAcheiADiferenca();
    return loja;
  }

  /** As diferenças com a situação de agora. A entrega seguinte só se procura para quem prometeu, ou para quem a loja ficou de cobrar por fora. */
  private async vistas(ex: Executor, tenantId: string, lojas: readonly Loja[], quais: Quais, travar = false): Promise<Achada[]> {
    const daLoja = new Map(lojas.map((l) => [l.id, l]));
    const lidas = await lerDiferencas(ex, tenantId, lojas.map((l) => l.id), quais, travar);
    const esperam = lidas.flatMap((d) => {
      const desde = d.fornecedorId && !d.acertada ? esperaDesdeODia(d, (daLoja.get(d.lojaId) as Loja).fuso) : null;
      return desde ? [{ desde, fornecedor: d.fornecedorId as string }] : [];
    });
    const entregas = esperam.length
      ? await lerEntregas(ex, tenantId, lojas, { desde: esperam.map((e) => e.desde).sort()[0], fornecedores: [...new Set(esperam.map((e) => e.fornecedor))] })
      : [];
    return lidas.map((d) => {
      const loja = daLoja.get(d.lojaId) as Loja;
      return { v: comASituacao(d, loja.fuso, entregas), loja };
    });
  }

  private async semNenhumaAberta(tenantId: string, lojas: readonly Loja[], vistas: readonly Achada[], agora: Date): Promise<string> {
    const entregas = (await lerEntregas(this.db, tenantId, lojas, { desde: somarDias(agoraNaLoja(lojas[0].fuso, agora).dia, -DIAS_PARA_NASCER) })).slice(-ULTIMAS);
    const teve = (e: (typeof entregas)[number]): boolean =>
      vistas.some(({ v }) => v.origem === e.origem && v.documentoId === e.documentoId && v.acertada?.como !== 'so_o_que_chegou');
    return vazioPorExtenso(entregas.length, entregas.filter(teve).length);
  }

  /** Sempre fora da transação: a conta do uso e a das contas a pagar não precisam segurar a loja. */
  private async gaveta(u: AuthUser, loja: Loja, id: string, agora: Date): Promise<DiferencaNaGaveta> {
    const { tenantId } = u;
    const ajuste = await lerAjuste(this.db, tenantId);
    const abertas = (await this.vistas(this.db, tenantId, [loja], { desde: null })).map((o) => o.v);
    const v = abertas.find((a) => a.id === id) ?? (await this.vistas(this.db, tenantId, [loja], { id }))[0]?.v;
    if (!v) throw naoAcheiADiferenca();
    const envio = v.envio && (await lerEnvio(this.db, tenantId, v.envio.id));
    return naGaveta(v, u, {
      loja, agora, minimo: ajuste.cobrarDeCentavos,
      outrasDaEntrega: asOutrasDaEntrega(v, abertas).length,
      outrasNaMensagem: abertas.filter((o) => o.id !== v.id && !!v.rascunho && o.rascunho?.id === v.rascunho.id).length,
      outrasDaResposta: asOutrasDaMensagem(v, abertas).length,
      proposta: perguntaDaValidade(v) ? propostaDaValidade(v, await this.usaPorDia(tenantId, loja, v.itemId, ajuste.janelaSemanas, agora)) : null,
      envio: envio ? envioNaTela(envio, loja, agora, veValores(u)) : null,
      contas: acoesDaDiferenca(v, u).includes('abater') ? await this.contasDoAbate(tenantId, loja, v, agora) : null,
    });
  }

  private async usaPorDia(tenantId: string, loja: Loja, item: string, semanas: number, agora: Date): Promise<number | null> {
    const hoje = agoraNaLoja(loja.fuso, agora).dia;
    const lido = (await lerUso(this.db, tenantId, loja, { hoje, semanas, eventos: [], item })).get(item);
    const uso = lido ? usoPorDia(lido, { hoje, semanas, comEvento: new Set() }) : null;
    return uso ? mediaDaSemana(uso) : null;
  }

  /** Em quais contas dele o crédito pode entrar, com o que cada uma vale e o que fica. */
  private async contasDoAbate(tenantId: string, loja: Loja, v: Vista, agora: Date): Promise<ContasDoAbate> {
    const credito = v.valorCentavos as number;
    if (!this.contas || !contasConferidasLigada()) return { aviso: ABATER.semAConferencia(credito), itens: [] };
    const hoje = agoraNaLoja(loja.fuso, agora).dia;
    const itens: ContaParaAbater[] = [];
    for (const c of await this.contas.doFornecedor(this.db, tenantId, daEntrega(v)))
      itens.push(contaNaTela(c, credito, hoje, porQueNaoAbate(c, credito) ?? (await this.semFolga(this.db, tenantId, loja, v, c))));
    return { aviso: itens.length ? null : ABATER.nenhuma, itens };
  }

  /**
   * A conta que nasceu deste recebimento já vem pelo que CHEGOU: o que faltou nunca esteve nela, e descontar outra vez pagaria a menos do que se
   * deve. Nela só se abate o que chegou e não serve, ou o que alguém pôs a mais (o boleto dele, com o valor cheio).
   */
  private async semFolga(ex: Executor, tenantId: string, loja: Loja, v: Vista, c: ContaDoFornecedor): Promise<string | null> {
    if (!c.desta) return null;
    const { documento, fornecedorId } = daEntrega(v);
    const chegou = await lerQuantoChegou(ex, tenantId, loja, { origem: documento.origem, documentoId: documento.id, fornecedorId });
    const daMesma = (o: DiferencaLida): boolean => o.origem === v.origem && o.documentoId === v.documentoId && o.fornecedorId === v.fornecedorId;
    const outras = c.contaId ? (await lerDiferencas(ex, tenantId, [loja.id], { conta: c.contaId })).filter((o) => o.id !== v.id) : [];
    const jaSaiu = outras.reduce((s, o) => s + (daMesma(o) ? parteQueChegou(o) : (o.abate?.centavos ?? 0)), 0);
    const folga = (c.valorCentavos ?? 0) + jaSaiu - chegou + parteQueChegou(v);
    return folga + FOLGA_CENTAVOS >= (v.valorCentavos as number) ? null : ABATER.jaPeloQueChegou;
  }

  private exigirContas(): AbatimentoDaContaService {
    if (!this.contas || !contasConferidasLigada())
      throw conflito('A conferência das contas a pagar não está ligada. Ajuste a conta em Financeiro › Contas a pagar e marque "Já acertei".', 'CONTAS_DESLIGADAS');
    return this.contas;
  }

  /** O que impede vem antes do PIN: a tentativa só se gasta com o resto certo. Verdadeiro: este toque já tinha chegado. */
  private async antesDoPin(
    u: AuthUser, loja: Loja, id: string, versao: number, agora: Date, acao: Acao, jaEsta: Passo['jaEsta'], confere: (v: Vista) => Promise<unknown>,
  ): Promise<boolean> {
    return this.comAGavetaDeAgora(u, loja, id, agora, async () => {
      await this.refazer(u.tenantId, loja, agora);
      const [achada] = await this.vistas(this.db, u.tenantId, [loja], { id });
      if (!achada) throw naoAcheiADiferenca();
      if (await jaEsta(achada.v, this.db)) return true;
      exigirQueCabe(achada.v, u, versao, acao);
      await confere(achada.v);
      return false;
    });
  }
  private async comPin(u: AuthUser, pin: string | undefined, porque: string): Promise<void> {
    if (!pin) throw faltaPin(porque);
    await this.pin.conferir(u, 'abater', pin, ['presidente']);
  }

  private async exigirFornecedor(tenantId: string, id: string): Promise<void> {
    const [f] = linhas(await this.db.execute(sql`select 1 from fornecedor where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`));
    if (!f) throw recusa('Este fornecedor não está no cadastro.', 'FORNECEDOR_FORA');
  }

  /** A resposta que chegou ao Regem, como ele a escreveu. */
  private aQueChegou(v: Vista, em: string, loja: Loja): { texto: string; dia: string } {
    const r = v.envio?.respostas.find((x) => x.em === em);
    if (!r) throw conflito('Esta resposta não é a desta mensagem. Abra de novo e escolha.', 'RESPOSTA_NAO_ENCONTRADA');
    return { texto: r.texto, dia: agoraNaLoja(loja.fuso, new Date(r.em)).dia };
  }
  private diaDaResposta(dia: string | undefined, v: Vista, loja: Loja, agora: Date): string {
    if (!ehDia(dia) || dia < v.dia || dia > agoraNaLoja(loja.fuso, agora).dia)
      throw recusa('Diga o dia em que ele escreveu: depois da entrega, e até hoje.', 'DIA_DA_RESPOSTA');
    return dia;
  }

  private async passoSimples(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora: Date, p: Passo): Promise<DiferencaNaGaveta> {
    exigirLigada();
    if (SO_DO_PRESIDENTE.includes(p.acao)) exigirPresidente(u);
    return this.passo(u, unidade, id, lerPelaPorta(SoAVersaoDto, corpo).versao, agora, p);
  }

  /**
   * Um passo da pessoa, na vez da loja: a conta se refaz antes, a versão e a ação se conferem com a linha travada, e a conta se refaz depois,
   * porque o que ela fez muda a cobrança. O toque repetido devolve no que deu o primeiro.
   */
  private async passo(u: AuthUser, unidade: string | null, id: string, versao: number, agora: Date, p: Passo): Promise<DiferencaNaGaveta> {
    if (SO_DO_PRESIDENTE.includes(p.acao)) exigirPresidente(u);
    const { tenantId } = u;
    const loja = await this.achar(u, unidade, id);
    const feito = await this.comAGavetaDeAgora(u, loja, id, agora, () =>
      naVezDaLoja(this.db, loja.id, async (tx) => {
        await this.passada(tx, tenantId, loja, agora, true);
        const [achada] = await this.vistas(tx, tenantId, [loja], { id }, true);
        if (!achada) throw naoAcheiADiferenca();
        const { v } = achada;
        if (await p.jaEsta(v, tx)) return null;
        exigirQueCabe(v, u, versao, p.acao);
        const f = await p.faz(tx, v, loja);
        await this.passada(tx, tenantId, loja, agora, true);
        return { f, v };
      }),
    );
    if (feito) {
      const { f, v } = feito;
      const detalhe = { fornecedor: v.fornecedor?.nome ?? null, motivo: MOTIVO[v.motivo], ...f.detalhe };
      await this.auditoria.registrar({ ...naAuditoria(u, f.acao, detalhe, 'compra_diferenca', id, loja.id), ...(f.financeiro ? { tipo: 'financeiro' } : {}) });
    }
    return this.gaveta(u, loja, id, agora);
  }

  /** A recusa de quem olhava uma tela velha leva a de agora: a pessoa confere e decide sem abrir de novo. */
  private async comAGavetaDeAgora<T>(u: AuthUser, loja: Loja, id: string, agora: Date, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof MudouNoMeio)) throw e;
      await this.refazerSemDerrubar(u.tenantId, loja, agora);
      const diferenca = await this.gaveta(u, loja, id, agora);
      throw conflito(
        e.code === 'NAO_CABE' ? 'Isto não cabe mais nesta diferença. Confira a situação de agora.' : 'Esta diferença mudou enquanto você olhava. Confira de novo.',
        e.code, { diferenca },
      );
    }
  }
}

/** De quem, em qual loja e de que recebimento. Só se chama com o fornecedor dito: sem ele, não há o que abater. */
const daEntrega = (v: Vista): DeQuemEOnde => ({ lojaId: v.lojaId, fornecedorId: v.fornecedorId as string, documento: { origem: v.origem, id: v.documentoId } });
