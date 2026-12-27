// pdfkit é CommonJS: o import por require (o mesmo do `contrato/pdf-do-envelope.ts`; sem esModuleInterop, o default vira undefined — ERR-1829).
import PDFDocument = require('pdfkit');
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';
import type { Bloco, Linha, Secao } from './copia-blocos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAPEL DA CÓPIA E DA PROVA (CD1): A4, a letra padrão do PDF, um assunto depois do outro. Só desenha o que recebeu pronto. Uma cópia com
// milhares de mensagens leva segundos: o desenho devolve a vez ao servidor a cada centena de linhas, para ninguém esperar por ela.

const OURO = '#E2A340';
const TINTA = '#0F2230';
const CINZA = '#5B6B78';
const FUNDO = '#EDF0F4';
const MARGEM = { top: 48, left: 48, right: 48, bottom: 60 };
const ROTULO = 150;
const FOTO = { largura: 156, altura: 128, vao: 15 };

export interface FolhaEmPdf {
  titulo: string;
  /** As linhas logo abaixo do título: a loja, o número do pedido e o dia. */
  sub: string[];
  /** De onde vieram os dados e para que servem. */
  abertura?: string;
  secoes: readonly Secao[];
  rodape: string;
}

export async function gerarFolha(f: FolhaEmPdf, imagens: ReadonlyMap<string, Buffer> = new Map()): Promise<Buffer> {
  const doc: any = new PDFDocument({ size: 'A4', margins: MARGEM, bufferPages: true, info: { Title: paraAFonte(f.titulo), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (x: Buffer) => pedacos.push(x));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });

  const L = MARGEM.left;
  const W = doc.page.width - MARGEM.left - MARGEM.right;
  const fim = doc.page.height - MARGEM.bottom;
  let feitas = 0;
  const respirar = async () => {
    if (++feitas % 100 === 0) await new Promise((r) => setImmediate(r));
  };
  /** Cabe a altura na página? Senão, a próxima: o título nunca fica sozinho no pé. */
  const garantir = (altura: number) => {
    if (doc.y + altura > fim) doc.addPage();
  };
  const escrever = (t: string, o: Record<string, unknown> = {}) => doc.text(paraAFonte(t), L, doc.y, { width: W, lineGap: 2, ...o });

  const campo = ([rotulo, valor]: [string, string]) => {
    const [r, v] = [paraAFonte(rotulo), paraAFonte(valor)];
    const largura = W - ROTULO - 10;
    const altura = Math.max(doc.font('Helvetica').fontSize(9.5).heightOfString(r, { width: ROTULO }), doc.font('Helvetica-Bold').fontSize(10).heightOfString(v, { width: largura, lineGap: 1 }));
    garantir(Math.min(altura, fim - MARGEM.top));
    const y = doc.y;
    doc.font('Helvetica').fontSize(9.5).fillColor(CINZA).text(r, L, y, { width: ROTULO });
    doc.font('Helvetica-Bold').fontSize(10).fillColor(TINTA).text(v, L + ROTULO + 10, y, { width: largura, lineGap: 1 });
    doc.x = L;
    doc.y = Math.max(doc.y, y + altura) + 4;
  };
  const linha = ({ forte, texto }: Linha) => {
    garantir(28);
    doc.fontSize(10).fillColor(TINTA);
    const [comeco, resto] = [paraAFonte(forte ?? ''), paraAFonte(texto)];
    if (comeco) {
      doc.font('Helvetica-Bold').text(/[.!?…:]$/.test(comeco) ? `${comeco} ` : `${comeco}. `, L, doc.y, { width: W, lineGap: 2, continued: resto !== '' });
      if (resto) doc.font('Helvetica').text(resto, { width: W, lineGap: 2 });
    } else doc.font('Helvetica').text(resto, L, doc.y, { width: W, lineGap: 2 });
    doc.moveDown(0.35);
  };
  const fotos = async (lista: NonNullable<Bloco['fotos']>) => {
    let coluna = 0;
    let y = 0;
    for (const x of lista) {
      const imagem = imagens.get(x.endereco);
      if (!imagem) continue;
      if (coluna === 0) {
        garantir(FOTO.altura + 24);
        y = doc.y;
      }
      const esquerda = L + coluna * (FOTO.largura + FOTO.vao);
      doc.rect(esquerda, y, FOTO.largura, FOTO.altura).fill(FUNDO);
      try {
        doc.image(imagem, esquerda + 2, y + 2, { fit: [FOTO.largura - 4, FOTO.altura - 4], align: 'center', valign: 'center' });
      } catch {
        doc.font('Helvetica').fontSize(9).fillColor(CINZA).text('Esta foto não abriu aqui.', esquerda + 8, y + 8, { width: FOTO.largura - 16 });
      }
      doc.font('Helvetica').fontSize(8.5).fillColor(CINZA).text(paraAFonte(x.quando), esquerda, y + FOTO.altura + 4, { width: FOTO.largura, lineBreak: false });
      coluna = (coluna + 1) % 3;
      doc.x = L;
      doc.y = y + FOTO.altura + 22;
      if (coluna) doc.y = y;
      await respirar();
    }
    if (coluna) doc.y = y + FOTO.altura + 22;
  };

  doc.fillColor(OURO).font('Helvetica-Bold').fontSize(9).text('REGEM', L, MARGEM.top, { characterSpacing: 2 });
  doc.moveDown(0.6);
  doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(17);
  escrever(f.titulo);
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(10.5).fillColor(CINZA);
  for (const s of f.sub) escrever(s);
  if (f.abertura) {
    doc.moveDown(0.6);
    doc.font('Helvetica').fontSize(10.5).fillColor(TINTA);
    escrever(f.abertura);
  }

  for (const s of f.secoes) {
    doc.moveDown(1);
    garantir(64);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(TINTA);
    escrever(s.titulo);
    doc.moveTo(L, doc.y + 1).lineTo(L + W, doc.y + 1).strokeColor(OURO).lineWidth(1).stroke();
    doc.y += 8;
    for (const [i, b] of s.blocos.entries()) {
      if (i) doc.moveDown(0.5);
      if (b.titulo) {
        garantir(44);
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(CINZA);
        escrever(b.titulo);
        doc.moveDown(0.25);
      }
      for (const c of b.campos ?? []) {
        campo(c);
        await respirar();
      }
      for (const x of b.linhas ?? []) {
        linha(x);
        await respirar();
      }
      if (b.fotos) await fotos(b.fotos);
      if (b.nota) {
        garantir(24);
        doc.font('Helvetica').fontSize(9).fillColor(CINZA);
        escrever(b.nota);
      }
    }
  }

  const paginas = doc.bufferedPageRange();
  for (let p = paginas.start; p < paginas.start + paginas.count; p++) {
    doc.switchToPage(p);
    doc.page.margins.bottom = 0; // escrever no pé sem abrir página nova
    doc.font('Helvetica').fontSize(8).fillColor(CINZA)
      .text(paraAFonte(`${f.rodape} Página ${p - paginas.start + 1} de ${paginas.count}.`), L, doc.page.height - MARGEM.bottom + 22, { width: W, align: 'center', lineBreak: false });
    doc.page.margins.bottom = MARGEM.bottom;
    await respirar();
  }
  doc.end();
  return pronto;
}
