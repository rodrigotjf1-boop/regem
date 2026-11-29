import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { comMemoDaResposta } from '../../common/memo-da-resposta';
import { ehServidorLocal } from '../../common/modo';
import { FERRAMENTA_OUVIR, MOTIVO_ARGUMENTO_RECUSADO } from '../graph/graph.regras';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { Vagas } from '../mister/mister-laco';
import { MAX_BYTES_DA_MIDIA, MIMES_DO_AUDIO, OQueOuviu, PREFIXO_DA_CHAVE_DO_AUDIO, AUDIO_MAX_SEGUNDOS, duracaoDoOggOpus, oQueOGraphOuviu, tipoDoAudio } from '../mister/mister-midia.regras';
import { definirMotorDoAtendente } from '../whatsapp/entregar-ao-robo';
import {
  INSTRUCOES_DE_RESERVA,
  RECURSO_DO_ATENDENTE,
  TETOS,
  VERSAO_DO_FLUXO,
  atendeNoRegem,
  avisoParaTentarDeNovo,
  chamadoDaFalha,
  chaveDaMemoria,
  conferirResposta,
  esforcoDoAtendente,
  mensagemDeFalha,
  mensagensDaMemoria,
  modeloDoAtendente,
  perguntaDoAudio,
  perguntaDoTexto,
  prepararResposta,
  resumoDoCliente,
  simultaneasDoAtendente,
  sistemaDaConversa,
} from './atendente.regras';
import { ConversaDaFerramenta } from './atendente-ferramentas';
import { AtendenteFerramentasService } from './atendente-ferramentas.service';
import { FimDoLaco, TrilhaDoLaco, responderNoLaco } from './atendente-laco';
import { AtendenteMemoriaService } from './atendente-memoria.service';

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
}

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

  constructor(
    private readonly ia: IaEmpresaService,
    private readonly ferramentas: AtendenteFerramentasService,
    private readonly memoria: AtendenteMemoriaService,
  ) {}

  onApplicationBootstrap(): void {
    if (ehServidorLocal()) return;
    definirMotorDoAtendente({
      aceita: (msg) => this.ferramentas.estaPronto && atendeNoRegem(msg),
      atender: (msg) => {
        void this.vagas.com(() => this.responder(msg)).catch((e: any) => this.logger.error(`a resposta do atendente falhou: ${e?.message ?? e}`));
      },
    });
  }

  onModuleDestroy(): void {
    definirMotorDoAtendente(null);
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
  responder(msg: any): Promise<TrilhaDaResposta> {
    return comMemoDaResposta(() => this.responderComMemo(msg));
  }

  private async responderComMemo(msg: any): Promise<TrilhaDaResposta> {
    const inicio = Date.now();
    const fimDoPrazo = inicio + TETOS.prazoMs;
    const c = this.conversa(msg);
    const tenantId = String(msg.tenantId);
    const veioDeAudio = msg?.tipo === 'audio';
    const modelo = modeloDoAtendente();
    const esforco = esforcoDoAtendente();
    const medir = async <T>(p: Promise<T>): Promise<[T, number]> => {
      const t = Date.now();
      const v = await p;
      return [v, Date.now() - t];
    };

    // 1. As instruções, o contexto e o áudio, juntos. Falha de leitura não derruba: as instruções de reserva e sem contexto.
    const [[instrucoes, msInstrucoes], [contexto, msContexto], audio] = await Promise.all([
      medir(this.ferramentas.instrucoes(c, VERSAO_DO_FLUXO).catch((e: any) => (this.logger.warn(`as instruções não vieram (vão as de reserva): ${e?.message ?? e}`), ''))),
      medir(this.ferramentas.contexto(c).catch(() => null)),
      veioDeAudio ? medir(this.ouvir(msg)) : Promise.resolve(null),
    ]);
    const { pergunta, tom } = veioDeAudio ? perguntaDoAudio(audio ? audio[0] : null) : { pergunta: perguntaDoTexto(msg), tom: '' };

    // 2. A memória da conversa.
    const conversa = chaveDaMemoria(msg, contexto);
    const memoria = mensagensDaMemoria(await this.memoria.ler(tenantId, conversa));

    // 3. O laço, com a trava do 2.9.2.
    const daConversa = sistemaDaConversa({ nome: msg?.nome, veioDeAudio, resumo: resumoDoCliente(contexto) });
    const portas = {
      pedir: (p: any) => this.ia.pedir(tenantId, p),
      executar: (nome: string, entrada: unknown) => this.ferramentas.executar(nome, entrada, c),
      modelo,
      esforco,
      recurso: RECURSO_DO_ATENDENTE,
      fimDoPrazo,
    };
    const emCurso = !!contexto?.emCurso;
    const textoDe = (r: FimDoLaco) => (r.motivo === null ? r.texto : '');
    let r: FimDoLaco = await responderNoLaco(portas, instrucoes || INSTRUCOES_DE_RESERVA, daConversa, memoria, pergunta);
    let trilhaDoLaco = r.trilha;
    let consultas = [...r.consultas];
    let trava: string | null = null;
    let falha: string | null = r.motivo === 'falha_da_ia' || r.motivo === 'nao_fechou' || r.motivo === 'sem_prazo' ? r.motivo : null;
    if (!falha) {
      const conf = conferirResposta({ texto: textoDe(r), usouFerramenta: r.usouFerramenta, emCurso, tentativa: 0 });
      if (conf.tentarDeNovo) {
        trava = conf.motivo;
        const r2 = await responderNoLaco(portas, instrucoes || INSTRUCOES_DE_RESERVA, daConversa, memoria, pergunta + avisoParaTentarDeNovo(conf.motivo, r.usouFerramenta));
        trilhaDoLaco = somar(trilhaDoLaco, r2.trilha);
        consultas = [...consultas, ...r2.consultas];
        r = r2;
        if (r2.motivo === 'falha_da_ia' || r2.motivo === 'nao_fechou' || r2.motivo === 'sem_prazo') falha = r2.motivo;
        // A segunda nunca tenta de novo: vazia → o caminho de falha; sem ferramenta → a resposta segue.
        else if (conferirResposta({ texto: textoDe(r2), usouFerramenta: r2.usouFerramenta, emCurso, tentativa: 1 }).vazia) falha = 'vazia';
      } else if (conf.vazia) {
        falha = 'vazia';
      }
    }

    // 4. A resposta (UMA chamada ao `responder`).
    let msVoz: number | null = null;
    let falou = false;
    const t4 = Date.now();
    try {
      if (falha) {
        const chamado = await this.ferramentas.chamarAEquipe(c, chamadoDaFalha(msg)).catch((e: any) => (this.logger.warn(`o chamado do caminho de falha não abriu: ${e?.message ?? e}`), null));
        await this.ferramentas.responder(mensagemDeFalha(chamado, msg) as any);
      } else {
        const prep = prepararResposta({ bruto: textoDe(r), msg, pergunta, tomDoCliente: tom });
        let audioBase64: string | null = null;
        if (prep.falar) {
          const tv = Date.now();
          audioBase64 = await this.ferramentas.falar({ instancia: prep.instancia, phoneNumberId: prep.phoneNumberId, texto: prep.falado, tom: prep.tomDoCliente, pergunta: prep.perguntaDoCliente });
          msVoz = Date.now() - tv;
        }
        const base = { instancia: prep.instancia, phoneNumberId: prep.phoneNumberId, para: prep.para, opcoes: prep.opcoes, opcoesComo: prep.opcoesComo, responderA: prep.responderA, jid: prep.jid };
        if (audioBase64) {
          falou = true;
          await this.ferramentas.responder({ ...base, texto: prep.textoJuntoDaVoz || undefined, audio: { base64: audioBase64, mime: 'audio/ogg' } });
        } else {
          await this.ferramentas.responder({ ...base, texto: prep.texto });
        }
      }
    } catch (e: any) {
      this.logger.error(`a resposta do atendente não saiu: ${e?.message ?? e}`);
    }
    const msResposta = Date.now() - t4;

    // 5. A memória e a trilha.
    const trilha: TrilhaDaResposta = {
      modelo,
      esforco,
      ms: Date.now() - inicio,
      msInstrucoes,
      msContexto,
      msAudio: audio ? audio[1] : null,
      msVoz,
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
    };
    if (!falha) await this.memoria.guardar(tenantId, conversa, { pergunta, resposta: textoDe(r), consultas }, trilha);
    this.logger.log(
      `resposta em ${(trilha.ms / 1000).toFixed(1)} s (empresa ${tenantId.slice(0, 8)}; instruções ${msInstrucoes} ms, contexto ${msContexto} ms` +
        `${trilha.msAudio != null ? `, áudio ${trilha.msAudio} ms` : ''}; IA ${trilha.chamadas}× [${trilha.msDaIa.join(', ')}] ms, cache lido ${trilha.tokensCacheLeitura}/${trilha.tokensEntrada + trilha.tokensCacheEscrita + trilha.tokensCacheLeitura} tokens` +
        `; ferramentas ${trilha.ferramentas.map((f) => `${f.nome}${f.ok ? '' : '!'} ${f.ms}`).join(', ') || 'nenhuma'}` +
        `${msVoz != null ? `; voz ${msVoz} ms` : ''}${trava ? `; trava ${trava}` : ''}${falha ? `; FALHA ${falha}` : ''})`,
    );
    return trilha;
  }
}
