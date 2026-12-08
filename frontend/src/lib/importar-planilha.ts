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
  /** O nome e o nome comercial da linha como a gravação os compara (o servidor manda — conferência da R2). */
  chaves?: string[];
};

/**
 * A situação DE AGORA (EST-R2-14): a linha repetida só segue bloqueada enquanto a que a bloqueia estiver marcada — é a
 * régua da gravação, que reserva o nome só do que importa de fato. Desmarcada a 1ª, a outra pode entrar.
 * Olha UM bloqueador só: vale para o servidor antigo, que não manda as `chaves`; com elas, `classificarNaSelecao`.
 */
export function situacaoNaSelecao(l: LinhaDaPrevia, marcados: ReadonlySet<number>): SituacaoDaLinha {
  if (l.situacao === 'repetido' && l.repetidoDe != null && l.situacaoSemRepeticao && !marcados.has(l.repetidoDe))
    return l.situacaoSemRepeticao;
  return l.situacao;
}

export type ClasseNaSelecao = { situacao: SituacaoDaLinha; repetidoDe?: number };

/**
 * A situação de CADA linha na seleção de agora pela MESMA régua gulosa da gravação (`produtos-planilha.service`, `importar`;
 * conferência da R2, 30/11/2026): na ordem do arquivo, a linha importável MARCADA reserva o nome e o nome comercial dela; a
 * que bate num nome reservado é pulada. Antes a tela olhava um bloqueador só e um nível só — com dois bloqueadores (o nome
 * numa linha, o comercial noutra) ou em cascata (a linha liberada reserva o comercial de uma terceira), ela mostrava "Novo" e a
 * gravação pulava a linha.
 */
export function classificarNaSelecao(linhas: LinhaDaPrevia[], marcados: ReadonlySet<number>): Map<number, ClasseNaSelecao> {
  const out = new Map<number, ClasseNaSelecao>();
  if (!linhas.every((l) => Array.isArray(l.chaves))) {
    for (const l of linhas) {
      const situacao = situacaoNaSelecao(l, marcados);
      out.set(l.linha, situacao === 'repetido' ? { situacao, repetidoDe: l.repetidoDe } : { situacao });
    }
    return out;
  }
  const reservadoPor = new Map<string, number>();
  for (const l of linhas) {
    const base = l.situacao === 'repetido' ? l.situacaoSemRepeticao : l.situacao;
    if (!base || base === 'igual') {
      out.set(l.linha, { situacao: l.situacao === 'igual' ? 'igual' : l.situacao, ...(l.situacao === 'repetido' ? { repetidoDe: l.repetidoDe } : {}) });
      continue;
    }
    const bloqueio = (l.chaves ?? []).map((c) => reservadoPor.get(c)).find((x) => x !== undefined);
    if (bloqueio !== undefined) {
      out.set(l.linha, { situacao: 'repetido', repetidoDe: bloqueio });
      continue;
    }
    out.set(l.linha, { situacao: base });
    if (marcados.has(l.linha)) for (const c of l.chaves ?? []) if (!reservadoPor.has(c)) reservadoPor.set(c, l.linha);
  }
  return out;
}

export type ContagemNaSelecao = { novos: number; parecidos: number; iguais: number; repetidos: number };

/**
 * Quantas linhas há em cada situação NA SELEÇÃO DE AGORA (EST-R2-14, reteste da rodada 4): a tabela já mostrava a situação de
 * agora, mas o resumo e os filtros contavam pelo resumo da PRÉVIA — duas linhas com o mesmo nome comercial, desmarcada a 1ª, a
 * tabela dizia 2 novos e 0 repetidos e o resumo "1 novo, 1 repetido". Uma régua só: `classificarNaSelecao`.
 */
export function contarNaSelecao(linhas: LinhaDaPrevia[], marcados: ReadonlySet<number>): ContagemNaSelecao {
  const classes = classificarNaSelecao(linhas, marcados);
  const n: ContagemNaSelecao = { novos: 0, parecidos: 0, iguais: 0, repetidos: 0 };
  for (const l of linhas) {
    const s = classes.get(l.linha)?.situacao ?? l.situacao;
    if (s === 'novo') n.novos++;
    else if (s === 'parecido') n.parecidos++;
    else if (s === 'igual') n.iguais++;
    else n.repetidos++;
  }
  return n;
}

/**
 * A importação aberta depois da resposta de um envio (EST-R4-08, rodada 4): cada abertura do diálogo tem um número, e a resposta
 * só fecha o diálogo que a enviou — `atual` é o aberto agora, `doEnvio` o que mandou a planilha. Antes, confirmar a Farinha,
 * fechar e abrir a Cenoura: a resposta da Farinha fechava a conferência da Cenoura.
 */
export function fecharSeForADoEnvio(atual: number | null, doEnvio: number): number | null {
  return atual === doEnvio ? null : atual;
}

/** O aviso do resultado de uma planilha — com o NOME do arquivo: a resposta pode chegar com outra importação aberta. */
export function avisoDaImportacao(arquivo: string | null | undefined, r: { criados?: number; jaExistiam?: unknown[]; categoriasCriadas?: unknown[] } | null | undefined): string {
  const fora = r?.jaExistiam?.length ?? 0;
  const de = arquivo ? `Planilha "${arquivo}": ` : '';
  return `${de}${r?.criados ?? 0} produto(s) importado(s).${fora ? ` ${fora} já existia(m) e ficou(aram) de fora.` : ''}${
    r?.categoriasCriadas?.length ? ` ${r.categoriasCriadas.length} categoria(s) criada(s).` : ''
  }`;
}

/** As linhas que vão entrar: importáveis AGORA e marcadas — exatamente as que a gravação cria. */
export function linhasEscolhidas<T extends LinhaDaPrevia>(linhas: T[], marcados: ReadonlySet<number>): T[] {
  const classes = classificarNaSelecao(linhas, marcados);
  return linhas.filter((l) => {
    const s = classes.get(l.linha)?.situacao ?? l.situacao;
    return (s === 'novo' || s === 'parecido') && marcados.has(l.linha);
  });
}

/**
 * A marcação de quando a prévia chega: os NOVOS marcados, os parecidos não (a pessoa marca só os que forem outro produto) —
 * pela mesma régua: a linha nova bloqueada por outra marcada fica desmarcada; a que só um parecido (desmarcado) bloqueava, não.
 */
export function marcacaoInicial(linhas: LinhaDaPrevia[]): Set<number> {
  const base = (l: LinhaDaPrevia) => (l.situacao === 'repetido' ? l.situacaoSemRepeticao : l.situacao);
  const candidatos = new Set(
    linhas.filter((l) => (Array.isArray(l.chaves) ? base(l) === 'novo' : l.situacao === 'novo')).map((l) => l.linha),
  );
  const classes = classificarNaSelecao(linhas, candidatos);
  return new Set([...candidatos].filter((n) => classes.get(n)?.situacao === 'novo'));
}

/** A chave de um nome de categoria como o servidor compara (`chaveNome` de `estoque/produto-nome.ts`): sem acento, caixa, pontuação. */
export function chaveDaCategoria(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * As categorias que a importação VAI criar (EST-R1-30): as novas da prévia (o servidor já tira as das linhas iguais a um
 * cadastro) que alguma linha MARCADA usa — a desmarcada não cria nada. Servidor antigo manda as novas de todas as linhas: o
 * filtro pelas marcadas corrige também ele.
 */
export function categoriasQueSeraoCriadas(categoriasNovas: string[], escolhidas: { categoria?: string | null }[]): string[] {
  const usadas = new Set(escolhidas.map((l) => chaveDaCategoria(l.categoria ?? '')).filter(Boolean));
  return categoriasNovas.filter((c) => usadas.has(chaveDaCategoria(c)));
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

/** Uma célula de número que o servidor não conseguiu ler (o dado, o título da coluna no arquivo e o texto como veio). */
export type NumeroNaoLido = { campo: 'minimo' | 'custo' | 'quantidade'; coluna: string; valor: string };

/**
 * As células de número que NÃO viraram número (EST-R1-89 da auditoria do Estoque, 06/12/2026), só das linhas que VÃO entrar e das
 * colunas que a pessoa vai trazer: o formulário manda o número lido, e a célula não lida ia vazia, calada — o custo entrava 0 e o
 * saldo não entrava. Servidor antigo não manda `naoLidos`: nada a avisar.
 */
export function numerosNaoLidos(
  escolhidas: { linha: number; naoLidos?: NumeroNaoLido[] }[],
  trazer: { minimo: boolean; custo: boolean; quantidade: boolean },
): (NumeroNaoLido & { linha: number })[] {
  return escolhidas.flatMap((l) => (l.naoLidos ?? []).filter((c) => trazer[c.campo]).map((c) => ({ ...c, linha: l.linha })));
}

/** O aviso, com a célula (linha, coluna e o que veio escrito) — até 5 e "mais N" — e o que acontece com ela se a pessoa seguir. */
export function avisoDosNumerosNaoLidos(celulas: (NumeroNaoLido & { linha: number })[]): string {
  if (!celulas.length) return '';
  const lista = celulas
    .slice(0, 5)
    .map((c) => `linha ${c.linha}, coluna "${c.coluna}": "${c.valor}"`)
    .join('; ');
  const mais = celulas.length > 5 ? ` e mais ${celulas.length - 5}` : '';
  return (
    `Não consegui ler o número de ${celulas.length === 1 ? '1 célula' : `${celulas.length} células`} (${lista}${mais}). ` +
    'Se importar assim, ela(s) entra(m) vazia(s): custo e mínimo 0, sem saldo inicial. Corrija a planilha e leia de novo, ou ' +
    'desmarque o produto.'
  );
}
