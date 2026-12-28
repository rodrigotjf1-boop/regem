// SÓ PARA SPECS — o que está escrito em cada página de um PDF do pdfkit, na ordem. O nome do arquivo (`.teste-spec.ts`) fica fora do
// build e não roda sozinho.
import { inflateSync } from 'node:zlib';

/** O texto de cada página (a letra padrão sai em hexadecimal, num trecho comprimido por página). */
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
