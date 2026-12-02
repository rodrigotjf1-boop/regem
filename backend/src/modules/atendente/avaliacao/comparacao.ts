// A COMPARAÇÃO ENTRE DUAS RODADAS DA AVALIAÇÃO DO ATENDENTE (Q1 — AV-5, o portão, `mockups/regem-avaliacao-atendente.html`): um caso
// PIOROU quando o "resolveu" virou "não", a equipe certa virou errada ou a nota da conversa caiu 2 pontos ou mais; MELHOROU no
// contrário. Só se comparam os casos que as duas rodadas conversaram (o que ficou fora, ou faltou numa delas, não entra).

/** O mínimo de um caso para comparar. */
export type CasoParaComparar = { id: string; resolveu: boolean | null; equipe: boolean | null; nota: number | null };
export type MudancaDoCaso = { id: string; oQue: string[] };
export type Comparacao = { pioraram: MudancaDoCaso[]; melhoraram: MudancaDoCaso[] };

/** Quanto a nota da conversa precisa cair (ou subir) para contar. */
export const QUEDA_DA_NOTA = 2;

export function compararRodadas(atual: CasoParaComparar[], anterior: CasoParaComparar[]): Comparacao {
  const antes = new Map(anterior.map((c) => [c.id, c]));
  const pioraram: MudancaDoCaso[] = [];
  const melhoraram: MudancaDoCaso[] = [];
  for (const c of atual) {
    const a = antes.get(c.id);
    if (!a) continue;
    const pior: string[] = [];
    const melhor: string[] = [];
    if (a.resolveu === true && c.resolveu === false) pior.push('deixou de resolver');
    if (a.resolveu === false && c.resolveu === true) melhor.push('passou a resolver');
    if (a.equipe === true && c.equipe === false) pior.push('a equipe ficou errada');
    if (a.equipe === false && c.equipe === true) melhor.push('a equipe ficou certa');
    if (a.nota != null && c.nota != null) {
      if (a.nota - c.nota >= QUEDA_DA_NOTA) pior.push(`a conversa caiu de ${a.nota} para ${c.nota}`);
      if (c.nota - a.nota >= QUEDA_DA_NOTA) melhor.push(`a conversa subiu de ${a.nota} para ${c.nota}`);
    }
    if (pior.length) pioraram.push({ id: c.id, oQue: pior });
    else if (melhor.length) melhoraram.push({ id: c.id, oQue: melhor });
  }
  return { pioraram, melhoraram };
}
