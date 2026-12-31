import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { chaveTelefone } from '../../common/telefone-chave';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { Caixa90DiasService } from '../caixa-90-dias/caixa-90-dias.service';
import { ComprasPinService, faltaPin } from '../compras-prontas/compras-pin.service';
import { type Loja as LojaDasCompras, naVezDaLoja } from '../compras-prontas/compras-prontas.comum';
import { MandarDto, ResolverDto, RespostaDto as RespostaDoFornecedorDto } from '../compras-prontas/dto/envio.dto';
import { DesfechoService } from '../compras-prontas/envio/desfecho.service';
import { EntregaService, type Entregue, type ParaEntregar } from '../compras-prontas/envio/entrega.service';
import { DE_PE, digitouEnviar, situacaoDoEnvio } from '../compras-prontas/envio/envio';
import { anotarResposta, type EnvioLido, lerEnvio, lerTentativa, lerUltimos, reservar } from '../compras-prontas/envio/envio.banco';
import { type EnvioNaTela, envioNaTela, type MensagemNaTela, previaNaTela } from '../compras-prontas/envio/envio.telas';
import { conferiuQueNaoChegou, fraseDeEnviar } from '../compras-prontas/envio/envio.textos';
import { lerQuemPede, type Mensagem } from '../compras-prontas/envio/mensagens';
import { lerOQueSai, type OQueSai, type Sai } from '../compras-prontas/envio/o-que-sai.leitura';
import { quemE } from '../compras-prontas/rascunhos.banco';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { porqueDoPin } from '../manutencao-nuvem/orcamentos/orcamentos.regras';
import { type AcaoDoRecado, autorDe, ContratosGravacaoService } from './contratos-gravacao.service';
import { lerReajustes, lojasDaPessoa, type LojaDoContrato } from './contratos.banco';
import { type AcaoDoContrato, anotar, conflito, type DetalheDaHistoria, ehPresidente, emUmaLinha, type Executor, exigirDaLoja, exigirLigada, exigirPresidente, naoAchei, proibido, recusar, repetiuChave, TEXTOS, UUID } from './contratos.comum';
import { ContratosDaLojaService } from './contratos.service';
import { veioAMais } from './contratos.textos';
import type { Contrato } from './data-que-vale';
import { QualDaCompraDto } from './dto/contratos-da-loja.dto';
import { lerRecadoConfirmado } from './proposta-do-recado';
import { type Assunto, deixarPronto, lerDoAssunto, lerRecado, lerRecadosPelosNumeros, type RecadoLido } from './recados.banco';
import {
  conferirTextoDoRecado, DEPOIS_DE_MANDAR, DO_GERENTE, NOME_DO_RECADO, PEDE_PIN, PORQUE_DA_CARTA, porQueNaoManda, type QualRecado, type Recado, type RecadoDoContrato, RECADOS_DO_CONTRATO,
  recadoDaCompra, recadoDaDevolucao, recadoDaSaida, recadoDasPerguntas, recadoDasQuedas, recadoDoBoleto, recadoDoCertificado, TITULO_DO_RECADO,
} from './recados.textos';

const PEDE_O_PIN = 'Este recado pede o seu PIN de aprovação.';

/** O diálogo de mandar, no formato da prévia das compras: a tela usa as mesmas peças. O recado não compra nada: sem valor e sem teto. */
export interface PreviaDoRecado {
  tipo: 'recado';
  /** O que a pessoa digita: "enviar 9". */
  frase: string;
  acao: 'mandar';
  porque: null;
  mensagens: MensagemNaTela[];
  valorCentavos: null;
  teto: null;
  pin: boolean;
  avisosDoPin: string[];
}
export interface RecadoNaTela {
  qual: QualRecado;
  titulo: string;
  /** De que contrato, ou de quem é a compra. */
  sobre: string;
  comQuem: string | null;
  assunto: string;
  texto: string;
  /** O Regem não manda este: a pessoa copia o texto, e a frase diz o que falta. */
  naoManda: string | null;
  /** A última mensagem deste assunto: a que foi, a que está saindo, ou a que não saiu. */
  ultimo: EnvioNaTela | null;
  /** Nulo: não manda, ou já foi. */
  previa: PreviaDoRecado | null;
}
export interface RecadoFoi {
  repetido: boolean;
  envios: EnvioNaTela[];
  avisos: string[];
  /** O que fazer agora: "Só troque depois de a internet nova estar funcionando." */
  depois: string | null;
}

/** Um recado aberto, com o que é preciso para mandar. */
interface Aberto {
  r: RecadoLido;
  loja: LojaDoContrato;
  contrato: Contrato | null;
}

/**
 * OS RECADOS DOS CONTRATOS (CX-11): o texto nasce do que está guardado, a pessoa lê, muda o que quiser e manda com "enviar" e o número. O caminho é o
 * envio numerado das compras (`compras-prontas/envio`), como mais um tipo de mensagem: a RESERVA na vez da loja, a rede depois do commit (V167) e, no
 * que deu, a mesma situação de lá. Dois toques, ou a rede repetindo, não mandam duas vezes (V141, V149); o que se perdeu é "não sei se foi" (V142).
 *
 * O contato é sempre o do cadastro. O que mudou desde o último envio, o contato novo e a carta de saída pedem também o PIN de aprovação. NADA daqui
 * contrata, renova, cancela ou paga: o recado pede, e quem responde é a empresa. Sem o cadastro, ou com o envio desligado, a tela entrega o texto.
 */
@Injectable()
export class ContratosRecadosService {
  private readonly log = new Logger('ContratosDaLoja');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contratos: ContratosDaLojaService,
    private readonly gravacao: ContratosGravacaoService,
    private readonly caixa: Caixa90DiasService,
    private readonly entrega: EntregaService,
    private readonly desfecho: DesfechoService,
    private readonly pin: ComprasPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O recado de um contrato, com o texto de agora. Nada sai. É aqui que ele ganha o número. */
  async abrir(u: AuthUser, unidade: string | null, id: string, qualCru: string, agora = new Date()): Promise<RecadoNaTela> {
    exigirLigada();
    exigirDaLoja(u);
    const qual = RECADOS_DO_CONTRATO.find((q) => q === qualCru);
    if (!qual) throw naoAchei('Este recado não existe.', 'RECADO_NAO_ENCONTRADO');
    if (!ehPresidente(u) && !DO_GERENTE.has(qual)) throw proibido(TEXTOS.soPresidente, 'SO_PRESIDENTE');
    const lojas = await lojasDaPessoa(this.db, u, unidade, agora);
    const c = await this.contratos.achar(this.db, u, lojas, id);
    const dito = await this.oQueDiz(this.db, u, lojas, c, qual);
    const comum = { qual, titulo: TITULO_DO_RECADO[qual], sobre: c.nome, comQuem: c.comQuem, assunto: dito.assunto };
    const naoManda = porQueNaoManda({ ligado: comprasProntasLigada(), temCadastro: !!c.fornecedorId, presidente: ehPresidente(u) });
    if (naoManda) return { ...comum, texto: await this.assinado(this.db, u, c.lojaId ? c.loja : null, dito.texto), naoManda, ultimo: null, previa: null };
    return { ...comum, ...(await this.preparar(u, { contratoId: c.id, qual, sobre: dito.sobre, fornecedorId: c.fornecedorId! }, dito, c.lojaId, c, lojas, agora)) };
  }

  /** O recado da compra que o caixa dos próximos dias sugere entregar outro dia. O texto é o que o caixa escreveu. */
  async abrirDaCompra(u: AuthUser, corpo: unknown, agora = new Date()): Promise<RecadoNaTela> {
    exigirLigada();
    exigirPresidente(u);
    const { chave } = lerPelaPorta(QualDaCompraDto, corpo);
    const m = await this.caixa.compraDeOutroDia(u, chave);
    if (!m) throw conflito('O caixa mudou, e essa saída não vale mais. Veja como ele está agora.', 'CAIXA_MUDOU');
    const dito = recadoDaCompra(m);
    const comum = { qual: 'compra' as const, titulo: TITULO_DO_RECADO.compra, sobre: m.nome, comQuem: m.nome, assunto: dito.assunto };
    const naoManda = porQueNaoManda({ ligado: comprasProntasLigada(), temCadastro: !!m.fornecedorId, presidente: true });
    if (naoManda) return { ...comum, texto: dito.texto, naoManda, ultimo: null, previa: null };
    return { ...comum, ...(await this.preparar(u, { contratoId: null, qual: 'compra', sobre: dito.sobre, fornecedorId: m.fornecedorId! }, dito, m.lojaId, null, [], agora)) };
  }

  mandar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<RecadoFoi> {
    exigirLigada();
    exigirDaLoja(u);
    return this.fazer(u, unidade, lerPelaPorta(MandarDto, corpo), false, agora);
  }

  /** `comOPin`: o PIN de aprovação já foi conferido na página do Mister. O resto do caminho é o mesmo. */
  async fazer(u: AuthUser, unidade: string | null, dto: MandarDto, comOPin: boolean, agora = new Date()): Promise<RecadoFoi> {
    exigirLigada();
    exigirDaLoja(u);
    const [item] = dto.itens;
    if (dto.itens.length !== 1) recusar('itens: um recado de cada vez.', 'UM_DE_CADA_VEZ');
    if (item.marcas) recusar('itens: o recado não tem marcas.', 'SEM_MARCAS');
    if (!comprasProntasLigada()) throw conflito(porQueNaoManda({ ligado: false, temCadastro: true, presidente: true })!, 'COMPRAS_DESLIGADAS');
    const antes = await this.achar(this.db, u, unidade, item.id, agora);
    const { loja } = antes;
    const naTela = (envios: readonly EnvioLido[]) => envios.map((e) => envioNaTela(e, loja, agora, true));

    const jaTinhaIdo = await this.jaFoi(this.db, u, loja, dto, agora);
    if (jaTinhaIdo) return { repetido: true, envios: naTela(jaTinhaIdo), avisos: [], depois: this.depois(antes.r.qual, jaTinhaIdo) };
    if (!digitouEnviar(dto.enviar, [antes.r.numero])) recusar(`Para mandar, digite ${fraseDeEnviar([antes.r.numero])}.`, 'FRASE_ERRADA');

    // Tudo o que impede vem antes do PIN: a tentativa só se gasta com o resto certo.
    const comPin = comOPin || this.pedePin(antes.r.qual, (await this.conferir(this.db, u, unidade, antes, item, agora)).s).pin;
    if (comPin && !comOPin) {
      if (!dto.pin) throw faltaPin(PEDE_O_PIN);
      await this.pin.conferir(u, 'mandar', dto.pin, ['presidente', 'gerente']);
    }
    const reservado = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const x = await this.achar(tx, u, unidade, item.id, agora);
      const chegouAntes = await this.jaFoi(tx, u, loja, dto, agora);
      if (chegouAntes) return { repetidos: chegouAntes, vai: null };
      const { o, s } = await this.conferir(tx, u, unidade, x, item, agora);
      // O contato mudou enquanto ela digitava, e este envio passou a pedir o PIN.
      if (this.pedePin(x.r.qual, s).pin && !comPin) throw faltaPin(PEDE_O_PIN);
      return { repetidos: null, vai: await this.reservar(tx, u, loja, dto.tentativa, s, item.texto, o, agora) };
    });
    if (reservado.repetidos) return { repetido: true, envios: naTela(reservado.repetidos), avisos: [], depois: this.depois(antes.r.qual, reservado.repetidos) };

    const [entregue] = await this.entrega.entregarTodas([reservado.vai!]);
    const avisos = await this.desfecho.aoMandar(u.tenantId, comoAsCompras(loja), reservado.vai!.id, entregue, agora);
    const envios = await lerTentativa(this.db, u.tenantId, dto.tentativa);
    if (entregue.situacao === 'mandado') await this.anotarQueFoi(u, antes);
    await this.auditar(u, antes, 'mandou_recado', { por: item.canal, situacao: entregue.situacao });
    return { repetido: false, envios: naTela(envios), avisos, depois: this.depois(antes.r.qual, envios) };
  }

  /** O que a pessoa confirmou na conversa com o Mister: a mensagem que ela viu, e só ela. O resto do caminho é o da tela. */
  async mandarPelaProposta(u: AuthUser, propostaId: string, agora = new Date()): Promise<RecadoFoi> {
    exigirLigada();
    exigirDaLoja(u);
    const p = await lerRecadoConfirmado(this.db, u.tenantId, u.colaboradorId, propostaId);
    if (!p) throw conflito('Este recado não está confirmado por você.', 'NAO_CONFIRMADA');
    // As lojas da pessoa, e não a do alto da tela: a conversa não tem uma. A gerência só vê com a loja dela dita.
    return this.fazer(u, ehPresidente(u) ? null : (u.unidadeId ?? null), lerPelaPorta(MandarDto, { enviar: p.frase, itens: [p.item], tentativa: p.tentativa }), p.comPin, agora);
  }

  /** Os recados com estes números que esta pessoa vê. O que não é daqui, ou não é dela, é como o que não existe. Nada é gravado. */
  async pelosNumeros(u: AuthUser, unidade: string | null, numeros: readonly number[], agora = new Date()): Promise<RecadoLido[]> {
    exigirLigada();
    exigirDaLoja(u);
    const dela: RecadoLido[] = [];
    for (const r of await lerRecadosPelosNumeros(this.db, u.tenantId, numeros)) {
      try {
        dela.push((await this.achar(this.db, u, unidade, r.id, agora)).r);
      } catch (e) {
        if (!(e instanceof NotFoundException)) throw e;
      }
    }
    return dela;
  }

  /** "Não sei se foi": a pessoa conferiu com a empresa, e diz se ela recebeu. Vale também com o envio desligado depois. */
  async resolver(u: AuthUser, unidade: string | null, envioId: string, corpo: unknown, agora = new Date()): Promise<RecadoFoi> {
    exigirLigada();
    exigirDaLoja(u);
    const d = lerPelaPorta(ResolverDto, corpo);
    const { e, x } = await this.acharEnvio(u, unidade, envioId, agora);
    const deu: Entregue = d.recebeu ? { situacao: 'mandado', provedorId: null } : { situacao: 'nao_saiu', motivo: conferiuQueNaoChegou(u.nome ?? null) };
    const naDuvida = situacaoDoEnvio(e, agora) === 'nao_sei';
    const { andou, avisos } = naDuvida
      ? await this.desfecho.gravar(u.tenantId, comoAsCompras(x.loja), e.id, deu, ['mandando', 'nao_sei'], agora)
      : { andou: false, avisos: [] };
    const agoraEsta = (await lerEnvio(this.db, u.tenantId, e.id)) ?? e;
    const envio = envioNaTela(agoraEsta, x.loja, agora, true);
    if (!andou && agoraEsta.situacao !== deu.situacao) throw conflito('Já se sabe no que deu esta mensagem. Confira a situação de agora.', 'ENVIO_RESOLVIDO', { envio });
    if (andou && d.recebeu) await this.anotarQueFoi(u, x);
    if (andou) await this.auditar(u, x, 'conferiu_recado', { recebeu: d.recebeu });
    return { repetido: !andou, envios: [envio], avisos, depois: this.depois(x.r.qual, [agoraEsta]) };
  }

  /** "Responderam", por e-mail, por telefone ou no balcão. O que a pessoa cola é dado: aparece como texto e não muda nada. */
  async responderam(u: AuthUser, unidade: string | null, envioId: string, corpo: unknown, agora = new Date()): Promise<{ envio: EnvioNaTela }> {
    exigirLigada();
    exigirDaLoja(u);
    const texto = lerPelaPorta(RespostaDoFornecedorDto, corpo ?? {}).texto?.trim();
    const { e, x } = await this.acharEnvio(u, unidade, envioId, agora);
    if (e.situacao !== 'mandado') throw conflito('A resposta se marca só no recado que foi.', 'ENVIO_NAO_FOI', { envio: envioNaTela(e, x.loja, agora, true) });
    // Sem texto: "já vi". Fica quem disse, para o que chegou pelo WhatsApp parar de pedir.
    const nota = { id: null, em: agora.toISOString(), texto: texto || VISTA, quem: u.nome ?? 'Alguém da loja' };
    await anotarResposta(this.db, u.tenantId, e.id, texto || e.respostas.some((r) => !r.quem) ? nota : null, agora);
    if (!e.respondidoEm) await this.auditar(u, x, 'respondeu_recado', {});
    return { envio: envioNaTela((await lerEnvio(this.db, u.tenantId, e.id)) ?? e, x.loja, agora, true) };
  }

  // ───────────────────────────────────────────── as peças ───────────────────────────────

  /** O que o recado diz agora; 409 quando ele não cabe neste contrato, ou já não há o que pedir. */
  private async oQueDiz(ex: Executor, u: AuthUser, lojas: readonly LojaDoContrato[], c: Contrato, qual: RecadoDoContrato): Promise<Recado> {
    if (c.encerradoEm) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
    const naoCabe = () => conflito(TEXTOS.naoCabe, 'NAO_CABE');
    switch (qual) {
      case 'boleto': {
        const r = c.tipo === 'aluguel' ? (await lerReajustes(ex, u.tenantId, [c.id])).get(c.id) : null;
        if (!r || !veioAMais(r, c.hoje)) throw naoCabe();
        return recadoDoBoleto(c, r);
      }
      case 'perguntas':
        if (c.tipo !== 'seguro') throw naoCabe();
        return recadoDasPerguntas(c, (await this.contratos.seguroContraOQueTem(ex, u.tenantId, c, lojas)).somadosCentavos);
      case 'certificado':
        if (c.ramo !== 'seguranca') throw naoCabe();
        return recadoDoCertificado(c);
      case 'quedas': {
        const q = c.ramo === 'internet' ? await this.contratos.quedasDoMes(ex, u.tenantId, c) : null;
        if (!q?.lista.length) throw naoCabe();
        return recadoDasQuedas(c, q.mes, q.lista);
      }
      case 'cancelar':
        if (c.ramo !== 'internet') throw naoCabe();
        return recadoDaSaida(c);
      default:
        if (c.tipo !== 'emprestado') throw naoCabe();
        return recadoDaDevolucao(c);
    }
  }

  /** Quem recebe precisa saber de quem é: o nome da empresa e a loja vão no fim. */
  private async assinado(ex: Executor, u: AuthUser, loja: string | null, texto: string): Promise<string> {
    return `${texto}\n\n${await lerQuemPede(ex, u.tenantId, loja ?? '')}`;
  }

  /** O recado com o número, o texto de agora e por onde ele vai. */
  private async preparar(
    u: AuthUser, a: Assunto, dito: Recado, lojaId: string | null, c: Contrato | null, visiveis: readonly LojaDoContrato[], agora: Date,
  ): Promise<Pick<RecadoNaTela, 'texto' | 'naoManda' | 'ultimo' | 'previa'>> {
    // O contrato de todas as lojas sai sempre pela mesma: a do recado que já existe ou, sem ele, a primeira.
    const todas = ehPresidente(u) ? await lojasDaPessoa(this.db, u, null, agora) : visiveis;
    const onde = lojaId ?? (await lerDoAssunto(this.db, u.tenantId, a))?.lojaId;
    const loja = todas.find((l) => l.id === onde) ?? todas[0];
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const texto = await this.assinado(this.db, u, lojaId ? loja.nome : null, dito.texto);
    try {
      return await naVezDaLoja(this.db, loja.id, async (tx) => {
        const r = await deixarPronto(tx, u.tenantId, loja.id, a, { texto, assunto: dito.assunto }, agora);
        const ultimo = (await lerUltimos(tx, u.tenantId, [r.id])).get(r.id) ?? null;
        const naTela = ultimo ? envioNaTela(ultimo, loja, agora, true) : null;
        if (ultimo && DE_PE.includes(ultimo.situacao)) return { texto: ultimo.texto, naoManda: null, ultimo: naTela, previa: null };
        const { o, s } = await this.montar(tx, u, { r, loja, contrato: c }, agora);
        const { frase, mensagens } = previaNaTela(o, true);
        const { pin, porque } = this.pedePin(r.qual, s);
        const previa: PreviaDoRecado = { tipo: 'recado', frase, acao: 'mandar', porque: null, mensagens, valorCentavos: null, teto: null, pin, avisosDoPin: porque };
        return { texto: r.texto, naoManda: null, ultimo: naTela, previa };
      });
    } catch (e) {
      if (repetiuChave(e)) throw conflito('Outra pessoa abriu este recado agora. Abra de novo.', 'RECADO_MUDOU');
      throw e;
    }
  }

  /** O recado deste rascunho, se é de um contrato que a pessoa vê (ou, o da compra, se é o presidente). Senão, 404. */
  private async achar(ex: Executor, u: AuthUser, unidade: string | null, rascunhoId: string, agora: Date): Promise<Aberto> {
    const r = UUID.test(rascunhoId) ? await lerRecado(ex, u.tenantId, rascunhoId.toLowerCase()) : null;
    // O que é só do presidente responde ao gerente como o que não existe.
    if (!r || (!ehPresidente(u) && !DO_GERENTE.has(r.qual))) throw naoAchei('Este recado não está mais aqui.', 'RECADO_NAO_ENCONTRADO');
    const visiveis = await lojasDaPessoa(ex, u, unidade, agora);
    const contrato = r.contratoId ? await this.contratos.achar(ex, u, visiveis, r.contratoId) : null;
    // O contrato de todas as lojas pode ter saído por outra que não a do alto da tela.
    const loja = (ehPresidente(u) ? await lojasDaPessoa(ex, u, null, agora) : visiveis).find((l) => l.id === r.lojaId);
    if (!loja) throw naoAchei('Este recado não está mais aqui.', 'RECADO_NAO_ENCONTRADO');
    return { r, loja, contrato };
  }

  private async acharEnvio(u: AuthUser, unidade: string | null, envioId: string, agora: Date): Promise<{ e: EnvioLido; x: Aberto }> {
    const e = UUID.test(envioId) ? await lerEnvio(this.db, u.tenantId, envioId.toLowerCase()) : null;
    if (!e) throw naoAchei('Mensagem não encontrada.', 'ENVIO_NAO_ENCONTRADO');
    return { e, x: await this.achar(this.db, u, unidade, e.rascunhoId, agora) };
  }

  /** O mesmo toque de novo devolve no que deu o primeiro; quem chegou depois vê o que já saiu. */
  private async jaFoi(ex: Executor, u: AuthUser, loja: LojaDoContrato, dto: MandarDto, agora: Date): Promise<EnvioLido[] | null> {
    const [i] = dto.itens;
    const dela = await lerTentativa(ex, u.tenantId, dto.tentativa);
    if (dela.length) {
      const igual = (e: EnvioLido) => i.id.toLowerCase() === e.rascunhoId && i.versao === e.versao && i.canal === e.canal && i.para === e.para && i.texto === e.texto;
      if (dela.length === 1 && igual(dela[0])) return dela;
      throw conflito('Este toque já mandou outra mensagem. Feche, abra de novo e confira.', 'TENTATIVA_DIFERENTE');
    }
    const ultimo = (await lerUltimos(ex, u.tenantId, [i.id.toLowerCase()])).get(i.id.toLowerCase());
    if (ultimo && DE_PE.includes(ultimo.situacao))
      throw conflito('Este recado já saiu, ou está saindo agora. Confira a situação dele.', 'JA_MANDADO', { envios: [envioNaTela(ultimo, loja, agora, true)] });
    return null;
  }

  /** A mensagem com quem a recebe e por onde. */
  private async montar(ex: Executor, u: AuthUser, x: Aberto, agora: Date): Promise<{ o: OQueSai; s: Sai }> {
    const { r, loja, contrato } = x;
    const de = await lerQuemPede(ex, u.tenantId, contrato && !contrato.lojaId ? '' : loja.nome);
    const mensagem = (nome: string, contato: string | null): Mensagem => ({
      tipo: 'cotacao', rascunhoId: r.id, numero: r.numero, versao: r.versao, fornecedor: { id: r.fornecedorId, nome }, assunto: r.assunto, texto: r.texto, arquivo: `recado-${r.numero}.pdf`,
      variaveis: [contato || nome, de, `${NOME_DO_RECADO[r.qual]} nº ${r.numero}`], valorCentavos: null, semPreco: [], marcas: new Map(), semMarca: [], conferir: conferirTextoDoRecado,
    });
    const o = await lerOQueSai(ex, u, comoAsCompras(loja), [mensagem(contrato?.comQuem ?? 'A empresa', null)], agora);
    const [s] = o.saem;
    // O nome e o contato são os do cadastro, que a leitura acabou de trazer.
    s.mensagem = mensagem(s.recebe.nome, s.recebe.contato);
    return { o, s };
  }

  /** A carta de saída acaba com um serviço que a loja usa; o contato novo, ou o que mudou, pode ser golpe: os três pedem o PIN. */
  private pedePin(qual: QualRecado, s: Sai): { pin: boolean; porque: string[] } {
    const { nome } = s.recebe;
    const novo = s.novo && !s.recebe.antes;
    const porque = [...(PEDE_PIN.has(qual) ? [PORQUE_DA_CARTA] : []), ...porqueDoPin({ quantas: 1, novos: novo ? [nome] : [], mudaram: s.mudou ? [nome] : [] })];
    return { pin: porque.length > 0, porque };
  }

  /** O que a pessoa manda contra o que vale agora, na ordem em que ela resolve. Nada é gravado aqui. */
  private async conferir(ex: Executor, u: AuthUser, unidade: string | null, x: Aberto, item: MandarDto['itens'][number], agora: Date): Promise<{ o: OQueSai; s: Sai }> {
    const { r, contrato: c } = x;
    const mudou = () => conflito('O que este recado diz mudou enquanto você olhava. Abra de novo e confira.', 'RECADO_MUDOU');
    if (c) {
      const lojas = await lojasDaPessoa(ex, u, unidade, agora);
      const dito = await this.oQueDiz(ex, u, lojas, c, r.qual as RecadoDoContrato);
      // O fornecedor do contrato mudou, chegou outra queda, o boleto foi conferido de novo: o recado de antes não sai (ERR-2127).
      if (c.fornecedorId !== r.fornecedorId || dito.sobre !== r.sobre || (await this.assinado(ex, u, c.lojaId ? c.loja : null, dito.texto)) !== r.texto) throw mudou();
    }
    if (r.versao !== item.versao) throw mudou();
    const { o, s } = await this.montar(ex, u, x, agora);
    const { nome } = s.recebe;
    if (!s.via) throw conflito(`O Regem não tem por onde mandar a ${nome}. ${s.impede.join(' ')}`, 'SEM_CANAL', { impede: s.impede });
    if (s.via.canal !== item.canal || s.via.para !== item.para) throw conflito(`O contato de ${nome} mudou enquanto você olhava. Confira para quem vai.`, 'CONTATO_MUDOU');
    const porque = conferirTextoDoRecado(item.texto);
    if (porque) recusar(porque, 'TEXTO_INVALIDO');
    return { o, s };
  }

  /** A linha do envio, com o que a pessoa leu: é ela que impede o segundo envio. */
  private async reservar(tx: Executor, u: AuthUser, loja: LojaDoContrato, tentativa: string, s: Sai, texto: string, o: OQueSai, agora: Date): Promise<ParaEntregar> {
    const { mensagem: m, recebe } = s;
    const { canal, para } = s.via!;
    const id = await reservar(
      tx, u.tenantId, loja.id, tentativa, loja.hoje,
      { rascunhoId: m.rascunhoId, fornecedor: recebe, versao: m.versao, canal, para, paraChave: canal === 'whatsapp' ? chaveTelefone(para) : null, assunto: m.assunto, texto, valorCentavos: null },
      agora, quemE(u),
    );
    return {
      id, tenantId: u.tenantId, canal, para, assunto: m.assunto, texto, arquivo: m.arquivo, responderPara: canal === 'email' ? o.canais.meuEmail : null,
      loja: canal === 'whatsapp' ? { tipo: o.canais.loja.tipo === 'cloud' ? 'cloud' : 'qr', naConversa: s.naConversa, variaveis: m.variaveis } : null,
    };
  }

  private depois(qual: QualRecado, envios: readonly EnvioLido[]): string | null {
    return envios.some((e) => e.situacao === 'mandado') ? DEPOIS_DE_MANDAR[qual] : null;
  }

  /** Depois da rede: a mensagem já foi, e a história nunca derruba a resposta. */
  private async anotarQueFoi(u: AuthUser, x: Aberto): Promise<void> {
    if (!x.r.contratoId) return;
    try {
      await anotar(this.db, autorDe(u), x.r.contratoId, 'mandou_recado', { qual: x.r.qual, numero: x.r.numero });
    } catch (e) {
      this.log.warn(`o recado ${x.r.numero} foi, e a história do contrato não gravou: ${emUmaLinha(e)}`);
    }
  }
  private auditar(u: AuthUser, x: Aberto, acao: AcaoDoContrato | AcaoDoRecado, detalhe: DetalheDaHistoria): Promise<void> {
    const { qual, numero } = x.r;
    if (x.contrato) return this.gravacao.auditar(autorDe(u), x.contrato, acao, { qual, numero, ...detalhe });
    return this.auditoria.registrar({
      tenantId: u.tenantId, atorId: u.colaboradorId, atorPerfil: u.categoria, tipo: 'gestao', acao: `${SO_O_PRESIDENTE_LE}caixa_${acao}`, detalhe: { qual, numero, ...detalhe },
      unidadeId: x.loja.id, entidadeTipo: 'compra_rascunho', entidadeId: x.r.id,
    });
  }
}

const VISTA = 'Resposta vista.';
const comoAsCompras = (l: LojaDoContrato): LojaDasCompras => ({ id: l.id, nome: l.nome, fuso: l.fuso, sozinha: false });
