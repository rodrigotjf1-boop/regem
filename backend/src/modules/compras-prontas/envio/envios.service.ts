import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { chaveTelefone } from '../../../common/telefone-chave';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { lerAjuste } from '../compras-ajustes.service';
import {
  agoraNaLoja, conflito, ehPresidente, exigirLigada, exigirValores, lojasVisiveis, naAuditoria, naoAchei, naVezDaLoja, podeMandar, proibido, recusa, semOsDados,
  UUID, veValores, type Executor, type Loja,
} from '../compras-prontas.comum';
import { ComprasPinService, faltaPin } from '../compras-pin.service';
import { lerCotacoes, type TextoDaCotacao } from '../cotacao/cotacao.banco';
import { porQueFechou } from '../cotacao/cotacao.textos';
import { MandarDto, PedirDto, PreviaDto, ResolverDto, RespostaDto } from '../dto/envio.dto';
import { fecharRecado, gravarRecado, lerOutroRascunho, type OutroRascunho } from '../entregas/diferencas.banco';
import { DiferencasService } from '../entregas/diferencas.service';
import { avisoDaTroca, type AvisoDaTroca } from '../entregas/fornecedor.textos';
import { mensagemDaCobranca, mensagemDoRecado } from '../entregas/mensagens-da-entrega';
import { exigirAberta } from '../entregas/recusas';
import { escolhaAMarca, mudouDesdeAConta, oQueVai, semItens, type MarcaEscolhida } from '../pedido-que-vai';
import { quandoNaLoja, type PedidoNaGaveta } from '../pedidos-prontos.telas';
import { PedidosProntosService } from '../pedidos-prontos.service';
import { gravarMarcas, gravarQuemPediu, quemE, type RascunhoLido } from '../rascunhos.banco';
import { lerCanais, lerVias } from './canais';
import { DesfechoService } from './desfecho.service';
import { EntregaService, type Entregue, type FotoAberta, type ParaEntregar } from './entrega.service';
import { DE_PE, digitouEnviar, porOndeVai, situacaoDoEnvio } from './envio';
import { anotarResposta, lerEnvio, lerPelosNumeros, lerTentativa, lerUltimos, reservar, type EnvioLido, type QuemRecebe, type RascunhoAchado } from './envio.banco';
import { envioNaTela, previaNaTela, type EnvioNaTela, type PreviaDoEnvio } from './envio.telas';
import { conferiuQueNaoChegou, fraseDeEnviar, porQueNaoManda } from './envio.textos';
import { lerQuemPede, mensagemDaCotacao, mensagemDoPedido, type Mensagem, type TipoDaMensagem } from './mensagens';
import { modeloDaMensagem } from './modelo-do-pedido';
import { lerOQueSai, type OQueSai, type Sai } from './o-que-sai.leitura';
import { lerPropostaConfirmada } from './proposta-do-mister';

/** O que a pessoa escolheu, e (ao mandar) a versão que ela viu. */
type Pedido = { id: string; versao?: number; marcas?: MarcaEscolhida[] };
/** De onde são: a loja, o número de cada um e, dos textos de uma cotação, qual é ela. `outro`: a cobrança de uma diferença, ou um recado. */
type DeOnde = { loja: Loja; numeros: number[]; cotacaoId: string | null; outro: OutroRascunho['tipo'] | null; recado?: OutroRascunho['recado'] };

/** No que deu: a tela mostra cada mensagem com a situação dela. `repetido`: este toque já tinha chegado, e nada foi mandado de novo. */
export type Mandado = { repetido: boolean; envios: EnvioNaTela[]; avisos: string[] };
/** O mesmo, para a conversa do Mister: até quando se espera a resposta ("hoje, às 15:00") e se alguma foi por e-mail, onde o Regem não a lê. */
export type MandadoPeloMister = Mandado & { responderAte: string | null; porEmail: boolean };

const PEDE_O_PIN = 'Este envio pede o seu PIN de aprovação.';
const QUEM_MANDA = 'Quem manda mensagem a fornecedor é o presidente, ou o gerente que cria pedidos no Estoque.';
const NA_AUDITORIA: Readonly<Record<TipoDaMensagem, string>> = {
  pedido: 'mandou_pedido_ao_fornecedor', cotacao: 'mandou_cotacao', cobranca: 'mandou_cobranca_ao_fornecedor', licenca: 'mandou_recado_ao_fornecedor',
};

/** Chegou mercadoria, ou alguém pediu por outro caminho. A conta se refaz fora da vez da loja: dentro dela, esperaria por si mesma. */
class MudouPorFora extends Error {
  constructor(readonly id: string) {
    super('o pedido mudou por fora');
  }
}

/**
 * MANDAR AO FORNECEDOR PELO REGEM (CF-2, CF-3 e CF-4). A pessoa digita "enviar" e o número; acima do teto do dia, com o fornecedor novo ou
 * com o contato que mudou, também o PIN de aprovação.
 *
 * A ordem: o que ela viu, se já foi, o que impede, o teto, o PIN e a RESERVA do envio, com a loja travada; a rede vem depois do commit
 * (V167), e no que deu entra em seguida. Dois toques, dois aparelhos ou a rede repetindo não mandam duas vezes (V141, V149, V151): o
 * segundo recebe no que deu o primeiro. Resposta perdida é "não sei se foi", e nada sai de novo sozinho (V142).
 */
@Injectable()
export class EnviosService {
  private readonly log = new Logger('EnvioAoFornecedor');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pedidos: PedidosProntosService,
    private readonly entrega: EntregaService,
    private readonly desfecho: DesfechoService,
    private readonly pin: ComprasPinService,
    private readonly auditoria: AuditoriaService,
    private readonly diferencas: DiferencasService,
  ) {}

  /** O diálogo "Mandar": para quem vai, por onde, o texto, o valor, o teto e o que ela digita. Nada é gravado. */
  async previa(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<PreviaDoEnvio> {
    exigirLigada();
    const d = lerPelaPorta(PreviaDto, corpo);
    const onde = await this.deOnde(u, unidade, d.itens, agora);
    const { o, rascunhos } = await this.montar(this.db, u, onde, d.itens, agora);
    const plastico = rascunhos.length ? await this.pedidos.avisoDoPlastico(this.db, u.tenantId, onde.loja, rascunhos[0], agora) : null;
    return previaNaTela(o, veValores(u), plastico);
  }

  async mandar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Mandado> {
    exigirLigada();
    return this.fazer(u, unidade, lerPelaPorta(MandarDto, corpo), false, agora);
  }

  /**
   * A mensagem que o Mister mostrou e a pessoa confirmou na conversa, digitando "enviar" e o número (fase F5). A chave, o perfil, a loja e a
   * confirmação se conferem aqui dentro, e não na conversa (V169); o que vai é o que ficou guardado quando ela viu, e o resto do caminho é o
   * da tela. A proposta que passou pelo PIN de aprovação não o pede de novo; a que passou só pela frase, e agora pede o PIN, não vai.
   */
  async mandarPelaProposta(u: AuthUser, propostaId: string, agora = new Date()): Promise<MandadoPeloMister> {
    exigirLigada();
    if (!podeMandar(u)) throw proibido(QUEM_MANDA, 'NAO_MANDA');
    const p = await lerPropostaConfirmada(this.db, u.tenantId, u.colaboradorId, propostaId);
    if (!p) throw conflito('Esta mensagem não está confirmada por você.', 'NAO_CONFIRMADA');
    const loja = (await lojasVisiveis(this.db, u, ehPresidente(u) ? null : (u.unidadeId ?? null))).find((l) => l.id === p.loja);
    if (!loja) throw proibido('Esta mensagem é de uma loja que você não vê.', 'OUTRA_LOJA');
    const feito = await this.fazer(u, p.loja, lerPelaPorta(MandarDto, { enviar: p.frase, itens: p.itens, tentativa: p.tentativa }), p.comPin, agora);
    const foram = (await lerTentativa(this.db, u.tenantId, p.tentativa)).filter((e) => e.situacao === 'mandado');
    const [ate] = foram.flatMap((e) => (e.responderAte && !e.respondidoEm ? [e.responderAte] : [])).sort().reverse();
    return { ...feito, responderAte: ate ? quandoNaLoja(ate, loja, agora) : null, porEmail: foram.some((e) => e.canal === 'email') };
  }

  /** "O 4", dito na conversa: os rascunhos destes números que a pessoa vê, de qualquer tipo. Nada é gravado. */
  async acharPelosNumeros(u: AuthUser, unidade: string | null, numeros: readonly number[]): Promise<RascunhoAchado[]> {
    exigirLigada();
    if (!podeMandar(u)) throw proibido(QUEM_MANDA, 'NAO_MANDA');
    const lojas = await lojasVisiveis(this.db, u, unidade);
    return lerPelosNumeros(this.db, u.tenantId, lojas.map((l) => l.id), numeros);
  }

  /** `comOPin`: o PIN de aprovação já foi conferido na página do Mister. Sem isso, quem confere é aqui. */
  private async fazer(u: AuthUser, unidade: string | null, d: MandarDto, comOPin: boolean, agora: Date): Promise<Mandado> {
    const onde = await this.deOnde(u, unidade, d.itens, agora);
    const { loja, numeros } = onde;
    const naTela = (envios: readonly EnvioLido[]) => envios.map((e) => envioNaTela(e, loja, agora, veValores(u)));

    const antes = await this.jaFoi(this.db, u, loja, d, agora);
    if (antes) return { repetido: true, envios: naTela(antes), avisos: [] };
    if (!digitouEnviar(d.enviar, numeros)) throw recusa(`Para mandar, digite ${fraseDeEnviar(numeros)}.`, 'FRASE_ERRADA');

    const mandados = await this.comAContaDeAgora(u, loja, agora, async () => {
      // Tudo o que impede vem antes do PIN: a tentativa só se gasta com o resto certo. A foto também: a que não abre segura a mensagem.
      const { decisao, saem } = await this.conferir(this.db, u, onde, d.itens, agora);
      const comPin = comOPin || (decisao.quem === 'manda' && decisao.pin);
      const fotos = new Map<string, FotoAberta[]>();
      for (const s of saem)
        if (s.mensagem.fotos?.length) fotos.set(s.mensagem.rascunhoId, await this.diferencas.abrirFotos(u.tenantId, s.mensagem.fotos, s.via?.canal === 'whatsapp'));
      if (comPin && !comOPin) {
        if (!d.pin) throw faltaPin(PEDE_O_PIN);
        await this.pin.conferir(u, 'mandar', d.pin, onde.outro === 'cobranca' ? ['presidente'] : ['presidente', 'gerente']);
      }
      return naVezDaLoja(this.db, loja.id, async (tx) => {
        const chegouAntes = await this.jaFoi(tx, u, loja, d, agora);
        if (chegouAntes) return { repetidos: chegouAntes, novos: [] };
        const o = await this.conferir(tx, u, onde, d.itens, agora, true);
        // Outro pedido saiu enquanto ela digitava, e este passou a pedir o PIN.
        if (o.decisao.quem === 'manda' && o.decisao.pin && !comPin) throw faltaPin(PEDE_O_PIN);
        const novos: { id: string; vai: ParaEntregar }[] = [];
        for (const [i, s] of o.saem.entries())
          novos.push(await this.reservar(tx, u, loja, d.tentativa, s, d.itens[i].texto, o, fotos.get(s.mensagem.rascunhoId) ?? [], agora));
        return { repetidos: null, novos };
      });
    });
    if (mandados.repetidos) return { repetido: true, envios: naTela(mandados.repetidos), avisos: [] };

    const entregues = await this.entrega.entregarTodas(mandados.novos.map((n) => n.vai));
    const avisos = new Set<string>();
    for (const [i, { id }] of mandados.novos.entries()) for (const a of await this.desfecho.aoMandar(u.tenantId, loja, id, entregues[i], agora)) avisos.add(a);
    const envios = await lerTentativa(this.db, u.tenantId, d.tentativa);
    for (const e of envios) await this.anotar(u, NA_AUDITORIA[e.tipo], e, { ...(onde.recado ? { recado: onde.recado } : {}), por: e.canal, situacao: e.situacao });
    return { repetido: false, envios: naTela(envios), avisos: [...avisos] };
  }

  /**
   * O aviso a quem recebia os pedidos até agora (CF-14), logo depois de o contato mudar. É parte da troca, que acabou de pedir o PIN: não passa pelo
   * "enviar" e o número. O contato novo já vale, e nada daqui o desfaz: o que não sai, a pessoa fica sabendo, e liga.
   */
  async avisarOContatoDeAntes(u: AuthUser, loja: Loja, antes: QuemRecebe, agora: Date): Promise<AvisoDaTroca> {
    let deu: Entregue;
    try {
      const { mandarPor } = await lerAjuste(this.db, u.tenantId);
      const canais = await lerCanais(this.db, u);
      const { email, whatsapp, naConversa } = await lerVias(this.db, u.tenantId, canais, antes);
      const { via, impede } = porOndeVai(mandarPor, email, whatsapp);
      if (!via) return avisoDaTroca(impede);
      const de = await lerQuemPede(this.db, u.tenantId, loja.nome);
      const { id, vai } = await naVezDaLoja(this.db, loja.id, async (tx) => {
        await fecharRecado(tx, u.tenantId, loja.id, antes.id, 'contato', agora, quemE(u));
        const novo = await gravarRecado(tx, u.tenantId, loja.id, antes.id, { recado: 'contato' }, agora, quemE(u));
        const mensagem = mensagemDoRecado((await lerOutroRascunho(tx, u.tenantId, [loja.id], novo)) as OutroRascunho, de);
        const sai: Sai = { mensagem, recebe: antes, via, impede: [], naConversa, novo: false, mudou: false };
        return this.reservar(tx, u, loja, randomUUID(), sai, mensagem.texto, { canais }, [], agora);
      });
      [deu] = await this.entrega.entregarTodas([vai]);
      await this.desfecho.aoMandar(u.tenantId, loja, id, deu, agora);
      const e = await lerEnvio(this.db, u.tenantId, id).catch(() => null);
      if (e) await this.anotar(u, NA_AUDITORIA.licenca, e, { recado: 'contato', por: e.canal, situacao: e.situacao });
    } catch (erro) {
      this.log.warn(`o aviso da mudança de contato não saiu: ${semOsDados(erro)}`);
      return avisoDaTroca('nao_saiu');
    }
    return avisoDaTroca(deu.situacao);
  }

  /** "Não sei se foi": a pessoa conferiu com o fornecedor, e diz se ele recebeu. */
  async resolver(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Mandado> {
    exigirLigada();
    const d = lerPelaPorta(ResolverDto, corpo);
    const { e, loja } = await this.acharEnvio(u, unidade, id);
    const deu: Entregue = d.recebeu ? { situacao: 'mandado', provedorId: null } : { situacao: 'nao_saiu', motivo: conferiuQueNaoChegou(u.nome ?? null) };
    const naDuvida = situacaoDoEnvio(e, agora) === 'nao_sei';
    const { andou, avisos } = naDuvida ? await this.desfecho.gravar(u.tenantId, loja, id, deu, ['mandando', 'nao_sei'], agora) : { andou: false, avisos: [] };
    const depois = (await lerEnvio(this.db, u.tenantId, id)) ?? e;
    const envio = envioNaTela(depois, loja, agora, veValores(u));
    if (!andou && depois.situacao !== deu.situacao)
      throw conflito('Já se sabe no que deu esta mensagem. Confira a situação de agora.', 'ENVIO_RESOLVIDO', { envio });
    if (andou) await this.anotar(u, 'conferiu_envio_ao_fornecedor', depois, { recebeu: d.recebeu });
    return { repetido: !andou, envios: [envio], avisos };
  }

  /** "Ele respondeu", por e-mail, por telefone ou no balcão. O que a pessoa cola é dado: aparece como texto e não muda nada (CF-9). */
  async responder(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<EnvioNaTela> {
    exigirLigada();
    const d = lerPelaPorta(RespostaDto, corpo);
    const { e, loja } = await this.acharEnvio(u, unidade, id);
    if (e.situacao !== 'mandado')
      throw conflito('A resposta se marca só na mensagem que foi.', 'ENVIO_NAO_FOI', { envio: envioNaTela(e, loja, agora, veValores(u)) });
    const texto = d.texto?.trim();
    await anotarResposta(this.db, u.tenantId, id, texto ? { id: null, em: agora.toISOString(), texto, quem: u.nome ?? null } : null, agora);
    if (!e.respondidoEm) await this.anotar(u, 'marcou_resposta_do_fornecedor', e, {});
    return envioNaTela((await lerEnvio(this.db, u.tenantId, id)) ?? e, loja, agora, veValores(u));
  }

  /** "Pedir ao presidente": passa do teto, ou quem manda é só ele. O pedido fica esperando, e a lista diz até quando. */
  async pedir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<PedidoNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(PedirDto, corpo);
    const { loja } = await this.pedidos.achar(u, unidade, id);
    const pediu = await this.comAContaDeAgora(u, loja, agora, () =>
      naVezDaLoja(this.db, loja.id, async (tx) => {
        const { o, rascunhos } = await this.montar(tx, u, { loja, numeros: [], cotacaoId: null, outro: null }, [{ id, versao: d.versao }], agora, true);
        if (rascunhos[0].pediu) return null;
        if (o.decisao.quem === 'ninguem') throw proibido(porQueNaoManda(o.decisao) as string, 'NAO_MANDA');
        if (o.decisao.quem === 'manda') throw conflito('Este pedido cabe no teto do dia: você mesmo pode mandar.', 'PODE_MANDAR');
        await gravarQuemPediu(tx, u.tenantId, id, agora, quemE(u));
        return { r: rascunhos[0], porque: o.decisao.porque };
      }),
    );
    if (pediu)
      await this.auditoria.registrar(
        naAuditoria(u, 'pediu_ao_presidente', { numero: pediu.r.numero, fornecedor: pediu.r.fornecedor.nome, porque: pediu.porque }, 'compra_rascunho', id, loja.id),
      );
    return this.pedidos.ver(u, loja.id, id, agora);
  }

  // ─── As peças ──────────────────────────────────────────────────────────────

  /** A loja, se a pessoa a vê, e o número de cada um. O pedido vai um por vez; os textos da mesma cotação, juntos. */
  private async deOnde(u: AuthUser, unidade: string | null, itens: readonly Pedido[], agora: Date): Promise<DeOnde> {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const [c] = await lerCotacoes(this.db, u.tenantId, lojas, { texto: itens[0].id }, agora);
    if (c) {
      // O preço de quem respondeu só existe para quem vê valores: quem não vê também não pergunta.
      exigirValores(u);
      const textos = itens.flatMap((i) => c.textos.find((t) => t.id === i.id) ?? []);
      if (textos.length === itens.length)
        return { loja: lojas.find((l) => l.id === c.loja.id) as Loja, numeros: textos.map((t) => t.numero), cotacaoId: c.id, outro: null };
    }
    const outro = await lerOutroRascunho(this.db, u.tenantId, lojas.map((l) => l.id), itens[0].id);
    if (itens.length > 1) throw recusa(outro ? 'Mande uma mensagem por vez.' : 'Mande um pedido por vez.', 'UM_DE_CADA_VEZ');
    if (outro) {
      const loja = lojas.find((l) => l.id === outro.lojaId) as Loja;
      if (outro.tipo === 'cobranca') {
        exigirValores(u);
        // O recebimento pode ter sido corrigido depois da última vez que alguém olhou: a mensagem sai com a conta de agora.
        await this.diferencas.refazer(u.tenantId, loja, agora);
      }
      return { loja, numeros: [outro.numero], cotacaoId: null, outro: outro.tipo, recado: outro.recado };
    }
    const { loja, r } = await this.pedidos.achar(u, unidade, itens[0].id);
    return { loja, numeros: [r.numero], cotacaoId: null, outro: null };
  }

  /**
   * O mesmo toque de novo (a rede repetiu, a tela se recarregou) devolve no que deu o primeiro. Outro toque, com a mensagem de pé: quem
   * chegou depois vê o que já saiu.
   */
  private async jaFoi(ex: Executor, u: AuthUser, loja: Loja, d: MandarDto, agora: Date): Promise<EnvioLido[] | null> {
    const dela = await lerTentativa(ex, u.tenantId, d.tentativa);
    if (dela.length) {
      const igual = (e: EnvioLido) =>
        e.lojaId === loja.id &&
        d.itens.some((i) => i.id === e.rascunhoId && i.versao === e.versao && i.canal === e.canal && i.para === e.para && i.texto === e.texto);
      if (dela.length === d.itens.length && dela.every(igual)) return dela;
      throw conflito('Este toque já mandou outra mensagem. Feche, abra de novo e confira.', 'TENTATIVA_DIFERENTE');
    }
    await this.exigirQueNaoFoi(ex, u, loja, d.itens, agora);
    return null;
  }

  private async exigirQueNaoFoi(ex: Executor, u: AuthUser, loja: Loja, itens: readonly Pedido[], agora: Date): Promise<void> {
    const dePe = [...(await lerUltimos(ex, u.tenantId, itens.map((i) => i.id))).values()].filter((e) => DE_PE.includes(e.situacao));
    if (dePe.length)
      throw conflito('Esta mensagem já saiu, ou está saindo agora. Confira a situação dela.', 'JA_MANDADO', {
        envios: dePe.map((e) => envioNaTela(e, loja, agora, veValores(u))),
      });
  }

  /** Cada mensagem, na versão que a pessoa viu, com tudo o que decide se ela sai. */
  private async montar(
    ex: Executor, u: AuthUser, { loja, cotacaoId, outro }: DeOnde, itens: readonly Pedido[], agora: Date, travar = false,
  ): Promise<{ o: OQueSai; rascunhos: RascunhoLido[] }> {
    const de = await lerQuemPede(ex, u.tenantId, loja.nome);
    if (cotacaoId) return { o: await lerOQueSai(ex, u, loja, await this.daCotacao(ex, u, loja, cotacaoId, itens, de, agora, travar), agora), rascunhos: [] };
    if (outro) {
      // Travada, a cobrança se refaz antes: ela leva o que o recebimento diz agora.
      if (travar && outro === 'cobranca') await this.diferencas.atualizar(ex, u.tenantId, loja, agora);
      return { o: await lerOQueSai(ex, u, loja, [await this.daEntrega(ex, u, loja, itens[0], de, agora, travar)], agora), rascunhos: [] };
    }
    const rascunhos: RascunhoLido[] = [];
    const mensagens: Mensagem[] = [];
    for (const i of itens) {
      const r = await this.pedidos.reler(ex, u, loja, i.id, travar);
      await this.pedidos.exigirAberto(ex, u, r, loja, i.versao ?? r.versao, agora);
      const vao = oQueVai(r);
      if (!vao.length) throw semItens();
      if (await mudouDesdeAConta(ex, u.tenantId, loja, r, vao, agora)) throw new MudouPorFora(r.id);
      rascunhos.push(r);
      mensagens.push(mensagemDoPedido(r, de, i.marcas ?? []));
    }
    return { o: await lerOQueSai(ex, u, loja, mensagens, agora), rascunhos };
  }

  /** Os textos que ainda podem sair de uma cotação aberta. O que a Meta avisou que não chegou pode ir de novo. */
  private async daCotacao(
    ex: Executor, u: AuthUser, loja: Loja, id: string, itens: readonly Pedido[], de: string, agora: Date, travar: boolean,
  ): Promise<Mensagem[]> {
    const [c] = await lerCotacoes(ex, u.tenantId, [loja], { id }, agora, travar);
    const fechou = porQueFechou(c);
    if (fechou) throw conflito(fechou, 'COTACAO_FECHADA');
    await this.exigirQueNaoFoi(ex, u, loja, itens, agora);
    return itens.map((i) => {
      const t = c.textos.find((x) => x.id === i.id) as TextoDaCotacao;
      if (t.versao !== (i.versao ?? t.versao)) throw conflito(`A cotação com ${t.fornecedor.nome} mudou enquanto você olhava. Confira antes de mandar.`, 'COTACAO_MUDOU');
      return mensagemDaCotacao(c, t, de);
    });
  }

  /** A cobrança de uma diferença, ou um recado ao fornecedor. */
  private async daEntrega(ex: Executor, u: AuthUser, loja: Loja, item: Pedido, de: string, agora: Date, travar: boolean): Promise<Mensagem> {
    const r = await lerOutroRascunho(ex, u.tenantId, [loja.id], item.id, travar);
    if (!r) throw naoAchei('Mensagem não encontrada.', 'ENVIO_NAO_ENCONTRADO');
    await this.exigirQueNaoFoi(ex, u, loja, [item], agora);
    exigirAberta(r.situacao, 1);
    if (r.versao !== (item.versao ?? r.versao))
      throw conflito(`A mensagem a ${r.fornecedor.nome} mudou enquanto você olhava. Confira antes de mandar.`, 'MENSAGEM_MUDOU');
    return r.tipo === 'cobranca' ? mensagemDaCobranca(r, await this.diferencas.paraCobrar(ex, u.tenantId, loja, r.id), de) : mensagemDoRecado(r, de);
  }

  /** O que a pessoa manda contra o que vale agora, na ordem em que ela resolve. Nada é gravado aqui. */
  private async conferir(ex: Executor, u: AuthUser, onde: DeOnde, itens: MandarDto['itens'], agora: Date, travar = false): Promise<OQueSai> {
    const { o } = await this.montar(ex, u, onde, itens, agora, travar);
    if (o.decisao.quem !== 'manda') throw proibido(porQueNaoManda(o.decisao) as string, o.decisao.quem === 'pede' ? 'PEDE_AO_PRESIDENTE' : 'NAO_MANDA');
    for (const [i, s] of o.saem.entries()) {
      const nome = s.mensagem.fornecedor.nome;
      if (s.mensagem.semMarca.length) throw escolhaAMarca(s.mensagem.semMarca);
      if (!s.via) throw conflito(`O Regem não tem por onde mandar a ${nome}. ${s.impede.join(' ')}`, 'SEM_CANAL', { impede: s.impede });
      if (s.via.canal !== itens[i].canal || s.via.para !== itens[i].para)
        throw conflito(`O contato de ${nome} mudou enquanto você olhava. Confira para quem vai.`, 'CONTATO_MUDOU');
      const porque = s.mensagem.conferir(itens[i].texto);
      if (porque) throw recusa(porque, 'TEXTO_MUDOU');
    }
    return o;
  }

  /** A linha do envio, com o que a pessoa leu: é ela que segura o teto e impede o segundo envio. */
  private async reservar(
    tx: Executor, u: AuthUser, loja: Loja, tentativa: string, s: Sai, texto: string, o: Pick<OQueSai, 'canais'>, fotos: readonly FotoAberta[], agora: Date,
  ): Promise<{ id: string; vai: ParaEntregar }> {
    const { mensagem: m, recebe } = s;
    const { canal, para } = s.via as NonNullable<Sai['via']>;
    await gravarMarcas(tx, u.tenantId, m.rascunhoId, m.marcas);
    const id = await reservar(
      tx, u.tenantId, loja.id, tentativa, agoraNaLoja(loja.fuso, agora).dia,
      {
        rascunhoId: m.rascunhoId, fornecedor: recebe, versao: m.versao, canal, para, paraChave: canal === 'whatsapp' ? chaveTelefone(para) : null,
        assunto: m.assunto, texto, valorCentavos: m.valorCentavos,
      },
      agora, quemE(u),
    );
    return {
      id,
      vai: {
        id, tenantId: u.tenantId, canal, para, assunto: m.assunto, texto, arquivo: m.arquivo,
        responderPara: canal === 'email' ? o.canais.meuEmail : null,
        loja:
          canal === 'whatsapp'
            ? {
                tipo: o.canais.loja.tipo === 'cloud' ? 'cloud' : 'qr', naConversa: s.naConversa, variaveis: m.variaveis,
                ...(m.tipo === 'cobranca' ? { modelo: modeloDaMensagem('cobranca') } : {}),
              }
            : null,
        ...(fotos.length ? { fotos } : {}),
      },
    };
  }

  private async comAContaDeAgora<T>(u: AuthUser, loja: Loja, agora: Date, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof MudouPorFora) throw await this.pedidos.mudouPorFora(u, loja, e.id, agora);
      throw e;
    }
  }

  private async acharEnvio(u: AuthUser, unidade: string | null, id: string): Promise<{ e: EnvioLido; loja: Loja }> {
    const e = UUID.test(id) ? await lerEnvio(this.db, u.tenantId, id) : null;
    const loja = e && (await lojasVisiveis(this.db, u, unidade)).find((l) => l.id === e.lojaId);
    if (!e || !loja) throw naoAchei('Mensagem não encontrada.', 'ENVIO_NAO_ENCONTRADO');
    return { e, loja };
  }

  /** Sem o endereço, o telefone e o texto: a auditoria diz quem mandou, a quem e no que deu. */
  private anotar(u: AuthUser, acao: string, e: EnvioLido, detalhe: Record<string, unknown>): Promise<void> {
    return this.auditoria.registrar(
      naAuditoria(
        u, acao, { numero: e.numero, fornecedor: e.fornecedor.nome, ...detalhe }, e.listaId ? 'compra_lista' : 'compra_rascunho', e.listaId ?? e.rascunhoId, e.lojaId,
      ),
    );
  }
}
