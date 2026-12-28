import { deflateSync } from 'node:zlib';
import { paginasDoPdf } from './abrir-pdf.teste-spec';

// O leitor de PDF das provas (ERR-2071). O último byte de uma página comprimida é um qualquer, e um em 256 é o "\r": tirado junto com o fim da linha, a página
// não abria e sumia do texto, e a prova que procurava uma frase nela reprovava de vez em quando.
describe('o texto das páginas de um PDF, nas provas', () => {
  // Uma letra a mais muda o último byte: em 256 textos passam todos.
  const escrita = (n: number): string => `pagina ${'x'.repeat(n)}`;
  const pagina = (n: number): Buffer => deflateSync(Buffer.from(`BT /F1 10 Tf [<${Buffer.from(escrita(n)).toString('hex')}> 0] TJ ET`, 'latin1'));
  const pdf = (paginas: Buffer[]): Buffer =>
    Buffer.concat(paginas.flatMap((p) => [Buffer.from('5 0 obj\nstream\n', 'latin1'), p, Buffer.from('\nendstream\nendobj\n', 'latin1')]));

  it('lê todas, com qualquer último byte', () => {
    const todas = Array.from({ length: 256 }, (_, n) => n);
    expect(new Set(todas.map((n) => pagina(n).at(-1))).size).toBe(256);
    expect(paginasDoPdf(pdf(todas.map(pagina)))).toEqual(todas.map(escrita));
  });
});
