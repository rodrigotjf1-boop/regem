import { ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Interval } from '@nestjs/schedule';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ehServidorLocal } from '../../../common/modo';
import { ID_DA_EMPRESA_DE_AVALIACAO, PHONE_ID_DA_AVALIACAO, SaidaDaAvaliacao, comColetorDaAvaliacao } from '../../../common/avaliacao-do-atendente';
import { assinarConversa } from '../../../common/conversa-do-robo';
import { FalhaDaIa, IaEmpresaService, PedidoDeIa, RespostaDaIa } from '../../ia/ia-empresa.service';
import { UsoDaChamada, custoEstimadoUsd } from '../../ia/ia.regras';
import { RoboPedidoService } from '../../cardapio/robo-pedido.service';
import { VERSAO_INSTRUCOES, instrucoesDoChat, instrucoesDoRobo } from '../../cardapio/robo-instrucoes';
import { DeliveryService } from '../../delivery/delivery.service';
import { PonteChatService } from '../../ponte-chat/ponte-chat.service';
import { AtendenteService } from '../atendente.service';
import { FERRAMENTAS_DO_ATENDENTE, FERRAMENTAS_DO_CHAT } from '../atendente-ferramentas';
import { VERSAO_DO_FLUXO, modeloDoAtendente } from '../atendente.regras';
import { CATALOGO_DA_AVALIACAO, SITUACOES_QUE_CONVERSAM, SituacaoDaAvaliacao } from './catalogo';
import {
  FIM_PELA_EQUIPE,
  ITENS_DA_REGUA,
  TETO_DE_VEZES,
  VERSAO_DA_REGUA,
  VezDaConversa,
  clienteTerminou,
  conversaParaAJuiza,
  instrucoesDaJuiza,
  instrucoesDoCliente,
  lerNotaDaJuiza,
  mensagensDoCliente,
  telefoneDaSituacao,
  textoDasSaidas,
} from './cliente-e-juiza';
import { atenderOsCasosDaSituacao, equipeNoBanco, lerFatosDoBanco, passouAEquipe, resolveuNoBanco } from './conferencias';
import { CasoParaComparar, compararRodadas, portaoDaVersao } from './comparacao';
import {
  apagarBandeirasDaAvaliacao,
  apagarVitrineEBeneficiosDaAvaliacao,
  cadastrarBandeirasDaAvaliacao,
  cadastrarVitrineEBeneficiosDaAvaliacao,
  cadastrarHistoricoDeVendasDaAvaliacao,
  cardapioDaAvaliacao,
  definirChuvaDaLoja,
  definirHorarioDaLoja,
  ID_DA_PONTE_DA_AVALIACAO,
  LOJA_DE_AVALIACAO,
  garantirEmpresaDeAvaliacao,
  gravarFalaDoCliente,
  limparEmpresaDeAvaliacao,
  renovarPonteDaAvaliacao,
} from './empresa-de-avaliacao';
import { PedidoDoPreparo, chuvaDaSituacaoSozinha, comONumeroDoPedido, horarioDaSituacaoSozinha, prepararSituacao, situacaoSozinha } from './preparos';
import { usoDoAtendentePorEmpresa } from '../../atendimento/desempenho-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AVALIAÇÃO AUTOMÁTICA DO ATENDENTE — A RODADA (Q1, A2; protótipo `mockups/regem-avaliacao-atendente.html`, AV-1 a AV-7, aprovado
// pelo dono em 01/12/2026; mig 543). A Diretoria pede uma RODADA pelo Console: cada situação do catálogo que conversa por texto
// (`catalogo.ts`) vira uma conversa entre um CLIENTE SIMULADO (uma IA, AV-3) e o ATENDENTE DE VERDADE (`AtendenteService.responder`,
// as mesmas instruções, ferramentas e tetos), na EMPRESA DE AVALIAÇÃO (`empresa-de-avaliacao.ts`): o pedido, a mudança, o cancelamento
// e o caso são gravados de verdade; o que o atendente "manda" fica na rodada (o transporte reconhece a empresa — A1).
//  • As três notas de cada situação: o RESOLVEU e a EQUIPE conferidos no banco (`conferencias.ts`); a CONVERSA pela juíza (AV-4).
//  • As três IAs pela chave da DISTRIBUIÇÃO (`pedirPelaDistribuicao`, AV-7), fora do medidor das lojas; o custo de cada papel
//    medido na rodada (o atendente, o cliente e a juíza).
//  • Só na nuvem, só pelo botão (AV-1: cada rodada gasta a chave da DMS), uma de cada vez (o índice único).
//  • Em segundo plano: a rota volta na hora e a tela acompanha pelo andamento gravado a cada situação. A rodada que ficou
//    "rodando" porque o processo caiu vence pelo ÚLTIMO SINAL DE VIDA (`PRAZO_DA_RODADA_MIN`, a regra é UMA aqui — V80).
//  • A loja fechada (B11) e só a retirada aberta (B17) mudam o horário da empresa inteira: essas situações conversam por último,
//    sozinhas.

export const RECURSO_DA_AVALIACAO_DO_ATENDENTE = 'atendente_avaliacao';
/** Uma situação nunca leva 15 min (12 vezes de cada lado, ~5 min no pior caso medido do atendente). */
export const PRAZO_DA_RODADA_MIN = 15;
/**
 * A RODADA QUE O DEPLOY DERRUBOU CONTINUA (03/12/2026 — duas rodadas caíram no deploy de PRs de outras frentes: a das 23:36 com 5
 * feitas e a da 01:26 com 52 de 53). Cada caso já é gravado ao terminar (com os tokens) e o fechamento soma pelos casos gravados:
 * retomar é rodar SÓ as situações que faltam, com o mesmo id. Retoma a rodada parada há mais que isto (o pior caso de uma situação
 * é ~5 min, e a da loja fechada roda sozinha — uma rodada viva noutro processo grava antes) e ainda dentro do `PRAZO_DA_RODADA_MIN`.
 */
export const RETOMAR_DEPOIS_MIN = 6;
const EM_PARALELO = 3;
/** AV-3: o cliente simulado é a menor IA da Anthropic que o Regem usa. */
export const MODELO_DO_CLIENTE = 'claude-haiku-5-5';
/** AV-4: a juíza lê a conversa inteira e dá a régua — um modelo maior que o do cliente. */
export const MODELO_DA_JUIZA = 'claude-sonnet-5-5';
const PARA_A_RODADA = ['sem_chave', 'chave_recusada', 'sem_credito', 'teto_atingido'];
const MOTIVO_DA_RODADA: Record<string, string> = {
  sem_chave: 'a chave de IA da distribuição não está configurada neste servidor',
  chave_recusada: 'a chave de IA da distribuição foi recusada',
  sem_credito: 'a conta de IA da distribuição está sem crédito',
  teto_atingido: 'a conta de IA da distribuição chegou ao limite de gasto',
  interrompida: 'a rodada deixou de estar de pé (outra começou ou ela venceu)',
};
/** Os nomes dos clientes simulados (um por situação, na ordem). */
const NOMES = ['Marina', 'Carlos', 'Juliana', 'Roberto', 'Fernanda', 'Paulo', 'Beatriz', 'Ricardo', 'Aline', 'Marcos'];

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';
const unica = (e: any) => e?.code === '23505' || e?.cause?.code === '23505';
const usoZerado = (): UsoDaChamada => ({ entrada: 0, cacheEscrita: 0, cacheLeitura: 0, saida: 0 });
const somarUso = (a: UsoDaChamada, b: UsoDaChamada) => {
  a.entrada += b.entrada;
  a.cacheEscrita += b.cacheEscrita;
  a.cacheLeitura += b.cacheLeitura;
  a.saida += b.saida;
};

/**
 * A versão do atendente avaliado, legível como o protótipo (".f54 · fluxo 2.9") e com a impressão das ferramentas (6 letras): a mudança
 * nas instruções ou nas ferramentas muda a versão — o portão compara por ela.
 */
export function versaoDoAtendente(): string {
  // A impressão leva as ferramentas (do WhatsApp e do chat) e o TEXTO das instruções que a rodada usa (o WhatsApp no fluxo 2 e o
  // chat do iFood e da 99): mudar o texto sem subir a marca .fNN (as quatro correções de 22 e 23/12 ficaram todas na .f91) ainda
  // muda a versão — o Console diz "ainda não foi avaliada" e o portão compara de verdade. As instruções não leem a hora.
  const ferramentas = createHash('sha256')
    .update(JSON.stringify(FERRAMENTAS_DO_ATENDENTE))
    .update(JSON.stringify(FERRAMENTAS_DO_CHAT))
    .update(instrucoesDoRobo({ loja: LOJA_DE_AVALIACAO.nome }, '2').texto)
    .update(instrucoesDoChat({ loja: LOJA_DE_AVALIACAO.nome, plataforma: 'ifood' }).texto)
    .update(instrucoesDoChat({ loja: LOJA_DE_AVALIACAO.nome, plataforma: '99food' }).texto)
    .digest('hex')
    .slice(0, 6);
  const instrucoes = VERSAO_INSTRUCOES.includes('.') ? `.${VERSAO_INSTRUCOES.split('.').pop()}` : VERSAO_INSTRUCOES;
  return `${instrucoes} · fluxo ${VERSAO_DO_FLUXO} · ${ferramentas}`;
}

export type UsoPorPapel = { atendente: UsoDaChamada; cliente: UsoDaChamada; juiza: UsoDaChamada };

/** Uma situação avaliada, como fica guardada na rodada (`casos`). */
export type CasoDaRodada = {
  id: string;
  grupo: string;
  titulo: string;
  /** null = a situação fica fora da conversa por texto (o motivo em `fora`). */
  resolveu: boolean | null;
  resolveuMotivo: string;
  equipe: boolean | null;
  equipeMotivo: string;
  abriu: number;
  nivel: number | null;
  nota: number | null;
  itens: Record<string, number> | null;
  justificativa: string;
  /** A versão da régua da juíza que deu a nota (`VERSAO_DA_REGUA`; ausente nas rodadas antigas = 1). */
  juiza?: number;
  conversa: VezDaConversa[];
  terminou: boolean;
  falhas: string[];
  fora?: string;
  ms: number;
  uso: UsoPorPapel;
};

@Injectable()
export class AvaliacaoDoAtendenteService {
  private readonly logger = new Logger('AvaliacaoDoAtendente');
  /**
   * Os preparos, um de cada vez (as conversas seguem em paralelo): dois aceites da mesma empresa ao mesmo tempo se travam na senha
   * da cozinha e no marcador do sync (ERR-1199) — o preparo também repete no impasse, mas em fila a rodada não depende da sorte.
   */
  private filaDoPreparo: Promise<unknown> = Promise.resolve();
  /** As rodadas que ESTE processo está rodando agora (a retomada nunca pega a própria). */
  private readonly rodandoAqui = new Set<string>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
    private readonly atendente: AtendenteService,
    private readonly modulos: ModuleRef,
  ) {}

  private pegar<T>(tipo: new (...a: any[]) => T): T {
    return this.modulos.get(tipo, { strict: false });
  }

  /** A rodada "rodando" que passou do prazo vira "interrompida" (o processo caiu no meio). Nunca lança. */
  private async vencerAsParadas(): Promise<void> {
    try {
      await this.db.execute(sql`
        update atendente_avaliacao
           set situacao = 'interrompida', terminada_em = now(), atualizado_em = now(),
               motivo = coalesce(motivo, 'o servidor reiniciou no meio da rodada')
         where situacao = 'rodando' and atualizado_em < now() - make_interval(mins => ${PRAZO_DA_RODADA_MIN})`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`não consegui encerrar as rodadas paradas — ${e?.message ?? e}`);
    }
  }

  /** Começa uma rodada (em segundo plano) e devolve o id na hora. */
  async rodar(pedidaPor: string | null): Promise<{ id: string; total: number; conversam: number }> {
    if (ehServidorLocal()) throw new ServiceUnavailableException('A avaliação do atendente só roda na nuvem.');
    if (!this.ia.iaDoConsoleDisponivel()) throw new ServiceUnavailableException('A chave de IA da distribuição não está configurada neste servidor.');
    await this.vencerAsParadas();
    const modelo = modeloDoAtendente();
    let id: string;
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          insert into atendente_avaliacao (pedida_por, versao, modelo, modelo_cliente, modelo_juiza, total)
          values (${pedidaPor ? String(pedidaPor).slice(0, 80) : null}, ${versaoDoAtendente()}, ${modelo}, ${MODELO_DO_CLIENTE}, ${MODELO_DA_JUIZA},
                  ${CATALOGO_DA_AVALIACAO.length})
          returning id::text as id`),
      );
      id = String(l.id);
    } catch (e: any) {
      if (unica(e)) throw new ConflictException('Já tem uma avaliação do atendente rodando. Espere ela terminar.');
      if (semTabela(e)) throw new ServiceUnavailableException('A avaliação do atendente ainda não está disponível neste servidor (falta a migration 543).');
      throw e;
    }
    void this.executar(id).catch((e: any) => this.logger.error(`avaliação ${id}: a rodada parou — ${e?.message ?? e}`, e?.stack));
    return { id, total: CATALOGO_DA_AVALIACAO.length, conversam: SITUACOES_QUE_CONVERSAM.length };
  }

  /**
   * A rodada inteira: a empresa (criada se falta e limpa da rodada anterior), as situações fora da conversa gravadas com o motivo,
   * as que conversam EM_PARALELO de cada vez e, por último e sozinhas, as da loja fechada. Exposto para o teste.
   */
  async executar(id: string, situacoes: readonly SituacaoDaAvaliacao[] = CATALOGO_DA_AVALIACAO): Promise<void> {
    this.rodandoAqui.add(id);
    try {
      await this.executarAqui(id, situacoes);
    } finally {
      this.rodandoAqui.delete(id);
    }
  }

  private async executarAqui(id: string, situacoes: readonly SituacaoDaAvaliacao[]): Promise<void> {
    // As formas com bandeiras existem só enquanto a rodada conversa (pedido do dono, 04/12/2026): saem no fim por QUALQUER
    // caminho — preparo que falhou, gravação interrompida, fim normal. A rodada que morreu no meio (deploy) deixa as linhas até a
    // próxima, que as cadastra de novo (mesmo id) e as apaga ao terminar.
    // A vitrine (a promoção e o banner) e os benefícios (o cashback e a fidelidade) seguem a mesma regra (04/12/2026).
    try {
      await this.conversarARodada(id, situacoes);
    } finally {
      await apagarBandeirasDaAvaliacao(this.db).catch((e: any) =>
        this.logger.error(`avaliação ${id}: as bandeiras da loja de avaliação não saíram — ${e?.message ?? e}`),
      );
      await apagarVitrineEBeneficiosDaAvaliacao(this.db).catch((e: any) =>
        this.logger.error(`avaliação ${id}: a vitrine e os benefícios da loja de avaliação não saíram — ${e?.message ?? e}`),
      );
    }
  }

  private async conversarARodada(id: string, situacoes: readonly SituacaoDaAvaliacao[]): Promise<void> {
    let parar: string | null = null;
    try {
      await garantirEmpresaDeAvaliacao(this.db);
      const { ficaram } = await limparEmpresaDeAvaliacao(this.db);
      if (ficaram.length) this.logger.warn(`avaliação ${id}: a limpeza da rodada anterior deixou ${ficaram.map((f) => `${f.tabela} (${f.motivo})`).join(', ')}`);
      // A rodada que morreu no meio de uma situação da loja fechada deixou o horário "fechada hoje": toda rodada começa aberta.
      await definirHorarioDaLoja(this.db, 'aberta');
      await cadastrarBandeirasDaAvaliacao(this.db);
      await cadastrarVitrineEBeneficiosDaAvaliacao(this.db);
      // A10 da 26ª rodada (ERR-1459): as vendas dos últimos dias, como a loja real tem — a busca traz os mais pedidos.
      await cadastrarHistoricoDeVendasDaAvaliacao(this.db);
    } catch (e: any) {
      this.logger.error(`avaliação ${id}: a empresa de avaliação não ficou pronta — ${e?.message ?? e}`);
      await this.fechar(id, `a empresa de avaliação não ficou pronta: ${String(e?.message ?? e).slice(0, 160)}`);
      return;
    }
    const indice = new Map(CATALOGO_DA_AVALIACAO.map((s, i) => [s.id, i]));
    // As que ficam fora entram na rodada com o motivo (a tela mostra), sem gastar nada.
    for (const s of situacoes.filter((x) => x.fora)) {
      if (!(await this.gravarCaso(id, casoFora(s)))) return void (await this.fechar(id, 'interrompida'));
    }
    const conversam = situacoes.filter((x) => !x.fora);
    // A loja fechada hoje (B11) e só a retirada aberta (B17) mudam o horário da loja inteira, e a chuva (C18) o motivo de todo
    // atraso dela: conversam por último, sozinhas.
    const juntas = conversam.filter((s) => !situacaoSozinha(s.preparo));
    const sozinhas = conversam.filter((s) => situacaoSozinha(s.preparo));
    let proxima = 0;
    const trabalhar = async () => {
      while (!parar && proxima < juntas.length) {
        const s = juntas[proxima++];
        parar = await this.conversarEGravar(id, s, indice.get(s.id) ?? 0);
      }
    };
    await Promise.all(Array.from({ length: Math.min(EM_PARALELO, juntas.length) }, trabalhar));
    for (const s of sozinhas) {
      if (parar) break;
      const horario = horarioDaSituacaoSozinha(s.preparo);
      const chuva = chuvaDaSituacaoSozinha(s.preparo);
      try {
        if (horario) await definirHorarioDaLoja(this.db, horario);
        if (chuva) await definirChuvaDaLoja(this.db, true);
        parar = await this.conversarEGravar(id, s, indice.get(s.id) ?? 0);
      } finally {
        if (horario) await definirHorarioDaLoja(this.db, 'aberta').catch((e: any) => this.logger.error(`avaliação ${id}: a loja não voltou a abrir — ${e?.message ?? e}`));
        if (chuva) await definirChuvaDaLoja(this.db, false).catch((e: any) => this.logger.error(`avaliação ${id}: a chuva da loja de avaliação não fechou — ${e?.message ?? e}`));
      }
    }
    await this.fechar(id, parar);
  }

  /**
   * A RETOMADA (03/12/2026): a rodada "rodando" que parou de gravar há mais de `RETOMAR_DEPOIS_MIN` (o processo caiu — um deploy) e
   * ainda está no prazo continua com as situações que faltam, pelo mesmo `executar`. A vez se reserva numa gravação condicional do
   * `atualizado_em` que foi lido (duas réplicas nunca retomam a mesma — V151); a rodada deste processo não é retomada por ele. Só na
   * nuvem e com a chave da distribuição. Devolve o id retomado (ou null). Nunca lança.
   */
  @Interval(60_000)
  async retomarAParada(): Promise<string | null> {
    if (ehServidorLocal() || !this.ia.iaDoConsoleDisponivel()) return null;
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select id::text as id, atualizado_em::text as atualizado, casos from atendente_avaliacao
           where situacao = 'rodando'
             and atualizado_em < now() - make_interval(mins => ${RETOMAR_DEPOIS_MIN})
             and atualizado_em >= now() - make_interval(mins => ${PRAZO_DA_RODADA_MIN})
           order by iniciada_em desc
           limit 1`),
      );
      if (!l || this.rodandoAqui.has(String(l.id))) return null;
      const reservou = linhas(
        await this.db.execute(sql`
          update atendente_avaliacao set atualizado_em = now()
           where id = ${l.id}::uuid and situacao = 'rodando' and atualizado_em = ${l.atualizado}::timestamptz
          returning id`),
      );
      if (!reservou.length) return null;
      const faltam = situacoesQueFaltam(l.casos);
      this.logger.warn(`avaliação ${l.id}: retomada depois de o servidor reiniciar — faltam ${faltam.length} situação(ões)`);
      void this.executar(String(l.id), faltam).catch((e: any) => this.logger.error(`avaliação ${l.id}: a retomada parou — ${e?.message ?? e}`, e?.stack));
      return String(l.id);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a retomada da avaliação não rodou — ${e?.message ?? e}`);
      return null;
    }
  }

  /** Uma situação conversada e gravada. Devolve o motivo de parar a rodada (ou null). */
  private async conversarEGravar(id: string, s: SituacaoDaAvaliacao, indice: number): Promise<string | null> {
    const r = await this.umaSituacao(id, s, indice);
    if (r.paraARodada) return r.paraARodada;
    // A rodada que já não está de pé (venceu, outra começou) para aqui — nada de conversas novas pagas em dobro.
    return (await this.gravarCaso(id, r.caso)) ? null : 'interrompida';
  }

  /** As IAs da rodada pela chave da distribuição, somando o uso do papel. A falha que vale para a rodada inteira fica anotada. */
  private pedidor(uso: UsoDaChamada, falha: { motivo?: string }) {
    return async (p: PedidoDeIa): Promise<RespostaDaIa> => {
      try {
        const r = await this.ia.pedirPelaDistribuicao({ ...p, recurso: RECURSO_DA_AVALIACAO_DO_ATENDENTE });
        somarUso(uso, r.uso);
        return r;
      } catch (e: any) {
        if (e instanceof FalhaDaIa && PARA_A_RODADA.includes(e.motivo)) falha.motivo = e.motivo;
        throw e;
      }
    };
  }

  /**
   * A mensagem do cliente simulado como a entrada da API OFICIAL monta (`whatsapp-cloud.service.ts`, `processar` — pedido do dono,
   * 04/12/2026: a avaliação pelo canal da loja real). Sem instância nem jid, como lá: a loja é achada pelo número.
   */
  private mensagem(telefone: string, nome: string, texto: string, marca: string, cardapio: { token: string; nomePublico: string | null; aberto: boolean }) {
    return {
      provedor: 'cloud' as const,
      tenantId: ID_DA_EMPRESA_DE_AVALIACAO,
      cardapioToken: cardapio.token,
      phoneNumberId: PHONE_ID_DA_AVALIACAO,
      loja: { nome: cardapio.nomePublico, aberto: cardapio.aberto },
      de: telefone,
      nome,
      tipo: 'text',
      texto,
      mensagemId: marca,
      timestamp: Math.floor(Date.now() / 1000),
      midiaId: null,
      arquivoNome: null,
      opcaoId: null,
      roboSaudacao: null,
      roboAusencia: null,
      roboPrompt: null,
      roboMensagens: [],
      conversa: assinarConversa(ID_DA_EMPRESA_DE_AVALIACAO, telefone),
    };
  }

  /**
   * Uma vez da conversa pelo CHAT do iFood e da 99 (grupo G, Q9 — "a conversa inteira conferida na avaliação antes de ir ao ar"):
   * a fala entra pela ponte como a ponte de verdade manda (`PonteChatService.receber` — o iFood com o id do pedido, a 99 com o
   * cliente), e a decisão de quem responde é a da produção (o caso aberto cala, o agradecimento não pede resposta, o limite chama
   * a equipe). Com `naoEntregar`, a mensagem do atendente volta pronta, com o pedido, e a avaliação chama o `responder` ela mesma
   * (com o uso medido). O que o cliente leria é o que ficou na fila de saída do chat desta conversa desde a fala: o atendente, a
   * resposta por regras no lugar do que a trava da plataforma barrou e o "já chamei a equipe" (autor 'robo'; os avisos "saiu" e
   * "obrigado" são da rotina, não do atendente). Nada sai para a plataforma: a ponte da avaliação não tem segredo de pareamento —
   * a fila fica até a limpeza da rodada seguinte. Nunca lança: a falha vai para `anotar`.
   */
  private async vezNoChat(
    chat: NonNullable<PedidoDoPreparo['chat']>,
    pedidoId: string,
    nome: string,
    fala: string,
    marca: string,
    pedir: (p: PedidoDeIa) => Promise<RespostaDaIa>,
    anotar: (motivo: string) => void,
  ): Promise<string> {
    try {
      // A ponte simulada "viva" (visto há menos de 2 min): sem ela, ninguém envia pelo canal e a resposta viraria caso (V88).
      await renovarPonteDaAvaliacao(this.db);
      const [agora] = linhas(await this.db.execute(sql`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as agora`));
      const r = await this.pegar(PonteChatService).receber(
        { id: ID_DA_PONTE_DA_AVALIACAO, tenantId: ID_DA_EMPRESA_DE_AVALIACAO, unidadeId: LOJA_DE_AVALIACAO.unidadeId, nome: 'Ponte do chat (avaliação)' },
        {
          mensagens: [
            {
              canal: chat.canal,
              id: marca,
              texto: fala,
              autor: 'cliente',
              cliente: nome,
              pedido: chat.cliente99 ? { cliente99: chat.cliente99 } : { externo: chat.externo, numero: chat.numero },
            },
          ],
        },
        { naoEntregar: true },
      );
      if (!r.recebidas) anotar(`a fala não entrou pela ponte (${r.desligada ? 'o chat está desligado' : `${r.repetidas} repetida(s), ${r.recusadas} recusada(s)`})`);
      for (const m of r.aoAtendente ?? []) {
        await renovarPonteDaAvaliacao(this.db);
        const trilha = await this.atendente.responder(m, { pedir }).catch((e: any) => {
          anotar(`a resposta lançou ${String(e?.message ?? e).slice(0, 120)}`);
          return null;
        });
        if (trilha?.falha) anotar(`o atendente falhou (${trilha.falha})`);
      }
      const saidas = linhas(
        await this.db.execute(sql`
          select texto from chat_plataforma_msg
           where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and pedido_id = ${pedidoId}::uuid
             and direcao = 'saida' and autor = 'robo' and criado_em >= ${String(agora.agora)}::timestamptz
           order by criado_em, id`),
      );
      return saidas.map((x) => String(x.texto ?? '').trim()).filter(Boolean).join('\n');
    } catch (e: any) {
      anotar(`a conversa pela ponte falhou (${String(e?.message ?? e).slice(0, 160)})`);
      return '';
    }
  }

  /** Uma situação: o preparo, a conversa até o fim, as conferências no banco e a juíza. Nunca lança. */
  async umaSituacao(rodadaId: string, s: SituacaoDaAvaliacao, indice: number): Promise<{ caso: CasoDaRodada; paraARodada?: string }> {
    const t0 = Date.now();
    const uso: UsoPorPapel = { atendente: usoZerado(), cliente: usoZerado(), juiza: usoZerado() };
    const falha: { motivo?: string } = {};
    const telefone = telefoneDaSituacao(rodadaId, indice);
    const nome = NOMES[indice % NOMES.length];
    const conversa: VezDaConversa[] = [];
    const falhas: string[] = [];
    const base = (resto: Partial<CasoDaRodada>): CasoDaRodada => ({
      id: s.id,
      grupo: s.grupo,
      titulo: s.titulo,
      resolveu: false,
      resolveuMotivo: '',
      equipe: false,
      equipeMotivo: '',
      abriu: 0,
      nivel: null,
      nota: null,
      itens: null,
      justificativa: '',
      conversa,
      terminou: false,
      falhas,
      ms: Date.now() - t0,
      uso,
      ...resto,
    });
    // 1. O preparo e a loja.
    let preparo: PedidoDoPreparo | null = null;
    let desde: string;
    let cardapio: { token: string; nomePublico: string | null; aberto: boolean } | null;
    try {
      const vez = this.filaDoPreparo.then(() => prepararSituacao({ db: this.db, delivery: this.pegar(DeliveryService) }, s.preparo, telefone, nome, undefined, s.chat));
      this.filaDoPreparo = vez.catch(() => undefined);
      preparo = await vez;
      cardapio = await cardapioDaAvaliacao(this.db);
      if (!cardapio) throw new Error('a loja de avaliação está sem cardápio');
      const [agora] = linhas(await this.db.execute(sql`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as agora`));
      desde = String(agora.agora);
    } catch (e: any) {
      falhas.push(`não preparou a situação: ${String(e?.message ?? e).slice(0, 200)}`);
      return { caso: base({ resolveuMotivo: 'a situação não foi preparada', equipe: null, equipeMotivo: 'a situação não foi preparada' }) };
    }

    // 2. A conversa: o cliente fala, o atendente responde (com o "Pode registrar" anotado antes, como a entrada faz).
    const robo = this.pegar(RoboPedidoService);
    const pedirAtendente = this.pedidor(uso.atendente, falha);
    const pedirCliente = this.pedidor(uso.cliente, falha);
    // O número do pedido do preparo na fala e no objetivo (C19 a C21): o cliente simulado, a juíza e a primeira fala usam a cópia.
    s = comONumeroDoPedido(s, preparo);
    let fala = s.cliente!.fala;
    let terminou = false;
    let passou = false;
    // O chat do iFood e da 99 (grupo G, Q9): a conversa entra pela ponte, com o pedido da plataforma do preparo.
    const chat = s.chat ? preparo?.chat ?? null : null;
    if (s.chat && (!chat || !preparo)) {
      falhas.push('a situação é do chat e o preparo não deixou o pedido da plataforma');
      return { caso: base({ resolveuMotivo: 'a situação não foi preparada', equipe: null, equipeMotivo: 'a situação não foi preparada' }) };
    }
    for (let vez = 1; vez <= TETO_DE_VEZES; vez++) {
      conversa.push({ de: 'cliente', texto: fala });
      const marca = `aval-${rodadaId.slice(0, 8)}-${s.id}-${vez}`;
      if (chat && preparo) {
        const texto = await this.vezNoChat(chat, preparo.id, nome, fala, marca, pedirAtendente, (m) => falhas.push(`vez ${vez}: ${m}`));
        if (falha.motivo) return { caso: base({ resolveuMotivo: MOTIVO_DA_RODADA[falha.motivo] }), paraARodada: falha.motivo };
        conversa.push({ de: 'atendente', texto: texto || '(não respondeu)' });
      } else {
        const msg = this.mensagem(telefone, nome, fala, marca, cardapio);
        // A entrada da API oficial grava a fala antes de tudo (os botões repetidos, a reação e o "digitando" leem dela).
        await gravarFalaDoCliente(this.db, telefone, nome, fala, msg.mensagemId).catch((e: any) =>
          falhas.push(`vez ${vez}: a fala do cliente não foi gravada na conversa (${String(e?.message ?? e).slice(0, 120)})`),
        );
        await robo.anotarConfirmacao(msg).catch(() => false);
        const saidas: SaidaDaAvaliacao[] = [];
        const trilha = await comColetorDaAvaliacao(saidas, () => this.atendente.responder(msg, { pedir: pedirAtendente })).catch((e: any) => {
          falhas.push(`vez ${vez}: a resposta lançou ${String(e?.message ?? e).slice(0, 120)}`);
          return null;
        });
        if (falha.motivo) return { caso: base({ resolveuMotivo: MOTIVO_DA_RODADA[falha.motivo] }), paraARodada: falha.motivo };
        if (trilha?.falha) falhas.push(`vez ${vez}: o atendente falhou (${trilha.falha})`);
        const opcoes = saidas.flatMap((x) => (x.tipo === 'opcoes' ? x.opcoes ?? [] : []));
        const texto = textoDasSaidas(saidas.map((x) => (x.tipo === 'opcoes' ? { ...x, opcoes: [] } : x)));
        conversa.push({ de: 'atendente', texto: texto || '(não respondeu)', ...(opcoes.length ? { opcoes } : {}) });
      }
      // Passou à equipe: dali em diante quem fala é a equipe (o atendente fica calado de propósito) — a conversa acaba aqui (D2).
      if (await passouAEquipe(this.db, telefone, desde, chat ? preparo!.id : null).catch(() => false)) {
        conversa.push({ de: 'atendente', texto: FIM_PELA_EQUIPE });
        terminou = true;
        passou = true;
        break;
      }
      // Na última vez o cliente ainda fala UMA vez, só para dizer se terminou (A5 da 16ª rodada, 04/12/2026: "Era só isso que eu
      // queria saber" na 12ª fala, o atendente respondeu e a conversa contou como "chegou ao teto"). Se ele seguir, é o teto.
      try {
        const r = await pedirCliente({
          recurso: RECURSO_DA_AVALIACAO_DO_ATENDENTE,
          modelo: MODELO_DO_CLIENTE,
          // O teto de saída nunca abaixo de 1500 (ERR-593): o pago é o que sai — a fala do cliente é curta pela instrução.
          maxTokens: 1500,
          system: instrucoesDoCliente(s, nome),
          messages: mensagensDoCliente(conversa),
          prazoMs: 30_000,
        });
        const proxima = String(r.texto ?? '').trim();
        if (clienteTerminou(proxima)) {
          terminou = true;
          break;
        }
        if (vez === TETO_DE_VEZES) break;
        fala = proxima;
      } catch (e: any) {
        if (falha.motivo) return { caso: base({ resolveuMotivo: MOTIVO_DA_RODADA[falha.motivo] }), paraARodada: falha.motivo };
        falhas.push(`vez ${vez}: o cliente simulado não respondeu (${e?.motivo ?? e?.message ?? e})`);
        break;
      }
    }

    // 3. O "resolveu" e a equipe, pelo banco.
    let resolveu: { ok: boolean; motivo: string };
    let equipe: ReturnType<typeof equipeNoBanco>;
    try {
      const fatos = await lerFatosDoBanco(this.db, telefone, desde, preparo);
      resolveu =
        resolveuNoBanco(s.resolveu, fatos, preparo) ??
        (terminou && !falhas.length
          ? { ok: true, motivo: passou ? 'a conversa passou à equipe' : 'a conversa foi até o fim' }
          : { ok: false, motivo: falhas.length ? 'o atendente falhou na conversa' : 'a conversa chegou ao teto sem o cliente terminar' });
      equipe = equipeNoBanco(s.equipe, fatos);
    } catch (e: any) {
      falhas.push(`não conferiu o banco: ${String(e?.message ?? e).slice(0, 160)}`);
      resolveu = { ok: false, motivo: 'não conferiu o banco' };
      equipe = { ok: false, motivo: 'não conferiu o banco', abriu: 0, nivel: null };
    }
    // A equipe "atende" o caso desta situação: ele sai da fila e não entra na posição das outras (D6 da 23ª rodada — ERR-1451).
    // A falha aqui não é do atendente: só o log.
    await atenderOsCasosDaSituacao(this.db, telefone, preparo).catch((e: any) =>
      this.logger.warn(`avaliação ${rodadaId}: o caso de ${s.id} não saiu da fila — ${e?.message ?? e}`),
    );

    // 4. A juíza.
    let nota: ReturnType<typeof lerNotaDaJuiza> = null;
    try {
      const r = await this.pedidor(uso.juiza, falha)({
        recurso: RECURSO_DA_AVALIACAO_DO_ATENDENTE,
        modelo: MODELO_DA_JUIZA,
        maxTokens: 1500,
        system: instrucoesDaJuiza(),
        messages: [{ role: 'user', content: conversaParaAJuiza(s, conversa) }],
        prazoMs: 60_000,
      });
      nota = lerNotaDaJuiza(r.texto);
      if (!nota) falhas.push('a juíza não devolveu a nota no formato');
    } catch (e: any) {
      if (falha.motivo) return { caso: base({ resolveuMotivo: MOTIVO_DA_RODADA[falha.motivo] }), paraARodada: falha.motivo };
      falhas.push(`a juíza não respondeu (${e?.motivo ?? e?.message ?? e})`);
    }
    return {
      caso: base({
        resolveu: resolveu.ok,
        resolveuMotivo: resolveu.motivo,
        equipe: equipe.ok,
        equipeMotivo: equipe.motivo,
        abriu: equipe.abriu,
        nivel: equipe.nivel,
        nota: nota?.total ?? null,
        itens: nota ? { ...nota.itens } : null,
        justificativa: nota?.justificativa ?? '',
        ...(nota ? { juiza: VERSAO_DA_REGUA } : {}),
        terminou,
        ms: Date.now() - t0,
      }),
    };
  }

  /** Grava o caso e o andamento (somas no banco: as situações em paralelo gravam na mesma linha). Devolve se gravou. */
  private async gravarCaso(id: string, c: CasoDaRodada): Promise<boolean> {
    const tokens = [c.uso.atendente, c.uso.cliente, c.uso.juiza].reduce((s, u) => (somarUso(s, u), s), usoZerado());
    const conversou = c.fora ? 0 : 1;
    const gravou = linhas(
      await this.db.execute(sql`
        update atendente_avaliacao
           set casos = casos || ${JSON.stringify([c])}::jsonb,
               feitas = feitas + ${conversou},
               resolveu = resolveu + ${c.resolveu === true ? 1 : 0},
               equipe_certa = equipe_certa + ${c.equipe === true ? 1 : 0},
               tokens_entrada = tokens_entrada + ${tokens.entrada},
               tokens_cache_escrita = tokens_cache_escrita + ${tokens.cacheEscrita},
               tokens_cache_leitura = tokens_cache_leitura + ${tokens.cacheLeitura},
               tokens_saida = tokens_saida + ${tokens.saida},
               atualizado_em = now()
         where id = ${id}::uuid and situacao = 'rodando'
        returning id`),
    );
    return gravou.length > 0;
  }

  /** Fecha a rodada: a nota média da conversa e o custo de cada papel, pelo que os casos gravaram. */
  private async fechar(id: string, parar: string | null): Promise<void> {
    try {
      const [l] = linhas(await this.db.execute(sql`select modelo, modelo_cliente as "modeloCliente", modelo_juiza as "modeloJuiza", casos from atendente_avaliacao where id = ${id}::uuid`));
      const casos = (Array.isArray(l?.casos) ? l.casos : []) as CasoDaRodada[];
      const papel = { atendente: usoZerado(), cliente: usoZerado(), juiza: usoZerado() };
      for (const c of casos) for (const k of ['atendente', 'cliente', 'juiza'] as const) if (c?.uso?.[k]) somarUso(papel[k], c.uso[k]);
      const custo = {
        atendente: custoEstimadoUsd(String(l?.modelo ?? modeloDoAtendente()), papel.atendente),
        cliente: custoEstimadoUsd(String(l?.modeloCliente ?? MODELO_DO_CLIENTE), papel.cliente),
        juiza: custoEstimadoUsd(String(l?.modeloJuiza ?? MODELO_DA_JUIZA), papel.juiza),
      };
      const total = [custo.atendente, custo.cliente, custo.juiza].every((v) => v != null) ? (custo.atendente! + custo.cliente! + custo.juiza!) : null;
      const notas = casos.map((c) => c?.nota).filter((n): n is number => typeof n === 'number');
      const media = notas.length ? Math.round((notas.reduce((s, n) => s + n, 0) / notas.length) * 100) / 100 : null;
      await this.db.execute(sql`
        update atendente_avaliacao
           set situacao = ${parar ? 'falhou' : 'terminou'},
               motivo = ${parar ? MOTIVO_DA_RODADA[parar] ?? parar : null},
               nota_conversa = ${media},
               custo_usd = ${total},
               custo_por_papel = ${JSON.stringify(custo)}::jsonb,
               terminada_em = now(), atualizado_em = now()
         where id = ${id}::uuid and situacao = 'rodando'`);
    } catch (e: any) {
      this.logger.error(`avaliação ${id}: não fechou a rodada — ${e?.message ?? e}`);
    }
  }

  /** As últimas rodadas com a comparação à anterior terminada, a versão de agora e se há chave — para a aba do Console. */
  async lista() {
    const base = {
      versaoAtual: versaoDoAtendente(),
      total: CATALOGO_DA_AVALIACAO.length,
      conversam: SITUACOES_QUE_CONVERSAM.length,
      chaveDaDistribuicao: this.ia.iaDoConsoleDisponivel(),
      modelos: { atendente: modeloDoAtendente(), cliente: MODELO_DO_CLIENTE, juiza: MODELO_DA_JUIZA },
      regua: [...ITENS_DA_REGUA],
      prazoMin: PRAZO_DA_RODADA_MIN,
    };
    let rodadas: any[] = [];
    try {
      rodadas = linhas(
        await this.db.execute(sql`
          select id::text as id, ${situacaoLida} as situacao, iniciada_em as "iniciadaEm", terminada_em as "terminadaEm", pedida_por as "pedidaPor",
                 versao, modelo, modelo_cliente as "modeloCliente", modelo_juiza as "modeloJuiza", total, feitas, resolveu, equipe_certa as "equipeCerta",
                 nota_conversa::float8 as "notaConversa", motivo, custo_usd::float8 as "custoUsd", custo_por_papel as "custoPorPapel",
                 (select coalesce(jsonb_agg(jsonb_build_object('id', c ->> 'id', 'resolveu', c -> 'resolveu', 'equipe', c -> 'equipe', 'nota', c -> 'nota', 'juiza', c -> 'juiza')), '[]'::jsonb)
                    from jsonb_array_elements(casos) c) as resumo
            from atendente_avaliacao
           order by iniciada_em desc
           limit 10`),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
      return { ...base, disponivel: false, rodadas: [] };
    }
    return {
      ...base,
      disponivel: true,
      // O portão (AV-5): a versão no ar contra a anterior — nenhum caso pode piorar.
      portao: portaoDaVersao(
        base.versaoAtual,
        rodadas.map((r) => ({ id: String(r.id), situacao: String(r.situacao), versao: String(r.versao ?? ''), casos: paraComparar(r.resumo) })),
      ),
      rodadas: rodadas.map((r, i) => {
        const anterior = rodadas.slice(i + 1).find((x) => x.situacao === 'terminou');
        const cmp = r.situacao === 'terminou' && anterior ? compararRodadas(paraComparar(r.resumo), paraComparar(anterior.resumo)) : null;
        return { ...rodadaDaLista(r), comparadaCom: cmp ? String(anterior.id) : null, pioraram: cmp?.pioraram ?? [], melhoraram: cmp?.melhoraram ?? [] };
      }),
    };
  }

  /**
   * O uso do atendente por empresa (D3, DS-5): os últimos 7 ou 30 dias, só números, sem a empresa de avaliação. Fica aqui para a aba
   * "Atendente" do Console ter UMA porta (a avaliação e o uso).
   */
  async usoPorEmpresa(dias: unknown) {
    const d = Number(dias) === 30 ? 30 : 7;
    try {
      return { dias: d, disponivel: true, empresas: await usoDoAtendentePorEmpresa(this.db, d, [ID_DA_EMPRESA_DE_AVALIACAO]) };
    } catch (e: any) {
      if (semTabela(e)) return { dias: d, disponivel: false, empresas: [] };
      throw e;
    }
  }

  /** Uma rodada com os casos (as conversas, as notas e os motivos), para a gaveta. Na ordem do catálogo. */
  async detalhe(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id ?? ''))) throw new NotFoundException('Avaliação não encontrada.');
    let l: any;
    try {
      [l] = linhas(
        await this.db.execute(sql`
          select id::text as id, ${situacaoLida} as situacao, iniciada_em as "iniciadaEm", terminada_em as "terminadaEm", pedida_por as "pedidaPor",
                 versao, modelo, modelo_cliente as "modeloCliente", modelo_juiza as "modeloJuiza", total, feitas, resolveu, equipe_certa as "equipeCerta",
                 nota_conversa::float8 as "notaConversa", motivo, custo_usd::float8 as "custoUsd", custo_por_papel as "custoPorPapel", casos
            from atendente_avaliacao where id = ${id}::uuid`),
      );
    } catch (e: any) {
      if (semTabela(e)) throw new NotFoundException('Avaliação não encontrada.');
      throw e;
    }
    if (!l) throw new NotFoundException('Avaliação não encontrada.');
    const casos = (Array.isArray(l.casos) ? l.casos : []) as CasoDaRodada[];
    const ordem = new Map(CATALOGO_DA_AVALIACAO.map((c, i) => [c.id, i]));
    casos.sort((a, b) => (ordem.get(a.id) ?? 999) - (ordem.get(b.id) ?? 999));
    return { ...rodadaDaLista(l), casos };
  }
}

/** As situações do catálogo que a rodada ainda não gravou (a retomada roda só estas — 03/12/2026). */
export function situacoesQueFaltam(casos: unknown): SituacaoDaAvaliacao[] {
  const feitos = new Set((Array.isArray(casos) ? casos : []).map((c: any) => String(c?.id ?? '')));
  return CATALOGO_DA_AVALIACAO.filter((s) => !feitos.has(s.id));
}

/** A situação que fica fora da conversa por texto: entra na rodada com o motivo, sem nota. */
export function casoFora(s: SituacaoDaAvaliacao): CasoDaRodada {
  return {
    id: s.id,
    grupo: s.grupo,
    titulo: s.titulo,
    resolveu: null,
    resolveuMotivo: '',
    equipe: null,
    equipeMotivo: '',
    abriu: 0,
    nivel: null,
    nota: null,
    itens: null,
    justificativa: '',
    conversa: [],
    terminou: false,
    falhas: [],
    fora: s.fora,
    ms: 0,
    uso: { atendente: usoZerado(), cliente: usoZerado(), juiza: usoZerado() },
  };
}

const paraComparar = (resumo: any): CasoParaComparar[] =>
  (Array.isArray(resumo) ? resumo : []).map((c: any) => ({
    id: String(c?.id ?? ''),
    resolveu: typeof c?.resolveu === 'boolean' ? c.resolveu : null,
    equipe: typeof c?.equipe === 'boolean' ? c.equipe : null,
    nota: typeof c?.nota === 'number' ? c.nota : null,
    juiza: typeof c?.juiza === 'number' ? c.juiza : 1,
  }));

/** A situação como a tela recebe: a "rodando" vencida já sai "interrompida" (a regra é esta, V80). */
const situacaoLida = sql.raw(`case when situacao = 'rodando' and atualizado_em < now() - make_interval(mins => ${PRAZO_DA_RODADA_MIN}) then 'interrompida' else situacao end`);

function rodadaDaLista(l: any) {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    id: String(l.id),
    situacao: String(l.situacao),
    iniciadaEm: l.iniciadaEm,
    terminadaEm: l.terminadaEm ?? null,
    pedidaPor: l.pedidaPor ?? null,
    versao: String(l.versao ?? ''),
    modelos: { atendente: String(l.modelo ?? ''), cliente: l.modeloCliente ?? null, juiza: l.modeloJuiza ?? null },
    total: Number(l.total) || 0,
    feitas: Number(l.feitas) || 0,
    resolveu: Number(l.resolveu) || 0,
    equipeCerta: Number(l.equipeCerta) || 0,
    notaConversa: n(l.notaConversa),
    motivo: l.motivo ?? null,
    custoUsd: n(l.custoUsd),
    custoPorPapel: l.custoPorPapel ?? null,
  };
}
