import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { FalhaDaIa, IaEmpresaService, PedidoDeIa } from '../ia/ia-empresa.service';
import { UsoDaChamada, custoEstimadoUsd } from '../ia/ia.regras';
import { CASOS_DA_AVALIACAO, CasoDaAvaliacao, ChamadaDaAvaliacao, PerfilDaAvaliacao, ResultadoDoCaso, conferirCaso, conversaDaAvaliacao, executarNaAvaliacao, versaoDasInstrucoes } from './mister-avaliacao-casos';
import { DecisaoLida, lerDecisoes, lerLeituraUm, pedidoDaLeitura1, pedidoDaLeitura2, versaoDaDecisao } from './mister-decisao';
import { CASOS_DA_DECISAO, CasoDaDecisao, ResultadoDaDecisao, VEZES_POR_CASO, casoDoPisoPassa, conferirCasoDaDecisao, fatoDoCaso } from './mister-decisao-casos';
import { modeloDaDecisao, modeloDasAnalises, modeloDasPerguntas, responderComFerramentas } from './mister-laco';
import { MisterInstrucoesService } from './mister-instrucoes.service';

/**
 * H2 (estudo do Hermes, 11/12/2026): a rodada IMITA a produção — as perguntas no modelo de sempre, e o modelo maior onde a
 * produção o usa: depois que uma análise trouxe dados (V7e, "Análises mais profundas") e na pergunta com uma tarefa em
 * andamento (O6, "IA mais forte nas tarefas"). Antes, a rodada inteira ia no menor e não media o que a loja recebe.
 * `MISTER_AVALIACAO_SO_HAIKU=1` volta ao jeito antigo (tudo no modelo das perguntas, mais barato).
 */
export function modelosDaRodada(): { perguntas: string; maior: string | null } {
  const perguntas = modeloDasPerguntas();
  const maior = process.env.MISTER_AVALIACAO_SO_HAIKU === '1' ? null : modeloDasAnalises();
  return { perguntas, maior: maior && maior !== perguntas ? maior : null };
}

/** O que a linha da rodada e o cartão do console mostram como "modelo". */
export const nomeDosModelos = (m: { perguntas: string; maior: string | null }): string =>
  m.maior ? `${m.perguntas} · análises e tarefas: ${m.maior}` : m.perguntas;

/** O caso que, na produção, teria uma tarefa em andamento (o cupom, a nota, o boleto que a pessoa mandou). */
export const ehCasoDeTarefa = (c: CasoDaAvaliacao): boolean => !!c.consultas?.includes('documento_em_andamento');

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AVALIAÇÃO DE REGRESSÃO DO MISTER (F5.3; mig 424). O console da distribuição (Diretoria) pede uma RODADA: as perguntas
// fixas de `mister-avaliacao-casos.ts` passam pelo MESMO laço do agente (`mister-laco.ts`: as mesmas instruções, as
// mesmas ferramentas, os mesmos tetos), com a chave da DISTRIBUIÇÃO e os dados inventados da loja de teste. Cada resposta
// é conferida por regra.
//
//  • Só na nuvem, só pelo botão (nunca sozinha: cada rodada gasta a chave da DMS), uma de cada vez (o índice único).
//  • A rodada roda em segundo plano: a rota devolve na hora e a tela acompanha pelo andamento gravado a cada pergunta.
//  • A rodada que ficou "rodando" porque o processo caiu vence pelo tempo (`PRAZO_DA_RODADA_MIN`) — a regra é UMA, aqui
//    (V80): quem lê recebe "interrompida", e a próxima rodada não trava.
//  • A chave da distribuição recusada ou sem crédito para a rodada inteira (as outras perguntas falhariam igual).
//  • Não soma no medidor de nenhuma empresa: o uso e o custo ficam na linha da rodada.

export const RECURSO_DA_AVALIACAO = 'mister_avaliacao';
/**
 * Rodada 7, MIS-H-10 (ERR-660): a rodada vence pelo ÚLTIMO SINAL DE VIDA (`atualizado_em`, que cada caso gravado renova), não
 * pelo início — 143 casos de até ~105 s passam de 20 min de verdade, e a rodada viva virava "interrompida" e liberava outra
 * (os trabalhadores antigos seguiam gastando em dobro). Uma pergunta nunca leva 10 min.
 */
export const PRAZO_DA_RODADA_MIN = 10;
const EM_PARALELO = 3;
const PADRAO: PerfilDaAvaliacao = { nivel: 'presidente', verValores: true };
const PARA_A_RODADA = ['sem_chave', 'chave_recusada', 'sem_credito', 'teto_atingido'];
const MOTIVO_DA_RODADA: Record<string, string> = {
  sem_chave: 'a chave de IA da distribuição não está configurada neste servidor',
  chave_recusada: 'a chave de IA da distribuição foi recusada',
  sem_credito: 'a conta de IA da distribuição está sem crédito',
  teto_atingido: 'a conta de IA da distribuição chegou ao limite de gasto',
};

/** As perguntas do Mister (148 fixas), ou a decisão do que vira mensagem (150 casos inventados). */
export type ConjuntoDaAvaliacao = 'perguntas' | 'decisao';
/** O que o console manda: ausente = as perguntas; valor desconhecido é recusado, nunca vira o padrão (V158). */
export function conjuntoDaAvaliacao(v: unknown): ConjuntoDaAvaliacao {
  if (v === undefined || v === '' || v === 'perguntas') return 'perguntas';
  if (v === 'decisao') return 'decisao';
  throw new BadRequestException('Conjunto de avaliação desconhecido.');
}

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';
const semColuna = (e: any) => e?.code === '42703' || e?.cause?.code === '42703';
const unica = (e: any) => e?.code === '23505' || e?.cause?.code === '23505';

/** O que cada caso devolve à rodada. */
interface UmCaso {
  resultado: ResultadoDoCaso | ResultadoDaDecisao;
  uso: UsoDaChamada;
  custo: number;
  /** A chave parou: a rodada para também. */
  paraARodada?: string;
}

@Injectable()
export class MisterAvaliacaoService {
  private readonly logger = new Logger(MisterAvaliacaoService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
    // M2b (mig 435): a avaliação roda com o texto NO AR (o do código com as trocas publicadas) — ou com o da candidata.
    @Optional() private readonly instrucoes?: MisterInstrucoesService,
  ) {}

  /** A rodada "rodando" que passou do prazo vira "interrompida" (o processo caiu no meio). Nunca lança. */
  private async vencerAsParadas(): Promise<void> {
    try {
      await this.db.execute(sql`
        update mister_avaliacao
           set situacao = 'interrompida', terminada_em = now(), atualizado_em = now(),
               motivo = coalesce(motivo, 'o servidor reiniciou no meio da rodada')
         where situacao = 'rodando' and atualizado_em < now() - make_interval(mins => ${PRAZO_DA_RODADA_MIN})`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`avaliação: não consegui encerrar as rodadas paradas — ${e?.message ?? e}`);
    }
  }

  /**
   * Começa uma rodada (em segundo plano) e devolve o id na hora. Sem `comInstrucoes`, roda com o texto no ar; a candidata
   * (M2b) passa o texto e a versão dela.
   */
  async rodar(pedidaPor: string | null, comInstrucoes?: { texto: string; versao: string }): Promise<{ id: string; total: number }> {
    await this.podeRodar();
    const instrucoes = comInstrucoes ?? (this.instrucoes ? await this.instrucoes.noAr() : null);
    const { consultas } = versaoDasInstrucoes();
    const versao = instrucoes?.versao ?? versaoDasInstrucoes().versao;
    const modelos = modelosDaRodada();
    const modelo = nomeDosModelos(modelos);
    const casos = CASOS_DA_AVALIACAO;
    const id = await this.abrir(sql`
      insert into mister_avaliacao (pedida_por, versao, consultas, modelo, total)
      values (${pedidaPor ? String(pedidaPor).slice(0, 80) : null}, ${versao}, ${consultas}, ${modelo}, ${casos.length})
      returning id::text as id`);
    void this.executar(id, modelos.perguntas, casos, instrucoes?.texto, modelos.maior).catch((e: any) =>
      this.logger.error(`avaliação ${id}: a rodada parou — ${e?.message ?? e}`, e?.stack),
    );
    return { id, total: casos.length };
  }

  private async podeRodar(): Promise<void> {
    if (ehServidorLocal()) throw new ServiceUnavailableException('A avaliação do Mister só roda na nuvem.');
    if (!this.ia.iaIncluidaDisponivel()) throw new ServiceUnavailableException('A chave de IA da distribuição não está configurada neste servidor.');
    await this.vencerAsParadas();
  }

  private async abrir(inserir: SQL): Promise<string> {
    try {
      const [l] = linhas(await this.db.execute(inserir));
      return String(l.id);
    } catch (e: any) {
      if (unica(e)) throw new ConflictException('Já tem uma avaliação rodando. Espere ela terminar.');
      if (semTabela(e) || semColuna(e)) throw new ServiceUnavailableException('A avaliação ainda não está disponível neste servidor (falta uma migration).');
      throw e;
    }
  }

  /**
   * A rodada da DECISÃO (AG2, passo 3): os casos inventados da IA que escolhe o que vira mensagem, cada um 4 vezes, pelas duas
   * leituras de verdade (o mesmo pedido da loja). É o portão: mudou a instrução ou o modelo, roda de novo antes de valer.
   */
  async rodarDecisao(pedidaPor: string | null): Promise<{ id: string; total: number }> {
    await this.podeRodar();
    const modelos = { um: modeloDasPerguntas(), dois: modeloDaDecisao() };
    const id = await this.abrir(sql`
      insert into mister_avaliacao (conjunto, pedida_por, versao, consultas, modelo, total)
      values ('decisao', ${pedidaPor ? String(pedidaPor).slice(0, 80) : null}, ${versaoDaDecisao()}, 0, ${nomeDosModelos({ perguntas: modelos.um, maior: modelos.dois === modelos.um ? null : modelos.dois })}, ${CASOS_DA_DECISAO.length})
      returning id::text as id`);
    void this.executarDecisao(id, modelos, CASOS_DA_DECISAO).catch((e: any) => this.logger.error(`avaliação ${id}: a rodada da decisão parou — ${e?.message ?? e}`, e?.stack));
    return { id, total: CASOS_DA_DECISAO.length };
  }

  /** Exposto para o teste. */
  async executarDecisao(id: string, modelos: { um: string; dois: string }, casos: readonly CasoDaDecisao[]): Promise<void> {
    await this.porTodos(id, casos, (c) => this.umaDecisao(c, modelos));
  }

  private async umaDecisao(c: CasoDaDecisao, modelos: { um: string; dois: string }): Promise<UmCaso> {
    const uso: UsoDaChamada = { entrada: 0, cacheEscrita: 0, cacheLeitura: 0, saida: 0 };
    const t0 = Date.now();
    // O aviso obrigatório: quem confere é a regra do código. Não gasta IA nenhuma.
    if (c.tipo === 'piso') {
      const passou: DecisaoLida = { destino: 'agora', quer: 100, motivo: '', pesou: null };
      const resultado = conferirCasoDaDecisao(c, [casoDoPisoPassa(c) ? passou : null], 0);
      return { resultado, uso, custo: 0 };
    }
    let custo = 0;
    let paraARodada: string | undefined;
    const pedir = async (p: PedidoDeIa): Promise<string | null> => {
      try {
        const r = await this.ia.pedirPelaDistribuicao(p);
        uso.entrada += r.uso.entrada;
        uso.cacheEscrita += r.uso.cacheEscrita;
        uso.cacheLeitura += r.uso.cacheLeitura;
        uso.saida += r.uso.saida;
        custo += custoEstimadoUsd(p.modelo, r.uso) ?? 0;
        return r.texto;
      } catch (e: any) {
        if (e instanceof FalhaDaIa && PARA_A_RODADA.includes(e.motivo)) paraARodada = e.motivo;
        return null;
      }
    };
    const fato = fatoDoCaso(c);
    const vezes: (DecisaoLida | null)[] = [];
    for (let i = 0; i < VEZES_POR_CASO && !paraARodada; i++) {
      const um = await pedir(pedidoDaLeitura1(modelos.um, fato, c.momento));
      const leitura = um === null ? null : lerLeituraUm(um);
      const dois = leitura && !paraARodada ? await pedir(pedidoDaLeitura2(modelos.dois, [{ fato, leitura }], c.pessoa, c.momento)) : null;
      const falas = c.pessoa.disse.map((d) => d.codigo);
      vezes.push(dois === null ? null : (lerDecisoes(dois, [fato.codigo], falas).get(fato.codigo) ?? null));
    }
    return { resultado: conferirCasoDaDecisao(c, vezes, Date.now() - t0), uso, custo, paraARodada };
  }

  /**
   * As perguntas, EM_PARALELO de cada vez; cada uma grava o resultado na hora (o andamento). Exposto para o teste. `maior`
   * (H2): o modelo da análise e da tarefa, como na produção; sem ele, tudo em `modelo`.
   */
  async executar(id: string, modelo: string, casos: CasoDaAvaliacao[], instrucoes?: string, maior: string | null = null): Promise<void> {
    await this.porTodos(id, casos, (caso) => this.umaPergunta(caso, modelo, instrucoes, maior));
  }

  private async porTodos<C>(id: string, casos: readonly C[], um: (caso: C) => Promise<UmCaso>): Promise<void> {
    let parar: string | null = null;
    let proxima = 0;
    const trabalhar = async () => {
      while (!parar && proxima < casos.length) {
        const caso = casos[proxima++];
        const r = await um(caso);
        if (r.paraARodada) {
          parar = r.paraARodada;
          return;
        }
        // MIS-H-10: a rodada que já não está de pé (venceu, outra começou) para aqui — nada de casos novos pagos em dobro.
        if (!(await this.gravarCaso(id, r.resultado, r.uso, r.custo))) {
          parar = 'interrompida';
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(EM_PARALELO, casos.length) }, trabalhar));
    await this.fechar(id, parar);
  }

  private async umaPergunta(
    caso: CasoDaAvaliacao,
    modelo: string,
    instrucoes?: string,
    maior: string | null = null,
  ): Promise<UmCaso> {
    const perfil = caso.perfil ?? PADRAO;
    const uso: UsoDaChamada = { entrada: 0, cacheEscrita: 0, cacheLeitura: 0, saida: 0 };
    // H2: o custo de CADA chamada pelo modelo que ela usou de fato (a rodada mistura dois modelos de preços diferentes).
    let custo = 0;
    let usouOMaior = false;
    let paraARodada: string | undefined;
    // Achado 5 (2ª revisão de 22/12/2026): os argumentos inteiros de cada chamada — o caso de preço confere o canal e o valor
    // que a ferramenta recebeu (a trilha só guarda os campos curtos).
    const chamadas: ChamadaDaAvaliacao[] = [];
    const t0 = Date.now();
    const fim = await responderComFerramentas(
      {
        modelo,
        modeloDaAnalise: maior,
        modeloDaTarefa: maior && ehCasoDeTarefa(caso) ? maior : null,
        instrucoes,
        todasAsFerramentas: true,
        presidente: perfil.nivel === 'presidente',
        recurso: RECURSO_DA_AVALIACAO,
        conversa: conversaDaAvaliacao(perfil),
        pedir: async (p: PedidoDeIa) => {
          try {
            const r = await this.ia.pedirPelaDistribuicao(p);
            uso.entrada += r.uso.entrada;
            uso.cacheEscrita += r.uso.cacheEscrita;
            uso.cacheLeitura += r.uso.cacheLeitura;
            uso.saida += r.uso.saida;
            custo += custoEstimadoUsd(p.modelo, r.uso) ?? 0;
            if (maior && p.modelo === maior) usouOMaior = true;
            return r;
          } catch (e: any) {
            if (e instanceof FalhaDaIa && PARA_A_RODADA.includes(e.motivo)) paraARodada = e.motivo;
            throw e;
          }
        },
        executar: async (nome, entrada) => {
          const r = executarNaAvaliacao(nome, entrada, perfil);
          chamadas.push({ nome: String(nome), entrada, ok: r.ok });
          return r;
        },
      },
      [],
      caso.pergunta,
    );
    const resultado: ResultadoDoCaso = conferirCaso(caso, fim, Date.now() - t0, chamadas);
    // H2: o caso que passou pelo modelo maior diz qual (o console separa o que o maior acertou do que o menor acertou).
    if (usouOMaior) resultado.modelo = maior!;
    return { resultado, uso, custo, paraARodada };
  }

  private async gravarCaso(id: string, r: ResultadoDoCaso | ResultadoDaDecisao, uso: UsoDaChamada, custo: number): Promise<boolean> {
    // Somas no banco (as perguntas em paralelo gravam na mesma linha) e só enquanto a rodada está de pé. Devolve se gravou.
    const gravou = linhas(
      await this.db.execute(sql`
      update mister_avaliacao
         set casos = casos || ${JSON.stringify([r])}::jsonb,
             feitas = feitas + 1,
             acertos = acertos + ${r.ok ? 1 : 0},
             tokens_entrada = tokens_entrada + ${uso.entrada},
             tokens_cache_escrita = tokens_cache_escrita + ${uso.cacheEscrita},
             tokens_cache_leitura = tokens_cache_leitura + ${uso.cacheLeitura},
             tokens_saida = tokens_saida + ${uso.saida},
             custo_usd = coalesce(custo_usd, 0) + ${custo},
             atualizado_em = now()
       where id = ${id}::uuid and situacao = 'rodando'
      returning id`),
    );
    return gravou.length > 0;
  }

  /** H2: o custo já vem somado caso a caso (cada chamada pelo modelo dela); aqui só fecha (a rodada sem caso fica com 0). */
  private async fechar(id: string, parar: string | null): Promise<void> {
    await this.db.execute(sql`
      update mister_avaliacao
         set situacao = ${parar ? 'falhou' : 'terminou'},
             motivo = ${parar ? MOTIVO_DA_RODADA[parar] ?? parar : null},
             custo_usd = coalesce(custo_usd, 0),
             terminada_em = now(), atualizado_em = now()
       where id = ${id}::uuid and situacao = 'rodando'`);
  }

  /** As últimas rodadas, a versão de agora e se há chave — para o cartão do console. Nunca o texto de loja nenhuma. */
  async lista(conjunto: ConjuntoDaAvaliacao = 'perguntas') {
    if (conjunto === 'decisao') return this.listaDaDecisao();
    // M2b: a versão "de agora" é a do texto no ar (o do código com as trocas publicadas).
    const doCodigo = versaoDasInstrucoes();
    const atual = this.instrucoes ? { versao: (await this.instrucoes.noAr()).versao, consultas: doCodigo.consultas } : doCodigo;
    const base = { versaoAtual: atual, total: CASOS_DA_AVALIACAO.length, chaveDaDistribuicao: this.ia.iaIncluidaDisponivel(), modelo: nomeDosModelos(modelosDaRodada()), prazoMin: PRAZO_DA_RODADA_MIN };
    const rodadas = await this.rodadas('perguntas');
    return rodadas ? { ...base, disponivel: true, rodadas } : { ...base, disponivel: false, rodadas: [] };
  }

  private async listaDaDecisao() {
    const modelos = { perguntas: modeloDasPerguntas(), maior: modeloDaDecisao() === modeloDasPerguntas() ? null : modeloDaDecisao() };
    const base = { versaoAtual: { versao: versaoDaDecisao(), consultas: 0 }, total: CASOS_DA_DECISAO.length, chaveDaDistribuicao: this.ia.iaIncluidaDisponivel(), modelo: nomeDosModelos(modelos), prazoMin: PRAZO_DA_RODADA_MIN };
    const rodadas = await this.rodadas('decisao');
    return rodadas ? { ...base, disponivel: true, rodadas } : { ...base, disponivel: false, rodadas: [] };
  }

  /** As últimas do conjunto, ou null quando este servidor ainda não tem a tabela (ou a coluna do conjunto, que só falta à decisão). */
  private async rodadas(conjunto: ConjuntoDaAvaliacao): Promise<any[] | null> {
    const ler = async (filtro: SQL): Promise<any[]> =>
      linhas(
        await this.db.execute(sql`
          select id::text as id, ${situacaoLida} as situacao, iniciada_em as "iniciadaEm", terminada_em as "terminadaEm", pedida_por as "pedidaPor",
                 versao, consultas, modelo, total, feitas, acertos, motivo, custo_usd::float8 as "custoUsd",
                 (select coalesce(jsonb_agg(jsonb_build_object('pergunta', c ->> 'pergunta', 'falha', c -> 'falhas' ->> 0)), '[]'::jsonb)
                    from (select c from jsonb_array_elements(casos) c where (c ->> 'ok')::boolean is false limit 2) x) as "oQueFalhou",
                 (select count(*)::int from jsonb_array_elements(casos) c where (c ->> 'ok')::boolean is false) as falhas
            from mister_avaliacao ${filtro}
           order by iniciada_em desc
           limit 10`),
      ).map(rodadaDaLista);
    try {
      return await ler(sql`where conjunto = ${conjunto}`);
    } catch (e: any) {
      if (semTabela(e)) return null;
      if (!semColuna(e)) throw e;
      return conjunto === 'perguntas' ? ler(sql``) : null;
    }
  }

  /** Uma rodada com as perguntas, para a gaveta "Ver as 40". */
  async detalhe(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id ?? ''))) throw new NotFoundException('Avaliação não encontrada.');
    let l: any;
    try {
      [l] = linhas(
        await this.db.execute(sql`
          select id::text as id, ${situacaoLida} as situacao, iniciada_em as "iniciadaEm", terminada_em as "terminadaEm", pedida_por as "pedidaPor",
                 versao, consultas, modelo, total, feitas, acertos, motivo, custo_usd::float8 as "custoUsd", casos
            from mister_avaliacao where id = ${id}::uuid`),
      );
    } catch (e: any) {
      if (semTabela(e)) throw new NotFoundException('Avaliação não encontrada.');
      throw e;
    }
    if (!l) throw new NotFoundException('Avaliação não encontrada.');
    const casos = (Array.isArray(l.casos) ? l.casos : []) as (ResultadoDoCaso | ResultadoDaDecisao)[];
    // Na ordem das perguntas (em paralelo, elas terminam fora de ordem).
    const ordem = new Map([...CASOS_DA_AVALIACAO, ...CASOS_DA_DECISAO].map((c, i) => [c.id, i]));
    casos.sort((a, b) => (ordem.get(a.id) ?? 999) - (ordem.get(b.id) ?? 999));
    return { ...rodadaDaLista(l), casos };
  }
}

/** A situação como a tela recebe: a "rodando" vencida já sai "interrompida" (a regra é esta, V80). */
const situacaoLida = sql.raw(`case when situacao = 'rodando' and atualizado_em < now() - make_interval(mins => ${PRAZO_DA_RODADA_MIN}) then 'interrompida' else situacao end`);

function rodadaDaLista(l: any) {
  return {
    id: String(l.id),
    situacao: String(l.situacao),
    iniciadaEm: l.iniciadaEm,
    terminadaEm: l.terminadaEm ?? null,
    pedidaPor: l.pedidaPor ?? null,
    versao: String(l.versao ?? ''),
    consultas: Number(l.consultas) || 0,
    modelo: String(l.modelo ?? ''),
    total: Number(l.total) || 0,
    feitas: Number(l.feitas) || 0,
    acertos: Number(l.acertos) || 0,
    motivo: l.motivo ?? null,
    custoUsd: l.custoUsd === null || l.custoUsd === undefined ? null : Number(l.custoUsd),
    ...(l.oQueFalhou !== undefined ? { oQueFalhou: Array.isArray(l.oQueFalhou) ? l.oQueFalhou : [], falhas: Number(l.falhas) || 0 } : {}),
  };
}
