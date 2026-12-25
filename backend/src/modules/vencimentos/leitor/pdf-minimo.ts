import { constants, inflateSync } from 'node:zlib';

// LEITOR DE DOCUMENTOS (LD1) — O PDF, SEM IA E SEM PEÇA NOVA. O leitor precisa de três coisas do arquivo antes e depois da IA:
//   1. quantas páginas ele tem (o preço antes de ler, LD-10);
//   2. o texto de cada página, para conferir que o trecho que a IA copiou existe ali (LD-2);
//   3. um PDF só com algumas páginas, para a segunda leitura receber só a página da data (LD-3).
// Não desenha nada. O que ele não entende (senha, fonte sem tabela de letras, página que é uma foto) ele DIZ que não entende —
// `null`, nunca um palpite —, e quem chama trata como a foto: sem a conferência do trecho.
//
// O arquivo vem de fora (V127): cada laço tem teto, a descompressão tem limite por fluxo e no total, e a referência que dá a
// volta não prende. Lê os objetos na ordem do arquivo, sem depender da tabela de posições (a errada é comum); o objeto escrito
// de novo mais adiante vale no lugar do antigo, como na atualização do próprio PDF.

const MAX_OBJETOS = 200_000;
const MAX_NIVEL = 60;
const MAX_FLUXO = 40 * 1024 * 1024;
const MAX_ABERTO = 120 * 1024 * 1024;
const MAX_NOS = 20_000;
/** Os passos da leitura do texto, somados em todas as páginas do arquivo: um PDF feito para travar para aqui. */
const MAX_OPERADORES = 4_000_000;
const MAX_DESENHOS = 600;
const MAX_NOTAS = 2_000;

class Nome {
  constructor(readonly v: string) {}
}
class Ref {
  constructor(readonly num: number) {}
}
class Texto {
  constructor(readonly b: Buffer) {}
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

/** Por que o arquivo não abriu: tem senha, ou não dá para seguir a estrutura dele. */
export class PdfIlegivel extends Error {
  constructor(readonly motivo: 'cifrado' | 'quebrado') {
    super(`PDF ${motivo}`);
  }
}

const ESPACO = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) ESPACO[c] = 1;
const DELIMITADOR = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIMITADOR[c.charCodeAt(0)] = 1;
const hexDe = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

/** O leitor dos valores do PDF (números, nomes, textos, listas, dicionários), a partir de uma posição. */
class Leitor {
  constructor(
    readonly b: Buffer,
    public p = 0,
  ) {}

  get fim(): boolean {
    this.pular();
    return this.p >= this.b.length;
  }

  pular(): void {
    const { b } = this;
    while (this.p < b.length) {
      const c = b[this.p];
      if (ESPACO[c]) this.p++;
      else if (c === 37) while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++;
      else return;
    }
  }

  /** O próximo valor; `undefined` no fim do arquivo ou no fechamento de lista ou de dicionário. */
  valor(nivel = 0): Valor | undefined {
    if (nivel > MAX_NIVEL) throw new PdfIlegivel('quebrado');
    this.pular();
    const { b } = this;
    if (this.p >= b.length) return undefined;
    const c = b[this.p];
    if (c === 47) return this.nome();
    if (c === 40) return this.literal();
    if (c === 60) return b[this.p + 1] === 60 ? this.dicionario(nivel) : this.hexadecimal();
    if (c === 91) {
      this.p++;
      const lista: Valor[] = [];
      for (;;) {
        const v = this.valor(nivel + 1);
        if (v === undefined) {
          this.pular();
          if (b[this.p] === 93) this.p++;
          return lista;
        }
        lista.push(v);
      }
    }
    if (c === 93 || c === 62) return undefined;
    if (c === 41 || c === 123 || c === 125) {
      this.p++;
      return new Palavra(String.fromCharCode(c));
    }
    return this.solto();
  }

  private nome(): Nome {
    const { b } = this;
    this.p++;
    let s = '';
    while (this.p < b.length && !ESPACO[b[this.p]] && !DELIMITADOR[b[this.p]]) {
      if (b[this.p] === 35 && hexDe(b[this.p + 1]) >= 0 && hexDe(b[this.p + 2]) >= 0) {
        s += String.fromCharCode(hexDe(b[this.p + 1]) * 16 + hexDe(b[this.p + 2]));
        this.p += 3;
      } else s += String.fromCharCode(b[this.p++]);
    }
    return new Nome(s);
  }

  private literal(): Texto {
    const { b } = this;
    const saida: number[] = [];
    let aberto = 1;
    this.p++;
    while (this.p < b.length) {
      const c = b[this.p++];
      if (c === 92) {
        const e = b[this.p++];
        if (e === 110) saida.push(10);
        else if (e === 114) saida.push(13);
        else if (e === 116) saida.push(9);
        else if (e === 98) saida.push(8);
        else if (e === 102) saida.push(12);
        else if (e >= 48 && e <= 55) {
          let n = e - 48;
          for (let i = 0; i < 2 && b[this.p] >= 48 && b[this.p] <= 55; i++) n = n * 8 + (b[this.p++] - 48);
          saida.push(n & 255);
        } else if (e === 13) {
          if (b[this.p] === 10) this.p++;
        } else if (e !== 10 && e !== undefined) saida.push(e);
      } else if (c === 40) {
        aberto++;
        saida.push(c);
      } else if (c === 41) {
        if (--aberto === 0) break;
        saida.push(c);
      } else saida.push(c);
    }
    return new Texto(Buffer.from(saida));
  }

  private hexadecimal(): Texto {
    const { b } = this;
    const saida: number[] = [];
    let alto = -1;
    this.p++;
    while (this.p < b.length) {
      const c = b[this.p++];
      if (c === 62) break;
      const h = hexDe(c);
      if (h < 0) continue;
      if (alto < 0) alto = h;
      else {
        saida.push(alto * 16 + h);
        alto = -1;
      }
    }
    if (alto >= 0) saida.push(alto * 16);
    return new Texto(Buffer.from(saida));
  }

  private dicionario(nivel: number): Dic {
    const { b } = this;
    const d: Dic = new Map();
    this.p += 2;
    for (;;) {
      this.pular();
      if (this.p >= b.length) return d;
      if (b[this.p] === 62) {
        this.p += b[this.p + 1] === 62 ? 2 : 1;
        return d;
      }
      const k = this.valor(nivel + 1);
      if (k === undefined) return d;
      if (!(k instanceof Nome)) continue;
      const v = this.valor(nivel + 1);
      if (v === undefined) return d;
      d.set(k.v, v);
    }
  }

  /** Número, referência ("12 0 R"), `true`/`false`/`null` ou uma palavra (operador, `obj`, `stream`). */
  private solto(): Valor {
    const t = this.pedaco();
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(t)) {
      const n = Number(t);
      if (/^\d{1,10}$/.test(t)) {
        const volta = this.p;
        this.pular();
        const g = this.pedaco();
        if (/^\d{1,5}$/.test(g)) {
          this.pular();
          if (this.b[this.p] === 82 && this.pedaco() === 'R') return new Ref(n);
        }
        this.p = volta;
      }
      return n;
    }
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    // Número mal escrito ("--5", "1.2.3"): vale zero, como os leitores de PDF fazem.
    return /^[+\-.\d]+$/.test(t) ? 0 : new Palavra(t);
  }

  private pedaco(): string {
    const ini = this.p;
    while (this.p < this.b.length && !ESPACO[this.b[this.p]] && !DELIMITADOR[this.b[this.p]]) this.p++;
    // Um byte que não é de nenhum pedaço (não acontece no arquivo certo) nunca trava o laço.
    if (this.p === ini) this.p++;
    return this.b.toString('latin1', ini, Math.min(this.p, ini + 200));
  }
}

const ehDic = (v: unknown): v is Dic => v instanceof Map;

/** Depois do dicionário vem `stream`? Devolve o começo e o fim dos bytes dele, e onde a leitura continua. */
function fluxoDepois(b: Buffer, p: number, dic: Dic): { ini: number; fim: number; depois: number } | null {
  const l = new Leitor(b, p);
  l.pular();
  if (b.toString('latin1', l.p, l.p + 6) !== 'stream') return null;
  let ini = l.p + 6;
  if (b[ini] === 13) ini++;
  if (b[ini] === 10) ini++;
  const dito = dic.get('Length');
  if (typeof dito === 'number' && dito >= 0 && ini + dito <= b.length) {
    // O tamanho dito só vale se o `endstream` está logo depois dele.
    const q = b.indexOf('endstream', ini + dito, 'latin1');
    if (q >= 0 && q - (ini + dito) <= 4) return { ini, fim: ini + dito, depois: q + 9 };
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
  letras: Map<number, string> | null;
  base: ((codigo: number) => string | null) | null;
}
interface Correndo {
  partes: string[];
  lidas: number;
  perdidas: number;
  desenhos: number;
}

/** A letra de um byte na codificação do Windows ou do Mac. Sem a tabela no Node (compilação sem os idiomas), a do Latin-1. */
const umByte = (codificacao: 'windows-1252' | 'macintosh'): ((c: number) => string | null) => {
  let d: TextDecoder | null = null;
  try {
    d = new TextDecoder(codificacao);
  } catch {
    /* fica a do Latin-1 */
  }
  return (c) => (c < 32 || c > 255 ? null : d ? d.decode(Uint8Array.of(c)) : String.fromCharCode(c));
};
const padrao = (c: number): string | null => (c === 0xae ? 'fi' : c === 0xaf ? 'fl' : c >= 32 && c < 127 ? String.fromCharCode(c) : c >= 161 ? ' ' : null);
const ACENTOS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circumflex: '\u0302', tilde: '\u0303', dieresis: '\u0308', cedilla: '\u0327', ring: '\u030a', caron: '\u030c' };
const POR_EXTENSO: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', ordfeminine: 'ª', ordmasculine: 'º', germandbls: 'ss', ae: 'ae', AE: 'AE', oslash: 'o', Oslash: 'O' };
// Os sinais que a comparação ignora de qualquer jeito: a letra existe, só não interessa qual.
const SINAL = /^(?:space|period|comma|colon|semicolon|hyphen|minus|endash|emdash|slash|backslash|paren(?:left|right)|bracket(?:left|right)|brace(?:left|right)|quote\w*|percent|dollar|ampersand|asterisk|plus|equal|less|greater|question|exclam|at|numbersign|underscore|bar|degree|section|bullet|nbspace|nonbreakingspace|sfthyphen|copyright|registered|trademark|ellipsis|guil\w+|currency|asciitilde|asciicircum|grave|acute|cedilla|dieresis|macron|periodcentered)$/;

function letraDoNome(n: string): string | null {
  const nome = n.split('.')[0];
  if (/^[A-Za-z]$/.test(nome)) return nome;
  if (POR_EXTENSO[nome]) return POR_EXTENSO[nome];
  const u = /^(?:uni|u)([0-9A-Fa-f]{4,6})$/.exec(nome);
  if (u) return String.fromCodePoint(Math.min(parseInt(u[1].slice(0, 4), 16), 0x10ffff));
  const a = /^([A-Za-z])(acute|grave|circumflex|tilde|dieresis|cedilla|ring|caron)$/.exec(nome);
  if (a) return (a[1] + ACENTOS[a[2]]).normalize('NFC');
  return SINAL.test(nome) ? ' ' : null;
}

/** A tabela de letras que o próprio PDF traz (`ToUnicode`). */
function tabelaDeLetras(t: string): { passo: number; letras: Map<number, string> } {
  const letras = new Map<number, string>();
  const utf16 = (h: string): string => {
    const b = Buffer.from(h.replace(/\s/g, ''), 'hex');
    if (b.length === 1) return String.fromCharCode(b[0]);
    let s = '';
    for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b.readUInt16BE(i));
    return s;
  };
  let passo = 0;
  for (const m of t.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) for (const x of m[1].matchAll(/<([0-9A-Fa-f\s]+)>/g)) passo = Math.max(passo, Math.ceil(x[1].replace(/\s/g, '').length / 2));
  for (const m of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const x of m[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]*)>/g)) if (letras.size < 70_000) letras.set(parseInt(x[1].replace(/\s/g, ''), 16), utf16(x[2]));
  for (const m of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const x of m[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(?:<([0-9A-Fa-f\s]*)>|\[([^\]]*)\])/g)) {
      const de = parseInt(x[1].replace(/\s/g, ''), 16);
      const ate = Math.min(parseInt(x[2].replace(/\s/g, ''), 16), de + 65_535);
      if (x[4] !== undefined) {
        [...x[4].matchAll(/<([0-9A-Fa-f\s]*)>/g)].forEach((y, i) => de + i <= ate && letras.set(de + i, utf16(y[1])));
        continue;
      }
      const base = utf16(x[3] ?? '');
      if (!base) continue;
      const ultima = base.charCodeAt(base.length - 1);
      for (let c = de; c <= ate && letras.size < 70_000; c++) letras.set(c, base.slice(0, -1) + String.fromCharCode((ultima + (c - de)) & 0xffff));
    }
  return { passo, letras };
}

export class PdfMinimo {
  private readonly objetos = new Map<number, Valor>();
  private readonly onde = new Map<number, number>();
  private readonly folhas: Dic[] = [];
  private readonly fontes = new Map<Valor, Fonte>();
  private readonly textos = new Map<number, string | null>();
  private aberto = 0;
  private operadores = 0;

  private constructor(private readonly b: Buffer) {}

  /** Abre o arquivo: conta as páginas. Com senha ou sem árvore de páginas, `PdfIlegivel`. */
  static abrir(b: Buffer): PdfMinimo {
    const pdf = new PdfMinimo(b);
    pdf.varrer();
    if (!pdf.folhas.length) throw new PdfIlegivel('quebrado');
    return pdf;
  }

  get paginas(): number {
    return this.folhas.length;
  }

  // ─────────────── a estrutura ───────────────

  private varrer(): void {
    const { b } = this;
    const s = b.toString('latin1');
    const re = /(\d{1,10})[\0\t\n\f\r ]+(\d{1,5})[\0\t\n\f\r ]+obj(?![A-Za-z])|\btrailer\b/g;
    const caudas: Dic[] = [];
    const pacotes: Array<{ fluxo: Fluxo; em: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) && this.objetos.size < MAX_OBJETOS) {
      const l = new Leitor(b, re.lastIndex);
      let v: Valor | undefined;
      try {
        v = l.valor();
      } catch {
        continue;
      }
      if (!m[1]) {
        if (ehDic(v)) caudas.push(v);
        continue;
      }
      if (v === undefined || v instanceof Palavra) continue;
      const num = Number(m[1]);
      let depois = l.p;
      if (ehDic(v)) {
        const f = fluxoDepois(b, l.p, v);
        if (f) {
          v = new Fluxo(v, b.subarray(f.ini, f.fim));
          depois = f.depois;
          const tipo = this.nomeDe((v as Fluxo).dic.get('Type'));
          if (tipo === 'ObjStm') pacotes.push({ fluxo: v as Fluxo, em: m.index });
          if (tipo === 'XRef') caudas.push((v as Fluxo).dic);
        }
      }
      this.objetos.set(num, v);
      this.onde.set(num, m.index);
      re.lastIndex = Math.max(depois, re.lastIndex);
    }
    if (caudas.some((c) => c.has('Encrypt') && this.seguir(c.get('Encrypt')) !== null)) throw new PdfIlegivel('cifrado');
    for (const { fluxo, em } of pacotes) this.abrirPacote(fluxo, em);
    const raiz = this.raiz(caudas);
    if (raiz) this.juntarFolhas(raiz);
  }

  /** Os objetos que o PDF guarda juntos num fluxo só. O escrito depois no arquivo vale. */
  private abrirPacote(f: Fluxo, em: number): void {
    const dados = this.abrirFluxo(f);
    const n = this.seguir(f.dic.get('N'));
    const primeiro = this.seguir(f.dic.get('First'));
    if (!dados || typeof n !== 'number' || typeof primeiro !== 'number') return;
    const l = new Leitor(dados);
    const lugares: Array<[number, number]> = [];
    for (let i = 0; i < Math.min(n, MAX_OBJETOS); i++) {
      const num = l.valor();
      const pos = l.valor();
      if (typeof num !== 'number' || typeof pos !== 'number') break;
      lugares.push([num, pos]);
    }
    for (const [num, pos] of lugares) {
      if ((this.onde.get(num) ?? -1) > em || this.objetos.size >= MAX_OBJETOS) continue;
      try {
        const v = new Leitor(dados, primeiro + pos).valor();
        if (v === undefined || v instanceof Palavra) continue;
        this.objetos.set(num, v);
        this.onde.set(num, em);
      } catch {
        /* um objeto estragado não derruba os outros */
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
    const HERDA = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
    const vistos = new Set<Dic>();
    const pilha: Array<{ no: Valor | undefined; herdado: Dic; nivel: number }> = [{ no: raiz.get('Pages'), herdado: new Map(), nivel: 0 }];
    while (pilha.length && vistos.size < MAX_NOS) {
      const { no, herdado, nivel } = pilha.pop()!;
      const d = this.seguir(no);
      if (!ehDic(d) || vistos.has(d) || nivel > MAX_NIVEL) continue;
      vistos.add(d);
      const meu: Dic = new Map(herdado);
      for (const k of HERDA) if (d.has(k)) meu.set(k, d.get(k)!);
      const filhos = this.seguir(d.get('Kids'));
      if (Array.isArray(filhos) && this.nomeDe(d.get('Type')) !== 'Page') {
        for (let i = Math.min(filhos.length, MAX_NOS) - 1; i >= 0; i--) pilha.push({ no: filhos[i], herdado: meu, nivel: nivel + 1 });
        continue;
      }
      this.folhas.push(new Map([...meu, ...d]));
    }
  }

  private seguir(v: Valor | undefined): Valor {
    let x: Valor | undefined = v;
    for (let i = 0; x instanceof Ref && i < 32; i++) x = this.objetos.get(x.num);
    return x === undefined || x instanceof Ref ? null : x;
  }

  private nomeDe(v: Valor | undefined): string | null {
    const x = this.seguir(v);
    return x instanceof Nome ? x.v : null;
  }

  /** O conteúdo de um fluxo, aberto. `null` = compressão que este leitor não abre, ou passou do teto. */
  private abrirFluxo(f: Fluxo): Buffer | null {
    const filtros = this.seguir(f.dic.get('Filter') ?? f.dic.get('F'));
    const lista = (Array.isArray(filtros) ? filtros : filtros === null ? [] : [filtros]).map((x) => this.nomeDe(x));
    const parametros = this.seguir(f.dic.get('DecodeParms') ?? f.dic.get('DP'));
    for (const p of Array.isArray(parametros) ? parametros : [parametros]) {
      const d = this.seguir(p);
      const previsor = ehDic(d) ? this.seguir(d.get('Predictor')) : null;
      if (typeof previsor === 'number' && previsor > 1) return null;
    }
    let b = f.bruto;
    for (const nome of lista) {
      if (nome === 'FlateDecode' || nome === 'Fl') {
        const resto = MAX_ABERTO - this.aberto;
        if (resto <= 0) return null;
        try {
          b = inflateSync(b, { maxOutputLength: Math.min(MAX_FLUXO, resto), finishFlush: constants.Z_SYNC_FLUSH });
        } catch {
          return null;
        }
        this.aberto += b.length;
      } else if (nome === 'ASCIIHexDecode' || nome === 'AHx') {
        b = Buffer.from(b.toString('latin1').split('>')[0].replace(/[^0-9A-Fa-f]/g, ''), 'hex');
      } else if (nome === 'ASCII85Decode' || nome === 'A85') {
        b = abrirAscii85(b);
      } else return null;
    }
    return b;
  }

  // ─────────────── o texto ───────────────

  /**
   * O texto da página `n` (a primeira é 1), na ordem em que o arquivo o escreve. `null` = não dá para conferir: a página é uma
   * foto, a fonte não diz que letra é cada símbolo, ou o texto está escondido por baixo de uma imagem escaneada.
   */
  textoDaPagina(n: number): string | null {
    if (!this.textos.has(n)) this.textos.set(n, this.lerOTexto(n));
    return this.textos.get(n) ?? null;
  }

  private lerOTexto(n: number): string | null {
    const folha = this.folhas[n - 1];
    if (!folha) return null;
    const c: Correndo = { partes: [], lidas: 0, perdidas: 0, desenhos: 0 };
    try {
      const conteudo = this.seguir(folha.get('Contents'));
      const pedacos = (Array.isArray(conteudo) ? conteudo : [conteudo]).map((x) => this.seguir(x)).filter((x): x is Fluxo => x instanceof Fluxo);
      const abertos: Buffer[] = [];
      for (const p of pedacos) {
        const b = this.abrirFluxo(p);
        if (!b) return null;
        abertos.push(b, Buffer.from('\n'));
      }
      this.correr(Buffer.concat(abertos), this.recursos(folha), c, 0);
      // O formulário preenchido: o que se digitou fica no desenho do campo, fora do conteúdo da página.
      for (const nota of this.notas(folha)) {
        const b = this.abrirFluxo(nota.desenho);
        c.partes.push(' ');
        if (b) this.correr(b, this.recursos(nota.desenho.dic), c, 1);
      }
    } catch {
      return null;
    }
    const texto = c.partes.join('').replace(/\s+/g, ' ').trim();
    if (c.perdidas > (c.lidas + c.perdidas) * 0.1) return null;
    return (texto.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 20 ? texto : null;
  }

  private recursos(d: Dic): Dic {
    const r = this.seguir(d.get('Resources'));
    return ehDic(r) ? r : new Map();
  }

  /** Os campos de formulário e os carimbos da página que têm desenho próprio (os escondidos ficam de fora). */
  private notas(folha: Dic): Array<{ dic: Dic; desenho: Fluxo }> {
    const lista = this.seguir(folha.get('Annots'));
    if (!Array.isArray(lista)) return [];
    const saida: Array<{ dic: Dic; desenho: Fluxo }> = [];
    for (const x of lista.slice(0, MAX_NOTAS)) {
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
    const l = new Leitor(b);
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
      if (!(v instanceof Texto) || modo === 3) return;
      c.partes.push(this.letras(v.b, fonte, c));
    };
    while (!l.fim) {
      if (++this.operadores > MAX_OPERADORES) throw new PdfIlegivel('quebrado');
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
          if (x instanceof Fluxo && this.nomeDe(x.dic.get('Subtype')) === 'Form' && nivel < 8 && ++c.desenhos <= MAX_DESENHOS) {
            const dentro = this.abrirFluxo(x);
            if (dentro) this.correr(dentro, x.dic.has('Resources') ? this.recursos(x.dic) : recursos, c, nivel + 1);
          }
          break;
        }
        case 'ID': {
          // A imagem escrita no meio do texto: pular os bytes dela até o "EI" solto.
          const q = b.toString('latin1', l.p).search(/[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ]|$)/);
          l.p = q < 0 ? b.length : l.p + q + 3;
          break;
        }
        default:
      }
      pilha = [];
    }
  }

  private letras(b: Buffer, f: Fonte | null, c: Correndo): string {
    if (!f) {
      c.perdidas += b.length;
      return '';
    }
    let s = '';
    for (let i = 0; i + f.passo <= b.length; i += f.passo) {
      let codigo = 0;
      for (let k = 0; k < f.passo; k++) codigo = codigo * 256 + b[i + k];
      const letra = f.letras?.get(codigo) ?? f.base?.(codigo) ?? null;
      if (letra === null || letra === '\ufffd') c.perdidas++;
      else {
        c.lidas++;
        s += letra;
      }
    }
    return s;
  }

  private fonteDe(v: Valor | undefined): Fonte | null {
    const d = this.seguir(v);
    if (!ehDic(d)) return null;
    const guardada = this.fontes.get(d);
    if (guardada) return guardada;
    const composta = this.nomeDe(d.get('Subtype')) === 'Type0';
    const tabela = this.seguir(d.get('ToUnicode'));
    const aberta = tabela instanceof Fluxo ? this.abrirFluxo(tabela) : null;
    const t = aberta ? tabelaDeLetras(aberta.toString('latin1')) : null;
    const f: Fonte = {
      passo: composta ? Math.min(Math.max(t?.passo || 2, 1), 4) : 1,
      letras: t && t.letras.size ? t.letras : null,
      base: composta ? null : this.codificacao(d),
    };
    this.fontes.set(d, f);
    return f;
  }

  /** Sem a tabela de letras, a codificação que a fonte simples declara (e as trocas que ela lista). */
  private codificacao(d: Dic): (c: number) => string | null {
    const e = this.seguir(d.get('Encoding'));
    const nome = e instanceof Nome ? e.v : ehDic(e) ? this.nomeDe(e.get('BaseEncoding')) : null;
    const base = nome === 'WinAnsiEncoding' ? umByte('windows-1252') : nome === 'MacRomanEncoding' ? umByte('macintosh') : padrao;
    const trocas = ehDic(e) ? this.seguir(e.get('Differences')) : null;
    if (!Array.isArray(trocas)) return base;
    const mapa = new Map<number, string | null>();
    let c = 0;
    for (const x of trocas) {
      const v = this.seguir(x);
      if (typeof v === 'number') c = v;
      else if (v instanceof Nome) mapa.set(c++, letraDoNome(v.v));
    }
    return (codigo) => (mapa.has(codigo) ? mapa.get(codigo)! : base(codigo));
  }

  // ─────────────── só algumas páginas ───────────────

  /**
   * Um PDF novo só com estas páginas, com o que cada uma usa (letras, imagens) e o que foi preenchido no formulário. `null`
   * quando não dá: página que não existe ou arquivo grande demais. Links e comentários não vão — a leitura é do papel.
   */
  soAsPaginas(numeros: readonly number[]): Buffer | null {
    const folhas = numeros.map((n) => this.folhas[n - 1]);
    if (!folhas.length || folhas.some((f) => !f)) return null;
    const novos = new Map<number, number>();
    const fila: number[] = [];
    let proximo = 3 + folhas.length;
    const numeroNovo = (velho: number): number => {
      let n = novos.get(velho);
      if (n === undefined) {
        n = proximo++;
        novos.set(velho, n);
        fila.push(velho);
      }
      return n;
    };
    const FORA = new Set(['Parent', 'Annots', 'B', 'StructParents', 'StructParent', 'Metadata', 'PieceInfo', 'Thumb', 'AA', 'Tabs', 'Dur', 'Trans', 'LastModified']);
    // Da nota vai só o desenho: a página de volta (`P`), o campo pai e os destinos trariam o arquivo inteiro junto.
    const DA_NOTA = new Set(['Type', 'Subtype', 'Rect', 'F', 'AP', 'AS']);
    const pedacos: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    const posicoes: number[] = [];
    let tamanho = pedacos[0].length;
    const por = (num: number, corpo: Buffer): void => {
      const b = Buffer.concat([Buffer.from(`${num} 0 obj\n`), corpo, Buffer.from('\nendobj\n')]);
      posicoes[num] = tamanho;
      tamanho += b.length;
      pedacos.push(b);
    };
    try {
      por(1, Buffer.from('<</Type/Catalog/Pages 2 0 R>>'));
      por(2, Buffer.from(`<</Type/Pages/Count ${folhas.length}/Kids[${folhas.map((_, i) => `${3 + i} 0 R`).join(' ')}]>>`));
      folhas.forEach((f, i) => {
        const d: Dic = new Map([...f].filter(([k]) => !FORA.has(k)));
        d.set('Type', new Nome('Page'));
        d.set('Parent', new Palavra('2 0 R'));
        if (!d.has('MediaBox')) d.set('MediaBox', [0, 0, 595, 842]);
        // O campo vai como carimbo com a marca de imprimir (4): sem o formulário de origem, o desenho de um campo não aparece, e
        // quem converte a página em imagem trata como impressão.
        const notas = this.notas(f).map((n): Dic => new Map<string, Valor>([...[...n.dic].filter(([k]) => DA_NOTA.has(k)), ['Subtype', new Nome('Stamp')], ['F', 4]]));
        if (notas.length) d.set('Annots', notas);
        por(3 + i, escreverValor(d, numeroNovo, 0));
      });
      for (let i = 0; i < fila.length; i++) {
        if (fila.length > 50_000 || tamanho > 30 * 1024 * 1024) return null;
        por(novos.get(fila[i])!, escreverValor(this.objetos.get(fila[i]) ?? null, numeroNovo, 0));
      }
    } catch {
      return null;
    }
    const linhas = posicoes.slice(1).map((p) => `${String(p).padStart(10, '0')} 00000 n \n`);
    pedacos.push(Buffer.from(`xref\n0 ${proximo}\n0000000000 65535 f \n${linhas.join('')}trailer\n<</Size ${proximo}/Root 1 0 R>>\nstartxref\n${tamanho}\n%%EOF\n`));
    return Buffer.concat(pedacos);
  }
}

function escreverValor(v: Valor | undefined, numeroNovo: (n: number) => number, nivel: number): Buffer {
  if (nivel > MAX_NIVEL) throw new PdfIlegivel('quebrado');
  const nome = (n: string): string => `/${n.replace(/[^\w.+-]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`)}`;
  if (v === null || v === undefined) return Buffer.from('null');
  if (typeof v === 'boolean') return Buffer.from(String(v));
  if (typeof v === 'number') return Buffer.from(Number.isInteger(v) ? String(v) : v.toFixed(6));
  if (v instanceof Nome) return Buffer.from(nome(v.v));
  if (v instanceof Ref) return Buffer.from(`${numeroNovo(v.num)} 0 R`);
  if (v instanceof Texto) return Buffer.from(`<${v.b.toString('hex')}>`);
  if (v instanceof Palavra) return Buffer.from(v.v);
  if (v instanceof Fluxo) {
    const d: Dic = new Map(v.dic);
    d.set('Length', v.bruto.length);
    return Buffer.concat([escreverValor(d, numeroNovo, nivel + 1), Buffer.from('\nstream\n'), v.bruto, Buffer.from('\nendstream')]);
  }
  const partes: Buffer[] = [];
  if (Array.isArray(v)) {
    partes.push(Buffer.from('['));
    for (const x of v) partes.push(escreverValor(x, numeroNovo, nivel + 1), Buffer.from(' '));
    partes.push(Buffer.from(']'));
    return Buffer.concat(partes);
  }
  partes.push(Buffer.from('<<'));
  for (const [k, x] of v) partes.push(Buffer.from(`${nome(k)} `), escreverValor(x, numeroNovo, nivel + 1), Buffer.from('\n'));
  partes.push(Buffer.from('>>'));
  return Buffer.concat(partes);
}

function abrirAscii85(b: Buffer): Buffer {
  const saida: number[] = [];
  let grupo: number[] = [];
  const soltar = (n: number): void => {
    while (grupo.length < 5) grupo.push(84);
    const x = grupo.reduce((a, d) => a * 85 + d, 0);
    for (let i = 0; i < n; i++) saida.push(Math.floor(x / 2 ** (24 - 8 * i)) & 255);
    grupo = [];
  };
  for (const c of b) {
    if (c === 126) break;
    if (c === 122 && !grupo.length) saida.push(0, 0, 0, 0);
    else if (c >= 33 && c <= 117) {
      grupo.push(c - 33);
      if (grupo.length === 5) soltar(4);
    }
  }
  if (grupo.length > 1) soltar(grupo.length - 1);
  return Buffer.from(saida);
}

// ─────────────── as fotos do mesmo papel num arquivo só ───────────────

/** O tamanho, as cores e o giro de um JPEG (o cabeçalho dele). `null` = não é um JPEG que dá para pôr no PDF. */
export function medidasDoJpeg(b: Buffer): { largura: number; altura: number; cores: 1 | 3 | 4; giro: 0 | 90 | 180 | 270; invertido: boolean } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  let giro: 0 | 90 | 180 | 270 = 0;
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
    if (m === 0xe1) giro = giroDoExif(b.subarray(p + 4, p + 2 + tam)) ?? giro;
    if (m === 0xee && b.toString('latin1', p + 4, p + 9) === 'Adobe') adobe = true;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const cores = b[p + 9];
      const altura = b.readUInt16BE(p + 5);
      const largura = b.readUInt16BE(p + 7);
      if (!largura || !altura || b[p + 4] !== 8 || (cores !== 1 && cores !== 3 && cores !== 4)) return null;
      return { largura, altura, cores, giro, invertido: cores === 4 && adobe };
    }
    if (m === 0xda || m === 0xd9) return null;
    p += 2 + tam;
  }
  return null;
}

/** O celular grava a foto deitada e anota o giro: sem ele, o papel iria virado para a leitura. */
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
    if (u16(o) === 0x0112) return ({ 1: 0, 3: 180, 6: 90, 8: 270 } as Record<number, 0 | 90 | 180 | 270>)[u16(o + 8)] ?? null;
  }
  return null;
}

/** As fotos (JPEG) do mesmo papel num PDF só, uma por página, na ordem mandada e em pé. `null` se alguma não serve. */
export function fotosEmPdf(fotos: readonly Buffer[]): Buffer | null {
  const medidas = fotos.map(medidasDoJpeg);
  if (!fotos.length || medidas.some((m) => !m)) return null;
  const pedacos: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const posicoes: number[] = [];
  let tamanho = pedacos[0].length;
  const por = (num: number, ...corpo: Buffer[]): void => {
    const b = Buffer.concat([Buffer.from(`${num} 0 obj\n`), ...corpo, Buffer.from('\nendobj\n')]);
    posicoes[num] = tamanho;
    tamanho += b.length;
    pedacos.push(b);
  };
  por(1, Buffer.from('<</Type/Catalog/Pages 2 0 R>>'));
  por(2, Buffer.from(`<</Type/Pages/Count ${fotos.length}/Kids[${fotos.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`));
  fotos.forEach((foto, i) => {
    const m = medidas[i]!;
    const escala = 842 / Math.max(m.largura, m.altura);
    const l = (m.largura * escala).toFixed(2);
    const a = (m.altura * escala).toFixed(2);
    const n = 3 + i * 3;
    const desenho = Buffer.from(`q ${l} 0 0 ${a} 0 0 cm /F Do Q`);
    por(n, Buffer.from(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${l} ${a}]/Rotate ${m.giro}/Resources<</XObject<</F ${n + 2} 0 R>>>>/Contents ${n + 1} 0 R>>`));
    por(n + 1, Buffer.from(`<</Length ${desenho.length}>>\nstream\n`), desenho, Buffer.from('\nendstream'));
    const cor = m.cores === 1 ? 'DeviceGray' : m.cores === 3 ? 'DeviceRGB' : 'DeviceCMYK';
    por(
      n + 2,
      Buffer.from(
        `<</Type/XObject/Subtype/Image/Width ${m.largura}/Height ${m.altura}/ColorSpace/${cor}/BitsPerComponent 8/Filter/DCTDecode${m.invertido ? '/Decode[1 0 1 0 1 0 1 0]' : ''}/Length ${foto.length}>>\nstream\n`,
      ),
      foto,
      Buffer.from('\nendstream'),
    );
  });
  const linhas = posicoes.slice(1).map((p) => `${String(p).padStart(10, '0')} 00000 n \n`);
  pedacos.push(Buffer.from(`xref\n0 ${posicoes.length}\n0000000000 65535 f \n${linhas.join('')}trailer\n<</Size ${posicoes.length}/Root 1 0 R>>\nstartxref\n${tamanho}\n%%EOF\n`));
  return Buffer.concat(pedacos);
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
export function trechoNoTexto(trecho: string, texto: string): boolean {
  const alvo = soLetrasENumeros(texto);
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
