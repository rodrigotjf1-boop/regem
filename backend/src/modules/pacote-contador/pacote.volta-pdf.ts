// A FOTO QUE O ESCRITÓRIO MANDA VIRA PDF antes de ser guardada: o que fica no pacote é de um tipo só. A JPG entra como veio (`fotosEmPdf`, do leitor de documentos); a PNG
// se escreve aqui. O arquivo é de fora: o tamanho desenhado e o que a compressão abre têm teto, conferido antes (V127).
import { promisify } from 'node:util';
import { deflate, inflate } from 'node:zlib';
import { fotosEmPdf, PdfNovo } from '../vencimentos/leitor/pdf-minimo';

const [abrir, fechar] = [promisify(inflate), promisify(deflate)] as unknown as [(b: Buffer, o: { maxOutputLength: number }) => Promise<Buffer>, (b: Buffer) => Promise<Buffer>];

/** A foto de um celular bom. */
const PONTOS_NO_MAXIMO = 50_000_000;
/** A PNG com transparência se refaz ponto a ponto: a captura de uma tela grande tem menos que isto. */
const PONTOS_COM_TRANSPARENCIA = 16_000_000;
const SEM_COMPOR = { 0: { cores: 1, espaco: '/DeviceGray' }, 2: { cores: 3, espaco: '/DeviceRGB' }, 3: { cores: 1, espaco: '' } } as Record<number, { cores: number; espaco: string } | undefined>;

export async function fotoEmPdf(foto: Buffer, mime: 'image/jpeg' | 'image/png'): Promise<Buffer | null> {
  try {
    return mime === 'image/jpeg' ? fotosEmPdf([foto]) : await pngEmPdf(foto);
  } catch {
    return null; // estragada, ou feita para não caber
  }
}

type Png = { largura: number; altura: number; bits: number; cor: number; paleta: Buffer | null; dados: Buffer };

function lerPng(b: Buffer): Png | null {
  let p = 8;
  let png: Omit<Png, 'dados'> | null = null;
  const dados: Buffer[] = [];
  while (p + 12 <= b.length) {
    const tam = b.readUInt32BE(p);
    const tipo = b.toString('latin1', p + 4, p + 8);
    const corpo = b.subarray(p + 8, p + 8 + tam);
    if (corpo.length < tam) return null;
    if (tipo === 'IHDR') {
      // Entrelaçada, a ordem dos pontos é outra: nenhum banco e nenhum escritório manda assim.
      if (tam < 13 || corpo[10] !== 0 || corpo[11] !== 0 || corpo[12] !== 0) return null;
      png = { largura: corpo.readUInt32BE(0), altura: corpo.readUInt32BE(4), bits: corpo[8], cor: corpo[9], paleta: null };
    } else if (tipo === 'PLTE' && png) png.paleta = corpo;
    else if (tipo === 'IDAT') dados.push(corpo);
    else if (tipo === 'IEND') break;
    p += 12 + tam;
  }
  if (!png || !dados.length || !png.largura || !png.altura || png.largura * png.altura > PONTOS_NO_MAXIMO) return null;
  return { ...png, dados: Buffer.concat(dados) };
}

async function pngEmPdf(foto: Buffer): Promise<Buffer | null> {
  const png = lerPng(foto);
  if (!png) return null;
  const { largura, altura, bits, cor, paleta } = png;
  const direta = SEM_COMPOR[cor];
  if (direta) {
    // Sem transparência, os dados entram como vieram: o PDF conhece os mesmos filtros de linha.
    if (![1, 2, 4, 8].includes(bits) || (cor === 2 && bits !== 8) || (cor === 3 && !paleta?.length)) return null;
    const espaco = cor === 3 ? `[/Indexed /DeviceRGB ${paleta!.length / 3 - 1} <${paleta!.toString('hex')}>]` : direta.espaco;
    return montar(largura, altura, bits, espaco, png.dados, `/DecodeParms<</Predictor 15/Colors ${direta.cores}/BitsPerComponent ${bits}/Columns ${largura}>>`);
  }
  if ((cor !== 4 && cor !== 6) || bits !== 8 || largura * altura > PONTOS_COM_TRANSPARENCIA) return null;
  const canais = cor === 6 ? 4 : 2;
  const cru = await abrir(png.dados, { maxOutputLength: (largura * canais + 1) * altura });
  const pontos = sobreOBranco(cru, largura, altura, canais);
  return pontos && montar(largura, altura, 8, cor === 6 ? '/DeviceRGB' : '/DeviceGray', await fechar(pontos), '');
}

/** Desfaz o filtro de cada linha e pinta o fundo de branco. Nulo: os dados não têm o tamanho que a foto diz. */
function sobreOBranco(cru: Buffer, largura: number, altura: number, canais: number): Buffer | null {
  const passo = largura * canais;
  if (cru.length !== (passo + 1) * altura) return null;
  const cores = canais - 1;
  const saida = Buffer.allocUnsafe(largura * altura * cores);
  let acima: Buffer = Buffer.alloc(passo);
  let s = 0;
  for (let y = 0; y < altura; y++) {
    const de = y * (passo + 1);
    const filtro = cru[de];
    const linha = cru.subarray(de + 1, de + 1 + passo);
    if (filtro > 4) return null;
    for (let i = 0; filtro && i < passo; i++) {
      const a = i >= canais ? linha[i - canais] : 0;
      const b = acima[i];
      const c = i >= canais ? acima[i - canais] : 0;
      linha[i] += filtro === 1 ? a : filtro === 2 ? b : filtro === 3 ? (a + b) >> 1 : paeth(a, b, c);
    }
    for (let x = 0; x < passo; x += canais) {
      const alfa = linha[x + cores];
      for (let k = 0; k < cores; k++) saida[s++] = alfa === 255 ? linha[x + k] : Math.round((linha[x + k] * alfa + 255 * (255 - alfa)) / 255);
    }
    acima = linha;
  }
  return saida;
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function montar(largura: number, altura: number, bits: number, espaco: string, dados: Buffer, mais: string): Buffer {
  const escala = 842 / Math.max(largura, altura);
  const [l, a] = [(largura * escala).toFixed(2), (altura * escala).toFixed(2)];
  const desenho = `q ${l} 0 0 ${a} 0 0 cm /F Do Q`;
  const novo = new PdfNovo('1.4');
  novo.por(1, '<</Type/Catalog/Pages 2 0 R>>');
  novo.por(2, '<</Type/Pages/Count 1/Kids[3 0 R]>>');
  novo.por(3, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${l} ${a}]/Resources<</XObject<</F 5 0 R>>>>/Contents 4 0 R>>`);
  novo.por(4, `<</Length ${desenho.length}>>\nstream\n${desenho}\nendstream`);
  novo.por(5, `<</Type/XObject/Subtype/Image/Width ${largura}/Height ${altura}/ColorSpace ${espaco}/BitsPerComponent ${bits}/Filter/FlateDecode${mais}/Length ${dados.length}>>\nstream\n`, dados, '\nendstream');
  return novo.fechar();
}
