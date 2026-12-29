// O CÓDIGO DO LOTE, achado no que a leitura da foto da embalagem escreveu. A embalagem tem a validade, a hora, o peso e o código de barras: aqui
// só vale o que vem depois da palavra "lote" (ou do "L" solto que as fábricas usam). Dois códigos diferentes = não se sabe qual é. Quem confere
// é sempre a pessoa, com a embalagem na mão, e é ela que diz se ele está na resolução.

type Documento = Record<string, unknown>;

/** O que a embalagem escreve do lote cabe nisto. */
export const LOTE_MAXIMO = 40;
/** Um código: letras, números e os sinais que as fábricas usam, com pelo menos um número. */
const CODIGO = String.raw`([A-Z0-9][A-Z0-9./-]{0,38}(?:\s(?=[A-Z0-9./-]*\d)[A-Z0-9./-]{1,20})?)(?![A-Z0-9:])`;
const DEPOIS_DA_PALAVRA = new RegExp(String.raw`(?<![\p{L}\d])(?:lotes?|lot|lt|n[º°o.]*\s*(?:do\s+)?lote)\s*(?:n[º°o]\.?)?\s*[.:#=-]*\s*${CODIGO}`, 'giu');
const DEPOIS_DO_L = new RegExp(String.raw`(?<![\p{L}\d])L\s*[:.]?\s*(\d[A-Z0-9./-]{2,30})`, 'gu');
/** O que vem junto do lote e não é ele: a validade, a fabricação, a hora, a data e o peso. */
const NAO_E_LOTE = /^(?:val(?:idade)?|venc\w*|fab\w*|data|hora|peso|cont\w*|registro|sif|e|de|do|da)$/iu;
const DATA_OU_HORA = /^(?:\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?|\d{1,2}[:h]\d{2}(?::\d{2})?|\d{1,2}[/.-]20\d{2})$/i;
const PESO = /^\d+(?:[.,]\d+)?\s*(?:kg|g|mg|ml|l)(?![\p{L}\d])/iu;

/** O código como a pessoa o escreve: sem espaço sobrando, com pelo menos uma letra ou um número. Nulo: não é um código. */
export function codigoDoLote(t: string): string | null {
  const limpo = t.normalize('NFC').replace(/\s+/g, ' ').trim();
  return limpo.length <= LOTE_MAXIMO && /^[\p{L}\d][\p{L}\d ./#:-]*$/u.test(limpo) ? limpo : null;
}
/** Dois códigos são o mesmo com outro espaço, traço ou caixa. */
const igual = (a: string, b: string): boolean => a.replace(/[^\p{L}\d]/gu, '').toUpperCase() === b.replace(/[^\p{L}\d]/gu, '').toUpperCase();

function procurar(texto: string): string[] {
  const achados: string[] = [];
  for (const linha of texto.split('\n'))
    for (const [padrao, so] of [[DEPOIS_DA_PALAVRA, false], [DEPOIS_DO_L, true]] as const) {
      for (const m of linha.matchAll(padrao)) {
        const partes = m[1].replace(/[./-]+$/, '').split(/\s+/);
        // "LOTE 1234 VAL" e "LOTE 1234 12/2027": o que vem depois do código não é dele.
        const [primeiro, segundo] = partes;
        if (NAO_E_LOTE.test(primeiro) || DATA_OU_HORA.test(primeiro) || PESO.test(linha.slice(m.index + m[0].length - m[1].length))) continue;
        const junto = segundo && !NAO_E_LOTE.test(segundo) && !DATA_OU_HORA.test(segundo) && !PESO.test(segundo) ? `${primeiro} ${segundo}` : primeiro;
        const codigo = /\d/.test(junto) ? codigoDoLote(junto) : null;
        if (codigo && !achados.some((a) => igual(a, codigo))) achados.push(codigo);
      }
      if (!so && achados.length) break;
    }
  return achados;
}

/** `null` = a resposta não tem a forma combinada. */
export function loteDaFoto(dados: unknown): { lote: string | null } | null {
  const lidos = (dados as { resultados?: unknown } | null)?.resultados;
  if (!Array.isArray(lidos)) return null;
  const docs = lidos.filter((d): d is Documento => !!d && typeof d === 'object' && !Array.isArray(d));
  const secoes = (d: Documento) => (Array.isArray(d.secoes) ? d.secoes.map((s) => (s as Documento | null)?.texto) : []);
  const escrito = docs.flatMap((d) => [d.transcricao, ...secoes(d)]).filter((v): v is string => typeof v === 'string');
  const achados = procurar(escrito.join('\n'));
  return { lote: achados.length === 1 ? achados[0] : null };
}
