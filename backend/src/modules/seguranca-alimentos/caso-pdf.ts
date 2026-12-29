import type { CasoNoPapel } from './caso-tela';
import { emFolhas, folhaCorrida, TEXTO } from './pasta-pdf';

// "BAIXAR TUDO", no caso do cliente que passou mal: A4, preto no branco. O que o Regem não sabe sai escrito como não sabido, como na tela.

export function pdfDoCaso(c: CasoNoPapel): Promise<Buffer> {
  return emFolhas(c.titulo, `${c.loja}. ${c.titulo}`, (doc) => {
    const f = folhaCorrida(doc);
    f.escrever(c.loja, 11, { forte: true });
    f.escrever(c.titulo, 18, { forte: true, depois: 4 });
    f.escrever(c.baixado, 9, { cor: TEXTO, depois: 4 });
    f.escrever(c.aviso, 9, { cor: TEXTO, depois: 14 });
    for (const s of c.secoes) {
      f.caber(60);
      f.escrever(s.titulo, 12.5, { forte: true, depois: 6 });
      for (const l of s.linhas) {
        f.caber(34);
        f.risco();
        f.escrever(l.nome, 10, { forte: true, depois: 2 });
        for (const t of l.textos) f.escrever(t, 10, { recuo: 8, depois: 2 });
        if (l.nota) f.escrever(l.nota, 9, { cor: TEXTO, recuo: 8, depois: 2 });
        f.pular(4);
      }
      if (!s.linhas.length) f.escrever(s.nada, 10);
      f.pular(12);
    }
  });
}
