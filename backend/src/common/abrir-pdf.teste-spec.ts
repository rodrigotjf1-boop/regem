import { inflateSync } from 'node:zlib';

// APOIO DE TESTE: o texto de cada página de um PDF do pdfkit, na ordem. A letra padrão sai em hexadecimal, num trecho comprimido por página; a
// foto e a letra embutida são outros trechos, e ficam de fora.
export function paginasDoPdf(pdf: Buffer): string[] {
  // Só o "\n" que o pdfkit escreve antes de "endstream": um "\r" ali é o último byte da página (ERR-2071).
  return [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)]
    .map((m) => {
      try {
        return inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      } catch {
        return '';
      }
    })
    .filter((s) => /<[0-9a-f]+>/.test(s) && / Tf/.test(s))
    .map((s) =>
      [...s.matchAll(/\[([^\]]*)\] TJ/g)].map((t) => [...t[1].matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')).join('')).join('\n'),
    );
}

/** Quantas fotos o PDF leva. */
export const fotosDoPdf = (pdf: Buffer): number => pdf.toString('latin1').match(/\/Subtype \/Image/g)?.length ?? 0;

/** O começo de um JPEG de verdade, que é o que o pdfkit lê: o tamanho e as cores. O resto entra no PDF como veio. */
export function jpegDe(largura: number, altura: number): Buffer {
  const b = Buffer.from(['ffd8', 'ffc0', '0011', '08', '0000', '0000', '03', '012200', '021101', '031101', 'ffd9'].join(''), 'hex');
  b.writeUInt16BE(altura, 7);
  b.writeUInt16BE(largura, 9);
  return b;
}
