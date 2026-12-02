// A INTENÇÃO PENDENTE QUE SOBREVIVE AO RECARREGAR (auditoria do Estoque, rodada 5 — EST-R4-04 na ordem de produção; EST-R2-10,
// EST-R2-11 e EST-R3-10 nas gavetas de perda por lote, geração de etiquetas e lista de contagem). V149.
//
// As gavetas mandam uma CHAVE da intenção de criar: o reenvio com a mesma chave devolve o que a 1ª fez (ou 409 com o gravado),
// em vez de criar o segundo. Mas a chave vivia na memória da gaveta: a resposta se perdia, a pessoa RECARREGAVA a página,
// redigitava a mesma coisa e a gaveta nova mandava OUTRA chave — e nasciam duas. Agora a intenção sem resposta (a chave + o
// conteúdo) fica na SESSÃO desta aba (`sessionStorage`; não é dado de negócio, é só a chave de um envio que ainda não terminou —
// o padrão de `leitura-da-etiqueta.ts`), presa a QUEM envia e à LOJA, com validade. Reabrir a gaveta e mandar o mesmo conteúdo
// reusa a chave; só a resposta libera.
//
// Uso (em cada gaveta; `tipo` = um nome fixo por gaveta, ex.: 'ordem-producao'):
//   const dono = donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual());
//   const chave = chaveDaIntencao(sessaoDoNavegador(), 'ordem-producao', dono, corpo, uuid);   // ANTES do envio (já guarda)
//   try { await api.criar({ ...corpo, chave }); liberarIntencao(sessaoDoNavegador(), 'ordem-producao', chave); }
//   catch (e) { if (respostaDecidiu(e)) liberarIntencao(sessaoDoNavegador(), 'ordem-producao', chave); ... }
//
// `qualquerConteudo: true` — só para o servidor que COMPARA o conteúdo da chave (o da ordem de produção: outro conteúdo = 409
// ORDEM_JA_CRIADA): enquanto houver intenção pendente, o envio seguinte usa a chave dela mesmo com o conteúdo mudado, e o servidor
// decide (mesma coisa → devolve; outra → 409 com o gravado; a 1ª nunca chegou → cria). Sem a opção (o padrão), só o MESMO
// conteúdo reusa a chave; outro conteúdo é outra intenção (chave nova), e as duas ficam guardadas até a resposta de cada uma.

export type Armazem = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

/** Por quanto tempo a intenção sem resposta vale (depois disso, o envio seguinte é outra intenção). */
export const VALIDADE_DA_INTENCAO_MS = 30 * 60_000;
/** Quantas intenções pendentes uma gaveta guarda (as mais antigas saem primeiro). */
export const MAXIMO_DE_INTENCOES = 10;
const PREFIXO = 'regem:intencao:';

type Guardada = { chave: string; assinatura: string; dono: string; em: number };

/** De quem é a intenção: a pessoa da sessão e a loja escolhida. */
export function donoDaIntencao(colaboradorId: string | null | undefined, unidadeId: string | null | undefined): string {
  return `${colaboradorId ?? ''}|${unidadeId ?? ''}`;
}

/** O texto estável de um corpo: chaves em ordem, `undefined` fora — o mesmo conteúdo dá sempre o mesmo texto. */
export function assinaturaDoCorpo(corpo: unknown): string {
  const normal = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : normal(x)));
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => ((acc[k] = normal(o[k])), acc), {});
    }
    return v;
  };
  return JSON.stringify(normal(corpo) ?? null);
}

function ler(armazem: Armazem | null, tipo: string): Guardada[] {
  if (!armazem) return [];
  try {
    const l = JSON.parse(armazem.getItem(PREFIXO + tipo) || '[]');
    return Array.isArray(l)
      ? l.filter((g) => g && typeof g.chave === 'string' && typeof g.assinatura === 'string' && typeof g.dono === 'string' && Number.isFinite(Number(g.em)))
      : [];
  } catch {
    return [];
  }
}

function gravar(armazem: Armazem | null, tipo: string, lista: Guardada[]): void {
  if (!armazem) return;
  try {
    if (lista.length) armazem.setItem(PREFIXO + tipo, JSON.stringify(lista.slice(-MAXIMO_DE_INTENCOES)));
    else armazem.removeItem(PREFIXO + tipo);
  } catch {
    /* sessão cheia ou bloqueada: o envio segue sem a proteção do recarregar */
  }
}

const vale = (g: Guardada, agora: number) => agora - Number(g.em) < VALIDADE_DA_INTENCAO_MS && agora >= Number(g.em) - VALIDADE_DA_INTENCAO_MS;

/** As intenções desta gaveta ainda pendentes para este dono (a mais nova por último). */
export function intencoesPendentes(armazem: Armazem | null, tipo: string, dono: string, agora: number = Date.now()): { chave: string; assinatura: string }[] {
  return ler(armazem, tipo)
    .filter((g) => g.dono === dono && vale(g, agora))
    .map(({ chave, assinatura }) => ({ chave, assinatura }));
}

/**
 * A chave deste envio — chamada ANTES do envio, já deixa a intenção guardada: a da intenção pendente com o MESMO conteúdo (a
 * resposta da anterior não chegou), ou, com `qualquerConteudo`, a da pendente mais nova; senão uma nova. Outra pessoa, outra loja
 * ou depois da validade: chave nova (a guardada de outro dono não é apagada aqui, só a vencida).
 */
export function chaveDaIntencao(
  armazem: Armazem | null,
  tipo: string,
  dono: string,
  corpo: unknown,
  novaChave: () => string,
  opcoes: { qualquerConteudo?: boolean; agora?: number } = {},
): string {
  const agora = opcoes.agora ?? Date.now();
  const assinatura = assinaturaDoCorpo(corpo);
  const vivas = ler(armazem, tipo).filter((g) => vale(g, agora));
  const minhas = vivas.filter((g) => g.dono === dono);
  const igual = minhas.find((g) => g.assinatura === assinatura);
  if (igual) return igual.chave;
  if (opcoes.qualquerConteudo && minhas.length) return minhas[minhas.length - 1].chave;
  const nova: Guardada = { chave: novaChave(), assinatura, dono, em: agora };
  gravar(armazem, tipo, [...vivas, nova]);
  return nova.chave;
}

/** A resposta DESTA chave chegou: a intenção acaba (a resposta de outra chave não libera esta). */
export function liberarIntencao(armazem: Armazem | null, tipo: string, chave: string): void {
  const lista = ler(armazem, tipo);
  const resto = lista.filter((g) => g.chave !== chave);
  if (resto.length !== lista.length) gravar(armazem, tipo, resto);
}

/**
 * As recusas 4xx que NÃO decidem a intenção (EST-R6-02, auditoria do Estoque, rodada 6): vêm ANTES de o serviço consultar a chave
 * — o limite de chamadas (429), o tempo de espera do pedido (408), o "cedo demais" (425), a sessão vencida (401: o guarda recusa
 * antes; quem entra de novo é a mesma pessoa e reenvia a mesma intenção) e as recusas do PC pareado (a loja ainda carregando, 409
 * `LOJA_CARREGANDO`; o terminal ainda não reconhecido, 403 `TERMINAL_NAO_RECONHECIDO` — `terminal-segredo.interceptor.ts`). Elas
 * não dizem nada sobre o envio anterior desta chave: se a 1ª gravação entrou e a resposta se perdeu, o 429 do reenvio apagava a
 * chave e o envio seguinte, com outra, gravava a perda (a ordem, as etiquetas, a lista) de novo.
 */
const NAO_DECIDIU_STATUS = new Set([401, 408, 425, 429]);
const NAO_DECIDIU_CODIGO = new Set(['MUITAS_CHAMADAS', 'LOJA_CARREGANDO', 'TERMINAL_NAO_RECONHECIDO']);

/**
 * O erro é uma RESPOSTA que decidiu (4xx do serviço: recusou antes de gravar, ou a chave já foi usada com outro conteúdo — 409)?
 * Então a intenção pode acabar. Sem resposta (rede, `status` 0), com 5xx (pode ter gravado antes de falhar) ou com uma recusa que
 * não chegou ao serviço (`NAO_DECIDIU_*` — o 429 do limite de chamadas): fica guardada, e o próximo envio leva a mesma chave.
 */
export function respostaDecidiu(erro: unknown): boolean {
  const e = erro as { status?: unknown; code?: unknown } | null;
  const s = Number(e?.status);
  if (!(s >= 400 && s < 500) || NAO_DECIDIU_STATUS.has(s)) return false;
  return !NAO_DECIDIU_CODIGO.has(String(e?.code ?? ''));
}

/** A sessão do navegador (só desta aba), ou `null` fora dele / bloqueada. */
export function sessaoDoNavegador(): Armazem | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
