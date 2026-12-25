import { ehDia } from '../../common/regras-escala';
import { deFora } from './governo.textos';

// O DIÁRIO DA JUSTIÇA (CG-9) — as regras puras: o nome que se procura, por que uma publicação apareceu, o trecho em volta do nome e a
// leitura do que a fonte devolve. Sem banco e sem rede (`diario.fonte.ts` é quem chama).
//
// ⚠️ O texto da publicação é DADO de fora: sai daqui sem marcação, sem endereço e sem o que não se vê, e ninguém obedece ao que estiver
// escrito nele. O nome das pessoas, o número do processo e o texto não vão a log.

export type NomeProcurado = 'razao_social' | 'fantasia' | 'outro';
/** Como a frase chama cada nome: "parece a…", "igual à…". */
const CHAMADO: Record<NomeProcurado, { o: string; ao: string }> = {
  razao_social: { o: 'a razão social', ao: 'à razão social' },
  fantasia: { o: 'o nome fantasia', ao: 'ao nome fantasia' },
  outro: { o: 'o outro nome que você pediu', ao: 'ao outro nome que você pediu' },
};

// ─── O nome ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Só letras e números, sem acento, em maiúscula, com um espaço entre as palavras: é assim que se compara. */
export function nomeParaComparar(nome: unknown): string {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** O tipo da sociedade no fim do nome: cada publicação escreve de um jeito, ou nem escreve. */
const SOCIEDADE = /(?:[\s,.-]+(?:ltda|limitada|me|epp|eireli|slu|s\s?[/.]?\s?a|unipessoal)\.?)+\s*$/i;

/**
 * O nome sem o "Ltda.", o "ME" e parecidos: é por ele que se procura. Com o "Ltda" no fim, a fonte só devolve a publicação que o
 * escreveu igual (medido em 25/12/2026: nenhuma com ele, 69 sem ele).
 */
export function semSociedade(nome: string): string {
  const inteiro = nome.trim();
  return inteiro.replace(SOCIEDADE, '').replace(/[\s,.-]+$/, '') || inteiro;
}

/** Curto demais, a busca traz o país inteiro. */
export const LETRAS_DO_NOME = 5;
export const nomeServe = (nome: string): boolean => nomeParaComparar(semSociedade(nome)).replace(/ /g, '').length >= LETRAS_DO_NOME;

export interface PorQueApareceu {
  igual: boolean;
  frase: string;
}

const palavras = (nome: string): string[] => nome.split(' ').filter(Boolean);
const comE = (p: string[]): string => (p.length <= 1 ? p.join('') : `${p.slice(0, -1).join(', ')} e ${p[p.length - 1]}`);

/**
 * "Igual à razão social." ou "Parece a razão social: sem o "ç" e sem o "Ltda."." A fonte compara sem acento e por pedaço, e quem decide
 * se é a empresa é a pessoa: a frase só diz o que está diferente.
 */
export function porQueApareceu(procurado: string, achado: string, qual: NomeProcurado): PorQueApareceu {
  const nome = CHAMADO[qual];
  const [p, a, curto] = [nomeParaComparar(procurado), nomeParaComparar(achado), nomeParaComparar(semSociedade(procurado))];
  const onde = ` ${a} `.indexOf(` ${curto} `);
  if (!curto || onde < 0) return { igual: false, frase: `Parece ${nome.o}, escrito de outro jeito na publicação.` };

  const diferencas: string[] = [];
  const [escrito, publicado] = [procurado, achado].map((s) => s.normalize('NFC').toLowerCase());
  if (escrito.includes('ç') && !publicado.includes('ç')) diferencas.push('sem o "ç"');
  const acento = /[áàâãéêíóôõúü]/;
  if (acento.test(escrito) && !acento.test(publicado)) diferencas.push('sem os acentos');

  // O tipo da sociedade pode faltar na publicação; o que sobra do nome achado, dos dois lados do pedaço procurado, está a mais.
  const sociedade = p.slice(curto.length).trim();
  let depois = a.slice(onde + curto.length).trim();
  if (sociedade) {
    if (` ${depois} `.startsWith(` ${sociedade} `)) depois = depois.slice(sociedade.length).trim();
    else diferencas.push(`sem o "${procurado.trim().slice(semSociedade(procurado).length).replace(/^[\s,.-]+/, '')}"`);
  }
  const aMais = [...palavras(a.slice(0, onde)), ...palavras(depois)].map((x) => `"${x.charAt(0)}${x.slice(1).toLowerCase()}"`);
  if (aMais.length) diferencas.push(`com ${comE(aMais.slice(0, 4))} a mais`);

  return diferencas.length ? { igual: false, frase: `Parece ${nome.o}: ${comE(diferencas)}.` } : { igual: true, frase: `Igual ${nome.ao}.` };
}

/** Os nomes que o presidente confirmou, sem repetir a mesma busca. */
export interface NomeParaProcurar {
  qual: NomeProcurado;
  /** Como ele confirmou. */
  nome: string;
  /** O que vai na busca. */
  termo: string;
}
export function nomesParaProcurar(a: { razaoSocial: string | null; fantasia: string | null; outro: string | null }): NomeParaProcurar[] {
  const out: NomeParaProcurar[] = [];
  const vistos = new Set<string>();
  for (const [qual, nome] of [['razao_social', a.razaoSocial], ['fantasia', a.fantasia], ['outro', a.outro]] as const) {
    if (!nome || !nomeServe(nome)) continue;
    const termo = semSociedade(nome).replace(/\s+/g, ' ');
    const chave = nomeParaComparar(termo);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push({ qual, nome, termo });
  }
  return out;
}

// ─── O trecho ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const TRECHO_MAX = 600;
/** O texto inteiro de uma publicação passa pouco de 14 mil letras; daqui para cima não se lê. */
const TEXTO_MAX = 60_000;

const ENTIDADES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ordm: 'º', ordf: 'ª', deg: '°', sect: '§', ndash: '-', mdash: '-',
};
const ACENTOS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' };

function entidade(dec: string | undefined, hex: string | undefined, nome: string | undefined): string {
  if (nome) {
    const letra = /^([a-z])(acute|grave|circ|tilde|uml|cedil)$/i.exec(nome);
    if (letra) return (letra[1] + ACENTOS[letra[2].toLowerCase()]).normalize('NFC');
    return ENTIDADES[nome.toLowerCase()] ?? ' ';
  }
  const n = dec ? Number(dec) : parseInt(hex!, 16);
  return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
}

/** O texto sem as marcas do HTML. O que está dentro de um `script` ou de um `style` sai junto. Uma passada só, do começo ao fim. */
export function semHtml(texto: string): string {
  const baixo = texto.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const partes: string[] = [];
  let i = 0;
  while (i < texto.length) {
    const abre = texto.indexOf('<', i);
    if (abre < 0) break;
    partes.push(texto.slice(i, abre));
    if (!/[a-z/!?]/.test(baixo.charAt(abre + 1))) {
      partes.push('<');
      i = abre + 1;
      continue;
    }
    const mudo = ['script', 'style'].find((t) => baixo.startsWith(`<${t}`, abre));
    const fim = texto.indexOf('>', mudo ? baixo.indexOf(`</${mudo}`, abre) : abre);
    partes.push(' ');
    // Uma marca que não fecha leva o resto embora: não dá para saber onde o texto recomeça.
    i = fim < abre || (mudo && baixo.indexOf(`</${mudo}`, abre) < 0) ? texto.length : fim + 1;
  }
  partes.push(texto.slice(i));
  return partes.join('').replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (_m, dec, hex, nome) => entidade(dec, hex, nome));
}

/** O pedaço em volta do nome (o texto inteiro fica no Diário). Sem o nome no texto, o começo. */
export function trechoDaPublicacao(texto: unknown, nome: string): string {
  const limpo = deFora(semHtml(String(texto ?? '').slice(0, TEXTO_MAX)), TEXTO_MAX);
  if (limpo.length <= TRECHO_MAX) return limpo;
  // Letra por letra, para o texto comparado ter o MESMO tamanho do original: a posição vale nos dois.
  const semAcento = Array.from(limpo, (c) => {
    const x = c.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
    return x.length === c.length ? x : c;
  }).join('');
  const comeco = palavras(nomeParaComparar(semSociedade(nome))).slice(0, 2).join(' ');
  const onde = comeco ? Math.max(semAcento.indexOf(comeco), 0) : 0;
  const de = Math.max(0, Math.min(onde - TRECHO_MAX / 2, limpo.length - TRECHO_MAX));
  const ate = de + TRECHO_MAX;
  return `${de > 0 ? '…' : ''}${limpo.slice(de, ate).trim()}${ate < limpo.length ? '…' : ''}`;
}

// ─── O que a fonte devolve ───────────────────────────────────────────────────────────────────────────────────────────────

/** Uma publicação da fonte, já conferida. O texto continua cru aqui: quem guarda corta o trecho. */
export interface PublicacaoDaFonte {
  fonteId: number;
  /** O código com que se abre a certidão da publicação no Diário. */
  codigo: string | null;
  dia: string;
  tribunal: string;
  orgao: string | null;
  tipo: string | null;
  classe: string | null;
  processo: string | null;
  texto: string;
  destinatarios: string[];
}

const campo = (v: unknown, max: number): string | null => deFora(v, max) || null;

/** O número do processo com a pontuação de sempre (Resolução CNJ 65/2008). Fora da forma, não há número. */
export function processoEscrito(v: unknown): string | null {
  const n = String(v ?? '').replace(/\D/g, '');
  return n.length === 20 ? `${n.slice(0, 7)}-${n.slice(7, 9)}.${n.slice(9, 13)}.${n.slice(13, 14)}.${n.slice(14, 16)}.${n.slice(16)}` : null;
}

/** Uma linha da resposta. `null` = não dá para guardar (sem número, sem dia) ou a publicação foi cancelada. */
export function publicacaoDaFonte(cru: unknown): PublicacaoDaFonte | null {
  const o = (cru ?? {}) as Record<string, unknown>;
  const fonteId = Number(o.id);
  const dia = String(o.data_disponibilizacao ?? '').slice(0, 10);
  if (!Number.isSafeInteger(fonteId) || fonteId <= 0 || !ehDia(dia)) return null;
  if (o.ativo === false || o.data_cancelamento) return null;
  const codigo = String(o.hash ?? '');
  return {
    fonteId,
    codigo: /^[A-Za-z0-9]{10,80}$/.test(codigo) ? codigo : null,
    dia,
    tribunal: campo(o.siglaTribunal, 40) ?? 'Tribunal não informado',
    orgao: campo(o.nomeOrgao, 200),
    tipo: campo(o.tipoComunicacao, 80),
    classe: campo(o.nomeClasse, 160),
    processo: processoEscrito(o.numero_processo ?? o.numeroprocessocommascara),
    texto: String(o.texto ?? ''),
    destinatarios: (Array.isArray(o.destinatarios) ? o.destinatarios : [])
      .slice(0, 500)
      .map((d) => campo((d as { nome?: unknown } | null)?.nome, 200))
      .filter((n): n is string => !!n),
  };
}

/** O nome por que a publicação apareceu: o igual vence o parecido. Nenhum com o nome procurado, a pessoa vê mesmo assim. */
export function nomeAchado(p: PublicacaoDaFonte, n: NomeParaProcurar): { nome: string; porque: PorQueApareceu } {
  const curto = ` ${nomeParaComparar(n.termo)} `;
  const candidatos = p.destinatarios.filter((d) => ` ${nomeParaComparar(d)} `.includes(curto)).map((nome) => ({ nome, porque: porQueApareceu(n.nome, nome, n.qual) }));
  const nome = p.destinatarios[0] ?? n.termo;
  return candidatos.find((c) => c.porque.igual) ?? candidatos[0] ?? { nome, porque: porQueApareceu(n.nome, nome, n.qual) };
}
