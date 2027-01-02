import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { comMemoDaResposta } from '../../common/memo-da-resposta';
import { ehServidorLocal } from '../../common/modo';
import { FERRAMENTA_OUVIR, MOTIVO_ARGUMENTO_RECUSADO } from '../graph/graph.regras';
import { IaEmpresaService, type PedidoDeIa, type RespostaDaIa } from '../ia/ia-empresa.service';
import { AGENTE_ATENDENTE } from '../agentes/agentes.regras';
import { AgentesService, type OndeAge } from '../agentes/agentes.service';
import { Vagas } from '../mister/mister-laco';
import { MAX_BYTES_DA_MIDIA, MIMES_DO_AUDIO, OQueOuviu, PREFIXO_DA_CHAVE_DO_AUDIO, AUDIO_MAX_SEGUNDOS, duracaoDoOggOpus, oQueOGraphOuviu, tipoDoAudio } from '../mister/mister-midia.regras';
import { definirMotorDoAtendente } from '../whatsapp/entregar-ao-robo';
import { semResposta, tirarOQueChegou } from '../whatsapp/resposta-em-andamento';
import { separarCardapio, soReacaoQueNaoVale } from '../whatsapp/formato-da-resposta';
import {
  AUDIO_SEM_ENTENDER,
  INSTRUCOES_DE_RESERVA,
  RECURSO_DO_ATENDENTE,
  TETOS,
  VERSAO_DO_FLUXO,
  anunciaLinkDoCardapioSemEndereco,
  anunciaOCardapioEmImagem,
  atendeNoRegem,
  canalDaMensagem,
  avisoParaTentarDeNovo,
  chamadoDaFalha,
  chamadoDoAtendenteParado,
  chaveDaMemoria,
  conferirResposta,
  esforcoDoAtendente,
  mensagemDeFalha,
  mensagensDaMemoria,
  dicaDaConfirmacaoDaMudanca,
  dicaDoNumeroDoMenu,
  dicaDoSimDoMenu,
  dizerQueAPrevisaoPassou,
  dizerQuemFalaOCodigo,
  horarioComOPeriodoDoCliente,
  horarioDaOpcaoEscolhida,
  modeloDoAtendente,
  MUDAM_O_PEDIDO_EM_MONTAGEM,
  numeroDeOutroMenu,
  opcaoEscolhidaDoMenu,
  opcoesDoPasso,
  perguntaDoAudio,
  perguntaDoNumeroDoMenu,
  perguntaDoTexto,
  paginasDosLinks,
  porOLinkAnunciado,
  porOLinkDeAcompanhar,
  prepararResposta,
  pedidoDoChatParaAIa,
  RECUSA_DE_QUEM_SO_CONFIRMOU,
  respostaNaMemoria,
  resumoDoCliente,
  soConfirmouOResumo,
  linkDasVagasForaDoAssunto,
  linkDeOutroLugar,
  temLinkInventado,
  trocarLinkInventado,
  separarAgoraDasInstrucoes,
  simultaneasDoAtendente,
  sistemaDaConversa,
  SO_LEEM,
  textoQueOSistemaMandou,
  AVISOS_DE_OUTRO_TELEFONE,
  AvisosDoPedido,
  avisosDaConversa,
  avisosDoAcompanhar,
  pediuUmAviso,
  tirarAPromessaDeAviso,
  tirarASaudacaoRepetida,
  tirarLinkRepetido,
  tirarMenuRepetido,
  semACorrecaoDeBastidor,
  tirarODesdizer,
  tirarOEcoDoPasso,
  trocarAProcuraPeloNome,
  tirarOpcoesQuandoVaiVoltar,
  tirarOpcoesSemSentido,
  tirarOTropecoDesfeito,
  tirarOJaRespondi,
  tirarFalaDeBastidor,
  tirarAPerguntaASiMesmo,
  tirarORascunho,
  trocarAFerramentaPeloSistema,
  tirarOSePassarRepetido,
  tirarOConviteRepetido,
  tirarSobraDoMenu,
  comALocalizacaoDoCliente,
} from './atendente.regras';
import { ConversaDaFerramenta, FERRAMENTA_DOS_DADOS, ferramentasDoCanal } from './atendente-ferramentas';
import { AtendenteFerramentasService } from './atendente-ferramentas.service';
import { FimDoLaco, TrilhaDoLaco, responderNoLaco } from './atendente-laco';
import { AtendenteRespostasService, TENTATIVAS_DA_RESPOSTA, conversaDoRegistro } from './atendente-respostas.service';
import { AtendenteMemoriaService } from './atendente-memoria.service';
import { OsDadosNaVez } from './os-dados-na-vez';
import { esperarOPiso } from './piso-da-resposta';
import { DICA_DO_MENOR_ANTES, chamadoDaFala, dicaDaFala, falaDelicada, menorNaConversa } from '../atendimento/fala-delicada';
import { AVISO_DO_VEU, trocarONomeInventado, veuDoCliente } from '../../common/veu-do-cliente';
import {
  CONFERENCIA,
  INSTRUCAO_DO_ASSUNTO,
  LINHA_DO_TESTE_CALADO,
  MarcaDoAssunto,
  SISTEMA_DA_CONFERENCIA,
  dicaDaDespedida,
  leituraDaConferencia,
  mensagensDaConferencia,
  momentoDoPapo,
  papoPodeContar,
  separarOAssunto,
} from './fora-do-assunto';
import { desmarcarCalada, marcarCalada } from '../whatsapp/conversa-calada';
import { linksEnsinados } from '../cardapio/conhecimento-do-atendente';
import { chegadaDeQuemAcabouDePedir } from '../cardapio/robo-resumo';
import { horaAgora } from '../../common/data';
import { clienteEscreveEmIngles, tirarOIngles } from './tirar-o-ingles';
import { DICA_DO_PEDIDO_QUE_NAO_CHEGOU, ESPERA_DO_PEDIDO, querAcompanharOPedido, temPedidoParaAcompanhar } from './esperar-o-pedido';
import { dicaDoResumoDaChegada, resumoDaChegadaAchou } from './resumo-da-chegada';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A trilha de uma resposta (no log e em `atendente_turno.trilha`): tempos, tokens e a trava — nunca texto. */
export interface TrilhaDaResposta {
  modelo: string;
  esforco: string;
  ms: number;
  msInstrucoes: number;
  msContexto: number;
  msAudio: number | null;
  msVoz: number | null;
  /** O que a resposta de texto esperou pelo piso "nunca instantâneo" (Q7 — `piso-da-resposta.ts`); fora do `msResposta`. */
  msPiso: number;
  msResposta: number;
  chamadas: number;
  tokensEntrada: number;
  tokensCacheEscrita: number;
  tokensCacheLeitura: number;
  tokensSaida: number;
  msDaIa: number[];
  ferramentas: Array<{ nome: string; ms: number; ok: boolean }>;
  /** A trava do 2.9.2 agiu (o motivo da 2ª tentativa), ou null. */
  trava: string | null;
  /** A resposta foi pelo caminho de falha (o motivo), ou null. */
  falha: string | null;
  audio: boolean;
  falou: boolean;
  /** A3: quantas mensagens o cliente mandou enquanto a resposta era preparada (entraram nela, sem refazer a rodada). */
  chegaramNoMeio: number;
  /** A3: a resposta retomada depois de um reinício. */
  retomada: boolean;
  /**
   * O papo fora do assunto (`fora-do-assunto.ts`): a mensagem fora do assunto ('fora'), a da despedida ('encerrou') ou a que
   * ficou sem resposta ('calado'); null quando nada disso (e a contagem recomeça).
   */
  assunto?: MarcaDoAssunto | null;
  /** O que o pedido consultado nesta vez avisa por aqui (só marcas), ou null (`avisosDaConversa` lê na resposta seguinte). */
  avisos?: AvisosDoPedido | null;
  /**
   * O atendente estava parado (os agentes do hub, fase 3): não respondeu e a conversa foi para a equipe — `caso` — ou o caso não
   * abriu — `sem_caso`, e a rotina das respostas paradas tenta de novo.
   */
  parado?: 'caso' | 'sem_caso';
}

/** A3: a resposta que morreu num reinício (o texto dela vai antes) e a retomada (vai com o aviso de não refazer nada). */
export interface OpcoesDaResposta {
  antes?: string[];
  retomada?: boolean;
  /**
   * A AVALIAÇÃO DO ATENDENTE (Q1, AV-2/AV-7): a IA desta resposta — a chave da DISTRIBUIÇÃO, fora do medidor das lojas, com o uso
   * somado na rodada (quem chama guarda). Sem ela, a IA da empresa (o caminho de sempre).
   */
  pedir?: (p: PedidoDeIa) => Promise<RespostaDaIa>;
}

/** O aviso da retomada: o mesmo do 2.4 para a resposta que falhou depois de usar ferramentas — não repetir nenhuma ação. */
export const AVISO_DA_RETOMADA = avisoParaTentarDeNovo('vazia', true);

/** Os ids das mensagens que a resposta cobre (as juntadas, ou a única). */
const idsDaMensagem = (msg: any): string[] =>
  Array.isArray(msg?.mensagemIds) && msg.mensagemIds.length ? msg.mensagemIds.map(String) : msg?.mensagemId ? [String(msg.mensagemId)] : [];

const somar = (a: TrilhaDoLaco, b: TrilhaDoLaco): TrilhaDoLaco => ({
  modelo: b.modelo,
  chamadas: a.chamadas + b.chamadas,
  tokensEntrada: a.tokensEntrada + b.tokensEntrada,
  tokensCacheEscrita: a.tokensCacheEscrita + b.tokensCacheEscrita,
  tokensCacheLeitura: a.tokensCacheLeitura + b.tokensCacheLeitura,
  tokensSaida: a.tokensSaida + b.tokensSaida,
  msDaIa: [...a.msDaIa, ...b.msDaIa],
  ferramentas: [...a.ferramentas, ...b.ferramentas],
});

/**
 * O ATENDENTE VIRTUAL DENTRO DO REGEM (A1 do `docs/plano-atendente-no-regem.md`). Faz o que o fluxo 2.9.2 do n8n fazia, na
 * mesma ordem e com as mesmas peças — só que no processo da API:
 *   1. as instruções, o contexto do cliente e (se foi áudio) a transcrição, JUNTOS (no n8n eram um depois do outro);
 *   2. a memória da conversa (mig 519) — cada vez antiga com as ferramentas usadas;
 *   3. o laço da IA (cache nas instruções), com a trava do 2.9.2: vazia, sem ferramenta com pedido aberto ou opções sem
 *      consulta → uma segunda tentativa com o aviso; vazia de novo (ou erro da IA, ou voltas demais) → o caminho de falha;
 *   4. o "Prepara a resposta", a voz (se o cliente mandou áudio) e UMA chamada ao `responder` (a "resposta em andamento"
 *      do Regem conta uma por resposta);
 *   5. guarda a vez na memória com a trilha.
 * Liga por empresa (`ATENDENTE_NO_REGEM`); sem a variável, nada muda — tudo vai ao n8n.
 */
@Injectable()
export class AtendenteService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Atendente');
  private readonly vagas = new Vagas(simultaneasDoAtendente());

  private retomando = false;

  constructor(
    private readonly ia: IaEmpresaService,
    private readonly ferramentas: AtendenteFerramentasService,
    private readonly memoria: AtendenteMemoriaService,
    private readonly respostas: AtendenteRespostasService,
    // As contas dos agentes (fase 3). Sem o serviço (os testes de antes), nada conta e nada para.
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  onApplicationBootstrap(): void {
    if (ehServidorLocal()) return;
    definirMotorDoAtendente({
      aceita: (msg) => this.ferramentas.estaPronto && atendeNoRegem(msg),
      atender: (msg) => {
        void this.vagas.com(() => this.atenderComRegistro(msg)).catch((e: any) => this.logger.error(`a resposta do atendente falhou: ${e?.message ?? e}`));
      },
    });
  }

  /**
   * A3: a resposta registrada (mig 522). A que morreu nesta conversa num reinício vai junto (o texto dela antes do novo); a
   * entrega repetida da mesma mensagem não vira outra resposta; no fim, só quem tem a pega fecha a linha.
   */
  async atenderComRegistro(msg: any): Promise<TrilhaDaResposta | null> {
    const antes = await this.respostas.juntarAsQueMorreram(String(msg.tenantId), conversaDoRegistro(msg));
    const reg = await this.respostas.comecar(msg);
    if (reg === 'repetida') {
      this.logger.log(`entrega repetida da mesma mensagem (empresa ${String(msg.tenantId).slice(0, 8)}): já tem resposta`);
      // A vez que a entrega abriu na "resposta em andamento" se fecha agora (nenhum `responder` vai fechá-la): a mensagem seguinte
      // do cliente não espera os 90 s do prazo, e a que já esperava vai ao robô sozinha.
      semResposta(msg.tenantId, msg.de);
      return null;
    }
    const trilha = await this.responder(msg, { antes });
    // Parado e sem caso aberto: a linha fica em aberto, e a rotina das paradas tenta de novo (a conversa não se perde).
    if (reg && trilha.parado !== 'sem_caso') await this.respostas.terminar(reg, trilha.falha ? 'falhou' : trilha.assunto === 'calado' || trilha.parado ? 'calada' : 'respondida');
    return trilha;
  }

  /**
   * A3: a rotina que RETOMA a resposta que parou (a API reiniciou no meio — deploy, queda). A cada 30 s, só na nuvem: a que
   * parou há mais de 3 min é retomada UMA vez, com o aviso de não repetir nenhuma ação (o que já foi feito fica; o atendente
   * confere pelo ver_pedido); na tentativa seguinte, o caminho de falha (chama a equipe e avisa o cliente). Uma volta por vez.
   */
  @Interval(30_000)
  async retomarAsParadas(): Promise<number> {
    if (ehServidorLocal() || this.retomando || !this.ferramentas.estaPronto) return 0;
    this.retomando = true;
    try {
      const paradas = await this.respostas.pegarAsParadas();
      for (const p of paradas) {
        const desistir = p.tentativas > TENTATIVAS_DA_RESPOSTA;
        this.logger.warn(`resposta parada (empresa ${String(p.msg?.tenantId ?? '').slice(0, 8)}, tentativa ${p.tentativas}): ${desistir ? 'chama a equipe' : 'retomada'}`);
        await this.vagas.com(async () => {
          const onde = await this.ondeAtende(p.msg);
          if (desistir) {
            if (await this.agentes?.parado(AGENTE_ATENDENTE, onde)) {
              const t = await this.passarParaAEquipe(p.msg, { inicio: Date.now(), antes: p.antes });
              if (t.parado === 'caso') return void (await this.respostas.terminar(p, 'calada'));
            }
            await this.caminhoDeFalha(p.msg);
            await this.respostas.terminar(p, 'falhou');
            return;
          }
          const trilha = await this.responder(p.msg, { antes: p.antes, retomada: true });
          if (trilha.parado !== 'sem_caso') await this.respostas.terminar(p, trilha.falha ? 'falhou' : trilha.parado ? 'calada' : 'respondida');
        });
      }
      return paradas.length;
    } catch (e: any) {
      this.logger.warn(`a retomada das respostas paradas falhou: ${e?.message ?? e}`);
      return 0;
    } finally {
      this.retomando = false;
    }
  }

  /**
   * O caminho de falha (os nós "Falha: chama a equipe" e "Mensagem de falha"): UMA chamada ao `responder`. Nunca lança.
   * `jaChamou`: a equipe já foi chamada nesta resposta (a fala delicada) — vale o retorno dela, sem chamar de novo (V83).
   */
  private async caminhoDeFalha(msg: any, jaChamou?: { ok: boolean; dados?: any } | null): Promise<void> {
    try {
      const c = this.conversa(msg);
      const chamado = jaChamou?.ok ? jaChamou.dados : await this.ferramentas.chamarAEquipe(c, chamadoDaFalha(msg)).catch((e: any) => (this.logger.warn(`o chamado do caminho de falha não abriu: ${e?.message ?? e}`), null));
      await this.ferramentas.responder(mensagemDeFalha(chamado, msg) as any);
    } catch (e: any) {
      this.logger.error(`o caminho de falha não saiu: ${e?.message ?? e}`);
    }
  }

  onModuleDestroy(): void {
    definirMotorDoAtendente(null);
  }

  /** A empresa e a loja desta conversa, para as contas dos agentes. */
  private async ondeAtende(msg: any): Promise<OndeAge> {
    const tenantId = String(msg?.tenantId ?? '');
    return { tenantId, unidadeId: (await this.agentes?.lojaDoCardapio(tenantId, msg?.cardapioToken)) ?? null };
  }

  /**
   * O ATENDENTE ESTÁ PARADO (fase 3 dos agentes): a conversa entra na fila da equipe em Atendimento, pela MESMA porta do "chamar
   * atendente" — que soma tudo o que o cliente escrever depois no mesmo caso —, e a vez se encerra sem mensagem nenhuma: o cliente
   * não lê nada sobre isso. A fala que não espera (alguém passou mal, menor de idade com bebida, os dados pessoais) entra com o
   * assunto e a urgência dela. Nunca lança.
   */
  private async passarParaAEquipe(
    msg: any,
    v: { inicio: number; antes?: string[]; noMeio?: string[]; jaChamou?: { ok: boolean } | null; jaFez?: string[]; laco?: TrilhaDoLaco | null },
  ): Promise<TrilhaDaResposta> {
    let abriu = !!v.jaChamou?.ok;
    if (!abriu) {
      const falas = [...(v.antes ?? []), msg?.tipo === 'audio' ? '[o cliente mandou um áudio]' : perguntaDoTexto(msg), ...(v.noMeio ?? [])].join('\n');
      const delicada = falaDelicada(falas, { antes: [] });
      const c = this.conversa(msg);
      try {
        const r: any = delicada ? (await this.ferramentas.executar('chamar_atendente', chamadoDaFala(delicada, falas), c)).dados : await this.ferramentas.chamarAEquipe(c, chamadoDoAtendenteParado(msg, falas, v.jaFez));
        abriu = r?.ok === true || !!r?.id;
      } catch (e: any) {
        this.logger.error(`o atendente está parado e a conversa NÃO entrou na fila da equipe: ${e?.message ?? e}`);
      }
    }
    if (abriu)
      await this.ferramentas
        .encerrarSemTexto({ instancia: msg?.instancia, phoneNumberId: msg?.phoneNumberId, para: msg?.de })
        .catch((e: any) => this.logger.warn(`a vez com o atendente parado não encerrou (o "digitando" para sozinho): ${e?.message ?? e}`));
    this.logger.log(`o atendente está parado (empresa ${String(msg?.tenantId ?? '').slice(0, 8)}): ${abriu ? 'a conversa é da equipe' : 'o caso não abriu, tenta de novo'}`);
    return {
      modelo: modeloDoAtendente(),
      esforco: 'nenhum',
      ms: Date.now() - v.inicio,
      msInstrucoes: 0,
      msContexto: 0,
      msAudio: null,
      msVoz: null,
      msPiso: 0,
      msResposta: 0,
      chamadas: v.laco?.chamadas ?? 0,
      tokensEntrada: v.laco?.tokensEntrada ?? 0,
      tokensCacheEscrita: v.laco?.tokensCacheEscrita ?? 0,
      tokensCacheLeitura: v.laco?.tokensCacheLeitura ?? 0,
      tokensSaida: v.laco?.tokensSaida ?? 0,
      msDaIa: v.laco?.msDaIa ?? [],
      ferramentas: v.laco?.ferramentas ?? [],
      trava: null,
      falha: null,
      audio: msg?.tipo === 'audio',
      falou: false,
      chegaramNoMeio: v.noMeio?.length ?? 0,
      retomada: false,
      parado: abriu ? 'caso' : 'sem_caso',
    };
  }

  /** A conversa como as ferramentas recebem (os campos da mensagem que o n8n usava). */
  private conversa(msg: any): ConversaDaFerramenta {
    return {
      instancia: String(msg?.instancia ?? ''),
      phoneNumberId: String(msg?.phoneNumberId ?? ''),
      de: String(msg?.de ?? ''),
      nome: String(msg?.nome ?? ''),
      cardapioToken: String(msg?.cardapioToken ?? ''),
      ficha: String(msg?.conversa ?? ''),
    };
  }

  /** O áudio do cliente ouvido pelo DMS Graph (o mesmo caminho do Mister), ou null quando não deu. */
  private async ouvir(msg: any): Promise<OQueOuviu | null> {
    try {
      const lig = await this.ferramentas.ligacaoDoGraph(String(msg.tenantId));
      if (!lig) {
        this.logger.warn('o áudio não foi ouvido: a empresa não tem o DMS Graph ligado');
        return null;
      }
      const arquivo = await this.ferramentas.midia(msg);
      if (!arquivo?.buffer?.length || arquivo.buffer.length > MAX_BYTES_DA_MIDIA) return null;
      const mime = tipoDoAudio(arquivo.mime);
      if (!mime) return null;
      const duracao = mime === 'audio/ogg' ? duracaoDoOggOpus(arquivo.buffer) : null;
      if (duracao == null || duracao > AUDIO_MAX_SEGUNDOS) return null;
      let motivo = '';
      const pedido = { buffer: arquivo.buffer, mime, mensagemId: String(msg.mensagemId ?? '') || undefined };
      const opcoes = { ferramenta: FERRAMENTA_OUVIR, mimes: MIMES_DO_AUDIO, prefixoDaChave: PREFIXO_DA_CHAVE_DO_AUDIO, aoFalhar: (m: string) => (motivo = m) };
      const fim = Date.now() + TETOS.prazoDoAudioMs;
      let ouvido = await this.ferramentas.ouvir<OQueOuviu>(String(msg.tenantId), lig, pedido, TETOS.prazoDoAudioMs, oQueOGraphOuviu, { ...opcoes, extras: { lerTom: true } });
      // O Graph antigo recusa o argumento do tom antes de contar a franquia: repete sem ele, no que sobrou do prazo.
      if (!ouvido && motivo === MOTIVO_ARGUMENTO_RECUSADO) {
        motivo = '';
        ouvido = await this.ferramentas.ouvir<OQueOuviu>(String(msg.tenantId), lig, pedido, fim - Date.now(), oQueOGraphOuviu, opcoes);
      }
      if (!ouvido) this.logger.warn(`o áudio não foi ouvido pelo DMS Graph (${motivo || 'sem motivo'})`);
      return ouvido;
    } catch (e: any) {
      this.logger.warn(`o áudio não foi ouvido: ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Uma resposta inteira. Nunca lança: o que der errado vai pelo caminho de falha (o cliente nunca fica sem resposta). Roda com
   * a memória da resposta (A4, `common/memo-da-resposta.ts`): o cardápio é montado uma vez para as instruções, o contexto e
   * todas as ferramentas desta resposta.
   */
  responder(msg: any, opcoes: OpcoesDaResposta = {}): Promise<TrilhaDaResposta> {
    return comMemoDaResposta(async () => {
      if (opcoes.pedir || !this.agentes) return this.responderComMemo(msg, opcoes);
      // Em nome do atendente: a recusa da porta de outro produto, no meio da resposta, vai para a conta dele (fase 3 dos agentes).
      return this.agentes.emNome(AGENTE_ATENDENTE, await this.ondeAtende(msg), () => this.responderComMemo(msg, opcoes));
    });
  }

  /** A pausa entre uma procura e outra (o teste troca por uma que não espera). */
  protected dormir(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /**
   * O pedido que ainda está entrando (`esperar-o-pedido.ts`): procura até ele aparecer ou até o fim da espera, com o "digitando" na
   * tela. true = não apareceu; false = apareceu, ou não deu para saber (a consulta falhou — o atendente segue como sempre).
   */
  private async esperarOPedido(msg: any, c: any, inicio: number): Promise<boolean> {
    let digitando = false;
    for (;;) {
      const tem = temPedidoParaAcompanhar(await this.ferramentas.executar('pedidos_do_cliente', {}, c));
      if (tem !== false) return false;
      const passou = Date.now() - inicio;
      if (passou + ESPERA_DO_PEDIDO.cadaMs > ESPERA_DO_PEDIDO.totalMs) return true;
      if (!digitando && passou >= ESPERA_DO_PEDIDO.digitandoMs) {
        digitando = true;
        const ids = idsDaMensagem(msg);
        this.ferramentas.voltarODigitando(String(msg.tenantId), { instancia: msg.instancia, phoneNumberId: msg.phoneNumberId, para: msg.de, mensagemId: ids[ids.length - 1] });
      }
      await this.dormir(ESPERA_DO_PEDIDO.cadaMs);
    }
  }

  private async responderComMemo(msg: any, opcoes: OpcoesDaResposta): Promise<TrilhaDaResposta> {
    const inicio = Date.now();
    const fimDoPrazo = inicio + TETOS.prazoMs;
    const c = this.conversa(msg);
    const tenantId = String(msg.tenantId);
    // Os agentes (fase 3): parado, nada começa — a conversa é da equipe. A avaliação (a chave da distribuição) fica de fora.
    const onde = opcoes.pedir ? { tenantId } : await this.ondeAtende(msg);
    const parado = async (): Promise<boolean> => !opcoes.pedir && !!this.agentes && (await this.agentes.parado(AGENTE_ATENDENTE, onde));
    if (await parado()) return this.passarParaAEquipe(msg, { inicio, antes: opcoes.antes });
    const veioDeAudio = msg?.tipo === 'audio';
    const modelo = modeloDoAtendente();
    const medir = async <T>(p: Promise<T>): Promise<[T, number]> => {
      const t = Date.now();
      const v = await p;
      return [v, Date.now() - t];
    };

    // 1. As instruções, o contexto e o áudio, juntos. Falha de leitura não derruba: as instruções de reserva e sem contexto.
    // O ajuste do papo fora do assunto (mig 575) vai junto: nunca lança (o padrão, sem a coluna).
    const [[instrucoes, msInstrucoes], [contexto, msContexto], audio, limiteDoPapo] = await Promise.all([
      medir(this.ferramentas.instrucoes(c, VERSAO_DO_FLUXO).catch((e: any) => (this.logger.warn(`as instruções não vieram (vão as de reserva): ${e?.message ?? e}`), ''))),
      medir(this.ferramentas.contexto(c).catch(() => null)),
      veioDeAudio ? medir(this.ouvir(msg)) : Promise.resolve(null),
      this.memoria.limiteDoPapo(tenantId),
    ]);
    const lida = veioDeAudio ? perguntaDoAudio(audio ? audio[0] : null) : { pergunta: perguntaDoTexto(msg), tom: '' };
    const tom = lida.tom;
    // A3: o texto da resposta que morreu num reinício vai antes (o cliente não repete); na retomada, o aviso de não refazer nada.
    const pergunta = [...(opcoes.antes ?? []), lida.pergunta].join('\n');

    // O VÉU (D-AG-33, Q13): no chat do iFood e da 99, o nome, o telefone e o endereço do cliente não vão à IA — ela lê a marca
    // ("[endereço 1]") e o Regem põe o dado de volta no que ela escreve (a resposta, o recado a quem entrega, o resumo do caso).
    const veu = canalDaMensagem(msg) === 'chat' ? veuDoCliente(msg?.nome) : null;
    const cobrir = (t: string) => (veu ? veu.cobrir(t) : t);

    // 2. A memória da conversa.
    const conversa = chaveDaMemoria(msg, contexto);
    const vezes = await this.memoria.ler(tenantId, conversa);
    const memoria = mensagensDaMemoria(vezes).map((m) => ({ ...m, content: cobrir(m.content) }));
    const pedirAIa = opcoes.pedir ?? ((p: PedidoDeIa) => this.ia.pedir(tenantId, { ...p, unidadeId: onde.unidadeId ?? null }));

    // O PAPO FORA DO ASSUNTO (o dono, 12/12/2026 — `fora-do-assunto.ts`): conta só no WhatsApp, Direct e Messenger, em texto,
    // figurinha, reação ou áudio ouvido, e sem nada da loja em aberto (pedido sendo montado, pedido feito, contexto não lido).
    // Depois da despedida, a mensagem nova passa pela conferência leve: segue fora do assunto, o atendente fica calado.
    const canal = canalDaMensagem(msg);
    // O que a loja mandou e o caso que a equipe encerrou depois da última resposta (só no WhatsApp de telefone; nunca lança).
    const depois = canal === 'whatsapp' ? await this.memoria.oQueAconteceuDepois(tenantId, String(msg.de ?? ''), vezes[vezes.length - 1]?.em ?? null) : '';
    // A FALA QUE NÃO ESPERA A IA (AG5 do plano dos agentes, `atendimento/fala-delicada.ts`): alguém passou mal, menor de 18 com
    // bebida alcoólica, os dados pessoais. Ela nunca é "papo fora do assunto" e a equipe é chamada antes de a IA responder.
    const falasDeAntes = vezes.map((v) => v.pergunta);
    const delicada = falaDelicada(pergunta, { antes: falasDeAntes });
    // Os dados pessoais, no WhatsApp, a IA atende com a ferramenta `pedido_dos_dados` (CD4): a equipe só entra se isso não acontecer.
    const osDados = new OsDadosNaVez({ canal, provedor: msg?.provedor, fala: delicada, ultimaVez: vezes[vezes.length - 1] });
    const naHora = osDados.pediu ? null : delicada;
    const contaOPapo =
      limiteDoPapo > 0 &&
      !delicada &&
      !osDados.seguindo &&
      papoPodeContar({
        canal,
        tipo: msg?.tipo,
        contextoLido: contexto != null,
        emCurso: !!contexto?.emCurso,
        pedidoFeito: !!contexto?.pedidoFeito,
        audioSemEntender: veioDeAudio && lida.pergunta === AUDIO_SEM_ENTENDER,
        retomada: !!opcoes.retomada || !!opcoes.antes?.length,
      });
    const momento = contaOPapo ? momentoDoPapo(vezes, limiteDoPapo) : ({ fase: 'normal' } as const);
    if (momento.fase === 'encerrado') {
      const conf = await this.conferirOAssunto(tenantId, conversa, pergunta, pedirAIa, modelo, fimDoPrazo);
      if (conf.leitura === 'fora') {
        return this.ficarCalado(msg, {
          tenantId,
          conversa,
          pergunta,
          canal,
          modelo,
          inicio,
          msInstrucoes,
          msContexto,
          msAudio: audio ? audio[1] : null,
          veioDeAudio,
          conf,
        });
      }
    }
    // A conversa calada que volta a ter resposta (voltou à loja, mandou foto, pedido aberto): a chegada não mostrou o
    // "digitando" — ele volta agora, até a resposta sair.
    if (canal === 'whatsapp' && desmarcarCalada(tenantId, msg.de)) {
      const ids = idsDaMensagem(msg);
      this.ferramentas.voltarODigitando(tenantId, { instancia: msg.instancia, phoneNumberId: msg.phoneNumberId, para: msg.de, mensagemId: ids[ids.length - 1] });
    }
    // A equipe na hora, pela MESMA ferramenta da IA (a fila, o horário da equipe, o aviso ao gerente): o `executar` nunca lança, e
    // o aviso diz à IA se deu certo — ela escreve a resposta já sabendo (a regra do dono: a IA conversa, o código garante).
    const chamado = naHora ? await this.ferramentas.executar('chamar_atendente', chamadoDaFala(naHora, pergunta), c) : null;
    // O RESUMO NA CHEGADA (o dono, 24/12/2026): o cliente que acabou de pedir no cardápio e chega pelo botão do WhatsApp ("acabei
    // de fazer o pedido Nº 98…") recebe o resumo do pedido dele na hora, pela MESMA ferramenta da IA (`resumo_do_pedido`). A IA
    // escreve depois, já sabendo que saiu — e a resposta dela pode ficar vazia (ERR-1213).
    const chegada = !delicada && !veioDeAudio && canal === 'whatsapp' ? chegadaDeQuemAcabouDePedir(lida.pergunta) : null;
    const resumoDaChegada = chegada ? await this.ferramentas.executar('resumo_do_pedido', { numero: chegada.numero, chegada: true }, c) : null;
    // "Quero acompanhar meu pedido!" (o botão do Anota AI, ERR-2056): o pedido pode estar a segundos de entrar — procura de novo antes.
    const naoChegou =
      !delicada && !veioDeAudio && canal === 'whatsapp' && !opcoes.pedir && !opcoes.retomada && querAcompanharOPedido(lida.pergunta)
        ? await this.esperarOPedido(msg, c, inicio)
        : false;
    const dicaDaChegada = naoChegou ? DICA_DO_PEDIDO_QUE_NAO_CHEGOU : dicaDoResumoDaChegada(resumoDaChegada);
    const dicaDelicada = naHora ? dicaDaFala(naHora, chamado) : menorNaConversa(falasDeAntes) ? DICA_DO_MENOR_ANTES : '';
    // O número sozinho depois de um menu vai à IA com a opção que ele escolhe (B10 da avaliação, 02/12/2026).
    const dicaDoNumero = veioDeAudio ? '' : dicaDoNumeroDoMenu(lida.pergunta, vezes[vezes.length - 1]);
    // A opção que o número escolhe (a 10ª rodada, 03/12/2026): o horário vai como o Regem ofereceu (B11), o "Ver cardápio" pede o
    // link (A11) e o menu de uma opção que sobrou do anterior sai (A8).
    const escolhida = veioDeAudio ? null : opcaoEscolhidaDoMenu(lida.pergunta, vezes[vezes.length - 1]);
    // O "Pode registrar" (ou "sim", "1") com a conferência da MUDANÇA aberta é o "Pode alterar" (C7 da avaliação, 02/12/2026).
    // O número que escolhe a opção de OUTRO menu não é o sim da mudança (ERR-2158).
    const dicaDaMudanca = veioDeAudio ? '' : dicaDaConfirmacaoDaMudanca(escolhida ?? lida.pergunta, contexto);
    // O "Pode registrar" num menu de Sim ou Não do atendente é o sim (C11 da 14ª rodada, 04/12/2026). A conferência da mudança tem a dela.
    const dicaDoSim = veioDeAudio || dicaDaMudanca ? '' : dicaDoSimDoMenu(lida.pergunta, vezes[vezes.length - 1]);
    // O papo fora do assunto: as anteriores seguidas chegaram a limite − 1 — se esta também for, a despedida (verdadeira).
    const dicaDoPapo = momento.fase === 'despedir' ? dicaDaDespedida(momento.seguidas) : '';
    const dicas = [dicaDaChegada, dicaDoNumero, dicaDaMudanca, dicaDoSim, dicaDoPapo, dicaDelicada, osDados.dica].filter(Boolean).join('\n');
    // B3 da 21ª rodada (ERR-1406): o "2" sozinho que escolhe "Quero pedir por aqui" vai à IA como a opção (com a dica) — com o número
    // à vista, ela o leu como quantidade ("dois Trios"). A memória e os filtros seguem com o que o cliente mandou.
    const opcaoDoNumero = veioDeAudio ? null : perguntaDoNumeroDoMenu(lida.pergunta, vezes[vezes.length - 1]);
    const perguntaDaIa = opcaoDoNumero ? [...(opcoes.antes ?? []), opcaoDoNumero].join('\n') : pergunta;
    const comDica = cobrir(dicas ? `${perguntaDaIa}\n${dicas}` : perguntaDaIa);
    const perguntaParaAIa = opcoes.retomada ? comDica + AVISO_DA_RETOMADA : comDica;
    // ERR-2158: o "1" anotado como o "Pode registrar" era a escolha de outro menu — a anotação sai antes de a IA ler o pedido.
    const eraDeOutroMenu = !veioDeAudio && contexto?.pedido?.proximo?.confirmado === true && numeroDeOutroMenu(lida.pergunta, escolhida);
    if (eraDeOutroMenu) await this.ferramentas.naoEraConfirmacao(tenantId, String(msg.de ?? ''));
    // …e a mensagem que só confirma o resumo não muda o pedido: até o `registrar_pedido`, a ferramenta que o mudaria não roda.
    let soConfirmou = !eraDeOutroMenu && !veioDeAudio && !opcoes.antes?.length && soConfirmouOResumo(opcaoDoNumero ?? lida.pergunta, contexto, vezes[vezes.length - 1]);

    // 3. O laço, com a trava do 2.9.2. A5: o esforço pelo momento — médio com um pedido sendo montado, baixo no resto.
    const emCurso = !!contexto?.emCurso;
    const esforco = esforcoDoAtendente(process.env, emCurso);
    // A2 (medido em 29/11): a "situação da loja agora" traz a hora com os minutos — sai do trecho em cache e vai antes do bloco
    // da conversa (o mesmo texto, na mesma ordem), senão cada mensagem regravava as instruções inteiras no cache.
    const { fixas: fixasDaLoja, agora: situacaoDeAgora } = separarAgoraDasInstrucoes(instrucoes || INSTRUCOES_DE_RESERVA);
    // O papo fora do assunto: a marca `ASSUNTO: fora` no fim da resposta (tirada antes de enviar). Texto fixo, no trecho em cache.
    const fixas = `${fixasDaLoja}\n\n${INSTRUCAO_DO_ASSUNTO}`;
    // ERR-1707: no chat do iFood e da 99, o pedido da conversa (o campo `pedido` que a ponte montou) vai junto — sem ele a IA
    // não sabia a situação e passava à equipe o "já saiu?".
    const daConversa = [
      situacaoDeAgora,
      // AP4: na loja que tirou a bebida da internet, a regra dela vai fora do trecho em cache (só existe depois de 17/03/2027).
      typeof contexto?.bebidaAlcoolica === 'string' ? contexto.bebidaAlcoolica : '',
      sistemaDaConversa({
        nome: veu ? veu.nome : msg?.nome,
        veioDeAudio,
        resumo: cobrir(resumoDoCliente(contexto)),
        impaciente: msg?.impaciente,
        pedidoDoChat: pedidoDoChatParaAIa(msg, cobrir),
      }),
      depois,
      veu ? AVISO_DO_VEU : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    // A2 (medido em 29/11: 5 de 7 respostas começavam por ele, 2,5 a 5,3 s cada): o ver_pedido devolve exatamente o contexto lido
    // no começo desta resposta (a mesma consulta) enquanto nada mudou o pedido. Depois de uma ação (mexer, definir, registrar,
    // cancelar) ou de o cliente escrever no meio, ele consulta de novo.
    let contextoVale = contexto != null && !chamado && !eraDeOutroMenu;
    // Q3 (o jeito, 02/12/2026): o que o Regem JÁ MANDOU ao cliente nesta resposta (o resumo, o registro, a conferência ou o
    // feito da mudança, o Pix) — a resposta da IA perde o que só repete isso, e pode não sair nada.
    const mandados: string[] = [];
    const mandadoNaChegada = textoQueOSistemaMandou(resumoDaChegada?.dados);
    if (mandadoNaChegada) mandados.push(mandadoNaChegada);
    // Os botões que foram na última mensagem do passo (ERR-2158): vão à memória, para o número seguinte achar a opção que o cliente viu.
    let botoesDoPasso = opcoesDoPasso(resumoDaChegada?.dados);
    // A9 da 9ª rodada (ERR-1252): o link do cardápio que uma ferramenta devolveu NESTA resposta — o do cliente (link_personalizado)
    // vale mais que o da loja (consultar_loja). Se a resposta anunciar o link sem o endereço, ele vai junto (`porOLinkAnunciado`).
    let linkDaVez: string | null = null;
    // …e o da loja: vem junto do horário no consultar_loja, sem dizer que a resposta fala do cardápio (C18, ERR-1984).
    let linkDaLoja: string | null = null;
    // F6 da 15ª rodada: o link de ACOMPANHAR o pedido mais recente em andamento que o pedidos_do_cliente devolveu nesta resposta.
    let linkDeAcompanharDaVez: string | null = null;
    // C16 da 22ª rodada (ERR-1444) e ERR-2055: o que esse pedido avisa por aqui (a chegada, a saída, o pronto). Sem consulta nesta
    // resposta, vale a última da conversa (ERR-2175) — "quando sair, te aviso" veio numa resposta sem consulta nenhuma.
    let avisosDaVez: AvisosDoPedido | null = null;
    let avisosDaResposta = avisosDaConversa(vezes);
    // C26 (ERR-2144): nesta resposta houve uma procura de verdade (o número, um produto ou o valor)? Só com o nome, nada é procurado.
    let procurouOPedido = false;
    // Os links que o Regem devolveu nesta conversa: um endereço do nosso site fora daqui a IA inventou (`trocarLinkInventado`).
    // Os links que a loja escreveu numa resposta ensinada: a linha que cita aquele site leva o dele, nunca o do nosso cardápio.
    const daLojaEnsinados = linksEnsinados(instrucoes);
    const linksDoRegem = paginasDosLinks(instrucoes, contexto, depois, resumoDaChegada?.dados, ...vezes.map((v) => v.resposta));
    const executarAFerramenta = async (nome: string, entrada: unknown) => {
      if (nome === 'ver_pedido' && contextoVale) return { ok: true, dados: structuredClone(contexto) };
      // A equipe já foi chamada nesta resposta: a IA recebe o mesmo retorno. Uma segunda chamada acharia a conversa "já com a
      // equipe" e o chat do iFood, o da 99 e o Direct calariam a resposta que ainda vai sair (V83).
      if (nome === 'chamar_atendente' && chamado?.ok) return chamado;
      if (soConfirmou && MUDAM_O_PEDIDO_EM_MONTAGEM.has(nome)) {
        this.logger.warn(`${nome} não rodou: a mensagem do cliente só confirmou o resumo`);
        return { ok: true, dados: { ...RECUSA_DE_QUEM_SO_CONFIRMOU } };
      }
      if (nome === 'registrar_pedido') soConfirmou = false;
      if (!SO_LEEM.has(nome)) contextoVale = false;
      // O horário: como o Regem ofereceu, quando escolhido pelo número (B11 da 10ª rodada), e com o período que o cliente disse (B11 da 14ª).
      // A localização que o cliente acabou de mandar vai à taxa e ao endereço mesmo quando a IA não a repassa (ERR-1894).
      const daVez =
        nome === 'mexer_no_pedido'
          ? horarioComOPeriodoDoCliente(horarioDaOpcaoEscolhida(entrada, escolhida), lida.pergunta)
          : comALocalizacaoDoCliente(nome, entrada, pergunta);
      const feito = await this.ferramentas.executar(nome, daVez, c);
      const mandado = textoQueOSistemaMandou(feito?.dados);
      if (mandado) {
        mandados.push(mandado);
        botoesDoPasso = opcoesDoPasso(feito?.dados);
      }
      for (const p of paginasDosLinks(feito?.dados)) linksDoRegem.add(p);
      osDados.aoUsar(nome, feito);
      const dados: any = feito?.ok ? feito.dados : null;
      if (nome === 'pedidos_do_cliente' && ['numero', 'produto', 'valorTotal'].some((k) => String((daVez as any)?.[k] ?? '').trim())) procurouOPedido = true;
      // O pedido novo é outro: o que se leu do anterior não vale para ele.
      if (nome === 'registrar_pedido' && feito?.ok) avisosDaVez = avisosDaResposta = null;
      if (nome === 'link_personalizado' && typeof dados?.url === 'string') linkDaVez = dados.url;
      else if (nome === FERRAMENTA_DOS_DADOS) linkDaVez = osDados.linkDoCardapio ?? linkDaVez;
      else if (nome === 'consultar_loja' && typeof dados?.linkCardapio === 'string') linkDaLoja = dados.linkCardapio;
      else if (nome === 'pedidos_do_cliente' && dados) {
        // Com o número do pedido (22/12/2026), a resposta é o achado e a lista do telefone: o link é SÓ o do pedido achado
        // NESTE telefone. O de outro telefone não leva o acompanhar (`pedidoDeOutroTelefone`), e o de outro pedido deste
        // telefone não entra na resposta sobre o número que o cliente disse.
        const lista: any[] = Array.isArray(dados) ? dados : ['deste_telefone', 'codigo_de_entrega'].includes(dados.achadoPor) ? [dados.achado] : [];
        const doAcompanhar = lista.map((p: any) => p?.acompanhar).find((a: any) => typeof a?.linkAcompanhar === 'string' && !!a.linkAcompanhar);
        if (doAcompanhar) {
          linkDeAcompanharDaVez = doAcompanhar.linkAcompanhar;
          avisosDaVez = avisosDoAcompanhar(doAcompanhar);
        } else if (dados.achado?.deOutroTelefone === true) avisosDaVez = AVISOS_DE_OUTRO_TELEFONE;
        if (avisosDaVez) avisosDaResposta = avisosDaVez;
      }
      return feito;
    };
    // No véu, o que a IA leu nas consultas desta resposta (o nome do entregador, o do produto): não é nome que ela inventou.
    const lidoNasConsultas: string[] = [];
    const portas = {
      pedir: pedirAIa,
      // Com o véu: a ferramenta recebe o dado do cliente (o recado sai inteiro) e a IA lê o retorno com as marcas.
      executar: veu
        ? async (nome: string, entrada: unknown) => {
            const feito = await executarAFerramenta(nome, veu.descobrir(entrada));
            const dados = veu.cobrirTudo(feito.dados);
            if (SO_LEEM.has(nome)) lidoNasConsultas.push(JSON.stringify(dados ?? ''));
            return { ...feito, dados };
          }
        : executarAFerramenta,
      modelo,
      esforco,
      recurso: RECURSO_DO_ATENDENTE,
      fimDoPrazo,
      // F2a da Q9: o chat do iFood e da 99 recebe a lista dele (sem montar pedido; com o recado à entrega).
      ferramentas: ferramentasDoCanal(canalDaMensagem(msg)),
      // Os agentes: parou no meio, a próxima volta e a próxima ferramenta não saem. A conta da chamada repetida leva a CONVERSA:
      // muitos clientes pedindo a mesma coisa no pico não são um laço.
      ...(opcoes.pedir || !this.agentes
        ? {}
        : {
            podeAgir: async () => !(await parado()),
            contarChamada: (nome: string, entrada: unknown, resultado: string) => this.agentes!.chamada(AGENTE_ATENDENTE, onde, conversa, nome, entrada, resultado),
          }),
      // A3: o que o cliente escreveu no meio entra nesta mesma resposta (só o WhatsApp tem "resposta em andamento").
      ...(canalDaMensagem(msg) === 'whatsapp'
        ? {
            chegou: () => {
              const c2 = tirarOQueChegou(msg.tenantId, msg.de);
              if (c2) contextoVale = false; // um "sim" no meio pode ter anotado a confirmação: o pedido se lê de novo
              if (c2) soConfirmou = false; // …e o que chegou pode pedir mudança
              return c2;
            },
          }
        : {}),
    };
    // C7 e C10 da 20ª rodada (ERR-1402): a fala de bastidor ("Sua resposta pode ficar vazia.", "Empty response since…") sai já
    // aqui — antes do "Confere a resposta", para a resposta que era só isso contar como vazia.
    // O papo fora do assunto: a linha `ASSUNTO: fora` sai antes de tudo (o cliente nunca a vê; sozinha, a resposta é vazia).
    // A frase em inglês que escapa sai aqui também — menos para quem escreve em inglês (a noite de 27/12/2026).
    const emIngles = clienteEscreveEmIngles([pergunta, ...falasDeAntes]);
    // No véu: o que o cliente escreveu e o pedido, sem as respostas de antes (um nome inventado lá não vira conhecido).
    const oQueAIaLeu = () => [daConversa, perguntaParaAIa, ...lidoNasConsultas, ...memoria.filter((m) => m.role === 'user').map((m) => m.content)];
    // E2 e G5 da rodada de 01/01/2027: a hesitação da IA ("Anotado, Beatriz? Não, …então:") e, no véu, o nome que ela inventou.
    const textoDe = (r: FimDoLaco) => {
      const semBastidor = r.motivo === null ? trocarAFerramentaPeloSistema(tirarAPerguntaASiMesmo(tirarORascunho(tirarFalaDeBastidor(separarOAssunto(r.texto).texto)))) : '';
      const texto = emIngles ? semBastidor : tirarOIngles(semBastidor);
      return veu ? veu.descobrir(trocarONomeInventado(texto, oQueAIaLeu(), veu.nome)) : texto;
    };
    let r: FimDoLaco = await responderNoLaco(portas, fixas, daConversa, memoria, perguntaParaAIa);
    let trilhaDoLaco = r.trilha;
    let consultas = [...(chamado?.ok ? ['chamar_atendente'] : []), ...(resumoDaChegadaAchou(resumoDaChegada) ? ['resumo_do_pedido'] : []), ...r.consultas];
    const chegaram = { textos: [...r.chegaram.textos], ids: [...r.chegaram.ids] };
    let trava: string | null = null;
    let falha: string | null = r.motivo === 'falha_da_ia' || r.motivo === 'nao_fechou' || r.motivo === 'sem_prazo' ? r.motivo : null;
    if (!falha && r.motivo !== 'agente_parado') {
      const conf = conferirResposta({
        texto: textoDe(r),
        usouFerramenta: r.usouFerramenta || !!chamado?.ok || resumoDaChegadaAchou(resumoDaChegada),
        emCurso,
        tentativa: 0,
        oSistemaMandou: mandados.length > 0,
        faltamOsDados: osDados.falta(textoDe(r)),
      });
      if (conf.tentarDeNovo) {
        trava = conf.motivo;
        // A 2ª tentativa leva também o que chegou no meio da 1ª (já tirado da fila: senão, se perderia).
        const perguntaDaSegunda = [perguntaParaAIa, ...chegaram.textos].join('\n') + avisoParaTentarDeNovo(conf.motivo, r.usouFerramenta);
        const r2 = await responderNoLaco(portas, fixas, daConversa, memoria, perguntaDaSegunda);
        trilhaDoLaco = somar(trilhaDoLaco, r2.trilha);
        consultas = [...consultas, ...r2.consultas];
        chegaram.textos.push(...r2.chegaram.textos);
        chegaram.ids.push(...r2.chegaram.ids);
        r = r2;
        if (r2.motivo === 'falha_da_ia' || r2.motivo === 'nao_fechou' || r2.motivo === 'sem_prazo') falha = r2.motivo;
        // A segunda nunca tenta de novo: vazia → o caminho de falha; sem ferramenta → a resposta segue.
        else if (r2.motivo !== 'agente_parado' && conferirResposta({ texto: textoDe(r2), usouFerramenta: r2.usouFerramenta, emCurso, tentativa: 1, oSistemaMandou: mandados.length > 0 }).vazia) falha = 'vazia';
      } else if (conf.vazia) {
        falha = 'vazia';
      }
    }

    // O que o cliente escreveu ENQUANTO a IA respondia também conta: ela leu, mas se não chamou a equipe, o Regem chama.
    const chegou = chamado ? null : falaDelicada(chegaram.textos.join('\n'), { antes: [...falasDeAntes, pergunta] });
    const noMeio = chegou === 'dados' && osDados.cuidou ? null : chegou;
    // O pedido sobre os dados que nem a segunda tentativa levou a algum lugar (ou a IA caiu): a equipe é chamada, e o cliente fica sabendo só disso.
    const semNinguem = !noMeio && r.motivo !== 'agente_parado' && osDados.falta(falha ? '' : textoDe(r));
    let jaChamou = chamado;
    if ((noMeio || semNinguem) && !consultas.includes('chamar_atendente')) {
      jaChamou = await this.ferramentas.executar('chamar_atendente', noMeio ? chamadoDaFala(noMeio, chegaram.textos.join('\n')) : chamadoDaFala('dados', pergunta), c);
      if (jaChamou.ok) consultas.push('chamar_atendente');
    }
    if (semNinguem) falha ??= 'dados_sem_ferramenta';

    // Os agentes: parou no meio desta resposta (ou enquanto a IA escrevia). O que o cliente já confirmou e foi gravado fica, com a
    // resposta que diz o que foi feito; sem nada feito, a resposta não sai e a conversa é da equipe.
    const mudou = trilhaDoLaco.ferramentas.filter((f) => f.ok && !SO_LEEM.has(f.nome) && f.nome !== 'chamar_atendente' && osDados.mudouAlgo(f.nome)).map((f) => f.nome);
    if (r.motivo === 'agente_parado' || ((falha || !mudou.length) && (await parado())))
      return this.passarParaAEquipe(msg, { inicio, antes: opcoes.antes, noMeio: chegaram.textos, jaChamou: consultas.includes('chamar_atendente') ? { ok: true } : jaChamou, jaFez: mudou, laco: trilhaDoLaco });

    // O papo fora do assunto: a marca da IA nesta vez (a da resposta que saiu). Na vez da despedida, a conversa fica encerrada.
    const foraDaIa = !falha && r.motivo === null && separarOAssunto(r.texto).fora;
    const assunto: MarcaDoAssunto | null = contaOPapo && foraDaIa ? (momento.fase === 'despedir' ? 'encerrou' : 'fora') : null;

    // 4. A resposta (UMA chamada ao `responder`). Com o que chegou no meio, a resposta cita a ÚLTIMA mensagem do cliente.
    const msgDaResposta = chegaram.ids.length ? { ...msg, mensagemIds: [...idsDaMensagem(msg), ...chegaram.ids] } : msg;
    const perguntaDaVez = [pergunta, ...chegaram.textos].join('\n');
    // Q3: com a mensagem do passo já enviada, a resposta perde o que só a repete. Na conversa por áudio fica como veio (a voz
    // diz que o resumo foi por escrito).
    // C12 da 15ª rodada: a frase que desdiz um valor já dito sem pôr o certo no lugar sai (a 1ª tentativa pode já ter feito a ação).
    // A7 e B4 da 17ª rodada: o tropeço que o próprio atendente desfez na vez ("apaguei sem querer e já pus de volta") sai também.
    // A9 da 18ª rodada: a abertura que cobra ("Já respondi isso:", "Como eu disse,") sai do começo da frase.
    // C1 e C16 da 20ª rodada (ERR-1403): o "se passar das 22h54, é só me chamar" já dito nesta conversa não se repete sem o cliente falar disso.
    // C16 da 22ª rodada (ERR-1444): com o pedido da vez sem aviso de chegada, "quando ele chegar, eu aviso por aqui" sai. Quem pediu o
    // aviso lê a verdade no lugar, e a promessa que se cumpre ("assim que sair", no pedido do nosso cardápio) fica (ERR-2175).
    // C16 da 24ª rodada (ERR-1453): o "Oi, Nome!" de novo no meio da conversa sai (a última resposta há menos de 1 hora).
    // C12 da 25ª rodada (ERR-1457): o "é só me chamar 😊" já dito nesta conversa não se repete.
    const semDesdizer = tirarASaudacaoRepetida(
      tirarAPromessaDeAviso(
        tirarOConviteRepetido(
          tirarOSePassarRepetido(tirarOJaRespondi(tirarODesdizer(semACorrecaoDeBastidor(tirarOTropecoDesfeito(textoDe(r))))), vezes.map((v) => v.resposta), perguntaDaVez),
          vezes.map((v) => v.resposta),
        ),
        !!avisosDaResposta?.semAviso,
        !!avisosDaResposta?.semAvisoDoPronto,
        { ...avisosDaResposta, pediu: pediuUmAviso(perguntaDaVez) },
      ),
      vezes[vezes.length - 1],
    );
    // C26 (ERR-2144): "procurei pelo nome e não apareceu" sem procura nenhuma vira a verdade.
    // C17 (ERR-2145): "com previsão até as 16h27", dito às 16h32, vira "a previsão, que era até as 16h27, já passou".
    // C1 da rodada de 01/01/2027: "a loja já tem o código para informar ao entregador" vira "diga a ele o código".
    const semProcuraInventada = dizerQuemFalaOCodigo(dizerQueAPrevisaoPassou(trocarAProcuraPeloNome(semDesdizer, procurouOPedido), horaAgora()));
    let semEco = mandados.length && !veioDeAudio ? tirarOEcoDoPasso(semProcuraInventada, mandados) : semProcuraInventada;
    // A9 e A10 da 9ª rodada: o link anunciado vai junto (ERR-1252) e o link já mandado nesta conversa não se repete sem o cliente
    // pedir (ERR-1254). A memória guarda o resultado — o que o cliente recebeu.
    // A10 da 16ª rodada: o link do cardápio anunciado sem nenhuma ferramenta de link nesta resposta — o Regem busca o do cliente
    // (link_personalizado, só leitura; só onde a ferramenta funciona) para ele ir junto, em vez da frase pendurada.
    // PC-4 (11/12/2026): com a linha `CARDAPIO: imagem`, o "te mando o cardápio em fotos 👇" anuncia as IMAGENS, que vão depois do
    // texto com o link na legenda — o link não entra no texto (o cliente disse que o link não abre, ou pediu as fotos). Anunciou
    // as imagens e esqueceu a linha: o Regem põe a linha (ERR-1252 — o que a IA anuncia, o envio garante). Só no WhatsApp.
    const noWhatsapp = ['whatsapp', 'teste'].includes(String(canalDaMensagem(msg)));
    const esqueceuAsImagens = !falha && noWhatsapp && !separarCardapio(semEco).cardapio && anunciaOCardapioEmImagem(semEco);
    if (esqueceuAsImagens) semEco = `${semEco}\nCARDAPIO: imagem`;
    const vaoAsImagens = separarCardapio(semEco).cardapio;
    const buscarOLinkDoCliente = async () => {
      if (linkDaVez || linkDaLoja || !noWhatsapp) return;
      const l: any = await this.ferramentas.executar('link_personalizado', {}, c).catch(() => null);
      if (l?.ok && typeof l?.dados?.url === 'string') linkDaVez = l.dados.url;
    };
    if (!falha && !vaoAsImagens && anunciaLinkDoCardapioSemEndereco(semEco, linkDeAcompanharDaVez, daLojaEnsinados)) await buscarOLinkDoCliente();
    // O link que a loja ensinou para outro assunto, mandado como se fosse o cardápio (ERR-2133): vai o do cliente no lugar. Sem o certo,
    // fica como a IA escreveu — o anúncio sem link nenhum é pior.
    const deOutroLugar = falha ? null : linkDeOutroLugar(semEco, daLojaEnsinados, [perguntaDaVez, escolhida, vezes[vezes.length - 1]?.pergunta, vezes[vezes.length - 1]?.resposta]);
    if (deOutroLugar) {
      await buscarOLinkDoCliente();
      const certo = linkDaVez ?? linkDaLoja;
      this.logger.warn(`a resposta mandava o link ensinado de outro lugar como se fosse o cardápio: ${certo ? 'foi trocado pelo do cardápio' : 'ficou (sem o link do cardápio agora)'}`);
      if (certo) semEco = semEco.split(deOutroLugar).join(certo);
    }
    // A página de vagas mandada a quem pediu o cardápio (ERR-2189): vai o link do cliente no lugar. Sem ele, o endereço errado sai.
    const dasVagas = falha ? null : linkDasVagasForaDoAssunto(semEco, [perguntaDaVez, escolhida, vezes[vezes.length - 1]?.pergunta, vezes[vezes.length - 1]?.resposta]);
    if (dasVagas) {
      await buscarOLinkDoCliente();
      const certo = linkDaVez ?? linkDaLoja;
      this.logger.warn(`a resposta mandava a página de vagas fora do assunto: ${certo ? 'foi trocada pelo link do cardápio' : 'saiu'}`);
      semEco = semEco.split(dasVagas).join(certo ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    // O link do nosso site que ninguém devolveu: vai o do cliente (buscado agora, se preciso) no lugar.
    if (!falha && temLinkInventado(semEco, linksDoRegem)) {
      await buscarOLinkDoCliente();
      this.logger.warn(`a resposta trazia um link do nosso site que o Regem não devolveu: ${linkDaVez ?? linkDaLoja ? 'foi trocado pelo do cardápio' : 'saiu'}`);
      semEco = trocarLinkInventado(semEco, linksDoRegem, linkDaVez ?? linkDaLoja);
    }
    const comOAnunciado = vaoAsImagens ? semEco : osDados.comOLink(porOLinkAnunciado(semEco, linkDaVez ?? linkDaLoja, linkDeAcompanharDaVez, !!linkDaVez, daLojaEnsinados));
    const oQueEleQuis = escolhida ? `${perguntaDaVez}\n${escolhida}` : perguntaDaVez;
    // A noite de 29/12/2026 (ERR-2104): quem pede para acompanhar recebe o link do pedido, com qualquer frase da IA.
    const comOLink = !falha && !vaoAsImagens && noWhatsapp ? porOLinkDeAcompanhar(comOAnunciado, linkDeAcompanharDaVez, oQueEleQuis) : comOAnunciado;
    // A 10ª rodada (03/12/2026): o "1" que escolhe "Ver cardápio" pede o link e a recusa do link na conversa vale (A11, F3); a
    // opção que só abre o link que já vai na mensagem, a opção que não é escolha (B13) e a sobra do menu escolhido (A8) saem —
    // na memória também, para o número seguinte achar a opção que o cliente viu.
    const semLinkRepetido = osDados.linkDoCardapio
      ? comOLink
      : tirarLinkRepetido(
          comOLink,
          vezes.map((v) => v.resposta),
          oQueEleQuis,
          vezes.map((v) => v.pergunta),
        );
    // B4 da 17ª rodada: o cliente que vai ver e volta não recebe opções (os botões pediam a escolha que ele acabou de adiar).
    const respostaDaIa = tirarSobraDoMenu(
      tirarOpcoesSemSentido(tirarOpcoesQuandoVaiVoltar(semLinkRepetido, perguntaDaVez)),
      vezes[vezes.length - 1],
      escolhida,
    );
    const soOPasso = !falha && mandados.length > 0 && !respostaDaIa.trim();
    // O mesmo menu da resposta anterior não sai de novo (A1/A2/A5/C2 da 6ª rodada) — só no envio: a memória guarda o menu, para o
    // número que o cliente mandar depois ainda achar a opção (`dicaDoNumeroDoMenu`).
    const paraEnviar = veioDeAudio ? respostaDaIa : tirarMenuRepetido(respostaDaIa, vezes[vezes.length - 1]);
    // ERR-2005 (25/12/2026): só uma reação que não vale ("REACAO: 🤝") — não há o que mandar e não é falha.
    const soReacaoRecusada = !falha && soReacaoQueNaoVale(paraEnviar);
    let msVoz: number | null = null;
    let msPiso = 0;
    let falou = false;
    const t4 = Date.now();
    try {
      if (falha) {
        await this.caminhoDeFalha(msgDaResposta, jaChamou);
      } else if (soOPasso || soReacaoRecusada) {
        // Nada de novo para dizer: o cliente já recebeu a mensagem do passo (ou a IA quis só reagir, com um emoji que não vale).
        // Só encerra a vez (o "digitando" e o que chegou).
        if (soReacaoRecusada) this.logger.warn(`a resposta era só uma reação que não vale; a vez encerrou sem texto: ${paraEnviar.trim().slice(0, 40)}`);
        await this.ferramentas.encerrarSemTexto({ instancia: msg.instancia, phoneNumberId: msg.phoneNumberId, para: msg.de });
      } else {
        const prep = prepararResposta({ bruto: paraEnviar, msg: msgDaResposta, pergunta: perguntaDaVez, tomDoCliente: tom });
        let audioBase64: string | null = null;
        if (prep.falar) {
          // "Gravando…" enquanto a voz sai (Q7, 30/11/2026 — na loja por QR; a API oficial só tem o "digitando").
          this.ferramentas.mostrarGravando(String(msg.tenantId ?? ''), { instancia: prep.instancia, phoneNumberId: prep.phoneNumberId, para: prep.para });
          const tv = Date.now();
          audioBase64 = await this.ferramentas.falar({ instancia: prep.instancia, phoneNumberId: prep.phoneNumberId, texto: prep.falado, tom: prep.tomDoCliente, pergunta: prep.perguntaDoCliente });
          msVoz = Date.now() - tv;
        }
        const base = { instancia: prep.instancia, phoneNumberId: prep.phoneNumberId, para: prep.para, opcoes: prep.opcoes, opcoesComo: prep.opcoesComo, responderA: prep.responderA, jid: prep.jid };
        if (audioBase64) {
          falou = true;
          await this.ferramentas.responder({ ...base, texto: prep.textoJuntoDaVoz || undefined, audio: { base64: audioBase64, mime: 'audio/ogg' } });
        } else {
          // NUNCA INSTANTÂNEO (Q7, o dono — 09/12/2026): a resposta de texto do WhatsApp espera o piso pelo tamanho, contado
          // da última mensagem do cliente, com o "digitando" ainda no ar (ele só para no `responder`); o impaciente, um piso
          // menor. A voz fica fora (a geração dela já leva o tempo, com o "gravando"). O que o cliente escrever nessa espera
          // segue a regra de sempre da resposta em andamento (`fimDaResposta`).
          if (canalDaMensagem(msg) === 'whatsapp') {
            msPiso = await esperarOPiso({ texto: prep.texto, impaciente: !!msg?.impaciente, timestamp: msg?.timestamp });
          }
          await this.ferramentas.responder({ ...base, texto: prep.texto });
        }
      }
    } catch (e: any) {
      this.logger.error(`a resposta do atendente não saiu: ${e?.message ?? e}`);
    }
    // A despedida saiu: a mensagem seguinte chega sem "digitando" (a conversa calada — `conversa-calada.ts`).
    if (assunto === 'encerrou' && canal === 'whatsapp') marcarCalada(tenantId, msg.de);
    const msResposta = Math.max(0, Date.now() - t4 - msPiso);

    // 5. A memória e a trilha.
    const trilha: TrilhaDaResposta = {
      modelo,
      esforco,
      ms: Date.now() - inicio,
      msInstrucoes,
      msContexto,
      msAudio: audio ? audio[1] : null,
      msVoz,
      msPiso,
      msResposta,
      chamadas: trilhaDoLaco.chamadas,
      tokensEntrada: trilhaDoLaco.tokensEntrada,
      tokensCacheEscrita: trilhaDoLaco.tokensCacheEscrita,
      tokensCacheLeitura: trilhaDoLaco.tokensCacheLeitura,
      tokensSaida: trilhaDoLaco.tokensSaida,
      msDaIa: trilhaDoLaco.msDaIa,
      ferramentas: trilhaDoLaco.ferramentas,
      trava,
      falha,
      audio: veioDeAudio,
      falou,
      chegaramNoMeio: chegaram.textos.length,
      retomada: !!opcoes.retomada,
      assunto,
      avisos: avisosDaVez,
    };
    // A memória guarda o que o cliente VIU da IA (a frase que repetia o passo nunca saiu). Sem texto, "👆" — a mensagem do passo,
    // logo acima, foi a resposta (a vez sem resposta sumiria da memória, e com ela a fala do cliente) —, com os botões que foram nela.
    if (!falha)
      await this.memoria.guardar(
        tenantId,
        conversa,
        { pergunta: perguntaDaVez, resposta: respostaNaMemoria(respostaDaIa, soOPasso, botoesDoPasso), consultas: osDados.naMemoria(consultas) },
        trilha,
      );
    this.logger.log(
      `resposta em ${(trilha.ms / 1000).toFixed(1)} s (empresa ${tenantId.slice(0, 8)}; instruções ${msInstrucoes} ms, contexto ${msContexto} ms` +
        `${trilha.msAudio != null ? `, áudio ${trilha.msAudio} ms` : ''}; IA ${trilha.chamadas}× [${trilha.msDaIa.join(', ')}] ms, cache lido ${trilha.tokensCacheLeitura}/${trilha.tokensEntrada + trilha.tokensCacheEscrita + trilha.tokensCacheLeitura} tokens` +
        `; ferramentas ${trilha.ferramentas.map((f) => `${f.nome}${f.ok ? '' : '!'} ${f.ms}`).join(', ') || 'nenhuma'}` +
        `${msVoz != null ? `; voz ${msVoz} ms` : ''}${chegaram.textos.length ? `; chegaram no meio ${chegaram.textos.length}` : ''}` +
        `${opcoes.retomada ? '; RETOMADA' : ''}${trava ? `; trava ${trava}` : ''}${falha ? `; FALHA ${falha}` : ''}` +
        `${soOPasso ? '; só a mensagem do passo' : mandados.length && semEco !== textoDe(r) ? '; eco do passo tirado' : ''}` +
        `${comOLink !== semEco ? '; link anunciado posto' : ''}${respostaDaIa !== comOLink ? '; link repetido tirado' : ''}` +
        `${!soOPasso && paraEnviar !== respostaDaIa ? '; menu repetido tirado' : ''}` +
        `${assunto === 'encerrou' ? '; papo fora do assunto: despedida' : assunto === 'fora' ? '; papo fora do assunto' : ''})`,
    );
    return trilha;
  }

  /**
   * O papo fora do assunto: a CONFERÊNCIA LEVE da mensagem nova depois da despedida — uma palavra (LOJA ou FORA), sem o
   * cardápio nem as instruções, com as duas falas anteriores de contexto. Qualquer falha (a IA, o prazo, a recusa) vale LOJA: o
   * atendente responde como sempre — o cliente nunca fica sem resposta por um erro nosso. Nunca lança.
   */
  private async conferirOAssunto(
    tenantId: string,
    conversa: string,
    pergunta: string,
    pedir: (p: PedidoDeIa) => Promise<RespostaDaIa>,
    modelo: string,
    fimDoPrazo: number,
  ): Promise<{ leitura: 'loja' | 'fora'; uso: RespostaDaIa['uso'] | null; ms: number }> {
    const t = Date.now();
    try {
      const prazoMs = Math.min(CONFERENCIA.prazoMs, fimDoPrazo - Date.now());
      if (prazoMs < 1_000) return { leitura: 'loja', uso: null, ms: 0 };
      const anteriores = await this.memoria.ultimasFalas(tenantId, conversa, 2);
      const r = await pedir({
        recurso: RECURSO_DO_ATENDENTE,
        modelo,
        maxTokens: CONFERENCIA.maxTokens,
        esforco: CONFERENCIA.esforco,
        system: SISTEMA_DA_CONFERENCIA,
        messages: mensagensDaConferencia([...anteriores, pergunta]),
        prazoMs,
      });
      return { leitura: r.recusou ? 'loja' : leituraDaConferencia(r.texto), uso: r.uso ?? null, ms: Date.now() - t };
    } catch (e: any) {
      this.logger.warn(`a conferência do papo fora do assunto falhou (o atendente responde): ${e?.message ?? e}`);
      return { leitura: 'loja', uso: null, ms: Date.now() - t };
    }
  }

  /**
   * O papo fora do assunto: a mensagem que fica SEM resposta (depois da despedida, e a conferência leve diz FORA). Guarda a vez
   * calada (a contagem e o contexto da próxima conferência), para o "digitando" e solta o que chegou no meio (`encerrarSemTexto`),
   * marca a conversa calada (a próxima chega sem o indicador) e, na conversa de teste, deixa a linha que diz por quê. Nunca lança.
   */
  private async ficarCalado(
    msg: any,
    v: {
      tenantId: string;
      conversa: string;
      pergunta: string;
      canal: string | null;
      modelo: string;
      inicio: number;
      msInstrucoes: number;
      msContexto: number;
      msAudio: number | null;
      veioDeAudio: boolean;
      conf: { uso: RespostaDaIa['uso'] | null; ms: number };
    },
  ): Promise<TrilhaDaResposta> {
    const uso = v.conf.uso;
    const trilha: TrilhaDaResposta = {
      modelo: v.modelo,
      esforco: 'nenhum',
      ms: Date.now() - v.inicio,
      msInstrucoes: v.msInstrucoes,
      msContexto: v.msContexto,
      msAudio: v.msAudio,
      msVoz: null,
      msPiso: 0,
      msResposta: 0,
      chamadas: uso ? 1 : 0,
      tokensEntrada: uso?.entrada ?? 0,
      tokensCacheEscrita: uso?.cacheEscrita ?? 0,
      tokensCacheLeitura: uso?.cacheLeitura ?? 0,
      tokensSaida: uso?.saida ?? 0,
      msDaIa: uso ? [v.conf.ms] : [],
      ferramentas: [],
      trava: null,
      falha: null,
      audio: v.veioDeAudio,
      falou: false,
      chegaramNoMeio: 0,
      retomada: false,
      assunto: 'calado',
    };
    // Primeiro a memória (a mensagem que chegou no meio, solta logo abaixo, já conta com esta vez), depois o fim da vez.
    await this.memoria.guardarCalado(v.tenantId, v.conversa, v.pergunta, trilha);
    if (v.canal === 'whatsapp') marcarCalada(v.tenantId, msg.de);
    try {
      if (v.canal === 'teste') await this.ferramentas.anotarNoTeste({ instancia: msg.instancia, para: msg.de }, LINHA_DO_TESTE_CALADO);
      await this.ferramentas.encerrarSemTexto({ instancia: msg.instancia, phoneNumberId: msg.phoneNumberId, para: msg.de });
    } catch (e: any) {
      this.logger.warn(`a vez calada não encerrou (o "digitando" para sozinho): ${e?.message ?? e}`);
    }
    this.logger.log(
      `sem resposta em ${(trilha.ms / 1000).toFixed(1)} s (empresa ${v.tenantId.slice(0, 8)}): papo fora do assunto depois da despedida` +
        `; conferência ${uso ? `${v.conf.ms} ms, ${trilha.tokensEntrada + trilha.tokensSaida} tokens` : 'sem IA'}`,
    );
    return trilha;
  }
}
