import { promisify } from 'node:util';
import { deflate, deflateSync, inflateSync } from 'node:zlib';
import { BYTES_DA_FONTE, DADOS_DA_FONTE, INDICE_DA_FONTE } from './fonte-do-grafico';

// UMA TELA DE PIXELS E O PNG DELA (M3c parte 3): o gráfico do Mister vira imagem SEM biblioteca de imagem no backend —
// retângulos, linhas, as letras da Figtree (o atlas de `fonte-do-grafico.ts`) e o PNG montado aqui (o `zlib` do Node e
// o CRC do formato). Só desenha o que o código manda: nunca lê imagem de fora (nenhuma entrada de terceiro a decodificar).
// A mesma tela desenha o cardápio em imagem do WhatsApp (11/12/2026, `cardapio/cardapio-em-imagem/`), com o atlas dele
// (letras maiores): o atlas é um parâmetro, o do gráfico continua o padrão.

export type Tamanho = 'titulo' | 'texto' | 'pequeno';

/** Um atlas de letras gerado pelo navegador (`frontend/roteiros/fonte-do-*.mjs`): o índice, os bytes comprimidos e quantos são. */
export interface AtlasDeLetras {
  nome: string;
  indice: Record<string, { altura: number; base: number; glifos: Record<string, [number, number, number]> }>;
  dados: string;
  bytes: number;
}

/** O atlas do gráfico do Mister (o padrão da tela). */
export const ATLAS_DO_GRAFICO: AtlasDeLetras = { nome: 'gráfico', indice: INDICE_DA_FONTE, dados: DADOS_DA_FONTE, bytes: BYTES_DA_FONTE };

/** "#E2A340" → [226, 163, 64]. */
export function rgb(cor: string): [number, number, number] {
  const h = /^#?([0-9a-f]{6})$/i.exec(cor)?.[1] ?? '000000';
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const descomprimidos = new WeakMap<AtlasDeLetras, Buffer>();
/** A transparência de todas as letras do atlas, descomprimida uma vez (na primeira imagem). */
function bytesDoAtlas(atlas: AtlasDeLetras): Buffer {
  let b = descomprimidos.get(atlas);
  if (!b) {
    b = inflateSync(Buffer.from(atlas.dados, 'base64'));
    if (b.length !== atlas.bytes) throw new Error(`o atlas de letras do ${atlas.nome} está corrompido`);
    descomprimidos.set(atlas, b);
  }
  return b;
}

export class Tela<T extends string = Tamanho> {
  readonly px: Uint8Array;

  constructor(
    readonly largura: number,
    readonly altura: number,
    fundo = '#FFFFFF',
    private readonly atlas: AtlasDeLetras = ATLAS_DO_GRAFICO,
  ) {
    this.px = new Uint8Array(largura * altura * 3);
    const [r, g, b] = rgb(fundo);
    for (let i = 0; i < this.px.length; i += 3) {
      this.px[i] = r;
      this.px[i + 1] = g;
      this.px[i + 2] = b;
    }
  }

  /** Mistura a cor no pixel com a transparência `a` (0–255). Fora da tela, nada. */
  private ponto(x: number, y: number, c: [number, number, number], a = 255): void {
    if (x < 0 || y < 0 || x >= this.largura || y >= this.altura || a <= 0) return;
    const i = (y * this.largura + x) * 3;
    if (a >= 255) {
      this.px[i] = c[0];
      this.px[i + 1] = c[1];
      this.px[i + 2] = c[2];
      return;
    }
    const k = a / 255;
    this.px[i] = Math.round(this.px[i] * (1 - k) + c[0] * k);
    this.px[i + 1] = Math.round(this.px[i + 1] * (1 - k) + c[1] * k);
    this.px[i + 2] = Math.round(this.px[i + 2] * (1 - k) + c[2] * k);
  }

  retangulo(x: number, y: number, w: number, h: number, cor: string): void {
    const c = rgb(cor);
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.largura, Math.round(x + w));
    const y1 = Math.min(this.altura, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) this.ponto(xx, yy, c);
  }

  /** Uma linha na horizontal; `tracejado` = [traço, vão] em pixels. */
  linhaH(x0: number, x1: number, y: number, cor: string, espessura = 1, tracejado?: [number, number]): void {
    const c = rgb(cor);
    for (let x = Math.round(x0); x < Math.round(x1); x++) {
      if (tracejado && (x - Math.round(x0)) % (tracejado[0] + tracejado[1]) >= tracejado[0]) continue;
      for (let k = 0; k < espessura; k++) this.ponto(x, Math.round(y) + k, c);
    }
  }

  /** A largura do texto no tamanho (o avanço de cada letra; a que não existe no atlas conta como "?"). */
  medir(texto: string, tamanho: T): number {
    const f = this.atlas.indice[tamanho];
    let w = 0;
    for (const ch of texto) w += (f.glifos[ch] ?? f.glifos['?'])[0];
    return Math.ceil(w);
  }

  /** A altura de uma linha do tamanho. */
  alturaDaLinha(tamanho: T): number {
    return this.atlas.indice[tamanho].altura;
  }

  /** A distância do topo da linha à base das letras (para alinhar dois tamanhos pela base). */
  baseDaLinha(tamanho: T): number {
    return this.atlas.indice[tamanho].base;
  }

  /** O texto cortado com "…" para caber em `largura`. */
  caber(texto: string, tamanho: T, largura: number): string {
    if (this.medir(texto, tamanho) <= largura) return texto;
    let t = texto;
    while (t.length > 1 && this.medir(`${t}…`, tamanho) > largura) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }

  /**
   * Escreve o texto com o TOPO da linha em `y`. `alinhar` diz a que ponto `x` se refere (o começo, o meio ou o fim do
   * texto). Devolve a largura escrita.
   */
  texto(texto: string, x: number, y: number, o: { tamanho: T; cor: string; alinhar?: 'esq' | 'centro' | 'dir' }): number {
    const f = this.atlas.indice[o.tamanho];
    const bytes = bytesDoAtlas(this.atlas);
    const c = rgb(o.cor);
    const w = this.medir(texto, o.tamanho);
    let caneta = o.alinhar === 'centro' ? x - w / 2 : o.alinhar === 'dir' ? x - w : x;
    for (const ch of texto) {
      const [avanco, larg, pos] = f.glifos[ch] ?? f.glifos['?'];
      // O navegador desenhou cada letra 1 pixel à direita (a sobra da borda): volta 1 aqui.
      const x0 = Math.round(caneta) - 1;
      for (let yy = 0; yy < f.altura; yy++)
        for (let xx = 0; xx < larg; xx++) {
          const a = bytes[pos + yy * larg + xx];
          if (a) this.ponto(x0 + xx, Math.round(y) + yy, c, a);
        }
      caneta += avanco;
    }
    return w;
  }

  /**
   * O PNG da tela (cor RGB de 8 bits, sem transparência). `filtro: 'sub'` (a diferença com o pixel da esquerda) comprime
   * melhor a página de texto em fundo liso — o cardápio em imagem usa; o gráfico segue sem filtro.
   */
  png(o: { filtro?: 'nenhum' | 'sub' } = {}): Buffer {
    return this.montarPng(deflateSync(this.linhasDoPng(o.filtro), { level: 9 }));
  }

  /**
   * O MESMO PNG, com a compressão no pool de threads do Node (`zlib.deflate`): a folha inteira de texto leva centenas de ms
   * para comprimir, e quem desenha dentro da API (o cardápio em imagem) não pode parar as outras requisições enquanto isso.
   */
  async pngSemTravar(o: { filtro?: 'nenhum' | 'sub' } = {}): Promise<Buffer> {
    return this.montarPng(await deflateAsync(this.linhasDoPng(o.filtro), { level: 9 }));
  }

  /** As linhas do PNG, cada uma com o byte do filtro na frente. */
  private linhasDoPng(filtro?: 'nenhum' | 'sub'): Buffer {
    const o = { filtro };
    const linha = this.largura * 3;
    const cru = Buffer.alloc((linha + 1) * this.altura);
    for (let y = 0; y < this.altura; y++) {
      const ini = y * (linha + 1);
      if (o.filtro === 'sub') {
        cru[ini] = 1;
        const base = y * linha;
        for (let x = 0; x < linha; x++) cru[ini + 1 + x] = (this.px[base + x] - (x >= 3 ? this.px[base + x - 3] : 0)) & 0xff;
      } else {
        cru[ini] = 0; // filtro "nenhum"
        Buffer.from(this.px.buffer, this.px.byteOffset + y * linha, linha).copy(cru, ini + 1);
      }
    }
    return cru;
  }

  private montarPng(idat: Buffer): Buffer {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.largura, 0);
    ihdr.writeUInt32BE(this.altura, 4);
    ihdr[8] = 8; // bits por canal
    ihdr[9] = 2; // RGB
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    return Buffer.concat([ASSINATURA_PNG, pedaco('IHDR', ihdr), pedaco('IDAT', idat), pedaco('IEND', Buffer.alloc(0))]);
  }
}

const deflateAsync = promisify(deflate);

export const ASSINATURA_PNG =Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** O CRC-32 do PNG (o mesmo do zlib/gzip). */
export function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABELA_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pedaco(tipo: string, dados: Buffer): Buffer {
  const cab = Buffer.alloc(8);
  cab.writeUInt32BE(dados.length, 0);
  cab.write(tipo, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([cab.subarray(4), dados])), 0);
  return Buffer.concat([cab, dados, crc]);
}
