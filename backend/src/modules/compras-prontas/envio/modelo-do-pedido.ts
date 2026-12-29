// pdfkit é CommonJS: o import por require (o mesmo do `conta-do-dia/recibo-pdf.ts`; sem esModuleInterop, o default vira undefined).
import PDFDocument = require('pdfkit');

// O PEDIDO PELO WHATSAPP OFICIAL. Fora das 24 horas depois da última mensagem do fornecedor, a Meta só aceita modelo aprovado, e a variável de
// um modelo não aceita quebra de linha: o texto inteiro vai num PDF, no cabeçalho de um modelo de utilidade. Um modelo só serve ao pedido e à
// cotação. Quem o manda para a Meta aprovar é o presidente, em Configurações › Compras.

export const MODELO_DO_PEDIDO = 'pedido_de_compra';
export const CORPO_DO_MODELO = 'Olá, {{1}}. Aqui é {{2}}. Segue {{3}}, no documento acima. Pode responder por aqui?';
/** O que a Meta lê ao analisar: um exemplo inventado de cada variável, e o PDF de exemplo ao lado. */
export const EXEMPLO_DO_MODELO: readonly string[] = ['Caio', 'Burger da Praça, loja Centro', 'o pedido de compra nº 4'];
export const PDF_DE_EXEMPLO = '/modelos/pedido-de-compra-exemplo.pdf';

/** A cobrança tem modelo próprio: o do pedido diz "segue o pedido", e quem recebe um acerto precisa saber do que se trata. */
export const MODELO_DA_COBRANCA = 'acerto_de_entrega';
export const CORPO_DO_MODELO_DA_COBRANCA =
  'Olá, {{1}}. Aqui é {{2}}. Conferimos a sua entrega, e falta acertar uma diferença. O detalhe está no documento acima, no {{3}}. Pode responder por aqui?';

export type QualModelo = 'pedido' | 'cobranca';
export const MODELOS: Readonly<Record<QualModelo, { nome: string; corpo: string; exemplo: readonly string[]; pdf: string }>> = {
  pedido: { nome: MODELO_DO_PEDIDO, corpo: CORPO_DO_MODELO, exemplo: EXEMPLO_DO_MODELO, pdf: PDF_DE_EXEMPLO },
  cobranca: {
    nome: MODELO_DA_COBRANCA, corpo: CORPO_DO_MODELO_DA_COBRANCA, exemplo: ['Rosa', 'Burger da Praça, loja Centro', 'acerto da entrega nº 3'],
    pdf: '/modelos/acerto-de-entrega-exemplo.pdf',
  },
};
export const modeloDaMensagem = (qual: QualModelo): string => MODELOS[qual].nome;
/** O modelo com o exemplo no lugar das variáveis: é assim que o presidente o lê antes de mandar para a Meta. */
export const corpoDeExemplo = (qual: QualModelo = 'pedido'): string => MODELOS[qual].exemplo.reduce((t, v, i) => t.replace(`{{${i + 1}}}`, v), MODELOS[qual].corpo);
/** O mesmo texto de `textoDoPedido`, com um pedido inventado: é o conteúdo do PDF de exemplo em `frontend/public`. */
export const MENSAGEM_DE_EXEMPLO = {
  assunto: 'Pedido de compra nº 4: Burger da Praça, loja Centro',
  texto: [
    'Pedido de compra nº 4: Burger da Praça, loja Centro',
    'Fornecedor: Boa Mesa Distribuidora (a/c Caio)',
    'Entrega: quarta, 13/01, às 09:00',
    '',
    '• Refrigerante em lata: 25 fardos de 12 latas',
    '• Muçarela em peça: 8 peças de 4 kg',
    '',
    'Pode confirmar por aqui?',
  ].join('\n'),
};

/** O mesmo de `textoDaCobranca`, com uma entrega inventada. */
export const COBRANCA_DE_EXEMPLO = {
  assunto: 'Diferença na entrega: Burger da Praça, loja Centro',
  texto: [
    'Olá, Rosa. Aqui é Burger da Praça, loja Centro.',
    'Na entrega de 11/01/2027, a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8.',
    'Pode dar o crédito de R$ 96,00?',
  ].join('\n'),
};

/** A variável do modelo: uma linha só, sem espaço repetido (a Meta recusa). */
export const variavel = (t: string): string => t.replace(/\s+/g, ' ').trim().slice(0, 200) || '-';

const OURO = '#E2A340';
const TINTA = '#0F2230';
const CINZA = '#5B6B78';
/** As fontes do próprio PDF escrevem o alfabeto WinAnsi: o emoji que a pessoa pôs no texto sairia como lixo, e por isso não vai. */
const paraOPdf = (s: string): string => s.replace(/\u2212/g, '-').replace(/[^\n\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/g, '');

/** O PDF da mensagem: o título, o texto como a pessoa o deixou e as fotos da conferência (só JPG e PNG: é o que o PDF aceita). */
export function pdfDaMensagem(m: { assunto: string; texto: string }, fotos: readonly { titulo: string; conteudo: Buffer }[] = []): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 48, left: 56, right: 56, bottom: 56 }, info: { Title: paraOPdf(m.assunto), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (x) => pedacos.push(x as Buffer));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.fillColor(OURO).font('Helvetica-Bold').fontSize(9).text('REGEM', { characterSpacing: 2, width });
  doc.moveDown(0.6).fillColor(TINTA).fontSize(16).text(paraOPdf(m.assunto), { width });
  doc.moveDown(0.8).font('Helvetica').fontSize(12);
  // O pedido começa pelo título, que já está escrito em cima.
  const [primeira, ...resto] = m.texto.split(/\r?\n/);
  for (const linha of primeira.trim() === m.assunto.trim() ? resto : [primeira, ...resto]) {
    const l = paraOPdf(linha).trim();
    if (l) doc.text(l, { width, lineGap: 3 });
    else doc.moveDown(0.6);
  }
  const ALTURA_DA_FOTO = 300;
  for (const f of fotos) {
    if (doc.y + ALTURA_DA_FOTO + 40 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    else doc.moveDown(1);
    doc.fillColor(CINZA).fontSize(10).text(paraOPdf(`A foto da conferência: ${f.titulo}`), doc.page.margins.left, doc.y, { width });
    const y = doc.y + 6;
    doc.image(f.conteudo, doc.page.margins.left, y, { fit: [width, ALTURA_DA_FOTO] });
    doc.y = y + ALTURA_DA_FOTO;
  }
  doc.moveDown(1.2).fillColor(CINZA).fontSize(9).text('Enviado pelo Regem, o sistema da loja.', doc.page.margins.left, doc.y, { width });
  doc.end();
  return pronto;
}
