import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { soLeOsMeusAvisos } from './mister-meus-avisos';
import { FERRAMENTA_DAS_REGRAS, FERRAMENTA_DE_LEMBRAR, FERRAMENTA_DOS_MEUS_AVISOS, FERRAMENTA_DO_PIN_FALADO, FERRAMENTA_DO_QUE_FALTA, MotivoSemResposta, SAIDA_DO_RELATORIO, TETOS, TEXTOS_DO_AGENTE, blocoDaConversa, ehConsulta, ehNotaDaPalavra, filtrarSaida, fraseDoMotivo, TrocaDaMemoria, juntarPerguntas, linhasDasCitadas, semLinksNoTexto, semValoresNoTexto } from './mister-agente.regras';
import { FERRAMENTA_DE_MEXER_NA_AUTORIZACAO } from './mister-autorizacoes-ferramentas';
import type { DiasDaLoja } from './mister-expediente';
import { EscopoDoMister, MisterFerramentasService } from './mister-ferramentas.service';
import { MisterFilaService, PerguntaNaFila, Trilha } from './mister-fila.service';
import { FimDaPergunta, Vagas, cacheDeUmaHora, modeloDasAnalises, modeloDasPerguntas, responderComFerramentas } from './mister-laco';
import { FalhaDoEnvioDoMister, GuardarEnviada, MisterNumeroService } from './mister-numero.service';
import { MisterInstrucoesService } from './mister-instrucoes.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { MisterMemoriaService } from './mister-memoria.service';
import { linhasDaMemoria } from './mister-memoria';
import { linhasDoAndamento, temTarefaAberta } from './mister-andamento';
import type { PropostaPendente } from './mister-propostas.service';
import { MisterTelaService } from './mister-tela.service';
import { PedidoDoRelatorio, botaoDoPdf, linkDoRelatorio } from './insumo-vendido';
import { enviarPdfDoInsumo } from './mister-anexos.service';
import { GraficoDaConversa, imagemDoGrafico } from './grafico/grafico-do-insumo';
import { imagemDoPlano } from './grafico/imagem-do-plano';
import type { PlanoDoGrafico } from './grafico/plano-do-grafico';
import { linhaDoLinkNaConversa, textoDoLinkNaTela } from './mister-link-publico';
import { LINKS_PARA_ABRIR_MAX, LinkParaAbrir, linhasParaAbrir } from './mister-abrir';
import { acidenteSemAIa, comO192 } from './mister-acidente-agora';
import { falaDaPessoa, linhaDaMidia, soTextoDeFora, veioDeAudio } from './mister-midia.regras';
import { origemDaResposta } from './mister-imagem-numeros';
import { MisterMidiaService } from './mister-midia.service';
import { MisterAprendizadoService } from './mister-aprendizado.service';
import { MisterRelatoriosConfigService } from './mister-relatorios-config.service';
import { linhasDasIdeias } from './mister-relatorios.regras';
import { AgentesService } from '../agentes/agentes.service';
import { AGENTE_MISTER } from '../agentes/agentes.regras';
import { MisterPerfilConversaService } from './perfil/perfil.conversa.service';

/** M3c.2: o balão da resposta leva o botão "PDF" só quando cabe no corpo de uma mensagem com botões (1024 na Meta). */
const CABE_COM_BOTAO = 1000;
/** M3c (mig 443): no máximo dois links para encaminhar escritos numa resposta. */
const LINKS_POR_RESPOSTA = 2;
/** M3c.4: o endereço do Regem (o mesmo do link "Abrir no Regem" das propostas). */
const baseDoApp = () => String(process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
/** M3c.3: no máximo duas imagens de gráfico por resposta (duas consultas comparadas). */
const IMAGENS_POR_RESPOSTA = 2;
type AnexoDaResposta = { pedido: PedidoDoRelatorio; enviarPdf: boolean; grafico?: GraficoDaConversa };

export type { FimDaPergunta } from './mister-laco';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AGENTE DO MISTER (mig 418): responde às perguntas da fila.
//
//  • Cada pergunta: confere de novo se a pessoa ainda fala com o Mister, confere os tetos, mostra "digitando", chama o
//    modelo pela porta única da IA da empresa (`IaEmpresaService.pedir` — a chave e o medidor são dela) e executa as
//    ferramentas que o modelo pedir, até ele fechar a resposta ou um teto parar o laço.
//  • O laço é manual de propósito: cada chamada passa pela porta da IA (o medidor conta todas) e cada ferramenta roda
//    dentro do escopo que o SERVIDOR resolveu. Os blocos do modelo voltam inteiros na vez seguinte, sem edição.
//  • O que sai para o WhatsApp passa pelo filtro de saída. Falha da IA nunca vira silêncio: a pessoa recebe a frase do
//    motivo (sem chave, sem crédito, fora do ar) — e a pergunta fica na trilha com o motivo.
//  • Só na nuvem. Nada daqui lança para a fila nem para a rotina: cada falha vira log e a pergunta é encerrada.

const mascarar = (t: string) => (t.length > 4 ? `***${t.slice(-4)}` : '***');

/** A loja aberta no aplicativo, pelo nome, se a pessoa ainda a vê. */
export const lojaNoBloco = (e: Pick<EscopoDoMister, 'lojas'>, aberta: string | null): string | null =>
  aberta === 'todas' ? (e.lojas.length > 1 ? 'todas' : null) : (e.lojas.find((l) => l.id === aberta)?.nome ?? null);

/**
 * Rodada 7, MIS-E-07 (ERR-656): a memória das últimas trocas pelo acesso de AGORA. Com a sessão com PIN pendente, nenhuma (o que
 * foi dito antes pode ter valores e nomes, que esperam o PIN); sem "ver valores" (perdeu a permissão), o R$ das trocas antigas
 * fica oculto — antes, a memória ia como foi gravada e a IA podia repetir o número.
 */
export function memoriaDoAcesso(memoria: TrocaDaMemoria[], escopo: { verValores: boolean; pinPendente?: boolean }): TrocaDaMemoria[] {
  if (escopo.pinPendente) return [];
  if (escopo.verValores) return memoria;
  return memoria.map((t) => ({ ...t, pergunta: semValoresNoTexto(t.pergunta), resposta: semValoresNoTexto(t.resposta) }));
}

/** AG2 (testes 18 e 19): as ferramentas que mudam o que o Mister sabe, avisa ou aceita da pessoa — só com ela pedindo. Ler continua. */
const gravaOJeitoDaPessoa = (nome: unknown, en: Record<string, unknown>): boolean =>
  nome === FERRAMENTA_DE_LEMBRAR || nome === FERRAMENTA_DO_PIN_FALADO || nome === FERRAMENTA_DE_MEXER_NA_AUTORIZACAO || (nome === FERRAMENTA_DOS_MEUS_AVISOS && !soLeOsMeusAvisos(en.acao)) || (nome === FERRAMENTA_DAS_REGRAS && !['buscar', 'listar', 'conferir'].includes(String(en.acao ?? '')));

@Injectable()
export class MisterAgenteService implements OnModuleInit {
  private readonly logger = new Logger(MisterAgenteService.name);
  private emCurso = 0;
  /** As ferramentas de todas as conversas dividem estas vagas (as consultas de uma vez rodam juntas — `mister-laco.ts`). */
  private readonly vagas = new Vagas(TETOS.consultasNoProcesso);

  constructor(
    private readonly fila: MisterFilaService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly ia: IaEmpresaService,
    private readonly numero: MisterNumeroService,
    // M2b (mig 435): as instruções NO AR (o código com as trocas publicadas). Sem o serviço, o texto do código.
    @Optional() private readonly instrucoes?: MisterInstrucoesService,
    // Versão 4, M4a (mig 447): o perfil e o jeito da empresa. Sem o serviço (ou sem a migration), como hoje.
    @Optional() private readonly conversaConfig?: MisterConversaConfigService,
    // Versão 4, M4b (mig 449): a memória da empresa e da pessoa. Sem o serviço (ou sem a migration), sem memória.
    @Optional() private readonly memoria?: MisterMemoriaService,
    // Versão 5, M5c: a resposta em áudio (a nota de voz pelo DMS Graph). Sem o serviço, só o texto, como antes.
    @Optional() private readonly midia?: MisterMidiaService,
    // Versão 10, C7: os exemplos aprendidos pela tarefa feita. Sem o serviço (ou sem a migration), sem exemplos.
    @Optional() private readonly aprendizado?: MisterAprendizadoService,
    // Versão 10, C8: as ideias da semana que saíram há pouco (o "faz a 2"). Sem o serviço, a conversa segue sem elas.
    @Optional() private readonly relatorios?: MisterRelatoriosConfigService,
    // AG2 (mig 595): a conversa na tela — onde fica a resposta de quem perguntou por lá.
    @Optional() private readonly tela?: MisterTelaService,
    // As contas dos agentes (fase 3). Sem o serviço (os testes de antes), nada conta e nada para.
    @Optional() private readonly agentes?: AgentesService,
    // PV2b (mig 657): como a pessoa quer ser atendida, e a pergunta no fim da resposta. Sem o serviço, a conversa segue sem isso.
    @Optional() private readonly perfil?: MisterPerfilConversaService,
  ) {}

  /** O Mister está parado para esta pessoa (a loja dela; na empresa inteira, a empresa)? */
  private async parado(escopo: Pick<EscopoDoMister, 'tenantId' | 'presa'>): Promise<boolean> {
    return !!this.agentes && (await this.agentes.parado(AGENTE_MISTER, { tenantId: escopo.tenantId, unidadeId: escopo.presa ?? null }));
  }

  /** As linhas das ideias da semana recentes desta pessoa (C8). Nunca lança: sem ideias ou com erro, nada. */
  private async ideiasDaConversa(escopo: EscopoDoMister): Promise<string[]> {
    const r = await this.relatorios?.ideiasRecentes(escopo.tenantId, escopo.colaboradorId).catch(() => null);
    return r ? linhasDasIdeias(r.texto, r.em, escopo.verValores && !escopo.pinPendente, semValoresNoTexto) : [];
  }

  /** O perfil e o jeito da empresa para o bloco da conversa. A leitura que falha não segura a resposta: vai sem eles. */
  private async jeitoDaEmpresa(tenantId: string): Promise<{ perfil: string | null; jeito: string | null; analisesProfundas: boolean; iaForteNasTarefas: boolean }> {
    if (!this.conversaConfig) return { perfil: null, jeito: null, analisesProfundas: false, iaForteNasTarefas: false };
    try {
      const c = await this.conversaConfig.daEmpresa(tenantId);
      return { perfil: c.perfil, jeito: c.jeito, analisesProfundas: c.analisesProfundas === true, iaForteNasTarefas: c.iaForteNasTarefas === true };
    } catch (e: any) {
      this.logger.warn(`mister: o jeito da empresa não foi lido, a resposta vai sem ele — ${e?.message ?? e}`);
      return { perfil: null, jeito: null, analisesProfundas: false, iaForteNasTarefas: false };
    }
  }

  /** Como a loja conta os dias (`mister-expediente.ts`), lido antes da conversa. A leitura que falha não segura a resposta: o bloco vai sem a linha. */
  private async diasDaLoja(escopo: EscopoDoMister): Promise<DiasDaLoja | null> {
    try {
      return (await this.ferramentas.diasDaLoja?.(escopo)) ?? null;
    } catch (e: any) {
      this.logger.warn(`não li como a loja conta os dias (empresa ${escopo.tenantId}) — ${String(e?.message ?? e).slice(0, 200)}`);
      return null;
    }
  }

  /** As linhas da memória (o que se sabe da empresa e desta pessoa). A leitura que falha não segura a resposta: vai sem ela. */
  private async memoriaDaConversa(escopo: EscopoDoMister): Promise<{ memoria: string[] }> {
    // O que ela disse por assunto não depende da memória, e nenhum dos dois segura a resposta.
    const doPerfil = (await this.perfil?.noBloco(escopo).catch(() => [])) ?? [];
    if (!this.memoria) return { memoria: doPerfil };
    try {
      const m = await this.memoria.paraAConversa(escopo.tenantId, escopo.colaboradorId);
      return { memoria: [...linhasDaMemoria(m.empresa, m.pessoa, escopo.nome), ...doPerfil] };
    } catch (e: any) {
      this.logger.warn(`mister: a memória não foi lida, a resposta vai sem ela — ${e?.message ?? e}`);
      return { memoria: doPerfil };
    }
  }

  /** ERR-588: o que está em andamento (documentos e listas). A leitura que falha não segura a resposta: vai sem o bloco. */
  private async andamentoDaConversa(escopo: EscopoDoMister): Promise<{ andamento: string[]; tarefaAberta: boolean }> {
    try {
      const a = await this.fila.andamento(escopo.tenantId, escopo.colaboradorId);
      const papeis = (await this.ferramentas.papeisEmAndamento?.(escopo)) ?? [];
      return { andamento: linhasDoAndamento(a.documentos, a.listas, escopo.verValores && !escopo.pinPendente, papeis), tarefaAberta: temTarefaAberta(a.documentos, a.listas) };
    } catch (e: any) {
      this.logger.warn(`mister: o trabalho em andamento não foi lido, a resposta vai sem ele — ${e?.message ?? e}`);
      return { andamento: [], tarefaAberta: false };
    }
  }

  onModuleInit(): void {
    this.fila.registrar(() => this.acordar());
  }

  /** O modelo das perguntas: o da distribuição (variável de ambiente), se estiver na tabela de preços; senão o padrão. */
  private modelo(): string {
    return modeloDasPerguntas();
  }

  // ───────────────────────────── a fila ─────────────────────────────

  /** Chegou pergunta: começa a esvaziar a fila, se ainda cabe mais uma conversa em paralelo. Não espera e não lança. */
  acordar(): void {
    if (ehServidorLocal() || this.emCurso >= TETOS.paralelas) return;
    void this.esvaziar();
  }

  /** Responde às conversas da fila, uma depois da outra, até não haver mais. Devolve quantas respondeu. Nunca lança. */
  async esvaziar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    this.emCurso++;
    let feitas = 0;
    try {
      for (;;) {
        const lote = await this.fila.pegar();
        if (!lote) return feitas;
        await this.tratar(lote);
        feitas++;
      }
    } catch (e: any) {
      // Banco sem a 418 (a migration ainda não entrou): não há fila. Qualquer outra falha aparece (V11).
      if (e?.code !== '42P01') this.logger.error(`mister: a fila das perguntas parou — ${e?.message ?? e}`, e?.stack);
      return feitas;
    } finally {
      this.emCurso--;
    }
  }

  /** A rede de segurança: a cada minuto, devolve as pegas vencidas e esvazia o que ficou na fila. */
  @Cron(CronExpression.EVERY_MINUTE)
  async rotina(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      // A da tela não vai ao celular: a própria tela diz que a pergunta fechou sem resposta.
      for (const p of await this.fila.devolverVencidas()) if (p.origem !== 'tela') await this.dizer(p.telefone, acidenteSemAIa(falaDaPessoa(p.pergunta), TEXTOS_DO_AGENTE.demorou));
    } catch (e: any) {
      // Banco sem a 418 (a migration ainda não entrou): não há fila — nada a fazer, e sem barulho no log.
      if (e?.code === '42P01') return;
      this.logger.warn(`mister: a conferência das pegas vencidas falhou — ${e?.message ?? e}`);
    }
    if (this.emCurso < TETOS.paralelas) await this.esvaziar();
  }

  // ───────────────────────────── uma conversa ─────────────────────────────

  /**
   * As perguntas de uma pega (da mesma pessoa, da mesma origem): responde uma vez e fecha todas. Nunca lança.
   * AG2: o que foi perguntado na TELA é respondido na tela — tudo o que iria ao WhatsApp dela durante a resposta (o texto, os
   * botões, o gráfico, o PDF) é guardado para a conversa da tela, e nada sai pelo número.
   */
  private async tratar(lote: PerguntaNaFila[]): Promise<void> {
    const ultima = lote[lote.length - 1];
    // Em nome do Mister: a recusa da porta de outro produto, no meio da resposta, vai para a conta dele (fase 3 dos agentes).
    if (this.agentes) return this.agentes.emNome(AGENTE_MISTER, { tenantId: ultima.tenantId, unidadeId: ultima.unidadeId ?? null }, () => this.tratarOLote(lote, ultima));
    return this.tratarOLote(lote, ultima);
  }

  private async tratarOLote(lote: PerguntaNaFila[], ultima: PerguntaNaFila): Promise<void> {
    if (ultima.origem !== 'tela') return this.responderOLote(lote);
    const visto = { valores: true };
    try {
      const { respostas } = await this.numero.comEco(ultima.telefone, () => this.responderOLote(lote, visto), { tudo: true });
      await this.tela?.guardar({ tenantId: ultima.tenantId, colaboradorId: ultima.colaboradorId, unidadeId: ultima.unidadeId ?? null, nivel: ultima.nivel, verValores: visto.valores }, respostas, { perguntaId: ultima.id });
    } catch (e: any) {
      // Sem a gravação, a tela mostra o texto que ficou na pergunta (ou diz que não deu).
      this.logger.error(`mister: a resposta da pergunta ${ultima.id} não foi guardada para a tela — ${e?.message ?? e}`, e?.stack);
    }
  }

  private async responderOLote(lote: PerguntaNaFila[], visto?: { valores: boolean }): Promise<void> {
    const ids = lote.map((p) => p.id);
    const ultima = lote[lote.length - 1];
    const naTela = ultima.origem === 'tela';
    // Na tela, o acesso é o de quem está logado (ela já entrou com a senha): a sessão com PIN é só da conversa do WhatsApp.
    // No aplicativo do Mister ela entrou pelo WhatsApp: a régua é a de lá.
    const lerEscopo = () => (naTela && !ultima.doApp ? this.ferramentas.escopoDaTela(ultima.tenantId, ultima.colaboradorId) : this.ferramentas.escopo(ultima.tenantId, ultima.colaboradorId, ultima.telefone));
    const pergunta = juntarPerguntas(lote.map((p) => p.pergunta));
    // Quem conta que alguém se machucou lê o 192 e onde abrir a ficha, mesmo quando a IA não responde.
    const semAIa = (frase: string): string => acidenteSemAIa(falaDaPessoa(pergunta), frase);
    // Rodada 7, MIS-H-04 (ERR-660): o carimbo da pega — só esta execução fecha estas linhas (e só ela envia, conferido antes).
    const pegaEm = lote[0].pegaEm ?? null;
    const fechar = (motivo: MotivoSemResposta, trilha?: Trilha) => this.fila.concluir(ids, { motivo, trilha, perguntaJunta: pergunta, pegaEm });
    // H1: o "digitando" renovado até a resposta ficar pronta (parado antes de qualquer envio e, por garantia, no fim).
    let pararDigitando: () => Promise<void> = async () => undefined;
    try {
      // A chave geral e a pessoa, conferidas de novo: entre a pergunta e a resposta o acesso pode ter mudado.
      if (!(await this.numero.ler()).ligado) return await fechar('desligado');
      const escopo = await lerEscopo();
      if (!escopo) return await fechar('sem_acesso');
      if (visto) visto.valores = escopo.verValores;
      // Os agentes (fase 3): parado, ele não responde nem diz que está parado — e a pergunta se fecha aqui, para não ser
      // respondida atrasada quando ele voltar.
      if (await this.parado(escopo)) return await fechar('agente_parado');

      // A trava de emergência da distribuição (`MISTER_PERGUNTAS_DESLIGADAS=1`): as perguntas param sem novo código e
      // sem desligar o resto do Mister. A pessoa é avisada — nunca silêncio — e nenhuma IA é chamada.
      if (process.env.MISTER_PERGUNTAS_DESLIGADAS === '1') {
        await this.dizer(ultima.telefone, semAIa(TEXTOS_DO_AGENTE.emManutencao));
        return await fechar('manutencao');
      }

      if (lote[0].esperaS > TETOS.esperaMaxMin * 60) {
        await this.dizer(ultima.telefone, semAIa(TEXTOS_DO_AGENTE.demorou));
        return await fechar('demorou');
      }
      const uso = await this.fila.usoEm24h(ultima.tenantId, ultima.colaboradorId);
      if (uso.pessoa >= TETOS.porPessoaEm24h || uso.empresa >= TETOS.porEmpresaEm24h) {
        await this.dizer(ultima.telefone, semAIa(uso.pessoa >= TETOS.porPessoaEm24h ? TEXTOS_DO_AGENTE.limite(TETOS.porPessoaEm24h) : TEXTOS_DO_AGENTE.limiteDaEmpresa));
        return await fechar('limite');
      }

      if (ultima.wamid) pararDigitando = this.numero.manterDigitando(ultima.wamid);
      // Rodada 7, MIS-E-07 (ERR-656): a memória (as trocas das últimas horas) segue o acesso de AGORA — com a sessão com PIN
      // pendente, nada (os valores e os dados de pessoas esperam o PIN); sem "ver valores", o R$ das respostas antigas fica oculto.
      const memoria = memoriaDoAcesso(await this.fila.memoria(ultima.tenantId, ultima.colaboradorId), escopo);
      // H3 (mig 574): a mensagem do Mister que a pessoa citou ao responder — pela mesma régua de agora (V126): nada com o PIN
      // pendente (pode ter dado de pessoas), sem R$ para quem não vê valores.
      const citadas =
        escopo.pinPendente || !lote.some((p) => p.cita)
        ? []
        : (await this.fila.citadas(escopo, ultima.telefone, lote.map((p) => p.cita))).map((c) => ({ ...c, texto: escopo.verValores ? c.texto : semValoresNoTexto(c.texto) }));
      if (citadas.length) this.logger.log(`mister: ${mascarar(ultima.telefone)} respondeu citando ${citadas.length} mensagem(ns) do Mister`);
      const noApp = ultima.doApp ? { loja: lojaNoBloco(escopo, await this.fila.lojaDoApp(ultima.id)) } : null;
      const fim = await this.responder(escopo, memoria, pergunta, { citadas, naTela, noApp });
      await pararDigitando();
      // ERR-647 (rodada 7, MIS-A-02, B-03, B-04): a volta da IA leva até ~2 min — o acesso conferido no começo pode ter caído no
      // meio (desligou, "Perdi o celular", rebaixado, módulo, chave geral, a sessão com PIN venceu). Confere de novo ANTES de
      // qualquer envio. Caiu: nada sai — o telefone pode ser o perdido. Continua falando, mas perdeu os valores: avisa sem a resposta.
      // MIS-H-04: a volta passou do prazo da pega e outra execução já pegou estas perguntas: esta não envia nem fecha nada.
      if (!(await this.fila.aindaEDaPega(ids, pegaEm))) {
        this.logger.warn(`mister: a pega de ${mascarar(ultima.telefone)} venceu e já é de outra execução — esta não envia`);
        return;
      }
      if (!(await this.numero.ler()).ligado) return await fechar('desligado', fim.trilha);
      const agora = await lerEscopo();
      if (!agora) return await fechar('sem_acesso', fim.trilha);
      // Parou enquanto a IA escrevia: a resposta não sai.
      if (await this.parado(agora)) return await fechar('agente_parado', fim.trilha);
      if (escopo.verValores && !agora.verValores) {
        await this.dizer(ultima.telefone, TEXTOS_DO_AGENTE.acessoMudou);
        return await fechar('sem_acesso', fim.trilha);
      }
      if (fim.motivo) {
        const frase = fraseDoMotivo(fim.motivo, escopo.nivel);
        if (frase) await this.dizer(ultima.telefone, semAIa(frase));
        return await fechar(fim.motivo, fim.trilha);
      }

      // O valor que a pessoa escreveu (nesta pergunta e nas da memória — as mesmas falas que o laço dá ao gráfico e à imagem)
      // tem origem: repetir o "R$ 480" que ela mandou não entra como "valor sem origem" na Segurança (avaliação de 29/11).
      // ERR-742: também o total do documento que o bloco da conversa mostrou e o R$ da resposta anterior que passou na conferência.
      const falas = [falaDaPessoa(pergunta), ...memoria.map((m) => falaDaPessoa(m.pergunta))];
      const respostas = memoria.filter((m) => m.valoresConferidos).map((m) => m.resposta);
      const saida = filtrarSaida(fim.texto, origemDaResposta(fim.resultados, { falas, contexto: fim.contexto, respostas }), falas);
      // Rodada 7, MIS-E-10 (ERR-656): quem não vê valores (ou está com a sessão com PIN pendente) não recebe R$ na resposta —
      // nem o número que a IA repetiu de uma troca antiga. Antes, o valor sem origem só virava nota e saía.
      if (!agora.verValores || agora.pinPendente) saida.texto = semValoresNoTexto(saida.texto);
      saida.texto = comO192(falas[0], memoria.map((m) => m.resposta), saida.texto);
      const trilha: Trilha = { ...fim.trilha, conferencia: saida.notas };
      // A palavra que a loja não devia ler (D-AG-66) só se conta, no console: não é aviso de nada.
      const notas = saida.notas.filter((n) => !ehNotaDaPalavra(n));
      if (notas.length) this.logger.warn(`mister: a resposta a ${mascarar(ultima.telefone)} saiu com nota do filtro (${notas.join(', ')})`);
      // Versão 4: a REAÇÃO (a linha REACAO da resposta, como no atendente) vai à mensagem da pessoa. Quando ela é a resposta
      // inteira (sem texto e sem nada que as ferramentas trouxeram) e não deu para reagir (QR, sem o id da mensagem, a Meta
      // recusou), o emoji vai como texto — nunca silêncio. Na memória fica o emoji (o modelo não aceita resposta vazia).
      const reagiu = saida.reacao && ultima.wamid ? await this.numero.reagir(ultima.telefone, ultima.wamid, saida.reacao) : false;
      const resposta = saida.texto || saida.reacao || '';
      const extras =
        fim.anexos.length + fim.imagens.length + fim.links.length + fim.abrir.length + fim.botoes.length + fim.propostas.length + fim.graficos.length + fim.mensagens.length;
      if (!saida.texto && saida.reacao && !extras) {
        if (!reagiu && !(await this.dizer(ultima.telefone, saida.reacao))) return await fechar('envio', trilha);
        return await this.fila.concluir(ids, { resposta, trilha, perguntaJunta: pergunta, pegaEm });
      }
      // M3c.2: o relatório da resposta. Pedido "em PDF": o PDF vai logo depois. Senão, o botão "PDF" no balão — só pela
      // API oficial (a conexão por QR não tem botão, e o "1" de lá é da autorização) e só quando o texto cabe.
      const pdfs = fim.anexos.filter((a) => a.enviarPdf);
      // M3c.4: com um relatório só, o link da página ("Ver no Regem") vai no fim do texto — depois do filtro de saída, que
      // tira link do que a IA escreve: este sai do código, para o próprio Regem, e abre com o usuário de quem toca.
      const comVerNoRegem = fim.anexos.length === 1 ? `${resposta}\n\nVer no Regem: ${linkDoRelatorio(baseDoApp(), fim.anexos[0].pedido)}` : resposta;
      // M3c (mig 443): o link para encaminhar a quem não tem usuário também sai do código (nunca passa pela IA nem fica
      // guardado na pergunta): uma linha por link, com a data até quando vale.
      // Na tela, ele vai num botão à parte, e não no texto: o texto fica guardado, e este link abre sem login.
      const comEncaminhar = naTela ? comVerNoRegem : fim.links.slice(0, LINKS_POR_RESPOSTA).reduce((t, l) => `${t}\n\n${linhaDoLinkNaConversa(l.url, l.vence)}`, comVerNoRegem);
      // O link para abrir (`abrir_no_regem`): a tela do Regem ou a matéria da notícia, também escrito pelo código, depois do
      // filtro — a IA só disse o que abrir; o endereço veio do guia ou do boletim.
      const comLinks = fim.abrir.length ? `${comEncaminhar}\n\n${linhasParaAbrir(fim.abrir)}` : comEncaminhar;
      // Versão 5 (M5a): a pergunta que veio de uma foto abre com "📷 Vi: …" — escrito pelo código (o resumo do que a foto
      // mostrou), depois do filtro de saída, para a pessoa ver na hora se o Mister entendeu a foto.
      // M5b: o áudio abre com "🎧 Entendi: "…"" (o que foi transcrito), pela mesma regra.
      const vi = linhaDaMidia(pergunta);
      const texto = vi ? `${vi}\n\n${comLinks}` : comLinks;
      // M3g: os botões que as ferramentas trouxeram (o "Desfazer" da correção) vão no mesmo balão, antes do "PDF" (até 3).
      const pedidos = [...fim.botoes, ...(!pdfs.length && fim.anexos.length === 1 ? [{ id: botaoDoPdf(fim.anexos[0].pedido), titulo: 'PDF' }] : [])].slice(0, 3);
      const comBotao = pedidos.length && (naTela || (texto.length <= CABE_COM_BOTAO && (await this.numero.ler()).provedor !== 'evolution')) ? pedidos : undefined;
      // M3c.3: a imagem do gráfico vai antes do texto (como no protótipo). A que falha não segura a resposta.
      for (const a of fim.anexos.filter((x) => x.grafico).slice(0, IMAGENS_POR_RESPOSTA)) await this.mandarGrafico(ultima.telefone, a.grafico!);
      // Versão 5, M5d.2: os gráficos de `mostrar_grafico` (vendas por dia, por hora, por canal, mais vendidos), também antes.
      for (const g of fim.graficos.slice(0, IMAGENS_POR_RESPOSTA)) await this.mandarPlano(ultima.telefone, g);
      // M3d: a imagem da tela do "como faço" (pelo endereço público), também antes do texto; uma por resposta.
      for (const im of fim.imagens.slice(0, 1)) await this.mandarTela(ultima.telefone, im);
      // H3: guarda-se o que a IA escreveu (já pelo filtro), sem os links que o código acrescenta (o de encaminhar tem código).
      const guardar = { tenantId: escopo.tenantId, unidadeId: escopo.presa, colaboradorId: escopo.colaboradorId, tipo: 'resposta' as const };
      const enviada = await this.dizer(ultima.telefone, texto, comBotao, { ...guardar, texto: vi ? `${vi}\n\n${resposta}` : resposta });
      if (!enviada) return await fechar('envio', trilha);
      if (naTela)
        for (const l of fim.links.slice(0, LINKS_POR_RESPOSTA))
          await this.numero.enviar(ultima.telefone, { texto: textoDoLinkNaTela(l.vence), link: { titulo: 'Abrir o link', url: l.url } });
      for (const a of pdfs) await enviarPdfDoInsumo(this.ferramentas, this.numero, escopo, a.pedido, ultima.telefone, this.logger);
      // Versão 5, M5c: a pergunta que veio por áudio, com "Responder em áudio" ligado na empresa: o principal da resposta
      // vira a nota de voz e vai DEPOIS do texto (decisão 2 — o texto vai sempre). O que não deu fica no log.
      // V7d: com "Voz com emoção" ligada, vão também as mensagens (o tom de cada uma está só na memória) e a pergunta (o tema).
      if (veioDeAudio(pergunta) && this.midia) {
        const ajustes = await this.conversaConfig?.daEmpresa(escopo.tenantId).catch(() => null);
        if (ajustes?.responderAudio) {
          if (ajustes.vozComEmocao) await this.midia.responderEmAudio(escopo.tenantId, ultima.telefone, resposta, { wamids: lote.map((p) => p.wamid), pergunta });
          else await this.midia.responderEmAudio(escopo.tenantId, ultima.telefone, resposta);
        }
      }
      // F4.3: a proposta que a pergunta criou sai logo depois da resposta, com os botões da F4.1 (só o presidente chega
      // aqui com proposta: a ferramenta recusa os outros). Falhou o envio: a proposta vence sozinha no prazo.
      for (const p of fim.propostas) {
        try {
          // F4.2: a de PIN (cancelar com o estorno) vai com o link "Abrir no Regem", nunca com botões.
          // Rodada 7, MIS-E-11 (ERR-656): o cartão leva nomes de cadastro (o produto, a conta, o fornecedor) — link escrito num
          // nome sai do texto (o link oficial do PIN e os botões vão à parte, não no texto).
          if (p.nivel === 'pin') await this.ferramentas.enviarLinkDaProposta(escopo, { ...p, pergunta: semLinksNoTexto(p.pergunta) }, ultima.telefone);
          else await this.numero.enviar(ultima.telefone, { texto: semLinksNoTexto(p.pergunta), botoes: p.botoes }, guardar);
        } catch (e: any) {
          this.logger.warn(`mister: a proposta ${p.id} não saiu para ${mascarar(ultima.telefone)} (${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)})`);
        }
      }
      // Versão 6, M6g: as mensagens que uma ação montou (a primeira pergunta da lista de compras, com os botões) saem depois
      // da resposta, como a proposta. Falhou o envio: fica no log (a lista espera e vence sozinha).
      for (const m of fim.mensagens) {
        try {
          const texto = semLinksNoTexto(m.texto);
          // S5: a planilha da cozinha, com o texto na legenda. O que a consulta respondeu à IA já está na conversa.
          if (m.documento) {
            await this.numero.enviarDocumento(ultima.telefone, m.documento.pdf, m.documento.nome, texto);
            continue;
          }
          await this.numero.enviar(ultima.telefone, m.botoes?.length ? { texto, botoes: m.botoes } : { texto }, m.memoria ? { ...guardar, texto: m.memoria } : guardar);
        } catch (e: any) {
          this.logger.warn(`mister: a mensagem da ação não saiu para ${mascarar(ultima.telefone)} (${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)})`);
        }
      }
      // Versão 6, M6d: a sessão com PIN pendente — o link para confirmar, depois da resposta (uma vez por link que vale).
      if (escopo.pinPendente)
        await this.ferramentas.linkDaSessao(escopo, ultima.telefone).catch((e: any) => this.logger.warn(`mister: o link da sessão com PIN não saiu — ${e?.message ?? e}`));
      // PV2b: o assunto dela acabou, e nada ficou em aberto. Só aí o Mister pode perguntar uma coisa sobre o jeito dela.
      const acabou = !extras && !fim.emAberto && !!saida.texto && !/\?\s*$/.test(saida.texto) && (trilha.ferramentas ?? []).every((f) => f.ok) && !soTextoDeFora(pergunta);
      const perguntou = acabou ? await this.perfil?.perguntar(agora, ultima.telefone, naTela, guardar) : null;
      // A pergunta fica junto da resposta: é o que diz à IA a que a pessoa está respondendo depois.
      await this.fila.concluir(ids, { resposta: perguntou ? `${resposta}\n\n${perguntou}` : resposta, trilha, perguntaJunta: pergunta, pegaEm });
    } catch (e: any) {
      this.logger.error(`mister: a pergunta ${ultima.id} de ${mascarar(ultima.telefone)} não foi respondida — ${e?.message ?? e}`, e?.stack);
      await pararDigitando();
      await this.dizer(ultima.telefone, semAIa(TEXTOS_DO_AGENTE.passageira));
      await fechar('erro').catch((erro) => this.logger.error(`mister: a pergunta ${ultima.id} não foi fechada — ${erro?.message ?? erro}`));
    } finally {
      await pararDigitando();
    }
  }

  /** M3c.3: a imagem do gráfico (o PNG feito pelo código). Nunca lança: a falha fica no log e a resposta segue sem ela. */
  /** M3d: a imagem da tela do "como faço". Nunca lança: a falha fica no log e a resposta segue sem ela. */
  private async mandarTela(telefone: string, im: { url: string; legenda: string }): Promise<void> {
    try {
      await this.numero.enviarImagemPorLink(telefone, im.url, im.legenda);
    } catch (e: any) {
      const motivo = e instanceof FalhaDoEnvioDoMister ? `${e.motivo}${e.status ? ` ${e.status}` : ''}` : String(e?.message ?? e);
      this.logger.warn(`mister: a imagem da tela não saiu para ${mascarar(telefone)} (${motivo})`);
    }
  }

  /** Versão 5, M5d.2: a imagem de um plano de gráfico. Nunca lança: a falha fica no log e a resposta segue sem ela. */
  private async mandarPlano(telefone: string, p: PlanoDoGrafico): Promise<void> {
    try {
      await this.numero.enviarImagem(telefone, imagemDoPlano(p));
    } catch (e: any) {
      const motivo = e instanceof FalhaDoEnvioDoMister ? `${e.motivo}${e.status ? ` ${e.status}` : ''}` : String(e?.message ?? e);
      this.logger.warn(`mister: a imagem do gráfico "${p.titulo}" não saiu para ${mascarar(telefone)} (${motivo})`);
    }
  }

  private async mandarGrafico(telefone: string, g: GraficoDaConversa): Promise<void> {
    try {
      await this.numero.enviarImagem(telefone, imagemDoGrafico(g));
    } catch (e: any) {
      const motivo = e instanceof FalhaDoEnvioDoMister ? `${e.motivo}${e.status ? ` ${e.status}` : ''}` : String(e?.message ?? e);
      this.logger.warn(`mister: a imagem do gráfico não saiu para ${mascarar(telefone)} (${motivo})`);
    }
  }

  /** Manda um texto pelo número do Mister (com botões, quando vierem). Devolve se saiu; a falha fica no log, com o motivo. */
  private async dizer(telefone: string, texto: string, botoes?: { id: string; titulo: string }[], guardar?: GuardarEnviada): Promise<boolean> {
    try {
      await this.numero.enviar(telefone, botoes?.length ? { texto, botoes } : { texto }, guardar);
      return true;
    } catch (e: any) {
      const motivo = e instanceof FalhaDoEnvioDoMister ? `${e.motivo}${e.status ? ` ${e.status}` : ''}${e.detalhe ? ` — ${e.detalhe}` : ''}` : String(e?.message ?? e);
      this.logger.warn(`mister: a resposta a ${mascarar(telefone)} não saiu (${motivo})`);
      return false;
    }
  }

  // ───────────────────────────── o laço do agente ─────────────────────────────

  /**
   * Uma pergunta ao modelo, com as ferramentas, dentro do escopo da pessoa. Devolve o texto do modelo (ainda sem o
   * filtro de saída) e o que as ferramentas trouxeram — ou o motivo de não haver resposta. Não lança por falha da IA.
   */
  async responder(
    escopo: EscopoDoMister,
    memoria: TrocaDaMemoria[],
    pergunta: string,
    opcoes: { recurso?: string; citadas?: ReadonlyArray<{ quando: string; texto: string }>; naTela?: boolean; noApp?: { loja: string | null } | null } = {},
  ): Promise<
    FimDaPergunta & {
      propostas: PropostaPendente[];
      anexos: AnexoDaResposta[];
      botoes: { id: string; titulo: string }[];
      imagens: { url: string; legenda: string }[];
      links: { url: string; vence: Date }[];
      abrir: LinkParaAbrir[];
      graficos: PlanoDoGrafico[];
      mensagens: { texto: string; botoes?: { id: string; titulo: string }[]; memoria?: string; documento?: { pdf: Buffer; nome: string } }[];
      /** Há um cupom, uma nota ou uma lista esperando a pessoa. */
      emAberto: boolean;
    }
  > {
    // O laço é o de `mister-laco.ts` (o mesmo da avaliação de regressão): aqui as portas são a IA da empresa, com o
    // medidor dela, e as ferramentas no escopo que o servidor resolveu. F4.3: a proposta que uma ferramenta criou fica
    // de lado (não vai ao modelo) — quem chamou manda os botões depois da resposta.
    const propostas: PropostaPendente[] = [];
    // Rodada 7 (ERR-656): a regra proposta NESTA pergunta não é ligada nesta pergunta — o "confirmar" é a resposta da pessoa.
    let regraPropostaAgora = false;
    // AG2: ninguém falou nada nesta pergunta, só chegou texto de outra pessoa (encaminhado ou escrito numa foto).
    const deFora = soTextoDeFora(pergunta);
    // M3c.2: o relatório que uma consulta trouxe (o mesmo pedido duas vezes conta uma).
    const anexos: AnexoDaResposta[] = [];
    // M3g: os botões da resposta (o "Desfazer" da correção), sem repetir.
    const botoes: { id: string; titulo: string }[] = [];
    // M3d: as imagens das telas do "como faço" (sem repetir).
    const imagens: { url: string; legenda: string }[] = [];
    // M3c (mig 443): os links para encaminhar que a pergunta criou (não vão ao modelo).
    const links: { url: string; vence: Date }[] = [];
    // Os links para abrir (a tela ou a matéria), sem repetir, até o teto (não vão ao modelo).
    const abrir: LinkParaAbrir[] = [];
    // Versão 5, M5d.2: os gráficos que `mostrar_grafico` montou (não vão ao modelo; a imagem vai antes do texto).
    const graficos: PlanoDoGrafico[] = [];
    // Versão 6, M6g: as mensagens que uma ação manda depois da resposta (não vão ao modelo).
    const mensagens: { texto: string; botoes?: { id: string; titulo: string }[]; chave?: string; memoria?: string; documento?: { pdf: Buffer; nome: string } }[] = [];
    // M2b: o texto no ar. A leitura que falha não segura a resposta: vai o texto do código (e o log diz por quê).
    const instrucoes = this.instrucoes
      ? await this.instrucoes.noAr().then(
          (i) => i.texto,
          (e) => {
            this.logger.warn(`mister: as instruções no ar não foram lidas, vai o texto do código — ${e?.message ?? e}`);
            return undefined;
          },
        )
      : undefined;
    const { analisesProfundas, iaForteNasTarefas, ...jeito } = await this.jeitoDaEmpresa(escopo.tenantId);
    const { tarefaAberta, ...andamento } = await this.andamentoDaConversa(escopo);
    const fim = await responderComFerramentas(
      {
        modelo: this.modelo(),
        // Versão 7, V7e (V7-7): só nas perguntas (o relatório tem o recurso dele e fica no modelo de sempre).
        modeloDaAnalise: analisesProfundas && !opcoes.recurso ? modeloDasAnalises() : null,
        // Versão 9, O6: com uma tarefa em andamento (cupom, nota, lista), a pergunta inteira no modelo maior.
        modeloDaTarefa: iaForteNasTarefas && tarefaAberta && !opcoes.recurso ? modeloDasAnalises() : null,
        instrucoes,
        presidente: escopo.nivel === 'presidente',
        recurso: opcoes.recurso,
        // ERR-1791: o relatório (texto longo) com o teto, o esforço e o prazo dele; a pergunta segue com os de sempre.
        saida: opcoes.recurso ? SAIDA_DO_RELATORIO : undefined,
        // H1: a marca de 1 hora nas instruções só com `MISTER_CACHE_1H=1` (nasce desligada) e só nas perguntas.
        cacheLongo: cacheDeUmaHora() && !opcoes.recurso,
        conversa: blocoDaConversa({
          ...this.ferramentas.conversa(escopo, await this.diasDaLoja(escopo)),
          naTela: opcoes.naTela === true,
          ...(opcoes.noApp ? { noApp: opcoes.noApp } : {}),
          ...jeito,
          ...(await this.memoriaDaConversa(escopo)),
          ...andamento,
          // Versão 10, C7: até 3 exemplos de tarefas parecidas que a empresa confirmou (com "Aprender pela tarefa feita" ligado).
          // Não no relatório (não é pergunta de alguém).
          // Rodada 7, MIS-E-06 (ERR-656): os de todos só para o presidente da empresa inteira; os outros, só os próprios; nada com o PIN pendente.
          exemplos:
            this.aprendizado && !opcoes.recurso
              ? await this.aprendizado.exemplosParaAConversa(escopo.tenantId, pergunta, escopo.verValores && !escopo.pinPendente, {
                  colaboradorId: escopo.colaboradorId,
                  todaEmpresa: escopo.nivel === 'presidente' && !escopo.presa,
                  pinPendente: !!escopo.pinPendente,
                })
              : [],
          // Versão 10, C8: as ideias da semana dos últimos 3 dias, para o "faz a 2". Não no relatório.
          ideias: this.relatorios && !opcoes.recurso ? await this.ideiasDaConversa(escopo) : [],
          // H3: a mensagem do Mister que a pessoa citou (quem chama já aplicou a régua de agora).
          citadas: linhasDasCitadas(opcoes.citadas ?? []),
        }),
        pedir: (p) => this.ia.pedir(escopo.tenantId, { ...p, unidadeId: escopo.presa ?? null }),
        // Os agentes: parou no meio, a próxima volta e a próxima ferramenta não saem. A assinatura da chamada leva a conversa: a
        // pessoa, na conversa; o relatório, no relatório.
        ...(this.agentes
          ? {
              podeAgir: async () => !(await this.parado(escopo)),
              contarChamada: (nome: string, entrada: unknown, resultado: string) =>
                this.agentes!.chamada(AGENTE_MISTER, { tenantId: escopo.tenantId, unidadeId: escopo.presa ?? null }, `${opcoes.recurso ?? 'conversa'}|${escopo.colaboradorId}`, nome, entrada, resultado),
            }
          : {}),
        executar: (nome, entrada) => {
          const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
          // Rodada 7, MIS-E-14 (ERR-656): o relatório automático (ninguém conversando) só LÊ — memória, regra, lembrete, link,
          // correção de documento e cadastro ficam de fora no servidor (antes, só o pedido à IA dizia isso).
          if (opcoes.recurso && !ehConsulta(nome) && nome !== FERRAMENTA_DO_QUE_FALTA) return Promise.resolve({ ok: false, dados: { erro: TEXTOS_DO_AGENTE.soLeituraNoRelatorio } });
          if (deFora && gravaOJeitoDaPessoa(nome, en)) return Promise.resolve({ ok: false, dados: { erro: TEXTOS_DO_AGENTE.soTextoDeFora } });
          // Rodada 7 (o extra do bloco E): a IA não propõe E confirma a regra na mesma vez — ligar é a resposta da pessoa.
          if (nome === FERRAMENTA_DAS_REGRAS) {
            if (en.acao === 'propor') regraPropostaAgora = true;
            else if (en.acao === 'confirmar' && regraPropostaAgora) return Promise.resolve({ ok: false, dados: { erro: TEXTOS_DO_AGENTE.regraEsperaAPessoa } });
          }
          return this.vagas.com(() => this.ferramentas.executar(opcoes.naTela ? { ...escopo, naTela: true } : escopo, nome, entrada));
        },
        // Na ordem do pedido (as consultas juntas terminam em qualquer ordem): os anexos e as imagens saem na ordem pedida.
        colher: (r) => {
          if (r.proposta && !propostas.some((p) => p.id === r.proposta!.id)) propostas.push(r.proposta);
          for (const b of r.botoes ?? []) if (!botoes.some((x) => x.id === b.id)) botoes.push(b);
          for (const im of r.imagens ?? []) if (!imagens.some((x) => x.url === im.url)) imagens.push(im);
          if (r.linkPublico) links.push(r.linkPublico);
          for (const l of r.abrir ?? []) if (abrir.length < LINKS_PARA_ABRIR_MAX && !abrir.some((x) => x.url === l.url)) abrir.push(l);
          for (const g of r.graficos ?? []) if (graficos.length < IMAGENS_POR_RESPOSTA) graficos.push(g);
          // ERR-594: duas alterações no mesmo documento numa resposta mandam só a última "próxima pergunta".
          for (const m of r.mensagens ?? []) {
            const ja = m.chave ? mensagens.findIndex((x) => x.chave === m.chave) : -1;
            if (ja >= 0) mensagens[ja] = m;
            else mensagens.push(m);
          }
          if (r.anexo) {
            const ja = anexos.find((a) => botaoDoPdf(a.pedido) === botaoDoPdf(r.anexo!.pedido));
            if (ja) ja.enviarPdf = ja.enviarPdf || r.anexo.enviarPdf;
            else anexos.push({ ...r.anexo });
          }
        },
      },
      memoria,
      pergunta,
    );
    return { ...fim, propostas, anexos, botoes, imagens, links, abrir, graficos, mensagens, emAberto: tarefaAberta };
  }
}
