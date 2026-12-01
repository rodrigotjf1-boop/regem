/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFERÊNCIA DO DESPACHO PELA LINHA DA VENDA (auditoria do KDS, rodada 4 — KDS-R4-01). Em estações, o hambúrguer que vai a DOIS
// KDS (a Chapa faz a carne, a Montagem monta) está nos dois cartões — a MESMA linha da comanda, uma cópia em cada um. O despacho
// juntava os itens de todos os cartões e somava "2× Burger" para 1 vendido. Agora as cópias da mesma linha (`comandaItemId`)
// viram UMA antes de somar: duas linhas de verdade continuam duas (cada uma com o seu id). O item sem a linha da venda (cartão
// de antes do vínculo) fica como está — não há como saber se é cópia. Entre as cópias, a situação mais forte vale: o "Tirar"
// (removido) sobre o "Novo", o "Novo" sobre o normal — a retirada vale para todas as cópias (sync: "removido vence").
const PESO_DA_SITUACAO: Record<string, number> = { removido: 3, novo: 2 };

export function consolidarCopiasDaLinha<T extends { comandaItemId?: string | null; status?: string | null; quantidade?: unknown }>(itens: T[]): T[] {
  const porLinha = new Map<string, number>(); // linha da venda → posição na saída
  const saida: T[] = [];
  for (const it of itens ?? []) {
    const linha = it?.comandaItemId ? String(it.comandaItemId) : null;
    if (!linha) {
      saida.push(it);
      continue;
    }
    const pos = porLinha.get(linha);
    if (pos === undefined) {
      porLinha.set(linha, saida.length);
      saida.push(it);
      continue;
    }
    const ja: any = saida[pos];
    const peso = (s: unknown) => PESO_DA_SITUACAO[String(s ?? '')] ?? 0;
    // A mesma linha: fica UMA. A quantidade é a da linha (igual nas cópias; se divergir, a maior); a situação, a mais forte.
    const quantidade = Math.max(Number(ja.quantidade) || 0, Number(it.quantidade) || 0);
    saida[pos] = { ...(peso(it.status) > peso(ja.status) ? it : ja), quantidade: typeof ja.quantidade === 'string' ? String(quantidade) : quantidade };
  }
  return saida;
}
