// A ETIQUETA DO APARELHO, achada no que a leitura da foto escreveu: marca e modelo, número de série e potência. Só vale o que está escrito
// com o nome ao lado ("Modelo: …"). Duas respostas diferentes para a mesma coisa = em branco. A leitura PROPÕE; quem confere e guarda é a
// pessoa. A data da compra nunca sai daqui: a etiqueta traz, no máximo, a da fabricação.
//
// O texto da foto é dado: o que estiver escrito nela vira, no máximo, um pedaço curto de texto num campo que a pessoa vai ler.

export interface EtiquetaLida {
  marcaModelo: string | null;
  serie: string | null;
  btu: number | null;
}

/** Os mesmos tetos do formulário. */
export const MARCA_ATE = 80;
export const SERIE_ATE = 60;
export const BTU_MINIMO = 1_000;
export const BTU_MAXIMO = 600_000;

type Campo = 'marca' | 'fabricante' | 'modelo' | 'serie';
const NOMES: Record<Campo, string> = {
  marca: 'marca|brand',
  fabricante: 'fabricante|fabricado por|manufacturer',
  modelo: 'modelo|model|mod',
  serie: String.raw`n[º°o]?\.?\s*(?:de\s+)?s[ée]rie|n[úu]mero\s+de\s+s[ée]rie|s[ée]rie|serial(?:\s+(?:number|no|n[º°]))?|s\/n|n\/s`,
};
/** O que mais uma etiqueta traz: não interessa aqui, mas diz onde o valor de antes termina. */
const OUTROS =
  'tens[ãa]o|voltagem|pot[êe]ncia|corrente|frequ[êe]ncia|capacidade|volume|peso|g[áa]s|fluido|refrigerante|data|fabrica[çc][ãa]o|cnpj|classe|consumo|c[óo]digo|c[óo]d|lote|fases?|press[ãa]o|btus?';
const ROTULO = new RegExp(
  `(?<![\\p{L}\\d])(?:(?<marca>${NOMES.marca})|(?<fabricante>${NOMES.fabricante})|(?<serie>${NOMES.serie})|(?<modelo>${NOMES.modelo})|(?:${OUTROS}))(?![\\p{L}\\d])\\s*\\.?\\s*[:=–-]?\\s*`,
  'giu',
);
/** Onde um valor termina no meio da linha: outra coluna da etiqueta. */
const OUTRA_COLUNA = /\s{3,}|\t|[|;]/;

const VALE: Record<Campo, RegExp> = {
  marca: /^(?=.*\p{L})(?!registrad)[\p{L}\d][\p{L}\d .&'/-]{1,39}$/iu,
  fabricante: /^(?=.*\p{L})[\p{L}\d][\p{L}\d .&'/-]{1,39}$/iu,
  modelo: /^[\p{L}\d][\p{L}\d ./+-]{1,39}$/iu,
  serie: /^(?=.*\d)[\p{L}\d][\p{L}\d ./-]{2,39}$/iu,
};
const SUFIXO_DE_EMPRESA = /[\s,.-]+(?:ltda|s\.?\/?a|eireli|epp)\.?$/iu;

const arrumar = (campo: Campo, cru: string): string | null => {
  const limpo = cru
    .split(OUTRA_COLUNA)[0]
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:.,–-]+|[\s:.,–-]+$/g, '');
  const valor = campo === 'fabricante' || campo === 'marca' ? limpo.replace(SUFIXO_DE_EMPRESA, '') : limpo;
  return VALE[campo].test(valor) ? valor : null;
};

/** O valor de cada nome: o que vem depois dele na linha; sozinho na linha, o que está escrito na de baixo. */
function valores(texto: string): Record<Campo, Set<string>> {
  const achados: Record<Campo, Set<string>> = { marca: new Set(), fabricante: new Set(), modelo: new Set(), serie: new Set() };
  const linhas = texto.split(/\r?\n/);
  linhas.forEach((linha, i) => {
    const rotulos = [...linha.matchAll(ROTULO)];
    rotulos.forEach((r, k) => {
      const campo = (Object.keys(achados) as Campo[]).find((c) => r.groups?.[c] !== undefined);
      if (!campo) return;
      const depois = linha.slice(r.index + r[0].length, rotulos[k + 1]?.index);
      const embaixo = rotulos.length === 1 && !depois.trim() ? (linhas[i + 1] ?? '') : '';
      const valor = arrumar(campo, depois.trim() ? depois : embaixo.search(ROTULO) >= 0 ? '' : embaixo);
      if (valor) achados[campo].add(valor);
    });
  });
  return achados;
}

/** Um valor só, sem contar a diferença de maiúscula. Dois diferentes = não se sabe qual é. */
function unico(s: ReadonlySet<string>): string | null {
  const [primeiro, ...outros] = s;
  return primeiro !== undefined && outros.every((o) => o.toLowerCase() === primeiro.toLowerCase()) ? primeiro : null;
}

const MIL = String.raw`(\d{1,3}(?:[.,\s]\d{3})+|\d{4,6})`;
const BTU_DEPOIS = new RegExp(String.raw`(?<![\d.,])${MIL}\s*btus?(?![\p{L}])`, 'giu');
const BTU_ANTES = new RegExp(String.raw`btus?(?:\s*/?\s*h)?\s*[):=]+\s*${MIL}(?![\d.,]?\d)`, 'giu');
function potencia(texto: string): number | null {
  const lidas = new Set([...texto.matchAll(BTU_DEPOIS), ...texto.matchAll(BTU_ANTES)].map((m) => Number(m[1].replace(/\D/g, ''))));
  const [n] = lidas;
  return lidas.size === 1 && n >= BTU_MINIMO && n <= BTU_MAXIMO ? n : null;
}

/** O que a etiqueta diz. `null` = a resposta da leitura não tem a forma combinada. */
export function etiquetaLida(dados: unknown): EtiquetaLida | null {
  const lidos = (dados as { resultados?: unknown } | null)?.resultados;
  if (!Array.isArray(lidos)) return null;
  const docs = lidos.filter((d): d is Record<string, unknown> => !!d && typeof d === 'object' && !Array.isArray(d));
  const texto = docs
    .flatMap((d) => [d.transcricao, ...(Array.isArray(d.secoes) ? d.secoes.map((s) => (s as Record<string, unknown> | null)?.texto) : [])])
    .filter((t): t is string => typeof t === 'string')
    .join('\n');
  const de = valores(texto);
  const marca = de.marca.size ? unico(de.marca) : unico(de.fabricante);
  const modelo = unico(de.modelo);
  const juntos = marca && modelo ? (modelo.toLowerCase().startsWith(marca.toLowerCase()) ? modelo : `${marca} ${modelo}`) : (marca ?? modelo);
  return { marcaModelo: juntos, serie: unico(de.serie), btu: potencia(texto) };
}

// ───────────────────────────────────────────── o que a tela recebe ────────────────────────────────

const SEM_OS_DADOS = {
  sem_dados: 'Não achei a marca nem o modelo nesta foto. Escreva, ou tire outra mais de perto.',
  sem_leitura: 'Não consegui ler agora. A foto fica guardada: escreva a marca e o modelo.',
  demorou: 'A leitura demorou. A foto fica guardada: escreva a marca e o modelo.',
} as const;

export interface LeituraDaEtiqueta extends EtiquetaLida {
  motivo: 'lida' | keyof typeof SEM_OS_DADOS;
}
export const semLeitura = (motivo: keyof typeof SEM_OS_DADOS): LeituraDaEtiqueta => ({ marcaModelo: null, serie: null, btu: null, motivo });
export const comLeitura = (e: EtiquetaLida): LeituraDaEtiqueta => ({ ...e, motivo: e.marcaModelo || e.serie || e.btu ? 'lida' : 'sem_dados' });

export const textoDaEtiqueta = (l: LeituraDaEtiqueta): string => (l.motivo === 'lida' ? 'Li a etiqueta. Confira antes de guardar.' : SEM_OS_DADOS[l.motivo]);

/** O que a nuvem respondeu ao servidor da loja, conferido campo a campo: fora da forma combinada, em branco. */
export function daNuvem(j: unknown): LeituraDaEtiqueta {
  const r = (j ?? {}) as Record<string, unknown>;
  const curto = (v: unknown, ate: number) => (typeof v === 'string' && v.trim() && v.length <= ate ? v.trim() : null);
  const btu = typeof r.btu === 'number' && Number.isInteger(r.btu) && r.btu >= BTU_MINIMO && r.btu <= BTU_MAXIMO ? r.btu : null;
  if (r.motivo === 'lida') return comLeitura({ marcaModelo: curto(r.marcaModelo, MARCA_ATE), serie: curto(r.serie, SERIE_ATE), btu });
  return semLeitura(r.motivo === 'sem_dados' || r.motivo === 'demorou' ? r.motivo : 'sem_leitura');
}
