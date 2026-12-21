// pdfkit é CommonJS: o import por require (o mesmo do `mister/documento-pdf.ts`; sem esModuleInterop, o default vira undefined).
import PDFDocument = require('pdfkit');
import type { ConteudoDoEnvelope } from './montar-envelope';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PDF DO ENVELOPE (frente 2 da contratação, mig 584): o que se imprime para assinar no papel e o que vai à ZapSign. Sai SÓ
// do conteúdo gravado no envelope (os documentos já montados), então imprimir de novo dá o mesmo texto. Cada documento numa
// página nova, com o aviso de aceite (a versão 2 dos textos) logo acima das linhas de assinatura das duas partes — o aviso, as
// assinaturas e a última cláusula ficam na mesma página; no papel, cada página tem o lugar das rubricas. O rodapé leva o número
// do envelope, as versões dos textos e o começo do resumo do conteúdo (sha256) — quem confere acha o envelope e vê que o texto
// é o guardado.

const OURO = '#E2A340';
const TINTA = '#0F2230';
const CINZA = '#5B6B78';

export interface DadosDoPdf {
  envelopeId: string;
  conteudo: ConteudoDoEnvelope;
  conteudoSha256: string;
  versaoTexto: string;
  /** papel: com as linhas de "Local e data"; eletrônico: a página de assinaturas vem do provedor. */
  modo: 'papel' | 'eletronico';
}

/** O nome do arquivo: "contrato-carla-souza.pdf" (sem acento nem espaço). */
export function nomeDoPdfDoEnvelope(tipo: string, nome: string): string {
  const base = String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return `${tipo === 'termo_imagem' ? 'termo-de-imagem' : 'contrato'}${base ? `-${base}` : ''}.pdf`;
}

export function gerarPdfDoEnvelope(d: DadosDoPdf): Promise<Buffer> {
  const c = d.conteudo;
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 48, left: 48, right: 48, bottom: 64 },
    bufferPages: true,
    info: { Title: c.tipo === 'termo_imagem' ? 'Termo de uso de imagem e voz' : 'Contrato e documentos', Author: 'Regem' },
  });
  const pedacos: Buffer[] = [];
  doc.on('data', (x) => pedacos.push(x as Buffer));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });

  const L = doc.page.margins.left;
  const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  c.documentos.forEach((x, i) => {
    if (i > 0) doc.addPage();
    doc.fillColor(OURO).font('Helvetica-Bold').fontSize(9).text('REGEM', L, doc.page.margins.top, { characterSpacing: 2 });
    doc.moveDown(0.6);
    doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(15).text(x.titulo, L, undefined, { width: W });
    doc.moveDown(0.6);
    if (x.abertura) {
      doc.font('Helvetica').fontSize(10.5).fillColor(TINTA).text(x.abertura, { width: W, align: 'justify', lineGap: 2 });
      doc.moveDown(0.6);
    }
    // O fecho: o aviso de aceite, o local e a data e as assinaturas. Ele nunca se parte, e nunca fica sozinho numa página: sem
    // lugar para os dois, a última cláusula vai junto com ele (assinatura em folha solta não diz o que foi assinado).
    const interno = W - 24;
    const alturaDoAceite = x.aceite
      ? 34 + doc.font('Helvetica').fontSize(10.5).heightOfString(x.aceite, { width: interno, lineGap: 2 })
      : 0;
    const fimDaPagina = doc.page.height - doc.page.margins.bottom;
    // A linha do responsável legal (quem tem menos de 18 anos, versão 3): mais uma, embaixo da da pessoa.
    const responsavel = typeof c.assinaturas.responsavel === 'string' && c.assinaturas.responsavel.trim() ? c.assinaturas.responsavel.trim() : null;
    const fecho = 130 + alturaDoAceite + (responsavel ? 46 : 0);
    for (const [n, cl] of x.clausulas.entries()) {
      if (n > 0 && n === x.clausulas.length - 1) {
        const inteira = cl.titulo ? `${cl.titulo}. ${cl.texto}` : cl.texto;
        const altura = doc.font('Helvetica-Bold').fontSize(10.5).heightOfString(inteira, { width: W, lineGap: 2 }) + 8;
        if (doc.y + altura > fimDaPagina - fecho && doc.page.margins.top + altura <= fimDaPagina - fecho) doc.addPage();
      }
      if (cl.titulo) {
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(TINTA).text(`${cl.titulo}. `, { continued: true, width: W, lineGap: 2 });
        doc.font('Helvetica').text(cl.texto, { width: W, align: 'justify', lineGap: 2 });
      } else {
        doc.font('Helvetica').fontSize(10.5).fillColor(TINTA).text(cl.texto, { width: W, align: 'justify', lineGap: 2 });
      }
      doc.moveDown(0.45);
    }
    // O aviso de aceite e as assinaturas: a pessoa e quem assina pela loja (no termo também — o protótipo traz as duas).
    if (doc.y > fimDaPagina - fecho) doc.addPage();
    if (x.aceite) {
      doc.moveDown(0.4);
      const topo = doc.y;
      doc.rect(L, topo, W, alturaDoAceite).fillAndStroke('#FBF4E7', OURO);
      doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(10.5).text('Declaração de leitura e aceite', L + 12, topo + 9, { width: interno });
      doc.font('Helvetica').fontSize(10.5).fillColor(TINTA).text(x.aceite, L + 12, topo + 24, { width: interno, lineGap: 2 });
      doc.x = L;
      doc.y = topo + alturaDoAceite;
    }
    doc.moveDown(1.2);
    if (d.modo === 'papel') {
      doc.font('Helvetica').fontSize(10).fillColor(TINTA).text('Local e data: ______________________________, ____/____/________', { width: W });
      doc.moveDown(2.2);
    } else {
      doc.font('Helvetica').fontSize(9).fillColor(CINZA).text('Assinado pela internet: as assinaturas e as provas estão na página do provedor, ao fim deste arquivo.', { width: W });
      doc.moveDown(1.6);
    }
    const y = doc.y;
    const meia = (W - 24) / 2;
    doc.moveTo(L, y).lineTo(L + meia, y).strokeColor(CINZA).lineWidth(0.6).stroke();
    doc.moveTo(L + meia + 24, y).lineTo(L + W, y).stroke();
    doc.font('Helvetica').fontSize(9.5).fillColor(TINTA).text(c.assinaturas.pessoa, L, y + 4, { width: meia });
    doc.text(c.assinaturas.loja, L + meia + 24, y + 4, { width: meia });
    if (responsavel) {
      const y2 = y + 46;
      doc.moveTo(L, y2).lineTo(L + meia, y2).strokeColor(CINZA).lineWidth(0.6).stroke();
      doc.font('Helvetica').fontSize(9.5).fillColor(TINTA).text(responsavel, L, y2 + 4, { width: meia });
      doc.x = L;
    }
  });

  // O rodapé de cada página: o envelope, as versões e o começo do resumo do conteúdo.
  const paginas = doc.bufferedPageRange();
  for (let p = paginas.start; p < paginas.start + paginas.count; p++) {
    doc.switchToPage(p);
    const yRodape = doc.page.height - doc.page.margins.bottom + 22;
    const antes = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // escrever no rodapé sem abrir página nova
    if (d.modo === 'papel') {
      doc.font('Helvetica').fontSize(8).fillColor(CINZA).text('Rubricas: ______________   ______________', L, yRodape - 14, { width: W, align: 'right', lineBreak: false });
    }
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(CINZA)
      .text(
        `Envelope ${d.envelopeId.slice(0, 8)} · ${d.versaoTexto} · resumo do conteúdo ${d.conteudoSha256.slice(0, 16)} · página ${p - paginas.start + 1} de ${paginas.count}`,
        L,
        yRodape,
        { width: W, align: 'center', lineBreak: false },
      );
    doc.page.margins.bottom = antes;
  }
  doc.end();
  return pronto;
}
