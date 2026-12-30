import { reajustar } from './conta-do-prato';
import { MAX_MUDANCAS } from './dto/lucro.dto';
import { planoDoPrato, type PlanoDoPrato } from './mudanca-de-preco';
import type { Campos } from './quadro-do-lucro';
import type { QuadroLido } from './quadro-do-lucro.service';
import { parouHaUmAno, precoNoTempo, type PrecoNoTempo } from './tela-do-lucro';

// O REAJUSTE DO ANO (LP-8): os pratos em que ninguém mexe no preço há 12 meses, cada preço com a inflação de comer fora, nos 50 centavos mais
// perto. Só contas, sem banco: o plano de cada prato é o MESMO da prévia, e quem grava é a mesma porta, com a lista `gravar` daqui.

export type DoReajuste = PlanoDoPrato & { preco: PrecoNoTempo };

/**
 * Do que está parado há mais tempo para o mais novo. Fica de fora o prato sem custo (não se sabe o que volta), o de variações (o preço de
 * cada uma se muda em Cadastros › Cardápio) e o que o reajuste não chega a mudar. A lista para onde uma mudança só ainda cabe: os que
 * sobram aparecem na próxima, porque os de agora saem dela.
 */
export function reajusteDoAno(q: Pick<QuadroLido, 'pratos' | 'trocas' | 'hoje'>, centesimos: number): DoReajuste[] {
  if (centesimos <= 0) return [];
  const todos = q.pratos.flatMap((p): DoReajuste[] => {
    const troca = q.trocas.get(p.id);
    if (!p.resumo || p.linha.variacaoId || !parouHaUmAno(p.linha, troca, q.hoje)) return [];
    const noBalcao = p.onde.some((o) => o.lugar === 'balcao');
    const novos: Partial<Campos> = {};
    for (const { lugar } of p.onde) {
      // O cardápio digital em branco anda junto com o balcão; onde o prato não é vendido no balcão, ele ganha o preço dele.
      const agora = p.campos[lugar] ?? (noBalcao ? null : p.campos.balcao);
      if (agora !== null && reajustar(agora, centesimos) !== agora) novos[lugar] = reajustar(agora, centesimos);
    }
    return Object.keys(novos).length ? [{ ...planoDoPrato(p, novos), preco: precoNoTempo(p.linha, troca, q.hoje) }] : [];
  });
  todos.sort((a, b) => (a.preco.desde !== b.preco.desde ? (a.preco.desde < b.preco.desde ? -1 : 1) : a.prato < b.prato ? -1 : 1));
  let cabem = MAX_MUDANCAS;
  return todos.filter((p) => (cabem -= p.gravar.length) >= 0);
}
