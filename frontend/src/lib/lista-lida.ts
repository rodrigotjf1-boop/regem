// A LISTA QUE GUARDA A ÚLTIMA LEITURA BOA (V37) — EST-R1-45, auditoria do Estoque, prompt único (04/12/2026). A página do Estoque
// lê produtos, categorias e fornecedores juntos (`Promise.allSettled`) e trocava QUALQUER falha por lista vazia: com o "Queijo" já
// na lista, recarregar com um 503 só na leitura dos produtos fazia a aba Produtos dizer "Nenhum produto cadastrado" — e ninguém
// dizia qual leitura tinha falhado. Agora cada leitura tem o seu estado:
//  - deu certo: a lista nova (a vazia também — só ela mostra o "nenhum cadastrado");
//  - falha passageira (5xx, sem rede, resposta fora do formato): fica a ÚLTIMA lista boa, e a página diz qual leitura falhou;
//  - RECUSA (403/404 — o perfil não vê aquela lista, ex.: a supervisão sem fornecedores): esperada e silenciosa, e invalida o que
//    estava guardado (ERR-1307), sem virar "nenhum cadastrado".
// Fora dos componentes para o `npm run check:estoque-telas` conferir sem navegador.

export type EstadoDaLista = 'carregando' | 'ok' | 'erro' | 'recusada';

/** Uma lista lida: as linhas da última leitura boa, se houve alguma (`lida`), e como foi a leitura mais recente. */
export type ListaLida<T> = { linhas: T[]; lida: boolean; estado: EstadoDaLista; motivo: string };

/** A lista antes da primeira leitura. */
export function listaNaoLida<T>(): ListaLida<T> {
  return { linhas: [], lida: false, estado: 'carregando', motivo: '' };
}

/** O estado seguinte de uma lista com o resultado de UMA leitura (um item do `Promise.allSettled`). */
export function proximaLista<T>(anterior: ListaLida<T>, r: PromiseSettledResult<unknown>): ListaLida<T> {
  if (r.status === 'fulfilled') {
    if (Array.isArray(r.value)) return { linhas: r.value as T[], lida: true, estado: 'ok', motivo: '' };
    // Um 200 fora do formato não é lista vazia (V37, ERR-1290): é falha, com a última lista boa.
    return { ...anterior, estado: 'erro', motivo: 'resposta fora do formato esperado' };
  }
  const e = r.reason as { status?: unknown; message?: unknown } | null;
  const status = Number(e?.status);
  const motivo = typeof e?.message === 'string' && e.message.trim() ? e.message.trim() : 'tente de novo em instantes';
  if (status === 403 || status === 404) return { linhas: [], lida: false, estado: 'recusada', motivo };
  return { ...anterior, estado: 'erro', motivo };
}

const juntar = (nomes: string[]) =>
  nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;

/**
 * O aviso da página: QUAIS leituras falharam agora (a recusa fica de fora — é esperada) e se a tela segue com a última leitura.
 * `null` quando nenhuma falhou.
 */
export function avisoDasLeituras(leituras: { nome: string; lista: ListaLida<unknown> }[]): string | null {
  const caidas = leituras.filter((l) => l.lista.estado === 'erro');
  if (!caidas.length) return null;
  const motivos = [...new Set(caidas.map((l) => l.lista.motivo))].join('; ');
  const guardadas = caidas.filter((l) => l.lista.lida);
  const resto =
    guardadas.length === caidas.length
      ? ' A tela mostra a última leitura.'
      : guardadas.length
        ? ` A tela mostra a última leitura de ${juntar(guardadas.map((l) => l.nome))}.`
        : '';
  return `Não consegui ler ${juntar(caidas.map((l) => l.nome))} agora (${motivos}).${resto}`;
}

/**
 * O que a lista mostra quando não tem linha: `vazio` (a leitura deu certo e veio vazia — o "nenhum cadastrado"), `erro` (nunca
 * houve leitura boa e a última falhou — "não consegui ler" com "Tentar de novo"), `recusada` (o perfil não vê a lista) ou
 * `carregando`. Com linhas, `null`: a lista aparece (a última boa, se a leitura de agora falhou).
 */
export function semLinhasDaLista(lista: ListaLida<unknown>): 'vazio' | 'erro' | 'recusada' | 'carregando' | null {
  if (lista.linhas.length) return null;
  if (lista.lida) return 'vazio';
  return lista.estado === 'ok' ? 'vazio' : lista.estado;
}

// O AJUSTE LIGA/DESLIGA LIDO DO SERVIDOR (EST-R1-46, variante — auditoria do Estoque R1b, V37): o interruptor da pausa automática
// nascia "ligado" e a falha ao LER o ajuste não mudava nada — a tela dizia "ligado" sem o servidor ter dito. Agora o valor só existe
// quando a leitura (ou a gravação) o CONFIRMA: lendo, `null`; falha passageira, `null` com o motivo ("Tentar de novo"); recusa
// (403/404 — o perfil não vê o ajuste), `null` e silenciosa.

/** Um ajuste liga/desliga: `valor` só quando o servidor o confirmou; `estado` como o da lista. */
export type AjusteLido = { valor: boolean | null; estado: EstadoDaLista; motivo: string };

/** O ajuste antes (ou durante) a leitura: nada confirmado. */
export function ajusteNaoLido(): AjusteLido {
  return { valor: null, estado: 'carregando', motivo: '' };
}

/** O valor que a gravação devolveu (o servidor confirmou). */
export function ajusteGravado(valor: boolean): AjusteLido {
  return { valor, estado: 'ok', motivo: '' };
}

/** O estado do ajuste com o resultado da leitura: o `campo` booleano da resposta, ou falha/recusa sem valor. */
export function proximoAjuste(r: PromiseSettledResult<unknown>, campo = 'ativo'): AjusteLido {
  if (r.status === 'fulfilled') {
    const v = (r.value as Record<string, unknown> | null)?.[campo];
    if (typeof v === 'boolean') return ajusteGravado(v);
    return { valor: null, estado: 'erro', motivo: 'resposta fora do formato esperado' };
  }
  const caiu = proximaLista(listaNaoLida(), r);
  return { valor: null, estado: caiu.estado, motivo: caiu.motivo };
}
