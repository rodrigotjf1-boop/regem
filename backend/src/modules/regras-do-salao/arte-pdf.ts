// pdfkit é CommonJS (`module.exports = PDFDocument`): sem esModuleInterop, `import PDFDocument from` compila e vira `undefined`
// em execução (ERR-1829).
import PDFDocument = require('pdfkit');
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';

// A ARTE DA PLACA: uma folha A4 em preto no branco, com o texto que a regra pede e nada mais que a norma no pé. A primeira linha é a que se lê de
// longe: ela cresce até encher a largura. Os números da loja (a lotação, o couvert, as horas) já chegam escritos.

export interface FolhaDaArte {
  nome: string;
  linhas: readonly string[];
  norma: string;
}

const MARGEM = 48;
const PE = 40;
const TINTA = '#000000';
/** Os tamanhos que se tentam, do maior para o menor: a folha inteira usa o primeiro que cabe. */
const TAMANHOS = [104, 96, 88, 80, 72, 64, 58, 52, 46, 42, 38, 34, 30, 26, 22, 19, 16];

export function pdfDaArte(f: FolhaDaArte): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 0, lang: 'pt-BR', displayTitle: true, info: { Title: paraAFonte(f.nome), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (p: Buffer) => pedacos.push(p));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  const largura = doc.page.width - 2 * MARGEM;
  const altura = doc.page.height - 2 * MARGEM - PE;
  const linhas = f.linhas.map(paraAFonte);

  // A primeira linha no tamanho cheio, as outras em 62%: a palavra mais comprida não pode partir, e tudo cabe na folha.
  const fonte = (i: number) => (i ? 'Helvetica' : 'Helvetica-Bold');
  const opcoes = { width: largura, align: 'center' as const };
  const medir = (t: string, i: number, tamanho: number) => {
    doc.font(fonte(i)).fontSize(tamanho);
    return { alto: doc.heightOfString(t, opcoes), cabe: t.split(/\s+/).every((p) => doc.widthOfString(p) <= largura) };
  };
  const tentar = (cheio: number) => {
    const tamanhos = linhas.map((_, i) => (i ? Math.max(12, Math.round(cheio * 0.62)) : cheio));
    const medidas = linhas.map((t, i) => medir(t, i, tamanhos[i]));
    const vao = cheio * 0.5;
    return { tamanhos, medidas, vao, total: medidas.reduce((s, m) => s + m.alto, 0) + vao * (linhas.length - 1), cabe: medidas.every((m) => m.cabe) };
  };
  const escolhida = TAMANHOS.map(tentar).find((t) => t.cabe && t.total <= altura) ?? tentar(TAMANHOS[TAMANHOS.length - 1]);

  let y = MARGEM + Math.max(0, (altura - escolhida.total) / 2);
  linhas.forEach((t, i) => {
    doc.font(fonte(i)).fontSize(escolhida.tamanhos[i]).fillColor(TINTA).text(t, MARGEM, y, opcoes);
    y += escolhida.medidas[i].alto + escolhida.vao;
  });
  doc.font('Helvetica').fontSize(8).text(paraAFonte(f.norma), MARGEM, doc.page.height - MARGEM - 20, { width: largura, align: 'center', height: 20, ellipsis: true });
  doc.end();
  return pronto;
}
