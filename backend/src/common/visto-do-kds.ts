/* eslint-disable @typescript-eslint/no-explicit-any */

// O "VISTO" DO CARTÃO DO KDS VALE PARA O EVENTO QUE A TELA CONFIRMOU (auditoria do KDS, rodada 4 — KDS-R1-02; mig 536).
//
// Antes, "visto" era uma comparação de HORAS: `visto_em >= alterado_em` (ou `>= cancelado_em`). Com a loja sem conexão, Ana viu
// na loja a alteração das 21h14 e deu o Visto às 21h19 (relógio da loja); na nuvem, uma NOVA alteração — ou o cancelamento —
// das 21h17. Ao reconectar, o Visto das 21h19 "cobria" as 21h17: o aviso da alteração se apagava, ou o cancelado saía da fila
// nas duas pontas, sem ninguém ter visto. Agora o Visto grava O QUE foi confirmado — `visto_evento` ('alteracao' | 'cancelado')
// e `visto_revisao` (a hora da alteração confirmada) — e "vista" é:
//  • a alteração: o Visto de uma alteração com a revisão IGUAL OU MAIS NOVA que a que a fila mostra (até o milissegundo — o
//    JSON do sync não leva os microssegundos); o Visto do cancelamento também a cobre (o cartão cancelado não mostra alteração);
//  • o cancelamento: só o Visto do CANCELAMENTO (o "Ciente" do cancelado), dado da hora dele em diante — nunca o de uma
//    alteração, por mais tarde que seja.
// O Visto de antes da 536 (sem o evento — o servidor da loja ainda no pacote anterior) continua valendo pela hora, como antes.
// As MESMAS regras em SQL (`sqlVisto*`) e aqui (a fila monta `alteracaoNaoVista` e os itens tirados por elas).

export const VISTO_DA_ALTERACAO = 'alteracao';
export const VISTO_DO_CANCELADO = 'cancelado';

type ComVisto = {
  vistoEm?: Date | string | null;
  vistoEvento?: string | null;
  vistoRevisao?: Date | string | null;
  canceladoEm?: Date | string | null;
  criadoEm?: Date | string | null;
};

const ms = (d: unknown): number | null => {
  if (d == null || d === '') return null;
  const t = new Date(d as any).getTime();
  return Number.isNaN(t) ? null : t;
};

/** O Visto gravado cobre a alteração de `em` (a do cartão, ou a de um item tirado)? Sem alteração, nada a ver. */
export function vistoCobreAlteracao(p: ComVisto, em: Date | string | null | undefined): boolean {
  const e = ms(em);
  if (e == null) return true;
  if (p.vistoEvento === VISTO_DO_CANCELADO) return true;
  if (p.vistoEvento === VISTO_DA_ALTERACAO) {
    const r = ms(p.vistoRevisao);
    return r != null && r >= e;
  }
  if (p.vistoEvento != null && p.vistoEvento !== '') return false; // evento desconhecido: não cobre (o lado seguro)
  const v = ms(p.vistoEm);
  return v != null && v >= e;
}

/**
 * O Visto gravado é o do CANCELAMENTO do cartão (o "Ciente" do cancelado), dado depois dele? O Visto de uma alteração nunca
 * cobre (o tipo); e o do cancelamento vale da hora do cancelamento em diante — o `marcarVisto` grava a maior das duas, então
 * só fica antes quando o cancelamento que vale é outro, mais tarde (o lado seguro: o cartão volta a pedir o Ciente).
 */
export function vistoCobreCancelado(p: ComVisto): boolean {
  if (p.vistoEvento != null && p.vistoEvento !== '' && p.vistoEvento !== VISTO_DO_CANCELADO) return false;
  const v = ms(p.vistoEm);
  const c = ms(p.canceladoEm ?? p.criadoEm);
  return v != null && (c == null || v >= c);
}

/**
 * Em SQL, a mesma regra de `vistoCobreAlteracao`, sobre a linha `t` (o nome ou o apelido da tabela no comando) e a hora `em`
 * (uma expressão SQL). Nunca nulo: sem dado, não cobre.
 */
export function sqlVistoCobreAlteracao(t: string, em: string): string {
  return `coalesce(${t}.visto_evento = '${VISTO_DO_CANCELADO}'
      or (${t}.visto_evento = '${VISTO_DA_ALTERACAO}'
          and date_trunc('milliseconds', ${t}.visto_revisao) >= date_trunc('milliseconds', ${em}))
      or (${t}.visto_evento is null and ${t}.visto_em >= ${em}), false)`;
}

/** Em SQL, a mesma regra de `vistoCobreCancelado`, sobre a linha `t`. Nunca nulo. */
export function sqlVistoCobreCancelado(t: string): string {
  return `coalesce((${t}.visto_evento is null or ${t}.visto_evento = '${VISTO_DO_CANCELADO}')
      and date_trunc('milliseconds', ${t}.visto_em) >= date_trunc('milliseconds', coalesce(${t}.cancelado_em, ${t}.criado_em)), false)`;
}
