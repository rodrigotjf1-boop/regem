// pdfkit é CommonJS: o import por require (o mesmo do `mister/documento-pdf.ts`; sem esModuleInterop, o default vira undefined).
import PDFDocument = require('pdfkit');
import type { ConteudoDoEnvelope } from './montar-envelope';
import type { DocumentoMontado } from './textos/comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PDF DO ENVELOPE (frente 2 da contratação, mig 584): o que se imprime para assinar no papel e o que vai à ZapSign. Sai SÓ
// do conteúdo gravado no envelope (os documentos já montados), então imprimir de novo dá o mesmo texto. Cada documento numa
// página nova, com o aviso de aceite (a versão 2 dos textos) logo acima das linhas de assinatura das duas partes — o aviso, as
// assinaturas e a última cláusula ficam na mesma página; no papel, cada página tem o lugar das rubricas. O rodapé leva o número
// do envelope, as versões dos textos e o começo do resumo do conteúdo (sha256) — quem confere acha o envelope e vê que o texto
// é o guardado.
//
// A FICHA DO UNIFORME (mig 607): a tabela das entregas, trocas e devoluções, que a pessoa assina linha por linha. No papel, sai na
// página seguinte às assinaturas do termo do uniforme; sozinha (`gerarPdfDaFicha`), para quem assinou pela internet e para quando
// a primeira encher. Não leva o CPF: fica na loja, à mão de quem entrega.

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
  const comeco = tipo === 'termo_imagem' ? 'termo-de-imagem' : tipo === 'ficha_uniforme' ? 'ficha-do-uniforme' : 'contrato';
  return `${comeco}${base ? `-${base}` : ''}.pdf`;
}

function novoDocumento(titulo: string): { doc: any; pronto: Promise<Buffer> } {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 48, left: 48, right: 48, bottom: 64 },
    bufferPages: true,
    info: { Title: titulo, Author: 'Regem' },
  });
  const pedacos: Buffer[] = [];
  doc.on('data', (x) => pedacos.push(x as Buffer));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  return { doc, pronto };
}

function cabecalho(doc: any, titulo: string) {
  const L = doc.page.margins.left;
  doc.fillColor(OURO).font('Helvetica-Bold').fontSize(9).text('REGEM', L, doc.page.margins.top, { characterSpacing: 2 });
  doc.moveDown(0.6);
  doc
    .fillColor(TINTA)
    .font('Helvetica-Bold')
    .fontSize(15)
    .text(titulo, L, undefined, { width: doc.page.width - L - doc.page.margins.right });
  doc.moveDown(0.6);
}

/** As colunas da ficha, que somam a largura da página (499 pontos). */
const COLUNAS: [string, number][] = [
  ['Data', 62],
  ['Entrega, troca ou devolução', 92],
  ['Peça', 128],
  ['Tamanho', 50],
  ['Quantidade', 57],
  ['Assinatura de quem recebeu ou devolveu', 110],
];
const ALTURA_DA_LINHA = 26;

/** A ficha inteira numa página: as peças da lista nas primeiras linhas (falta a data, o tamanho e a assinatura) e o resto em branco. */
function desenharFicha(doc: any, c: ConteudoDoEnvelope, ficha: NonNullable<DocumentoMontado['ficha']>) {
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  cabecalho(doc, 'Ficha do uniforme');
  doc
    .font('Helvetica')
    .fontSize(10.5)
    .fillColor(TINTA)
    .text(`${c.pessoa.nome}, loja ${c.empregadora.loja}. Assine uma linha para cada peça entregue, trocada ou devolvida, no dia.`, { width: W, lineGap: 2 });
  doc.moveDown(0.7);
  const fim = doc.page.height - doc.page.margins.bottom;
  // O lugar das anotações de dano ou perda, no pé da página.
  const ANOTACOES = 128;
  const linha = (celulas: string[], cabeca: boolean) => {
    const y = doc.y;
    let x = L;
    if (cabeca) doc.rect(L, y, W, ALTURA_DA_LINHA).fill('#FBF4E7');
    COLUNAS.forEach(([, largura], i) => {
      doc.rect(x, y, largura, ALTURA_DA_LINHA).strokeColor(CINZA).lineWidth(0.5).stroke();
      if (celulas[i]) {
        doc
          .font(cabeca ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(cabeca ? 8 : 9)
          .fillColor(TINTA)
          .text(celulas[i], x + 4, y + 4, { width: largura - 8, height: ALTURA_DA_LINHA - 5, ellipsis: true });
      }
      x += largura;
    });
    doc.x = L;
    doc.y = y + ALTURA_DA_LINHA;
  };
  linha(COLUNAS.map(([titulo]) => titulo), true);
  for (const p of ficha.pecas) linha(['', 'Entrega', p.nome, '', String(p.quantidade), ''], false);
  while (doc.y + ALTURA_DA_LINHA <= fim - ANOTACOES) linha([], false);
  doc.moveDown(0.8);
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor(TINTA)
    .text('Dano ou perda: ', L, doc.y, { continued: true, width: W })
    .font('Helvetica')
    .text('a data, a peça, o que houve, a explicação de quem usava, o valor do desconto (se houver) e a assinatura dos dois.', { width: W });
  for (let i = 1; i <= 4; i++) {
    const y = doc.y + 20 * i;
    if (y > fim) break;
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor(CINZA).lineWidth(0.5).stroke();
  }
}

/** O rodapé de cada página: o envelope, as versões e o começo do resumo do conteúdo. */
function rodape(doc: any, d: Omit<DadosDoPdf, 'conteudo' | 'modo'>, rubricas: boolean) {
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const paginas = doc.bufferedPageRange();
  for (let p = paginas.start; p < paginas.start + paginas.count; p++) {
    doc.switchToPage(p);
    const yRodape = doc.page.height - doc.page.margins.bottom + 22;
    const antes = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // escrever no rodapé sem abrir página nova
    if (rubricas) {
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
}

/** Só a ficha do uniforme, do conteúdo gravado; nulo quando o envelope não tem o termo do uniforme. */
export async function gerarPdfDaFicha(d: Omit<DadosDoPdf, 'modo'>): Promise<Buffer | null> {
  const ficha = (Array.isArray(d.conteudo?.documentos) ? d.conteudo.documentos : []).find((x) => x.ficha)?.ficha;
  if (!ficha) return null;
  const { doc, pronto } = novoDocumento('Ficha do uniforme');
  desenharFicha(doc, d.conteudo, ficha);
  rodape(doc, d, false);
  doc.end();
  return pronto;
}

export function gerarPdfDoEnvelope(d: DadosDoPdf): Promise<Buffer> {
  const c = d.conteudo;
  const { doc, pronto } = novoDocumento(c.tipo === 'termo_imagem' ? 'Termo de uso de imagem e voz' : 'Contrato e documentos');

  const L = doc.page.margins.left;
  const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  c.documentos.forEach((x, i) => {
    if (i > 0) doc.addPage();
    cabecalho(doc, x.titulo);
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
    // A ficha do uniforme só no papel: pela internet, ela se imprime sozinha na gaveta (assinar a tabela em branco não prova nada).
    if (x.ficha && d.modo === 'papel') {
      doc.addPage();
      desenharFicha(doc, c, x.ficha);
    }
  });

  rodape(doc, d, d.modo === 'papel');
  doc.end();
  return pronto;
}
