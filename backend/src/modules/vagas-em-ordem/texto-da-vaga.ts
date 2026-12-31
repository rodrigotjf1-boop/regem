import { semAcento } from '../../common/texto-que-promete-pressa';
import { quandoEscrito, type HorarioDaVaga } from './vagas.contas';

// O TEXTO DA VAGA (CV-12 e CV-13; protótipo `mockups/regem-campanhas-e-vagas.html`): o que a loja copia para cada lugar, e o que a lei não
// deixa escrever nele. O Regem não publica em site nenhum e não entra na conta de ninguém: quem cola é a pessoa.
//
// A lei: a Lei 9.029/1995 (art. 1º) proíbe limitar o acesso ao trabalho por sexo, origem, raça, cor, estado civil, situação familiar,
// deficiência, idade, entre outros; o art. 442-A da CLT proíbe exigir mais de 6 meses de experiência. A aparência segue a mesma regra:
// é escolher por algo que o trabalho não pede. Regra fixa, com as frases dos dois lados em `texto-da-vaga.spec.ts`. Ela segura o texto
// antes de guardar, venha ele da pessoa, do Regem ou da IA.

export const LUGARES = [
  { codigo: 'catho', nome: 'Catho' },
  { codigo: 'infojobs', nome: 'InfoJobs' },
  { codigo: 'sine', nome: 'Sine' },
] as const;
export type Lugar = (typeof LUGARES)[number]['codigo'];
export const ehLugar = (v: unknown): v is Lugar => LUGARES.some((l) => l.codigo === v);
export const nomeDoLugar = (l: Lugar): string => LUGARES.find((x) => x.codigo === l)!.nome;

export const LETRAS_DO_TEXTO = 1200;
/** O código que o link leva e o nome do site: a ficha que veio de lá conta como dele. */
export const sitesDaVaga = (): Record<string, string> => Object.fromEntries(LUGARES.map((l) => [l.codigo, l.nome]));

export type RegraDaVaga = 'sexo' | 'idade' | 'aparencia' | 'familia' | 'origem' | 'saude' | 'experiencia';
export interface NormaDaVaga {
  nome: string;
  url: string;
  /** O dia em que o texto foi aberto e lido. */
  lidaEm: string;
}
const DISCRIMINACAO: NormaDaVaga = { nome: 'Lei 9.029/1995, art. 1º', url: 'https://www.planalto.gov.br/ccivil_03/leis/l9029.htm', lidaEm: '2026-12-31' };
const EXPERIENCIA_NA_CLT: NormaDaVaga = { nome: 'CLT, art. 442-A (Lei 11.644/2008)', url: 'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2008/lei/l11644.htm', lidaEm: '2026-12-31' };
export interface AchadoDaVaga {
  regra: RegraDaVaga;
  trecho: string;
  motivo: string;
  lei: NormaDaVaga;
}

const MOTIVO: Readonly<Record<RegraDaVaga, string>> = {
  sexo: 'Não dá para escolher por sexo.',
  idade: 'Não dá para escolher por idade. "18 anos ou mais" pode, quando o turno passa das 22h.',
  aparencia: 'Não dá para escolher por aparência.',
  familia: 'Não dá para escolher por estado civil, filhos ou gravidez.',
  origem: 'Não dá para escolher por raça, cor, origem ou religião.',
  saude: 'Não dá para escolher por saúde ou deficiência.',
  experiencia: 'Não dá para exigir mais de 6 meses de experiência. "Experiência ajuda" pode.',
};

const RUA = '(?:[Rr]ua|[Aa]venida|[Aa]v\\.?|[Aa]lameda|[Tt]ravessa|[Ee]strada|[Rr]odovia|[Ll]adeira)';
const LIGACAO = '(?:d[aeo]s?[ \\t]+|e[ \\t]+)*';
/** O nome de um lugar, com as maiúsculas de como foi escrito: "Rua Homem de Melo", "Colégio Cristão". Para no fim da linha e na vírgula. */
const NOME_DE_LUGAR: readonly RegExp[] = [
  new RegExp(
    `(?<![\\p{L}\\d])(?:${RUA}|[Pp]raça|[Ll]argo|[Vv]ila|[Jj]ardim|[Pp]arque|[Bb]airro|[Ss]hopping|[Mm]etrô|[Ee]stação|[Tt]erminal|[Pp]onte|[Hh]ospital|[Ii]greja|[Cc]olégio|[Ee]scola|[Uu]niversidade)` +
      `[ \\t]+${LIGACAO}\\p{Lu}\\p{Ll}+(?:[ \\t]+${LIGACAO}\\p{Lu}\\p{Ll}+)*`,
    'gu',
  ),
  // Na rua escrita sem maiúscula, só a palavra logo depois dela.
  new RegExp(`(?<![\\p{L}\\d])${RUA}[ \\t]+${LIGACAO}\\p{L}+`, 'gu'),
];

/** O que parece e não é: some do texto antes da procura, sem mudar o lugar do resto. */
const NAO_CONTA: readonly RegExp[] = [
  // Os nomes conhecidos, de lugar e de data.
  /\bnossa\s+senhora\b|\b(?:barao\s+)?homem\s+de\s+melo\b|\bgarota\s+de\s+ipanema\b|\bcafe\s+moca\b|\bdia\s+(?:internacional\s+)?d[ao]s?\s+(?:home(?:m|ns)|mulher(?:es)?|namorados)\b/g,
  /\b(?:igrejas?|colegio|escola|hospital|universidade|faculdade|centro|creche)\s+(?:\w+\s+)?(?:evangelic|catolic|crist|espirit)\w*/g,
  // Os dois lado a lado: a vaga é de todo mundo.
  /\b(?:home(?:m|ns)|rapaz(?:es)?|masculino|senhores)\s*(?:,|e|ou|\/)\s*(?:as\s+|os\s+)?(?:mulher(?:es)?|mocas?|feminino|senhoras)\b/g,
  /\b(?:mulher(?:es)?|mocas?|feminino|senhoras)\s*(?:,|e|ou|\/)\s*(?:as\s+|os\s+)?(?:home(?:m|ns)|rapaz(?:es)?|masculino|senhores)\b/g,
  /\b(?:ambos|os\s+dois|qualquer)\s+(?:os\s+)?sexos?\b/g,
  // O lugar de trabalho, e não a pessoa.
  /\b(?:banheiros?|vestiarios?|sanitarios?|publico|moda|roupas?|uniformes?)\s+(?:\w+\s+)?(?:masculin|feminin)[oa]s?\b/g,
  /\b(?:atender|servir|receber|recepcionar|prioridade\s+(?:a|para|de))\s+(?:bem\s+)?(?:(?:[oa]s\s+)?(?:senhoras?|senhores|mocas?|criancas?|idosos?|familias?|jovens|casais|gestantes?|gravidas?)(?:\s*,\s*|\s+e\s+|\b))+/g,
  /\b(?:publico|ambiente|clientela|bar)\s+(?:mais\s+)?jovem\b/g,
  /\b(?:camis\w+|calcas?|blusas?|tenis|sapatos?|avental|aventais|roupas?|uniformes?|toucas?|meias?|bones?|dolmas?)\b[^.\n]{0,30}?\b(?:branc|negr|pard)[oa]s?\b/g,
  /\b(?:pratos?|lanches?|loja|casa|ambientes?|mesas?|montagens?|salao|vitrines?|espaco|lugar|cardapio|carnes?|cortes?)\b[^.\n,;]{0,25}?\b(?:bonit|magr)[oa]s?\b/g,
  /\b(?:auxilio|ajuda|creche|salario)\b[^.\n,;]{0,25}?\bfilhos?(?:\s+pequenos?)?\b/g,
  /\b(?:somos|temos|nossa\s+(?:casa|empresa|equipe|loja))\b[^.\n]{0,40}?\b\d{1,2}\s+anos\s+de\s+experiencia\b/g,
  // A idade que a lei pede no turno da noite.
  /\b(?:maior(?:es)?\s+de\s+(?:18|dezoito)(?:\s+anos)?|(?:18|dezoito)\s+anos\s+(?:ou\s+mais|completos|para\s+cima)|(?:ter|tenha|com|a\s+partir\s+de|acima\s+de|minimo\s+de|minimo)\s+(?:de\s+)?(?:18|dezoito)\s+anos|\+\s*18|18\s*\+)/g,
  /\b(?:nao|proibid\w+|vedad\w+)\b[^.\n]{0,40}?\bmenor(?:es)?\s+de\s+(?:18|dezoito)(?:\s+anos)?\b/g,
  // A loja falando dela mesma: "há 12 anos no bairro", "casa com 30 anos de história".
  /\b(?:ha|faz|desde|com)\s+(?:mais\s+de\s+)?\d{1,3}\s+anos\s+(?:n[oa]s?|de\s+(?:historia|mercado|casa|tradicao|existencia|bairro)|servindo|atendendo|funcionando)\b/g,
  /\bjovem\s+aprendiz\b/g,
  // O doce.
  /\b(?:bem|bens|bolos?|biscoitos?|docinhos?)[\s-]+casad(?:o|os|inho|inhos)\b/g,
];

const REGRAS: ReadonlyArray<{ regra: RegraDaVaga; res: readonly RegExp[]; lei?: NormaDaVaga }> = [
  {
    regra: 'sexo',
    res: [
      /\b(?:rapaz(?:es)?|mocas?|mocinhas?|menin[oa]s?|garot[oa]s?|home(?:m|ns)|mulher(?:es)?|senhoras?)\b/,
      /\b(?:do\s+)?sexo\s+(?:masculino|feminino)\b/,
      /\b(?:candidat[oa]s?|vagas?|pessoas?|equipe|atendentes?|funcionari[oa]s?|so|somente|apenas|preferencia(?:lmente)?)\s+(?:para\s+)?(?:o\s+)?(?:publico\s+)?(?:masculin|feminin)[oa]s?\b/,
    ],
  },
  {
    regra: 'idade',
    res: [
      /\b(?:ate|maximo(?:\s+de)?|no\s+maximo|menos\s+de|abaixo\s+de|menor(?:es)?\s+de)\s+(?:os\s+)?\d{2}\s+anos\b/,
      /\b(?:entre|de)\s+\d{2}\s+(?:e|a|ate)\s+\d{2}\s+anos\b/,
      /\b\d{2}\s+(?:a|ate)\s+\d{2}\s+anos\b/,
      /\bidade\s+(?:maxima|limite|ideal|entre|ate|de)\b/,
      /\b(?:jovem|jovens|novinh[oa]s?|gente\s+nova|pessoas?\s+(?:nova|jove[mn])s?)\b/,
      /\b(?:nao\s+(?:pode|aceit\w+)|sem|exceto|menos)\s+(?:pessoas?\s+)?(?:idos[oa]s?|velh[oa]s?|mais\s+velh[oa]s?|aposentad[oa]s?)\b/,
    ],
  },
  {
    regra: 'aparencia',
    res: [
      /\bbo?a?\s*aparencia\b/,
      /\b(?:boa|otima|excelente)\s+(?:apresentacao(?:\s+pessoal)?|estampa|imagem)\b/,
      /\baparencia\s+(?:boa|agradavel|impecavel|fisica)\b/,
      // Só quando fala da pessoa: o ambiente bonito, a carne magra e a escala em forma de rodízio são da loja.
      /\b(?:pessoas?|gente|alguem|candidat[oa]s?|atendentes?|garcons?|garconetes?|recepcionistas?|equipe|procur\w+|busc\w+|quer\w+|so|somente|apenas|ser|seja|sejam)\s+(?:(?:uma?|que|sejam?|muito|bem|mais|alguem|pessoas?|gente)\s+){0,3}(?:bonit|magr|lind)[oa]s?\b/,
      /\b(?:pessoas?|gente|alguem|candidat[oa]s?|corpo|fisico|estar|esteja|estejam)\s+em\s+(?:boa\s+|otima\s+)?forma\b(?!\s+de)/,
      /\b(?:boa|otima|excelente)\s+forma(?:\s+fisica)?\b(?!\s+de)|\bforma\s+fisica\b|\bporte\s+(?:fisico|atletico)\b/,
      /\bcorpo\s+(?:bonito|atletico|malhado|sarado|definido|magro|perfeito|esbelto)\b/,
      /\b(?:sem\s+tatuag\w+|tatuag\w+\s+nao|foto\s+de\s+(?:corpo|rosto))\b/,
      // "Mandar foto da bancada limpa" é tarefa, e não aparência.
      /\b(?:envi\w+|mand\w+|anex\w+|curriculo)\b[^\n.!?]{0,25}\b(?:com\s+)?foto\b(?!\s+d[aeo]s?\s+(?!corpo|rosto|perfil|candidat))/,
    ],
  },
  {
    regra: 'familia',
    res: [
      /\b(?:solteir|casad|divorciad|viuv)[oa]s?\b/,
      // "Vestiário separado", "pedidos separados" e "o lixo tem de ser separado" são da loja: aqui, só junto da pessoa.
      /\b(?:pessoas?|candidat[oa]s?|gente|alguem|home(?:m|ns)|mulher(?:es)?)\s+separad[oa]s?\b/,
      /\bestado\s+civil\b/,
      /\b(?:sem|nao\s+(?:ter|tenha|pode\s+ter)|que\s+nao\s+tenham?)\s+filhos?\b/,
      /\b(?:filhos?\s+pequenos?|gravid[ae]s?|gestantes?|gravidez)\b/,
    ],
  },
  {
    regra: 'origem',
    res: [
      /\b(?:pessoas?|candidat[oa]s?|gente|pele|cor|atendentes?|equipe|so|somente|apenas|preferencia(?:\s+por)?)\s+(?:de\s+pele\s+)?(?:branc|negr|pard|moren|loir)[oa]s?\b/,
      // Só a religião: o Espírito Santo, o espírito de equipe e o Cristo Redentor passam.
      /\b(?:evangelic[oa]s?|catolic[oa]s?|crist(?:a|as|ao|aos)|espiritas?)\b/,
      /\b(?:nao\s+(?:pode|aceit\w+)|sem|exceto|so|somente|apenas)\s+(?:nordestin[oa]s?|estrangeir[oa]s?|venezuelan[oa]s?|haitian[oa]s?|brasileir[oa]s?)\b/,
      /\bpessoas?\s+de\s+cor\b/,
    ],
  },
  {
    regra: 'saude',
    res: [
      /\b(?:sem|nao\s+(?:pode|ter|tenha|aceit\w+))\s+(?:ter\s+)?(?:nenhuma?\s+)?(?:deficien\w+|doencas?|problemas?\s+de\s+saude|restric(?:ao|oes)\s+(?:de\s+saude|medicas?))\b/,
      /\b(?:boa|perfeita|otima)\s+saude\b/,
      /\b(?:hiv|aids|perfeitas\s+condicoes\s+fisicas)\b/,
    ],
  },
  {
    regra: 'experiencia',
    lei: EXPERIENCIA_NA_CLT,
    res: [
      /\b(?:(?:com|exig\w+|necessari\w+|precisa(?:\s+de)?|minimo(?:\s+de)?|no\s+minimo|pelo\s+menos|ter|obrigatori\w+)\s+)(?:de\s+)?(?:(?:[7-9]|1[0-9]|2[0-4])\s+mes(?:es)?|(?:\d{1,2}|um|dois|tres|quatro|cinco)\s+anos?)\s+(?:de\s+|na\s+|com\s+|em\s+)?(?:experiencia|chapa|funcao|cozinha|area|pratica)\b/,
      /\bexperiencia\s+(?:minima\s+|comprovada\s+|obrigatoria\s+)?(?:de\s+)?(?:no\s+minimo\s+|pelo\s+menos\s+|minimo\s+de\s+|mais\s+de\s+)?(?:(?:[7-9]|1[0-9]|2[0-4])\s+mes(?:es)?|(?:\d{1,2}|um|dois|tres|quatro|cinco)\s+anos?)\b/,
    ],
  },
];

const vazio = (m: string): string => m.replace(/[^\n]/g, ' ');

/**
 * O que a lei não deixa neste texto. Vazio: pode copiar. Uma linha por regra, com o pedaço como foi escrito.
 * `daLoja` é o que veio do cadastro (`doCadastro`): a loja "Nossa Senhora" não escolheu ninguém pelo nome dela.
 */
export function oQueNaoPodeNaVaga(cru: string | null | undefined, daLoja: readonly string[] = []): AchadoDaVaga[] {
  const texto = (cru ?? '').normalize('NFC');
  const semNomes = daLoja.map((n) => n.normalize('NFC').trim()).filter(Boolean).reduce((r, n) => r.split(n).join(vazio(n)), texto);
  const semLugares = NOME_DE_LUGAR.reduce((r, re) => r.replace(re, vazio), semNomes);
  const t = NAO_CONTA.reduce((r, re) => r.replace(re, vazio), semAcento(semLugares));
  const achados: Array<AchadoDaVaga & { de: number }> = [];
  for (const { regra, res, lei } of REGRAS) {
    const primeiro = res.flatMap((r) => { const m = r.exec(t); return m ? [{ de: m.index, ate: m.index + m[0].length }] : []; }).sort((a, b) => a.de - b.de)[0];
    if (primeiro) achados.push({ regra, trecho: texto.slice(primeiro.de, primeiro.ate).trim(), motivo: MOTIVO[regra], lei: lei ?? DISCRIMINACAO, de: primeiro.de });
  }
  return achados.sort((a, b) => a.de - b.de).map(({ de: _de, ...a }) => a);
}

export interface DadosDaVaga extends Pick<HorarioDaVaga, 'dias' | 'entrada' | 'saida'> {
  funcao: string;
  empresa: string;
  loja: string;
  /** "comida no turno", "vale-transporte": os benefícios da Página de vagas. */
  beneficios: readonly string[];
  /** O texto que a loja guardou no lugar do pronto. */
  texto: string | null;
}

const minuscula = (t: string): string => (/^[A-ZÀ-Ú][a-zà-ú]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const semPonto = (t: string): string => t.trim().replace(/[.;,]+$/, '');
const juntar = (p: readonly string[]): string => (p.length < 2 ? (p[0] ?? '') : `${p.slice(0, -1).join(', ')} e ${p[p.length - 1]}`);

/** "Chapa, na Burger da Praça, Loja Centro.": a linha que diz qual é a vaga e onde. */
const cabecalho = (d: DadosDaVaga): string => `${d.funcao}, na ${d.empresa}${d.loja && d.loja !== d.empresa ? `, ${d.loja}` : ''}.`;

/** O que o texto leva do cadastro, do maior para o menor: a linha de cima, o nome da empresa e o da loja. */
export const doCadastro = (d: DadosDaVaga): string[] => [cabecalho(d), d.empresa, d.loja];

/** O texto pronto da vaga, sem o convite do fim: o que o trabalho pede e o que a loja oferece, só com o que está no cadastro. */
export function textoPronto(d: DadosDaVaga): string {
  const oferece = juntar(['Carteira assinada', ...d.beneficios.map(semPonto).filter((b) => b && !/carteira\s+assinada/i.test(b)).map(minuscula)]);
  return [cabecalho(d), `${quandoEscrito(d)}.`, `${oferece}.`, 'Experiência ajuda, mas não é obrigatória.'].join('\n');
}

/** O texto para colar num lugar: o da loja, ou o pronto, com o link da página de vagas marcado com o lugar. */
export function textoDoLugar(d: DadosDaVaga, link: string | null): string {
  const daLoja = d.texto?.trim();
  const corpo = !daLoja ? textoPronto(d) : daLoja.startsWith(cabecalho(d)) ? daLoja : `${cabecalho(d)}\n${daLoja}`;
  return link ? `${corpo}\nMande a sua ficha pela nossa página de vagas: ${link}` : corpo;
}

/** O link da página com a marca do lugar: é ele que diz de onde a ficha veio. */
export const linkDoLugar = (daPagina: string, lugar: Lugar): string => `${daPagina}?o=${lugar}`;
