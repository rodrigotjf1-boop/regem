// A FILA DE ATENDIMENTO (central de atendimento, Onda 1 — protótipo `mockups/regem-central-atendimento.html`, aprovado
// pelo dono em 02/11/2026). Regras puras, sem banco: os testes conferem cada uma sozinha.
//
// O caso tem um ciclo: na fila → com alguém → aguardando o cliente → resolvido. A ORDEM da fila é uma só, a mesma no
// computador, no app e no que o robô diz ao cliente. Desde a TRIAGEM (mig 534, 01/12/2026): o NÍVEL de agora (Imediato a
// Não urgente — o prazo da plataforma, o cliente irritado e a espera pesam nele; `common/triagem.ts`), depois quem espera
// HÁ MAIS TEMPO. Antes era prazo vencendo → urgente → espera.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { recadoAtivo } from './horario-da-equipe';
import { lerResponsavel } from '../cardapio/assuntos-do-atendente';

/**
 * De onde o caso veio. NULL nos chamados antigos (antes da mig 350): `canalDoCaso` deduz. `messenger` = mig 386.
 * `cardapio_web` (auditoria de Integrações, rodada 3, 01/12/2026): o caso do cancelamento em andamento no Cardápio Web
 * (`canceling`, INT-R2-01) — fora da lista, o caso com telefone virava "WhatsApp" na fila. Não há CHECK no banco (a 350 só
 * cria a coluna).
 */
export const CANAIS = ['whatsapp', 'cardapio', 'anotaai', 'ifood', '99food', 'instagram', 'messenger', 'cardapio_web'] as const;
export type Canal = (typeof CANAIS)[number];

export function canalValido(v: unknown): Canal | null {
  return (CANAIS as readonly string[]).includes(String(v)) ? (v as Canal) : null;
}

/**
 * O canal do caso: o gravado; sem ele (chamado antigo), o do pedido ligado (o `canal` do `pedido_externo` — 'cardapio'
 * é o cardápio da loja, que o robô também usa); sem pedido, quem tem telefone veio do robô do WhatsApp.
 */
export function canalDoCaso(c: { canal?: string | null; pedidoCanal?: string | null; telefone?: string | null }): Canal | null {
  const gravado = canalValido(c.canal);
  if (gravado) return gravado;
  const doPedido = canalValido(c.pedidoCanal);
  if (doPedido) return doPedido;
  return c.telefone ? 'whatsapp' : null;
}

/**
 * 'abertura' (mig 379): o RECADO que espera a equipe voltar — fora da fila de agora (não toca, não tem posição).
 * 'responsavel' (mig 381): o RECADO PARA O RESPONSÁVEL (assunto que não é pedido) — fora da fila da equipe, só a gestão vê.
 */
export type Situacao = 'fila' | 'com_alguem' | 'aguardando' | 'abertura' | 'responsavel' | 'resolvido';

/**
 * A situação do caso. O recado ativo SEM ninguém com ele é 'abertura'; o recado para o responsável sem ninguém com ele é
 * 'responsavel'; o que alguém pegou (ou espera o cliente) segue o ciclo comum. `recadoAtivo` = o que o banco calculou na
 * mesma leitura (a hora do banco); sem ele, pela marca e `agora`.
 */
export function situacaoDo(
  c: { status?: string | null; responsavelId?: string | null; aguardandoDesde?: unknown; detalhe?: unknown; recadoAtivo?: unknown },
  agora: Date = new Date(),
): Situacao {
  if (c.status === 'resolvido') return 'resolvido';
  if (c.aguardandoDesde) return 'aguardando';
  if (c.responsavelId) return 'com_alguem';
  if (lerResponsavel(c.detalhe)) return 'responsavel';
  const recado = typeof c.recadoAtivo === 'boolean' ? c.recadoAtivo : recadoAtivo(c.detalhe, agora);
  return recado ? 'abertura' : 'fila';
}

const ms = (d: unknown) => (d ? new Date(d as any).getTime() : NaN);

type NaFila = { id?: string | null; criadoEm?: unknown; triagem?: { nivel?: number | null } | null };

/**
 * A ordem da fila (a mesma do SQL de `AtendimentoService.fila` — a TRIAGEM, mig 534, Q2 aprovada em 01/12/2026): o nível de
 * AGORA (`triagem.nivel`, de `triagemParaATela`; o número menor é o mais urgente — o prazo da plataforma e o cliente irritado
 * já pesam nele), depois quem espera há mais tempo (Q-3), depois o id (o desempate do SQL).
 */
export function compararNaFila(a: NaFila, b: NaFila): number {
  const na = Number(a.triagem?.nivel ?? 5);
  const nb = Number(b.triagem?.nivel ?? 5);
  if (na !== nb) return na - nb;
  const t = ms(a.criadoEm) - ms(b.criadoEm);
  if (t) return t;
  const ia = String(a.id ?? '');
  const ib = String(b.id ?? '');
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/**
 * A POSIÇÃO de cada caso que espera uma pessoa (1º, 2º…): só os que estão "na fila" — sem responsável, sem esperar o
 * cliente, sem prazo de plataforma (a disputa tem o relógio dela, não uma vez na fila), sem recado esperando a equipe
 * (mig 379) e sem recado para o responsável (mig 381). A lista já vem na ordem da fila.
 */
export function posicoes<
  T extends { prazoEm?: unknown; responsavelId?: string | null; aguardandoDesde?: unknown; status?: string | null; detalhe?: unknown; recadoAtivo?: unknown },
>(
  ordenados: T[],
): Array<T & { posicao: number | null }> {
  let n = 0;
  return ordenados.map((c) => {
    const conta = situacaoDo(c) === 'fila' && !c.prazoEm;
    return { ...c, posicao: conta ? ++n : null };
  });
}
