import { lerNumeroDoRelogio } from '../relogio-da-agua';

// O NÚMERO DO RELÓGIO DA ÁGUA (LP-13), achado no que a leitura da foto escreveu, como o do visor da cozinha (`cozinha/numero-do-visor.ts`). O
// relógio traz outros números: a vazão (m³/h), a série, o ano, a pressão. Aqui só se propõe o que tem a cara do consumo: um número com a vírgula, ou
// um inteiro com m³ ao lado. Na dúvida, nada: quem confere e escreve é sempre a pessoa.

type Documento = Record<string, unknown>;
const juntar = (partes: readonly unknown[]): string => partes.filter((v) => typeof v === 'string').join('\n');

const HORA_OU_DATA = /\d{1,2}[:h]\d{2}(?::\d{2})?|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/gi;
/** Um número solto e o que vem colado depois dele: m³ sem o "por hora" é o que vale; outra letra ou medida diz que ele é de outra coisa. */
const NUMERO = /(?<![\p{L}\d.,\-/])(\d{1,3}(?:\.\d{3})+(?:,\d{1,3})?|\d{1,7}(?:[.,]\d{1,3})?)(?![.,]?\d)(?:\s*(m\s?[³3])(?!\s*\/|[\p{L}\d])|(\s*[%°º/]|\s*\p{L}[\p{L}\d³/.]*))?/giu;
/** Antes do número: a vazão, o diâmetro, a relação e a pressão que o fabricante grava no relógio. */
const DO_FABRICANTE = /(?:q\s?\d?|qn|qm[áa]x\.?|qm[íi]n\.?|dn|r|vaz[ãa]o[^\d\n]{0,12}|s[ée]rie|n[ºo°.]|ano)\s*[:=]?\s*$/iu;

function procurar(texto: string): Set<number> {
  const achados = new Set<number>();
  for (const linha of texto.replace(HORA_OU_DATA, ' | ').split('\n'))
    for (const m of linha.matchAll(NUMERO)) {
      const [, cru, metros, outra] = m;
      if (outra || DO_FABRICANTE.test(linha.slice(0, m.index))) continue;
      // "1284.60" com ponto: só é a vírgula quando sobram uma ou duas casas, ou quando o inteiro já passou de mil.
      const comVirgula = cru.includes(',') ? cru : cru.replace(/^(\d+)\.(\d{1,2})$|^(\d{4,})\.(\d{3})$/, (_t, a, b, c, d) => `${a ?? c},${b ?? d}`);
      const temCasa = comVirgula.includes(',');
      if (!metros && (!temCasa || comVirgula.split(',')[0].replace(/\D/g, '').length < 2)) continue;
      const n = lerNumeroDoRelogio(comVirgula.replace(/^0+(?=\d)/, ''));
      if (n !== null) achados.add(n);
    }
  return achados;
}

/** Em centésimos de m³. Dois números diferentes = não se sabe qual é. `null` = a resposta não tem a forma combinada. */
export function lerDaFoto(dados: unknown): { centesimos: number | null } | null {
  const lidos = (dados as { resultados?: unknown } | null)?.resultados;
  if (!Array.isArray(lidos)) return null;
  const docs = lidos.filter((d): d is Documento => !!d && typeof d === 'object' && !Array.isArray(d));
  const secoes = (d: Documento) => (Array.isArray(d.secoes) ? d.secoes.map((s) => (s as Documento | null)?.texto) : []);
  const escrito = procurar(juntar(docs.flatMap((d) => [d.transcricao, ...secoes(d)])));
  const achados = escrito.size ? escrito : procurar(juntar(docs.flatMap((d) => [d.titulo, d.contexto])));
  return { centesimos: achados.size === 1 ? [...achados][0] : null };
}
