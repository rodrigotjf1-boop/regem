import { GRAU_MAXIMO, GRAU_MINIMO, lerGrau } from './cozinha-contas';

// O NÚMERO DO VISOR (SA-4), achado no que a leitura da foto escreveu. A leitura transcreve tudo o que vê (a hora, a umidade, o adesivo com
// a faixa); aqui se procura só a temperatura de agora. Na dúvida, nada: propor o número errado é pior do que pedir para a pessoa escrever.
// Quem confirma é sempre ela, e o número lido e o confirmado ficam os dois na medida.

type Documento = Record<string, unknown>;
const juntar = (partes: readonly unknown[]): string => partes.filter((v) => typeof v === 'string').join('\n');

/** A hora e a data têm números que não são temperatura. */
const HORA_OU_DATA = /\d{1,2}[:h]\d{2}(?::\d{2})?|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/gi;
/**
 * Um número solto: nem o fim de um nome ("E4", "TI-33"), nem um pedaço de outro número. Depois dele, a unidade: a de grau é a que vale; o
 * "%", a letra colada (12V) ou outra medida (60 Hz, 350 litros) dizem que ele é de outra coisa.
 */
const NUMERO =
  /(?<![\p{L}\d.,]|[\p{L}\d][−–-])([−–-]\s?)?(\d{1,3}(?:[.,]\d+)?)(?![.,]?\d)(?:\s*([°º]\s*[CF]?|graus?|celsius|[CF])(?![\p{L}\d])|(\s*%|\p{L}|\s(?:k?wh?|v|hz|kg|g|l|litros?|ml|[cm]?m|psi|bar|min(?:utos?)?|h(?:oras?)?|s(?:eg)?|rpm|btu)(?![\p{L}\d])))?/giu;
/** Antes do número: o limite do adesivo, o ajuste do aparelho, a maior e a menor do dia, ou o começo de um intervalo ("de 2 a 8"). */
const NAO_E_A_DE_AGORA = /(?:abaixo de|acima de|inferior a|superior a|menor que|maior que|at[ée]|m[áa]x\.?|m[áa]xim[ao]|m[íi]n\.?|m[íi]nim[ao]|set|set ?point|ajuste|ajustad[ao]|[<>≤≥])\s*:?\s*$|\d[^\d\n]{0,5}\s(?:a|e)\s*$|\d\s*[−–-]?\s*$/iu;
const COMECO_DE_INTERVALO = /^\s*(?:a|at[ée]|e|[−–-])\s*[−–-]?\s?\d/iu;

interface Achados {
  comGrau: Set<number>;
  soltos: Set<number>;
  /** Há um número em Fahrenheit: o solto ao lado pode ser dele. */
  fahrenheit: boolean;
}

function procurar(texto: string): Achados {
  const a: Achados = { comGrau: new Set(), soltos: new Set(), fahrenheit: false };
  for (const linha of texto.replace(HORA_OU_DATA, ' | ').split('\n'))
    for (const m of linha.matchAll(NUMERO)) {
      const [inteiro, sinal, cru, unidade, outra] = m;
      if (NAO_E_A_DE_AGORA.test(linha.slice(0, m.index)) || COMECO_DE_INTERVALO.test(linha.slice(m.index + inteiro.length))) continue;
      if (unidade && /f/i.test(unidade)) a.fahrenheit = true;
      if (outra || (unidade && /f/i.test(unidade))) continue;
      const valor = lerGrau(`${sinal ? '-' : ''}${cru}`);
      if (valor !== null && valor >= GRAU_MINIMO && valor <= GRAU_MAXIMO) (unidade ? a.comGrau : a.soltos).add(valor);
    }
  return a;
}

const unico = (s: ReadonlySet<number>): number | null => (s.size === 1 ? [...s][0] : null);

/**
 * O número que a foto mostra: primeiro no que estava ESCRITO no visor, com o grau ao lado ou sozinho; sem nada escrito, no que a leitura
 * descreveu, e aí só com o grau. Dois números diferentes = não se sabe qual é. `null` = a resposta não tem a forma combinada.
 */
export function numeroDoVisor(dados: unknown): { numero: number | null } | null {
  const lidos = (dados as { resultados?: unknown } | null)?.resultados;
  if (!Array.isArray(lidos)) return null;
  const docs = lidos.filter((d): d is Documento => !!d && typeof d === 'object' && !Array.isArray(d));
  const secoes = (d: Documento) => (Array.isArray(d.secoes) ? d.secoes.map((s) => (s as Documento | null)?.texto) : []);
  const escrito = procurar(juntar(docs.flatMap((d) => [d.transcricao, ...secoes(d)])));
  if (escrito.comGrau.size) return { numero: unico(escrito.comGrau) };
  if (escrito.fahrenheit) return { numero: null };
  if (escrito.soltos.size) return { numero: unico(escrito.soltos) };
  return { numero: unico(procurar(juntar(docs.flatMap((d) => [d.titulo, d.contexto]))).comGrau) };
}
