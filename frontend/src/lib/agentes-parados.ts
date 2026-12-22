'use client';

import { useSyncExternalStore } from 'react';
import { api, ApiError, getColaboradorDaSessao } from '@/lib/api';

// O MISTER E O ATENDENTE VIRTUAL PARADOS (fase 3 dos agentes do hub da DMS): uma leitura só para as duas faixas — a do alto da
// tela (`mister`, presidente e gerente) e a de Atendimento (`atendente`). O servidor diz só o EFEITO, nunca o porquê.
//
// A faixa só some com uma leitura que diz "não está parado": a que falhou, ou veio sem a resposta, guarda o que já estava — a
// tela nunca conclui que voltou por não ter conseguido perguntar. A falha é silenciosa: tenta de novo na próxima volta.

export interface Parada {
  parado: boolean;
  /** As lojas paradas, quando a pessoa vê todas e são só algumas. */
  lojas: string[] | null;
}
export interface AgentesParados {
  mister: Parada | null;
  atendente: Parada | null;
}

let estado: AgentesParados = { mister: null, atendente: null };
/** Quem está logado não lê esta rota (403), ou o servidor não a tem (404: o servidor da loja): a tela para de perguntar. */
let semRota = false;
/** De quem é a leitura: sair e entrar não recarrega a página, e a parada de uma pessoa não é a de outra. */
let dono: string | null = null;
let lendo: Promise<void> | null = null;
const ouvintes = new Set<() => void>();
const mudar = (novo: AgentesParados) => {
  estado = novo;
  ouvintes.forEach((f) => f());
};

export function useAgentesParados(): AgentesParados {
  return useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => estado,
    () => estado,
  );
}

/** Uma parada como o servidor escreve; outra coisa (a resposta incompleta) não é leitura. */
function lerParada(v: unknown): Parada | null {
  const p = v as Partial<Parada> | null | undefined;
  if (typeof p?.parado !== 'boolean') return null;
  return { parado: p.parado, lojas: Array.isArray(p.lojas) && p.lojas.length ? p.lojas.map(String) : null };
}

/** Relê as duas paradas. Uma leitura por vez; nunca lança. */
export function relerAgentesParados(): Promise<void> {
  const eu = getColaboradorDaSessao();
  if (eu !== dono) {
    dono = eu;
    semRota = false;
    lendo = null;
    mudar({ mister: null, atendente: null });
  }
  if (semRota) return Promise.resolve();
  lendo ??= ler(eu);
  return lendo;
}

async function ler(eu: string | null): Promise<void> {
  try {
    const r = (await api.get('/agentes/parados')) as { mister?: unknown; atendente?: unknown } | null;
    if (eu === dono) mudar({ mister: lerParada(r?.mister) ?? estado.mister, atendente: lerParada(r?.atendente) ?? estado.atendente });
  } catch (e) {
    if (eu === dono && e instanceof ApiError && (e.status === 403 || e.status === 404)) semRota = true;
  } finally {
    if (eu === dono) lendo = null;
  }
}

const nasLojas = (lojas: string[] | null) => (lojas ? ` em ${lojas.length === 1 ? lojas[0] : `${lojas.slice(0, -1).join(', ')} e ${lojas[lojas.length - 1]}`}` : '');

/** O começo da faixa do alto da tela (o fim, "Mister › Para você", é o link). */
export const textoDoMisterParado = (p: Parada) =>
  `O Mister está parado agora${nasLojas(p.lojas)}. Os avisos importantes continuam chegando no seu WhatsApp. O resto está aqui, em `;

/** A faixa em Atendimento. */
export const textoDoAtendenteParado = (p: Parada) =>
  `O atendente virtual está parado${nasLojas(p.lojas)}. As conversas novas ${p.lojas ? 'de lá ' : ''}estão entrando na fila da equipe.`;
