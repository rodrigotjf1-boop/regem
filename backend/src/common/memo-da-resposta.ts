import { AsyncLocalStorage } from 'node:async_hooks';

// O QUE SE MONTA UMA VEZ POR RESPOSTA (A4 do `docs/plano-atendente-no-regem.md`). Numa resposta do atendente, as instruções,
// o contexto do cliente e cada ferramenta (consultar_loja, buscar_no_cardapio, taxa, ver_pedido…) chamavam
// `CardapioService.menu(token)` — o cardápio inteiro remontado no banco a cada uma (~4 idas ao banco cada). Dentro de
// `comMemoDaResposta` (só o atendente abre), a primeira montagem fica guardada e as outras da MESMA resposta a reaproveitam.
// Fora dele (o cardápio público, as telas, as rotas do n8n), nada muda: `lembrado` só monta.
//
// Por resposta e por processo: some quando a resposta termina (nada de estado entre clientes nem entre lojas). Cada leitura
// recebe a SUA cópia (`structuredClone`): quem mexer no objeto não muda o que a próxima ferramenta vê. A montagem que falha
// não fica guardada (a próxima tenta de novo).

const memo = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

/** Roda `trabalho` com a memória de UMA resposta (o atendente abre uma por mensagem). */
export function comMemoDaResposta<T>(trabalho: () => Promise<T>): Promise<T> {
  return memo.run(new Map(), trabalho);
}

/** Há uma resposta com memória em andamento neste caminho? */
export function memoAtivo(): boolean {
  return !!memo.getStore();
}

function copia<T>(v: T): T {
  try {
    return structuredClone(v);
  } catch {
    return v; // o que não se clona (função) volta como está — o cardápio é JSON
  }
}

/** O valor guardado nesta resposta para `chave` (uma cópia), ou monta, guarda e devolve. Sem resposta aberta: só monta. */
export async function lembrado<T>(chave: string, montar: () => Promise<T>): Promise<T> {
  const m = memo.getStore();
  if (!m) return montar();
  let p = m.get(chave) as Promise<T> | undefined;
  if (!p) {
    p = montar();
    m.set(chave, p);
    p.catch(() => m.delete(chave));
  }
  return copia(await p);
}
