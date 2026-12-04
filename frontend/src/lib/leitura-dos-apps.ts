// A LEITURA QUE FALHA NÃO ESCONDE O CANAL (INT-R1-54, auditoria de Integrações R1 de 03/12/2026). A Gestão do catálogo e
// Delivery › Configurações › Integrações perguntam ao servidor se o iFood pelo Orzuni, a 99 e a conferência estão ligados
// e em que situação está a 99 — e liam a FALHA (503, sem rede) como "desligado": sumiam as duas colunas e a aba do
// catálogo, sumiam os cartões das integrações, e o cartão da 99 ativa oferecia "Conectar com 99Food". Aqui, três estados:
// lido-ligado, lido-desligado (inclusive o acesso recusado: 403/404 — a pessoa não usa aquilo) e NÃO LIDO (vale a última
// leitura boa, com "Tentar de novo"). Regras puras (sem React e sem import), conferidas por `npm run check:catalogo`.

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O resultado de uma leitura: o valor, ou a falha — `recusada` quando o servidor disse não (403/404), não "não respondeu". */
export type Leitura<T> = { ok: true; valor: T } | { ok: false; recusada: boolean; erro: string };

/** Lê sem lançar: a falha volta com o motivo, e o 403/404 marcado como recusa (V37: "não li" ≠ "vazio"). */
export async function lerComFalha<T>(p: Promise<T>): Promise<Leitura<T>> {
  try {
    return { ok: true, valor: await p };
  } catch (e) {
    const status = (e as { status?: unknown } | null)?.status;
    const recusada = status === 403 || status === 404;
    const erro = e instanceof Error && e.message ? e.message : 'sem resposta do servidor';
    return { ok: false, recusada, erro };
  }
}

/**
 * Um "está ligado?" lido: `ligado` (boolean) quando o servidor respondeu — a recusa (403/404) é "não" (a coluna não serve a
 * quem não pode usá-la) —, ou `null` = não lido agora.
 */
export function ligadoDaLeitura(l: Leitura<unknown>, campo: 'ligado' | 'ligada'): boolean | null {
  if (l.ok) return (l.valor as any)?.[campo] === true;
  return l.recusada ? false : null;
}

/** O valor que a tela usa: o lido; sem leitura agora, o da última leitura boa (`null` = nunca lido). */
export const ligadoDepois = (antes: boolean | null, lido: boolean | null): boolean | null => (lido === null ? antes : lido);

/** Um dado secundário (fotos, aviso): o lido; a falha passageira mantém o anterior; a recusa limpa. */
export function valorDepois<T>(antes: T | null, l: Leitura<T>): T | null {
  if (l.ok) return l.valor;
  return l.recusada ? null : antes;
}

export type OsTresApps = { ifood: boolean; n99: boolean; conferir: boolean };

function juntar(itens: string[]): string {
  return itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0] ?? '';
}

/**
 * A faixa da Gestão do catálogo quando algum "está ligado?" não foi lido agora. `naoLido` = os que falharam nesta leitura;
 * `jaLido` = os que têm uma leitura boa anterior (a tela segue com ela). `null` = nada a dizer.
 */
export function avisoDaLeituraDosApps(naoLido: OsTresApps, jaLido: OsTresApps): string | null {
  const DE: Record<keyof OsTresApps, string> = { ifood: 'do iFood pelo Orzuni', n99: 'da 99', conferir: 'da conferência com os apps' };
  const PECA: Record<keyof OsTresApps, string> = { ifood: 'a coluna do iFood', n99: 'a coluna da 99', conferir: 'a aba "Conferir com os apps"' };
  const falhos = (['ifood', 'n99', 'conferir'] as const).filter((k) => naoLido[k]);
  if (!falhos.length) return null;
  const lista = juntar(falhos.map((k) => DE[k]));
  const semAnterior = falhos.filter((k) => !jaLido[k]);
  if (!semAnterior.length) return `Não consegui atualizar agora a situação ${lista} — mostrando a última leitura.`;
  const pecas = juntar(semAnterior.map((k) => PECA[k]));
  return `Não deu para ler agora a situação ${lista}: ${pecas} só ${semAnterior.length > 1 ? 'aparecem' : 'aparece'} quando a leitura der certo.`;
}

/**
 * O que o cartão da 99 mostra (Delivery › Configurações › Integrações): a situação lida (`status` de `food99Status`) e a
 * falha da leitura. Sem a situação lida, NUNCA o "Conectar com 99Food" — a loja pode estar conectada:
 *  • `lendo` (ainda sem resposta), `nao_lido` (falhou: "Tentar de novo"), `recusado` (403/404);
 *  • com a situação: `conectado`, `confirmar` (a loja recém-vinculada a confirmar) ou `conectar`.
 * `desatualizado`: há situação, mas a última releitura falhou (a tela mostra a última leitura com o aviso).
 * A RECUSA (403/404) vence a situação guardada (INT-R1-54 da rodada 2): depois de um 200, a releitura recusada deixava o
 * "Conectado" (ou o "Conectar") de antes como atual — a situação de quem não pode mais ler não vale; as ações somem.
 */
export function cartaoDa99(status: any, falha: { recusada: boolean } | null): {
  mostra: 'lendo' | 'nao_lido' | 'recusado' | 'conectado' | 'confirmar' | 'conectar';
  desatualizado: boolean;
} {
  if (falha?.recusada) return { mostra: 'recusado', desatualizado: false };
  if (!status) return { mostra: !falha ? 'lendo' : 'nao_lido', desatualizado: false };
  const mostra = status.conectado ? 'conectado' : status.pendingBind ? 'confirmar' : 'conectar';
  return { mostra, desatualizado: !!falha && !falha.recusada };
}
