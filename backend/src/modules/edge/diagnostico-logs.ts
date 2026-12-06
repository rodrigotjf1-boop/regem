// O DIAGNÓSTICO QUE O GESTOR ENVIA AO SUPORTE ("Enviar logs pro suporte", Configurações › Servidor local) — EDGE-R1-67,
// auditoria do Edge, rodada 1 do prompt único (04/12/2026).
//
// Antes: o fim (10.000 caracteres) de cada `./logs/*.log` era juntado num texto só e o texto era cortado nos PRIMEIROS 8.000 —
// o limite que a nuvem guarda (`registrarTelemetria` corta o `stack` em 8.000). Com um log da API de 11.007 caracteres, o
// suporte recebia o começo do trecho da API, nada do fim dela (os eventos mais recentes, os que importam) e nada dos outros
// arquivos; a tela dizia "enviado, tamanho 10.067" com 8.000 enviados. Agora o espaço é DIVIDIDO entre os arquivos (o que
// cabe inteiro leva o que precisa, o resto divide o que sobra), cada um leva o seu FIM (o mais recente), a primeira linha
// diz quais foram, quais saíram cortados e quais ficaram de fora — e o tamanho informado é o do texto que saiu.

/** O que a nuvem guarda do texto do diagnóstico (`registrarTelemetria`: `String(dto.stack).slice(0, 8000)`). */
export const LIMITE_DO_DIAGNOSTICO = 8000;
/** Quantos arquivos entram (os de erro primeiro, depois os mais recentes). */
export const MAXIMO_DE_ARQUIVOS = 6;

export type ArquivoDeLog = {
  nome: string;
  /** O fim do arquivo lido (pode ser o arquivo inteiro). */
  fim: string;
  /** O arquivo tem mais do que o `fim` lido (o começo já ficou no disco). */
  maiorQueOLido?: boolean;
  /** Última modificação (ms), para a ordem. */
  modificadoEm?: number;
};

export type Diagnostico = {
  texto: string;
  /** Os arquivos que entraram (na ordem do texto). */
  incluidos: string[];
  /** Os que entraram só com o fim (o começo ficou de fora). */
  cortados: string[];
  /** Os que não entraram, com o motivo ("limite de 6 arquivos", "vazio", "ilegível"). */
  omitidos: string[];
};

/** Os de erro (`.err.`) primeiro; depois o mais recente; depois o nome. */
export function ordemDosLogs(a: ArquivoDeLog, b: ArquivoDeLog): number {
  const ea = a.nome.includes('.err.') ? 0 : 1;
  const eb = b.nome.includes('.err.') ? 0 : 1;
  if (ea !== eb) return ea - eb;
  const ma = a.modificadoEm ?? 0;
  const mb = b.modificadoEm ?? 0;
  if (ma !== mb) return mb - ma;
  return a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0;
}

const cabecalhoDoArquivo = (nome: string, cortado: boolean) =>
  `\n===== ${nome} (${cortado ? 'fim — o começo ficou de fora' : 'inteiro'}) =====\n`;

/**
 * Monta o texto do diagnóstico em no máximo `limite` caracteres. `ilegiveis` = os arquivos que não deu para ler (vão na lista
 * dos que ficaram de fora).
 */
export function montarDiagnostico(arquivos: ArquivoDeLog[], ilegiveis: string[] = [], limite = LIMITE_DO_DIAGNOSTICO): Diagnostico {
  const ordenados = [...arquivos].sort(ordemDosLogs);
  const omitidos: string[] = ilegiveis.map((n) => `${n} (ilegível)`);
  const comTexto: ArquivoDeLog[] = [];
  for (const a of ordenados) {
    if (!a.fim.length) omitidos.push(`${a.nome} (vazio)`);
    else if (comTexto.length >= MAXIMO_DE_ARQUIVOS) omitidos.push(`${a.nome} (limite de ${MAXIMO_DE_ARQUIVOS} arquivos)`);
    else comTexto.push(a);
  }
  if (!comTexto.length) return { texto: '', incluidos: [], cortados: [], omitidos };

  const resumo = (incl: ArquivoDeLog[], fora: string[]) =>
    `Diagnóstico do servidor da loja — o FIM de cada arquivo (o mais recente embaixo): ${incl.map((a) => a.nome).join(', ')}` +
    (fora.length ? ` · ficaram de fora: ${fora.join(', ')}` : '');

  // O espaço do texto dos arquivos: o limite menos a linha do resumo e os cabeçalhos (contados no tamanho maior, o "cortado").
  // Se nem os cabeçalhos couberem (não acontece com 6 arquivos e 8.000 caracteres), os últimos da ordem saem.
  const incluidos = [...comTexto];
  const fora = [...omitidos];
  let espaco = 0;
  for (;;) {
    espaco = limite - resumo(incluidos, fora).length - incluidos.reduce((s, a) => s + cabecalhoDoArquivo(a.nome, true).length, 0);
    if (espaco > 0 || incluidos.length <= 1) break;
    fora.push(`${incluidos.pop()!.nome} (sem espaço)`);
  }
  espaco = Math.max(0, espaco);

  // Divisão justa: do menor para o maior, cada um leva o que precisa até a sua parte do que sobra.
  const parte = new Map<string, number>();
  let resto = espaco;
  const porTamanho = [...incluidos].sort((a, b) => a.fim.length - b.fim.length);
  porTamanho.forEach((a, i) => {
    const justa = Math.floor(resto / (porTamanho.length - i));
    const leva = Math.min(a.fim.length, justa);
    parte.set(a.nome, leva);
    resto -= leva;
  });

  let texto = resumo(incluidos, fora);
  const cortados: string[] = [];
  for (const a of incluidos) {
    const leva = parte.get(a.nome) ?? 0;
    const cortado = leva < a.fim.length || !!a.maiorQueOLido;
    let trecho = leva < a.fim.length ? a.fim.slice(a.fim.length - leva) : a.fim;
    // Cortado no meio de uma linha: a linha pela metade sai (o resto do trecho são linhas inteiras).
    if (leva < a.fim.length) {
      const quebra = trecho.indexOf('\n');
      if (quebra >= 0 && quebra < 200 && quebra < trecho.length - 1) trecho = trecho.slice(quebra + 1);
    }
    if (cortado) cortados.push(a.nome);
    texto += cabecalhoDoArquivo(a.nome, cortado) + trecho;
  }
  return { texto, incluidos: incluidos.map((a) => a.nome), cortados, omitidos: fora };
}
