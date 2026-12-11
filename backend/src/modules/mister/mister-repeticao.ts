import { createHash } from 'crypto';
import { ehFerramenta, podeRodarJunto } from './mister-agente.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A GUARDA DA REPETIÇÃO DENTRO DE UMA PERGUNTA (H1 do estudo Hermes × Mister, 11/12/2026). Vem do `tool_loop_guardrails`
// do Hermes Agent 1.0.1 (MIT; `cfg_configuration.mdx`, "Steers and hard stops are designed to catch replays — the same
// call, unchanged, with nothing happening in between"), nos tetos do Mister (10 ferramentas e 6 voltas por pergunta, onde o
// Hermes conta até 5 repetições):
//  • a consulta (o que só lê) com os MESMOS campos, já pedida nesta pergunta, não roda de novo — o resultado já está na
//    conversa do modelo; a repetida na mesma vez é servida pela primeira;
//  • a chamada com os mesmos campos que já falhou DUAS vezes não roda a terceira (a segunda roda: a falha pode ter passado);
//  • a ação que dá certo (propor, corrigir, criar) é progresso: o que mudou pode mudar a consulta, e as contagens zeram.
// A chamada barrada volta ao modelo com o motivo e entra na trilha com `repetida`, contando no teto da pergunta.

/** Quantas falhas iguais (mesma ferramenta, mesmos campos) uma pergunta aceita antes de barrar a próxima. */
export const FALHAS_IGUAIS_MAX = 2;

const emOrdem = (v: unknown): string =>
  JSON.stringify(v ?? null, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x,
  ) ?? 'null';

/** A identidade de uma chamada: o nome e os campos (com as chaves em ordem), em 12 letras — vai à trilha, nunca os campos. */
export function chaveDaChamada(nome: unknown, entrada: unknown): string {
  return createHash('sha256').update(`${String(nome)}\n${emOrdem(entrada)}`).digest('hex').slice(0, 12);
}

/** Só lê (ou só anota o que falta): repetir não muda nada, e o que deu certo não é progresso. */
const soLe = (nome: unknown): boolean => ehFerramenta(nome) && podeRodarJunto(nome);

export type Barrada = 'consulta' | 'falha';

/** O que volta ao modelo no lugar da chamada barrada (`ok` = se vai como resultado normal ou como erro). */
export function respostaDaBarrada(b: Barrada): { ok: boolean; dados: Record<string, unknown> } {
  return b === 'consulta'
    ? { ok: true, dados: { repetida: true, aviso: 'Esta mesma consulta, com os mesmos campos, já foi pedida nesta pergunta: a resposta é a que veio da primeira vez, acima. Use-a, mude os campos ou responda.' } }
    : { ok: false, dados: { repetida: true, erro: `Esta mesma chamada, com os mesmos campos, já falhou ${FALHAS_IGUAIS_MAX} vezes nesta pergunta e não foi feita de novo. Mude os campos, use outra ferramenta ou responda com o que já tem.` } };
}

export class GuardaDaRepeticao {
  private readonly consultas = new Set<string>();
  private readonly falhas = new Map<string, number>();

  /** Decide, na ordem do pedido, se a chamada roda. A consulta liberada já fica anotada (a igual na mesma vez é barrada). */
  decidir(nome: unknown, entrada: unknown): { chave: string; barrada: Barrada | null } {
    const chave = chaveDaChamada(nome, entrada);
    if ((this.falhas.get(chave) ?? 0) >= FALHAS_IGUAIS_MAX) return { chave, barrada: 'falha' };
    if (soLe(nome)) {
      if (this.consultas.has(chave)) return { chave, barrada: 'consulta' };
      this.consultas.add(chave);
    }
    return { chave, barrada: null };
  }

  /** O que a chamada que rodou deu. */
  registrar(chave: string, nome: unknown, ok: boolean): void {
    if (!ok) {
      this.falhas.set(chave, (this.falhas.get(chave) ?? 0) + 1);
      // A consulta que falhou pode ser tentada de novo (até o limite das falhas).
      this.consultas.delete(chave);
      return;
    }
    if (!soLe(nome)) {
      // Progresso: o que a ação mudou pode mudar as consultas, e a chamada que falhava pode passar agora.
      this.consultas.clear();
      this.falhas.clear();
    }
  }
}
