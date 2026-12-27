import { inflateSync } from 'node:zlib';

// SÓ PARA AS SPECS: o que está escrito num PDF do `copia-pdf.ts`. A letra padrão grava cada linha em pedaços, com o espaço de vez em quando fora
// deles; por isso o texto sai sem espaço nenhum, e quem procura tira os espaços do que procura.

export const semEspacos = (t: string): string => t.replace(/\s+/g, '');

const abre = (pedaco: string): string => {
  try {
    return inflateSync(Buffer.from(pedaco, 'latin1')).toString('latin1');
  } catch {
    return ''; // a imagem não é texto
  }
};

export function textoDoPdf(pdf: Buffer): string {
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('não é um PDF');
  // Só o "\n" que o gerador escreve: um "\r" antes dele é o último byte da página comprimida, e sem ele a página inteira some.
  const paginas = [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => abre(m[1]));
  return semEspacos(paginas.flatMap((p) => [...p.matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1'))).join(''));
}
