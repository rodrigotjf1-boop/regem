import { constants, inflateSync } from 'node:zlib';

// LEITOR DE DOCUMENTOS (LD1) — O PDF, SEM IA E SEM PEÇA NOVA. O leitor precisa de três coisas do arquivo antes e depois da IA:
//   1. quantas páginas ele tem (o preço antes de ler, LD-10);
//   2. o texto de cada página, para conferir que o trecho que a IA copiou existe ali (LD-2);
//   3. um PDF só com algumas páginas, para a segunda leitura receber só a página da data (LD-3).
// Não desenha nada. O que ele não entende (senha, fonte sem tabela de letras, página que é uma foto) ele DIZ que não entende —
// `null`, nunca um palpite —, e quem chama trata como a foto: sem a conferência do trecho.
//
// O arquivo vem de fora (V127) e é lido no mesmo processo que atende todo mundo: um PDF feito para dar trabalho prenderia a API
// inteira. Por isso tudo o que se faz com ele paga numa CONTA com teto (`Conta`): cada byte percorrido, cada valor, cada letra,
// cada byte aberto. O que se percorre de novo paga de novo — nenhum laço é de graça —, e quem passa do teto para ali.
//
// Lê os objetos na ordem do arquivo, sem depender da tabela de posições (a errada é comum); o objeto escrito de novo mais
// adiante vale no lugar do antigo, como na atualização do próprio PDF.

/**
 * O teto de cada etapa (abrir, ler o texto, separar páginas), em passos de até 2 ns: perto de 0,1 s. Um contrato de 100 páginas
 * cheias gasta pouco mais da metade disto para ter o texto todo lido.
 */
export const MAX_TRABALHO = 80_000_000;
/** O maior fluxo que se abre: o de uma página de texto tem dezenas de KB. */
export const MAX_FLUXO = 8 * 1024 * 1024;
/** Uma página de papel tem até uns 10 mil sinais; com mais que isto, ela não se confere. */
const MAX_LETRAS = 100_000;
const MAX_NIVEL = 60;
const MAX_NOME = 200;

// Quanto cada coisa paga, pelo tempo medido no pior tipo de cada uma. Byte percorrido paga 1.
const POR_VALOR = 50;
/** O que vira uma peça nova na memória (nome, palavra, referência, lista, dicionário, texto com trocas) paga isto a mais. */
const POR_NOVO = 50;
const POR_LETRA = 12;
export const POR_BYTE_ABERTO = 3;
/** Pôr uma letra na tabela da fonte. */
const POR_ENTRADA = 40;
/** O que custa mais que um valor: um objeto achado, um fluxo aberto, uma página, um desenho, um objeto escrito de novo. */
const POR_PECA = 600;
/** Um valor escrito num PDF novo. */
const POR_ESCRITO = 150;
/** Um objeto estragado: desistir dele no fundo de dezenas de listas abertas é caro. */
const POR_ERRO = 15_000;

/** Por que o arquivo não abriu: tem senha, não dá para seguir a estrutura dele, ou dá trabalho demais. */
export class PdfIlegivel extends Error {
  constructor(readonly motivo: 'cifrado' | 'quebrado' | 'pesado') {
    super(`PDF ${motivo}`);
  }
}

/** A conta do trabalho de uma etapa. */
class Conta {
  feito = 0;

  gastar(passos: number): void {
    if (this.feito <= MAX_TRABALHO) this.feito += passos;
    if (this.feito > MAX_TRABALHO) throw new PdfIlegivel('pesado');
  }

  /** Um objeto estragado não derruba os outros: segue sem ele, e paga. A conta que acabou é que para tudo. */
  estragado(e: unknown): void {
    if (e instanceof PdfIlegivel && e.motivo === 'pesado') throw e;
    this.gastar(POR_ERRO);
  }
}

class Nome {
  constructor(readonly v: string) {}
}
class Ref {
  constructor(readonly num: number) {}
}
/** Um texto: os bytes dele em `b`, de `de` até antes de `ate` (sem copiar o que já está seguido no arquivo). */
class Texto {
  constructor(
    readonly b: Buffer,
    readonly de: number,
    readonly ate: number,
  ) {}
}
class Palavra {
  constructor(readonly v: string) {}
}
type Dic = Map<string, Valor>;
class Fluxo {
  constructor(
    readonly dic: Dic,
    readonly bruto: Buffer,
  ) {}
}
type Valor = null | boolean | number | Nome | Ref | Texto | Palavra | Fluxo | Dic | Valor[];

const ESPACO = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) ESPACO[c] = 1;
const DELIMITADOR = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIMITADOR[c.charCodeAt(0)] = 1;
const ALGARISMO = new Uint8Array(256).fill(1, 48, 58);
const hexDe = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

/** O número escrito de `de` até antes de `ate`; `null` = não é número. O mal escrito ("--5", "1.2.3") vale zero, como nos leitores de PDF. */
function numero(b: Buffer, de: number, ate: number): number | null {
  let x = 0;
  let algarismos = 0;
  let divisor = 0;
  let certo = true;
  for (let i = de; i < ate; i++) {
    const c = b[i];
    if (c >= 48 && c <= 57) {
      x = x * 10 + (c - 48);
      divisor *= 10;
      algarismos++;
    } else if (c === 46) {
      if (divisor) certo = false;
      divisor = 1;
    } else if (c === 43 || c === 45) {
      if (i > de) certo = false;
    } else return null;
  }
  if (!certo || !algarismos || algarismos > 20) return 0;
  return (b[de] === 45 ? -x : x) / (divisor || 1);
}

/** Os bytes escritos em hexadecimal; o que não é algarismo não conta. */
function emBytes(b: Buffer, de: number, ate: number): Texto {
  const saida = Buffer.allocUnsafe(((ate - de) >> 1) + 1);
  let n = 0;
  let alto = -1;
  for (let i = de; i < ate; i++) {
    const h = hexDe(b[i]);
    if (h < 0) continue;
    if (alto < 0) alto = h;
    else {
      saida[n++] = alto * 16 + h;
      alto = -1;
    }
  }
  if (alto >= 0) saida[n++] = alto * 16;
  return new Texto(saida, 0, n);
}

const ESCAPE: Record<number, number> = { 98: 8, 102: 12, 110: 10, 114: 13, 116: 9 };

/** O texto entre parênteses com as barras trocadas pelo que elas querem dizer ("\n", "\)", "\351"). */
function semEscapes(b: Buffer, de: number, ate: number): Texto {
  const saida = Buffer.allocUnsafe(ate - de);
  let n = 0;
  for (let i = de; i < ate; ) {
    const c = b[i++];
    if (c !== 92) {
      saida[n++] = c;
      continue;
    }
    if (i >= ate) break;
    const e = b[i++];
    if (e >= 48 && e <= 55) {
      let x = e - 48;
      for (let k = 0; k < 2 && i < ate && b[i] >= 48 && b[i] <= 55; k++) x = x * 8 + (b[i++] - 48);
      saida[n++] = x & 255;
    } else if (e === 13) {
      if (b[i] === 10) i++;
    } else if (e !== 10) saida[n++] = ESCAPE[e] ?? e;
  }
  return new Texto(saida, 0, n);
}

/** O leitor dos valores do PDF (números, nomes, textos, listas, dicionários), a partir de uma posição. */
class Leitor {
  constructor(
    readonly b: Buffer,
    private readonly conta: Conta,
    public p = 0,
  ) {}

  get fim(): boolean {
    this.pular();
    return this.p >= this.b.length;
  }

  /** Passa por espaço e comentário. */
  pular(): void {
    const { b } = this;
    let { p } = this;
    while (p < b.length) {
      const c = b[p];
      if (ESPACO[c]) p++;
      else if (c === 37) while (p < b.length && b[p] !== 10 && b[p] !== 13) p++;
      else break;
    }
    this.conta.gastar(p - this.p);
    this.p = p;
  }

  /** O próximo valor; `undefined` no fim do arquivo ou no fechamento de lista ou de dicionário. */
  valor(nivel = 0): Valor | undefined {
    if (nivel > MAX_NIVEL) throw new PdfIlegivel('quebrado');
    this.pular();
    const { b } = this;
    const ini = this.p;
    if (ini >= b.length) return undefined;
    this.conta.gastar(POR_VALOR);
    const c = b[ini];
    if (c === 93 || c === 62) return undefined;
    if (c === 91) return this.lista(nivel);
    if (c === 60 && b[ini + 1] === 60) return this.dicionario(nivel);
    const v = c === 47 ? this.nome() : c === 40 ? this.literal() : c === 60 ? this.hexadecimal() : this.solto();
    this.conta.gastar(this.p - ini);
    return v;
  }

  private lista(nivel: number): Valor[] {
    const lista: Valor[] = [];
    this.conta.gastar(POR_NOVO);
    this.p++;
    for (;;) {
      const v = this.valor(nivel + 1);
      if (v === undefined) {
        if (this.b[this.p] === 93) this.p++;
        return lista;
      }
      lista.push(v);
    }
  }

  private dicionario(nivel: number): Dic {
    const { b } = this;
    const d: Dic = new Map();
    this.conta.gastar(POR_NOVO);
    this.p += 2;
    for (;;) {
      const k = this.valor(nivel + 1);
      const v = k instanceof Nome ? this.valor(nivel + 1) : k;
      if (v === undefined) {
        if (b[this.p] === 62) this.p += b[this.p + 1] === 62 ? 2 : 1;
        return d;
      }
      if (k instanceof Nome) d.set(k.v, v);
    }
  }

  private nome(): Nome {
    const { b } = this;
    const ini = this.p + 1;
    let p = ini;
    let troca = false;
    while (p < b.length && !ESPACO[b[p]] && !DELIMITADOR[b[p]]) if (b[p++] === 35) troca = true;
    this.p = p;
    const s = b.toString('latin1', ini, Math.min(p, ini + MAX_NOME));
    this.conta.gastar(POR_NOVO + (troca ? s.length * POR_LETRA * 2 : 0));
    if (!troca) return new Nome(s);
    return new Nome(s.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
  }

  private literal(): Texto {
    const { b } = this;
    const ini = this.p + 1;
    let p = ini;
    let troca = false;
    for (let aberto = 1; p < b.length; p++) {
      const c = b[p];
      if (c === 92) {
        troca = true;
        p++;
      } else if (c === 40) aberto++;
      else if (c === 41 && --aberto === 0) break;
    }
    const fim = Math.min(p, b.length);
    this.p = Math.min(p + 1, b.length);
    if (!troca) return new Texto(b, ini, fim);
    this.conta.gastar(POR_NOVO + (fim - ini) * 4);
    return semEscapes(b, ini, fim);
  }

  private hexadecimal(): Texto {
    const { b } = this;
    const ini = this.p + 1;
    const fecho = b.indexOf(62, ini);
    const fim = fecho < 0 ? b.length : fecho;
    this.p = Math.min(fim + 1, b.length);
    this.conta.gastar(POR_NOVO + (fim - ini) * 2);
    return emBytes(b, ini, fim);
  }

  /** Número, referência ("12 0 R"), `true`/`false`/`null` ou uma palavra (operador, `obj`, `stream`). */
  private solto(): Valor {
    const { b } = this;
    const ini = this.p;
    let p = ini;
    while (p < b.length && !ESPACO[b[p]] && !DELIMITADOR[b[p]]) p++;
    // Um fecho sem abertura não é de pedaço nenhum: passa sozinho.
    if (p === ini) p++;
    this.p = p;
    const n = numero(b, ini, p);
    const r = n !== null && ALGARISMO[b[ini]] && p - ini <= 10 ? this.fimDaReferencia() : 0;
    if (n !== null && !r) return n;
    this.conta.gastar(POR_NOVO);
    if (n !== null) {
      this.p = r;
      return new Ref(n);
    }
    const t = b.toString('latin1', ini, Math.min(p, ini + MAX_NOME));
    return t === 'true' ? true : t === 'false' ? false : t === 'null' ? null : new Palavra(t);
  }

  /** Depois de um número inteiro: onde acaba o "0 R" que faz dele uma referência. Zero = é só um número. */
  private fimDaReferencia(): number {
    const { b } = this;
    let q = this.p;
    const passar = (tabela: Uint8Array, ate: number): boolean => {
      const de = q;
      while (q < b.length && q - de < ate && tabela[b[q]]) q++;
      return q > de;
    };
    if (!passar(ESPACO, 8) || !passar(ALGARISMO, 5) || !passar(ESPACO, 8) || b[q] !== 82) return 0;
    q++;
    return q >= b.length || ESPACO[b[q]] || DELIMITADOR[b[q]] ? q : 0;
  }
}

const ehDic = (v: unknown): v is Dic => v instanceof Map;
const QUEBRA = Buffer.from('\n');

/** Depois do dicionário vem `stream`? Devolve o começo e o fim dos bytes dele, e onde a leitura continua. */
function fluxoDepois(l: Leitor, dic: Dic): { ini: number; fim: number; depois: number } | null {
  const { b } = l;
  l.pular();
  if (b.toString('latin1', l.p, l.p + 6) !== 'stream') return null;
  let ini = l.p + 6;
  if (b[ini] === 13) ini++;
  if (b[ini] === 10) ini++;
  const dito = dic.get('Length');
  if (typeof dito === 'number' && Number.isInteger(dito) && dito >= 0 && ini + dito <= b.length) {
    // O tamanho dito só vale se o `endstream` está logo depois dele.
    const q = b.toString('latin1', ini + dito, ini + dito + 13).indexOf('endstream');
    if (q >= 0) return { ini, fim: ini + dito, depois: ini + dito + q + 9 };
  }
  const q = b.indexOf('endstream', ini, 'latin1');
  if (q < 0) return { ini, fim: b.length, depois: b.length };
  let fim = q;
  if (b[fim - 1] === 10) fim--;
  if (b[fim - 1] === 13) fim--;
  return { ini, fim: Math.max(ini, fim), depois: q + 9 };
}

interface Fonte {
  /** Quantos bytes tem cada letra. */
  passo: number;
  /** A letra de cada código. O que não está aqui ninguém sabe que letra é. */
  letras: Map<number, string>;
}
interface Correndo {
  partes: string[];
  lidas: number;
  perdidas: number;
}
/** O texto de uma página, e ele só em letras e números, que é como o trecho se compara. */
interface FolhaLida {
  texto: string;
  alvo: string;
}

/** As 256 letras da codificação do Windows ou do Mac. Sem a tabela no Node (compilação sem os idiomas), as do Latin-1. */
function asLetras(codificacao: 'windows-1252' | 'macintosh'): string {
  const todos = Buffer.from(Array.from({ length: 256 }, (_, c) => c));
  try {
    return new TextDecoder(codificacao).decode(todos);
  } catch {
    return todos.toString('latin1');
  }
}
const DO_WINDOWS = asLetras('windows-1252');
const DO_MAC = asLetras('macintosh');
const padrao = (c: number): string | null => (c === 0xae ? 'fi' : c === 0xaf ? 'fl' : c >= 32 && c < 127 ? String.fromCharCode(c) : c >= 161 ? ' ' : null);
const ACENTOS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circumflex: '\u0302', tilde: '\u0303', dieresis: '\u0308', cedilla: '\u0327', ring: '\u030a', caron: '\u030c' };
const POR_EXTENSO: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', ordfeminine: 'ª', ordmasculine: 'º', germandbls: 'ss', ae: 'ae', AE: 'AE', oslash: 'o', Oslash: 'O' };
// Os sinais que a comparação ignora de qualquer jeito: a letra existe, só não interessa qual.
const SINAL = /^(?:space|period|comma|colon|semicolon|hyphen|minus|endash|emdash|slash|backslash|paren(?:left|right)|bracket(?:left|right)|brace(?:left|right)|quote\w*|percent|dollar|ampersand|asterisk|plus|equal|less|greater|question|exclam|at|numbersign|underscore|bar|degree|section|bullet|nbspace|nonbreakingspace|sfthyphen|copyright|registered|trademark|ellipsis|guil\w+|currency|asciitilde|asciicircum|grave|acute|cedilla|dieresis|macron|periodcentered)$/;

function letraDoNome(n: string): string | null {
  const ponto = n.indexOf('.');
  const nome = ponto < 0 ? n : n.slice(0, ponto);
  if (/^[A-Za-z]$/.test(nome)) return nome;
  if (Object.prototype.hasOwnProperty.call(POR_EXTENSO, nome)) return POR_EXTENSO[nome];
  const u = /^(?:uni|u)([0-9A-Fa-f]{4,6})$/.exec(nome);
  if (u) return String.fromCodePoint(parseInt(u[1].slice(0, 4), 16));
  const a = /^([A-Za-z])(acute|grave|circumflex|tilde|dieresis|cedilla|ring|caron)$/.exec(nome);
  if (a) return (a[1] + ACENTOS[a[2]]).normalize('NFC');
  return SINAL.test(nome) ? ' ' : null;
}

/** O código de um símbolo: até 4 bytes. */
function codigoDe(t: Valor): number | null {
  if (!(t instanceof Texto) || t.ate === t.de || t.ate - t.de > 4) return null;
  let c = 0;
  for (let i = t.de; i < t.ate; i++) c = c * 256 + t.b[i];
  return c;
}

/** As letras de um símbolo, em UTF-16. A ligadura tem duas ou três; o que passa de 8 não é letra. */
function letrasDe(t: Valor | undefined): string | null {
  const n = t instanceof Texto ? t.ate - t.de : 0;
  if (!(t instanceof Texto) || !n || n > 16) return null;
  if (n === 1) return String.fromCharCode(t.b[t.de]);
  let s = '';
  for (let i = t.de; i + 1 < t.ate; i += 2) s += String.fromCharCode(t.b.readUInt16BE(i));
  return s;
}

/** A tabela de letras que o próprio PDF traz (`ToUnicode`). */
function tabelaDeLetras(b: Buffer, conta: Conta): { passo: number; letras: Map<number, string> } {
  const letras = new Map<number, string>();
  let passo = 0;
  const por = (codigo: number, letra: string | null): void => {
    conta.gastar(POR_ENTRADA);
    if (letra) letras.set(codigo, letra);
  };
  /** O que cada bloco traz, e de quantos em quantos valores. */
  const BLOCOS: Record<string, [quantos: number, ler: (v: Valor[]) => void]> = {
    begincodespacerange: [1, ([x]) => (passo = Math.max(passo, x instanceof Texto ? x.ate - x.de : 0))],
    beginbfchar: [
      2,
      ([x, y]) => {
        const c = codigoDe(x);
        if (c !== null) por(c, letrasDe(y));
      },
    ],
    beginbfrange: [
      3,
      ([x, y, z]) => {
        const de = codigoDe(x);
        const ate = Math.min(codigoDe(y) ?? -1, (de ?? 0) + 65_535);
        if (de === null) return;
        if (Array.isArray(z)) return z.forEach((d, i) => de + i <= ate && por(de + i, letrasDe(d)));
        const base = letrasDe(z);
        if (!base) return;
        const comeco = base.slice(0, -1);
        const ultima = base.charCodeAt(base.length - 1);
        for (let c = de; c <= ate; c++) por(c, comeco + String.fromCharCode((ultima + (c - de)) & 0xffff));
      },
    ],
  };
  const l = new Leitor(b, conta);
  let bloco: (typeof BLOCOS)[string] | null = null;
  let valores: Valor[] = [];
  while (!l.fim) {
    const v = l.valor();
    if (v === undefined) l.p++;
    else if (v instanceof Palavra) {
      bloco = Object.prototype.hasOwnProperty.call(BLOCOS, v.v) ? BLOCOS[v.v] : null;
      valores = [];
    } else if (bloco && valores.push(v) === bloco[0]) {
      bloco[1](valores);
      valores = [];
    }
  }
  return { passo, letras };
}

export class PdfMinimo {
  private readonly objetos = new Map<number, Valor>();
  private readonly onde = new Map<number, number>();
  private readonly folhas: Dic[] = [];
  private readonly fontes = new Map<Valor, Fonte>();
  private readonly lidas = new Map<number, FolhaLida | null>();
  /** Cada letra como a comparação a lê: a mesma aparece milhares de vezes, e limpar custa caro. */
  private readonly limpas = new Map<string, string>();
  // Uma conta por etapa: o texto que gastou a dele não impede de separar a página da data.
  private readonly contas = { abrir: new Conta(), texto: new Conta(), separar: new Conta() };

  private constructor(private readonly b: Buffer) {}

  /** Abre o arquivo: conta as páginas. Com senha, sem árvore de páginas ou trabalhoso demais, `PdfIlegivel`. */
  static abrir(b: Buffer): PdfMinimo {
    const pdf = new PdfMinimo(b);
    pdf.varrer();
    if (!pdf.folhas.length) throw new PdfIlegivel('quebrado');
    return pdf;
  }

  get paginas(): number {
    return this.folhas.length;
  }

  /** O trabalho feito com o arquivo até aqui, em cada etapa. */
  get trabalho(): { abrir: number; texto: number; separar: number } {
    const { abrir, texto, separar } = this.contas;
    return { abrir: abrir.feito, texto: texto.feito, separar: separar.feito };
  }

  // ─────────────── a estrutura ───────────────

  private varrer(): void {
    const { b } = this;
    const conta = this.contas.abrir;
    conta.gastar(b.length);
    const s = b.toString('latin1');
    const re = /obj(?![A-Za-z])|\btrailer\b/g;
    const caudas: Dic[] = [];
    const pacotes: Array<{ fluxo: Fluxo; em: number }> = [];
    for (let m = re.exec(s); m; m = re.exec(s)) {
      conta.gastar(POR_VALOR);
      const cauda = m[0] === 'trailer';
      const cabeca = cauda ? null : this.cabecaDoObjeto(m.index);
      if (!cauda && !cabeca) continue;
      conta.gastar(POR_PECA);
      const l = new Leitor(b, conta, re.lastIndex);
      let v: Valor | undefined;
      try {
        v = l.valor();
      } catch (e) {
        conta.estragado(e);
      }
      const f = cabeca && ehDic(v) ? fluxoDepois(l, v) : null;
      // A busca segue de onde a leitura parou, também quando ela não deu em nada: nenhum pedaço se lê duas vezes.
      re.lastIndex = Math.max(re.lastIndex, l.p, f?.depois ?? 0);
      if (!cabeca) {
        if (ehDic(v)) caudas.push(v);
        continue;
      }
      if (v === undefined || v instanceof Palavra) continue;
      if (f && ehDic(v)) {
        const fluxo = new Fluxo(v, b.subarray(f.ini, f.fim));
        const tipo = this.nomeDe(v.get('Type'));
        if (tipo === 'ObjStm') pacotes.push({ fluxo, em: cabeca.em });
        if (tipo === 'XRef') caudas.push(v);
        v = fluxo;
      }
      this.objetos.set(cabeca.num, v);
      this.onde.set(cabeca.num, cabeca.em);
    }
    if (caudas.some((c) => c.has('Encrypt') && this.seguir(c.get('Encrypt')) !== null)) throw new PdfIlegivel('cifrado');
    for (const { fluxo, em } of pacotes) this.abrirPacote(fluxo, em);
    const raiz = this.raiz(caudas);
    if (raiz) this.juntarFolhas(raiz);
  }

  /** O "12 0 " antes de um `obj`: o número do objeto e onde ele começa. `null` = um `obj` solto, ou o do `endobj`. */
  private cabecaDoObjeto(obj: number): { num: number; em: number } | null {
    const { b } = this;
    let p = obj;
    const recuar = (tabela: Uint8Array, ate: number): boolean => {
      const de = p;
      while (p > 0 && de - p < ate && tabela[b[p - 1]]) p--;
      return p < de;
    };
    if (!recuar(ESPACO, 20) || !recuar(ALGARISMO, 5) || !recuar(ESPACO, 20) || !recuar(ALGARISMO, 10)) return null;
    return { num: parseInt(b.toString('latin1', p, p + 10), 10), em: p };
  }

  /** Os objetos que o PDF guarda juntos num fluxo só. O escrito depois no arquivo vale. */
  private abrirPacote(f: Fluxo, em: number): void {
    const conta = this.contas.abrir;
    const dados = this.abrirFluxo(f, conta);
    const n = this.seguir(f.dic.get('N'));
    const primeiro = this.seguir(f.dic.get('First'));
    if (!dados || typeof n !== 'number' || typeof primeiro !== 'number') return;
    const l = new Leitor(dados, conta);
    const lugares: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const num = l.valor();
      const pos = l.valor();
      if (typeof num !== 'number' || typeof pos !== 'number') break;
      lugares.push([num, primeiro + pos]);
    }
    for (const [num, de] of lugares) {
      if (!Number.isInteger(de) || de < 0 || (this.onde.get(num) ?? -1) > em) continue;
      try {
        const v = new Leitor(dados, conta, de).valor();
        if (v === undefined || v instanceof Palavra) continue;
        this.objetos.set(num, v);
        this.onde.set(num, em);
      } catch (e) {
        conta.estragado(e);
      }
    }
  }

  private raiz(caudas: Dic[]): Dic | null {
    for (const c of [...caudas].reverse()) {
      const r = this.seguir(c.get('Root'));
      if (ehDic(r) && r.has('Pages')) return r;
    }
    let achada: Dic | null = null;
    for (const v of this.objetos.values()) if (ehDic(v) && this.nomeDe(v.get('Type')) === 'Catalog' && v.has('Pages')) achada = v;
    return achada;
  }

  /** As folhas na ordem da árvore, cada uma com o que herda dos pais (recursos, tamanho, giro). */
  private juntarFolhas(raiz: Dic): void {
    const conta = this.contas.abrir;
    const HERDA = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
    const vistos = new Set<Dic>();
    const pilha: Array<{ no: Valor | undefined; herdado: Dic; nivel: number }> = [{ no: raiz.get('Pages'), herdado: new Map(), nivel: 0 }];
    while (pilha.length) {
      const { no, herdado, nivel } = pilha.pop()!;
      const d = this.seguir(no);
      if (!ehDic(d) || vistos.has(d) || nivel > MAX_NIVEL) continue;
      vistos.add(d);
      conta.gastar(POR_PECA + d.size * POR_VALOR);
      const meu: Dic = new Map(herdado);
      for (const k of HERDA) if (d.has(k)) meu.set(k, d.get(k)!);
      const filhos = this.seguir(d.get('Kids'));
      if (Array.isArray(filhos) && this.nomeDe(d.get('Type')) !== 'Page') {
        conta.gastar(filhos.length * POR_VALOR);
        for (let i = filhos.length - 1; i >= 0; i--) pilha.push({ no: filhos[i], herdado: meu, nivel: nivel + 1 });
        continue;
      }
      this.folhas.push(new Map([...meu, ...d]));
    }
  }

  private seguir(v: Valor | undefined): Valor {
    let x: Valor | undefined = v;
    for (let i = 0; x instanceof Ref && i < 8; i++) x = this.objetos.get(x.num);
    return x === undefined || x instanceof Ref ? null : x;
  }

  private nomeDe(v: Valor | undefined): string | null {
    const x = this.seguir(v);
    return x instanceof Nome ? x.v : null;
  }

  /** O conteúdo de um fluxo, aberto. `null` = compressão que este leitor não abre, estragada ou maior que o teto. */
  private abrirFluxo(f: Fluxo, conta: Conta): Buffer | null {
    const emLista = (v: Valor): Valor[] => (Array.isArray(v) ? v : v === null ? [] : [v]);
    const filtros = emLista(this.seguir(f.dic.get('Filter') ?? f.dic.get('F')));
    const parametros = emLista(this.seguir(f.dic.get('DecodeParms') ?? f.dic.get('DP')));
    if (filtros.length > 4 || parametros.length > 4) return null;
    for (const p of parametros) {
      const d = this.seguir(p);
      const previsor = ehDic(d) ? this.seguir(d.get('Predictor')) : null;
      if (typeof previsor === 'number' && previsor > 1) return null;
    }
    let b = f.bruto;
    conta.gastar(POR_PECA + b.length);
    for (const filtro of filtros) {
      const abrir = ABRIR[this.nomeDe(filtro) ?? ''];
      const aberto = abrir ? abrir(b, MAX_FLUXO) : null;
      // O que não coube também foi trabalho: paga como se tivesse cabido.
      if (abrir) conta.gastar((aberto?.length ?? MAX_FLUXO) * POR_BYTE_ABERTO);
      if (!aberto) return null;
      b = aberto;
    }
    return b;
  }

  // ─────────────── o texto ───────────────

  /**
   * O texto da página `n` (a primeira é 1), na ordem em que o arquivo o escreve. `null` = não dá para conferir: a página é uma
   * foto, a fonte não diz que letra é cada símbolo, ou o texto está escondido por baixo de uma imagem escaneada.
   */
  textoDaPagina(n: number): string | null {
    return this.folhaLida(n)?.texto ?? null;
  }

  /** O trecho está escrito na página `n`? `null` = a página não dá para conferir. */
  temOTrecho(n: number, trecho: string): boolean | null {
    const lida = this.folhaLida(n);
    if (!lida) return null;
    try {
      this.contas.texto.gastar(lida.alvo.length);
    } catch {
      return null;
    }
    return pedacosEmOrdem(trecho, lida.alvo);
  }

  private folhaLida(n: number): FolhaLida | null {
    let lida = this.lidas.get(n);
    if (lida === undefined) {
      try {
        lida = this.lerAFolha(n);
      } catch {
        lida = null;
      }
      this.lidas.set(n, lida);
    }
    return lida;
  }

  private lerAFolha(n: number): FolhaLida | null {
    const folha = this.folhas[n - 1];
    if (!folha) return null;
    const conta = this.contas.texto;
    const c: Correndo = { partes: [], lidas: 0, perdidas: 0 };
    const conteudo = this.seguir(folha.get('Contents'));
    const abertos: Buffer[] = [];
    for (const x of Array.isArray(conteudo) ? conteudo : [conteudo]) {
      conta.gastar(POR_VALOR);
      const f = this.seguir(x);
      if (!(f instanceof Fluxo)) continue;
      const b = this.abrirFluxo(f, conta);
      if (!b) return null;
      abertos.push(b, QUEBRA);
    }
    this.correr(Buffer.concat(abertos), this.recursos(folha), c, 0);
    // O formulário preenchido: o que se digitou fica no desenho do campo, fora do conteúdo da página.
    for (const nota of this.notas(folha, conta)) {
      const b = this.abrirFluxo(nota.desenho, conta);
      c.partes.push(' ');
      if (b) this.correr(b, this.recursos(nota.desenho.dic), c, 1);
    }
    if (c.perdidas > (c.lidas + c.perdidas) * 0.1) return null;
    conta.gastar(c.partes.length * POR_LETRA * 2);
    const alvo = c.partes.map((x) => this.limpa(x)).join('');
    conta.gastar(alvo.length);
    return alvo.length < 20 ? null : { texto: c.partes.join('').replace(/\s+/g, ' ').trim(), alvo };
  }

  private limpa(letra: string): string {
    let x = this.limpas.get(letra);
    if (x === undefined) {
      this.contas.texto.gastar(POR_PECA);
      this.limpas.set(letra, (x = soLetrasENumeros(letra)));
    }
    return x;
  }

  private recursos(d: Dic): Dic {
    const r = this.seguir(d.get('Resources'));
    return ehDic(r) ? r : new Map();
  }

  /** Os campos de formulário e os carimbos da página que têm desenho próprio (os escondidos ficam de fora). */
  private notas(folha: Dic, conta: Conta): Array<{ dic: Dic; desenho: Fluxo }> {
    const lista = this.seguir(folha.get('Annots'));
    if (!Array.isArray(lista)) return [];
    const saida: Array<{ dic: Dic; desenho: Fluxo }> = [];
    for (const x of lista) {
      conta.gastar(POR_PECA);
      const d = this.seguir(x);
      if (!ehDic(d)) continue;
      const marcas = this.seguir(d.get('F'));
      if (typeof marcas === 'number' && marcas & 2) continue;
      const aparencia = this.seguir(d.get('AP'));
      let normal = ehDic(aparencia) ? this.seguir(aparencia.get('N')) : null;
      if (ehDic(normal)) normal = this.seguir(normal.get(this.nomeDe(d.get('AS')) ?? 'Off'));
      if (normal instanceof Fluxo) saida.push({ dic: d, desenho: normal });
    }
    return saida;
  }

  private correr(b: Buffer, recursos: Dic, c: Correndo, nivel: number): void {
    const conta = this.contas.texto;
    conta.gastar(POR_PECA);
    const l = new Leitor(b, conta);
    const daLista = (nome: string): Dic => {
      const d = this.seguir(recursos.get(nome));
      return ehDic(d) ? d : new Map();
    };
    const fontes = daLista('Font');
    const figuras = daLista('XObject');
    let fonte: Fonte | null = null;
    let modo = 0;
    let pilha: Valor[] = [];
    const escrever = (v: Valor | undefined): void => {
      if (v instanceof Texto && modo !== 3) this.letras(v, fonte, c);
    };
    while (!l.fim) {
      const v = l.valor();
      if (v === undefined) {
        l.p++;
        continue;
      }
      if (!(v instanceof Palavra)) {
        if (pilha.length < 64) pilha.push(v);
        continue;
      }
      const ultimo = pilha[pilha.length - 1];
      switch (v.v) {
        case 'Tf': {
          const nome = pilha[pilha.length - 2];
          fonte = nome instanceof Nome ? this.fonteDe(fontes.get(nome.v)) : null;
          break;
        }
        case 'Tr':
          modo = typeof ultimo === 'number' ? ultimo : 0;
          break;
        case 'Tj':
          escrever(ultimo);
          break;
        case "'":
        case '"':
          c.partes.push(' ');
          escrever(ultimo);
          break;
        case 'TJ':
          if (Array.isArray(ultimo))
            for (const x of ultimo) {
              if (typeof x === 'number') {
                if (x < -160) c.partes.push(' ');
              } else escrever(x);
            }
          break;
        case 'BT':
        case 'ET':
        case 'Td':
        case 'TD':
        case 'T*':
        case 'Tm':
          c.partes.push(' ');
          break;
        case 'Do': {
          const x = ultimo instanceof Nome ? this.seguir(figuras.get(ultimo.v)) : null;
          if (x instanceof Fluxo && this.nomeDe(x.dic.get('Subtype')) === 'Form' && nivel < 8) {
            const dentro = this.abrirFluxo(x, conta);
            if (dentro) this.correr(dentro, x.dic.has('Resources') ? this.recursos(x.dic) : recursos, c, nivel + 1);
          }
          break;
        }
        case 'ID': {
          // A imagem escrita no meio do texto: pular os bytes dela até o "EI" solto.
          let q = l.p;
          while (q < b.length && !(ESPACO[b[q]] && b[q + 1] === 69 && b[q + 2] === 73 && (q + 3 >= b.length || ESPACO[b[q + 3]]))) q++;
          conta.gastar(q - l.p);
          l.p = Math.min(q + 3, b.length);
          break;
        }
        default:
      }
      pilha = [];
    }
  }

  private letras(t: Texto, f: Fonte | null, c: Correndo): void {
    const quantas = Math.floor((t.ate - t.de) / (f?.passo ?? 1));
    // A página que passa do teto não se confere: o que falta dela nem se percorre.
    if (c.lidas + c.perdidas + quantas > MAX_LETRAS) throw new PdfIlegivel('pesado');
    this.contas.texto.gastar(quantas * POR_LETRA);
    if (!f) {
      c.perdidas += quantas;
      return;
    }
    for (let i = t.de; i + f.passo <= t.ate; i += f.passo) {
      let codigo = 0;
      for (let k = 0; k < f.passo; k++) codigo = codigo * 256 + t.b[i + k];
      const letra = f.letras.get(codigo);
      if (letra === undefined) c.perdidas++;
      else {
        c.lidas++;
        c.partes.push(letra);
      }
    }
  }

  private fonteDe(v: Valor | undefined): Fonte | null {
    const d = this.seguir(v);
    if (!ehDic(d)) return null;
    const guardada = this.fontes.get(d);
    if (guardada) return guardada;
    const conta = this.contas.texto;
    const tabela = this.seguir(d.get('ToUnicode'));
    const aberta = tabela instanceof Fluxo ? this.abrirFluxo(tabela, conta) : null;
    const { passo, letras } = aberta ? tabelaDeLetras(aberta, conta) : { passo: 0, letras: new Map<number, string>() };
    const composta = this.nomeDe(d.get('Subtype')) === 'Type0';
    if (!composta) this.completar(letras, d);
    const f: Fonte = { passo: composta ? Math.min(passo || 2, 4) : 1, letras };
    this.fontes.set(d, f);
    return f;
  }

  /** A fonte simples tem 256 letras: a que a tabela não diz sai da codificação que a fonte declara e das trocas que ela lista. */
  private completar(letras: Map<number, string>, d: Dic): void {
    const conta = this.contas.texto;
    const e = this.seguir(d.get('Encoding'));
    const nome = e instanceof Nome ? e.v : ehDic(e) ? this.nomeDe(e.get('BaseEncoding')) : null;
    const todas = nome === 'WinAnsiEncoding' ? DO_WINDOWS : nome === 'MacRomanEncoding' ? DO_MAC : null;
    const trocas = ehDic(e) ? this.seguir(e.get('Differences')) : null;
    const daFonte = new Map<number, string | null>();
    let c = 0;
    for (const x of Array.isArray(trocas) ? trocas : []) {
      conta.gastar(POR_PECA);
      const v = this.seguir(x);
      if (typeof v === 'number') c = v;
      else if (v instanceof Nome) daFonte.set(c++, letraDoNome(v.v));
    }
    conta.gastar(256 * POR_ENTRADA);
    for (let i = 0; i < 256; i++) {
      if (letras.has(i)) continue;
      const letra = daFonte.has(i) ? daFonte.get(i) : todas ? (i < 32 ? null : todas[i]) : padrao(i);
      if (letra && letra !== '\ufffd') letras.set(i, letra);
    }
  }

  // ─────────────── só algumas páginas ───────────────

  /**
   * Um PDF novo só com estas páginas, com o que cada uma usa (letras, imagens) e o que foi preenchido no formulário. `null`
   * quando não dá: página que não existe ou arquivo trabalhoso demais. Links e comentários não vão — a leitura é do papel.
   */
  soAsPaginas(numeros: readonly number[]): Buffer | null {
    const folhas = numeros.map((n) => this.folhas[n - 1]);
    if (!folhas.length || folhas.some((f) => !f)) return null;
    const conta = this.contas.separar;
    const novos = new Map<number, number>();
    const fila: number[] = [];
    const numeroNovo = (velho: number): number => {
      let n = novos.get(velho);
      if (n === undefined) {
        n = 3 + folhas.length + fila.length;
        novos.set(velho, n);
        fila.push(velho);
      }
      return n;
    };
    const escrito = (v: Valor | undefined): string => escreverValor(v, numeroNovo, conta, 0);
    const FORA = new Set(['Parent', 'Annots', 'B', 'StructParents', 'StructParent', 'Metadata', 'PieceInfo', 'Thumb', 'AA', 'Tabs', 'Dur', 'Trans', 'LastModified']);
    // Da nota vai só o desenho: a página de volta (`P`), o campo pai e os destinos trariam o arquivo inteiro junto.
    const DA_NOTA = new Set(['Type', 'Subtype', 'Rect', 'F', 'AP', 'AS']);
    const novo = new PdfNovo('1.7');
    try {
      novo.por(1, '<</Type/Catalog/Pages 2 0 R>>');
      novo.por(2, `<</Type/Pages/Count ${folhas.length}/Kids[${folhas.map((_, i) => `${3 + i} 0 R`).join(' ')}]>>`);
      folhas.forEach((f, i) => {
        const d: Dic = new Map([...f].filter(([k]) => !FORA.has(k)));
        d.set('Type', new Nome('Page'));
        d.set('Parent', new Palavra('2 0 R'));
        if (!d.has('MediaBox')) d.set('MediaBox', [0, 0, 595, 842]);
        // O campo vai como carimbo com a marca de imprimir (4): sem o formulário de origem, o desenho de um campo não aparece, e
        // quem converte a página em imagem trata como impressão.
        const notas = this.notas(f, conta).map((n): Dic => new Map<string, Valor>([...[...n.dic].filter(([k]) => DA_NOTA.has(k)), ['Subtype', new Nome('Stamp')], ['F', 4]]));
        if (notas.length) d.set('Annots', notas);
        conta.gastar(POR_PECA);
        novo.por(3 + i, escrito(d));
      });
      // A fila cresce enquanto se escreve: cada objeto traz os que ele usa.
      for (let i = 0; i < fila.length; i++) {
        conta.gastar(POR_PECA);
        const v = this.objetos.get(fila[i]);
        const num = novos.get(fila[i])!;
        if (!(v instanceof Fluxo)) {
          novo.por(num, escrito(v));
          continue;
        }
        conta.gastar(v.bruto.length);
        novo.por(num, escrito(new Map(v.dic).set('Length', v.bruto.length)), '\nstream\n', v.bruto, '\nendstream');
      }
    } catch {
      return null;
    }
    return novo.fechar();
  }
}

/** Um valor como o PDF o escreve. O fluxo é sempre um objeto à parte: dentro de outro valor, não existe. */
function escreverValor(v: Valor | undefined, numeroNovo: (n: number) => number, conta: Conta, nivel: number): string {
  if (nivel > MAX_NIVEL) throw new PdfIlegivel('quebrado');
  conta.gastar(POR_ESCRITO);
  const nome = (n: string): string => {
    conta.gastar(POR_ESCRITO);
    return `/${n.replace(/[^\w.+-]/g, (c) => {
      conta.gastar(POR_ENTRADA);
      return `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`;
    })}`;
  };
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(6);
  if (v instanceof Nome) return nome(v.v);
  if (v instanceof Ref) return `${numeroNovo(v.num)} 0 R`;
  if (v instanceof Palavra) return v.v;
  if (v instanceof Texto) {
    conta.gastar(v.ate - v.de);
    return `<${v.b.toString('hex', v.de, v.ate)}>`;
  }
  if (Array.isArray(v)) return `[${v.map((x) => escreverValor(x, numeroNovo, conta, nivel + 1)).join(' ')}]`;
  if (!ehDic(v)) return 'null';
  let s = '<<';
  for (const [k, x] of v) s += `${nome(k)} ${escreverValor(x, numeroNovo, conta, nivel + 1)}\n`;
  return `${s}>>`;
}

/** Um PDF sendo escrito: os objetos na ordem em que chegam, e a tabela de posições no fim. */
export class PdfNovo {
  private readonly pedacos: Buffer[];
  private readonly posicoes: number[] = [];
  private tamanho: number;

  constructor(versao: string) {
    this.pedacos = [Buffer.from(`%PDF-${versao}\n%\xe2\xe3\xcf\xd3\n`, 'latin1')];
    this.tamanho = this.pedacos[0].length;
  }

  por(num: number, ...corpo: Array<Buffer | string>): void {
    this.posicoes[num] = this.tamanho;
    for (const x of [`${num} 0 obj\n`, ...corpo, '\nendobj\n']) {
      const b = typeof x === 'string' ? Buffer.from(x, 'latin1') : x;
      this.tamanho += b.length;
      this.pedacos.push(b);
    }
  }

  fechar(): Buffer {
    const linhas = this.posicoes.slice(1).map((p) => `${String(p).padStart(10, '0')} 00000 n \n`);
    const cauda = `xref\n0 ${this.posicoes.length}\n0000000000 65535 f \n${linhas.join('')}trailer\n<</Size ${this.posicoes.length}/Root 1 0 R>>\nstartxref\n${this.tamanho}\n%%EOF\n`;
    return Buffer.concat([...this.pedacos, Buffer.from(cauda)]);
  }
}

// ─────────────── as compressões ───────────────

/** Cada compressão que se abre, até `teto` bytes. `null` = não coube ou está estragada. */
const ABRIR: Record<string, ((b: Buffer, teto: number) => Buffer | null) | undefined> = Object.assign(Object.create(null), {
  FlateDecode: inflar,
  Fl: inflar,
  ASCIIHexDecode: abrirHexadecimal,
  AHx: abrirHexadecimal,
  ASCII85Decode: abrirAscii85,
  A85: abrirAscii85,
});

function inflar(b: Buffer, teto: number): Buffer | null {
  try {
    // O fluxo cortado no meio dá o que já tinha.
    return inflateSync(b, { maxOutputLength: teto, finishFlush: constants.Z_SYNC_FLUSH });
  } catch {
    return null;
  }
}

function abrirHexadecimal(b: Buffer, teto: number): Buffer | null {
  const fecho = b.indexOf(62);
  const fim = fecho < 0 ? b.length : fecho;
  if (fim > teto * 2) return null;
  const t = emBytes(b, 0, fim);
  return t.b.subarray(t.de, t.ate);
}

function abrirAscii85(b: Buffer, teto: number): Buffer | null {
  const saida = Buffer.allocUnsafe(Math.min(teto, b.length * 4) + 4);
  let n = 0;
  let grupo = 0;
  let quantos = 0;
  const soltar = (bytes: number): void => {
    for (let i = 0; i < bytes; i++) saida[n++] = Math.floor(grupo / 2 ** (24 - 8 * i)) & 255;
    grupo = 0;
    quantos = 0;
  };
  for (let i = 0; i < b.length && b[i] !== 126; i++) {
    if (n > teto) return null;
    const c = b[i];
    if (c === 122 && !quantos) soltar(4);
    else if (c >= 33 && c <= 117) {
      grupo = grupo * 85 + (c - 33);
      if (++quantos === 5) soltar(4);
    }
  }
  if (n > teto) return null;
  // O último grupo, incompleto: preenche com o maior algarismo e solta um byte a menos do que ele tem de algarismos.
  const sobra = quantos - 1;
  if (sobra > 0) {
    for (; quantos < 5; quantos++) grupo = grupo * 85 + 84;
    soltar(sobra);
  }
  return saida.subarray(0, n);
}

// ─────────────── as fotos do mesmo papel num arquivo só ───────────────

/** O tamanho, as cores e o giro de um JPEG (o cabeçalho dele). `null` = não é um JPEG que dá para pôr no PDF. */
export function medidasDoJpeg(b: Buffer): { largura: number; altura: number; cores: 1 | 3 | 4; giro: 0 | 90 | 180 | 270; invertido: boolean } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  let giro: 0 | 90 | 180 | 270 | null = null;
  let adobe = false;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      p += 2;
      continue;
    }
    const tam = b.readUInt16BE(p + 2);
    if (tam < 2) return null;
    // Só a primeira anotação do celular vale.
    if (m === 0xe1) giro ??= giroDoExif(b.subarray(p + 4, p + 2 + tam));
    if (m === 0xee && b.toString('latin1', p + 4, p + 9) === 'Adobe') adobe = true;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const cores = b[p + 9];
      const altura = b.readUInt16BE(p + 5);
      const largura = b.readUInt16BE(p + 7);
      if (!largura || !altura || b[p + 4] !== 8 || (cores !== 1 && cores !== 3 && cores !== 4)) return null;
      return { largura, altura, cores, giro: giro ?? 0, invertido: cores === 4 && adobe };
    }
    if (m === 0xda || m === 0xd9) return null;
    p += 2 + tam;
  }
  return null;
}

/** O celular grava a foto deitada e anota o giro: sem ele, o papel iria virado para a leitura. `null` = não é a anotação dele. */
function giroDoExif(b: Buffer): 0 | 90 | 180 | 270 | null {
  if (b.toString('latin1', 0, 6) !== 'Exif\0\0' || b.length < 20) return null;
  const t = b.subarray(6);
  const menor = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o: number): number => (o + 2 <= t.length ? (menor ? t.readUInt16LE(o) : t.readUInt16BE(o)) : 0);
  const u32 = (o: number): number => (o + 4 <= t.length ? (menor ? t.readUInt32LE(o) : t.readUInt32BE(o)) : 0);
  const ifd = u32(4);
  const n = Math.min(u16(ifd), 200);
  for (let i = 0; i < n; i++) {
    const o = ifd + 2 + i * 12;
    if (u16(o) === 0x0112) return ({ 3: 180, 6: 90, 8: 270 } as Record<number, 90 | 180 | 270>)[u16(o + 8)] ?? 0;
  }
  return 0;
}

/** As fotos (JPEG) do mesmo papel num PDF só, uma por página, na ordem mandada e em pé. `null` se alguma não serve. */
export function fotosEmPdf(fotos: readonly Buffer[]): Buffer | null {
  const medidas = fotos.map(medidasDoJpeg);
  if (!fotos.length || medidas.some((m) => !m)) return null;
  const novo = new PdfNovo('1.4');
  novo.por(1, '<</Type/Catalog/Pages 2 0 R>>');
  novo.por(2, `<</Type/Pages/Count ${fotos.length}/Kids[${fotos.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  fotos.forEach((foto, i) => {
    const m = medidas[i]!;
    const escala = 842 / Math.max(m.largura, m.altura);
    const l = (m.largura * escala).toFixed(2);
    const a = (m.altura * escala).toFixed(2);
    const n = 3 + i * 3;
    const desenho = `q ${l} 0 0 ${a} 0 0 cm /F Do Q`;
    novo.por(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${l} ${a}]/Rotate ${m.giro}/Resources<</XObject<</F ${n + 2} 0 R>>>>/Contents ${n + 1} 0 R>>`);
    novo.por(n + 1, `<</Length ${desenho.length}>>\nstream\n${desenho}\nendstream`);
    const cor = m.cores === 1 ? 'DeviceGray' : m.cores === 3 ? 'DeviceRGB' : 'DeviceCMYK';
    novo.por(
      n + 2,
      `<</Type/XObject/Subtype/Image/Width ${m.largura}/Height ${m.altura}/ColorSpace/${cor}/BitsPerComponent 8/Filter/DCTDecode${m.invertido ? '/Decode[1 0 1 0 1 0 1 0]' : ''}/Length ${foto.length}>>\nstream\n`,
      foto,
      '\nendstream',
    );
  });
  return novo.fechar();
}

// ─────────────── o trecho existe na página? ───────────────

/** Só letras e números, sem acento e em minúsculas: a quebra de linha, o hífen e o espaço a mais não contam. */
export const soLetrasENumeros = (t: string): string =>
  t
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/**
 * O trecho está escrito neste texto, seguido? As marcas do que ficou de fora ("[nome]") e as reticências separam pedaços, que
 * têm de aparecer na mesma ordem. Trecho com menos de três letras não prova nada.
 */
export const trechoNoTexto = (trecho: string, texto: string): boolean => pedacosEmOrdem(trecho, soLetrasENumeros(texto));

/** O mesmo, com o texto já só em letras e números. */
function pedacosEmOrdem(trecho: string, alvo: string): boolean {
  const pedacos = trecho
    .split(/\[(?:documento|endereço|contato|nome)\]|\.{3}|…/u)
    .map(soLetrasENumeros)
    .filter(Boolean);
  if (pedacos.join('').length < 3) return false;
  let de = 0;
  for (const p of pedacos) {
    const em = alvo.indexOf(p, de);
    if (em < 0) return false;
    de = em + p.length;
  }
  return true;
}
