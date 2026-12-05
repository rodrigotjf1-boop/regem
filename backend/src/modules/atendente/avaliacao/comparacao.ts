// A COMPARAÇÃO ENTRE DUAS RODADAS DA AVALIAÇÃO DO ATENDENTE (Q1 — AV-5, o portão, `mockups/regem-avaliacao-atendente.html`): um caso
// PIOROU quando o "resolveu" virou "não", a equipe certa virou errada ou a nota da conversa caiu 2 pontos ou mais; MELHOROU no
// contrário. Só se comparam os casos que as duas rodadas conversaram (o que ficou fora, ou faltou numa delas, não entra). A nota só se
// compara entre casos julgados pela MESMA régua da juíza (`juiza`; sem ela = a régua 1) — trocar a régua não é o atendente piorar
// (ERR-1239); o "resolveu" e a equipe, conferidos no banco, comparam sempre.

/** O mínimo de um caso para comparar. `juiza` = a versão da régua que deu a nota (ausente = 1). */
export type CasoParaComparar = { id: string; resolveu: boolean | null; equipe: boolean | null; nota: number | null; juiza?: number | null };
export type MudancaDoCaso = { id: string; oQue: string[] };
export type Comparacao = { pioraram: MudancaDoCaso[]; melhoraram: MudancaDoCaso[] };

/** Quanto a nota da conversa precisa cair (ou subir) para contar. */
export const QUEDA_DA_NOTA = 2;

/** Uma rodada como o portão lê (a mais nova primeiro na lista). */
export type RodadaDoPortao = { id: string; situacao: string; versao: string; casos: CasoParaComparar[] };
export type Portao = {
  /**
   * sem_rodada: nenhuma rodada terminou · nao_avaliada: a versão no ar ainda não tem rodada terminada · linha_de_base: é a primeira
   * versão avaliada (nada a comparar) · aprovada: nenhum caso piorou contra a versão anterior · reprovada: algum piorou.
   */
  situacao: 'sem_rodada' | 'nao_avaliada' | 'linha_de_base' | 'aprovada' | 'reprovada';
  versao: string;
  rodadaId: string | null;
  versaoAnterior: string | null;
  comparadaCom: string | null;
  pioraram: MudancaDoCaso[];
};

/**
 * O PORTÃO (AV-5): a versão do atendente no ar contra a ANTERIOR — a rodada terminada mais nova desta versão comparada com a rodada
 * terminada mais nova de uma versão diferente (a de antes). As rodadas da mesma versão não se comparam aqui (a lista mostra).
 */
export function portaoDaVersao(versaoAtual: string, rodadas: RodadaDoPortao[]): Portao {
  const vazio = { versao: versaoAtual, rodadaId: null, versaoAnterior: null, comparadaCom: null, pioraram: [] as MudancaDoCaso[] };
  const terminadas = rodadas.filter((r) => r.situacao === 'terminou');
  if (!terminadas.length) return { situacao: 'sem_rodada', ...vazio };
  const i = terminadas.findIndex((r) => r.versao === versaoAtual);
  if (i < 0) return { situacao: 'nao_avaliada', ...vazio };
  const atual = terminadas[i];
  const base = terminadas.slice(i + 1).find((r) => r.versao !== versaoAtual);
  if (!base) return { situacao: 'linha_de_base', ...vazio, rodadaId: atual.id };
  const { pioraram } = compararRodadas(atual.casos, base.casos);
  return {
    situacao: pioraram.length ? 'reprovada' : 'aprovada',
    versao: versaoAtual,
    rodadaId: atual.id,
    versaoAnterior: base.versao,
    comparadaCom: base.id,
    pioraram,
  };
}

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
    if (a.nota != null && c.nota != null && (a.juiza ?? 1) === (c.juiza ?? 1)) {
      if (a.nota - c.nota >= QUEDA_DA_NOTA) pior.push(`a conversa caiu de ${a.nota} para ${c.nota}`);
      if (c.nota - a.nota >= QUEDA_DA_NOTA) melhor.push(`a conversa subiu de ${a.nota} para ${c.nota}`);
    }
    if (pior.length) pioraram.push({ id: c.id, oQue: pior });
    else if (melhor.length) melhoraram.push({ id: c.id, oQue: melhor });
  }
  return { pioraram, melhoraram };
}
