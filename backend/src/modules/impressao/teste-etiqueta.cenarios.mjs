// Cenário do spec `impressao-fila-r4.spec.ts` (IMP-R4-11): o que a impressora RECEBE para o texto do teste — pelo mesmo
// renderizador do servidor da loja e do agente (`edge/escpos.mjs`). Entrada: argv[2] = JSON { conteudo, linguagem, largura }.
// Saída: JSON { escposInit, zpl, epl, bytes }.
import { renderEscpos } from '../../../edge/escpos.mjs';

const { conteudo, linguagem, largura } = JSON.parse(process.argv[2]);
const buf = renderEscpos(conteudo, largura ?? 80, linguagem, null);
const texto = buf.toString('latin1');
process.stdout.write(
  JSON.stringify({
    // ESC @ (inicializar ESC/POS) e GS V (corte): o que a etiquetadora ZPL/EPL NÃO entende.
    escposInit: buf.includes(Buffer.from([0x1b, 0x40])),
    corteEscpos: buf.includes(Buffer.from([0x1d, 0x56])),
    zpl: texto.startsWith('^XA') && texto.includes('^XZ'),
    epl: /^\r?\nN\r?\n|^N\r?\n/.test(texto) && /\bP1\b/.test(texto),
    bytes: buf.length,
    inicio: texto.slice(0, 40),
  }),
);
