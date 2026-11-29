// As regras da tela "Importar produtos" que dependem da SELEÇÃO da pessoa — fora do componente para o verificador
// (`npm run check:estoque-telas`) conferir sem navegador. Auditoria do Estoque, rodada 2 (29/11/2026).

export type SituacaoDaLinha = 'novo' | 'igual' | 'parecido' | 'repetido';

export type LinhaDaPrevia = {
  linha: number;
  situacao: SituacaoDaLinha;
  unidadeArquivo: string;
  /** Só na `repetido`: a linha que a bloqueia e o que ela seria sem o bloqueio (o servidor manda — EST-R2-14). */
  repetidoDe?: number;
  situacaoSemRepeticao?: 'novo' | 'parecido';
};

/**
 * A situação DE AGORA (EST-R2-14): a linha repetida só segue bloqueada enquanto a que a bloqueia estiver marcada — é a
 * régua da gravação, que reserva o nome só do que importa de fato. Desmarcada a 1ª, a outra pode entrar.
 */
export function situacaoNaSelecao(l: LinhaDaPrevia, marcados: ReadonlySet<number>): SituacaoDaLinha {
  if (l.situacao === 'repetido' && l.repetidoDe != null && l.situacaoSemRepeticao && !marcados.has(l.repetidoDe))
    return l.situacaoSemRepeticao;
  return l.situacao;
}

/** As linhas que vão entrar: importáveis AGORA e marcadas. */
export function linhasEscolhidas<T extends LinhaDaPrevia>(linhas: T[], marcados: ReadonlySet<number>): T[] {
  return linhas.filter((l) => {
    const s = situacaoNaSelecao(l, marcados);
    return (s === 'novo' || s === 'parecido') && marcados.has(l.linha);
  });
}

/**
 * As unidades do arquivo que ainda pedem escolha (EST-R2-23): só as das linhas que VÃO entrar. A unidade antiga de um
 * produto que já existe (e fica de fora) travava o "Conferir" dos novos.
 */
export function unidadesPendentes<U extends { noArquivo: string }>(
  unidades: U[],
  escolhidas: LinhaDaPrevia[],
  mapa: Record<string, string>,
): U[] {
  const usadas = new Set(escolhidas.map((l) => l.unidadeArquivo));
  return unidades.filter((u) => usadas.has(u.noArquivo) && !mapa[u.noArquivo]);
}
