import { FalhaDaIa, PedidoDeIa, RespostaDaIa } from '../ia/ia-empresa.service';
import { Esforco, SO_LEEM, TETOS } from './atendente.regras';
import { FERRAMENTAS_DO_ATENDENTE, FeitoDaFerramenta, resultadoParaOModelo } from './atendente-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LAÇO DO ATENDENTE (A1 do `docs/plano-atendente-no-regem.md`): uma pergunta ao modelo, com as ferramentas, até ele fechar a
// resposta ou um teto parar — o "agente" do n8n, no desenho do laço do Mister (`mister-laco.ts`):
//  • as instruções levam a marca de cache (as ferramentas vêm antes delas e entram no mesmo trecho); o que muda a cada
//    cliente e a cada minuto fica num bloco DEPOIS da marca. A última mensagem também leva a marca: a 2ª e a 3ª chamada da
//    mesma resposta leem do cache tudo o que a 1ª já mandou;
//  • os blocos do modelo voltam INTEIROS na volta seguinte (com o raciocínio), e todos os resultados de uma volta vão numa
//    mensagem só;
//  • as consultas que só leem, pedidas na mesma volta, rodam juntas (até 3); havendo uma que muda algo, tudo roda uma de
//    cada vez, na ordem pedida;
//  • o prazo é TOTAL (V106): cada chamada recebe só o que sobrou.

export interface PortasDoLaco {
  pedir(p: PedidoDeIa): Promise<RespostaDaIa>;
  executar(nome: string, entrada: unknown): Promise<FeitoDaFerramenta>;
  modelo: string;
  esforco: Esforco;
  recurso: string;
  /** Quando o prazo da resposta inteira termina (ms do relógio). */
  fimDoPrazo: number;
  agora?: () => number;
  /**
   * A3: o que o cliente escreveu DEPOIS que esta resposta começou (`tirarOQueChegou`, só no WhatsApp). O laço pergunta antes de
   * cada volta seguinte e antes de fechar: o que chegou entra na MESMA conversa com o modelo, em vez de a resposta ser jogada
   * fora e refeita do zero.
   */
  chegou?: () => { textos: string[]; ids: string[] } | null;
  /**
   * As ferramentas que a IA recebe (`ferramentasDoCanal`): o chat do iFood e da 99 tem a lista dele (F2a da Q9 — sem as de
   * montar pedido e com o recado à entrega); sem nada, a lista de sempre.
   */
  ferramentas?: typeof FERRAMENTAS_DO_ATENDENTE;
}

/** O aviso que acompanha o que o cliente escreveu no meio da resposta. */
export const AVISO_DO_QUE_CHEGOU =
  '[o cliente mandou mais mensagens enquanto você preparava a resposta — ela ainda NÃO foi enviada. Responda considerando também isto:]';

export interface TrilhaDoLaco {
  modelo: string;
  chamadas: number;
  tokensEntrada: number;
  tokensCacheEscrita: number;
  tokensCacheLeitura: number;
  tokensSaida: number;
  /** O tempo de cada chamada ao modelo (ms). */
  msDaIa: number[];
  /** Cada ferramenta: o nome (só os do catálogo), o tempo e se deu certo — nunca o que trouxe. */
  ferramentas: Array<{ nome: string; ms: number; ok: boolean }>;
}

/** O que chegou no meio e entrou nesta resposta (a pergunta da memória e o `responderA` seguem com isso). */
export interface ChegouNoMeio {
  textos: string[];
  ids: string[];
}

export type FimDoLaco =
  | { texto: string; usouFerramenta: boolean; consultas: string[]; trilha: TrilhaDoLaco; motivo: null; chegaram: ChegouNoMeio }
  | { texto: ''; usouFerramenta: boolean; consultas: string[]; trilha: TrilhaDoLaco; motivo: MotivoSemTexto; chegaram: ChegouNoMeio };

/**
 * Por que não veio texto: `cortada` (o limite de tamanho) e `recusou` contam como resposta VAZIA na conferência (tenta de
 * novo uma vez, como o n8n fazia com a vazia); `nao_fechou` (as voltas acabaram), `sem_prazo` e `falha_da_ia` vão ao caminho
 * de falha, como o erro do agente no n8n.
 */
export type MotivoSemTexto = 'cortada' | 'recusou' | 'nao_fechou' | 'falha_da_ia' | 'sem_prazo';

/** Roda as tarefas com no máximo `juntas` ao mesmo tempo e devolve os resultados NA ORDEM das tarefas. */
async function naOrdem<T>(tarefas: Array<() => Promise<T>>, juntas: number): Promise<T[]> {
  const fora: T[] = new Array(tarefas.length);
  let proxima = 0;
  const trabalhador = async () => {
    while (proxima < tarefas.length) {
      const i = proxima++;
      fora[i] = await tarefas[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(juntas, tarefas.length)) }, trabalhador));
  return fora;
}

/** A última mensagem com a marca de cache (só ela — o máximo da API são 4 marcas e as instruções já usam uma). */
export function comMarcaNaUltima(messages: Array<{ role: 'user' | 'assistant'; content: any }>): Array<{ role: 'user' | 'assistant'; content: any }> {
  return messages.map((m, i) => {
    const blocos = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
    const sem = blocos.map((b: any) => {
      if (!b || typeof b !== 'object' || !('cache_control' in b)) return b;
      const { cache_control: _fora, ...resto } = b;
      return resto;
    });
    if (i !== messages.length - 1 || !sem.length) return { role: m.role, content: sem.length ? sem : m.content };
    const ultimo = sem.length - 1;
    // Bloco de raciocínio não leva marca: a marca vai no último bloco que aceita (texto ou resultado de ferramenta).
    let alvo = ultimo;
    while (alvo >= 0 && (sem[alvo]?.type === 'thinking' || sem[alvo]?.type === 'redacted_thinking')) alvo--;
    if (alvo < 0) return { role: m.role, content: sem };
    return { role: m.role, content: sem.map((b: any, j: number) => (j === alvo ? { ...b, cache_control: { type: 'ephemeral' } } : b)) };
  });
}

/**
 * Uma resposta do atendente: o texto do modelo (ainda sem o "Prepara a resposta") e o que foi consultado — ou o motivo de
 * não haver resposta. Não lança por falha da IA (vira `falha_da_ia`); erro de programação sobe.
 */
export async function responderNoLaco(
  portas: PortasDoLaco,
  instrucoes: string,
  daConversa: string,
  memoria: Array<{ role: 'user' | 'assistant'; content: string }>,
  pergunta: string,
): Promise<FimDoLaco> {
  const agora = portas.agora ?? (() => Date.now());
  const trilha: TrilhaDoLaco = { modelo: portas.modelo, chamadas: 0, tokensEntrada: 0, tokensCacheEscrita: 0, tokensCacheLeitura: 0, tokensSaida: 0, msDaIa: [], ferramentas: [] };
  const consultas: string[] = [];
  const ferramentas = portas.ferramentas ?? FERRAMENTAS_DO_ATENDENTE;
  const system = [
    { type: 'text', text: instrucoes, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: daConversa },
  ];
  const messages: Array<{ role: 'user' | 'assistant'; content: any }> = [...memoria.map((m) => ({ ...m })), { role: 'user', content: pergunta }];
  const chegaram: ChegouNoMeio = { textos: [], ids: [] };
  const fim = (motivo: MotivoSemTexto): FimDoLaco => ({ texto: '', usouFerramenta: consultas.length > 0, consultas, trilha, motivo, chegaram });
  /**
   * O que chegou no meio — só quando ainda há uma volta e prazo para responder a isso. Sem eles, fica na fila da "resposta em
   * andamento" e vale o caminho de sempre (o Regem manda tudo de novo ao robô depois): nada que o cliente escreveu se perde.
   */
  const pegarOQueChegou = (volta: number): string | null => {
    if (!portas.chegou || volta >= TETOS.voltas || portas.fimDoPrazo - agora() < TETOS.prazoMinimoDaChamadaMs * 2) return null;
    const c = portas.chegou();
    if (!c || !c.textos.length) return null;
    chegaram.textos.push(...c.textos);
    chegaram.ids.push(...c.ids);
    return `${AVISO_DO_QUE_CHEGOU}\n${c.textos.join('\n')}`;
  };

  for (let volta = 1; volta <= TETOS.voltas; volta++) {
    const resta = portas.fimDoPrazo - agora();
    if (resta < TETOS.prazoMinimoDaChamadaMs) return fim(volta === 1 ? 'sem_prazo' : 'nao_fechou');
    const t0 = agora();
    let r: RespostaDaIa;
    try {
      r = await portas.pedir({
        recurso: portas.recurso,
        modelo: portas.modelo,
        maxTokens: TETOS.maxTokens,
        system,
        tools: ferramentas,
        messages: comMarcaNaUltima(messages),
        prazoMs: Math.min(TETOS.prazoDaChamadaMs, resta),
        esforco: portas.esforco,
      });
    } catch (e) {
      if (e instanceof FalhaDaIa) return fim('falha_da_ia');
      throw e;
    }
    trilha.chamadas++;
    trilha.msDaIa.push(agora() - t0);
    trilha.tokensEntrada += r.uso.entrada;
    trilha.tokensCacheEscrita += r.uso.cacheEscrita;
    trilha.tokensCacheLeitura += r.uso.cacheLeitura;
    trilha.tokensSaida += r.uso.saida;
    if (r.recusou) return fim('recusou');

    const pedidos = r.conteudo.filter((b: any) => b?.type === 'tool_use');
    if (r.parou !== 'tool_use' || !pedidos.length) {
      // A resposta cortada pelo tamanho não vai pela metade (vira "vazia" na conferência: tenta de novo uma vez).
      if (r.parou === 'max_tokens') return fim('cortada');
      // A3: o cliente escreveu enquanto esta resposta era preparada — ela ainda não saiu. Mais uma volta com o que chegou, na
      // mesma conversa (a resposta de agora fica no histórico do modelo, que responde de novo considerando tudo).
      const extra = pegarOQueChegou(volta);
      if (extra) {
        messages.push({ role: 'assistant', content: r.conteudo }, { role: 'user', content: extra });
        continue;
      }
      return { texto: r.texto, usouFerramenta: consultas.length > 0, consultas, trilha, motivo: null, chegaram };
    }

    messages.push({ role: 'assistant', content: r.conteudo });
    const rodam = pedidos.slice(0, Math.max(0, TETOS.ferramentas - trilha.ferramentas.length));
    const juntas = rodam.every((p: any) => SO_LEEM.has(String(p.name))) ? TETOS.consultasJuntas : 1;
    const feitos = await naOrdem(
      rodam.map((p: any) => async () => {
        const t = agora();
        const feito = await portas.executar(String(p.name), p.input);
        return { feito, ms: agora() - t };
      }),
      juntas,
    );
    const respostas = pedidos.map((p: any, i: number) => {
      if (i >= feitos.length) {
        return { type: 'tool_result', tool_use_id: p.id, content: JSON.stringify({ erro: 'Limite de consultas desta resposta. Responda com o que já tem.' }), is_error: true };
      }
      const { feito, ms } = feitos[i];
      const nome = ferramentas.some((f) => f.name === p.name) ? String(p.name) : 'desconhecida';
      trilha.ferramentas.push({ nome, ms, ok: feito.ok });
      consultas.push(nome);
      return { type: 'tool_result', tool_use_id: p.id, content: resultadoParaOModelo(feito.dados), ...(feito.ok ? {} : { is_error: true }) };
    });
    // A3: o que o cliente escreveu enquanto as ferramentas rodavam vai junto dos resultados (os resultados primeiro).
    const extra = pegarOQueChegou(volta);
    messages.push({ role: 'user', content: extra ? [...respostas, { type: 'text', text: extra }] : respostas });
  }
  return fim('nao_fechou');
}
