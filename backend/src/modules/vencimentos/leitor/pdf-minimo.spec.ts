import { deflateSync } from 'node:zlib';
import PDFDocument = require('pdfkit');
import { AUTO, jpegDeTeste, pdfDeTeste } from './papeis.teste-spec';
import { PdfIlegivel, PdfMinimo, fotosEmPdf, medidasDoJpeg, soLetrasENumeros, trechoNoTexto } from './pdf-minimo';

// O PDF sem IA: contar as páginas, ler o texto de cada uma e separar páginas. O que ele não entende tem de dizer que não
// entende (null), nunca dar por conferido.

const motivo = (b: Buffer): string => {
  try {
    PdfMinimo.abrir(b);
  } catch (e) {
    if (e instanceof PdfIlegivel) return e.motivo;
    throw e;
  }
  return 'abriu';
};

describe('PdfMinimo — páginas e texto', () => {
  const DEFESA = 'Defesa no prazo de 15 (quinze) dias, contados da ciência.';
  it.each([
    ['às claras', { comprimir: false }],
    ['comprimido', {}],
    ['com os objetos juntos num fluxo', { pacote: true }],
    ['com a fonte de dois bytes e a tabela de letras', { tabela: true }],
    ['com tudo isso junto', { pacote: true, tabela: true }],
  ])('conta as páginas e lê o texto com acento: %s', (_, o) => {
    const pdf = PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, o));
    expect(pdf.paginas).toBe(2);
    expect(trechoNoTexto(DEFESA, pdf.textoDaPagina(2)!)).toBe(true);
    expect(trechoNoTexto(DEFESA, pdf.textoDaPagina(1)!)).toBe(false);
    expect(pdf.textoDaPagina(3)).toBeNull();
  });

  it('lê o PDF do gerador do próprio Regem (pdfkit)', async () => {
    const pedacos: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const pronto = new Promise<void>((ok) => doc.on('end', ok));
    doc.on('data', (b: Buffer) => pedacos.push(b));
    doc.fontSize(11).text('Vigência: das 24h de 15/02/2026 às 24h de 15/02/2027.');
    doc.addPage().text('Prêmio em 12 parcelas; a última em 15/01/2027. Condições gerais da apólice de exemplo.');
    doc.end();
    await pronto;
    const pdf = PdfMinimo.abrir(Buffer.concat(pedacos));
    expect(pdf.paginas).toBe(2);
    expect(trechoNoTexto('às 24h de 15/02/2027', pdf.textoDaPagina(1)!)).toBe(true);
    expect(trechoNoTexto('a última em 15/01/2027', pdf.textoDaPagina(2)!)).toBe(true);
    const so = PdfMinimo.abrir(pdf.soAsPaginas([2])!);
    expect(so.paginas).toBe(1);
    expect(trechoNoTexto('a última em 15/01/2027', so.textoDaPagina(1)!)).toBe(true);
  });

  it('diz que não dá para conferir: fonte sem tabela, texto escondido sob a foto e página sem letra', () => {
    expect(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, { semTabela: true })).textoDaPagina(1)).toBeNull();
    expect(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, { escondido: true })).textoDaPagina(1)).toBeNull();
    expect(PdfMinimo.abrir(pdfDeTeste([[]])).textoDaPagina(1)).toBeNull();
  });

  it('lê o que foi digitado no formulário, e ele vai junto na página separada', () => {
    const pdf = PdfMinimo.abrir(pdfDeTeste([['Formulário de exemplo com o prazo abaixo'], ['outra página']], { formulario: 'Vence em 30/09/2027' }));
    expect(trechoNoTexto('Vence em 30/09/2027', pdf.textoDaPagina(1)!)).toBe(true);
    const separada = pdf.soAsPaginas([1])!;
    const so = PdfMinimo.abrir(separada);
    expect(so.paginas).toBe(1);
    expect(trechoNoTexto('Vence em 30/09/2027', so.textoDaPagina(1)!)).toBe(true);
    // Como carimbo e com a marca de imprimir: sem as duas, quem desenha a página deixa o campo em branco.
    expect(separada.toString('latin1')).toMatch(/\/Subtype \/Stamp\n/);
    expect(separada.toString('latin1')).toMatch(/\/F 4\n/);
  });

  it('o objeto escrito de novo no fim do arquivo vale no lugar do antigo', () => {
    const b = pdfDeTeste([['O prazo antigo é 10/01/2027, no papel de exemplo.']], { comprimir: false });
    const novo = 'BT /F1 11 Tf 50 780 Td (O prazo novo e 20/02/2027, no papel de exemplo.) Tj ET';
    const pdf = PdfMinimo.abrir(Buffer.concat([b, Buffer.from(`11 0 obj\n<</Length ${novo.length}>>\nstream\n${novo}\nendstream\nendobj\ntrailer\n<</Root 1 0 R/Prev 0>>\n`)]));
    expect(trechoNoTexto('20/02/2027', pdf.textoDaPagina(1)!)).toBe(true);
    expect(trechoNoTexto('10/01/2027', pdf.textoDaPagina(1)!)).toBe(false);
  });

  it('o arquivo com senha e o que não é PDF dizem por quê', () => {
    expect(motivo(pdfDeTeste(AUTO.paginas, { senha: true }))).toBe('cifrado');
    expect(motivo(pdfDeTeste(AUTO.paginas, { senha: true, pacote: true }))).toBe('cifrado');
    expect(motivo(Buffer.from('%PDF-1.4 resto que não é nada'))).toBe('quebrado');
    expect(motivo(pdfDeTeste(AUTO.paginas).subarray(0, 60))).toBe('quebrado');
  });
});

describe('PdfMinimo — o arquivo feito para travar', () => {
  it('a árvore de páginas que dá a volta não prende', () => {
    const b = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[2 0 R 3 0 R 2 0 R]>>endobj\n3 0 obj<</Type/Page/Contents 3 0 R>>endobj\ntrailer<</Root 1 0 R>>');
    expect(PdfMinimo.abrir(b).paginas).toBe(1);
  });

  it('o fluxo que abre em dezenas de MB para no teto, sem encher a memória', () => {
    const bomba = deflateSync(Buffer.alloc(60 * 1024 * 1024, 32));
    const b = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Contents 4 0 R>>endobj\n4 0 obj<</Filter/FlateDecode/Length ${bomba.length}>>\nstream\n`),
      bomba,
      Buffer.from('\nendstream endobj\ntrailer<</Root 1 0 R>>'),
    ]);
    const pdf = PdfMinimo.abrir(b);
    expect(pdf.paginas).toBe(1);
    expect(pdf.textoDaPagina(1)).toBeNull();
  });

  it('listas dentro de listas sem fim não derrubam a leitura', () => {
    const b = Buffer.from(`%PDF-1.4\n9 0 obj ${'['.repeat(5000)} endobj\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page>>endobj\ntrailer<</Root 1 0 R>>`);
    expect(PdfMinimo.abrir(b).paginas).toBe(1);
  });
});

describe('soAsPaginas — a segunda leitura recebe só a página da data', () => {
  it.each([
    ['comprimido', {}],
    ['objetos juntos e tabela de letras', { pacote: true, tabela: true }],
  ])('leva a página pedida e nada das outras: %s', (_, o) => {
    const so = PdfMinimo.abrir(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, o)).soAsPaginas([2])!);
    expect(so.paginas).toBe(1);
    expect(trechoNoTexto('Ciência em 21/12/2026', so.textoDaPagina(1)!)).toBe(true);
    expect(trechoNoTexto('câmara fria', so.textoDaPagina(1)!)).toBe(false);
  });

  it('na ordem pedida, e recusa a página que não existe', () => {
    const pdf = PdfMinimo.abrir(pdfDeTeste([['Primeira folha do papel de exemplo'], ['Segunda folha do papel de exemplo'], ['Terceira folha do papel de exemplo']]));
    const so = PdfMinimo.abrir(pdf.soAsPaginas([3, 1])!);
    expect([1, 2].map((n) => so.textoDaPagina(n))).toEqual(['Terceira folha do papel de exemplo', 'Primeira folha do papel de exemplo']);
    expect(pdf.soAsPaginas([4])).toBeNull();
    expect(pdf.soAsPaginas([])).toBeNull();
  });
});

describe('trechoNoTexto — o trecho existe na página?', () => {
  const PAGINA = 'Cláusula 14. A locatária abre mão do direito à renova- ção judicial. Locador: Fulano de Exemplo, casado.';
  it('sem acento, sem espaço a mais e com a palavra quebrada na linha', () => {
    expect(trechoNoTexto('a  LOCATARIA abre mão do direito à renovação judicial', PAGINA)).toBe(true);
    expect(soLetrasENumeros('Nº 1ª — ﬁança')).toBe('no1afianca');
  });
  it('o que não está escrito não passa', () => {
    expect(trechoNoTexto('A locatária tem direito à renovação judicial', PAGINA)).toBe(false);
    expect(trechoNoTexto('Cláusula 15', PAGINA)).toBe(false);
    expect(trechoNoTexto('14', PAGINA)).toBe(false);
    expect(trechoNoTexto('[nome]', PAGINA)).toBe(false);
  });
  it('o trecho com o nome escondido continua conferível, na mesma ordem', () => {
    expect(trechoNoTexto('Locador: [nome], casado', PAGINA)).toBe(true);
    expect(trechoNoTexto('casado [nome] Locador', PAGINA)).toBe(false);
  });
});

describe('as fotos do mesmo papel num arquivo só', () => {
  it('lê o tamanho e o giro do JPEG', () => {
    expect(medidasDoJpeg(jpegDeTeste(3000, 4000, 6))).toEqual({ largura: 3000, altura: 4000, cores: 3, giro: 90, invertido: false });
    expect(medidasDoJpeg(Buffer.from('não é foto'))).toBeNull();
    expect(medidasDoJpeg(jpegDeTeste(0, 4000))).toBeNull();
  });
  it('uma página por foto, na ordem, e cada uma se separa de novo', () => {
    const pdf = PdfMinimo.abrir(fotosEmPdf([jpegDeTeste(3000, 4000, 1, 7), jpegDeTeste(4000, 3000, 8, 9)])!);
    expect(pdf.paginas).toBe(2);
    const so = pdf.soAsPaginas([2])!;
    expect(so.includes(jpegDeTeste(4000, 3000, 8, 9))).toBe(true);
    expect(so.includes(jpegDeTeste(3000, 4000, 1, 7))).toBe(false);
    expect(so.toString('latin1')).toContain('/Rotate 270');
    expect(fotosEmPdf([jpegDeTeste(10, 10), Buffer.from('x')])).toBeNull();
  });
});
