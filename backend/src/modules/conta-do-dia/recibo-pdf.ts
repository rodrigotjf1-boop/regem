// pdfkit é CommonJS: o import por require (o mesmo do `contrato/pdf-do-envelope.ts`; sem esModuleInterop, o default vira undefined).
import PDFDocument = require('pdfkit');
import type { LinhasDoRecibo } from './linhas-do-recibo';

// O PDF DO RECIBO (frente 3 da contratação, fase 8): uma página A4 com as linhas de `linhasDoRecibo` e nada mais. Sai na
// transação do lançamento (sem rede) e fica guardado cifrado como saiu: o pdfkit grava a data de criação, então gerar de novo
// daria outros bytes — "Mandar de novo" e "Baixar" devolvem os guardados.

const OURO = '#E2A340';
const TINTA = '#0F2230';
const CINZA = '#5B6B78';
const FUNDO = '#EDF0F4';

/**
 * As fontes do próprio PDF (Helvetica) escrevem o alfabeto WinAnsi: o sinal de menos tipográfico e o "✓" não estão nele — viram o
 * traço e nada. O resto do português (os acentos, o "—", o "·", o "º", o "§", o "×") está.
 */
function paraOPdf(s: string): string {
  return s.replace(/\u2212/g, '-').replace(/\u2713\s*/g, '');
}

export function gerarReciboPdf(l: LinhasDoRecibo): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 48, left: 56, right: 56, bottom: 56 },
    info: { Title: paraOPdf(l.titulo), Author: 'Regem' },
  });
  const pedacos: Buffer[] = [];
  doc.on('data', (x) => pedacos.push(x as Buffer));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });

  const L = doc.page.margins.left;
  const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const t = (s: string, x = L, y?: number, o: PDFKit.Mixins.TextOptions = {}) => doc.text(paraOPdf(s), x, y, { width: W, ...o });

  doc.fillColor(OURO).font('Helvetica-Bold').fontSize(9);
  t('REGEM', L, doc.page.margins.top, { characterSpacing: 2 });
  doc.moveDown(0.6);
  doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(16);
  t(l.titulo);
  if (l.previa) {
    doc.moveDown(0.3);
    doc.fillColor(CINZA).font('Helvetica').fontSize(10);
    t(l.previa);
  }
  doc.moveDown(0.9);

  for (const c of l.campos) {
    doc.fillColor(CINZA).font('Helvetica').fontSize(9);
    t(c.rotulo);
    doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(11);
    t(c.valor);
    doc.moveDown(0.45);
  }
  doc.moveDown(0.4);

  // As parcelas: o rótulo à esquerda e o valor alinhado à direita; o bruto e o líquido com o fundo.
  for (const [rotulo, valor] of l.parcelas) {
    const total = rotulo === 'Bruto' || rotulo === 'Líquido, no Pix';
    const y = doc.y;
    if (total) doc.rect(L, y - 4, W, 21).fill(FUNDO);
    doc.fillColor(TINTA).font(total ? 'Helvetica-Bold' : 'Helvetica').fontSize(11);
    doc.text(paraOPdf(rotulo), L + 6, y, { width: W - 130, lineBreak: false });
    doc.text(paraOPdf(valor), L + W - 126, y, { width: 120, align: 'right', lineBreak: false });
    doc.x = L;
    doc.y = y + 21;
  }
  doc.moveDown(0.6);

  if (l.fgts) {
    doc.fillColor(CINZA).font('Helvetica').fontSize(9.5);
    t(l.fgts);
    doc.moveDown(0.6);
  }
  if (l.pago) {
    doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(11);
    t(l.pago);
    doc.moveDown(0.4);
  }
  if (l.confirmado) {
    doc.fillColor(TINTA).font('Helvetica').fontSize(10.5);
    t(l.confirmado);
    doc.moveDown(0.4);
  }
  doc.moveDown(0.4);
  doc.fillColor(CINZA).font('Helvetica').fontSize(9);
  t(l.rodape, L, undefined, { lineGap: 2 });

  doc.end();
  return pronto;
}
