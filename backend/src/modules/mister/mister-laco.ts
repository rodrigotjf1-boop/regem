import { FalhaDaIa, PedidoDeIa, RespostaDaIa } from '../ia/ia-empresa.service';
import { PRECOS_POR_MILHAO } from '../ia/ia.regras';
import { FERRAMENTA_DE_LEMBRAR, FERRAMENTAS_DA_ANALISE, INSTRUCOES_DO_MISTER, MODELO_DAS_ANALISES, MODELO_DAS_PERGUNTAS, MotivoSemResposta, RECURSO_DAS_PERGUNTAS, TETOS, TrocaDaMemoria, ehFerramenta, entradaParaATrilha, ferramentasDaAvaliacao, ferramentasDaConversa, instrucoesDaAvaliacao, instrucoesDaConversa, perguntaDaMemoria, podeRodarJunto } from './mister-agente.regras';

/** O modelo das perguntas: o da distribuição (`MISTER_MODELO_PERGUNTAS`), se estiver na tabela de preços; senão o padrão. */
export function modeloDasPerguntas(): string {
  const pedido = String(process.env.MISTER_MODELO_PERGUNTAS ?? '').trim();
  return pedido && PRECOS_POR_MILHAO[pedido] ? pedido : MODELO_DAS_PERGUNTAS;
}

/** AG2, passo 3: o modelo da segunda leitura da decisão — o mais barato que passar na avaliação. A distribuição troca por `MISTER_MODELO_DECISAO`. */
export function modeloDaDecisao(): string {
  const pedido = String(process.env.MISTER_MODELO_DECISAO ?? '').trim();
  return pedido && PRECOS_POR_MILHAO[pedido] ? pedido : modeloDasPerguntas();
}

/** Versão 7, V7e: o modelo maior das análises, só se ele tem preço na tabela (sem preço não há como medir o custo). */
export const modeloDasAnalises = (): string | null => (PRECOS_POR_MILHAO[MODELO_DAS_ANALISES] ? MODELO_DAS_ANALISES : null);

/**
 * H1 (estudo Hermes × Mister, 11/12/2026): a marca de 1 hora nas instruções. Nasce DESLIGADA (custo mínimo de início): a
 * gravação de 1 hora custa 2× a entrada, contra 1,25× da de 5 min, e só compensa com as perguntas espaçadas de mais de 5 min
 * e menos de 1 hora. A distribuição liga com `MISTER_CACHE_1H=1` e mede no "IA e uso" (a coluna de 1 hora, mig 574).
 */
export const cacheDeUmaHora = (): boolean => process.env.MISTER_CACHE_1H === '1';
import { comAContaDasFases } from './mister-analises';
import { comOQueDeixaDeChegar } from './mister-regra';
import { GuardaDaRepeticao, respostaDaBarrada } from './mister-repeticao';
import { MARCA_1_HORA, MARCA_5_MIN, comMarcaNaUltima } from '../ia/marca-de-cache';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import type { Trilha } from './mister-fila.service';
import { FERRAMENTA_DE_CONFERIR } from './mister-contas';
import { FERRAMENTA_DO_PAPEL } from './mister-leitor-ferramentas';
import { FERRAMENTA_DA_COZINHA } from './mister-cozinha-ferramentas';
import { falaDaPessoa } from './mister-midia.regras';
import { horaNoFuso } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LAÇO DO AGENTE DO MISTER (mig 418): uma pergunta ao modelo, com as ferramentas, até ele fechar a resposta ou um teto
// parar. Está à parte do `MisterAgenteService` para a AVALIAÇÃO DE REGRESSÃO (F5.3) rodar o MESMO laço — as mesmas
// instruções, as mesmas ferramentas, os mesmos tetos — com a chave da distribuição e os dados inventados da loja de
// teste, sem depender dos módulos de dados (Painel, Relatórios, Delivery…).
//
//  • As portas decidem de onde vem a IA (a da empresa, com o medidor dela; ou a da distribuição) e onde as ferramentas
//    rodam (no escopo que o SERVIDOR resolveu; ou nos dados da avaliação). O laço não sabe qual é qual.
//  • Os blocos do modelo voltam inteiros na vez seguinte, sem edição. Falha da IA vira o motivo (quem chama escolhe a
//    frase); qualquer outro erro sobe.
//  • As consultas que o modelo pede na MESMA vez rodam juntas (até `TETOS.consultasJuntas`), como o Hermes faz com as
//    ferramentas de uma mesma volta: a pergunta que pede o resumo, as vendas e o estoque não espera uma depois da outra.
//    Se a vez traz uma ação (propor, mandar o link, corrigir), tudo roda uma de cada vez, na ordem pedida. A resposta ao
//    modelo, a trilha e o `colher` seguem SEMPRE a ordem do pedido, termine quem terminar primeiro.

/**
 * As perguntas de até `minutos` atrás, da mais nova à mais velha, como chegaram (com as marcas de foto e de encaminhada). A medida da cozinha
 * entra com a hora de agora: o número tem de ser de agora também, e não o que a pessoa contou de manhã.
 */
export function perguntasDeAgora(memoria: readonly TrocaDaMemoria[], agora: string, minutos = 15): string[] {
  const min = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  return memoria.filter((m) => (min(agora) - min(m.hora) + 1440) % 1440 <= minutos).map((m) => m.pergunta).reverse();
}

/** Quantas ferramentas rodam ao mesmo tempo NESTE PROCESSO, somadas todas as conversas. Quem espera não segura conexão. */
export class Vagas {
  private livres: number;
  private readonly espera: Array<() => void> = [];

  constructor(total: number) {
    this.livres = Math.max(1, Math.floor(total));
  }

  async com<T>(trabalho: () => Promise<T>): Promise<T> {
    if (this.livres > 0) this.livres--;
    else await new Promise<void>((entrar) => this.espera.push(entrar));
    try {
      return await trabalho();
    } finally {
      // A vaga passa direto a quem espera (sem voltar ao contador): ninguém fura a fila.
      const proximo = this.espera.shift();
      if (proximo) proximo();
      else this.livres++;
    }
  }
}

/**
 * Roda as tarefas com no máximo `juntas` ao mesmo tempo e devolve os resultados NA ORDEM das tarefas. Se uma falha, as
 * que já começaram terminam, nenhuma nova começa e o primeiro erro sobe (com `juntas` = 1, é o "uma de cada vez" de antes).
 */
export async function rodarNaOrdem<T>(tarefas: ReadonlyArray<() => Promise<T>>, juntas: number): Promise<T[]> {
  const fora = new Array<T>(tarefas.length);
  let proxima = 0;
  let falha: { erro: unknown } | null = null;
  const trabalhador = async () => {
    while (!falha && proxima < tarefas.length) {
      const i = proxima++;
      try {
        fora[i] = await tarefas[i]();
      } catch (erro) {
        falha ??= { erro };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, Math.floor(juntas)), tarefas.length) }, trabalhador));
  if (falha) throw (falha as { erro: unknown }).erro;
  return fora;
}

/**
 * ERR-1791: a saída de um texto LONGO (o relatório, `SAIDA_DO_RELATORIO`) — o teto, o esforço escrito e o prazo próprios, e a
 * resposta cortada pelo limite ganha UMA nova tentativa com `esforcoNoCorte`. Sem ela (as perguntas), os tetos de sempre.
 */
export interface SaidaDoLaco {
  maxTokens: number;
  esforco: 'low' | 'medium' | 'high';
  esforcoNoCorte: 'low' | 'medium' | 'high';
  prazoMs: number;
  prazoDaChamadaMs: number;
}

export interface PortasDoLaco {
  /** O modelo desta pergunta. */
  modelo: string;
  /** ERR-1791: o texto longo (o relatório) com o teto, o esforço e o prazo dele. */
  saida?: SaidaDoLaco;
  /**
   * Versão 7, V7e ("Análises mais profundas", V7-7): o modelo das voltas DEPOIS que `analisar_vendas` ou `indicadores_financeiros` (V7f) trouxe dados. Sem ele, a
   * pergunta inteira fica em `modelo`. Cada chamada é medida pelo modelo que ela usou de fato.
   */
  modeloDaAnalise?: string | null;
  /**
   * Versão 9, O6 ("IA mais forte nas tarefas", o dono: "intercalar Haiku e Sonnet"): com um cupom, uma nota ou uma lista em
   * andamento e o ajuste ligado, a pergunta inteira começa neste modelo. Se ele falhar, segue no `modelo`.
   */
  modeloDaTarefa?: string | null;
  /** O recurso no medidor (o relatório passa o dele). */
  recurso?: string;
  /** H1: a marca de cache das instruções com a validade de 1 hora (`MISTER_CACHE_1H=1`, nasce desligada); sem ela, 5 min. */
  cacheLongo?: boolean;
  /** O bloco "Esta conversa", já montado (`blocoDaConversa`). */
  conversa: string;
  /** M2b (mig 435): o texto das instruções no ar (o do código com as trocas publicadas) ou o da candidata; sem ele, o do código. */
  instrucoes?: string;
  /** A avaliação mede também a consulta que ainda não foi ligada nas conversas (fase N3 das Notícias do ramo). */
  todasAsFerramentas?: boolean;
  /** Quem pergunta é o presidente? Sem dizer, não: o que é só dele não vai no pedido. */
  presidente?: boolean;
  pedir(p: PedidoDeIa): Promise<RespostaDaIa>;
  executar(nome: unknown, entrada: unknown): Promise<ResultadoDaFerramenta>;
  /** Recebe cada resultado na ORDEM em que o modelo pediu (as consultas juntas terminam em qualquer ordem). */
  colher?(r: ResultadoDaFerramenta): void;
  /**
   * Os agentes (fase 3): o Mister ainda pode agir? Perguntado no começo de cada volta e antes de cada ferramenta. Parado, a
   * pergunta para ali, sem resposta (`agente_parado`); a ferramenta que já começou termina. Sem ela (a avaliação), segue sempre.
   */
  podeAgir?(): Promise<boolean>;
  /** Os agentes: cada chamada de ferramenta com o resultado que ela trouxe (a repetida que não rodou leva o da primeira vez). */
  contarChamada?(nome: string, entrada: unknown, resultado: string): Promise<void>;
}

/**
 * `contexto` = o bloco da conversa que o código escreveu e o modelo recebeu (o documento em andamento com o total, o que o
 * Mister sabe, o jeito da empresa): o R$ dele tem origem na conferência da resposta, como o das consultas (ERR-742).
 */
export type FimDaPergunta =
  | { texto: string; motivo: null; trilha: Trilha; resultados: unknown[]; contexto?: string }
  /** `cortada` (ERR-1791, só com `saida`): a última chamada parou pelo limite de tamanho, mesmo depois da nova tentativa. */
  | { texto: null; motivo: MotivoSemResposta; trilha: Trilha; cortada?: true };

/**
 * Uma pergunta ao modelo, com as ferramentas. Devolve o texto do modelo (ainda sem o filtro de saída) e o que as
 * ferramentas trouxeram — ou o motivo de não haver resposta. Não lança por falha da IA.
 */
export async function responderComFerramentas(portas: PortasDoLaco, memoria: TrocaDaMemoria[], pergunta: string): Promise<FimDaPergunta> {
  let modelo = portas.modeloDaTarefa ?? portas.modelo;
  const trilha: Required<Omit<Trilha, 'conferencia' | 'cortes'>> & Pick<Trilha, 'cortes'> = { modelo, chamadas: 0, tokensEntrada: 0, tokensSaida: 0, ferramentas: [] };
  const resultados: unknown[] = [];
  const inicio = Date.now();
  // ERR-1791: o texto longo tem o prazo e o esforço dele; a pergunta segue com os tetos de sempre (e sem esforço escrito).
  const prazoMs = portas.saida?.prazoMs ?? TETOS.prazoMs;
  const prazoDaChamadaMs = portas.saida?.prazoDaChamadaMs ?? TETOS.prazoDaChamadaMs;
  let esforco = portas.saida?.esforco;
  let cortadaPorUltimo = false;
  const naoFechou = (): FimDaPergunta => ({ texto: null, motivo: 'nao_fechou', trilha, ...(cortadaPorUltimo ? { cortada: true as const } : {}) });
  // As instruções fixas levam a marca de cache (as ferramentas, que vêm antes delas, entram no mesmo trecho); o
  // bloco da conversa muda de pessoa para pessoa e fica depois da marca.
  // H1 (estudo Hermes × Mister, 11/12/2026): com `cacheLongo`, a marca das instruções vale 1 hora (gravar custa 2× a
  // entrada, contra 1,25× da de 5 min; a doc do Hermes: só compensa com as perguntas a mais de 5 min umas das outras —
  // por isso só aqui, nunca nas mensagens). E a ÚLTIMA mensagem leva a marca de 5 min: a volta seguinte do laço lê do
  // cache a conversa que a anterior mandou, em vez de pagar a entrada inteira de novo. A de 1 hora vem antes (a doc:
  // "cache entries with longer TTL must appear before shorter TTLs") — as instruções estão antes das mensagens.
  const instrucoes = portas.instrucoes ?? INSTRUCOES_DO_MISTER;
  const presidente = portas.presidente === true;
  const ferramentas = portas.todasAsFerramentas ? ferramentasDaAvaliacao(presidente) : ferramentasDaConversa(presidente);
  const system = [
    { type: 'text', text: (portas.todasAsFerramentas ? instrucoesDaAvaliacao : instrucoesDaConversa)(instrucoes, presidente), cache_control: portas.cacheLongo ? MARCA_1_HORA : MARCA_5_MIN },
    { type: 'text', text: portas.conversa },
  ];
  const guarda = new GuardaDaRepeticao();
  const parouOAgente = async (): Promise<boolean> => !!portas.podeAgir && !(await portas.podeAgir());
  /** O último resultado de cada chamada: a repetida que a guarda segura conta com o MESMO resultado (nada novo veio). */
  const ultimoResultado = new Map<string, string>();
  const messages: Array<{ role: 'user' | 'assistant'; content: any }> = [];
  // Cada pergunta antiga vai com a hora e as consultas feitas naquela hora (o modelo não vê os resultados antigos).
  for (const m of memoria) messages.push({ role: 'user', content: perguntaDaMemoria(m) }, { role: 'assistant', content: m.resposta });
  messages.push({ role: 'user', content: pergunta });

  try {
    for (let volta = 1; volta <= TETOS.voltas; volta++) {
      if (await parouOAgente()) return { texto: null, motivo: 'agente_parado', trilha };
      // Rodada 7, MIS-H-05 (ERR-660): o que SOBROU do prazo da pergunta vai à chamada (V106); pouco demais, ou a pergunta já
      // somou o teto de tokens de entrada, não chama mais.
      const resta = prazoMs - (Date.now() - inicio);
      if (resta < TETOS.prazoMinimoDaChamadaMs || trilha.tokensEntrada >= TETOS.tokensDeEntradaPorPergunta) return naoFechou();
      let r: RespostaDaIa;
      try {
        r = await portas.pedir({
          // O relatório (mig 420) passa o recurso dele: cada um soma no seu no "Uso da IA".
          recurso: portas.recurso ?? RECURSO_DAS_PERGUNTAS,
          modelo,
          maxTokens: portas.saida ? portas.saida.maxTokens : modelo === portas.modelo ? TETOS.maxTokens : TETOS.maxTokensDaAnalise,
          ...(esforco ? { esforco } : {}),
          system,
          tools: ferramentas,
          messages: comMarcaNaUltima(messages),
          prazoMs: Math.min(prazoDaChamadaMs, resta),
        });
      } catch (e) {
        // V7e: o modelo maior falhou (sem acesso, limite, demora). A análise já está na conversa: o modelo de sempre responde.
        // O agente parado não troca de modelo: para.
        if (!(e instanceof FalhaDaIa) || modelo === portas.modelo || e.motivo === 'agente_parado') throw e;
        modelo = portas.modelo;
        continue;
      }
      trilha.chamadas++;
      trilha.modelo = modelo; // o da última chamada: é o que escreveu a resposta
      trilha.tokensEntrada += r.uso.entrada + r.uso.cacheEscrita + r.uso.cacheLeitura;
      trilha.tokensSaida += r.uso.saida;
      cortadaPorUltimo = false;
      if (r.recusou) return { texto: null, motivo: 'recusou', trilha };

      const pedidos = r.conteudo.filter((b: any) => b?.type === 'tool_use');
      if (r.parou !== 'tool_use' || !pedidos.length) {
        if (r.parou === 'max_tokens' && portas.saida) {
          // ERR-1791: o texto longo cortado nunca some calado. A resposta cortada não entra na conversa; a MESMA conversa vai
          // de novo, uma vez, com menos esforço (menos raciocínio, mais espaço para o texto). Cortado de novo (ou sem volta,
          // ou sem prazo para a nova tentativa), a falha volta marcada `cortada` para quem chamou registrar.
          cortadaPorUltimo = true;
          trilha.cortes = (trilha.cortes ?? 0) + 1;
          if (trilha.cortes === 1 && volta < TETOS.voltas) {
            esforco = portas.saida.esforcoNoCorte;
            continue;
          }
          return naoFechou();
        }
        // Resposta cortada pelo limite de tamanho não vai pela metade.
        if (r.parou === 'max_tokens' || !r.texto) return { texto: null, motivo: 'nao_fechou', trilha };
        return { texto: comAContaDasFases(comOQueDeixaDeChegar(r.texto, resultados), resultados), motivo: null, trilha, resultados, contexto: portas.conversa };
      }

      // O que o modelo disse volta INTEIRO (com os blocos de raciocínio), e cada pedido de ferramenta recebe a resposta.
      messages.push({ role: 'assistant', content: r.conteudo });
      // O teto da pergunta decide-se na ordem do pedido, antes de rodar: o que passa dele nem roda.
      const rodam = pedidos.slice(0, Math.max(0, TETOS.ferramentas - trilha.ferramentas.length));
      // H1: a repetição sem nada no meio não roda de novo (`mister-repeticao.ts`) — decidido na ordem do pedido, com os
      // campos do MODELO (antes da origem que o laço acrescenta abaixo).
      const decisoes = rodam.map((p: any) => guarda.decidir(p.name, p.input));
      const aRodar = rodam.map((p: any, i: number) => ({ p, i })).filter(({ i }) => !decisoes[i].barrada);
      const juntas = aRodar.every(({ p }) => podeRodarJunto(p.name)) ? TETOS.consultasJuntas : 1;
      // Versão 10, C10a e C10b: o `propor_acao` e o `grafico_livre` recebem a origem dos números (o que as consultas desta pergunta trouxeram e o que a
      // pessoa escreveu) para a imagem só levar número da loja que tem de onde vir. Sempre a do laço: o que o modelo puser
      // em `__origem` é sobrescrito. A trilha guarda a entrada do modelo, sem isto.
      // Rodada 7, MIS-E-09 (ERR-656): da pergunta com foto, só o que a pessoa escreveu vale como fala (o texto da foto, não).
      const falas = [falaDaPessoa(pergunta), ...memoria.map((m) => falaDaPessoa(m.pergunta))];
      // C3: a cobrança escrita se confere no texto como ele chegou (a mensagem encaminhada, que não é fala da pessoa, entra aqui como
      // dado): a de agora e as anteriores, da mais nova para a mais velha.
      const textos = [pergunta, ...memoria.map((m) => m.pergunta).reverse()];
      // S5: a medida da cozinha só vale com um número de agora, dito por ela ou lido da foto dela.
      const deAgora = [pergunta, ...perguntasDeAgora(memoria, horaNoFuso(new Date()))];
      const entradaDe = (p: any) => {
        if (!p.input || typeof p.input !== 'object') return p.input;
        if (p.name === FERRAMENTA_DE_CONFERIR) return { ...p.input, __origem: { textos } };
        // LD3: a correção de um papel só vale com o que a pessoa disse.
        // S5: a consulta da cozinha responde, junto do dado, o que a pessoa pediu e o Mister não faz.
        // PV2b: o limite em reais que a pessoa disse para um assunto também só vale com a fala dela.
        const comOrigem = ['propor_acao', 'grafico_livre', 'fazer_no_regem', 'regras_da_escala', FERRAMENTA_DO_PAPEL, FERRAMENTA_DA_COZINHA, FERRAMENTA_DE_LEMBRAR].includes(p.name);
        return comOrigem ? { ...p.input, __origem: { resultados: [...resultados], falas, deAgora } } : p.input;
      };
      const rodados = await rodarNaOrdem(
        aRodar.map(({ p }) => async () => {
          // Entre uma ferramenta e outra: parou no meio, a próxima não roda (a que já começou termina).
          if (await parouOAgente()) throw new FalhaDaIa('agente_parado', null);
          const t0 = Date.now();
          const feito = await portas.executar(p.name, entradaDe(p));
          return { feito, ms: Date.now() - t0 };
        }),
        juntas,
      );
      const feitos: Array<{ feito: ResultadoDaFerramenta; ms: number } | null> = rodam.map(() => null);
      aRodar.forEach(({ i }, k) => (feitos[i] = rodados[k]));
      const contas: { nome: string; entrada: unknown; resultado: string }[] = [];
      const respostas = pedidos.map((p: any, i: number) => {
        if (i >= rodam.length) {
          return { type: 'tool_result', tool_use_id: p.id, content: JSON.stringify({ erro: 'Limite de consultas desta pergunta atingido. Responda com o que já tem.' }), is_error: true };
        }
        // Rodada 7, MIS-G-09 (ERR-659): o nome que a IA inventou ("ignore as regras…") não vai à trilha — a Qualidade o mostra
        // e o Sentinela o manda à IA da distribuição. Só os nomes do catálogo.
        const nome = ehFerramenta(p.name) ? p.name : 'desconhecida';
        const { chave, barrada } = decisoes[i];
        if (barrada) {
          // Não rodou: não vai ao `colher` nem aos resultados (o da primeira vez já está lá).
          const { ok, dados } = respostaDaBarrada(barrada);
          contas.push({ nome, entrada: p.input, resultado: ultimoResultado.get(chave) ?? JSON.stringify(dados) });
          trilha.ferramentas.push({ nome, ms: 0, ok, entrada: entradaParaATrilha(p.input), chave, repetida: true });
          return { type: 'tool_result', tool_use_id: p.id, content: JSON.stringify(dados), ...(ok ? {} : { is_error: true }) };
        }
        const { feito, ms } = feitos[i]!;
        guarda.registrar(chave, p.name, feito.ok);
        trilha.ferramentas.push({ nome, ms, ok: feito.ok, entrada: entradaParaATrilha(p.input), chave });
        portas.colher?.(feito);
        if (feito.ok) resultados.push(feito.dados);
        const conteudo = JSON.stringify(feito.dados);
        ultimoResultado.set(chave, conteudo);
        contas.push({ nome, entrada: p.input, resultado: conteudo });
        return { type: 'tool_result', tool_use_id: p.id, content: conteudo, ...(feito.ok ? {} : { is_error: true }) };
      });
      messages.push({ role: 'user', content: respostas });
      if (portas.contarChamada) for (const c of contas) await portas.contarChamada(c.nome, c.entrada, c.resultado);
      // V7e: só a análise que trouxe dados troca o modelo. A que veio vazia, recusada ou com erro segue no modelo de sempre.
      if (portas.modeloDaAnalise && rodam.some((p: any, i: number) => FERRAMENTAS_DA_ANALISE.includes(p.name) && feitos[i]?.feito.ok && feitos[i]?.feito.dados?.semDados !== true)) modelo = portas.modeloDaAnalise;
    }
    return naoFechou();
  } catch (e: any) {
    if (e instanceof FalhaDaIa) return { texto: null, motivo: e.motivo, trilha };
    throw e;
  }
}
