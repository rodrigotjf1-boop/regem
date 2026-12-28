import PDFDocument = require('pdfkit');
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';
import { LADO_DA_PLACA_CM, TEXTO_DA_PLACA } from './cameras.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PLACA DAS CÂMERAS (CD-8), no tamanho de verdade: 30 por 30 centímetros, letra preta em fundo amarelo, como a cidade de São Paulo pede. É um
// arquivo só para todas as lojas, e o texto é o da lei, inteiro. A folha comum é menor: a loja leva o arquivo a uma gráfica.

const PONTOS_POR_CM = 72 / 2.54;
export const LADO_DA_PLACA = LADO_DA_PLACA_CM * PONTOS_POR_CM;
const AMARELO = '#FFD500';
const PRETO = '#000000';
const MARGEM = 2.2 * PONTOS_POR_CM;

/** Uma câmera de parede, em traço cheio: quem não lê também entende. */
function aCamera(doc: any, cx: number, topo: number): void {
  doc.save();
  doc.rect(cx - 122, topo, 22, 118).fill(PRETO);
  doc.rect(cx - 104, topo + 50, 34, 18).fill(PRETO);
  doc.translate(cx, topo + 58).rotate(12);
  doc.roundedRect(-76, -40, 168, 74, 10).fill(PRETO);
  doc.roundedRect(-84, -52, 196, 18, 6).fill(PRETO);
  doc.circle(56, -2, 24).fill(AMARELO);
  doc.circle(56, -2, 13).fill(PRETO);
  doc.restore();
}

export async function gerarPlaca(): Promise<Buffer> {
  const doc: any = new PDFDocument({ size: [LADO_DA_PLACA, LADO_DA_PLACA], margin: 0, info: { Title: 'Placa das câmeras', Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (x: Buffer) => pedacos.push(x));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  doc.rect(0, 0, LADO_DA_PLACA, LADO_DA_PLACA).fill(AMARELO);
  aCamera(doc, LADO_DA_PLACA / 2, 78);

  // A primeira frase é a que se lê de longe; o resto do texto da lei vem logo abaixo, menor.
  const corte = TEXTO_DA_PLACA.indexOf('.') + 1;
  const [longe, perto] = [paraAFonte(TEXTO_DA_PLACA.slice(0, corte)), paraAFonte(TEXTO_DA_PLACA.slice(corte).trim())];
  const largura = LADO_DA_PLACA - 2 * MARGEM;
  doc.fillColor(PRETO).font('Helvetica-Bold').fontSize(92).text(longe, MARGEM, 262, { width: largura, align: 'center', lineGap: -6 });
  doc.fontSize(48).text(perto, MARGEM, doc.y + 38, { width: largura, align: 'center', lineGap: 2 });
  doc.end();
  return pronto;
}
